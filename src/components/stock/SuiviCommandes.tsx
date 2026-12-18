import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

import type { CommandeHistorique, TypeCommande } from '@/api/commandesSuivi';
import { TYPES_CONSOMMABLES } from '@/api/consommables';
import { useCommandeActiveConsommables } from '@/hooks/useConsommables';
import { useCommandeActiveProduits } from '@/hooks/useProduits';
import { useCommandeActivePopUp } from '@/hooks/useStock';
import type { CategorieProduit } from '@/types/database.types';
import { FeuilleModale } from '@/components/ui/FeuilleModale';
import { useConfirmerReception, useHistoriqueCommandes } from '@/hooks/useCommandesSuivi';
import { useActiveProfiles } from '@/hooks/useProfiles';

/** Suivi des commandes pop-up (retour utilisateur du 2026-12-16, migration 0159) : bouton Rupture
 * côté local, réception ligne par ligne côté pop-up, historique avec qui a préparé. */

const LABEL_TYPE: Record<TypeCommande, string> = { pins: "Pin's", produits: 'Produits', consommables: 'Consommables' };
const LABEL_CATEGORIE: Record<CategorieProduit, string> = { chaussures: 'Paires', coques: 'Coques', sacs: 'Sacs', lanieres: 'Lanières' };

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

function formatDate(iso: string | null) {
  return iso ? format(new Date(iso), "d MMM 'à' HH:mm", { locale: fr }) : '';
}

interface LigneAReceptionner {
  cle: string;
  type: TypeCommande;
  id: string;
  label: string;
  sousLigne?: string;
  quantite: number;
  rupture: boolean;
}

interface PartieCommande {
  type: TypeCommande;
  titre: string;
  commandeId: string;
  prete: boolean;
  prepareePar: string | null;
  prepareeAt: string | null;
  lignes: LigneAReceptionner[];
}

function CaseRecu({ coche }: { coche: boolean }) {
  return (
    <View className={`h-7 w-7 items-center justify-center rounded-md border-2 ${coche ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300 bg-white'}`}>
      {coche && <Text className="text-xs font-bold text-white">✓</Text>}
    </View>
  );
}

/** Réception d'une commande par le pop-up (retour utilisateur du 2026-12-16) : qui l'a préparée au
 * local, chaque article (pin's, paires et autres produits, consommables) à cocher s'il est bien
 * arrivé, les ruptures signalées par le local — décochées d'office. Pour un produit commandé en
 * plusieurs exemplaires, − / + pour dire combien sont arrivés. Seules les parties validées « prêtes »
 * par le local peuvent être reçues. */
export function PanneauReceptionCommande({ popUpId, onFermer }: { popUpId: string; onFermer: () => void }) {
  const { data: commandePins } = useCommandeActivePopUp(popUpId);
  const { data: commandeProduits } = useCommandeActiveProduits(popUpId);
  const { data: commandeConsommables } = useCommandeActiveConsommables(popUpId);
  const { data: profils } = useActiveProfiles();
  const noms = useMemo(() => new Map((profils ?? []).map((p) => [p.id, p.nom_complet ?? p.email ?? '?'])), [profils]);
  const confirmer = useConfirmerReception(popUpId);

  const parties: PartieCommande[] = useMemo(() => {
    const res: PartieCommande[] = [];
    if (commandePins) {
      res.push({
        type: 'pins',
        titre: "Pin's",
        commandeId: commandePins.commande.id,
        prete: commandePins.commande.statut === 'prete',
        prepareePar: commandePins.commande.preparee_par,
        prepareeAt: commandePins.commande.preparee_at,
        lignes: commandePins.lignes.map((l) => ({
          cle: `pins:${l.id}`,
          type: 'pins' as const,
          id: l.id,
          label: l.pin.nom,
          sousLigne: `${l.quantite} pin's`,
          quantite: 1,
          rupture: l.rupture,
        })),
      });
    }
    if (commandeProduits) {
      res.push({
        type: 'produits',
        titre: 'Produits (paires, coques, sacs, lanières)',
        commandeId: commandeProduits.commande.id,
        prete: commandeProduits.commande.statut === 'envoyee',
        prepareePar: commandeProduits.commande.envoyee_par,
        prepareeAt: commandeProduits.commande.envoyee_at,
        lignes: commandeProduits.lignes.map((l) => ({
          cle: `produits:${l.id}`,
          type: 'produits' as const,
          id: l.id,
          label: l.libelle,
          sousLigne: LABEL_CATEGORIE[l.categorie],
          quantite: l.quantite,
          rupture: l.rupture,
        })),
      });
    }
    if (commandeConsommables) {
      res.push({
        type: 'consommables',
        titre: 'Consommables',
        commandeId: commandeConsommables.commande.id,
        prete: commandeConsommables.commande.statut === 'envoyee',
        prepareePar: commandeConsommables.commande.envoyee_par,
        prepareeAt: commandeConsommables.commande.envoyee_at,
        lignes: commandeConsommables.lignes.map((l) => ({
          cle: `consommables:${l.id}`,
          type: 'consommables' as const,
          id: l.id,
          label: TYPES_CONSOMMABLES.find((t) => t.valeur === l.type)?.label ?? l.type,
          sousLigne: l.description ?? undefined,
          quantite: 1,
          rupture: l.rupture,
        })),
      });
    }
    return res;
  }, [commandePins, commandeProduits, commandeConsommables]);

  // Quantité reçue par ligne ; une ligne jamais touchée = tout reçu, sauf rupture (0).
  const [recu, setRecu] = useState<Record<string, number>>({});
  const valeur = (l: LigneAReceptionner) => recu[l.cle] ?? (l.rupture ? 0 : l.quantite);
  const changer = (l: LigneAReceptionner, v: number) => setRecu((prev) => ({ ...prev, [l.cle]: Math.max(0, v) }));

  const partiesPretes = parties.filter((p) => p.prete);
  const nbManquants = partiesPretes.flatMap((p) => p.lignes).filter((l) => valeur(l) < l.quantite).length;

  const valider = async () => {
    try {
      for (const p of partiesPretes) {
        await confirmer.mutateAsync({
          type: p.type,
          commandeId: p.commandeId,
          lignes: p.lignes.map((l) =>
            p.type === 'consommables'
              ? { id: l.id, recu: valeur(l) > 0 }
              : // Pin's : coché = toute la quantité envoyée reçue.
                p.type === 'pins'
                ? { id: l.id, quantite: valeur(l) > 0 ? (commandePins?.lignes.find((x) => x.id === l.id)?.quantite ?? 0) : 0 }
                : { id: l.id, quantite: valeur(l) },
          ),
        });
      }
      onFermer();
    } catch (e) {
      Alert.alert('Erreur', e instanceof Error ? e.message : "La réception n'a pas pu être enregistrée.");
    }
  };

  // Dans une vraie fenêtre (Modal) : ouvert depuis le bandeau « Commande prête au local », le
  // panneau restait sous les cases Pin's / Chaussures dessinées après lui (retour du 2026-12-18).
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onFermer}>
    <FeuilleModale onClose={onFermer}>
      <Text className="mb-1 text-lg font-bold text-slate-900">Réception de la commande</Text>
      <Text className="mb-3 text-sm text-slate-500">Coche chaque article bien arrivé. Les ruptures du local sont en rouge.</Text>
      <ScrollView style={{ maxHeight: 480 }}>
        {parties.length === 0 && <Text className="text-sm text-slate-400">Aucune commande en cours.</Text>}
        {parties.map((p) => (
          <View key={p.type} className="mb-4">
            <Text className="text-xs font-bold uppercase tracking-wide text-slate-500">{p.titre}</Text>
            {p.prete ? (
              <Text className="mb-2 text-xs text-slate-500">
                Préparée au local par <Text className="font-bold text-slate-800">{p.prepareePar ? (noms.get(p.prepareePar) ?? 'ancien membre') : '—'}</Text>
                {p.prepareeAt ? ` le ${formatDate(p.prepareeAt)}` : ''}
              </Text>
            ) : (
              <Text className="mb-2 text-xs font-semibold text-amber-600">Encore en préparation au local : à recevoir plus tard.</Text>
            )}
            {p.lignes.map((l) => {
              const n = valeur(l);
              const complet = n >= l.quantite;
              return (
                <Pressable
                  key={l.cle}
                  disabled={!p.prete}
                  onPress={() => changer(l, complet ? 0 : l.quantite)}
                  className={`mb-1.5 flex-row items-center gap-2 rounded-xl p-3 ${l.rupture ? 'bg-red-50' : 'bg-slate-50'} ${p.prete ? '' : 'opacity-60'}`}
                >
                  <View className="flex-1">
                    <Text className="text-sm font-semibold text-slate-800">{l.label}</Text>
                    <Text className="text-xs text-slate-500">
                      {l.sousLigne ? `${l.sousLigne} · ` : ''}
                      {p.type === 'produits' ? `demandé ${l.quantite}` : ''}
                    </Text>
                    {l.rupture && <Text className="text-xs font-bold text-red-600">Rupture au local</Text>}
                  </View>
                  {p.prete && p.type === 'produits' && l.quantite > 1 && (
                    <View className="flex-row items-center gap-1">
                      <Pressable onPress={() => changer(l, n - 1)} accessibilityLabel="Un de moins" className="h-9 w-9 items-center justify-center rounded-lg bg-white">
                        <Text className="text-lg font-bold text-slate-700">−</Text>
                      </Pressable>
                      <Text className={`w-12 text-center text-sm font-bold ${complet ? 'text-slate-900' : 'text-red-600'}`}>
                        {n}/{l.quantite}
                      </Text>
                      <Pressable onPress={() => changer(l, n + 1)} accessibilityLabel="Un de plus" className="h-9 w-9 items-center justify-center rounded-lg bg-white">
                        <Text className="text-lg font-bold text-slate-700">+</Text>
                      </Pressable>
                    </View>
                  )}
                  <CaseRecu coche={complet} />
                </Pressable>
              );
            })}
          </View>
        ))}
      </ScrollView>
      {partiesPretes.length > 0 && (
        <Pressable onPress={valider} disabled={confirmer.isPending} className="mt-3 items-center rounded-xl bg-emerald-600 py-3.5">
          <Text className="text-base font-bold text-white">
            {confirmer.isPending
              ? 'Enregistrement…'
              : nbManquants > 0
                ? `Valider la réception (${nbManquants} manquant${nbManquants > 1 ? 's' : ''})`
                : 'Tout est arrivé — Valider'}
          </Text>
        </Pressable>
      )}
      <Pressable onPress={onFermer} className="mt-3 items-center py-2">
        <Text className="font-semibold text-indigo-600">Fermer</Text>
      </Pressable>
    </FeuilleModale>
    </Modal>
  );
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
