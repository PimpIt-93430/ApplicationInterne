-- Paires : à ramener = paires vendues (demande du 2026-12-22), comptées depuis la commande précédente
-- (le moment où le local a commencé à la préparer), ou depuis le démarrage du compteur pour la
-- première. Le stock voulu de chaque pop-up (chaussures_stock_pop_up) sert de repère à l'écran :
-- « reste ≈ » = stock voulu − vendues depuis la dernière commande. Reçues / en route restent
-- affichées pour information, sans entrer dans le calcul.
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
  v_compteur timestamptz;
  v_depuis timestamptz;
  v_ouverte uuid;
begin
  if auth.uid() is not null and not public.chaussures_peut_voir(p_pop_up) then
    raise exception 'Accès refusé';
  end if;
  select chaussures_compteur_depuis into v_compteur from public.pop_ups where id = p_pop_up;
  if v_compteur is null then return; end if;

  -- Dernière commande figée (préparation commencée) depuis le démarrage : les ventes d'avant sont
  -- déjà parties dans cette commande-là.
  select greatest(v_compteur, coalesce(max(c.chaussures_figee_le), v_compteur)) into v_depuis
    from public.commandes_produits c
   where c.pop_up_id = p_pop_up and c.chaussures_auto and c.chaussures_figee_le is not null
     and c.chaussures_figee_le >= v_compteur;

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
    where c.pop_up_id = p_pop_up and l.categorie = 'chaussures' and c.demandee_at >= v_compteur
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
  )
  select s.id, s.couleur::text, s.taille::text,
         coalesce(sp.stock_initial, 0),
         coalesce(ve.q, 0),
         coalesce(r.q, 0),
         coalesce(ro.q, 0),
         coalesce(sp.stock_initial, 0) - coalesce(ve.q, 0),
         coalesce(ve.q, 0),
         coalesce(o.q, 0)
  from public.chaussures_stock s
  left join public.chaussures_stock_pop_up sp on sp.chaussure_id = s.id and sp.pop_up_id = p_pop_up
  left join ventes ve on ve.cid = s.id
  left join recu r on r.cid = s.id
  left join route ro on ro.cid = s.id
  left join ouverte o on o.cid = s.id
  order by s.couleur, s.taille;
end;
$$;
