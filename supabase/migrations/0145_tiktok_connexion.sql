-- Connexion à l'API TikTok Shop (travail de nuit du 2026-12-10, à valider) : jetons OAuth de la
-- boutique (obtenus quand le propriétaire clique « Autoriser » depuis le Hub, /tiktok-shop/analyse)
-- + boutiques autorisées (shop_cipher, requis par toutes les API 202309). Singleton par boutique.
-- Lecture/écriture réservées aux admins (RLS) : les jetons ne sortent jamais vers le client, le Hub
-- les lit côté serveur uniquement. Table purement additive.
create table if not exists public.tiktok_connexion (
  id boolean primary key default true,
  access_token text not null,
  access_token_expire_le timestamptz not null,
  refresh_token text not null,
  refresh_token_expire_le timestamptz not null,
  open_id text,
  seller_name text,
  seller_base_region text,
  mis_a_jour_le timestamptz not null default now(),
  constraint tiktok_connexion_singleton check (id)
);

create table if not exists public.tiktok_boutiques (
  shop_id text primary key,
  shop_cipher text not null,
  nom text,
  region text,
  seller_type text,
  code text,
  mis_a_jour_le timestamptz not null default now()
);

-- Historique importé (commandes, relevés financiers) : brut JSON + quelques colonnes clés pour
-- l'analyse. Rempli par l'import du Hub une fois le jeton obtenu.
create table if not exists public.tiktok_commandes (
  order_id text primary key,
  shop_id text,
  statut text,
  cree_le timestamptz,
  paye_le timestamptz,
  devise text,
  total numeric,
  sous_total_produits numeric,
  frais_livraison_client numeric,
  remises_vendeur numeric,
  remises_plateforme numeric,
  pays text,
  nb_articles int,
  type_livraison text,
  brut jsonb not null,
  importe_le timestamptz not null default now()
);
create index if not exists tiktok_commandes_cree_le_idx on public.tiktok_commandes (cree_le desc);

create table if not exists public.tiktok_transactions (
  id text primary key,
  statement_id text,
  order_id text,
  type text,
  date timestamptz,
  devise text,
  montant_regle numeric,
  revenu numeric,
  frais numeric,
  frais_expedition numeric,
  brut jsonb not null,
  importe_le timestamptz not null default now()
);
create index if not exists tiktok_transactions_order_idx on public.tiktok_transactions (order_id);

alter table public.tiktok_connexion enable row level security;
alter table public.tiktok_boutiques enable row level security;
alter table public.tiktok_commandes enable row level security;
alter table public.tiktok_transactions enable row level security;

drop policy if exists "tiktok_connexion_admin" on public.tiktok_connexion;
create policy "tiktok_connexion_admin" on public.tiktok_connexion
  for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "tiktok_boutiques_admin" on public.tiktok_boutiques;
create policy "tiktok_boutiques_admin" on public.tiktok_boutiques
  for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "tiktok_commandes_admin" on public.tiktok_commandes;
create policy "tiktok_commandes_admin" on public.tiktok_commandes
  for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists "tiktok_transactions_admin" on public.tiktok_transactions;
create policy "tiktok_transactions_admin" on public.tiktok_transactions
  for all using (public.is_admin()) with check (public.is_admin());
