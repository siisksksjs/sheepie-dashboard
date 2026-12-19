-- Shopee Grow: auto boost (Naikkan Produk) of the three single listings.
-- Signed-in users may read; only the server (service role) writes, after its own checks.

-- One row. Switched off until the user turns it on in Grow.
-- item_ids: CalmiCloud Earplug, LumiCloud Eye Mask, CerviCloud Pillow (single listings, no kits).
CREATE TABLE shopee_boost_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT false,
  item_ids BIGINT[] NOT NULL DEFAULT '{40426532493,55952823103,25697801158}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);
ALTER TABLE shopee_boost_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_boost_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_boost_settings TO service_role;
GRANT SELECT ON shopee_boost_settings TO authenticated;
CREATE POLICY "Signed-in users read shopee_boost_settings"
ON shopee_boost_settings FOR SELECT TO authenticated USING (true);

-- Each hourly run: what was boosted, what Shopee refused and why.
CREATE TABLE shopee_boost_runs (
  id BIGSERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT CHECK (status IN ('ok', 'failed', 'off')),
  boosted BIGINT[] NOT NULL DEFAULT '{}',
  refused JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(refused) = 'array'),
  message TEXT
);
CREATE INDEX idx_shopee_boost_runs_started ON shopee_boost_runs(started_at DESC);
ALTER TABLE shopee_boost_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_boost_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_boost_runs TO service_role;
GRANT SELECT ON shopee_boost_runs TO authenticated;
CREATE POLICY "Signed-in users read shopee_boost_runs"
ON shopee_boost_runs FOR SELECT TO authenticated USING (true);
