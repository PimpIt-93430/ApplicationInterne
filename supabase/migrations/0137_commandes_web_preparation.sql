-- Commandes web à préparer (retour utilisateur du 2026-11-18) : chaque commande Shopify dont
-- l'étiquette est imprimée depuis le Hub (bouton "Ouvrir le PDF" de la création en masse) arrive
-- dans l'appli, onglet Stock > Local > Commandes web, dans l'ordre d'impression. Celles que le Hub
-- n'a pas pu créer (à faire sur Sendcloud à la main) passent en dernier. Quand quelqu'un appuie sur
-- "OK, faite", on enregistre qui et quand, puis l'appli passe à la suivante.

create table if not exists public.commandes_web (
  id uuid primary key default gen_random_uuid(),
  shopify_order_id bigint not null unique,
  nom text not null,                       -- ex. "#27024"
  client text,
  moyen_expedition text,
  -- 'laposte' / 'sendcloud' = étiquette imprimée depuis le Hub ; 'sendcloud_manuel' = pas
  -- créée par le Hub, à faire sur Sendcloud (passe en fin de file).
  source text not null default 'sendcloud' check (source in ('laposte', 'sendcloud', 'sendcloud_manuel')),
  transporteur text,                       -- libellé affiché (ex. "Mondial Relay", "Lettre Suivie")
  lignes jsonb not null default '[]'::jsonb, -- [{titre, variante, sku, quantite}]
  lot_at timestamptz not null default now(), -- moment où le lot a été ouvert sur le Hub
  ordre integer not null default 0,        -- position dans le PDF imprimé
  envoyee_par uuid references public.profiles(id) on delete set null,
  statut text not null default 'a_faire' check (statut in ('a_faire', 'faite')),
  faite_par uuid references public.profiles(id) on delete set null,
  faite_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists commandes_web_a_faire_idx
  on public.commandes_web (lot_at, ordre) where statut = 'a_faire';
create index if not exists commandes_web_faite_at_idx on public.commandes_web (faite_at desc);

-- Qui voit / prépare : admins, personnes attribuées au Local, managers.
create or replace function public.peut_preparer_commandes_web()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin()
      or exists (
        select 1 from public.profil_pop_ups pp
        join public.pop_ups pu on pu.id = pp.pop_up_id
        where pp.profile_id = auth.uid() and pu.est_local
      )
      or exists (select 1 from public.profiles where id = auth.uid() and type_contrat = 'manager');
$$;

alter table public.commandes_web enable row level security;

drop policy if exists commandes_web_lecture on public.commandes_web;
create policy commandes_web_lecture on public.commandes_web
  for select using (public.peut_preparer_commandes_web());

drop policy if exists commandes_web_insertion on public.commandes_web;
create policy commandes_web_insertion on public.commandes_web
  for insert with check (public.peut_preparer_commandes_web());

drop policy if exists commandes_web_maj on public.commandes_web;
create policy commandes_web_maj on public.commandes_web
  for update using (public.peut_preparer_commandes_web()) with check (public.peut_preparer_commandes_web());

drop policy if exists commandes_web_suppression on public.commandes_web;
create policy commandes_web_suppression on public.commandes_web
  for delete using (public.is_admin());

-- Temps réel : la file se met à jour toute seule dans l'appli (nouveau lot imprimé, commande
-- faite par un collègue).
do $$
begin
  alter publication supabase_realtime add table public.commandes_web;
exception when duplicate_object then null;
end $$;
