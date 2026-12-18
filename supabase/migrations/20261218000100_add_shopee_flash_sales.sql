-- Shopee Grow, stage 3: daily shop flash sales.
-- Signed-in users may read; only the server (service role) writes, after its own checks.

-- One row. Switched off until the user turns it on in Grow.
-- model_ids: the "Single" options of the earplug, the eye mask (Apricot, Blue) and the pillow.
CREATE TABLE shopee_flash_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  enabled BOOLEAN NOT NULL DEFAULT false,
  model_ids BIGINT[] NOT NULL DEFAULT '{307549315765,292953005422,292953005431,435804255043}',
  off_amount INTEGER NOT NULL DEFAULT 100 CHECK (off_amount BETWEEN 1 AND 100000),
  stock INTEGER NOT NULL DEFAULT 1 CHECK (stock BETWEEN 1 AND 350),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);
ALTER TABLE shopee_flash_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_flash_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_flash_settings TO service_role;
GRANT SELECT ON shopee_flash_settings TO authenticated;
CREATE POLICY "Signed-in users read shopee_flash_settings"
ON shopee_flash_settings FOR SELECT TO authenticated USING (true);

-- One row per slot the dashboard booked or tried to. The slot is noted before Shopee is asked,
-- so a lost answer can be found. items: what was sent for each option and what came of it.
CREATE TABLE shopee_flash_sales (
  timeslot_id BIGINT PRIMARY KEY,
  flash_sale_id BIGINT UNIQUE,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'booking' CHECK (state IN ('booking', 'booked', 'removed', 'failed')),
  items JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items) = 'array'),
  clicks INTEGER,
  reminders INTEGER,
  message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_at > start_at)
);
CREATE INDEX idx_shopee_flash_sales_start ON shopee_flash_sales(start_at);
ALTER TABLE shopee_flash_sales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_flash_sales FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_flash_sales TO service_role;
GRANT SELECT ON shopee_flash_sales TO authenticated;
CREATE POLICY "Signed-in users read shopee_flash_sales"
ON shopee_flash_sales FOR SELECT TO authenticated USING (true);

-- Each hourly run, so the morning email can say when it keeps failing.
CREATE TABLE shopee_flash_runs (
  id BIGSERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT CHECK (status IN ('ok', 'failed', 'off')),
  message TEXT
);
CREATE INDEX idx_shopee_flash_runs_started ON shopee_flash_runs(started_at DESC);
ALTER TABLE shopee_flash_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_flash_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_flash_runs TO service_role;
GRANT SELECT ON shopee_flash_runs TO authenticated;
CREATE POLICY "Signed-in users read shopee_flash_runs"
ON shopee_flash_runs FOR SELECT TO authenticated USING (true);
