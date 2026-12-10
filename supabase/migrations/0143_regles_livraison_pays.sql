-- Règles de livraison par pays (cf. retour utilisateur du 2026-12-10 : "dans le hub dans commandes
-- shopify dans règles de livraison il faut que je puisse créer des règles par pays") — une règle
-- peut viser un pays précis (code ISO, ex. 'BE'), prioritaire sur la règle générale
-- France/International de la même ligne. '' = pas de pays (règle générale, comportement d'avant).
alter table regles_livraison add column pays text not null default '';
