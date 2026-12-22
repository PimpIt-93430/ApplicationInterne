import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';

import { TYPES_CONSOMMABLES } from '@/api/consommables';
import { calculerCommandes } from '@/api/stock';
import { EnteteRetour } from '@/components/nav/EnteteRetour';
import { FeuilleModale } from '@/components/ui/FeuilleModale';
import { BarreOnglets } from '@/components/ui/BarreOnglets';
import { PanneauPreparationCommande } from '@/components/stock/StockScreen';
import { BoutonRupture, PanneauReceptionCommande, VueHistoriqueCommandes } from '@/components/stock/SuiviCommandes';
import { useBasculerRupture } from '@/hooks/useCommandesSuivi';
import {
  useCommandeActiveConsommables,
  useConsommablesEnAttenteLocal,
  useGererCommandeConsommables,
} from '@/hooks/useConsommables';
import { useQueryClient } from '@tanstack/react-query';

import { envoyerCommandeChaussures } from '@/api/chaussures';
import { useCatalogueProduits } from '@/hooks/useCatalogueProduits';
import { useBesoinsChaussures } from '@/hooks/useChaussures';
import { useGererSaisiesCommande } from '@/hooks/useSaisiesCommande';
import { useStatutsStock, type CategorieColonneStock } from '@/hooks/useStatutsStock';
import {
  useCommandeActiveProduits,
  useCommandeDetailProduits,
  useCommandesEnAttenteLocalProduits,
  useGererCommandeProduits,
  useGererPreparationCommandeProduits,
} from '@/hooks/useProduits';
import { usePopUps } from '@/hooks/usePopUps';
import { useAffectationsPopUp } from '@/hooks/useProfiles';
import {
  useCommandeRevendeurDetail,
  useCommandesRevendeursEnAttenteLocal,
  useGererPreparationCommandeRevendeur,
} from '@/hooks/useCommandesRevendeurs';
import {
  useCommandeActivePopUp,
  useCommandesEnAttenteLocal,
  useGererCommandePopUp,
  useGererPreparationCommande,
  useGrillePopUp,
} from '@/hooks/useStock';
import { construireMapAffectations, popUpsAttribues } from '@/utils/affectations';
import { useCommandeQuantitesStore } from '@/store/useCommandeQuantitesStore';
import type { CategorieProduit, CategorieSaisieStock, Profile, StockSaisieCommande, TypeConsommable } from '@/types/database.types';

const LABEL_COLONNE: Record<CategorieColonneStock, string> = {
  pins: "Pin's",
  chaussures: 'Chaussures',
  coques: 'Coques',
  sacs: 'Sacs & pochettes',
  lanieres: 'Lanières',
  consommables: 'Consommables',
};

const LABEL_CATEGORIE: Record<CategorieProduit, string> = {
  chaussures: 'Chaussures',
  coques: 'Coques',
  sacs: 'Sacs',
  lanieres: 'Lanières',
};
const LABEL_TYPE_CONSOMMABLE: Record<TypeConsommable, string> = Object.fromEntries(
  TYPES_CONSOMMABLES.map((t) => [t.valeur, t.label]),
) as Record<TypeConsommable, string>;

interface LigneProduitCandidate {
  categorie: CategorieProduit;
  produitId: string;
  libelle: string;
  quantite: number;
}

const CATEGORIES_PRODUITS: CategorieProduit[] = ['chaussures', 'coques', 'sacs', 'lanieres'];

/** Lignes de Produits à commander pour ce pop-up = les quantités saisies à la main dans chaque
 * case de la colonne Stock (stock_saisies_commande, migration 0125) — retour utilisateur du
 * 2026-10-23 : plus aucun calcul inventaire − ventes SumUp. */
function useProduitsACommander(saisies: StockSaisieCommande[]): { lignes: LigneProduitCandidate[]; chargement: boolean } {
  const { groupes, chargement } = useCatalogueProduits();

  const lignes = useMemo(() => {
    const resultat: LigneProduitCandidate[] = [];
    for (const categorie of CATEGORIES_PRODUITS) {
      const saisie = saisies.find((s) => s.categorie === categorie);
      if (!saisie) continue;
      for (const groupe of groupes[categorie]) {
        for (const variante of groupe.variantes) {
          const quantite = saisie.quantites[variante.id] ?? 0;
          if (quantite > 0) resultat.push({ categorie, produitId: variante.id, libelle: variante.libelleCommande, quantite });
        }
      }
    }
    return resultat;
  }, [saisies, groupes]);
  return { lignes, chargement };
}

function CaseACocher({ coche }: { coche: boolean }) {
  return (
    <View className={`h-6 w-6 items-center justify-center rounded-md border-2 ${coche ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300'}`}>
      {coche && <Text className="text-xs font-bold text-white">✓</Text>}
    </View>
  );
}

function LigneCheckable({ label, sousLigne, coche, onPress }: { label: string; sousLigne?: string; coche: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} className="mb-1.5 flex-row items-center justify-between rounded-xl bg-white p-3 shadow-sm">
      <View className="flex-1 pr-2">
        <Text className="text-sm font-semibold text-slate-800">{label}</Text>
        {!!sousLigne && <Text className="text-xs text-slate-400">{sousLigne}</Text>}
      </View>
      <CaseACocher coche={coche} />
    </Pressable>
  );
}

function CarteStatutCommande({
  titre,
  texte,
  couleur,
  onPress,
}: {
  titre: string;
  texte: string;
  couleur: 'amber' | 'emerald';
  onPress?: () => void;
}) {
  const classes = couleur === 'amber' ? 'bg-amber-50' : 'bg-emerald-50';
  const classesTexte = couleur === 'amber' ? 'text-amber-700' : 'text-emerald-700';
  const Conteneur = onPress ? Pressable : View;
  return (
    <Conteneur onPress={onPress} className={`mb-4 rounded-2xl p-3.5 ${classes}`}>
      <Text className={`mb-0.5 text-xs font-bold uppercase tracking-wide ${classesTexte}`}>{titre}</Text>
      <Text className={`text-sm font-semibold ${classesTexte}`}>{texte}</Text>
    </Conteneur>
  );
}

/** Article d'une commande déjà envoyée, avec un bouton pour le retirer (tant que le local ne l'a
 * pas prise en charge). */
function LigneEnvoyee({ label, sousLigne, desactive, onRetirer }: { label: string; sousLigne?: string; desactive: boolean; onRetirer: () => void }) {
  return (
    <View className="mb-1.5 flex-row items-center justify-between rounded-xl bg-white p-3 shadow-sm">
      <View className="flex-1 pr-2">
        <Text className="text-sm font-semibold text-slate-800">{label}</Text>
        {!!sousLigne && <Text className="text-xs text-slate-400">{sousLigne}</Text>}
      </View>
      <Pressable onPress={onRetirer} disabled={desactive} className="rounded-lg bg-red-50 px-3 py-2" accessibilityLabel={`Retirer ${label}`}>
        <Text className="text-xs font-bold text-red-600">Retirer</Text>
      </Pressable>
    </View>
  );
}

function TitreAAjouter() {
  return <Text className="mb-1.5 mt-2 text-xs font-semibold text-indigo-600">À ajouter à la commande :</Text>;
}

/** "Commande actuelle" + "Historique" côté pop-up : rassemble en une seule composition les pin's
 * signalés "à commander", les Produits et consommables saisis dans la colonne Stock —
 * cf. retour utilisateur du 2026-09-07 : "tu check la commande et tu l'envoies" en un seul geste,
 * là où jusqu'ici seuls les pin's avaient un circuit d'envoi complet. */
function VueCommandePopUp({ popUpId, popUpNom, profile }: { popUpId: string; popUpNom: string; profile: Profile }) {
  const [onglet, setOnglet] = useState<'actuelle' | 'historique'>('actuelle');

  // Pin's
  const { data: grille } = useGrillePopUp(popUpId);
  const { data: commandePins } = useCommandeActivePopUp(popUpId);
  const {
    envoyer: envoyerPins,
    basculerLigne: basculerLignePin,
    annuler: annulerPins,
  } = useGererCommandePopUp(popUpId);
  const lignesPins = useMemo(() => calculerCommandes(grille ?? []), [grille]);
  const [pinsExclus, setPinsExclus] = useState<Set<string>>(new Set());
  // Quantité par pin — même store que le bouton "Voir la commande et ajuster les quantités" de
  // l'écran Pin's, pour qu'un ajustement fait là-bas soit repris ici au moment de l'envoi.
  const quantites = useCommandeQuantitesStore((s) => s.quantites);
  const reinitialiserQuantites = useCommandeQuantitesStore((s) => s.reinitialiser);

  // Saisies de la colonne Stock (produits + consommables) et cases encore à faire.
  const { nonVertes, saisies, chargement: chargementStatuts } = useStatutsStock(popUpId);
  const { supprimer: supprimerSaisies } = useGererSaisiesCommande(popUpId);

  // Produits
  const { lignes: produitsCandidats, chargement: chargementCatalogue } = useProduitsACommander(saisies);
  const { data: commandeProduits } = useCommandeActiveProduits(popUpId);
  const {
    envoyer: envoyerProduits,
    ajouterLignes: ajouterLignesProduits,
    retirerLigne: retirerLigneProduit,
    annuler: annulerProduits,
  } = useGererCommandeProduits(popUpId);
  const [produitsExclus, setProduitsExclus] = useState<Set<string>>(new Set());
  // Chaussures avec compteur (migration 0165) : envoyées par le calcul des ventes, pas en lignes
  // fixes ; modifiables tant que le local n'a pas commencé la préparation.
  const queryClient = useQueryClient();
  const { compteurActif: compteurChaussures } = useBesoinsChaussures(popUpId);
  const { compteurActif: compteurCoques } = useBesoinsChaussures(popUpId, 'coques');
  const avecCompteur = (c: string) => (c === 'chaussures' && compteurChaussures) || (c === 'coques' && compteurCoques);
  const chaussuresModifiables =
    !commandeProduits || (commandeProduits.commande.statut === 'demandee' && !commandeProduits.commande.chaussures_figee_le);

  // Consommables — ceux cochés dans la case Consommables, décochables ici pour cet envoi.
  const { data: commandeConsommables } = useCommandeActiveConsommables(popUpId);
  const {
    demander: demanderConsommables,
    basculerLigne: basculerLigneConso,
    annuler: annulerConsommables,
  } = useGererCommandeConsommables(popUpId);
  const saisieConsommables = saisies.find((s) => s.categorie === 'consommables');
  const consommablesSaisis = Object.keys(saisieConsommables?.quantites ?? {}) as TypeConsommable[];
  const [consommablesExclus, setConsommablesExclus] = useState<Set<TypeConsommable>>(new Set());

  // Retour utilisateur du 2026-12-16 : une commande envoyée reste modifiable (ajout et retrait)
  // tant que le local ne l'a pas prise en charge — même règle que la base (RLS 0042, 0043, 0099) :
  // pin's au statut "envoyee", produits et consommables au statut "demandee".
  const pinsModifiables = commandePins?.commande.statut === 'envoyee';
  const produitsModifiables = commandeProduits?.commande.statut === 'demandee';
  const consommablesModifiables = commandeConsommables?.commande.statut === 'demandee';
  const peutAjouterProduits = !commandeProduits || produitsModifiables;
  // Pin's encore signalés « à commander » mais pas déjà dans la commande envoyée (le signalement
  // des boîtes reste actif jusqu'à la réception).
  const pinsDejaCommandes = new Set((commandePins?.lignes ?? []).map((l) => l.pin_id));
  const pinsCandidats = !commandePins ? lignesPins : pinsModifiables ? lignesPins.filter((l) => !pinsDejaCommandes.has(l.pin.id)) : [];
  const consommablesDejaDemandes = new Set((commandeConsommables?.lignes ?? []).map((l) => l.type));
  const consommablesCandidats = !commandeConsommables
    ? consommablesSaisis
    : consommablesModifiables
      ? consommablesSaisis.filter((t) => !consommablesDejaDemandes.has(t))
      : [];
  const consommablesChoisis = consommablesCandidats.filter((t) => !consommablesExclus.has(t));
  const [retraitEnCours, setRetraitEnCours] = useState(false);
  // Réception ligne par ligne (2026-12-16) : quelle partie de la commande est en cours de réception.
  const [receptionOuverte, setReceptionOuverte] = useState<'pins' | 'produits' | 'consommables' | null>(null);

  /** Retire une ligne d'une commande déjà envoyée ; la dernière ligne retirée annule la commande. */
  const retirer = (libelle: string, estDerniere: boolean, action: () => Promise<unknown>) => {
    Alert.alert(
      'Retirer de la commande',
      estDerniere ? `${libelle} est le dernier article : la commande de cette partie sera annulée.` : `Retirer ${libelle} de la commande ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Retirer',
          style: 'destructive',
          onPress: async () => {
            setRetraitEnCours(true);
            try {
              await action();
            } catch (e) {
              Alert.alert('Erreur', e instanceof Error ? e.message : "Impossible de retirer l'article.");
            } finally {
              setRetraitEnCours(false);
            }
          },
        },
      ],
    );
  };

  const lignesPinsRetenues = pinsCandidats.filter((l) => !pinsExclus.has(l.pin.id));
  const produitsRetenus = peutAjouterProduits ? produitsCandidats.filter((l) => !produitsExclus.has(l.produitId)) : [];

  const totalRetenu = lignesPinsRetenues.length + produitsRetenus.length + consommablesChoisis.length;
  const dejaEnvoyee = !!(commandePins || commandeProduits || commandeConsommables);
  // Catégories saisies qui partiront avec cet envoi (et seront donc remises "à faire") — y compris
  // celles validées à 0 ("rien à commander"), du moment que leur famille peut encore recevoir des
  // articles (pas de commande en vol, ou une commande encore modifiable) ; sinon la saisie est
  // gardée pour la prochaine fois.
  const saisiesAEffacer: CategorieSaisieStock[] = saisies
    .map((s) => s.categorie)
    .filter((c) =>
      c === 'consommables'
        ? !commandeConsommables || consommablesModifiables
        : avecCompteur(c)
          ? chaussuresModifiables
          : peutAjouterProduits,
    );
  // Jamais pendant un chargement : sans le catalogue, les saisies produits seraient effacées sans
  // que leurs lignes partent dans la commande.
  const peutEnvoyer = !chargementStatuts && !chargementCatalogue && (totalRetenu > 0 || saisiesAEffacer.length > 0);
  const [envoiEnCours, setEnvoiEnCours] = useState(false);

  const envoyerTout = async () => {
    if (!profile || !peutEnvoyer) return;
    setEnvoiEnCours(true);
    try {
      if (lignesPinsRetenues.length > 0) {
        if (!commandePins) {
          await envoyerPins.mutateAsync({
            profileId: profile.id,
            lignes: lignesPinsRetenues.map((l) => ({ pinId: l.pin.id, quantite: quantites[l.pin.id] ?? 100 })),
          });
        } else if (pinsModifiables) {
          for (const l of lignesPinsRetenues) {
            await basculerLignePin.mutateAsync({
              commandeId: commandePins.commande.id,
              pinId: l.pin.id,
              inclus: true,
              quantite: quantites[l.pin.id] ?? 100,
            });
          }
        }
        reinitialiserQuantites(lignesPinsRetenues.map((l) => l.pin.id));
      }
      const lignesProduits = produitsRetenus
        .filter((l) => !avecCompteur(l.categorie))
        .map((l) => ({ categorie: l.categorie, produitId: l.produitId, libelle: l.libelle, quantite: l.quantite }));
      if (lignesProduits.length > 0) {
        if (!commandeProduits) {
          await envoyerProduits.mutateAsync({ profileId: profile.id, lignes: lignesProduits });
        } else if (produitsModifiables) {
          await ajouterLignesProduits.mutateAsync({
            commandeId: commandeProduits.commande.id,
            lignesExistantes: commandeProduits.lignes,
            lignes: lignesProduits,
          });
        }
      }
      // Paires : le calcul des ventes fait les lignes ; l'écart tapé par le pop-up est gardé. Une
      // paire décochée ici part à 0.
      // Même chose pour les coques (migration 0170).
      for (const categorieCompteur of ['chaussures', 'coques'] as const) {
        const saisieCompteur = saisies.find((s) => s.categorie === categorieCompteur);
        if (!avecCompteur(categorieCompteur) || !saisieCompteur || !chaussuresModifiables || !popUpId) continue;
        const quantitesCompteur = Object.fromEntries(
          Object.entries(saisieCompteur.quantites).map(([id, q]) => [id, produitsExclus.has(id) ? 0 : q]),
        );
        await envoyerCommandeChaussures({
          popUpId,
          quantites: quantitesCompteur,
          reference: saisieCompteur.reference_auto ?? {},
          categorie: categorieCompteur,
        });
        await queryClient.invalidateQueries({ queryKey: ['produits-commande-active', popUpId] });
        await queryClient.invalidateQueries({ queryKey: [`${categorieCompteur}-besoins`, popUpId] });
      }
      const lignesConsommables = consommablesChoisis.map((type) => ({
        type,
        description: type === 'autre' ? (saisieConsommables?.description_autre ?? null) : null,
      }));
      if (lignesConsommables.length > 0) {
        if (!commandeConsommables) {
          await demanderConsommables.mutateAsync({ profileId: profile.id, lignes: lignesConsommables });
        } else if (consommablesModifiables) {
          for (const l of lignesConsommables) {
            await basculerLigneConso.mutateAsync({ commandeId: commandeConsommables.commande.id, ...l, inclus: true });
          }
        }
      }
      // Remet les cases à faire pour la prochaine commande.
      await supprimerSaisies.mutateAsync(saisiesAEffacer);
      setPinsExclus(new Set());
      setProduitsExclus(new Set());
      setConsommablesExclus(new Set());
    } catch (e) {
      Alert.alert('Erreur', e instanceof Error ? e.message : "Une partie de la commande n'a pas pu être envoyée.");
    } finally {
      setEnvoiEnCours(false);
    }
  };

  const confirmerEnvoi = () => {
    const resteAFaire =
      nonVertes.length > 0
        ? `\n\nAttention, pas encore fait : ${nonVertes.map((c) => LABEL_COLONNE[c]).join(', ')}.`
        : '';
    Alert.alert(
      dejaEnvoyee ? 'Ajouter à la commande' : 'Envoyer la commande au local',
      `${dejaEnvoyee ? 'Ces articles s’ajoutent à la commande déjà envoyée' : 'Le local va préparer tout ça'} pour ${popUpNom}.${resteAFaire}`,
      [
        { text: 'Annuler', style: 'cancel' },
        { text: nonVertes.length > 0 ? 'Envoyer quand même' : 'Envoyer', onPress: envoyerTout },
      ],
    );
  };

  return (
    <View className="flex-1">
      <View className="px-4 pt-4">
        <BarreOnglets
          valeur={onglet}
          onChange={setOnglet}
          options={[
            { valeur: 'actuelle', label: 'Commande actuelle' },
            { valeur: 'historique', label: 'Historique' },
          ]}
        />
      </View>

      {onglet === 'historique' ? (
        <VueHistoriqueCommandes popUpId={popUpId} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
          <Text className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Pin's</Text>
          {commandePins && !pinsModifiables ? (
            <CarteStatutCommande
              titre="Pin's — prête"
              texte={`À récupérer au local${commandePins.lignes.filter((l) => l.rupture).length > 0 ? ` · ${commandePins.lignes.filter((l) => l.rupture).length} en rupture` : ''}. Appuie ici à la réception pour dire ce que tu as reçu.`}
              couleur="emerald"
              onPress={() => setReceptionOuverte('pins')}
            />
          ) : (
            <View className="mb-4">
              {commandePins && (
                <>
                  <CarteStatutCommande titre="Pin's — envoyée" texte="Pas encore préparée : tu peux encore retirer ou ajouter des pin's." couleur="amber" />
                  {commandePins.lignes.map((l) => (
                    <LigneEnvoyee
                      key={l.id}
                      label={l.pin.nom}
                      sousLigne={`${l.quantite} envoyés`}
                      desactive={retraitEnCours}
                      onRetirer={() =>
                        retirer(l.pin.nom, commandePins.lignes.length === 1, async () => {
                          setPinsExclus((prev) => new Set(prev).add(l.pin_id));
                          await basculerLignePin.mutateAsync({ commandeId: commandePins.commande.id, pinId: l.pin_id, inclus: false });
                          if (commandePins.lignes.length === 1) await annulerPins.mutateAsync(commandePins.commande.id);
                        })
                      }
                    />
                  ))}
                  {pinsCandidats.length > 0 && <TitreAAjouter />}
                </>
              )}
              {!commandePins && pinsCandidats.length === 0 && <Text className="text-sm text-slate-400">Rien à commander pour l'instant.</Text>}
              {pinsCandidats.map((l) => (
                <LigneCheckable
                  key={l.pin.id}
                  label={l.pin.nom}
                  sousLigne={`${l.nbBoites} boîte(s) — ${quantites[l.pin.id] ?? 100} à envoyer`}
                  coche={!pinsExclus.has(l.pin.id)}
                  onPress={() =>
                    setPinsExclus((prev) => {
                      const next = new Set(prev);
                      if (next.has(l.pin.id)) next.delete(l.pin.id);
                      else next.add(l.pin.id);
                      return next;
                    })
                  }
                />
              ))}
            </View>
          )}

          <Text className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Produits (chaussures, coques, sacs, lanières)
          </Text>
          {commandeProduits && !produitsModifiables ? (
            <CarteStatutCommande
              titre="Produits — prête"
              texte={`À récupérer au local${commandeProduits.lignes.filter((l) => l.rupture).length > 0 ? ` · ${commandeProduits.lignes.filter((l) => l.rupture).length} en rupture` : ''}. Appuie ici à la réception pour dire ce que tu as reçu.`}
              couleur="emerald"
              onPress={() => setReceptionOuverte('produits')}
            />
          ) : (
            <View className="mb-4">
              {commandeProduits && (
                <>
                  <CarteStatutCommande titre="Produits — demandée" texte="Pas encore préparée : tu peux encore retirer ou ajouter des produits." couleur="amber" />
                  {commandeProduits.lignes.map((l) => (
                    <LigneEnvoyee
                      key={l.id}
                      label={l.libelle}
                      sousLigne={`${LABEL_CATEGORIE[l.categorie]} — quantité ${l.quantite}`}
                      desactive={retraitEnCours}
                      onRetirer={() =>
                        retirer(l.libelle, commandeProduits.lignes.length === 1, () =>
                          commandeProduits.lignes.length === 1
                            ? annulerProduits.mutateAsync(commandeProduits.commande.id)
                            : retirerLigneProduit.mutateAsync(l.id),
                        )
                      }
                    />
                  ))}
                  {produitsCandidats.length > 0 && <TitreAAjouter />}
                </>
              )}
              {!commandeProduits && produitsCandidats.length === 0 && <Text className="text-sm text-slate-400">Rien à commander pour l'instant.</Text>}
              {produitsCandidats.map((l) => (
                <LigneCheckable
                  key={l.produitId}
                  label={l.libelle}
                  sousLigne={`${LABEL_CATEGORIE[l.categorie]} — quantité ${l.quantite}`}
                  coche={!produitsExclus.has(l.produitId)}
                  onPress={() =>
                    setProduitsExclus((prev) => {
                      const next = new Set(prev);
                      if (next.has(l.produitId)) next.delete(l.produitId);
                      else next.add(l.produitId);
                      return next;
                    })
                  }
                />
              ))}
            </View>
          )}

          <Text className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Consommables</Text>
          {commandeConsommables && !consommablesModifiables ? (
            <CarteStatutCommande
              titre="Consommables — prêts"
              texte={`À récupérer au local${commandeConsommables.lignes.filter((l) => l.rupture).length > 0 ? ` · ${commandeConsommables.lignes.filter((l) => l.rupture).length} en rupture` : ''}. Appuie ici à la réception pour dire ce que tu as reçu.`}
              couleur="emerald"
              onPress={() => setReceptionOuverte('consommables')}
            />
          ) : (
            <View className="mb-4">
              {commandeConsommables && (
                <>
                  <CarteStatutCommande titre="Consommables — demandés" texte="Pas encore préparés : tu peux encore en retirer ou en ajouter." couleur="amber" />
                  {commandeConsommables.lignes.map((l) => (
                    <LigneEnvoyee
                      key={l.id}
                      label={LABEL_TYPE_CONSOMMABLE[l.type]}
                      sousLigne={l.description ?? undefined}
                      desactive={retraitEnCours}
                      onRetirer={() =>
                        retirer(LABEL_TYPE_CONSOMMABLE[l.type], commandeConsommables.lignes.length === 1, () =>
                          commandeConsommables.lignes.length === 1
                            ? annulerConsommables.mutateAsync(commandeConsommables.commande.id)
                            : basculerLigneConso.mutateAsync({
                                commandeId: commandeConsommables.commande.id,
                                type: l.type,
                                description: null,
                                inclus: false,
                              }),
                        )
                      }
                    />
                  ))}
                  {consommablesCandidats.length > 0 && <TitreAAjouter />}
                </>
              )}
              {!commandeConsommables && consommablesCandidats.length === 0 && (
                <Text className="text-sm text-slate-400">Rien à commander pour l'instant.</Text>
              )}
              {consommablesCandidats.map((type) => (
                <LigneCheckable
                  key={type}
                  label={LABEL_TYPE_CONSOMMABLE[type]}
                  sousLigne={type === 'autre' ? (saisieConsommables?.description_autre ?? undefined) : undefined}
                  coche={!consommablesExclus.has(type)}
                  onPress={() =>
                    setConsommablesExclus((prev) => {
                      const next = new Set(prev);
                      if (next.has(type)) next.delete(type);
                      else next.add(type);
                      return next;
                    })
                  }
                />
              ))}
            </View>
          )}

          {nonVertes.length > 0 && (
            <Text className="mb-2 text-center text-xs font-semibold text-amber-600">
              Pas encore fait : {nonVertes.map((c) => LABEL_COLONNE[c]).join(', ')}
            </Text>
          )}
          <Pressable
            onPress={confirmerEnvoi}
            disabled={!peutEnvoyer || envoiEnCours}
            className={`mt-2 items-center rounded-2xl py-4 ${!peutEnvoyer ? 'bg-slate-200' : 'bg-indigo-600'}`}
          >
            <Text className={`text-base font-bold ${!peutEnvoyer ? 'text-slate-500' : 'text-white'}`}>
              {envoiEnCours ? 'Envoi…' : `${dejaEnvoyee ? 'Ajouter à la commande' : 'Envoyer la commande'}${totalRetenu > 0 ? ` (${totalRetenu})` : ''}`}
            </Text>
          </Pressable>
        </ScrollView>
      )}
      {receptionOuverte && <PanneauReceptionCommande popUpId={popUpId} onFermer={() => setReceptionOuverte(null)} />}
    </View>
  );
}

/** Préparation d'une commande de Produits par le local — même principe que
 * PanneauPreparationCommande (pin's) : coche chaque ligne, "Tout cocher", puis marque envoyée. */
function PanneauPreparationCommandeProduits({ commandeId, profile, onFermer }: { commandeId: string; profile: Profile; onFermer: () => void }) {
  const { data } = useCommandeDetailProduits(commandeId);
  const { basculerFait, basculerTout, marquerEnvoyee } = useGererPreparationCommandeProduits();
  const basculerRupture = useBasculerRupture();

  if (!data) {
    return (
      <FeuilleModale onClose={onFermer}>
        <ActivityIndicator color="#6366F1" />
      </FeuilleModale>
    );
  }

  const { commande, popUpNom, lignes } = data;
  const toutCoche = lignes.length > 0 && lignes.every((l) => l.fait);

  return (
    <FeuilleModale onClose={onFermer}>
      <Text className="mb-1 text-lg font-bold text-slate-900">Produits — {popUpNom}</Text>
      <Text className="mb-3 text-sm text-slate-400">Coche chaque article préparé, puis marque la commande comme envoyée.</Text>

      <Pressable onPress={() => basculerTout.mutate({ commandeId, fait: !toutCoche })} className="mb-3 self-start">
        <Text className="text-sm font-semibold text-indigo-600">{toutCoche ? 'Tout décocher' : 'Tout cocher'}</Text>
      </Pressable>

      <ScrollView style={{ maxHeight: 420 }}>
        {lignes.map((ligne) => (
          <Pressable
            key={ligne.id}
            onPress={() => basculerFait.mutate({ ligneId: ligne.id, commandeId, fait: !ligne.fait })}
            className={`mb-2 flex-row items-center justify-between gap-2 rounded-xl p-3 ${ligne.rupture ? 'bg-red-50' : ligne.fait ? 'bg-emerald-50' : 'bg-slate-50'}`}
          >
            <View className="flex-1 pr-2">
              <Text className={`text-sm font-semibold ${ligne.fait ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{ligne.libelle}</Text>
              <Text className="text-xs text-slate-400">{LABEL_CATEGORIE[ligne.categorie]} — quantité {ligne.quantite}</Text>
              {ligne.rupture && <Text className="text-xs font-bold text-red-600">En rupture</Text>}
            </View>
            {commande.statut === 'demandee' && (
              <BoutonRupture
                rupture={ligne.rupture}
                onPress={() => basculerRupture.mutate({ type: 'produits', commandeId, ligneId: ligne.id, rupture: !ligne.rupture })}
              />
            )}
            <CaseACocher coche={ligne.fait} />
          </Pressable>
        ))}
      </ScrollView>

      {commande.statut === 'demandee' && (
        <Pressable
          onPress={() => marquerEnvoyee.mutate({ commandeId, profileId: profile.id }, { onSuccess: onFermer })}
          disabled={marquerEnvoyee.isPending}
          className="mt-4 items-center rounded-xl bg-emerald-600 py-3.5"
        >
          <Text className="text-base font-bold text-white">{marquerEnvoyee.isPending ? 'Validation…' : 'Marquer comme envoyée'}</Text>
        </Pressable>
      )}
      <Pressable onPress={onFermer} className="mt-3 items-center py-2">
        <Text className="font-semibold text-indigo-600">Fermer</Text>
      </Pressable>
    </FeuilleModale>
  );
}

/** Préparation d'une demande de consommables par le local — pas de coche ligne par ligne (liste
 * fixe et courte), juste la liste demandée + le bouton "marquer envoyée". */
function PanneauConsommablesLocal({ popUpId, profile, onFermer }: { popUpId: string; profile: Profile; onFermer: () => void }) {
  const { data: commandeActive } = useCommandeActiveConsommables(popUpId);
  const { marquerEnvoyee } = useGererCommandeConsommables(popUpId);
  const basculerRupture = useBasculerRupture();

  if (!commandeActive) {
    return (
      <FeuilleModale onClose={onFermer}>
        <ActivityIndicator color="#6366F1" />
      </FeuilleModale>
    );
  }

  return (
    <FeuilleModale onClose={onFermer}>
      <Text className="mb-3 text-lg font-bold text-slate-900">Consommables</Text>
      <ScrollView style={{ maxHeight: 420 }}>
        {commandeActive.lignes.map((ligne) => (
          <View key={ligne.id} className={`mb-2 flex-row items-center gap-2 rounded-xl p-3 ${ligne.rupture ? 'bg-red-50' : 'bg-slate-50'}`}>
            <View className="flex-1">
              <Text className="text-sm font-semibold text-slate-800">{LABEL_TYPE_CONSOMMABLE[ligne.type]}</Text>
              {!!ligne.description && <Text className="mt-0.5 text-xs text-slate-400">{ligne.description}</Text>}
              {ligne.rupture && <Text className="text-xs font-bold text-red-600">En rupture</Text>}
            </View>
            <BoutonRupture
              rupture={ligne.rupture}
              onPress={() =>
                basculerRupture.mutate(
                  { type: 'consommables', commandeId: commandeActive.commande.id, ligneId: ligne.id, rupture: !ligne.rupture },
                  { onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : "Impossible d'enregistrer.") },
                )
              }
            />
          </View>
        ))}
      </ScrollView>
      <Pressable
        onPress={() => marquerEnvoyee.mutate({ commandeId: commandeActive.commande.id, profileId: profile.id }, { onSuccess: onFermer })}
        disabled={marquerEnvoyee.isPending}
        className="mt-4 items-center rounded-xl bg-emerald-600 py-3.5"
      >
        <Text className="text-base font-bold text-white">{marquerEnvoyee.isPending ? 'Validation…' : 'Marquer comme envoyée'}</Text>
      </Pressable>
      <Pressable onPress={onFermer} className="mt-3 items-center py-2">
        <Text className="font-semibold text-indigo-600">Fermer</Text>
      </Pressable>
    </FeuilleModale>
  );
}

/** Préparation d'une commande revendeur (ex. espace public /revendeurs) par le local — retour
 * utilisateur du 2026-09-21 : même workflow que les commandes pop-up/produits (coche pin par pin
 * trouvé, "Tout cocher", puis marque traitée), pas de popUpId ici (une commande revendeur n'est
 * pas rattachée à un pop-up). */
function PanneauPreparationCommandeRevendeur({ commandeId, onFermer }: { commandeId: string; onFermer: () => void }) {
  const { data } = useCommandeRevendeurDetail(commandeId);
  const { basculerFait, basculerTout, marquerTraitee } = useGererPreparationCommandeRevendeur();

  if (!data) {
    return (
      <FeuilleModale onClose={onFermer}>
        <ActivityIndicator color="#6366F1" />
      </FeuilleModale>
    );
  }

  const { commande, lignes } = data;
  const toutCoche = lignes.length > 0 && lignes.every((l) => l.fait);

  return (
    <FeuilleModale onClose={onFermer}>
      <Text className="mb-1 text-lg font-bold text-slate-900">Revendeur — {commande.entreprise}</Text>
      <Text className="mb-3 text-sm text-slate-400">Coche chaque pin trouvé, puis marque la commande comme traitée.</Text>

      <Pressable onPress={() => basculerTout.mutate({ commandeId, fait: !toutCoche })} className="mb-3 self-start">
        <Text className="text-sm font-semibold text-indigo-600">{toutCoche ? 'Tout décocher' : 'Tout cocher'}</Text>
      </Pressable>

      <ScrollView style={{ maxHeight: 420 }}>
        {lignes.map((ligne) => (
          <Pressable
            key={ligne.id}
            onPress={() => basculerFait.mutate({ ligneId: ligne.id, commandeId, fait: !ligne.fait })}
            className={`mb-2 flex-row items-center justify-between rounded-xl p-3 ${ligne.fait ? 'bg-emerald-50' : 'bg-slate-50'}`}
          >
            <View className="flex-1 pr-2">
              <Text className={`text-sm font-semibold ${ligne.fait ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{ligne.nom}</Text>
              <Text className="text-xs text-slate-400">
                {ligne.sku_fournisseur ? `SKU ${ligne.sku_fournisseur} — ` : ''}quantité {ligne.quantite}
              </Text>
            </View>
            <CaseACocher coche={ligne.fait} />
          </Pressable>
        ))}
      </ScrollView>

      {commande.statut === 'nouvelle' && (
        <Pressable
          onPress={() => marquerTraitee.mutate(commandeId, { onSuccess: onFermer })}
          disabled={marquerTraitee.isPending}
          className="mt-4 items-center rounded-xl bg-emerald-600 py-3.5"
        >
          <Text className="text-base font-bold text-white">{marquerTraitee.isPending ? 'Validation…' : 'Marquer comme traitée'}</Text>
        </Pressable>
      )}
      <Pressable onPress={onFermer} className="mt-3 items-center py-2">
        <Text className="font-semibold text-indigo-600">Fermer</Text>
      </Pressable>
    </FeuilleModale>
  );
}

type CommandeOuverte =
  | { type: 'pins' | 'produits' | 'consommables'; id: string; popUpId: string }
  | { type: 'revendeur'; id: string }
  | null;

/** "Voir les commandes" côté local : les demandes en attente des 3 catégories, tous pop-ups
 * confondus, en une seule liste — cf. retour utilisateur du 2026-09-07 : jusqu'ici seuls les pin's
 * avaient cette vue (VueCommandesLocal dans StockScreen), produits n'avait aucun écran et
 * consommables obligeait à rebasculer le sélecteur de pop-up un par un. */
function VueCommandesLocalGenerale({ profile, onOuvrir }: { profile: Profile; onOuvrir: (c: CommandeOuverte) => void }) {
  const { data: commandesPins, isLoading: l1 } = useCommandesEnAttenteLocal();
  const { data: commandesProduits, isLoading: l2 } = useCommandesEnAttenteLocalProduits();
  const { data: commandesConsommables, isLoading: l3 } = useConsommablesEnAttenteLocal();
  const { data: commandesRevendeurs, isLoading: l4 } = useCommandesRevendeursEnAttenteLocal();
  const chargement = l1 || l2 || l3 || l4;

  const total =
    (commandesPins?.length ?? 0) +
    (commandesProduits?.length ?? 0) +
    (commandesConsommables?.length ?? 0) +
    (commandesRevendeurs?.length ?? 0);

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, maxWidth: 960, width: '100%', alignSelf: 'center' }}>
      <Text className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Commandes</Text>
      <Text className="mb-3 text-xs text-slate-400">Demandes envoyées par les pop-ups, tous types confondus.</Text>

      {chargement ? (
        <ActivityIndicator color="#6366F1" />
      ) : total === 0 ? (
        <Text className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-sm text-slate-400">
          Aucune commande en attente.
        </Text>
      ) : (
        <>
          {(commandesPins ?? []).map((c) => (
            <Pressable
              key={`pin-${c.commande.id}`}
              onPress={() => onOuvrir({ type: 'pins', id: c.commande.id, popUpId: c.commande.pop_up_id })}
              className="mb-2 flex-row items-center justify-between rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"
            >
              <View className="flex-1">
                <Text className="text-sm font-semibold text-slate-800">{c.popUpNom} — Pin's</Text>
                <Text className="mt-0.5 text-xs text-slate-400">{c.nbFaites}/{c.nbLignes} pin(s) prêt(s)</Text>
              </View>
              <Text className="text-lg text-indigo-400">›</Text>
            </Pressable>
          ))}
          {(commandesProduits ?? []).map((c) => (
            <Pressable
              key={`prod-${c.commande.id}`}
              onPress={() => onOuvrir({ type: 'produits', id: c.commande.id, popUpId: c.commande.pop_up_id })}
              className="mb-2 flex-row items-center justify-between rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"
            >
              <View className="flex-1">
                <Text className="text-sm font-semibold text-slate-800">{c.popUpNom} — Produits</Text>
                <Text className="mt-0.5 text-xs text-slate-400">{c.nbFaites}/{c.nbLignes} article(s) prêt(s)</Text>
              </View>
              <Text className="text-lg text-indigo-400">›</Text>
            </Pressable>
          ))}
          {(commandesConsommables ?? []).map((c) => (
            <Pressable
              key={`conso-${c.commande.id}`}
              onPress={() => onOuvrir({ type: 'consommables', id: c.commande.id, popUpId: c.commande.pop_up_id })}
              className="mb-2 flex-row items-center justify-between rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"
            >
              <View className="flex-1">
                <Text className="text-sm font-semibold text-slate-800">{c.popUpNom} — Consommables</Text>
                <Text className="mt-0.5 text-xs text-slate-400">{c.nbLignes} type(s) demandé(s)</Text>
              </View>
              <Text className="text-lg text-indigo-400">›</Text>
            </Pressable>
          ))}
          {(commandesRevendeurs ?? []).map((c) => (
            <Pressable
              key={`revendeur-${c.commande.id}`}
              onPress={() => onOuvrir({ type: 'revendeur', id: c.commande.id })}
              className="mb-2 flex-row items-center justify-between rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"
            >
              <View className="flex-1">
                <Text className="text-sm font-semibold text-slate-800">{c.commande.entreprise} — Revendeur</Text>
                <Text className="mt-0.5 text-xs text-slate-400">{c.nbFaites}/{c.nbLignes} pin(s) prêt(s)</Text>
              </View>
              <Text className="text-lg text-indigo-400">›</Text>
            </Pressable>
          ))}
        </>
      )}
    </ScrollView>
  );
}

/** Point d'entrée "Voir la commande" (Stock) — bascule automatiquement entre la vue pop-up (compose
 * + historique) et la vue locale ("Voir les commandes", toutes catégories) selon le lieu
 * sélectionné, même principe que StockScreen pour les pin's (cf. estVueLocaleActive). */
export function CommandeGeneraleEcran({
  profile,
  onRetour,
  popUpId,
}: {
  profile: Profile;
  onRetour: () => void;
  popUpId: string | undefined;
  // Non utilisé ici (contrairement à StockScreen) : le sélecteur de lieu vit
  // uniquement sur l'écran menu de StockAccueil, cette prop n'existe que pour garder la même
  // signature d'appel que les autres écrans de catégorie.
  onChangePopUpId: (id: string) => void;
}) {
  const estAdmin = profile.role === 'admin';
  const { data: popUpsTous } = usePopUps();
  const { data: affectations } = useAffectationsPopUp();
  const mapAffectations = useMemo(() => construireMapAffectations(affectations ?? []), [affectations]);
  const popUps = estAdmin ? (popUpsTous ?? []) : popUpsAttribues(profile, mapAffectations, popUpsTous ?? []);
  const popUpActif = popUpId ?? popUps[0]?.id;

  const popUpLocal = useMemo(() => popUpsTous?.find((p) => p.est_local), [popUpsTous]);
  const estAuLocal = !!popUpLocal && (mapAffectations.get(profile.id)?.has(popUpLocal.id) ?? false);
  const estVueLocaleActive = !!popUpLocal && popUpActif === popUpLocal.id && (estAdmin || estAuLocal);

  const [commandeOuverte, setCommandeOuverte] = useState<CommandeOuverte>(null);
  // Historique de toutes les commandes, avec qui les a préparées (2026-12-16).
  const [ongletLocal, setOngletLocal] = useState<'apreparer' | 'historique'>('apreparer');
  // Nécessaire pour le panneau pin's (basculerFait/basculerTout/validerPrete viennent d'un hook
  // partagé, pas propre à une commande) — récupéré ici plutôt que dans PanneauPreparationCommande
  // lui-même pour rester identique à son usage dans StockScreen.
  const { basculerFait, basculerTout, validerPrete } = useGererPreparationCommande();

  const popUpActifNom = popUps.find((p) => p.id === popUpActif)?.nom ?? '—';

  return (
    <View className="flex-1 bg-slate-50">
      <EnteteRetour titre="Voir la commande" onRetour={onRetour} />

      {!popUpActif ? (
        <View className="flex-1 items-center justify-center p-6">
          <Text className="text-center text-sm text-slate-400">Aucun lieu attribué pour l'instant — demande à un admin de t'en attribuer un.</Text>
        </View>
      ) : estVueLocaleActive ? (
        <View className="flex-1">
          <View className="px-4 pt-4">
            <BarreOnglets
              valeur={ongletLocal}
              onChange={setOngletLocal}
              options={[
                { valeur: 'apreparer', label: 'À préparer' },
                { valeur: 'historique', label: 'Historique' },
              ]}
            />
          </View>
          {ongletLocal === 'historique' ? (
            <VueHistoriqueCommandes tous />
          ) : (
            <VueCommandesLocalGenerale profile={profile} onOuvrir={setCommandeOuverte} />
          )}
        </View>
      ) : (
        <VueCommandePopUp popUpId={popUpActif} popUpNom={popUpActifNom} profile={profile} />
      )}

      {commandeOuverte?.type === 'pins' && (
        <PanneauPreparationCommande
          commandeId={commandeOuverte.id}
          profile={profile}
          basculerFait={basculerFait}
          basculerTout={basculerTout}
          validerPrete={validerPrete}
          onFermer={() => setCommandeOuverte(null)}
        />
      )}
      {commandeOuverte?.type === 'produits' && (
        <PanneauPreparationCommandeProduits commandeId={commandeOuverte.id} profile={profile} onFermer={() => setCommandeOuverte(null)} />
      )}
      {commandeOuverte?.type === 'consommables' && (
        <PanneauConsommablesLocal popUpId={commandeOuverte.popUpId} profile={profile} onFermer={() => setCommandeOuverte(null)} />
      )}
      {commandeOuverte?.type === 'revendeur' && (
        <PanneauPreparationCommandeRevendeur commandeId={commandeOuverte.id} onFermer={() => setCommandeOuverte(null)} />
      )}
    </View>
  );
}
