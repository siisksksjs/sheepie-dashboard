-- Reads the forwarder's public tracking once a day at 06:10 in Jakarta (23:10 UTC), ten minutes after finance's pocket.
-- It uses the same header and the same Vault secret as that job, so that one secret has to be entered, not two.
-- Required before this migration runs:
-- - 20261222000150_add_forwarder_received_date.sql and 20261222000170_add_forwarder_tracking.sql
-- - Vault secret finance_pocket_sync_secret, the same value as FINANCE_POCKET_SYNC_SECRET on the server
-- - the deployed route: POST /api/forwarder-tracking/sync
-- Until then "Check now" on a shipment reads it by hand.
--
-- To switch it off:
--   SELECT cron.unschedule('forwarder-tracking');
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'forwarder-tracking') THEN
    PERFORM cron.unschedule('forwarder-tracking');
  END IF;
  PERFORM cron.schedule(
    'forwarder-tracking',
    '10 23 * * *',
    $command$
    SELECT net.http_post(
      url := 'https://dashboard.sheepiesleep.com/api/forwarder-tracking/sync',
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
