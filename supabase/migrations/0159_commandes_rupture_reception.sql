-- Commandes pop-up (pin's, produits, consommables) — retour utilisateur du 2026-12-16 :
-- « quand ils reçoivent la commande ils disent ce qu'ils ont reçu, et les gens qui préparent les
-- commandes ont un bouton pour dire rupture ».
--
-- 1) rupture : posée par le local pendant la préparation (article introuvable / plus en stock).
--    Exclusif avec « fait » côté app (cocher l'un décoche l'autre).
-- 2) quantite_recue (pin's, produits) / recu (consommables) : déclaré par le pop-up à la réception,
--    via confirmer_reception_commande ci-dessous (le pop-up n'a aucun droit d'écriture direct sur
--    les lignes une fois la commande préparée, et ne doit pas en avoir : il ne touche qu'à ces
--    colonnes-là, par la fonction).

alter table public.commande_lignes
  add column if not exists rupture boolean not null default false,
  add column if not exists quantite_recue integer check (quantite_recue is null or quantite_recue >= 0);

alter table public.commande_produits_lignes
  add column if not exists rupture boolean not null default false,
  add column if not exists quantite_recue integer check (quantite_recue is null or quantite_recue >= 0);

alter table public.commande_consommables_lignes
  add column if not exists rupture boolean not null default false,
  add column if not exists recu boolean;

-- Le local doit pouvoir marquer « rupture » sur une ligne de consommables pendant la préparation :
-- jusqu'ici seuls l'admin et le pop-up demandeur pouvaient écrire ces lignes (migration 0043).
drop policy if exists "commande_consommables_lignes_local" on public.commande_consommables_lignes;
create policy "commande_consommables_lignes_local" on public.commande_consommables_lignes
  for update using (
    exists (
      select 1 from public.commandes_consommables cc
      join public.profil_pop_ups ppu on ppu.profile_id = (select auth.uid())
      join public.pop_ups pu on pu.id = ppu.pop_up_id
      where cc.id = commande_consommables_lignes.commande_id
        and pu.est_local = true
        and cc.statut = 'demandee'
    )
  )
  with check (
    exists (
      select 1 from public.commandes_consommables cc
      join public.profil_pop_ups ppu on ppu.profile_id = (select auth.uid())
      join public.pop_ups pu on pu.id = ppu.pop_up_id
      where cc.id = commande_consommables_lignes.commande_id
        and pu.est_local = true
        and cc.statut = 'demandee'
    )
  );

-- Réception par le pop-up : enregistre ce qui a été reçu ligne par ligne et clôt la commande.
-- p_type : 'pins' | 'produits' | 'consommables'.
-- p_lignes : [{"id": "<ligne>", "quantite": <int>}] (pin's, produits) ou
--            [{"id": "<ligne>", "recu": <bool>}] (consommables).
-- Une ligne absente de p_lignes est considérée comme reçue en entier (quantité commandée), sauf
-- si elle est en rupture (alors 0 / pas reçue).
-- Pin's : retire « à commander » des boîtes du pop-up uniquement pour les pin's reçus (> 0) —
-- remplace l'ancien critère « fait » (marquerCommandeRecue), pour que ce qui n'est pas arrivé reste
-- signalé pour la prochaine commande.
create or replace function public.confirmer_reception_commande(p_type text, p_commande_id uuid, p_lignes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pop_up_id uuid;
  v_statut text;
begin
  if p_type = 'pins' then
    select pop_up_id, statut into v_pop_up_id, v_statut from commandes_pop_up where id = p_commande_id for update;
  elsif p_type = 'produits' then
    select pop_up_id, statut into v_pop_up_id, v_statut from commandes_produits where id = p_commande_id for update;
  elsif p_type = 'consommables' then
    select pop_up_id, statut into v_pop_up_id, v_statut from commandes_consommables where id = p_commande_id for update;
  else
    raise exception 'Type de commande inconnu : %', p_type;
  end if;

  if v_pop_up_id is null then
    raise exception 'Commande introuvable';
  end if;
  if not (
    public.is_admin()
    or exists (select 1 from profil_pop_ups where profile_id = auth.uid() and pop_up_id = v_pop_up_id)
  ) then
    raise exception 'Cette commande n''est pas celle de ton pop-up';
  end if;
  if (p_type = 'pins' and v_statut <> 'prete') or (p_type <> 'pins' and v_statut <> 'envoyee') then
    raise exception 'La commande n''est pas prête à être reçue (statut : %)', v_statut;
  end if;

  if p_type = 'pins' then
    update commande_lignes l
       set quantite_recue = greatest(0, coalesce((x.v->>'quantite')::int, case when l.rupture then 0 else l.quantite end)),
           updated_at = now()
      from (select l2.id, (select e from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) e where e->>'id' = l2.id::text limit 1) as v
              from commande_lignes l2 where l2.commande_id = p_commande_id) x
     where l.id = x.id;
    update commandes_pop_up set statut = 'recue', recue_par = auth.uid(), recue_at = now() where id = p_commande_id;
    update pop_up_pin_boites b
       set a_commander = false
     where b.pop_up_id = v_pop_up_id
       and b.pin_id in (select pin_id from commande_lignes where commande_id = p_commande_id and quantite_recue > 0);
  elsif p_type = 'produits' then
    update commande_produits_lignes l
       set quantite_recue = greatest(0, coalesce((x.v->>'quantite')::int, case when l.rupture then 0 else l.quantite end))
      from (select l2.id, (select e from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) e where e->>'id' = l2.id::text limit 1) as v
              from commande_produits_lignes l2 where l2.commande_id = p_commande_id) x
     where l.id = x.id;
    update commandes_produits set statut = 'recue', recue_par = auth.uid(), recue_at = now() where id = p_commande_id;
  else
    update commande_consommables_lignes l
       set recu = coalesce((x.v->>'recu')::boolean, not l.rupture)
      from (select l2.id, (select e from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) e where e->>'id' = l2.id::text limit 1) as v
              from commande_consommables_lignes l2 where l2.commande_id = p_commande_id) x
     where l.id = x.id;
    update commandes_consommables set statut = 'recue', recue_par = auth.uid(), recue_at = now() where id = p_commande_id;
  end if;
end;
$$;

revoke all on function public.confirmer_reception_commande(text, uuid, jsonb) from public, anon;
grant execute on function public.confirmer_reception_commande(text, uuid, jsonb) to authenticated;
