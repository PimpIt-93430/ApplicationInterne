-- Finance > Charges & recettes (retour utilisateur du 2026-11-03) : l'admin saisit ses charges fixes
-- (et d'éventuelles recettes fixes hors ventes) pour voir le CA à faire chaque mois pour être à
-- l'équilibre ("flat"). Réservé aux admins, comme tout l'écran Finance.

create table public.finance_lignes (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('charge', 'recette')),
  libelle text not null check (length(trim(libelle)) > 0),
  categorie text not null default 'autre',
  montant numeric(12, 2) not null check (montant >= 0),
  -- Montant saisi par mois ou par an (assurance annuelle…) : ramené au mois dans l'écran.
  frequence text not null default 'mensuelle' check (frequence in ('mensuelle', 'annuelle')),
  created_at timestamptz not null default now()
);

alter table public.finance_lignes enable row level security;
create policy finance_lignes_admin on public.finance_lignes
  for all using (public.is_admin()) with check (public.is_admin());

-- Paramètres du calcul du point mort (une seule ligne, id = 1).
create table public.finance_parametres (
  id int primary key default 1 check (id = 1),
  -- Marge brute en % du CA HT (100 = aucun coût d'achat déduit).
  taux_marge numeric(5, 2) not null default 100 check (taux_marge > 0 and taux_marge <= 100),
  taux_tva numeric(5, 2) not null default 20 check (taux_tva >= 0 and taux_tva < 100)
);
insert into public.finance_parametres (id) values (1) on conflict do nothing;

alter table public.finance_parametres enable row level security;
create policy finance_parametres_admin on public.finance_parametres
  for all using (public.is_admin()) with check (public.is_admin());
