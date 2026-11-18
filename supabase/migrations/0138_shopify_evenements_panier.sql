-- Ajouts au panier par page (retour utilisateur du 2026-11-18) : Shopify ne garde que la page
-- d'entrée d'une visite, jamais la page où le bouton "Ajouter au panier" a été cliqué. Un pixel
-- personnalisé Shopify (Paramètres > Événements clients) écrit ici chaque ajout au panier (page
-- exacte, produit, quantité) et chaque commande terminée (pour savoir quels ajouts ont abouti).
-- Écriture seule pour le site (clé publique anon), lecture réservée aux admins (Hub > Ajouts au panier).

create table if not exists public.shopify_evenements_panier (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  evenement text not null check (evenement in ('ajout', 'commande')),
  client_id text check (char_length(client_id) <= 100),      -- identifiant anonyme du visiteur (pixel Shopify)
  page_path text check (char_length(page_path) <= 500),
  page_url text check (char_length(page_url) <= 1000),
  referrer text check (char_length(referrer) <= 1000),
  produit_id text check (char_length(produit_id) <= 50),
  produit_titre text check (char_length(produit_titre) <= 300),
  variante_id text check (char_length(variante_id) <= 50),
  variante_titre text check (char_length(variante_titre) <= 300),
  sku text check (char_length(sku) <= 100),
  quantite integer check (quantite between 0 and 1000),
  prix numeric(10, 2) check (prix between 0 and 100000),
  commande_id text check (char_length(commande_id) <= 50),
  lignes jsonb check (lignes is null or octet_length(lignes::text) <= 20000)
);

create index if not exists shopify_evenements_panier_date_idx on public.shopify_evenements_panier (created_at desc);
create index if not exists shopify_evenements_panier_client_idx on public.shopify_evenements_panier (client_id, created_at);

alter table public.shopify_evenements_panier enable row level security;

drop policy if exists shopify_evenements_panier_insertion on public.shopify_evenements_panier;
create policy shopify_evenements_panier_insertion on public.shopify_evenements_panier
  for insert to anon, authenticated with check (true);

drop policy if exists shopify_evenements_panier_lecture on public.shopify_evenements_panier;
create policy shopify_evenements_panier_lecture on public.shopify_evenements_panier
  for select to authenticated using (public.is_admin());

drop policy if exists shopify_evenements_panier_suppression on public.shopify_evenements_panier;
create policy shopify_evenements_panier_suppression on public.shopify_evenements_panier
  for delete to authenticated using (public.is_admin());

grant insert on public.shopify_evenements_panier to anon, authenticated;
grant select, delete on public.shopify_evenements_panier to authenticated;

-- Statistiques pour le Hub (sécurité de l'appelant : seul un admin voit des lignes).
-- Un ajout "a abouti" si le même visiteur a passé une commande dans les 7 jours qui suivent.
create or replace function public.stats_ajouts_panier_par_page(p_depuis timestamptz)
returns table (page_path text, ajouts bigint, articles bigint, visiteurs bigint, visiteurs_commande bigint)
language sql stable security invoker set search_path to 'public' as $$
  select
    a.page_path,
    count(*) as ajouts,
    coalesce(sum(a.quantite), 0) as articles,
    count(distinct a.client_id) as visiteurs,
    count(distinct a.client_id) filter (
      where exists (
        select 1 from public.shopify_evenements_panier c
        where c.evenement = 'commande' and c.client_id = a.client_id
          and c.created_at >= a.created_at and c.created_at < a.created_at + interval '7 days'
      )
    ) as visiteurs_commande
  from public.shopify_evenements_panier a
  where a.evenement = 'ajout' and a.created_at >= p_depuis
  group by a.page_path
  order by ajouts desc;
$$;

create or replace function public.stats_ajouts_panier_par_produit(p_depuis timestamptz)
returns table (page_path text, produit_titre text, variante_titre text, sku text, ajouts bigint, articles bigint)
language sql stable security invoker set search_path to 'public' as $$
  select a.page_path, a.produit_titre, a.variante_titre, a.sku, count(*) as ajouts, coalesce(sum(a.quantite), 0) as articles
  from public.shopify_evenements_panier a
  where a.evenement = 'ajout' and a.created_at >= p_depuis
  group by a.page_path, a.produit_titre, a.variante_titre, a.sku
  order by ajouts desc
  limit 500;
$$;

grant execute on function public.stats_ajouts_panier_par_page(timestamptz) to authenticated;
grant execute on function public.stats_ajouts_panier_par_produit(timestamptz) to authenticated;
