-- Shopee Grow, stage 2: gift deals. They are offers with a lowest spend; null is a checkout extra.
-- A nullable column, so the version that is live keeps working.
ALTER TABLE shopee_extras_offers ADD COLUMN min_spend NUMERIC(14,0) CHECK (min_spend > 0);
