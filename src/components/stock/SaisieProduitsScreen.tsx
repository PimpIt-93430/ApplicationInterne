import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { EnteteRetour } from '@/components/nav/EnteteRetour';
import { useBesoinsChaussures } from '@/hooks/useChaussures';
import { LABEL_CATEGORIE_PRODUIT, useCatalogueProduits, type GroupeProduit } from '@/hooks/useCatalogueProduits';
import { usePopUps } from '@/hooks/usePopUps';
import { useGererSaisiesCommande, useSaisiesCommande } from '@/hooks/useSaisiesCommande';
import type { BesoinChaussure, CategorieProduit, Profile } from '@/types/database.types';

/** Une case quantité — vide = 0 (rien à commander pour cette variante). `indication` : sous la
 * case, ce que le calcul des ventes propose (chaussures avec compteur, migration 0165). */
function CelluleQuantite({
  label,
  valeur,
  onChange,
  indication,
}: {
  label: string;
  valeur: string;
  onChange: (texte: string) => void;
  indication?: string;
}) {
  const remplie = (Number(valeur) || 0) > 0;
  return (
    <View className="items-center">
      <Text className="mb-1 text-[11px] font-semibold text-slate-400">{label}</Text>
      <TextInput
        value={valeur}
        onChangeText={(t) => onChange(t.replace(/[^0-9]/g, ''))}
        keyboardType="number-pad"
        placeholder="0"
        className={`h-11 w-14 rounded-lg border text-center text-sm font-semibold ${
          remplie ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-700'
        }`}
      />
      {indication ? <Text className="mt-0.5 text-[10px] font-semibold text-pink-600">{indication}</Text> : null}
    </View>
  );
}

/** Saisie de la quantité à commander pour une catégorie de produits (chaussures, coques, sacs,
 * lanières) — retour utilisateur du 2026-10-23 : "ce sont eux qui rentrent", plus aucune logique
 * qui décrémente à chaque vente SumUp. "Valider" enregistre la saisie (stock_saisies_commande) et
 * fait passer la case au vert dans la colonne Stock, même si tout est à 0. */
export function SaisieProduitsScreen({
  categorie,
  popUpId,
  profile,
  onRetour,
}: {
  categorie: CategorieProduit;
  popUpId: string | undefined;
  profile: Profile;
  onRetour: () => void;
}) {
  const { data: popUps } = usePopUps();
  const { groupes, chargement: chargementCatalogue } = useCatalogueProduits();
  const { data: saisies, isLoading: chargementSaisies } = useSaisiesCommande(popUpId);
  // Chaussures : stock recompté avec les ventes SumUp, si le compteur est démarré dans le Hub.
  // Coques : même système (migration 0170).
  const avecCompteur = categorie === 'chaussures' || categorie === 'coques';
  const besoins = useBesoinsChaussures(avecCompteur ? popUpId : undefined, categorie === 'coques' ? 'coques' : 'chaussures');
  const chargementBesoins = avecCompteur && besoins.isLoading;
  const saisie = saisies?.find((s) => s.categorie === categorie);

  return (
    <View className="flex-1 bg-slate-50">
      <EnteteRetour titre={LABEL_CATEGORIE_PRODUIT[categorie]} onRetour={onRetour} />
      <Text className="px-4 pt-2 text-sm font-semibold text-slate-500">{popUps?.find((p) => p.id === popUpId)?.nom ?? '—'}</Text>

      {chargementCatalogue || chargementSaisies || chargementBesoins ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color="#6366F1" />
        </View>
      ) : (
        <FormulaireQuantites
          categorie={categorie}
          popUpId={popUpId}
          profile={profile}
          groupesCategorie={groupes[categorie]}
          quantitesInitiales={saisie?.quantites ?? {}}
          dejaValidee={!!saisie}
          onValide={onRetour}
          compteur={
            besoins.compteurActif
              ? {
                  besoins: besoins.data ?? [],
                  referenceSaisie: saisie?.reference_auto ?? null,
                  actualiser: () => besoins.actualiser.mutateAsync(),
                  actualisationEnCours: besoins.actualiser.isPending,
                }
              : undefined
          }
        />
      )}
    </View>
  );
}

/** Monté une fois les données chargées : reprend la saisie déjà validée (par soi ou un collègue)
 * comme état initial, pour pouvoir la corriger sans tout retaper — sans écraser ensuite ce qui est
 * en cours de frappe si un collègue valide entre-temps. */
function FormulaireQuantites({
  categorie,
  popUpId,
  profile,
  groupesCategorie,
  quantitesInitiales,
  dejaValidee,
  onValide,
  compteur,
}: {
  categorie: CategorieProduit;
  popUpId: string | undefined;
  profile: Profile;
  groupesCategorie: GroupeProduit[];
  quantitesInitiales: Record<string, number>;
  dejaValidee: boolean;
  onValide: () => void;
  /** Chaussures avec compteur démarré (migration 0165). */
  compteur?: {
    besoins: BesoinChaussure[];
    referenceSaisie: Record<string, number> | null;
    actualiser: () => Promise<BesoinChaussure[]>;
    actualisationEnCours: boolean;
  };
}) {
  const { valider, supprimer } = useGererSaisiesCommande(popUpId);
  // Proposition du calcul : la commande ouverte si elle a déjà des paires, sinon ce qui est à ramener.
  const propositionDe = (b: BesoinChaussure) => (b.dans_commande > 0 ? b.dans_commande : b.a_ramener);
  const besoinParId = useMemo(() => new Map((compteur?.besoins ?? []).map((b) => [b.chaussure_id, b])), [compteur?.besoins]);
  const [quantites, setQuantites] = useState<Record<string, string>>(() => {
    if (compteur && !dejaValidee) {
      return Object.fromEntries(
        compteur.besoins.filter((b) => propositionDe(b) > 0).map((b) => [b.chaussure_id, String(propositionDe(b))]),
      );
    }
    return Object.fromEntries(Object.entries(quantitesInitiales).map(([id, q]) => [id, String(q)]));
  });
  // Ce que le calcul proposait quand la saisie a été faite : gardé pour que l'écart tapé à la main
  // survive aux ventes suivantes. Repris de la saisie déjà validée s'il y en a une.
  const [reference, setReference] = useState<Record<string, number>>(() =>
    compteur
      ? (compteur.referenceSaisie ??
        Object.fromEntries(compteur.besoins.filter((b) => b.a_ramener > 0).map((b) => [b.chaussure_id, b.a_ramener])))
      : {},
  );
  // Cases modifiées à la main : « Actualiser » ne les écrase pas.
  const touchees = useRef(new Set<string>());

  const actualiser = async () => {
    if (!compteur) return;
    try {
      const frais = await compteur.actualiser();
      setReference(Object.fromEntries(frais.filter((b) => b.a_ramener > 0).map((b) => [b.chaussure_id, b.a_ramener])));
      setQuantites((prev) => {
        const suivant = { ...prev };
        for (const b of frais) {
          if (touchees.current.has(b.chaussure_id)) continue;
          const q = b.a_ramener;
          if (q > 0) suivant[b.chaussure_id] = String(q);
          else delete suivant[b.chaussure_id];
        }
        return suivant;
      });
    } catch (e) {
      Alert.alert('Erreur', e instanceof Error ? e.message : "Impossible d'actualiser.");
    }
  };

  const totaux = useMemo(() => {
    const t = { adultes: 0, enfants: 0, noir: 0, rose: 0 };
    for (const b of compteur?.besoins ?? []) {
      if (b.couleur.startsWith('Enfant')) t.enfants += b.a_ramener;
      else t.adultes += b.a_ramener;
      if (b.couleur === 'Noir') t.noir += b.a_ramener;
      if (b.couleur === 'Rose') t.rose += b.a_ramener;
    }
    return t;
  }, [compteur?.besoins]);

  const total = Object.values(quantites).reduce((s, q) => s + (Number(q) || 0), 0);

  const enregistrer = () => {
    if (!popUpId) return;
    valider.mutate(
      {
        categorie,
        quantites: Object.fromEntries(Object.entries(quantites).map(([id, q]) => [id, Number(q) || 0])),
        referenceAuto: compteur ? reference : null,
        profileId: profile.id,
      },
      {
        onSuccess: onValide,
        onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : "Impossible d'enregistrer."),
      },
    );
  };

  return (
        <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 40, maxWidth: 960, width: '100%', alignSelf: 'center' }}>
          {compteur ? (
            <View className="mb-3 rounded-2xl border border-pink-200 bg-pink-50 p-4">
              <Text className="text-sm font-bold text-pink-700">
                {categorie === 'coques' ? 'Coques à te ramener' : 'Paires à te ramener'}
              </Text>
              <Text className="mt-1 text-xs text-pink-700">
                {categorie === 'coques'
                  ? `Noir : ${totaux.noir} · Rose : ${totaux.rose}`
                  : `Adultes : ${totaux.adultes} · Enfants : ${totaux.enfants}`}
              </Text>
              <Text className="mt-2 text-xs text-slate-600">
                Stock voulu − {categorie === 'coques' ? 'coques' : 'paires'} qu&apos;il te reste (d&apos;après les ventes SumUp, suivies chaque nuit). Tu peux
                changer un chiffre avant de valider. Après l&apos;envoi, la commande continue de suivre les ventes
                jusqu&apos;à ce que le local commence à la préparer.
              </Text>
              <Pressable
                onPress={actualiser}
                disabled={compteur.actualisationEnCours}
                className="mt-3 items-center rounded-xl bg-pink-600 py-2.5"
              >
                <Text className="text-sm font-bold text-white">
                  {compteur.actualisationEnCours ? 'Actualisation…' : 'Actualiser les ventes'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Text className="mb-3 text-xs text-slate-400">
              Tape la quantité à commander pour chaque modèle (laisse vide si tu n&apos;en veux pas), puis valide.
              Même si tu n&apos;as besoin de rien, valide pour passer la case au vert.
            </Text>
          )}

          {groupesCategorie.map((groupe) => (
            <View key={groupe.titre} className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
              <Text className="mb-3 text-base font-bold text-slate-900">{groupe.titre}</Text>
              <View className="flex-row flex-wrap gap-3">
                {groupe.variantes.map((v) => (
                  <CelluleQuantite
                    key={v.id}
                    label={v.label}
                    valeur={quantites[v.id] ?? ''}
                    onChange={(texte) => {
                      touchees.current.add(v.id);
                      setQuantites((prev) => ({ ...prev, [v.id]: texte }));
                    }}
                    indication={
                      compteur
                        ? (() => {
                            const b = besoinParId.get(v.id);
                            return b ? `reste ${b.stock_estime}/${b.stock_initial}` : undefined;
                          })()
                        : undefined
                    }
                  />
                ))}
              </View>
            </View>
          ))}

          <Pressable
            onPress={enregistrer}
            disabled={valider.isPending || !popUpId}
            className="mt-2 items-center rounded-xl bg-emerald-500 py-3.5"
          >
            <Text className="text-base font-bold text-white">
              {valider.isPending
                ? 'Enregistrement…'
                : total > 0
                  ? `Valider (${total} article${total > 1 ? 's' : ''})`
                  : 'Valider — rien à commander'}
            </Text>
          </Pressable>

          {/* Retour utilisateur du 2026-10-26 : pouvoir remettre la case "à faire" après coup. */}
          {dejaValidee && (
            <Pressable
              onPress={() =>
                supprimer.mutate([categorie], {
                  onSuccess: onValide,
                  onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : 'Impossible de dévalider.'),
                })
              }
              disabled={supprimer.isPending}
              className="mt-2 items-center rounded-xl border border-slate-300 bg-white py-3"
            >
              <Text className="text-sm font-semibold text-slate-600">{supprimer.isPending ? 'Annulation…' : 'Dévalider'}</Text>
            </Pressable>
          )}
        </ScrollView>
  );
}
