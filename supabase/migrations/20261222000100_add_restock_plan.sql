-- Restock calendar: the planner's settings, freight rates, closures, bills and finance balance readings.
-- Signed-in users may read; only the server (service role) writes, after its own checks.

BEGIN;

-- What the planner knows about each product. A missing cost stays NULL, never 0.
-- Freight comes from the box and a rate. box_varies: this box is only the last one used, so its freight is shared per piece.
-- ships_inside: no box of its own, the supplier fills it into the shipment's other boxes.
CREATE TABLE restock_plan_products (
  sku TEXT PRIMARY KEY REFERENCES products(sku) ON DELETE CASCADE,
  is_planned BOOLEAN NOT NULL DEFAULT true,
  carton_size INTEGER NOT NULL CHECK (carton_size > 0),
  min_quantity INTEGER NOT NULL CHECK (min_quantity > 0),
  supplier_cost NUMERIC(14,0) CHECK (supplier_cost > 0),
  packaging_cost NUMERIC(14,0) CHECK (packaging_cost >= 0),
  freight_category TEXT,
  box_pieces INTEGER CHECK (box_pieces > 0),
  box_length_cm NUMERIC(6,1) CHECK (box_length_cm > 0),
  box_width_cm NUMERIC(6,1) CHECK (box_width_cm > 0),
  box_height_cm NUMERIC(6,1) CHECK (box_height_cm > 0),
  box_varies BOOLEAN NOT NULL DEFAULT false,
  ships_inside BOOLEAN NOT NULL DEFAULT false,
  costs_checked_on DATE NOT NULL,
  CHECK (min_quantity % carton_size = 0),
  CHECK (num_nonnulls(box_pieces, box_length_cm, box_width_cm, box_height_cm) IN (0, 4))
);
ALTER TABLE restock_plan_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON restock_plan_products FROM PUBLIC, anon, authenticated;
GRANT ALL ON restock_plan_products TO service_role;
GRANT SELECT ON restock_plan_products TO authenticated;
CREATE POLICY "Signed-in users read restock_plan_products"
ON restock_plan_products FOR SELECT TO authenticated USING (true);

-- One row. manual_balance may be negative: an overdrawn account.
-- packaging_days count from the order, freight_days from landing.
CREATE TABLE restock_plan_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  share_percent INTEGER NOT NULL DEFAULT 40 CHECK (share_percent BETWEEN 1 AND 100),
  min_balance NUMERIC(14,0) NOT NULL DEFAULT 0,
  target_days INTEGER NOT NULL DEFAULT 60 CHECK (target_days BETWEEN 14 AND 180),
  lead_days INTEGER NOT NULL DEFAULT 41 CHECK (lead_days BETWEEN 1 AND 180),
  slow_lead_days INTEGER NOT NULL DEFAULT 47 CHECK (slow_lead_days <= 180),
  stop_days_before INTEGER NOT NULL DEFAULT 11 CHECK (stop_days_before BETWEEN 0 AND 60),
  next_transfer_on DATE NOT NULL DEFAULT '2027-01-04',
  transfer_every_days INTEGER NOT NULL DEFAULT 14 CHECK (transfer_every_days BETWEEN 1 AND 90),
  manual_balance NUMERIC(14,0),
  manual_balance_on DATE,
  default_forwarder TEXT NOT NULL DEFAULT 'Antara',
  packaging_days INTEGER NOT NULL DEFAULT 25 CHECK (packaging_days BETWEEN 0 AND 180),
  freight_days INTEGER NOT NULL DEFAULT 0 CHECK (freight_days BETWEEN 0 AND 180),
  CHECK (slow_lead_days >= lead_days),
  CHECK ((manual_balance IS NULL) = (manual_balance_on IS NULL))
);
INSERT INTO restock_plan_settings DEFAULT VALUES;
ALTER TABLE restock_plan_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON restock_plan_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON restock_plan_settings TO service_role;
GRANT SELECT ON restock_plan_settings TO authenticated;
CREATE POLICY "Signed-in users read restock_plan_settings"
ON restock_plan_settings FOR SELECT TO authenticated USING (true);

-- What each forwarder asks per cubic metre. No row means no price, never 0.
CREATE TABLE restock_freight_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  forwarder TEXT NOT NULL,
  category TEXT NOT NULL,
  rate_per_m3 NUMERIC(14,0) NOT NULL CHECK (rate_per_m3 > 0),
  UNIQUE (forwarder, category)
);
ALTER TABLE restock_freight_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON restock_freight_rates FROM PUBLIC, anon, authenticated;
GRANT ALL ON restock_freight_rates TO service_role;
GRANT SELECT ON restock_freight_rates TO authenticated;
CREATE POLICY "Signed-in users read restock_freight_rates"
ON restock_freight_rates FOR SELECT TO authenticated USING (true);

-- Factory and courier closures, and busy periods. uplift_percent only matters for 'demand'.
CREATE TABLE restock_closures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL CHECK (end_date >= start_date),
  kind TEXT NOT NULL CHECK (kind IN ('supplier_closed', 'delivery_closed', 'demand')),
  uplift_percent INTEGER NOT NULL DEFAULT 0 CHECK (uplift_percent BETWEEN 0 AND 500),
  is_confirmed BOOLEAN NOT NULL DEFAULT false
);
ALTER TABLE restock_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON restock_closures FROM PUBLIC, anon, authenticated;
GRANT ALL ON restock_closures TO service_role;
GRANT SELECT ON restock_closures TO authenticated;
CREATE POLICY "Signed-in users read restock_closures"
ON restock_closures FOR SELECT TO authenticated USING (true);

-- A shipment's supplier, packaging and freight bills, and others. Each balance has its own marks for what it already shows.
-- The typed balance: in_balance_at. Finance's: expense_ref, the expense the sync found, as date|account, and over it
-- pocket_tick, the owner's word; NULL leaves it to the sync.
-- Freight only: expected_amount is what the rates and boxes give, amount what is billed. is_disputed: waiting for a
-- corrected invoice, so the higher of the two stays reserved. boxes: those really packed, when typed for this shipment,
-- as [{skus, boxes, lengthCm, widthCm, heightCm}]; an empty list when the pieces changed after they were typed.
CREATE TABLE restock_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID REFERENCES inventory_purchase_batches(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('supplier', 'packaging', 'freight', 'other')),
  invoice TEXT UNIQUE,
  amount NUMERIC(14,0) NOT NULL CHECK (amount > 0),
  due_on DATE NOT NULL,
  paid_on DATE,
  in_balance_at TIMESTAMPTZ,
  expense_ref TEXT UNIQUE,
  pocket_tick BOOLEAN,
  is_estimate BOOLEAN NOT NULL DEFAULT false,
  note TEXT,
  forwarder TEXT,
  expected_amount NUMERIC(14,0) CHECK (expected_amount > 0),
  is_disputed BOOLEAN NOT NULL DEFAULT false,
  boxes JSONB,
  CHECK (kind = 'freight' OR (forwarder IS NULL AND expected_amount IS NULL AND NOT is_disputed AND boxes IS NULL)),
  CHECK (in_balance_at IS NULL OR paid_on IS NOT NULL),
  CHECK (expense_ref IS NULL OR paid_on IS NOT NULL),
  CHECK (pocket_tick IS NULL OR paid_on IS NOT NULL)
);
ALTER TABLE restock_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON restock_payments FROM PUBLIC, anon, authenticated;
GRANT ALL ON restock_payments TO service_role;
GRANT SELECT ON restock_payments TO authenticated;
CREATE POLICY "Signed-in users read restock_payments"
ON restock_payments FOR SELECT TO authenticated USING (true);

-- Readings of the finance team's Restock pocket. balance may be negative.
-- source_updated_at is when finance last refreshed it; the two dates say how far its money in and spending reach.
-- next_split_amount is what finance has counted so far for the money that comes on next_split_on.
-- is_before_upload: finance uploaded a file after it wrote this balance, so the balance does not contain it yet.
-- is_before_settings: finance changed its settings after it, so no payment was looked for in its expenses.
CREATE TABLE restock_balance_snapshots (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  read_at TIMESTAMPTZ NOT NULL,
  source_updated_at TIMESTAMPTZ NOT NULL,
  balance NUMERIC(14,0) NOT NULL,
  income_through DATE NOT NULL,
  expenses_through DATE NOT NULL,
  share_percent NUMERIC(5,2) NOT NULL CHECK (share_percent > 0 AND share_percent <= 100),
  next_split_on DATE NOT NULL,
  next_split_amount NUMERIC(14,0) NOT NULL,
  cash_now NUMERIC(14,0) NOT NULL,
  is_before_upload BOOLEAN NOT NULL DEFAULT false,
  is_before_settings BOOLEAN NOT NULL DEFAULT false
);
ALTER TABLE restock_balance_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON restock_balance_snapshots FROM PUBLIC, anon, authenticated;
GRANT ALL ON restock_balance_snapshots TO service_role;
GRANT SELECT ON restock_balance_snapshots TO authenticated;
CREATE POLICY "Signed-in users read restock_balance_snapshots"
ON restock_balance_snapshots FOR SELECT TO authenticated USING (true);

-- The shop's own starting values were put into the database directly and are not kept in this public repository.

-- 2027. Unconfirmed dates are estimates.
INSERT INTO restock_closures (name, start_date, end_date, kind, uplift_percent, is_confirmed) VALUES
  ('Chinese New Year factory closure', '2027-01-28', '2027-02-21', 'supplier_closed', 0, false),
  ('Ramadan', '2027-02-08', '2027-03-09', 'demand', 0, false),
  ('Lebaran', '2027-03-09', '2027-03-15', 'delivery_closed', 0, false),
  ('Qingming', '2027-04-03', '2027-04-05', 'supplier_closed', 0, true),
  ('Labour Day', '2027-05-01', '2027-05-05', 'supplier_closed', 0, true),
  ('National Day', '2027-10-01', '2027-10-07', 'supplier_closed', 0, true);

COMMIT;
