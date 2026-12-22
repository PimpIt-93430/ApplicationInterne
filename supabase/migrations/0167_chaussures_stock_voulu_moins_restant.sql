-- Paires, version la plus simple (demande du 2026-12-22, remplace le calcul de 0166) :
--   paires restantes = stock de départ + reçues − vendues (depuis le démarrage du compteur)
--   à ramener        = stock voulu − paires restantes − paires déjà en route (jamais négatif)
-- Le stock de départ est le stock voulu recopié au démarrage du compteur (stock_depart) ; le stock
-- voulu peut ensuite changer à tout moment dans le Hub, la différence passe dans la commande.
-- Les ventes sont suivies chaque nuit (tâche chaussures-actualiser-nuit, 0165).
alter table public.chaussures_stock_pop_up add column if not exists stock_depart integer;

create or replace function public.chaussures_besoins(p_pop_up uuid)
returns table (
  chaussure_id uuid,
  couleur text,
  taille text,
  stock_initial integer,
  vendues integer,
  recues integer,
  en_route integer,
  stock_estime integer,
  a_ramener integer,
  dans_commande integer
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_depuis timestamptz;
  v_ouverte uuid;
begin
  if auth.uid() is not null and not public.chaussures_peut_voir(p_pop_up) then
    raise exception 'Accès refusé';
  end if;
  select chaussures_compteur_depuis into v_depuis from public.pop_ups where id = p_pop_up;
  if v_depuis is null then return; end if;

  select c.id into v_ouverte from public.commandes_produits c
   where c.pop_up_id = p_pop_up and c.statut = 'demandee' and c.chaussures_figee_le is null and c.chaussures_auto
   order by c.created_at desc limit 1;

  return query
  with ventes as (
    select public.chaussure_de_vente(l.nom_produit, l.description) as cid, sum(l.quantite)::int as q
    from public.ventes_sumup_lignes l
    join public.ventes_sumup v on v.id = l.vente_id and v.statut = 'SUCCESSFUL'
    where l.pop_up_id = p_pop_up and l.horodatage >= v_depuis
    group by 1
  ),
  lignes as (
    select l.produit_id as cid, c.id as commande_id, c.statut, l.quantite, l.quantite_recue, l.rupture
    from public.commande_produits_lignes l
    join public.commandes_produits c on c.id = l.commande_id
    where c.pop_up_id = p_pop_up and l.categorie = 'chaussures' and c.demandee_at >= v_depuis
  ),
  recu as (
    select lignes.cid, sum(case when lignes.rupture then coalesce(lignes.quantite_recue, 0) else coalesce(lignes.quantite_recue, lignes.quantite) end)::int as q
    from lignes where lignes.statut = 'recue' group by lignes.cid
  ),
  route as (
    select lignes.cid, sum(case when lignes.rupture then 0 else lignes.quantite end)::int as q
    from lignes
    where lignes.statut <> 'recue' and lignes.commande_id is distinct from v_ouverte
    group by lignes.cid
  ),
  ouverte as (
    select lignes.cid, sum(lignes.quantite)::int as q from lignes where lignes.commande_id = v_ouverte group by lignes.cid
  ),
  calc as (
    select s.id, s.couleur::text as couleur, s.taille::text as taille,
           coalesce(sp.stock_initial, 0) as voulu,
           coalesce(ve.q, 0) as vendu,
           coalesce(r.q, 0) as recu,
           coalesce(ro.q, 0) as route,
           coalesce(sp.stock_depart, sp.stock_initial, 0) + coalesce(r.q, 0) - coalesce(ve.q, 0) as restant,
           coalesce(o.q, 0) as ouverte
    from public.chaussures_stock s
    left join public.chaussures_stock_pop_up sp on sp.chaussure_id = s.id and sp.pop_up_id = p_pop_up
    left join ventes ve on ve.cid = s.id
    left join recu r on r.cid = s.id
    left join route ro on ro.cid = s.id
    left join ouverte o on o.cid = s.id
  )
  select calc.id, calc.couleur, calc.taille, calc.voulu, calc.vendu, calc.recu, calc.route, calc.restant,
         greatest(0, calc.voulu - calc.restant - calc.route), calc.ouverte
  from calc
  order by calc.couleur, calc.taille;
end;
$$;
