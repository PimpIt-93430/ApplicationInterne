-- 0154 : dépenses de pub par canal et par mois, relevées sur Qonto (lecture seule) par le Hub
-- (2026-12-11) : Meta (libellés « FACEBK * »), Snapchat (« SNAP ADS »), TikTok (« TikTok Ads »),
-- Google Ads (« GOOGLE ADS », aucun paiement Qonto à ce jour). Additive : nouvelle table.

create table if not exists public.pub_mensuelle (
  canal text not null,                 -- 'meta', 'snap', 'tiktok', 'google'
  mois text not null,                  -- 'YYYY-MM'
  montant numeric not null default 0,  -- € TTC payés
  nb_paiements int not null default 0,
  mis_a_jour_le timestamptz not null default now(),
  primary key (canal, mois)
);
alter table public.pub_mensuelle enable row level security;
create policy pub_mensuelle_admin on public.pub_mensuelle for all using (is_admin()) with check (is_admin());
