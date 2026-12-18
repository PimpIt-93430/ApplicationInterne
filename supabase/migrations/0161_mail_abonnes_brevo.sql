-- Import des contacts Brevo dans le Hub (2026-12-18, « je veux remplacer Brevo et faire plus »).
-- Infos utiles pour cibler les campagnes (commandes, dépense, ville, tags Shopify) et trace de
-- l'origine Brevo. Un contact bloqué chez Brevo (emailBlacklisted) est importé avec desinscrit_le
-- rempli : il ne reçoit aucune campagne. Appliquée en direct.
alter table public.mail_abonnes
  add column if not exists nom text,
  add column if not exists ville text,
  add column if not exists nb_commandes integer,
  add column if not exists total_depense numeric,
  add column if not exists tags text[] not null default '{}',
  add column if not exists brevo_id bigint,
  add column if not exists brevo_listes integer[] not null default '{}',
  add column if not exists importe_le timestamptz;
create index if not exists mail_abonnes_pays_idx on public.mail_abonnes (pays) where desinscrit_le is null;
