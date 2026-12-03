-- Stock pop-up : paires Marron (retour utilisateur du 2026-12-03, en plus de 0140). Shopify a les
-- Clogs Hexa Marron en 36-37 → 45-46. Stock visé créé à 0 : à régler dans Stock cible.

alter table public.chaussures_stock drop constraint if exists chaussures_stock_couleur_check;
alter table public.chaussures_inventaires drop constraint if exists chaussures_inventaires_couleur_check;
alter table public.chaussures_mapping_sumup drop constraint if exists chaussures_mapping_sumup_couleur_check;

alter table public.chaussures_stock add constraint chaussures_stock_couleur_check
  check (couleur in ('Noir', 'Kaki', 'Rose', 'Gris', 'Bleu', 'Marron', 'Enfant Noir', 'Enfant Violet'));
alter table public.chaussures_inventaires add constraint chaussures_inventaires_couleur_check
  check (couleur in ('Noir', 'Kaki', 'Rose', 'Gris', 'Bleu', 'Marron', 'Enfant Noir', 'Enfant Violet'));
alter table public.chaussures_mapping_sumup add constraint chaussures_mapping_sumup_couleur_check
  check (couleur in ('Noir', 'Kaki', 'Rose', 'Gris', 'Bleu', 'Marron', 'Enfant Noir', 'Enfant Violet'));

insert into public.chaussures_stock (couleur, taille, stock_initial)
select 'Marron', t, 0 from unnest(array['36-37', '38-39', '40-41', '41-42', '43-44', '45-46']) as t
on conflict (couleur, taille) do nothing;
