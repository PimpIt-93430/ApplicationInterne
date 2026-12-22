-- Stock de paires par pop-up, recompté avec les ventes SumUp (demande du 2026-12-22).
--
-- Principe : le Hub fixe un stock initial par pop-up (pointure par pointure) et démarre le compteur
-- (pop_ups.chaussures_compteur_depuis) le jour où le pop-up a ce stock complet. Ensuite, pour chaque
-- paire : à ramener = vendues (SumUp) − reçues − déjà en route, toutes comptées depuis ce jour-là.
-- Une rupture au local (paire non livrée) reste donc due à la commande suivante.
--
-- La commande ouverte du pop-up (statut « demandee », pas encore commencée par le local) suit les
-- ventes : la nuit, quand le pop-up appuie sur « Actualiser » et quand le local l'ouvre. Ce que le
-- pop-up a modifié à la main est gardé comme un écart (chaussures_ajustements : saisi − proposé),
-- rajouté au calcul. Dès que le local coche une première ligne, la commande est figée
-- (chaussures_figee_le) : les ventes suivantes partent sur la commande d'après.

alter table public.pop_ups add column if not exists chaussures_compteur_depuis timestamptz;

create table if not exists public.chaussures_stock_pop_up (
  pop_up_id uuid not null references public.pop_ups(id) on delete cascade,
  chaussure_id uuid not null references public.chaussures_stock(id) on delete cascade,
  stock_initial integer not null default 0 check (stock_initial >= 0),
  maj_le timestamptz not null default now(),
  primary key (pop_up_id, chaussure_id)
);
alter table public.chaussures_stock_pop_up enable row level security;
create policy chaussures_stock_pop_up_lecture on public.chaussures_stock_pop_up
  for select using (auth.uid() is not null);
create policy chaussures_stock_pop_up_admin on public.chaussures_stock_pop_up
  for all using (public.is_admin()) with check (public.is_admin());

alter table public.commandes_produits
  add column if not exists chaussures_auto boolean not null default false,
  add column if not exists chaussures_ajustements jsonb not null default '{}'::jsonb,
  add column if not exists chaussures_figee_le timestamptz;

alter table public.commande_produits_lignes add column if not exists chaussures_proposees integer;

alter table public.stock_saisies_commande add column if not exists reference_auto jsonb;

-- Paire (ligne de chaussures_stock) d'une ligne de vente SumUp : description « 38-39 · Noir »,
-- même lecture que l'app (src/utils/chaussures.ts) ; table de correspondance en secours.
create or replace function public.chaussure_de_vente(p_nom text, p_description text)
returns uuid
language sql
stable
set search_path to 'public'
as $$
  with brut as (
    select
      trim(split_part(coalesce(p_description, ''), '·', 1)) as taille,
      regexp_replace(regexp_replace(lower(regexp_replace(trim(split_part(coalesce(p_description, ''), '·', 2)), '\s+', ' ', 'g')), '^enfant ', ''), ' ciel$', '') as couleur,
      split_part(coalesce(p_description, ''), '·', 3) = '' and position('·' in coalesce(p_description, '')) > 0 as format_ok
  ),
  par_description as (
    select s.id
    from brut b
    join public.chaussures_stock s on s.taille = b.taille
     and lower(s.couleur) = case
       when b.taille in ('23-24','25-26','27-28','29-30','31-32','33-34','35-36') then 'enfant ' || b.couleur
       else b.couleur
     end
    where b.format_ok and coalesce(p_nom, '') !~* 'lani|coque|sac|pochette'
    limit 1
  )
  select coalesce(
    (select id from par_description),
    (select s.id from public.chaussures_mapping_sumup m
       join public.chaussures_stock s on s.couleur = m.couleur and s.taille = m.taille
      where m.nom_produit = p_nom limit 1)
  );
$$;

create or replace function public.chaussures_peut_voir(p_pop_up uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select public.is_admin()
      or public.peut_preparer_commandes_web()
      or exists (select 1 from public.profil_pop_ups where profile_id = auth.uid() and pop_up_id = p_pop_up);
$$;

-- Le calcul, paire par paire. Vide tant que le compteur du pop-up n'est pas démarré.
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
    select l.produit_id as cid, c.id as commande_id, c.statut, c.chaussures_figee_le, l.quantite, l.quantite_recue, l.rupture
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
  )
  select s.id, s.couleur::text, s.taille::text,
         coalesce(sp.stock_initial, 0),
         coalesce(ve.q, 0),
         coalesce(r.q, 0),
         coalesce(ro.q, 0),
         coalesce(sp.stock_initial, 0) + coalesce(r.q, 0) - coalesce(ve.q, 0),
         greatest(0, coalesce(ve.q, 0) - coalesce(r.q, 0) - coalesce(ro.q, 0)),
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

-- Remet la commande ouverte du pop-up à jour : chaque paire = à ramener + écart saisi à la main.
create or replace function public.chaussures_actualiser(p_pop_up uuid)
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
   where pop_up_id = p_pop_up and statut = 'demandee' and chaussures_figee_le is null and chaussures_auto
   order by created_at desc limit 1
   for update;
  if not found then return 0; end if;

  for v_besoin in select * from public.chaussures_besoins(p_pop_up) loop
    v_q := greatest(0, v_besoin.a_ramener + coalesce((v_commande.chaussures_ajustements ->> v_besoin.chaussure_id::text)::int, 0));
    select * into v_ligne from public.commande_produits_lignes
     where commande_id = v_commande.id and categorie = 'chaussures' and produit_id = v_besoin.chaussure_id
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
      values (v_commande.id, 'chaussures', v_besoin.chaussure_id, v_besoin.couleur || ' — ' || v_besoin.taille, v_q, v_besoin.a_ramener);
      v_changes := v_changes + 1;
    end if;
  end loop;
  return v_changes;
end;
$$;

-- Envoi des paires par le pop-up : `p_quantites` = ce qu'il a validé, `p_reference` = ce que l'app
-- lui proposait à ce moment-là (à ramener). L'écart est gardé, puis la commande est recalculée.
-- Crée la commande de produits si aucune n'est en cours.
create or replace function public.chaussures_envoyer(p_pop_up uuid, p_quantites jsonb, p_reference jsonb)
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
  if (select chaussures_compteur_depuis from public.pop_ups where id = p_pop_up) is null then
    raise exception 'Compteur de paires pas démarré pour ce pop-up (Hub).';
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

  -- Les paires de cette commande sont désormais gérées par le calcul : les anciennes lignes
  -- saisies à la main sont remplacées.
  update public.commandes_produits set chaussures_auto = true, chaussures_ajustements = v_ajust where id = v_id;
  delete from public.commande_produits_lignes where commande_id = v_id and categorie = 'chaussures';
  perform public.chaussures_actualiser(p_pop_up);
  return v_id;
end;
$$;

create or replace function public.chaussures_actualiser_tous()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_pop uuid;
  v_total integer := 0;
begin
  for v_pop in select id from public.pop_ups where actif and chaussures_compteur_depuis is not null loop
    v_total := v_total + public.chaussures_actualiser(v_pop);
  end loop;
  return v_total;
end;
$$;

-- Gel : première ligne cochée par le local, ou commande marquée envoyée.
create or replace function public.chaussures_figer_commande()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if tg_table_name = 'commande_produits_lignes' then
    if new.fait and not coalesce(old.fait, false) then
      update public.commandes_produits set chaussures_figee_le = now()
       where id = new.commande_id and chaussures_figee_le is null;
    end if;
  elsif new.statut <> 'demandee' and new.chaussures_figee_le is null then
    new.chaussures_figee_le := now();
  end if;
  return new;
end;
$$;

drop trigger if exists chaussures_figer_ligne on public.commande_produits_lignes;
create trigger chaussures_figer_ligne after update of fait on public.commande_produits_lignes
  for each row execute function public.chaussures_figer_commande();

drop trigger if exists chaussures_figer_statut on public.commandes_produits;
create trigger chaussures_figer_statut before update of statut on public.commandes_produits
  for each row execute function public.chaussures_figer_commande();

revoke all on function public.chaussures_actualiser_tous() from public, anon, authenticated;
grant execute on function public.chaussures_besoins(uuid) to authenticated;
grant execute on function public.chaussures_actualiser(uuid) to authenticated;
grant execute on function public.chaussures_envoyer(uuid, jsonb, jsonb) to authenticated;

select cron.schedule('chaussures-actualiser-nuit', '30 2 * * *', $$select public.chaussures_actualiser_tous()$$);
