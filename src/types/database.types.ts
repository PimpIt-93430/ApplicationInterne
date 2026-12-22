export type Role = 'admin' | 'employe';
export type TypeContrat = 'manager' | 'employe' | 'alternant';
export type StatutShift = 'brouillon' | 'valide' | 'publie';
export type TypeConge = 'conge' | 'indisponibilite' | 'absence' | 'repos' | 'maladie';
export type StatutConge = 'en_attente' | 'validee' | 'refusee';
// Finance reste strictement réservé aux admins (décision explicite, migration 0035) : pas de droit
// pour ça, uniquement "calendrier" peut être accordé à un non-admin.
export type Fonctionnalite = 'calendrier' | 'equipe';
export type StatutVenteEspece = 'confirmee' | 'annulee';

export interface Profile {
  id: string;
  nom_complet: string;
  email: string;
  role: Role;
  type_contrat: TypeContrat;
  couleur: string;
  heures_max_semaine: number | null;
  actif: boolean;
  /** Droit coché par un admin dans le Hub : lecture des ventes de tous les pop-ups (migration 0128),
   * sans rien ouvrir d'autre. */
  voir_chiffres_tous_popups?: boolean;
  created_at: string;
  updated_at: string;
}

export interface PopUp {
  id: string;
  nom: string;
  couleur: string;
  actif: boolean;
  est_local: boolean;
  /** Date d'ouverture / fermeture prévue — nullable (inconnue, ou non pertinent pour le local). */
  date_debut: string | null;
  date_fin: string | null;
  /** Coordonnées GPS du pop-up, saisies à la main — sert à retrouver quel lieu a fait une vente
   * SumUp par proximité (cf. src/api/ventesSumup.ts), aucun autre champ fiable pour ça. */
  lat: number | null;
  lon: number | null;
  /** Pointage QR + photo de la caisse activé pour ce pop-up (case Hub > Pop up, migration 0132). */
  pointage_actif: boolean;
  /** Créneaux matin/après-midi prédéfinis pour ce lieu (indépendants du jour de la semaine,
   * contrairement à regles_horaires_ouverture) — nullable tant que l'admin ne les a pas réglés. */
  matin_debut: string | null;
  matin_fin: string | null;
  apres_midi_debut: string | null;
  apres_midi_fin: string | null;
  /** Pause optionnelle sur chacun des deux créneaux prédéfinis — les deux nulles ensemble si pas
   * de pause pour ce créneau. */
  matin_pause_debut: string | null;
  matin_pause_fin: string | null;
  apres_midi_pause_debut: string | null;
  apres_midi_pause_fin: string | null;
  /** Objectif fixé par un admin : % du total espèces (appli + SumUp non déclarées) qui doit passer
   * par la déclaration manuelle (écran Ventes) — cf. ObjectifEspecesRH (RH). Nullable tant que
   * l'admin ne l'a pas réglé. */
  objectif_pourcentage_espece_appli: number | null;
  /** Case cochée dans Hub > Pop-up : les alternants attribués à ce pop-up ont l'onglet "Ventes"
   * (déclaration d'espèces + chiffres du jour) — cf. migration 0123, aussi vérifié en RLS. */
  ventes_alternants: boolean;
}

/** Pointage arrivée/départ (cf. migrations 0130-0133) — créé par la fonction serveur pointer()
 * après scan du QR du pop-up + photo de la caisse, ou à la main par un admin/manager (saisi_par
 * renseigné, pas de photo). */
export type TypePointage = 'arrivee' | 'depart';

export interface Pointage {
  id: string;
  profile_id: string;
  pop_up_id: string;
  type: TypePointage;
  horodatage: string;
  /** Chemin dans le bucket privé "pointages-photos" (photo de la caisse prise au scan). */
  photo_path: string | null;
  saisi_par: string | null;
  created_at: string;
}

/** Attribution d'une personne à un lieu où elle peut être planifiée. Une personne peut être
 * attribuée à plusieurs lieux. Les admins n'ont pas besoin d'y figurer : ils sont considérés
 * attribués à tous les lieux (vérifié via profile.role === 'admin'). */

export interface ProfilPopUp {
  id: string;
  profile_id: string;
  pop_up_id: string;
  created_at: string;
}

/** Accès élargi accordé à un employé non-admin sur Calendrier (responsable d'un pop-up),
 * éventuellement limité à un seul pop-up (`pop_up_id: null` = tous les pop-ups) — cf.
 * `a_droit`/`a_droit_sur_profil` en RLS (migration 0034). Le Stock n'a pas de droit dédié : il
 * continue de suivre `ProfilPopUp`. Finance reste strictement réservé aux admins (migration 0035,
 * décision explicite — pas de droit possible pour ça). */
export interface DroitEmploye {
  id: string;
  profile_id: string;
  fonctionnalite: Fonctionnalite;
  pop_up_id: string | null;
  created_at: string;
}

/** Encaissement en espèces déclaré manuellement par un manager (écran "Ventes"), distinct des
 * ventes carte SumUp synchronisées automatiquement (cf. VenteSumup). Jamais supprimée : une vente
 * annulée reste visible avec `annule_par`/`annule_le` renseignés (cf. migration 0048). */
export interface VenteEspece {
  id: string;
  pop_up_id: string;
  profile_id: string;
  montant: number;
  statut: StatutVenteEspece;
  annule_par: string | null;
  annule_le: string | null;
  created_at: string;
}

export interface RegleHoraireOuverture {
  id: string;
  pop_up_id: string;
  jour_semaine: number;
  heure_ouverture: string;
  heure_fermeture: string;
  actif: boolean;
}

/** Horaire de travail par défaut d'une personne pour un jour de la semaine donné, à l'un de ses
 * lieux attribués (profil_pop_ups) : c'est ce que la génération automatique du planning utilise
 * pour créer ses créneaux, sauf indisponibilité (table conges) ce jour-là. */
export interface HoraireRecurrentProfil {
  id: string;
  profile_id: string;
  pop_up_id: string;
  jour_semaine: number;
  heure_debut: string;
  heure_fin: string;
  actif: boolean;
  updated_at: string;
  /** Pause déjeuner optionnelle (même principe que PlanningShift.pause_debut/pause_fin) — les
   * deux nulles ensemble si pas de pause. Optionnelles pour ne pas casser les upserts existants. */
  pause_debut?: string | null;
  pause_fin?: string | null;
  /** 'toutes' : cet horaire s'applique chaque semaine. 'premiere'/'deuxieme' : un jour sur deux,
   * seulement la semaine correspondante — la parité est calée sur la semaine d'ouverture du
   * pop-up (pop_ups.date_debut), cf. semaineCorrespondPourFrequence dans generationPlanning.ts.
   * Fait partie de la clé d'unicité avec profile_id/jour_semaine (migration 0063) : une même
   * personne peut donc avoir un horaire 'premiere' ET un 'deuxieme' différents pour le même jour
   * de semaine (heures distinctes d'une semaine à l'autre). */
  semaine_reference: 'toutes' | 'premiere' | 'deuxieme';
}

export interface PlanningShift {
  id: string;
  pop_up_id: string;
  profile_id: string;
  date: string;
  heure_debut: string;
  heure_fin: string;
  statut: StatutShift;
  genere_automatiquement: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** Étiquette libre affichée sur le bloc (ex. "Ouverture", "Fermeture"...), liste fixe côté
   * client (cf. ETIQUETTES_SHIFT dans PanneauCreationShift.tsx). Nullable = pas d'étiquette.
   * Optionnelle (et non juste nullable) pour que les inserts existants qui ne la renseignent pas
   * (génération auto du planning, cf. domain/generationPlanning.ts) restent valides tels quels. */
  etiquette?: string | null;
  /** Pause déjeuner optionnelle (ex. 13h-14h sur un shift 10h-18h) — les deux nulles ensemble si
   * pas de pause. Optionnelles pour ne pas casser les inserts existants qui ne les renseignent pas. */
  pause_debut?: string | null;
  pause_fin?: string | null;
}

export interface Conge {
  id: string;
  profile_id: string;
  date_debut: string;
  date_fin: string;
  heure_debut: string | null;
  heure_fin: string | null;
  type: TypeConge;
  note: string | null;
  statut: StatutConge;
  traite_par: string | null;
  traite_le: string | null;
  created_at: string;
}

export interface JourEcoleAlternant {
  id: string;
  profile_id: string;
  date: string;
  note: string | null;
  created_at: string;
}

export type StatutDemande = 'en_attente' | 'validee' | 'refusee';
export type ActionJourCalendrierEcole = 'ajout' | 'suppression';

/** Demande groupée de modification du calendrier école (plusieurs mois à la fois) — un alternant
 * ne peut plus toucher directement à `jours_ecole_alternant` (migration 0052), il propose des
 * changements que seul l'admin applique en validant. */
export interface DemandeCalendrierEcole {
  id: string;
  profile_id: string;
  statut: StatutDemande;
  traite_par: string | null;
  traite_le: string | null;
  created_at: string;
}

export interface JourCalendrierEcoleDemande {
  id: string;
  demande_id: string;
  date: string;
  action: ActionJourCalendrierEcole;
}

export interface Notification {
  id: string;
  profile_id: string;
  titre: string;
  corps: string;
  lu: boolean;
  created_at: string;
}

/** Informations RH sensibles d'un collaborateur (écran Équipe, web uniquement) — séparées de
 * `Profile` car ce dernier est lisible par tout utilisateur connecté (cf. policy
 * "profils_lecture") : ces champs ne doivent être visibles que par l'admin et la personne
 * concernée (cf. policies "informations_rh_*" dans la migration 0030). */
export interface InformationsRh {
  profile_id: string;

  genre: string | null;
  nationalite: string | null;
  date_naissance: string | null;
  pays_naissance: string | null;
  departement_naissance: string | null;
  commune_naissance: string | null;
  situation_familiale: string | null;
  nombre_personnes_charge: number | null;

  tel_mobile: string | null;
  tel_fixe: string | null;
  notifications_sms: boolean;
  adresse: string | null;
  complement_adresse: string | null;
  code_postal: string | null;
  ville: string | null;
  pays: string | null;

  contact_urgence_prenom: string | null;
  contact_urgence_nom: string | null;
  contact_urgence_lien: string | null;
  contact_urgence_tel_mobile: string | null;
  contact_urgence_tel_fixe: string | null;

  nom_titulaire_compte: string | null;
  iban: string | null;
  bic: string | null;

  numero_secu: string | null;
  handicap: boolean;
  type_handicap: string | null;
  date_derniere_visite_medicale: string | null;
  visite_medicale_renforcee: boolean;
  prochaine_visite_medicale: string | null;

  matricule: string | null;
  date_debut_contrat: string | null;
  heure_debut_contrat: string | null;
  responsable_hierarchique_id: string | null;
  etablissement_par_defaut_id: string | null;

  travailleur_etranger: boolean;
  autorisation_travail: string | null;

  /** Coché = les heures du dimanche de cette personne sont exclues du total RH (Demande & RH),
   * car payées sur un contrat séparé. Décoché par défaut : le dimanche compte normalement comme
   * n'importe quel autre jour. */
  exclure_heures_dimanche: boolean;

  /** Email utilisé par ce salarié pour se connecter à SumUp — sert à rattacher ses ventes (champ
   * `user` d'une transaction SumUp). Ici et pas sur `profiles` : ce dernier est lisible/modifiable
   * par tout employé connecté, ce qui en ferait un champ non fiable pour l'attribution financière. */
  sumup_email: string | null;

  updated_at: string;
}

export interface DocumentEmploye {
  id: string;
  profile_id: string;
  nom_fichier: string;
  chemin_stockage: string;
  uploaded_by: string;
  created_at: string;
}

/** Guide global (procédures pop-up, fonctionnement caisse, etc.) — contrairement à
 * DocumentEmploye, pas rattaché à une personne : lisible par tout le monde, écrit par un admin
 * seulement (cf. Profil > "Afficher les informations"). */
export interface Guide {
  id: string;
  titre: string;
  nom_fichier: string;
  chemin_stockage: string;
  uploaded_by: string;
  created_at: string;
}

export type TypeMouvementStock = 'reception' | 'ajustement' | 'pesee' | 'estimation';

export type TaillePin = 'petit' | 'moyen' | 'gros';

export type EmplacementType = 'boite_rouge' | 'bac_gris';

export interface StockPin {
  id: string;
  nom: string;
  sku_pimpit: string | null;
  sku_fournisseur: string | null;
  fournisseur: string | null;
  photo_url: string | null;
  description: string | null;
  poids_unitaire: number | null;
  poids_total: number | null;
  stock_general: number;
  stock_a_ramener: number;
  seuil_cible: number | null;
  taille: TaillePin | null;
  /** Emplacement physique dans l'entrepot (plan de rangement calcule depuis l'historique de
   * commandes) : "boite_rouge" (emplacement_numero = 1-72) ou "bac_gris" (emplacement_rangement
   * = 1-6, emplacement_numero = 1-36). Null si le pin n'a pas encore d'emplacement attribue. */
  emplacement_type: EmplacementType | null;
  emplacement_rangement: number | null;
  emplacement_numero: number | null;
  prix_revente_ht: number | null;
  a_completer: boolean;
  actif: boolean;
  airtable_record_id: string | null;
  created_at: string;
  updated_at: string;
}

export type CouleurChaussure = 'Noir' | 'Kaki' | 'Rose' | 'Gris' | 'Bleu' | 'Marron' | 'Enfant Noir' | 'Enfant Violet';
export type TailleChaussure =
  | '36-37'
  | '38-39'
  | '40-41'
  | '41-42'
  | '43-44'
  | '45-46'
  | '23-24'
  | '25-26'
  | '27-28'
  | '29-30'
  | '31-32'
  | '33-34'
  | '35-36';

export interface ChaussureStock {
  id: string;
  couleur: CouleurChaussure;
  taille: TailleChaussure;
  /** Niveau de stock visé — "à ramener" ne se stocke plus nulle part, il se calcule (stock_initial
   * moins le dernier inventaire compté, cf. calculerAramener dans src/api/chaussures.ts). */
  stock_initial: number;
  updated_at: string;
}

/** Un comptage réel par le pop-up, couleur/taille par couleur/taille — jamais écrasé (contrairement
 * à l'ancien système "à ramener"), donc garde tout l'historique des inventaires passés. Propre à
 * chaque pop-up (contrairement à ChaussureStock.stock_initial, qui reste unique et partagé). */
export interface ChaussureInventaire {
  id: string;
  pop_up_id: string;
  couleur: CouleurChaussure;
  taille: TailleChaussure;
  quantite_comptee: number;
  profile_id: string;
  created_at: string;
}

/** Une ligne produit d'une transaction SumUp (cf. sync-ventes-sumup) — pop_up_id/horodatage
 * dénormalisés depuis ventes_sumup pour que ces lignes restent lisibles par le pop-up concerné
 * sans passer par la table financière (réservée aux admins, cf. ventes_sumup). */
export interface VenteSumupLigne {
  id: string;
  vente_id: string;
  pop_up_id: string | null;
  horodatage: string;
  nom_produit: string;
  /** Porte parfois la variante choisie à la vente, ex. "43-44 · Noir" pour "Clogs" — cf.
   * resoudreVentesSumup, qui la parse en priorité avant de retomber sur chaussures_mapping_sumup.
   * Chaîne vide si SumUp n'a vraiment aucune description, null tant que non encore vérifié (cf.
   * sync-ventes-sumup, passe de réparation). */
  description: string | null;
  quantite: number;
  created_at: string;
}

/** Correspondance entre un nom de produit du catalogue SumUp et une couleur/taille chez nous —
 * gérée à la main par un admin (pas de parsing automatique du nom, plus fiable). */
export interface ChaussureMappingSumup {
  id: string;
  nom_produit: string;
  couleur: CouleurChaussure;
  taille: TailleChaussure;
  created_at: string;
  updated_at: string;
}

/** Même principe que ChaussureStock — mêmes couleurs/tailles que les chaussures (cf. retour
 * utilisateur : "lanières, cest les mêmes couleurs et pointures que les chaussures"). */
export interface LaniereStock {
  id: string;
  couleur: CouleurChaussure;
  taille: TailleChaussure;
  stock_initial: number;
  updated_at: string;
}

/** Même principe que ChaussureInventaire. */
export interface LaniereInventaire {
  id: string;
  pop_up_id: string;
  couleur: CouleurChaussure;
  taille: TailleChaussure;
  quantite_comptee: number;
  profile_id: string;
  created_at: string;
}

/** Même principe que ChaussureMappingSumup. */
export interface LaniereMappingSumup {
  id: string;
  nom_produit: string;
  couleur: CouleurChaussure;
  taille: TailleChaussure;
  created_at: string;
  updated_at: string;
}

/** Retour utilisateur du 2026-09-18 : plusieurs générations iPhone partagent la même coque —
 * regroupement en 13 modèles (remplace l'ancien modele x variante). */
export type ModeleCoque =
  | '13/14/15'
  | '13/14 Pro'
  | '13/14 Pro Max'
  | '15 Pro'
  | '15 Pro Max'
  | '15 Plus'
  | '16'
  | '16 Pro'
  | '16 Pro Max'
  | '16 Plus'
  | '17'
  | '17 Pro'
  | '17 Pro Max';
export type CouleurCoqueSac = 'Rose' | 'Noir';

/** Même principe que ChaussureStock (stock visé, unique et partagé entre pop-ups). */
export interface CoqueStock {
  id: string;
  modele: ModeleCoque;
  couleur: CouleurCoqueSac;
  stock_initial: number;
  updated_at: string;
}

/** Même principe que ChaussureInventaire (comptage réel par pop-up, jamais écrasé). */
export interface CoqueInventaire {
  id: string;
  pop_up_id: string;
  modele: ModeleCoque;
  couleur: CouleurCoqueSac;
  quantite_comptee: number;
  profile_id: string;
  created_at: string;
}

/** Même principe que ChaussureMappingSumup. */
export interface CoqueMappingSumup {
  id: string;
  nom_produit: string;
  modele: ModeleCoque;
  couleur: CouleurCoqueSac;
  created_at: string;
  updated_at: string;
}

export type ProduitSac = 'Grandes Pochettes' | 'Petites Pochettes' | "Sac Pimp-it + 6 pin's";

/** Même principe que ChaussureStock — "produit" (lequel des 3 articles) plutôt que "taille". */
export interface SacStock {
  id: string;
  produit: ProduitSac;
  couleur: CouleurCoqueSac;
  stock_initial: number;
  updated_at: string;
}

export interface SacInventaire {
  id: string;
  pop_up_id: string;
  produit: ProduitSac;
  couleur: CouleurCoqueSac;
  quantite_comptee: number;
  profile_id: string;
  created_at: string;
}

export interface SacMappingSumup {
  id: string;
  nom_produit: string;
  produit: ProduitSac;
  couleur: CouleurCoqueSac;
  created_at: string;
  updated_at: string;
}

/** Attribution directe d'un email SumUp à un pop-up (pas à une personne, contrairement à
 * InformationsRh.sumup_email) — consultée en priorité sur le GPS par sync-ventes-sumup. */
export interface SumupEmailPopUp {
  id: string;
  email: string;
  pop_up_id: string;
  created_at: string;
  updated_at: string;
}

export interface PopUpPinBoite {
  id: string;
  pop_up_id: string;
  pin_id: string;
  case_position: string;
  a_commander: boolean;
  poids_pese: number | null;
  quantite_restante: number | null;
  pourcentage_restant: number | null;
  maj_par: string | null;
  updated_at: string;
}

/** Trace "qui a rempli quelle boîte, quand" — indépendante des flags a_commander. */
export interface PopUpBoiteRemplissage {
  id: string;
  pop_up_id: string;
  case_position: string;
  profile_id: string;
  created_at: string;
}

/** Une ligne par pin à chaque validation de commande reçue : sert d'historique visible et de
 * base au cron hebdomadaire qui ajuste seuil_cible (voir migration 0029). */
export interface CommandeHistorique {
  id: string;
  pop_up_id: string;
  pin_id: string;
  trouve: boolean;
  profile_id: string | null;
  created_at: string;
}

export type StatutCommandePopUp = 'envoyee' | 'prete' | 'recue';

/** Cycle de vie d'une commande envoyée par un pop-up au local : envoyée (par le pop-up) → prête
 * (préparée/pesée par le local) → reçue (par le pop-up, une fois récupérée). Une seule commande
 * pas encore reçue à la fois par pop-up (contrainte en base, migration 0037). */
export interface CommandePopUp {
  id: string;
  pop_up_id: string;
  statut: StatutCommandePopUp;
  envoyee_par: string | null;
  envoyee_at: string;
  preparee_par: string | null;
  preparee_at: string | null;
  recue_par: string | null;
  recue_at: string | null;
  created_at: string;
}

/** Un pin de la commande — "fait" = le local a pesé/préparé ce pin pour cette commande. */
export interface CommandeLigne {
  id: string;
  commande_id: string;
  pin_id: string;
  fait: boolean;
  /** Quantité envoyée de ce pin au pop-up — cf. migration 0097, retour utilisateur du 2026-09-05 :
   * "il faut que le pin's soit décrémenté de 100 200 ou 300 ou met 100 par defaut". */
  quantite: number;
  /** Rupture signalée par le local à la préparation (migration 0159). */
  rupture: boolean;
  /** Quantité déclarée reçue par le pop-up (null tant que pas reçue, migration 0159). */
  quantite_recue: number | null;
  updated_at: string;
}

export type StatutCommandeConsommables = 'demandee' | 'envoyee' | 'recue';
export type TypeConsommable =
  | 'pochon'
  | 'sac_chaussures'
  | 'scotch_double_face'
  | 'enveloppes'
  | 'sac_poubelle'
  | 'autre';

/** Cycle de vie d'une commande de consommables : demandée (par le pop-up) → envoyée (par le
 * local, une fois préparée) → reçue (par le pop-up, une fois récupérée) — même principe que
 * CommandePopUp pour les pin's, sans étape de pesée/préparation détaillée (migration 0043). */
export interface CommandeConsommables {
  id: string;
  pop_up_id: string;
  statut: StatutCommandeConsommables;
  demandee_par: string | null;
  demandee_at: string;
  envoyee_par: string | null;
  envoyee_at: string | null;
  recue_par: string | null;
  recue_at: string | null;
  created_at: string;
}

export interface CommandeConsommableLigne {
  id: string;
  commande_id: string;
  type: TypeConsommable;
  description: string | null;
  rupture: boolean;
  recu: boolean | null;
  created_at: string;
}

export type StatutCommandeProduits = 'demandee' | 'envoyee' | 'recue';
export type CategorieProduit = 'chaussures' | 'coques' | 'sacs' | 'lanieres';

/** Catégorie saisie depuis la colonne de l'onglet Stock (migration 0125) — les 4 produits + les
 * consommables (les pin's ont leur propre circuit : remplissage des boîtes). */
export type CategorieSaisieStock = CategorieProduit | 'consommables';

/** Brouillon validé de la prochaine commande pour un pop-up et une catégorie (migration 0125) :
 * sa présence rend la catégorie "verte", supprimé une fois la commande envoyée. `quantites` est
 * indexé par id de variante (produits) ou par type de consommable. */
export interface StockSaisieCommande {
  id: string;
  pop_up_id: string;
  categorie: CategorieSaisieStock;
  quantites: Record<string, number>;
  description_autre: string | null;
  validee_par: string | null;
  validee_at: string;
  /** Chaussures (migration 0165) : ce que l'app proposait (à ramener) au moment de la saisie — l'écart
   * avec `quantites` est gardé quand la commande se recalcule avec les ventes. */
  reference_auto?: Record<string, number> | null;
}

/** Cycle de vie d'une commande de Produits (chaussures/coques/sacs/lanières) : demandée (par le pop-up) →
 * envoyée (par le local, une fois préparée) → reçue (par le pop-up) — même principe que
 * CommandeConsommables (migration 0098), avec une quantité par ligne comme les pin's. */
export interface CommandeProduits {
  id: string;
  pop_up_id: string;
  statut: StatutCommandeProduits;
  demandee_par: string | null;
  demandee_at: string;
  envoyee_par: string | null;
  envoyee_at: string | null;
  recue_par: string | null;
  recue_at: string | null;
  created_at: string;
  /** Migration 0165 : paires recalculées avec les ventes SumUp, écarts saisis à la main, gel au
   * début de la préparation par le local. */
  chaussures_auto?: boolean;
  coques_auto?: boolean;
  coques_ajustements?: Record<string, number>;
  chaussures_ajustements?: Record<string, number>;
  chaussures_figee_le?: string | null;
}

/** `produit_id` pointe vers chaussures_stock/coques_stock/sacs_stock selon `categorie` (pas de FK
 * unique possible vers 3 tables différentes) — `libelle` dénormalise la description de la variante
 * au moment de la demande (ex. "Noir — 40-41"), cf. migration 0098. */
export interface CommandeProduitLigne {
  id: string;
  commande_id: string;
  categorie: CategorieProduit;
  produit_id: string;
  libelle: string;
  quantite: number;
  fait: boolean;
  rupture: boolean;
  quantite_recue: number | null;
  created_at: string;
  /** Paires proposées par le calcul (ventes − reçues − en route), migration 0165. */
  chaussures_proposees?: number | null;
}

/** Une paire, vue par le calcul du stock de chaussures d'un pop-up (rpc chaussures_besoins, 0165). */
export interface BesoinChaussure {
  chaussure_id: string;
  couleur: string;
  taille: string;
  stock_initial: number;
  vendues: number;
  recues: number;
  en_route: number;
  stock_estime: number;
  a_ramener: number;
  dans_commande: number;
}

export type StatutCommandeRevendeur = 'nouvelle' | 'traitee';

/** Commande reçue depuis l'espace revendeur public (cf. migration 0115, Hub app/(hub)/
 * commandes-revendeurs) — retour utilisateur du 2026-09-21 : doit aussi apparaître dans "Voir la
 * commande" du local sur l'appli, préparée avec le même workflow que CommandePopUp (coche pin par
 * pin trouvé/pas trouvé, cf. CommandeRevendeurLigne.fait). */
export interface CommandeRevendeur {
  id: string;
  entreprise: string;
  statut: StatutCommandeRevendeur;
  sous_total_ht: number | null;
  remise_pourcentage: number;
  total_ht: number;
  created_at: string;
}

export interface CommandeRevendeurLigne {
  id: string;
  commande_id: string;
  airtable_record_id: string | null;
  nom: string;
  sku_fournisseur: string | null;
  prix_unitaire_ht: number;
  quantite: number;
  fait: boolean;
  created_at: string;
}

export type StatutVenteSumup = 'SUCCESSFUL' | 'CANCELLED' | 'FAILED' | 'REFUNDED' | 'CHARGE_BACK';

/** Vente SumUp synchronisée chez nous (cf. supabase/functions/sync-ventes-sumup) — pop_up_id et
 * profile_id sont déduits automatiquement (proximité GPS / email SumUp mappé dans
 * informations_rh.sumup_email) et peuvent rester null si non résolus (cf. écran Finance, section
 * "Ventes non attribuées"). */
export interface VenteSumup {
  id: string;
  sumup_transaction_id: string;
  pop_up_id: string | null;
  profile_id: string | null;
  montant: number;
  devise: string;
  frais_montant: number | null;
  pourboire_montant: number | null;
  statut: StatutVenteSumup;
  moyen_paiement: string | null;
  horodatage: string;
  lat: number | null;
  lon: number | null;
  distance_pop_up_metres: number | null;
  sumup_email: string | null;
  created_at: string;
  updated_at: string;
}

export interface StockMouvement {
  id: string;
  pin_id: string;
  pop_up_id: string | null;
  type: TypeMouvementStock;
  quantite_delta: number | null;
  poids_pese: number | null;
  quantite_calculee: number | null;
  pourcentage_restant: number | null;
  case_position: string | null;
  note: string | null;
  profile_id: string | null;
  created_at: string;
}

/** Dépôt en banque du cash SumUp ("Espèce SumUp"), tous pop-up confondus : `periode_debut`/
 * `periode_fin` sont la période couverte par ce dépôt (pas forcément le jour du dépôt lui-même,
 * cf. `date_depot`) — admin uniquement, cf. migration 0088. */
export interface DepotEspece {
  id: string;
  periode_debut: string;
  periode_fin: string;
  date_depot: string;
  montant: number;
  profile_id: string;
  created_at: string;
}
