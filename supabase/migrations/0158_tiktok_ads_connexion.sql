-- Connexion à l'API TikTok Ads (Marketing API) pour lire la dépense pub (GMV Max compris) jour par
-- jour (Hub, page Bénéfice par jour, 2026-12-16). Une seule ligne. Admins seulement. Appliquée en direct.
create table if not exists public.tiktok_ads_connexion (
  id boolean primary key default true check (id),
  access_token text not null,
  advertiser_ids text[] not null default '{}',
  scope jsonb,
  mis_a_jour_le timestamptz not null default now()
);
alter table public.tiktok_ads_connexion enable row level security;
drop policy if exists tiktok_ads_connexion_admin on public.tiktok_ads_connexion;
create policy tiktok_ads_connexion_admin on public.tiktok_ads_connexion
  for all to authenticated using (is_admin()) with check (is_admin());
