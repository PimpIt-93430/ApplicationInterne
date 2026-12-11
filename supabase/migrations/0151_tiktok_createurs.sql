-- 0151 : créateurs TikTok repérés par l'assistant (API Affiliate, lecture seule), pour préparer des
-- invitations « à valider » (objectif du propriétaire, 2026-12-11). Aucune invitation n'est envoyée
-- depuis cette table. Additive : nouvelle table.

create table if not exists public.tiktok_createurs (
  createur_id text not null,            -- identifiant TikTok du créateur
  region text not null,                 -- marché de la boutique qui l'a trouvé (FR, BE, DE…)
  pseudo text,
  nom text,
  abonnes bigint,
  gmv numeric,                          -- ventes générées (fourchette basse si TikTok donne une fourchette)
  ventes_unites bigint,
  vues_moyennes bigint,
  categories text[],
  avatar text,
  deja_collabore boolean,               -- a déjà vendu nos produits
  score numeric,                        -- note de l'assistant pour trier
  brut jsonb,
  vu_le timestamptz not null default now(),
  primary key (createur_id, region)
);
create index if not exists tiktok_createurs_score_idx on public.tiktok_createurs (region, score desc nulls last);

alter table public.tiktok_createurs enable row level security;
create policy tiktok_createurs_admin on public.tiktok_createurs
  for all using (is_admin()) with check (is_admin());
