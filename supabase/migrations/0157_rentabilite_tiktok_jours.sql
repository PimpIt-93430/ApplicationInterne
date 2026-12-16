-- Rentabilité par jour (Hub, 2026-12-16) : chiffres TikTok Shop par jour à Paris (appliquée en direct).
-- encaisse : ce que TikTok verse (relevé réel par commande quand il est passé, sinon estimé avec
-- le ratio versé / payé client des commandes réglées des 60 derniers jours).
create or replace function public.rentabilite_tiktok_jours(p_depuis date)
returns table (
  jour date, commandes bigint, ventes numeric, base_tva numeric, encaisse numeric, encaisse_estime numeric,
  pins bigint, pins_packs bigint, crocs bigint, fourrures bigint
)
language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_ratio numeric;
begin
  if not is_admin() then raise exception 'Accès réservé aux admins'; end if;

  with r as (select order_id, sum(montant_regle) mr from tiktok_transactions where order_id is not null group by 1)
  select coalesce(sum(r.mr) / nullif(sum(c.total), 0), 1) into v_ratio
  from tiktok_commandes c join r on r.order_id = c.order_id
  where c.statut not in ('CANCELLED', 'CANCEL') and c.cree_le > now() - interval '60 days';

  return query
  with c as (
    select c.order_id, (c.cree_le at time zone 'Europe/Paris')::date j, coalesce(c.total, 0) total,
           coalesce(c.remises_plateforme, 0) rp
    from tiktok_commandes c
    where c.statut not in ('CANCELLED', 'CANCEL') and c.cree_le >= (p_depuis::timestamp at time zone 'Europe/Paris')
  ),
  r as (
    select t.order_id, sum(t.montant_regle) mr from tiktok_transactions t
    where t.order_id in (select order_id from c) group by 1
  ),
  a as (
    select c.j,
      sum(x.quantite) filter (where k.genre = 'pin') pins,
      sum(x.quantite * k.nb) filter (where k.genre = 'pack') pins_packs,
      sum(x.quantite) filter (where k.genre = 'crocs') crocs,
      sum(x.quantite) filter (where k.genre = 'fourrure') fourrures
    from tiktok_commande_articles x join c on c.order_id = x.order_id
    cross join lateral (
      select case
               when x.produit ~* '^(crocs|clogs)' then 'crocs'
               when x.produit ~* '^fourrure' then 'fourrure'
               when x.produit ~* '\m(pack|lot|coffret)\M' then 'pack'
               else 'pin'
             end genre,
             coalesce((substring(x.produit from '(?i)(\d+)\s*pin'))::int, 10) nb
    ) k
    group by 1
  ),
  j as (
    select c.j, count(*) commandes, sum(c.total) ventes, sum(c.total + abs(c.rp)) base_tva,
      sum(coalesce(r.mr, c.total * v_ratio)) encaisse,
      sum(c.total * v_ratio) filter (where r.order_id is null) encaisse_estime
    from c left join r on r.order_id = c.order_id group by 1
  )
  select j.j, j.commandes, j.ventes, j.base_tva, j.encaisse, coalesce(j.encaisse_estime, 0),
    coalesce(a.pins, 0)::bigint, coalesce(a.pins_packs, 0)::bigint, coalesce(a.crocs, 0)::bigint, coalesce(a.fourrures, 0)::bigint
  from j left join a on a.j = j.j order by 1 desc;
end;
$$;

revoke all on function public.rentabilite_tiktok_jours(date) from public, anon;
grant execute on function public.rentabilite_tiktok_jours(date) to authenticated;
