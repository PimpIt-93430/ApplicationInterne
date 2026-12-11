-- 0149 : tiktok_analyse() compte aussi, par mois, les pin's à l'unité, les packs et le nombre de pin's
-- qu'ils contiennent (lu dans le nom : « Pack 11 Pin's », « Mini pack de 3 pin's » ; 10 si absent),
-- les paires de Crocs et les fourrures (nom qui commence par « Crocs » / « Fourrure »)
-- — pour le coût de la marchandise (demande du 2026-12-11).
-- Additive : fonction remplacée, mêmes droits.

create or replace function public.tiktok_analyse()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  resultat jsonb;
begin
  if not is_admin() then
    raise exception 'Accès réservé aux admins';
  end if;

  with c as (
    select order_id, cree_le, coalesce(total, 0) as total, coalesce(pays, '??') as pays,
           statut in ('CANCELLED', 'CANCEL') as annulee
    from tiktok_commandes
  ),
  m_c as (
    select to_char(cree_le, 'YYYY-MM') as mois,
           count(*) as commandes,
           count(*) filter (where annulee) as annulees,
           coalesce(sum(total) filter (where not annulee), 0) as paye_clients
    from c where cree_le is not null group by 1
  ),
  m_a as (
    select to_char(c.cree_le, 'YYYY-MM') as mois,
           sum(a.quantite) as articles,
           sum(a.quantite) filter (where k.genre = 'pin') as pins_unite,
           sum(a.quantite) filter (where k.genre = 'pack') as packs,
           sum(a.quantite * k.nb) filter (where k.genre = 'pack') as pins_packs,
           sum(a.quantite) filter (where k.genre = 'crocs') as crocs,
           sum(a.quantite) filter (where k.genre = 'fourrure') as fourrures
    from tiktok_commande_articles a
    join c on c.order_id = a.order_id and not c.annulee
    cross join lateral (
      select case
               when a.produit ~* '^crocs' then 'crocs'
               when a.produit ~* '^fourrure' then 'fourrure'
               when a.produit ~* '\m(pack|lot|coffret)\M' then 'pack'
               else 'pin'
             end as genre,
             -- « Pack 11 Pin's… », « Mini pack de 3 pin's… » ; pack sans nombre : 10 pin's.
             coalesce((substring(a.produit from '(?i)(\d+)\s*pin'))::int, 10) as nb
    ) k
    group by 1
  ),
  m_t as (
    select to_char(date, 'YYYY-MM') as mois,
           sum(coalesce(montant_regle, 0)) as verse,
           sum(ventes_brutes) as ventes_brutes,
           sum(remboursements) as remboursements,
           sum(reductions_vendeur) as reductions_vendeur,
           sum(port_client) as port_client,
           sum(port_tiktok) as port_tiktok,
           sum(coalesce(frais_expedition, 0)) as port_net,
           sum(coalesce(frais, 0)) as frais,
           sum(commission) as commission,
           sum(promo_smart) as promo_smart,
           sum(affilies) as affilies,
           sum(pub_gmv_max) as pub_gmv_max,
           sum(coalesce(revenu, 0)) as revenu
    from tiktok_transactions where date is not null group by 1
  ),
  mois as (
    select mois from m_c union select mois from m_t union select mois from tiktok_pub_mensuelle
  ),
  lm as (
    select m.mois,
           coalesce(m_c.commandes, 0) as commandes, coalesce(m_c.annulees, 0) as annulees,
           coalesce(m_c.paye_clients, 0) as paye_clients, coalesce(m_a.articles, 0) as articles,
           coalesce(m_a.pins_unite, 0) as pins_unite, coalesce(m_a.packs, 0) as packs,
           coalesce(m_a.pins_packs, 0) as pins_packs, coalesce(m_a.crocs, 0) as crocs,
           coalesce(m_a.fourrures, 0) as fourrures,
           coalesce(m_t.verse, 0) as verse, coalesce(m_t.ventes_brutes, 0) as ventes_brutes,
           coalesce(m_t.remboursements, 0) as remboursements, coalesce(m_t.reductions_vendeur, 0) as reductions_vendeur,
           coalesce(m_t.port_client, 0) as port_client, coalesce(m_t.port_tiktok, 0) as port_tiktok,
           coalesce(m_t.port_net, 0) as port_net, coalesce(m_t.frais, 0) as frais,
           coalesce(m_t.commission, 0) as commission, coalesce(m_t.promo_smart, 0) as promo_smart,
           coalesce(m_t.affilies, 0) as affilies, coalesce(m_t.pub_gmv_max, 0) as pub_gmv_max,
           coalesce(m_t.revenu, 0) as revenu,
           coalesce(p.montant, 0) as pub_carte
    from mois m
    left join m_c on m_c.mois = m.mois
    left join m_a on m_a.mois = m.mois
    left join m_t on m_t.mois = m.mois
    left join tiktok_pub_mensuelle p on p.mois = m.mois
  ),
  lp as (
    select pays, count(*) as commandes, sum(total) as ca from c where not annulee group by pays
  ),
  prod as (
    select coalesce(a.sku_id, a.produit) as cle,
           min(coalesce(a.produit, '?') || coalesce(' — ' || a.variante, '')) as titre,
           min(a.seller_sku) as sku,
           sum(a.quantite) as quantite,
           sum(coalesce(a.prix, 0) * a.quantite) as ca,
           count(distinct a.order_id) as commandes
    from tiktok_commande_articles a
    join c on c.order_id = a.order_id and not c.annulee
    group by 1
  )
  select jsonb_build_object(
    'nbCommandes', (select count(*) from c),
    'annulees', (select count(*) from c where annulee),
    'premiere', (select min(cree_le) from c),
    'derniere', (select max(cree_le) from c),
    'dernierPaiement', (select max(date) from tiktok_transactions),
    'pubMajLe', (select max(mis_a_jour_le) from tiktok_pub_mensuelle),
    'parMois', (select coalesce(jsonb_agg(to_jsonb(lm) order by lm.mois), '[]'::jsonb) from lm),
    'parPays', (select coalesce(jsonb_agg(to_jsonb(lp) order by lp.ca desc), '[]'::jsonb) from lp),
    'produits', (select coalesce(jsonb_agg(to_jsonb(p) - 'cle' order by p.ca desc), '[]'::jsonb)
                 from (select * from prod order by ca desc limit 500) p)
  ) into resultat;

  return resultat;
end;
$$;

revoke execute on function public.tiktok_analyse() from public, anon;
grant execute on function public.tiktok_analyse() to authenticated;
