-- Shopee Grow, stage 2: vouchers.
-- Signed-in users may read; only the server (service role) writes, after its own checks.

-- The ID comes from the form, so approving twice cannot make two vouchers.
-- items: [{ itemId, label }], or null for the whole shop. percent: null for a fixed amount.
-- amount: rupiah off, or the most that a percentage may take off. used: what Shopee counted last.
CREATE TABLE shopee_vouchers (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  code TEXT NOT NULL,
  items JSONB,
  shown TEXT NOT NULL CHECK (shown IN ('everyone', 'live', 'code')),
  percent SMALLINT CHECK (percent BETWEEN 1 AND 90),
  amount NUMERIC(14,0) NOT NULL CHECK (amount > 0),
  min_spend NUMERIC(14,0) NOT NULL CHECK (min_spend > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'live', 'stopped', 'failed', 'unclear')),
  voucher_id BIGINT UNIQUE,
  message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ,
  CHECK (end_at > start_at)
);
ALTER TABLE shopee_vouchers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_vouchers FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_vouchers TO service_role;
GRANT SELECT ON shopee_vouchers TO authenticated;
CREATE POLICY "Signed-in users read shopee_vouchers"
ON shopee_vouchers FOR SELECT TO authenticated USING (true);

-- Who did what is kept with the other offers.
ALTER TABLE shopee_extras_log ADD COLUMN voucher_id UUID REFERENCES shopee_vouchers(id) ON DELETE CASCADE;
CREATE INDEX idx_shopee_extras_log_voucher ON shopee_extras_log(voucher_id, id);
