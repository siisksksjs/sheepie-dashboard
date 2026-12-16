-- Shopee Grow, stage 2: checkout extras and the costs behind the safe prices.
-- Signed-in users may read; only the server (service role) writes, after its own checks.

-- One row. fee_percent is what Shopee may keep from an order.
CREATE TABLE grow_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  fee_percent NUMERIC(4,1) NOT NULL DEFAULT 28 CHECK (fee_percent BETWEEN 10 AND 50),
  packaging_cost NUMERIC(10,0) NOT NULL DEFAULT 0 CHECK (packaging_cost BETWEEN 0 AND 100000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO grow_settings DEFAULT VALUES;
ALTER TABLE grow_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON grow_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON grow_settings TO service_role;
GRANT SELECT ON grow_settings TO authenticated;
CREATE POLICY "Signed-in users read grow_settings"
ON grow_settings FOR SELECT TO authenticated USING (true);

-- The ID comes from the form, so approving twice cannot make two deals.
-- main_items: [{ itemId, label }]. extras: [{ itemId, modelId, label, price, normalPrice, cost }].
CREATE TABLE shopee_extras_offers (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 25),
  main_items JSONB NOT NULL,
  extras JSONB NOT NULL,
  per_order INTEGER NOT NULL CHECK (per_order BETWEEN 1 AND 100),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'live', 'stopped', 'failed', 'unclear')),
  deal_id BIGINT UNIQUE,
  message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ,
  CHECK (end_at > start_at)
);
ALTER TABLE shopee_extras_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_extras_offers FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_extras_offers TO service_role;
GRANT SELECT ON shopee_extras_offers TO authenticated;
CREATE POLICY "Signed-in users read shopee_extras_offers"
ON shopee_extras_offers FOR SELECT TO authenticated USING (true);

-- Who did what. offer_id is null for a change of the settings.
CREATE TABLE shopee_extras_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  offer_id UUID REFERENCES shopee_extras_offers(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  who TEXT NOT NULL,
  what TEXT NOT NULL
);
CREATE INDEX idx_shopee_extras_log_offer ON shopee_extras_log(offer_id, id);
ALTER TABLE shopee_extras_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_extras_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_extras_log TO service_role;
GRANT SELECT ON shopee_extras_log TO authenticated;
CREATE POLICY "Signed-in users read shopee_extras_log"
ON shopee_extras_log FOR SELECT TO authenticated USING (true);

-- Order lines that tell how an offer does: main products sold while it ran, and extras taken.
CREATE TABLE shopee_extras_sales (
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  offer_id UUID NOT NULL REFERENCES shopee_extras_offers(id) ON DELETE CASCADE,
  item_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL,
  is_extra BOOLEAN NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  price NUMERIC(14,0) NOT NULL,
  PRIMARY KEY (order_id, offer_id, item_id, model_id, is_extra)
);
CREATE INDEX idx_shopee_extras_sales_offer ON shopee_extras_sales(offer_id);
ALTER TABLE shopee_extras_sales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_extras_sales FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_extras_sales TO service_role;
GRANT SELECT ON shopee_extras_sales TO authenticated;
CREATE POLICY "Signed-in users read shopee_extras_sales"
ON shopee_extras_sales FOR SELECT TO authenticated USING (true);
