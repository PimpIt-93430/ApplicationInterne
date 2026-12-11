-- 0146 : fonction tiktok_analyse() — tous les chiffres de la page Hub « TikTok — Analyse » calculés
-- dans la base. Avant, le Hub lisait les commandes ligne par ligne et Supabase n'en renvoie que
-- 1 000 par requête (17 000+ commandes TikTok) : la page n'affichait qu'une petite partie.
-- Additive (nouvelle fonction), SECURITY INVOKER : les règles RLS des tables s'appliquent.

create or replace function public.tiktok_analyse()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
with c as (
  select order_id, cree_le, coalesce(total, 0) as total, coalesce(pays, '??') as pays, brut,
         statut in ('CANCELLED', 'CANCEL') as annulee
  from tiktok_commandes
),
m_c as (
  select coalesce(to_char(cree_le, 'YYYY-MM'), 'inconnu') as mois,
         count(*) as commandes,
         count(*) filter (where annulee) as annulees,
         coalesce(sum(total) filter (where not annulee), 0) as ca
  from c group by 1
),
m_t as (
  select coalesce(to_char(date, 'YYYY-MM'), 'inconnu') as mois,
         sum(coalesce(montant_regle, 0)) as verse,
         sum(coalesce(frais, 0)) as frais,
         sum(coalesce(frais_expedition, 0)) as expedition
  from tiktok_transactions group by 1
),
lm as (
  select coalesce(m_c.mois, m_t.mois) as mois,
         coalesce(m_c.commandes, 0) as commandes, coalesce(m_c.annulees, 0) as annulees,
         coalesce(m_c.ca, 0) as ca, coalesce(m_t.verse, 0) as verse,
         coalesce(m_t.frais, 0) as frais, coalesce(m_t.expedition, 0) as expedition
  from m_c full join m_t on m_t.mois = m_c.mois
),
lp as (
  select pays, count(*) as commandes, sum(total) as ca from c where not annulee group by pays
),
li as (
  select c.order_id, x
  from c, jsonb_array_elements(coalesce(c.brut -> 'line_items', '[]'::jsonb)) as x
  where not c.annulee
),
prod as (
  select coalesce(x ->> 'sku_id', x ->> 'product_name') as cle,
         min(coalesce(x ->> 'product_name', '?') || coalesce(' — ' || nullif(x ->> 'sku_name', ''), '')) as titre,
         min(x ->> 'seller_sku') as sku,
         sum(coalesce((x ->> 'quantity')::numeric, 1)) as quantite,
         sum(coalesce((x ->> 'sale_price')::numeric, 0) * coalesce((x ->> 'quantity')::numeric, 1)) as ca,
         count(distinct order_id) as commandes
  from li group by 1
)
select jsonb_build_object(
  'nbCommandes', (select count(*) from c),
  'annulees', (select count(*) from c where annulee),
  'premiere', (select min(cree_le) from c),
  'derniere', (select max(cree_le) from c),
  'ca', (select coalesce(sum(total) filter (where not annulee), 0) from c),
  'verse', (select coalesce(sum(verse), 0) from m_t),
  'frais', (select coalesce(sum(frais), 0) from m_t),
  'expedition', (select coalesce(sum(expedition), 0) from m_t),
  'parMois', (select coalesce(jsonb_agg(to_jsonb(lm) order by lm.mois), '[]'::jsonb) from lm),
  'parPays', (select coalesce(jsonb_agg(to_jsonb(lp) order by lp.ca desc), '[]'::jsonb) from lp),
  'produits', (select coalesce(jsonb_agg(to_jsonb(p) - 'cle' order by p.ca desc), '[]'::jsonb)
               from (select * from prod order by ca desc limit 500) p)
);
$$;

grant execute on function public.tiktok_analyse() to authenticated;
