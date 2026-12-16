-- Shopee Grow, stage 2: current prices and discounts, read every morning.
-- Only the latest reading is kept. Signed-in users may read; only the service role writes.

-- One row per option of a live listing. model_id is 0 for a listing without options.
CREATE TABLE shopee_model_prices (
  item_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL,
  original_price NUMERIC(14,0) NOT NULL,
  current_price NUMERIC(14,0) NOT NULL CHECK (current_price > 0),
  stock INTEGER NOT NULL,
  read_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (item_id, model_id)
);
ALTER TABLE shopee_model_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_model_prices FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_model_prices TO service_role;
GRANT SELECT ON shopee_model_prices TO authenticated;
CREATE POLICY "Signed-in users read shopee_model_prices"
ON shopee_model_prices FOR SELECT TO authenticated USING (true);

-- Running discounts and recently ended ones. prices: [{ itemId, modelId, price }].
CREATE TABLE shopee_discounts (
  discount_id BIGINT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  prices JSONB NOT NULL DEFAULT '[]'::jsonb,
  read_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE shopee_discounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_discounts FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_discounts TO service_role;
GRANT SELECT ON shopee_discounts TO authenticated;
CREATE POLICY "Signed-in users read shopee_discounts"
ON shopee_discounts FOR SELECT TO authenticated USING (true);
