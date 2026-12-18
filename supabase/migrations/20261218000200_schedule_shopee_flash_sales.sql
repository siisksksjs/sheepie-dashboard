-- Books the shop's flash sale slots of the next 36 hours, every hour at minute 40
-- (away from the order sync at :00/:15/:30/:45 and the hourly ads read at :20).
-- Required before this migration runs:
-- - 20261218000100_add_shopee_flash_sales.sql
-- - Vault secret shopee_sync_secret (already used by shopee-order-sync)
-- - the deployed route: POST /api/shopee/flash-sales
-- Nothing is booked until flash sales are switched on in Grow.
--
-- To switch it off:
--   SELECT cron.unschedule('shopee-flash-sales');
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'shopee-flash-sales') THEN
    PERFORM cron.unschedule('shopee-flash-sales');
  END IF;
  PERFORM cron.schedule(
    'shopee-flash-sales',
    '40 * * * *',
    $command$
    SELECT net.http_post(
      url := 'https://dashboard.sheepiesleep.com/api/shopee/flash-sales',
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
