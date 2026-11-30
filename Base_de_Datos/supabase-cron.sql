CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT cron.schedule(
  'kds-mantenimiento',
  '* * * * *',
  $$SELECT kds.mantenimiento_nube()$$
);
