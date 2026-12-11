-- 0147 : tiktok_analyse() plus rapide. La 0146 (SECURITY INVOKER) évaluait la règle RLS is_admin()
-- sur chaque ligne et relisait le JSON brut complet de chaque commande (49 Mo de line_items) :
-- > 8 s, la limite des requêtes du rôle authenticated → page Hub en erreur (2026-12-11).
-- 1) Nouvelle table tiktok_commande_articles : une ligne par article vendu (produit, variante,
--    prix), remplie ici depuis le JSON déjà importé, puis par l'import du Hub (lib/tiktok.ts).
-- 2) tiktok_analyse() en SECURITY DEFINER avec un seul contrôle is_admin() au début (même règle
--    que les tables), qui additionne cette petite table au lieu du JSON.
-- Additive : nouvelle table + remplacement de la fonction, aucune donnée existante modifiée.

create table if not exists public.tiktok_commande_articles (
  order_id text not null references public.tiktok_commandes(order_id) on delete cascade,
  rang int not null,
  sku_id text,
  produit text,
  variante text,
  seller_sku text,
  prix numeric,
  quantite numeric not null default 1,
  primary key (order_id, rang)
);
alter table public.tiktok_commande_articles enable row level security;
create policy tiktok_commande_articles_admin on public.tiktok_commande_articles
  for all using (is_admin()) with check (is_admin());

insert into public.tiktok_commande_articles (order_id, rang, sku_id, produit, variante, seller_sku, prix, quantite)
select t.order_id, x.rang::int, x.v ->> 'sku_id', x.v ->> 'product_name', nullif(x.v ->> 'sku_name', ''),
       nullif(x.v ->> 'seller_sku', ''), (x.v ->> 'sale_price')::numeric, coalesce((x.v ->> 'quantity')::numeric, 1)
from public.tiktok_commandes t,
     jsonb_array_elements(coalesce(t.brut -> 'line_items', '[]'::jsonb)) with ordinality as x(v, rang)
on conflict (order_id, rang) do nothing;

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
    'ca', (select coalesce(sum(total) filter (where not annulee), 0) from c),
    'verse', (select coalesce(sum(verse), 0) from m_t),
    'frais', (select coalesce(sum(frais), 0) from m_t),
    'expedition', (select coalesce(sum(expedition), 0) from m_t),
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
