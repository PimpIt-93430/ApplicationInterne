-- 0152 : mails « maison » pour remplacer Brevo (demande du propriétaire, 2026-12-11).
-- Inscrits du pop-up du site (consentement RGPD), file d'envoi (bienvenue + relances), envoi par
-- Amazon SES Paris ou Resend depuis le Hub. L'envoi réel reste COUPÉ tant que MAILS_ACTIFS n'est
-- pas à « true » sur Railway : en attendant, les mails sont seulement « simulés » (enregistrés).
-- Additive : nouvelles tables.

create table if not exists public.mail_abonnes (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,             -- toujours en minuscules
  prenom text,
  langue text not null default 'fr',
  pays text,
  source text,                            -- 'popup-site', 'import-brevo', 'pop-up-magasin'…
  consentement_le timestamptz not null default now(),
  consentement_texte text,                -- la phrase affichée au moment de l'inscription
  ip text,
  jeton uuid not null default gen_random_uuid() unique,  -- lien de désinscription
  desinscrit_le timestamptz,
  rebond_le timestamptz,                  -- adresse invalide / plainte : on n'envoie plus
  dernier_envoi_le timestamptz,
  cree_le timestamptz not null default now()
);
create index if not exists mail_abonnes_actifs_idx on public.mail_abonnes (cree_le desc) where desinscrit_le is null;

create table if not exists public.mail_envois (
  id uuid primary key default gen_random_uuid(),
  abonne_id uuid references public.mail_abonnes(id) on delete cascade,
  email text not null,
  modele text not null,                   -- 'bienvenue', 'relance_j2', 'relance_j5', 'newsletter'…
  campagne text,                          -- pour les newsletters
  sujet text,
  statut text not null default 'planifie'
    check (statut in ('planifie', 'simule', 'envoye', 'annule', 'erreur')),
  planifie_pour timestamptz not null default now(),
  envoye_le timestamptz,
  fournisseur text,                       -- 'ses', 'resend', 'simulation'
  message_id text,
  erreur text,
  cle_unique text unique,                 -- ex. 'bienvenue:<abonne>' : jamais deux fois le même mail
  cree_le timestamptz not null default now()
);
create index if not exists mail_envois_a_faire_idx on public.mail_envois (planifie_pour) where statut = 'planifie';

alter table public.mail_abonnes enable row level security;
alter table public.mail_envois enable row level security;
create policy mail_abonnes_admin on public.mail_abonnes for all using (is_admin()) with check (is_admin());
create policy mail_envois_admin on public.mail_envois for all using (is_admin()) with check (is_admin());
-- L'inscription publique et la désinscription passent par les routes du Hub (clé service), pas par anon.
