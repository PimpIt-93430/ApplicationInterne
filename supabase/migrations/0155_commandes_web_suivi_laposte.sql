-- Suivi La Poste des commandes web (retour utilisateur du 2026-12-15) : la fonction
-- suivi-laposte-commandes-web lit toutes les heures le suivi (API trackedItemStatus) des
-- commandes web La Poste. Au premier vrai scan (tout événement autre que DR1 « prête à prendre en
-- charge »), la date est enregistrée et la commande passe en « faite » si elle ne l'était pas
-- (faite_par_laposte = true, faite_par reste vide). Une commande sans scan 4 jours après
-- l'impression ressort en alerte dans l'appli (onglet Vérif des Commandes web).

alter table public.commandes_web
  add column if not exists laposte_premier_scan_at timestamptz,
  add column if not exists suivi_dernier_libelle text,
  add column if not exists suivi_verifie_at timestamptz,
  add column if not exists faite_par_laposte boolean not null default false;

create index if not exists commandes_web_laposte_sans_scan_idx
  on public.commandes_web (lot_at)
  where source = 'laposte' and laposte_premier_scan_at is null;

select cron.schedule(
  'suivi-laposte-commandes-web',
  '17 * * * *',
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
