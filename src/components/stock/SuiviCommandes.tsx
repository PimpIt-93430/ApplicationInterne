import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

import type { CommandeHistorique, TypeCommande } from '@/api/commandesSuivi';
import { FeuilleModale } from '@/components/ui/FeuilleModale';
import { useConfirmerReception, useHistoriqueCommandes } from '@/hooks/useCommandesSuivi';
import { useActiveProfiles } from '@/hooks/useProfiles';

/** Suivi des commandes pop-up (retour utilisateur du 2026-12-16, migration 0159) : bouton Rupture
 * côté local, réception ligne par ligne côté pop-up, historique avec qui a préparé. */

const LABEL_TYPE: Record<TypeCommande, string> = { pins: "Pin's", produits: 'Produits', consommables: 'Consommables' };

/** Bouton « Rupture » d'une ligne en préparation (local). */
export function BoutonRupture({ rupture, onPress, desactive }: { rupture: boolean; onPress: () => void; desactive?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={desactive}
      accessibilityLabel={rupture ? 'Enlever la rupture' : 'Marquer en rupture'}
      className={`rounded-lg px-2.5 py-2 ${rupture ? 'bg-red-600' : 'bg-red-50'}`}
    >
      <Text className={`text-xs font-bold ${rupture ? 'text-white' : 'text-red-600'}`}>Rupture</Text>
    </Pressable>
  );
}

export interface LigneAReceptionner {
  id: string;
  label: string;
  sousLigne?: string;
  quantite: number;
  rupture: boolean;
}

/** Réception d'une commande par le pop-up : pour chaque article, ce qui est vraiment arrivé.
 * mode « quantite » (produits) : nombre reçu ; « ouiNon » (pin's, consommables) : reçu ou pas.
 * Par défaut tout est reçu, sauf ce que le local a marqué en rupture. */
export function PanneauReception({
  type,
  commandeId,
  popUpId,
  titre,
  lignes,
  mode,
  onFermer,
}: {
  type: TypeCommande;
  commandeId: string;
  popUpId: string;
  titre: string;
  lignes: LigneAReceptionner[];
  mode: 'quantite' | 'ouiNon';
  onFermer: () => void;
}) {
  const confirmer = useConfirmerReception(popUpId);
  const [recu, setRecu] = useState<Record<string, number>>(() =>
    Object.fromEntries(lignes.map((l) => [l.id, l.rupture ? 0 : mode === 'quantite' ? l.quantite : 1])),
  );
  const nbManquants = lignes.filter((l) => (recu[l.id] ?? 0) < (mode === 'quantite' ? l.quantite : 1)).length;

  const valider = () => {
    const envoi = lignes.map((l) => {
      const n = recu[l.id] ?? 0;
      if (type === 'consommables') return { id: l.id, recu: n > 0 };
      return { id: l.id, quantite: mode === 'quantite' ? n : n > 0 ? l.quantite : 0 };
    });
    confirmer.mutate(
      { type, commandeId, lignes: envoi },
      {
        onSuccess: onFermer,
        onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : "Impossible d'enregistrer la réception."),
      },
    );
  };

  return (
    <FeuilleModale onClose={onFermer}>
      <Text className="mb-1 text-lg font-bold text-slate-900">Réception — {titre}</Text>
      <Text className="mb-3 text-sm text-slate-400">Indique ce que tu as vraiment reçu, article par article.</Text>
      <ScrollView style={{ maxHeight: 440 }}>
        {lignes.map((l) => {
          const n = recu[l.id] ?? 0;
          const changer = (v: number) => setRecu((prev) => ({ ...prev, [l.id]: Math.max(0, v) }));
          return (
            <View key={l.id} className="mb-2 flex-row items-center gap-2 rounded-xl bg-slate-50 p-3">
              <View className="flex-1">
                <Text className="text-sm font-semibold text-slate-800">{l.label}</Text>
                <Text className="text-xs text-slate-500">
                  {l.sousLigne ? `${l.sousLigne} · ` : ''}demandé {l.quantite}
                </Text>
                {l.rupture && <Text className="mt-0.5 text-xs font-bold text-red-600">Rupture au local</Text>}
              </View>
              {mode === 'quantite' ? (
                <View className="flex-row items-center gap-1">
                  <Pressable onPress={() => changer(n - 1)} accessibilityLabel="Un de moins" className="h-10 w-10 items-center justify-center rounded-lg bg-white">
                    <Text className="text-lg font-bold text-slate-700">−</Text>
                  </Pressable>
                  <Text className={`w-9 text-center text-base font-bold ${n < l.quantite ? 'text-red-600' : 'text-slate-900'}`}>{n}</Text>
                  <Pressable onPress={() => changer(n + 1)} accessibilityLabel="Un de plus" className="h-10 w-10 items-center justify-center rounded-lg bg-white">
                    <Text className="text-lg font-bold text-slate-700">+</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  onPress={() => changer(n > 0 ? 0 : 1)}
                  className={`rounded-lg px-3 py-2.5 ${n > 0 ? 'bg-emerald-600' : 'bg-red-100'}`}
                >
                  <Text className={`text-xs font-bold ${n > 0 ? 'text-white' : 'text-red-700'}`}>{n > 0 ? 'Reçu' : 'Pas reçu'}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </ScrollView>
      <Pressable onPress={valider} disabled={confirmer.isPending} className="mt-4 items-center rounded-xl bg-emerald-600 py-3.5">
        <Text className="text-base font-bold text-white">
          {confirmer.isPending ? 'Enregistrement…' : nbManquants > 0 ? `Valider (${nbManquants} manquant${nbManquants > 1 ? 's' : ''})` : 'Tout est arrivé — Valider'}
        </Text>
      </Pressable>
      <Pressable onPress={onFermer} className="mt-3 items-center py-2">
        <Text className="font-semibold text-indigo-600">Fermer</Text>
      </Pressable>
    </FeuilleModale>
  );
}

function formatDate(iso: string | null) {
  return iso ? format(new Date(iso), "d MMM 'à' HH:mm", { locale: fr }) : '';
}

function CarteHistorique({ c, noms, avecPopUp }: { c: CommandeHistorique; noms: Map<string, string>; avecPopUp: boolean }) {
  const [ouvert, setOuvert] = useState(false);
  const nom = (id: string | null) => (id ? (noms.get(id) ?? 'ancien membre') : '—');
  const nbRupture = c.lignes.filter((l) => l.rupture).length;
  const nbManquants = c.lignes.filter((l) => l.recue !== null && l.recue < l.quantite).length;
  const statut =
    c.statut === 'recue' ? 'Reçue' : (c.type === 'pins' ? c.statut === 'prete' : c.statut === 'envoyee') ? 'Prête au local' : 'En préparation';

  return (
    <Pressable onPress={() => setOuvert((o) => !o)} className="mb-2 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1">
          <Text className="text-sm font-bold text-slate-800">
            {avecPopUp ? `${c.popUpNom} — ` : ''}
            {LABEL_TYPE[c.type]}
          </Text>
          <Text className="mt-0.5 text-xs text-slate-500">
            Demandée le {formatDate(c.demandeeAt)} par {nom(c.demandeePar)}
          </Text>
          {c.prepareeAt && (
            <Text className="text-xs text-slate-500">
              Préparée au local par <Text className="font-semibold text-slate-700">{nom(c.prepareePar)}</Text> le {formatDate(c.prepareeAt)}
            </Text>
          )}
          {c.recueAt && (
            <Text className="text-xs text-slate-500">
              Reçue par {nom(c.recuePar)} le {formatDate(c.recueAt)}
            </Text>
          )}
        </View>
        <Text className={`text-xs font-bold ${c.statut === 'recue' ? 'text-emerald-600' : 'text-amber-600'}`}>{statut}</Text>
      </View>
      <Text className="mt-2 text-xs font-semibold text-slate-600">
        {c.lignes.length} article{c.lignes.length > 1 ? 's' : ''}
        {nbRupture > 0 ? ` · ${nbRupture} en rupture` : ''}
        {nbManquants > 0 ? ` · ${nbManquants} pas reçu${nbManquants > 1 ? 's' : ''} en entier` : ''}
        {ouvert ? '' : '  ·  Voir le détail ›'}
      </Text>
      {ouvert && (
        <View className="mt-2 border-t border-slate-100 pt-2">
          {c.lignes.map((l) => (
            <View key={l.id} className="flex-row items-center justify-between py-1">
              <Text className="flex-1 pr-2 text-xs text-slate-700">
                {l.libelle}
                {l.detail ? ` (${l.detail})` : ''}
              </Text>
              {l.rupture && <Text className="mr-2 text-[11px] font-bold text-red-600">Rupture</Text>}
              <Text className={`text-xs font-semibold ${l.recue !== null && l.recue < l.quantite ? 'text-red-600' : 'text-slate-500'}`}>
                {c.type === 'consommables'
                  ? l.recue === null
                    ? 'demandé'
                    : l.recue > 0
                      ? 'reçu'
                      : 'pas reçu'
                  : l.recue === null
                    ? `demandé ${l.quantite}`
                    : `reçu ${l.recue} / ${l.quantite}`}
              </Text>
            </View>
          ))}
        </View>
      )}
    </Pressable>
  );
}

/** Historique des commandes : un pop-up (popUpId) ou tous (tous = true, vue du local). */
export function VueHistoriqueCommandes({ popUpId, tous = false }: { popUpId?: string; tous?: boolean }) {
  const { data, isLoading } = useHistoriqueCommandes(popUpId, tous);
  const { data: profils } = useActiveProfiles();
  const noms = useMemo(() => new Map((profils ?? []).map((p) => [p.id, p.nom_complet ?? p.email ?? '?'])), [profils]);

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, maxWidth: 960, width: '100%', alignSelf: 'center' }}>
      {isLoading ? (
        <ActivityIndicator color="#6366F1" />
      ) : (data ?? []).length === 0 ? (
        <Text className="text-sm text-slate-400">Aucune commande pour l&apos;instant.</Text>
      ) : (
        (data ?? []).map((c) => <CarteHistorique key={`${c.type}-${c.id}`} c={c} noms={noms} avecPopUp={tous} />)
      )}
    </ScrollView>
  );
}
