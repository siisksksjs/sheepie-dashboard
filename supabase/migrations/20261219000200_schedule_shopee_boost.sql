-- Boosts the chosen single listings, every hour at minute 5
-- (away from the order sync at :00/:15/:30/:45, the ads read at :20 and flash sales at :40).
-- A boost lasts 4 hours; each run boosts the listings whose boost has ended.
-- Required before this migration runs:
-- - 20261219000100_add_shopee_boost.sql
-- - Vault secret shopee_sync_secret (already used by shopee-order-sync)
-- - the deployed route: POST /api/shopee/boost
-- Nothing is boosted until auto boost is switched on in Grow.
--
-- To switch it off:
--   SELECT cron.unschedule('shopee-boost');
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'shopee-boost') THEN
    PERFORM cron.unschedule('shopee-boost');
  END IF;
  PERFORM cron.schedule(
    'shopee-boost',
    '5 * * * *',
    $command$
    SELECT net.http_post(
      url := 'https://dashboard.sheepiesleep.com/api/shopee/boost',
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-shopee-sync-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'shopee_sync_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 290000
    );
    $command$
  );
END;
$$;
