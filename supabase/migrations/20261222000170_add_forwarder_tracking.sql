-- Where each shipment is, as the forwarder's public tracking says. One row per receipt number; a shipment may have several.
-- Signed-in users may read; only the server (service role) writes, after its own checks.
-- The buyer's name, the destination and the marking code in the forwarder's answer are never stored.

BEGIN;

-- The China warehouse date that the tracking filled in. While forwarder_received_date is the same day, the tracking may
-- correct it; a date saved by hand clears this one and is left alone.
ALTER TABLE inventory_purchase_batches ADD COLUMN china_filled_on DATE;

-- checked_at is the last good reading. problem says in our own words why the last one failed, or what it left out.
-- boxes: [{categories, length, width, height, cartons}], sizes in cm. asked_at: when it was last asked for, good or not;
-- 1970 while it never was.
CREATE TABLE restock_tracking (
  receipt TEXT PRIMARY KEY CHECK (receipt ~ '^[A-Z0-9]{6,16}$'),
  batch_id UUID NOT NULL REFERENCES inventory_purchase_batches(id) ON DELETE CASCADE,
  forwarder TEXT NOT NULL DEFAULT 'Antara',
  china_on DATE,
  container_on DATE,
  shipped_on DATE,
  jakarta_on DATE,
  jakarta_warehouse_on DATE,
  delivered_on DATE,
  cartons INTEGER CHECK (cartons > 0),
  volume_m3 NUMERIC CHECK (volume_m3 > 0),
  boxes JSONB,
  checked_at TIMESTAMPTZ,
  problem TEXT,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT 'epoch'
);
CREATE INDEX restock_tracking_batch_id_idx ON restock_tracking (batch_id);
ALTER TABLE restock_tracking ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON restock_tracking FROM PUBLIC, anon, authenticated;
GRANT ALL ON restock_tracking TO service_role;
GRANT SELECT ON restock_tracking TO authenticated;
CREATE POLICY "Signed-in users read restock_tracking"
ON restock_tracking FOR SELECT TO authenticated USING (true);

COMMIT;
