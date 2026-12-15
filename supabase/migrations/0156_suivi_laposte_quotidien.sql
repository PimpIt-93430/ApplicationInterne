-- Suivi La Poste des commandes web : une fois par jour à 10 h (heure de Paris) au lieu de toutes
-- les heures (retour utilisateur du 2026-12-15). pg_cron tourne en UTC : 9 h UTC = 10 h en hiver
-- (11 h en été). Plusieurs passages de 10 h à 10 h 50 : la fonction travaille par tranches
-- (API La Poste lente) et reprend les colis les moins récemment vérifiés.
-- La fonction suit désormais tous les colis jamais scannés, sans limite de 15 jours.
select cron.unschedule('suivi-laposte-commandes-web');

select cron.schedule(
  'suivi-laposte-commandes-web',
  '0,10,20,30,40,50 9 * * *',
  $cron$
  select net.http_post(
    url := 'https://vctrmckziomiutstndmn.supabase.co/functions/v1/suivi-laposte-commandes-web',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZjdHJtY2t6aW9taXV0c3RuZG1uIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5MDUxNDcsImV4cCI6MjA5ODQ4MTE0N30.YhYsHtQyrgyIGMAy8sXHGx0z9Q6Vft8wFtOU6waxNKw',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_verifier_commandes_shopify_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 140000
  );
  $cron$
);
