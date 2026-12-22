-- Coques : même système que les paires (0165-0168, demande du 2026-12-22).
--   restantes = stock de départ + reçues − vendues SumUp (depuis pop_ups.coques_compteur_depuis)
--   à ramener = stock voulu − restantes − déjà en route
-- Stock voulu par pop-up dans le Hub (/stock-coques), commande ouverte suivie la nuit / « Actualiser »
-- / à l'ouverture par le local, écart manuel gardé (coques_ajustements), gel commun à la commande
-- (chaussures_figee_le, posé dès la première ligne cochée). Les fonctions renvoient les mêmes colonnes
-- que chaussures_besoins (chaussure_id = id de la coque, taille = modèle) pour réutiliser les écrans.

alter table public.pop_ups add column if not exists coques_compteur_depuis timestamptz;

create table if not exists public.coques_stock_pop_up (
  pop_up_id uuid not null references public.pop_ups(id) on delete cascade,
  coque_id uuid not null references public.coques_stock(id) on delete cascade,
  stock_initial integer not null default 0 check (stock_initial >= 0),
  stock_depart integer,
  maj_le timestamptz not null default now(),
  primary key (pop_up_id, coque_id)
);
alter table public.coques_stock_pop_up enable row level security;
drop policy if exists coques_stock_pop_up_lecture on public.coques_stock_pop_up;
create policy coques_stock_pop_up_lecture on public.coques_stock_pop_up
  for select using (auth.uid() is not null);
drop policy if exists coques_stock_pop_up_admin on public.coques_stock_pop_up;
create policy coques_stock_pop_up_admin on public.coques_stock_pop_up
  for all using (public.is_admin()) with check (public.is_admin());

alter table public.commandes_produits
  add column if not exists coques_auto boolean not null default false,
  add column if not exists coques_ajustements jsonb not null default '{}'::jsonb;

-- Coque (ligne de coques_stock) d'une ligne de vente SumUp « Iphone 15 · Pro · Rose » : même
-- regroupement de modèles que l'app (src/utils/coques.ts, REGROUPEMENT_SUMUP).
create or replace function public.coque_de_vente(p_nom text, p_description text)
returns uuid
language sql
stable
set search_path to 'public'
as $$
  with brut as (
    select
      lower(regexp_replace(trim(split_part(coalesce(p_description, ''), '·', 1)), '\s+', ' ', 'g')) as generation,
      lower(regexp_replace(trim(split_part(coalesce(p_description, ''), '·', 2)), '\s+', ' ', 'g')) as variante,
      lower(trim(split_part(coalesce(p_description, ''), '·', 3))) as couleur
  ),
  regroupement(cle, modele) as (
    values
      ('iphone 13|normal', '13/14/15'), ('iphone 14|normal', '13/14/15'), ('iphone 15|normal', '13/14/15'),
      ('iphone 13|pro', '13/14 Pro'), ('iphone 14|pro', '13/14 Pro'), ('iphone 15|pro', '15 Pro'),
      ('iphone 13|pro max', '13/14 Pro Max'), ('iphone 14|pro max', '13/14 Pro Max'), ('iphone 15|pro max', '15 Pro Max'),
      ('iphone 14|plus', '15 Plus'), ('iphone 15|plus', '15 Plus'),
      ('iphone 16|normal', '16'), ('iphone 16|pro', '16 Pro'), ('iphone 16|pro max', '16 Pro Max'), ('iphone 16|plus', '16 Plus'),
      ('iphone 17|normal', '17'), ('iphone 17|pro', '17 Pro'), ('iphone 17|pro max', '17 Pro Max')
  )
  select coalesce(
    (select s.id from brut b
       join regroupement r on r.cle = b.generation || '|' || b.variante
       join public.coques_stock s on s.modele = r.modele and lower(s.couleur) = b.couleur
      where coalesce(p_nom, '') ~* 'coque'
      limit 1),
    (select s.id from public.coques_mapping_sumup m
       join public.coques_stock s on s.modele = m.modele and s.couleur = m.couleur
      where m.nom_produit = p_nom limit 1)
  );
$$;

create or replace function public.coques_besoins(p_pop_up uuid)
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
  select coques_compteur_depuis into v_depuis from public.pop_ups where id = p_pop_up;
  if v_depuis is null then return; end if;

  select c.id into v_ouverte from public.commandes_produits c
   where c.pop_up_id = p_pop_up and c.statut = 'demandee' and c.chaussures_figee_le is null and c.coques_auto
   order by c.created_at desc limit 1;

  return query
  with ventes as (
    select public.coque_de_vente(l.nom_produit, l.description) as cid, sum(l.quantite)::int as q
    from public.ventes_sumup_lignes l
    join public.ventes_sumup v on v.id = l.vente_id and v.statut = 'SUCCESSFUL'
    where l.pop_up_id = p_pop_up and l.horodatage >= v_depuis
    group by 1
  ),
  lignes as (
    select l.produit_id as cid, c.id as commande_id, c.statut, l.quantite, l.quantite_recue, l.rupture
    from public.commande_produits_lignes l
    join public.commandes_produits c on c.id = l.commande_id
    where c.pop_up_id = p_pop_up and l.categorie = 'coques' and (c.demandee_at >= v_depuis or c.coques_auto)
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
    select s.id, s.couleur::text as couleur, s.modele::text as modele,
           coalesce(sp.stock_initial, 0) as voulu,
           coalesce(ve.q, 0) as vendu,
           coalesce(r.q, 0) as recu,
           coalesce(ro.q, 0) as route,
           coalesce(sp.stock_depart, sp.stock_initial, 0) + coalesce(r.q, 0) - coalesce(ve.q, 0) as restant,
           coalesce(o.q, 0) as ouverte
    from public.coques_stock s
    left join public.coques_stock_pop_up sp on sp.coque_id = s.id and sp.pop_up_id = p_pop_up
    left join ventes ve on ve.cid = s.id
    left join recu r on r.cid = s.id
    left join route ro on ro.cid = s.id
    left join ouverte o on o.cid = s.id
  )
  select calc.id, calc.couleur, calc.modele, calc.voulu, calc.vendu, calc.recu, calc.route, calc.restant,
         greatest(0, calc.voulu - calc.restant - calc.route), calc.ouverte
  from calc
  order by calc.modele, calc.couleur;
end;
$$;

create or replace function public.coques_actualiser(p_pop_up uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_commande public.commandes_produits%rowtype;
  v_besoin record;
  v_q integer;
  v_ligne public.commande_produits_lignes%rowtype;
  v_changes integer := 0;
begin
  if auth.uid() is not null and not public.chaussures_peut_voir(p_pop_up) then
    raise exception 'Accès refusé';
  end if;
  select * into v_commande from public.commandes_produits
   where pop_up_id = p_pop_up and statut = 'demandee' and chaussures_figee_le is null and coques_auto
   order by created_at desc limit 1
   for update;
  if not found then return 0; end if;

  for v_besoin in select * from public.coques_besoins(p_pop_up) loop
    v_q := greatest(0, v_besoin.a_ramener + coalesce((v_commande.coques_ajustements ->> v_besoin.chaussure_id::text)::int, 0));
    select * into v_ligne from public.commande_produits_lignes
     where commande_id = v_commande.id and categorie = 'coques' and produit_id = v_besoin.chaussure_id
     limit 1;
    if found then
      if v_q = 0 then
        delete from public.commande_produits_lignes where id = v_ligne.id;
        v_changes := v_changes + 1;
      elsif v_ligne.quantite <> v_q or v_ligne.chaussures_proposees is distinct from v_besoin.a_ramener then
        update public.commande_produits_lignes
           set quantite = v_q, chaussures_proposees = v_besoin.a_ramener
         where id = v_ligne.id;
        v_changes := v_changes + 1;
      end if;
    elsif v_q > 0 then
      insert into public.commande_produits_lignes (commande_id, categorie, produit_id, libelle, quantite, chaussures_proposees)
      values (v_commande.id, 'coques', v_besoin.chaussure_id, 'Iphone ' || v_besoin.taille || ' — ' || v_besoin.couleur, v_q, v_besoin.a_ramener);
      v_changes := v_changes + 1;
    end if;
  end loop;
  return v_changes;
end;
$$;

create or replace function public.coques_envoyer(p_pop_up uuid, p_quantites jsonb, p_reference jsonb)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_id uuid;
  v_ajust jsonb := '{}'::jsonb;
  v_cle text;
begin
  if not public.chaussures_peut_voir(p_pop_up) then
    raise exception 'Accès refusé';
  end if;
  if (select coques_compteur_depuis from public.pop_ups where id = p_pop_up) is null then
    raise exception 'Compteur de coques pas démarré pour ce pop-up (Hub).';
  end if;

  select id into v_id from public.commandes_produits
   where pop_up_id = p_pop_up and statut = 'demandee' and chaussures_figee_le is null
   order by created_at desc limit 1
   for update;
  if v_id is null then
    if exists (select 1 from public.commandes_produits where pop_up_id = p_pop_up and statut <> 'recue') then
      raise exception 'La commande de produits est déjà en préparation au local.';
    end if;
    insert into public.commandes_produits (pop_up_id, demandee_par) values (p_pop_up, auth.uid()) returning id into v_id;
  end if;

  for v_cle in
    select k from jsonb_object_keys(coalesce(p_quantites, '{}'::jsonb)) k
    union select k from jsonb_object_keys(coalesce(p_reference, '{}'::jsonb)) k
  loop
    if coalesce((p_quantites ->> v_cle)::int, 0) <> coalesce((p_reference ->> v_cle)::int, 0) then
      v_ajust := v_ajust || jsonb_build_object(v_cle, coalesce((p_quantites ->> v_cle)::int, 0) - coalesce((p_reference ->> v_cle)::int, 0));
    end if;
  end loop;

  update public.commandes_produits set coques_auto = true, coques_ajustements = v_ajust where id = v_id;
  delete from public.commande_produits_lignes where commande_id = v_id and categorie = 'coques';
  perform public.coques_actualiser(p_pop_up);
  return v_id;
end;
$$;

create or replace function public.coques_actualiser_tous()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_pop uuid;
  v_total integer := 0;
begin
  for v_pop in select id from public.pop_ups where actif and coques_compteur_depuis is not null loop
    v_total := v_total + public.coques_actualiser(v_pop);
  end loop;
  return v_total;
end;
$$;

revoke all on function public.coques_actualiser_tous() from public, anon, authenticated;
grant execute on function public.coques_besoins(uuid) to authenticated;
grant execute on function public.coques_actualiser(uuid) to authenticated;
grant execute on function public.coques_envoyer(uuid, jsonb, jsonb) to authenticated;

select cron.schedule('coques-actualiser-nuit', '35 2 * * *', $$select public.coques_actualiser_tous()$$);
