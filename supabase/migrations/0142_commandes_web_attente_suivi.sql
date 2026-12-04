-- Commandes web "à faire sur Sendcloud" (retour utilisateur du 2026-12-04) : elles ne doivent
-- apparaître dans la file de l'appli qu'une fois l'étiquette imprimée sur Sendcloud, c.-à-d. dès
-- que le numéro de suivi est remonté sur la commande Shopify. Le Hub les crée avec
-- en_attente_suivi = true ; la fonction suivi-commandes-web (toutes les 2 min + à chaque
-- rafraîchissement de la file dans l'appli) la repasse à false dès qu'un suivi existe.

alter table public.commandes_web add column if not exists en_attente_suivi boolean not null default false;

create index if not exists commandes_web_en_attente_suivi_idx on public.commandes_web (en_attente_suivi) where en_attente_suivi;

select cron.schedule(
  'suivi-commandes-web',
  '*/2 * * * *',
  $cron$
  select net.http_post(
    url := 'https://vctrmckziomiutstndmn.supabase.co/functions/v1/suivi-commandes-web',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZjdHJtY2t6aW9taXV0c3RuZG1uIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5MDUxNDcsImV4cCI6MjA5ODQ4MTE0N30.YhYsHtQyrgyIGMAy8sXHGx0z9Q6Vft8wFtOU6waxNKw',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_verifier_commandes_shopify_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $cron$
);
