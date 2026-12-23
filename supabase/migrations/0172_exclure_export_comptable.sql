-- Case « Ne pas faire apparaître dans l'export comptable » (fiche employé > Contrat), cf. demande du
-- 2026-12-23 pour le compte de test « Liam cedecias 2 », qui reste visible partout ailleurs.
alter table public.informations_rh add column if not exists exclure_export_comptable boolean not null default false;

insert into public.informations_rh (profile_id, exclure_export_comptable)
values ('77e9a211-3304-4ccf-9e38-4f85d39f6da5', true)
on conflict (profile_id) do update set exclure_export_comptable = true, updated_at = now();
