-- 0148 : analyse TikTok complète (demande du 2026-12-11 : « faut tout prendre en compte, GMV etc. »).
-- 1) Colonnes de détail sur tiktok_transactions, tirées du JSON de chaque paiement TikTok (ventes au
--    prix affiché, remboursements, réductions, port payé par le client / offert par TikTok,
--    commission, Promotion Smart, affiliés, pub GMV Max). Colonnes simples (des colonnes générées
--    réécrivaient toute la table et dépassaient le délai) : remplies ici, puis par l'import du Hub.
-- 2) tiktok_pub_mensuelle : pub TikTok payée par carte (relevée sur Qonto par le Hub), par mois.
-- 3) tiktok_analyse() renvoie ce détail par mois, avec le nombre d'articles et la pub.
-- Additive : nouvelles colonnes, nouvelle table, fonction remplacée.

alter table public.tiktok_transactions
  add column if not exists ventes_brutes numeric,
  add column if not exists remboursements numeric,
  add column if not exists reductions_vendeur numeric,
  add column if not exists port_client numeric,
  add column if not exists port_tiktok numeric,
  add column if not exists commission numeric,
  add column if not exists promo_smart numeric,
  add column if not exists affilies numeric,
  add column if not exists pub_gmv_max numeric;

create table if not exists public.tiktok_pub_mensuelle (
  mois text primary key,               -- 'YYYY-MM'
  montant numeric not null default 0,  -- € payés (positif)
  nb_paiements int not null default 0,
  mis_a_jour_le timestamptz not null default now()
);
alter table public.tiktok_pub_mensuelle enable row level security;
create policy tiktok_pub_mensuelle_admin on public.tiktok_pub_mensuelle
  for all using (is_admin()) with check (is_admin());

-- Remplissage des paiements déjà importés.
with v as (select id,
  coalesce(nullif(brut #>> '{revenue_breakdown,subtotal_before_discount_amount}',''),'0')::numeric vb,
  coalesce(nullif(brut #>> '{revenue_breakdown,refund_subtotal_before_discount_amount}',''),'0')::numeric rb,
  coalesce(nullif(brut #>> '{revenue_breakdown,seller_discount_amount}',''),'0')::numeric + coalesce(nullif(brut #>> '{revenue_breakdown,seller_discount_refund_amount}',''),'0')::numeric rv,
  coalesce(nullif(brut #>> '{shipping_cost_breakdown,customer_paid_shipping_fee_amount}',''),'0')::numeric pc,
  coalesce(nullif(brut #>> '{shipping_cost_breakdown,shipping_fee_discount_amount}',''),'0')::numeric + coalesce(nullif(brut #>> '{shipping_cost_breakdown,tiktok_shop_shipping_incentive_amount}',''),'0')::numeric pt,
  coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,platform_commission_amount}',''),'0')::numeric co,
  coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,smart_promotion_fee_amount}',''),'0')::numeric ps,
  coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,affiliate_commission_amount}',''),'0')::numeric + coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,affiliate_ads_commission_amount}',''),'0')::numeric + coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,affiliate_partner_commission_amount}',''),'0')::numeric + coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,external_affiliate_marketing_fee_amount}',''),'0')::numeric af,
  coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,gmv_max_ad_fee_amount}',''),'0')::numeric + coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,tap_shop_ads_commission}',''),'0')::numeric + coalesce(nullif(brut #>> '{fee_tax_breakdown,fee,gmv_max_coupon_fee}',''),'0')::numeric gm
  from public.tiktok_transactions where ventes_brutes is null)
update public.tiktok_transactions t set ventes_brutes=v.vb, remboursements=v.rb, reductions_vendeur=v.rv, port_client=v.pc,
  port_tiktok=v.pt, commission=v.co, promo_smart=v.ps, affilies=v.af, pub_gmv_max=v.gm
from v where t.id = v.id;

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
    select to_char(c.cree_le, 'YYYY-MM') as mois, sum(a.quantite) as articles
    from tiktok_commande_articles a join c on c.order_id = a.order_id and not c.annulee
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
