-- Ventes SumUp payées par carte : l'API transactions ne donne ni le nom ni la variante du produit
-- (constaté le 2026-12-22, ~70 % des ventes sans détail) ; l'API « ventes de caisse »
-- (/v1.0/merchants/{mc}/sales/{id}) les donne (items[].name + feature variant_name « 38-39 · Noir »).
-- La synchro lit désormais cette API ; on garde l'identifiant de vente de caisse et la date de
-- reconstruction des lignes. ligne_no + index unique : plus de lignes en double quand deux synchros
-- se chevauchent (constaté : même vente insérée 2 ou 3 fois).
alter table public.ventes_sumup add column if not exists client_transaction_id text;
alter table public.ventes_sumup add column if not exists lignes_caisse_le timestamptz;
alter table public.ventes_sumup_lignes add column if not exists ligne_no integer;
create unique index if not exists ventes_sumup_lignes_vente_ligne_uniq on public.ventes_sumup_lignes (vente_id, ligne_no);
