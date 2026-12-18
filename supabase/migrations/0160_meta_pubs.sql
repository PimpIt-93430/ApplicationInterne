-- Pubs Meta dans le Hub (2026-12-18) : Analyse > Pubs Meta (lecture) et Tâches quotidiennes >
-- Optimiser les pubs Meta (conseils + budgets). Admins seulement. Appliquée en direct.

-- Seuils des conseils (une seule ligne).
create table if not exists public.meta_pub_reglages (
  id boolean primary key default true check (id),
  roas_bas numeric not null default 1.8,   -- en dessous : rouge, on baisse le budget
  roas_haut numeric not null default 3,    -- au-dessus : vert, on monte le budget
  pas_pct integer not null default 20,     -- de combien on monte / baisse (en %)
  depense_min_pause numeric not null default 20, -- dépense sans aucune vente avant de proposer la pause (€)
  mis_a_jour_le timestamptz not null default now()
);
insert into public.meta_pub_reglages (id) values (true) on conflict do nothing;
alter table public.meta_pub_reglages enable row level security;
drop policy if exists meta_pub_reglages_admin on public.meta_pub_reglages;
create policy meta_pub_reglages_admin on public.meta_pub_reglages
  for all to authenticated using (is_admin()) with check (is_admin());

-- Historique de chaque changement envoyé à Meta (pour savoir qui a fait quoi et pouvoir annuler).
create table if not exists public.meta_pub_historique (
  id uuid primary key default gen_random_uuid(),
  objet_id text not null,           -- id Meta de la campagne / de l'ensemble / de la pub
  objet_type text not null check (objet_type in ('campagne', 'ensemble', 'pub')),
  objet_nom text not null,
  champ text not null check (champ in ('budget', 'statut')),
  avant text,                       -- budget en centimes ou statut (ACTIVE / PAUSED)
  apres text not null,
  raison text,                      -- le conseil appliqué, ou « à la main »
  fait_par uuid references public.profiles(id),
  fait_le timestamptz not null default now(),
  annule_le timestamptz
);
create index if not exists meta_pub_historique_fait_le on public.meta_pub_historique (fait_le desc);
alter table public.meta_pub_historique enable row level security;
drop policy if exists meta_pub_historique_admin on public.meta_pub_historique;
create policy meta_pub_historique_admin on public.meta_pub_historique
  for all to authenticated using (is_admin()) with check (is_admin());
