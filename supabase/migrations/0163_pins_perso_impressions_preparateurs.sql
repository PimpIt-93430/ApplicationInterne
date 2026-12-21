-- Pin's perso : les préparateurs (pop-up local, managers) peuvent marquer les photos imprimées.
-- Retour du 2026-12-21 : « An error occurred in the Server Components render » sur la page Pin's
-- perso — la politique ne laissait écrire que les admins (« new row violates row-level security
-- policy for table pins_perso_impressions »), alors que le Hub ouvre la page à tous ceux qui
-- préparent les commandes web. Même règle que commandes_web (peut_preparer_commandes_web).
drop policy if exists pins_perso_impressions_admin on public.pins_perso_impressions;

create policy pins_perso_impressions_preparateurs on public.pins_perso_impressions
  for all
  using (public.peut_preparer_commandes_web())
  with check (public.peut_preparer_commandes_web());
