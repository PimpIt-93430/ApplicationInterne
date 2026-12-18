-- Copie de Brevo dans le Hub (2026-12-18) : modèles de mails (repris de Brevo, modifiables),
-- campagnes (envoi à une cible d'abonnés) et données propres à un envoi (articles d'un panier
-- abandonné, lien de reprise). Appliquée en direct.
create table if not exists public.mail_modeles (
  cle text primary key,
  libelle text not null,
  quand text,
  sujet text not null,
  html text not null,
  actif boolean not null default false,
  brevo_id integer,
  maj_le timestamptz not null default now()
);

create table if not exists public.mail_campagnes (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  sujet text not null,
  html text not null,
  cible jsonb not null default '{}'::jsonb,
  statut text not null default 'brouillon' check (statut in ('brouillon', 'programmee', 'en_cours', 'envoyee', 'annulee')),
  programmee_pour timestamptz,
  nb_cibles integer,
  brevo_id integer,
  brevo_stats jsonb,
  cree_par uuid references public.profiles(id),
  cree_le timestamptz not null default now(),
  lancee_le timestamptz
);

alter table public.mail_envois add column if not exists donnees jsonb;
create index if not exists mail_envois_campagne_idx on public.mail_envois (campagne) where campagne is not null;
create index if not exists mail_envois_email_modele_idx on public.mail_envois (email, modele, cree_le desc);

alter table public.mail_modeles enable row level security;
alter table public.mail_campagnes enable row level security;
drop policy if exists mail_modeles_admin on public.mail_modeles;
create policy mail_modeles_admin on public.mail_modeles for all using (is_admin()) with check (is_admin());
drop policy if exists mail_campagnes_admin on public.mail_campagnes;
create policy mail_campagnes_admin on public.mail_campagnes for all using (is_admin()) with check (is_admin());
