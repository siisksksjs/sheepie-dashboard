-- Shopee Grow, stage 1: what the read-only insights jobs collect.
-- Signed-in users may read; only the service role writes.

-- Shopee ad campaigns with their latest settings.
CREATE TABLE shopee_ad_campaigns (
  campaign_id BIGINT PRIMARY KEY,
  item_ids BIGINT[] NOT NULL DEFAULT '{}',
  name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  ad_type TEXT NOT NULL DEFAULT '',
  bidding_method TEXT NOT NULL DEFAULT '',
  daily_budget NUMERIC(14,0) NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE shopee_ad_campaigns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_ad_campaigns FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_ad_campaigns TO service_role;
GRANT SELECT ON shopee_ad_campaigns TO authenticated;
CREATE POLICY "Signed-in users read shopee_ad_campaigns"
ON shopee_ad_campaigns FOR SELECT TO authenticated USING (true);

-- One row per campaign per Jakarta date.
CREATE TABLE shopee_ad_daily (
  campaign_id BIGINT NOT NULL,
  date DATE NOT NULL,
  spend NUMERIC(14,0) NOT NULL DEFAULT 0,
  impressions BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  direct_orders INTEGER NOT NULL DEFAULT 0,
  direct_gmv NUMERIC(14,0) NOT NULL DEFAULT 0,
  broad_orders INTEGER NOT NULL DEFAULT 0,
  broad_gmv NUMERIC(14,0) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, date)
);
CREATE INDEX idx_shopee_ad_daily_date ON shopee_ad_daily(date);
ALTER TABLE shopee_ad_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_ad_daily FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_ad_daily TO service_role;
GRANT SELECT ON shopee_ad_daily TO authenticated;
CREATE POLICY "Signed-in users read shopee_ad_daily"
ON shopee_ad_daily FOR SELECT TO authenticated USING (true);

-- Shop-wide ad totals, used to check the campaign sum.
CREATE TABLE shopee_ad_shop_daily (
  date DATE PRIMARY KEY,
  spend NUMERIC(14,0) NOT NULL DEFAULT 0,
  impressions BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  direct_orders INTEGER NOT NULL DEFAULT 0,
  direct_gmv NUMERIC(14,0) NOT NULL DEFAULT 0,
  broad_orders INTEGER NOT NULL DEFAULT 0,
  broad_gmv NUMERIC(14,0) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE shopee_ad_shop_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_ad_shop_daily FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_ad_shop_daily TO service_role;
GRANT SELECT ON shopee_ad_shop_daily TO authenticated;
CREATE POLICY "Signed-in users read shopee_ad_shop_daily"
ON shopee_ad_shop_daily FOR SELECT TO authenticated USING (true);

-- Ad balance readings. auto_top_up is only read once a day.
CREATE TABLE shopee_ad_balance (
  read_at TIMESTAMPTZ PRIMARY KEY,
  balance NUMERIC(14,0) NOT NULL,
  auto_top_up BOOLEAN
);
ALTER TABLE shopee_ad_balance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_ad_balance FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_ad_balance TO service_role;
GRANT SELECT ON shopee_ad_balance TO authenticated;
CREATE POLICY "Signed-in users read shopee_ad_balance"
ON shopee_ad_balance FOR SELECT TO authenticated USING (true);

-- One reading per listing per Jakarta date. Shopee keeps no history of these.
CREATE TABLE shopee_listing_daily (
  item_id BIGINT NOT NULL,
  date DATE NOT NULL,
  item_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  views BIGINT NOT NULL DEFAULT 0,
  likes BIGINT NOT NULL DEFAULT 0,
  sold BIGINT NOT NULL DEFAULT 0,
  rating NUMERIC(4,2) NOT NULL DEFAULT 0,
  review_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, date)
);
ALTER TABLE shopee_listing_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_listing_daily FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_listing_daily TO service_role;
GRANT SELECT ON shopee_listing_daily TO authenticated;
CREATE POLICY "Signed-in users read shopee_listing_daily"
ON shopee_listing_daily FOR SELECT TO authenticated USING (true);

-- Review text and stars only. Who wrote it and for which order is never stored.
CREATE TABLE shopee_reviews (
  comment_id BIGINT PRIMARY KEY,
  item_id BIGINT NOT NULL,
  model_id BIGINT,
  stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  body TEXT,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_shopee_reviews_created_at ON shopee_reviews(created_at);
ALTER TABLE shopee_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_reviews TO service_role;
GRANT SELECT ON shopee_reviews TO authenticated;
CREATE POLICY "Signed-in users read shopee_reviews"
ON shopee_reviews FOR SELECT TO authenticated USING (true);

-- Shopee's suggested searches per listing. week is that week's Monday.
CREATE TABLE shopee_keywords (
  item_id BIGINT NOT NULL,
  keyword TEXT NOT NULL,
  week DATE NOT NULL,
  search_volume BIGINT NOT NULL DEFAULT 0,
  suggested_bid NUMERIC(14,0) NOT NULL DEFAULT 0,
  quality_score INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, keyword, week)
);
ALTER TABLE shopee_keywords ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_keywords FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_keywords TO service_role;
GRANT SELECT ON shopee_keywords TO authenticated;
CREATE POLICY "Signed-in users read shopee_keywords"
ON shopee_keywords FOR SELECT TO authenticated USING (true);

-- Scrambled buyer code per order. NULL means Shopee gave no buyer, so it is not asked again.
-- Service role only: pages get totals through get_shopee_repeat_buyers().
CREATE TABLE shopee_order_buyers (
  order_id UUID PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  buyer_key TEXT
);
ALTER TABLE shopee_order_buyers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_order_buyers FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_order_buyers TO service_role;

-- Sale dates for the campaign recap and the restock timeline.
CREATE TABLE grow_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL CHECK (end_date >= start_date),
  kind TEXT NOT NULL CHECK (kind IN ('double_date', 'payday', 'other')),
  UNIQUE (name, start_date)
);
ALTER TABLE grow_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON grow_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON grow_events TO service_role;
GRANT SELECT ON grow_events TO authenticated;
CREATE POLICY "Signed-in users read grow_events"
ON grow_events FOR SELECT TO authenticated USING (true);

-- When each alert was sent, so none repeats. Service role only.
CREATE TABLE grow_alerts (
  key TEXT PRIMARY KEY,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE grow_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON grow_alerts FROM PUBLIC, anon, authenticated;
GRANT ALL ON grow_alerts TO service_role;

-- One row per part of each insights job.
CREATE TABLE shopee_insight_runs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job TEXT NOT NULL,
  part TEXT NOT NULL,
  run_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed', 'skipped')),
  message TEXT,
  cursor JSONB,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX idx_shopee_insight_runs_part ON shopee_insight_runs(part, run_date, status);
ALTER TABLE shopee_insight_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopee_insight_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON shopee_insight_runs TO service_role;
GRANT SELECT ON shopee_insight_runs TO authenticated;
CREATE POLICY "Signed-in users read shopee_insight_runs"
ON shopee_insight_runs FOR SELECT TO authenticated USING (true);

-- Claims an alert before it is emailed. True means: send it now.
-- p_quiet_hours NULL means the alert is only ever sent once.
CREATE FUNCTION public.claim_grow_alert(p_key text, p_quiet_hours integer)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH claimed AS (
    INSERT INTO public.grow_alerts AS existing (key, sent_at)
    VALUES (p_key, now())
    ON CONFLICT (key) DO UPDATE SET sent_at = now()
      WHERE existing.sent_at < now() - make_interval(hours => p_quiet_hours)
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;
REVOKE ALL ON FUNCTION public.claim_grow_alert(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_grow_alert(text, integer) TO service_role;

-- Repeat buyer totals. Returns counts only, never a buyer code.
CREATE FUNCTION public.get_shopee_repeat_buyers()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH buyer_orders AS (
    SELECT
      o.id,
      o.external_created_at AS ordered_at,
      b.buyer_key,
      row_number() OVER (PARTITION BY b.buyer_key ORDER BY o.external_created_at, o.id) AS nth,
      lag(o.external_created_at) OVER (PARTITION BY b.buyer_key ORDER BY o.external_created_at, o.id) AS previous_at
    FROM public.orders o
    JOIN public.shopee_order_buyers b ON b.order_id = o.id
    WHERE o.source = 'shopee_api'
      AND o.status IN ('paid', 'shipped')
      AND b.buyer_key IS NOT NULL
  ),
  second_orders AS (
    SELECT li.sku, count(DISTINCT bo.id) AS orders
    FROM buyer_orders bo
    JOIN public.order_line_items li ON li.order_id = bo.id
    WHERE bo.nth = 2
    GROUP BY li.sku
  )
  SELECT jsonb_build_object(
    'since', (SELECT min(ordered_at) FROM buyer_orders),
    'buyers', (SELECT count(DISTINCT buyer_key) FROM buyer_orders),
    'repeat_buyers', (SELECT count(*) FROM buyer_orders WHERE nth = 2),
    'orders', (SELECT count(*) FROM buyer_orders),
    'median_days_between', (
      SELECT round((percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch FROM ordered_at - previous_at)
      ) / 86400)::numeric, 1)
      FROM buyer_orders WHERE previous_at IS NOT NULL
    ),
    'second_order', COALESCE(
      (SELECT jsonb_agg(jsonb_build_object('sku', sku, 'orders', orders) ORDER BY orders DESC, sku) FROM second_orders),
      '[]'::jsonb
    )
  );
$$;
REVOKE ALL ON FUNCTION public.get_shopee_repeat_buyers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shopee_repeat_buyers() TO authenticated, service_role;

-- Double dates and paydays, July 2026 to December 2027.
INSERT INTO grow_events (name, start_date, end_date, kind)
SELECT
  extract(month FROM month_start)::int || '.' || extract(month FROM month_start)::int,
  (month_start + make_interval(days => extract(month FROM month_start)::int - 1))::date,
  (month_start + make_interval(days => extract(month FROM month_start)::int - 1))::date,
  'double_date'
FROM generate_series('2026-07-01'::timestamp, '2027-12-01'::timestamp, interval '1 month') AS month_start
UNION ALL
SELECT
  'Payday ' || to_char(month_start, 'Mon YYYY'),
  (month_start + interval '24 days')::date,
  (month_start + interval '1 month' - interval '1 day')::date,
  'payday'
FROM generate_series('2026-07-01'::timestamp, '2027-12-01'::timestamp, interval '1 month') AS month_start
UNION ALL
SELECT 'Ramadan 2027 (expected)', '2027-02-08'::date, '2027-03-09'::date, 'other';
