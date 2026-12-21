-- Export comptable : forfait 35 h du lundi au vendredi pour une personne qui n'est pas admin
-- (demande du 2026-12-21 pour Camille Guerrib : « les mêmes horaires que nous, 35 h du lundi au
-- vendredi »). Même calcul que les admins (7 h par jour ouvré), sans leur donner les droits admin ;
-- les jours de congé, de maladie et d'école sont retirés du forfait.
alter table public.informations_rh
  add column if not exists forfait_35h boolean not null default false;

insert into public.informations_rh (profile_id, forfait_35h)
values ('29d0e19c-8310-400f-b1d2-ecee6fe60775', true)
on conflict (profile_id) do update set forfait_35h = true, updated_at = now();
