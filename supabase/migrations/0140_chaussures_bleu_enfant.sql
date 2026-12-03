-- Stock pop-up : paires Bleu et paires enfant (retour utilisateur du 2026-12-03 : "rajoute les
-- paires bleu et les paires enfant"). Shopify a les Clogs Hexa Bleu ciel (36-37 → 45-46) et les
-- Clogs Hexa Enfant Noir / Violet (23-24 → 35-36) ; SumUp vend déjà des "41-42 · Bleu" qui étaient
-- ignorées faute de couleur autorisée. Les enfants sont des couleurs à part ("Enfant Noir",
-- "Enfant Violet") pour ne pas se mélanger avec les Noir adulte. Stock visé créé à 0 : à régler
-- dans Stock cible.

alter table public.chaussures_stock drop constraint if exists chaussures_stock_couleur_check;
alter table public.chaussures_stock drop constraint if exists chaussures_stock_taille_check;
alter table public.chaussures_inventaires drop constraint if exists chaussures_inventaires_couleur_check;
alter table public.chaussures_inventaires drop constraint if exists chaussures_inventaires_taille_check;
alter table public.chaussures_mapping_sumup drop constraint if exists chaussures_mapping_sumup_couleur_check;
alter table public.chaussures_mapping_sumup drop constraint if exists chaussures_mapping_sumup_taille_check;

alter table public.chaussures_stock add constraint chaussures_stock_couleur_check
  check (couleur in ('Noir', 'Kaki', 'Rose', 'Gris', 'Bleu', 'Enfant Noir', 'Enfant Violet'));
alter table public.chaussures_stock add constraint chaussures_stock_taille_check
  check (taille in ('36-37', '38-39', '40-41', '41-42', '43-44', '45-46', '23-24', '25-26', '27-28', '29-30', '31-32', '33-34', '35-36'));
alter table public.chaussures_inventaires add constraint chaussures_inventaires_couleur_check
  check (couleur in ('Noir', 'Kaki', 'Rose', 'Gris', 'Bleu', 'Enfant Noir', 'Enfant Violet'));
alter table public.chaussures_inventaires add constraint chaussures_inventaires_taille_check
  check (taille in ('36-37', '38-39', '40-41', '41-42', '43-44', '45-46', '23-24', '25-26', '27-28', '29-30', '31-32', '33-34', '35-36'));
alter table public.chaussures_mapping_sumup add constraint chaussures_mapping_sumup_couleur_check
  check (couleur in ('Noir', 'Kaki', 'Rose', 'Gris', 'Bleu', 'Enfant Noir', 'Enfant Violet'));
alter table public.chaussures_mapping_sumup add constraint chaussures_mapping_sumup_taille_check
  check (taille in ('36-37', '38-39', '40-41', '41-42', '43-44', '45-46', '23-24', '25-26', '27-28', '29-30', '31-32', '33-34', '35-36'));

insert into public.chaussures_stock (couleur, taille, stock_initial)
select 'Bleu', t, 0 from unnest(array['36-37', '38-39', '40-41', '41-42', '43-44', '45-46']) as t
on conflict (couleur, taille) do nothing;

insert into public.chaussures_stock (couleur, taille, stock_initial)
select c, t, 0
from unnest(array['Enfant Noir', 'Enfant Violet']) as c
cross join unnest(array['23-24', '25-26', '27-28', '29-30', '31-32', '33-34', '35-36']) as t
on conflict (couleur, taille) do nothing;
