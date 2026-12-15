-- Reads ads, listings, reviews, buyers and keywords from Shopee, and sends the morning email.
-- Required before this migration runs:
-- - 20261215000100_add_shopee_insights.sql
-- - Vault secret shopee_sync_secret (already used by shopee-order-sync)
-- - the SHOPEE_BUYER_HASH_SECRET env var and the deployed route: POST /api/shopee/insights
--
-- To switch everything off:
--   SELECT cron.unschedule(jobname) FROM cron.job WHERE jobname LIKE 'shopee-insights-%';
DO $$
DECLARE
  item record;
BEGIN
  -- Times are UTC. Jakarta is 7 hours ahead, so the daily read is at 05:30, 06:30 and 07:30 and the email at 08:00.
  -- Parts that already succeeded today are skipped, so the later daily runs only repeat what failed.
  FOR item IN
    SELECT * FROM (VALUES
      ('shopee-insights-ads-hourly', '20 * * * *', 'ads_hourly'),
      ('shopee-insights-daily', '30 22,23 * * *', 'daily'),
      ('shopee-insights-daily-retry', '30 0 * * *', 'daily'),
      ('shopee-insights-weekly', '0 23 * * 0', 'weekly'),
      ('shopee-insights-digest', '0 1 * * *', 'digest')
    ) AS jobs (name, schedule, job)
  LOOP
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = item.name) THEN
      PERFORM cron.unschedule(item.name);
    END IF;
    PERFORM cron.schedule(
      item.name,
      item.schedule,
      format(
        $command$
        SELECT net.http_post(
          url := 'https://dashboard.sheepiesleep.com/api/shopee/insights',
          headers := jsonb_build_object(
            'content-type', 'application/json',
            'x-shopee-sync-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'shopee_sync_secret')
          ),
          body := jsonb_build_object('job', %L),
          timeout_milliseconds := 290000
        );
        $command$,
        item.job
      )
    );
  END LOOP;
END;
$$;
