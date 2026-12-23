-- The day a shipment reached the forwarder's warehouse in China: the seller's time ends there, the shipping starts.
-- It may stay empty and is checked in the server action only: a wrong date here must never block receiving a shipment.
ALTER TABLE inventory_purchase_batches ADD COLUMN forwarder_received_date DATE;
