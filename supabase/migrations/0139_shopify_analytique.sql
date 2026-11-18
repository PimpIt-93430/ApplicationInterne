-- Analytique complète du site pimp-it.store (retour utilisateur du 2026-11-18 : "un pixel avec
-- énormément d'analyses comme le font les grosses marques"). Le pixel personnalisé Shopify
-- (scripts/shopify-pixel-analytique.js) écrit ici TOUS les événements standard : pages vues,
-- produits/collections vus, recherches, ajouts/retraits panier, chaque étape du paiement, commandes,
-- erreurs affichées au paiement — avec la session, la source d'acquisition (UTM, identifiants de
-- clic des pubs, navigateur intégré TikTok/Instagram…), l'appareil et la page exacte.
-- Écriture seule pour le site (clé publique anon), lecture admins uniquement (Hub > Statistiques
-- site, via stats_site()). Remplace shopify_evenements_panier (0138), gardée vide pour l'historique.

create table if not exists public.shopify_evenements (
  id bigint generated always as identity primary key,
  recu_le timestamptz not null default now(),
  horodatage timestamptz,                 -- heure de l'événement côté navigateur
  evenement varchar(60) not null,         -- nom de l'événement standard Shopify (page_viewed…)
  session_id varchar(60),                 -- session : 30 min d'inactivité = nouvelle session
  client_id varchar(100),                 -- visiteur anonyme (identifiant du pixel Shopify)
  nouvelle_session boolean,
  page_path varchar(500),
  page_titre varchar(300),
  -- Attribution de la session (figée au premier événement de la session, répétée ensuite)
  source varchar(100),
  medium varchar(100),
  campagne varchar(200),
  contenu varchar(200),
  terme varchar(200),
  click_id varchar(20),                   -- fbclid / ttclid / gclid / sccid… (type seulement)
  page_entree varchar(500),
  referrer varchar(500),                  -- domaine référent de la session
  -- Appareil
  appareil varchar(20),                   -- mobile / tablette / ordinateur
  os varchar(30),
  navigateur varchar(40),                 -- dont navigateurs intégrés (TikTok, Instagram…)
  largeur_ecran integer,
  langue varchar(20),
  -- Produit / panier / commande
  produit_id varchar(60),
  produit_titre varchar(300),
  variante_id varchar(60),
  variante_titre varchar(300),
  sku varchar(100),
  type_produit varchar(100),
  quantite integer check (quantite between -1000 and 1000),
  valeur numeric(12, 2) check (valeur between -1000000 and 1000000),
  devise varchar(10),
  commande_id varchar(60),
  recherche varchar(200),
  pays varchar(10),
  donnees jsonb check (donnees is null or octet_length(donnees::text) <= 30000)
);

create index if not exists shopify_evenements_recu_idx on public.shopify_evenements (recu_le desc);
create index if not exists shopify_evenements_type_idx on public.shopify_evenements (evenement, recu_le desc);
create index if not exists shopify_evenements_session_idx on public.shopify_evenements (session_id);

alter table public.shopify_evenements enable row level security;

drop policy if exists shopify_evenements_insertion on public.shopify_evenements;
create policy shopify_evenements_insertion on public.shopify_evenements
  for insert to anon, authenticated with check (true);

drop policy if exists shopify_evenements_lecture on public.shopify_evenements;
create policy shopify_evenements_lecture on public.shopify_evenements
  for select to authenticated using (public.is_admin());

drop policy if exists shopify_evenements_suppression on public.shopify_evenements;
create policy shopify_evenements_suppression on public.shopify_evenements
  for delete to authenticated using (public.is_admin());

grant insert on public.shopify_evenements to anon, authenticated;
grant select, delete on public.shopify_evenements to authenticated;

-- Conservation : 13 mois (comparaison d'une année sur l'autre), purge chaque nuit.
do $$
begin
  perform cron.unschedule('purge-shopify-evenements');
exception when others then null;
end $$;
select cron.schedule(
  'purge-shopify-evenements',
  '17 4 * * *',
  $$delete from public.shopify_evenements where recu_le < now() - interval '400 days'$$
);

-- Tout le tableau de bord en un appel (sécurité de l'appelant : seul un admin voit des lignes).
create or replace function public.stats_site(p_depuis timestamptz, p_jusqua timestamptz default now())
returns jsonb
language sql stable security invoker set search_path to 'public' as $$
with
e as (
  select * from public.shopify_evenements where recu_le >= p_depuis and recu_le < p_jusqua
),
s as (
  select
    session_id,
    (array_agg(client_id order by recu_le))[1] as client_id,
    (array_agg(source order by recu_le))[1] as source,
    (array_agg(medium order by recu_le))[1] as medium,
    (array_agg(campagne order by recu_le) filter (where campagne is not null))[1] as campagne,
    (array_agg(page_entree order by recu_le))[1] as page_entree,
    (array_agg(appareil order by recu_le))[1] as appareil,
    (array_agg(navigateur order by recu_le))[1] as navigateur,
    min(recu_le) as debut,
    max(recu_le) as fin,
    count(*) filter (where evenement = 'page_viewed') as pages,
    bool_or(evenement = 'product_viewed') as vu_produit,
    bool_or(evenement = 'product_added_to_cart') as panier,
    bool_or(evenement = 'checkout_started') as paiement,
    max(valeur) filter (where evenement = 'checkout_started') as valeur_paiement
  from e
  where session_id is not null
  group by session_id
),
cmd as (
  select distinct on (commande_id) commande_id, session_id, valeur, recu_le, pays, donnees
  from e
  where evenement = 'checkout_completed' and commande_id is not null
  order by commande_id, recu_le
),
s2 as (
  select s.*, coalesce(c.nb, 0) as commandes, coalesce(c.ca, 0) as ca
  from s
  left join (select session_id, count(*) as nb, sum(valeur) as ca from cmd group by session_id) c using (session_id)
),
lignes_achetees as (
  select l->>'titre' as titre, sum(coalesce((l->>'quantite')::int, 0)) as achetes,
         sum(coalesce((l->>'quantite')::int, 0) * coalesce((l->>'prix')::numeric, 0)) as ca
  from cmd, jsonb_array_elements(coalesce(cmd.donnees->'lignes', '[]'::jsonb)) l
  group by 1
),
produits as (
  select produit_titre as titre,
         count(*) filter (where evenement = 'product_viewed') as vues,
         count(distinct session_id) filter (where evenement = 'product_viewed') as sessions_vue,
         count(*) filter (where evenement = 'product_added_to_cart') as ajouts,
         coalesce(sum(quantite) filter (where evenement = 'product_added_to_cart'), 0) as articles_ajoutes,
         count(*) filter (where evenement = 'product_removed_from_cart') as retraits
  from e
  where produit_titre is not null
  group by 1
)
select jsonb_build_object(
  'dernier_evenement', (select max(recu_le) from public.shopify_evenements),
  'kpis', (
    select jsonb_build_object(
      'sessions', count(*),
      'visiteurs', count(distinct client_id),
      'visiteurs_revenants', (select count(*) from (select client_id from s where client_id is not null group by client_id having count(*) > 1) r),
      'pages_vues', (select count(*) from e where evenement = 'page_viewed'),
      'pages_par_session', round(avg(pages), 2),
      'duree_moyenne_s', round(coalesce(avg(extract(epoch from fin - debut)) filter (where pages > 1), 0)),
      'rebonds', count(*) filter (where pages <= 1 and not panier),
      'sessions_produit', count(*) filter (where vu_produit),
      'sessions_panier', count(*) filter (where panier),
      'sessions_paiement', count(*) filter (where paiement),
      'sessions_commande', count(*) filter (where commandes > 0),
      'commandes', (select count(*) from cmd),
      'ca', (select coalesce(sum(valeur), 0) from cmd),
      'paiements_abandonnes', count(*) filter (where paiement and commandes = 0),
      'valeur_abandonnee', coalesce(sum(valeur_paiement) filter (where paiement and commandes = 0), 0),
      'retraits_panier', (select count(*) from e where evenement = 'product_removed_from_cart')
    ) from s2
  ),
  'entonnoir', (
    select jsonb_agg(jsonb_build_object('etape', x.n, 'sessions',
      (select count(distinct session_id) from e where evenement = x.n)) order by x.o)
    from unnest(array['page_viewed', 'product_viewed', 'product_added_to_cart', 'cart_viewed', 'checkout_started',
                      'checkout_contact_info_submitted', 'checkout_address_info_submitted',
                      'checkout_shipping_info_submitted', 'payment_info_submitted', 'checkout_completed'])
      with ordinality as x(n, o)
  ),
  'sources', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(source, '(inconnue)') as source, coalesce(medium, '') as medium, count(*) as sessions,
             count(*) filter (where pages <= 1 and not panier) as rebonds,
             count(*) filter (where panier) as paniers, sum(commandes) as commandes, sum(ca) as ca
      from s2 group by 1, 2 order by count(*) desc limit 30
    ) t
  ),
  'campagnes', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(source, '?') as source, campagne, count(*) as sessions,
             count(*) filter (where panier) as paniers, sum(commandes) as commandes, sum(ca) as ca
      from s2 where campagne is not null group by 1, 2 order by count(*) desc limit 30
    ) t
  ),
  'appareils', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(appareil, '?') as appareil, coalesce(navigateur, '?') as navigateur, count(*) as sessions,
             count(*) filter (where panier) as paniers, sum(commandes) as commandes, sum(ca) as ca
      from s2 group by 1, 2 order by count(*) desc limit 20
    ) t
  ),
  'pages_entree', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(page_entree, '?') as page, count(*) as sessions,
             count(*) filter (where pages <= 1 and not panier) as rebonds,
             count(*) filter (where panier) as paniers, sum(commandes) as commandes, sum(ca) as ca
      from s2 group by 1 order by count(*) desc limit 30
    ) t
  ),
  'pages_vues', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select page_path as page, count(*) as vues, count(distinct session_id) as sessions
      from e where evenement = 'page_viewed' group by 1 order by count(*) desc limit 30
    ) t
  ),
  'pages_ajout', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select page_path as page, count(*) as ajouts, coalesce(sum(quantite), 0) as articles,
             count(distinct session_id) as sessions
      from e where evenement = 'product_added_to_cart' group by 1 order by count(*) desc limit 30
    ) t
  ),
  'produits', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(p.titre, a.titre) as titre, coalesce(p.vues, 0) as vues, coalesce(p.sessions_vue, 0) as sessions_vue,
             coalesce(p.ajouts, 0) as ajouts, coalesce(p.articles_ajoutes, 0) as articles_ajoutes,
             coalesce(p.retraits, 0) as retraits, coalesce(a.achetes, 0) as achetes, coalesce(a.ca, 0) as ca
      from produits p full join lignes_achetees a on a.titre = p.titre
      order by coalesce(p.ajouts, 0) + coalesce(a.achetes, 0) desc, coalesce(p.vues, 0) desc limit 50
    ) t
  ),
  'recherches', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select lower(trim(recherche)) as terme, count(*) as nb,
             round(avg(nullif(donnees->>'nb_resultats', '')::int), 1) as resultats_moyens
      from e where evenement = 'search_submitted' and recherche is not null
      group by 1 order by count(*) desc limit 40
    ) t
  ),
  'par_jour', (
    select coalesce(jsonb_agg(t order by t.jour), '[]'::jsonb) from (
      select (debut at time zone 'Europe/Paris')::date as jour, count(*) as sessions,
             count(*) filter (where panier) as paniers, sum(commandes) as commandes, sum(ca) as ca
      from s2 group by 1
    ) t
  ),
  'par_heure', (
    select coalesce(jsonb_agg(t order by t.heure), '[]'::jsonb) from (
      select extract(hour from debut at time zone 'Europe/Paris')::int as heure, count(*) as sessions,
             sum(commandes) as commandes, sum(ca) as ca
      from s2 group by 1
    ) t
  ),
  'par_jour_semaine', (
    select coalesce(jsonb_agg(t order by t.jour), '[]'::jsonb) from (
      select extract(isodow from debut at time zone 'Europe/Paris')::int as jour, count(*) as sessions,
             sum(commandes) as commandes, sum(ca) as ca
      from s2 group by 1
    ) t
  ),
  'pays', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(pays, '?') as pays, count(*) as commandes, sum(valeur) as ca
      from cmd group by 1 order by count(*) desc limit 20
    ) t
  ),
  'codes_promo', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select code, count(*) as commandes, sum(c.valeur) as ca
      from cmd c, jsonb_array_elements_text(coalesce(c.donnees->'codes', '[]'::jsonb)) code
      group by 1 order by count(*) desc limit 20
    ) t
  ),
  'erreurs_paiement', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(donnees->>'message', '?') as message, coalesce(donnees->>'cible', '') as cible, count(*) as nb
      from e where evenement = 'alert_displayed' group by 1, 2 order by count(*) desc limit 20
    ) t
  ),
  'livraisons', (
    select coalesce(jsonb_agg(t), '[]'::jsonb) from (
      select coalesce(donnees->>'livraison', '?') as livraison, count(*) as commandes,
             round(avg(nullif(donnees->>'frais_livraison', '')::numeric), 2) as frais_moyens
      from cmd group by 1 order by count(*) desc limit 15
    ) t
  )
);
$$;

grant execute on function public.stats_site(timestamptz, timestamptz) to authenticated;
