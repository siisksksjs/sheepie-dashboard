-- Shopee Grow, stage 2: bundle deals.
-- Signed-in users may read; only the server (service role) writes, after its own checks.

-- The ID comes from the form, so approving twice cannot make two bundles.
-- items: [{ itemId, label }]. tiers: [{ pieces, percent }], the smallest first.
-- max_sets: how many times one buyer gets a discount.
CREATE TABLE shopee_bundles (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 25),
  items JSONB NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) > 0),
  tiers JSONB NOT NULL CHECK (jsonb_typeof(tiers) = 'array' AND jsonb_array_length(tiers) BETWEEN 1 AND 3),
  max_sets INTEGER NOT NULL CHECK (max_sets > 0),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'live', 'stopped', 'failed', 'unclear')),
  bundle_id BIGINT UNIQUE,
  message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ,
  CHECK (end_at > start_at)
);
ALTER TABLE shopee_bundles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_bundles FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_bundles TO service_role;
GRANT SELECT ON shopee_bundles TO authenticated;
CREATE POLICY "Signed-in users read shopee_bundles"
ON shopee_bundles FOR SELECT TO authenticated USING (true);

-- Who did what is kept with the other offers.
ALTER TABLE shopee_extras_log ADD COLUMN bundle_id UUID REFERENCES shopee_bundles(id) ON DELETE CASCADE;
CREATE INDEX idx_shopee_extras_log_bundle ON shopee_extras_log(bundle_id, id);
