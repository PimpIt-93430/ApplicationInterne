-- Export comptable partagé entre tous les admins (avant : localStorage du navigateur seulement).
-- Une ligne par mois et par partie de l'état : resume (lignes + notes), calendrier (heures
-- corrigées par jour), absences (absences aux cours), valides (personnes validées).
create table if not exists public.export_comptable_etats (
  mois date not null,
  cle text not null check (cle in ('resume', 'calendrier', 'absences', 'valides')),
  valeur jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key (mois, cle)
);

alter table public.export_comptable_etats enable row level security;

drop policy if exists export_comptable_etats_admin on public.export_comptable_etats;
create policy export_comptable_etats_admin on public.export_comptable_etats
  for all using (public.is_admin()) with check (public.is_admin());
