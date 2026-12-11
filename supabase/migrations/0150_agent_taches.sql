-- 0150 : socle de « l'assistant qui fait tout » (objectif du propriétaire, 2026-12-11).
-- Chaque chose que l'assistant prépare (invitation de créateur TikTok, mail, fiche produit…) devient
-- une tâche « à valider » affichée dans le Hub (page Assistant → À valider). Valider ne déclenche rien
-- d'externe pour l'instant : seul le statut change. Additive : nouvelle table.

create table if not exists public.agent_taches (
  id uuid primary key default gen_random_uuid(),
  type text not null,                         -- 'invitation_createur', 'mail', 'fiche_produit', 'idee'…
  titre text not null,
  resume text,                                -- une phrase lisible dans la liste
  contenu jsonb not null default '{}'::jsonb, -- données de la tâche (texte du message, destinataire…)
  statut text not null default 'a_valider'
    check (statut in ('brouillon', 'a_valider', 'valide', 'refuse', 'fait', 'erreur')),
  priorite int not null default 0,
  source text,                                -- ce qui l'a créée (ex. 'tiktok-affilie')
  cle_unique text unique,                     -- évite de proposer deux fois la même chose
  note text,                                  -- remarque du propriétaire au moment de valider/refuser
  cree_le timestamptz not null default now(),
  decide_le timestamptz,
  decide_par uuid references auth.users(id),
  fait_le timestamptz
);
create index if not exists agent_taches_statut_idx on public.agent_taches (statut, priorite desc, cree_le desc);

alter table public.agent_taches enable row level security;
create policy agent_taches_admin on public.agent_taches
  for all using (is_admin()) with check (is_admin());
