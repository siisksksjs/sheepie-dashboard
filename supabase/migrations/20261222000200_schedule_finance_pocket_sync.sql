-- Reads the finance team's Restock pocket once a day at 06:00 in Jakarta (23:00 UTC).
-- Required before this migration runs:
-- - 20261222000100_add_restock_plan.sql
-- - Vault secret finance_pocket_sync_secret, the same value as FINANCE_POCKET_SYNC_SECRET on the server
-- - the deployed route: POST /api/finance-pocket/sync
-- Until then "Refresh now" in the restock plan's settings reads it by hand.
--
-- To switch it off:
--   SELECT cron.unschedule('finance-pocket-sync');
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'finance-pocket-sync') THEN
    PERFORM cron.unschedule('finance-pocket-sync');
  END IF;
  PERFORM cron.schedule(
    'finance-pocket-sync',
    '0 23 * * *',
    $command$
    SELECT net.http_post(
      url := 'https://dashboard.sheepiesleep.com/api/finance-pocket/sync',
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-finance-pocket-sync-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'finance_pocket_sync_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
    $command$
  );
END;
$$;
