-- File d'impression des pin's personnalisés (travail de nuit du 2026-12-10, à valider) : chaque
-- photo déposée par un client (propriété de ligne Shopify « Photo personnalisée ») peut être
-- marquée « imprimée » depuis le Hub (/pins-perso). Une ligne = une photo imprimée ; l'absence de
-- ligne = encore à imprimer. Table purement additive, rien d'existant n'est modifié.
create table if not exists public.pins_perso_impressions (
  image_url text primary key,
  shopify_id bigint not null,
  commande_nom text,
  imprime_le timestamptz not null default now(),
  imprime_par uuid references auth.users(id) default auth.uid()
);

alter table public.pins_perso_impressions enable row level security;

drop policy if exists "pins_perso_impressions_admin" on public.pins_perso_impressions;
create policy "pins_perso_impressions_admin" on public.pins_perso_impressions
  for all using (public.is_admin()) with check (public.is_admin());
