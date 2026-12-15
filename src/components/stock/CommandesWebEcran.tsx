import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';

import {
  JOURS_SANS_SCAN,
  trierFile,
  type CommandeShopifyNonTraitee,
  type CommandeWeb,
  type LigneCommandeWeb,
} from '@/api/commandesWeb';
import { EnteteRetour } from '@/components/nav/EnteteRetour';
import { BarreOnglets } from '@/components/ui/BarreOnglets';
import {
  useActualiserSuiviLaPoste,
  useCommandesNonScannees,
  useCommandesShopifyNonTraitees,
  useCommandesWeb,
  useGererCommandesWeb,
} from '@/hooks/useCommandesWeb';
import { usePins } from '@/hooks/useStock';
import type { Profile, StockPin } from '@/types/database.types';

const LARGEUR_MAX = Platform.OS === 'web' ? 640 : undefined;
const STYLE_CONTENU = { padding: 16, paddingBottom: 40, maxWidth: LARGEUR_MAX, width: '100%' as const, alignSelf: 'center' as const };

/** Seuils du tableau d'alertes (en jours depuis la commande Shopify). */
export const JOURS_URGENT = 4;
const JOURS_ATTENTION = 2;

export function ageEnJours(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / (24 * 3600 * 1000));
}

/** Valeur de propriété Shopify qui est une image (photo déposée par le client pour un pin's perso). */
function estUrlImage(valeur: string): boolean {
  return /^https?:\/\/\S+\.(png|jpe?g|webp|gif|heic)(\?\S*)?$/i.test(valeur.trim());
}

function nbArticles(c: CommandeWeb): number {
  return c.lignes.reduce((s, l) => s + l.quantite, 0);
}

/** Une ligne produit, en gros : photo du pin (retrouvé par SKU, sinon photo Shopify), nom, SKU, et la quantité énorme
 * en rose dès qu'il en faut plus d'un — pour ne plus oublier le 2ᵉ exemplaire. */
function LigneProduit({ ligne, pin }: { ligne: LigneCommandeWeb; pin: StockPin | undefined }) {
  const plusieurs = ligne.quantite > 1;
  // Pin's perso : la photo déposée par le client (propriété « Photo personnalisée ») passe avant tout,
  // c'est elle qu'il faut imprimer.
  const photoPerso = ligne.proprietes?.find((p) => estUrlImage(p.valeur))?.valeur.trim() ?? null;
  const photo = photoPerso || pin?.photo_url || ligne.photo || null;
  const [zoom, setZoom] = useState(false);
  return (
    <View
      className={`mb-3 flex-row items-center rounded-2xl border-2 bg-white p-3 ${plusieurs ? 'border-pink-500' : 'border-slate-200'}`}
    >
      {photo ? (
        <Pressable onPress={() => setZoom(true)} accessibilityLabel="Agrandir la photo">
          <Image source={{ uri: photo }} className="h-24 w-24 rounded-xl bg-slate-100" resizeMode="cover" />
          <View className="absolute bottom-1 right-1 rounded-full bg-black/60 p-1">
            <Ionicons name="expand" size={14} color="#fff" />
          </View>
        </Pressable>
      ) : (
        <View className="h-24 w-24 items-center justify-center rounded-xl bg-slate-100">
          <Ionicons name="image-outline" size={28} color="#CBD5E1" />
        </View>
      )}
      <View className="ml-3 flex-1">
        <Text className="text-lg font-bold leading-6 text-slate-900">{ligne.titre}</Text>
        {ligne.variante ? <Text className="mt-0.5 text-sm font-semibold text-slate-500">{ligne.variante}</Text> : null}
        <Text className="mt-1 text-sm font-bold text-indigo-600">SKU {ligne.sku ?? '—'}</Text>
        {ligne.proprietes?.map((p) => (
          <Text key={p.nom} className="mt-1 text-base font-black text-pink-600">
            {estUrlImage(p.valeur) ? `${p.nom} : voir la photo (touche l'image)` : `${p.nom} : ${p.valeur}`}
          </Text>
        ))}
      </View>
      <View
        className={`ml-2 items-center justify-center rounded-2xl ${plusieurs ? 'h-20 w-20 bg-pink-500' : 'h-14 w-14 bg-slate-100'}`}
      >
        <Text className={plusieurs ? 'text-4xl font-black text-white' : 'text-xl font-bold text-slate-500'}>×{ligne.quantite}</Text>
      </View>
      {zoom && photo ? <PhotoPleinEcran photo={photo} titre={ligne.titre} sousTitre={ligne.variante} onFermer={() => setZoom(false)} /> : null}
    </View>
  );
}

/** Photo en grand (packs de pin's surtout : on voit chaque pin à mettre dans le colis). On touche
 * n'importe où pour fermer. */
function PhotoPleinEcran({ photo, titre, sousTitre, onFermer }: { photo: string; titre: string; sousTitre: string | null; onFermer: () => void }) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onFermer}>
      <Pressable onPress={onFermer} className="flex-1 items-center justify-center bg-black/95 p-4">
        <Text className="mb-1 text-center text-lg font-bold text-white">{titre}</Text>
        {sousTitre ? <Text className="mb-3 text-center text-base text-slate-300">{sousTitre}</Text> : null}
        <Image source={{ uri: photo }} resizeMode="contain" style={{ width: '100%', height: '80%', maxWidth: 900 }} />
        <View className="mt-4 flex-row items-center rounded-full bg-white/15 px-5 py-2">
          <Ionicons name="close" size={18} color="#fff" />
          <Text className="ml-1 font-semibold text-white">Fermer</Text>
        </View>
      </Pressable>
    </Modal>
  );
}

function BadgeSource({ commande }: { commande: CommandeWeb }) {
  const manuel = commande.source === 'sendcloud_manuel';
  return (
    <View className={`self-start rounded-full px-3 py-1 ${manuel ? 'bg-amber-100' : 'bg-sky-100'}`}>
      <Text className={`text-xs font-bold ${manuel ? 'text-amber-700' : 'text-sky-700'}`}>
        {manuel ? '⚠ Étiquette à faire sur Sendcloud' : (commande.transporteur ?? 'Étiquette imprimée')}
      </Text>
    </View>
  );
}

function CarteAlerte({
  couleur,
  icone,
  titre,
  detail,
  action,
}: {
  couleur: 'rouge' | 'orange' | 'gris' | 'vert';
  icone: keyof typeof Ionicons.glyphMap;
  titre: string;
  detail?: string;
  /** Petit bouton à droite (ex. « Actualiser » le suivi La Poste). */
  action?: { label: string; enCours?: boolean; onPress: () => void };
}) {
  const fond = { rouge: 'bg-red-600', orange: 'bg-amber-500', gris: 'bg-slate-700', vert: 'bg-emerald-500' }[couleur];
  return (
    <View className={`mb-2 flex-row rounded-2xl p-3.5 ${fond}`}>
      <Ionicons name={icone} size={22} color="white" />
      <View className="ml-2.5 flex-1">
        <Text className="text-sm font-black text-white">{titre}</Text>
        {detail ? <Text className="mt-0.5 text-xs text-white/90">{detail}</Text> : null}
      </View>
      {action && (
        <Pressable
          onPress={action.onPress}
          disabled={action.enCours}
          className="ml-2 flex-row items-center self-start rounded-lg bg-white px-2.5 py-1.5"
        >
          {action.enCours ? (
            <ActivityIndicator size="small" color="#475569" />
          ) : (
            <Ionicons name="refresh" size={14} color="#475569" />
          )}
          <Text className="ml-1 text-xs font-bold text-slate-700">{action.enCours ? 'En cours…' : action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Tableau d'alertes : commandes Shopify pas encore imprimées (urgentes à partir de 4 jours) et
 * commandes imprimées les jours précédents mais toujours pas préparées. */
function TableauAlertes({
  shopify,
  aFaire,
  nonScannees,
  actualiser,
}: {
  shopify: CommandeShopifyNonTraitee[];
  aFaire: CommandeWeb[];
  nonScannees: CommandeWeb[];
  actualiser: { enCours: boolean; onPress: () => void };
}) {
  const urgentes = shopify.filter((c) => ageEnJours(c.cree_le) >= JOURS_URGENT);
  const enAttente = shopify.filter((c) => {
    const age = ageEnJours(c.cree_le);
    return age >= JOURS_ATTENTION && age < JOURS_URGENT;
  });
  const aujourdhui = format(new Date(), 'yyyy-MM-dd');
  const preparationEnRetard = aFaire.filter((c) => format(new Date(c.lot_at), 'yyyy-MM-dd') < aujourdhui);
  const liste = (cs: { nom: string; cree_le?: string; lot_at?: string }[]) =>
    cs
      .slice(0, 6)
      .map((c) => `${c.nom} (${ageEnJours(c.cree_le ?? c.lot_at!)} j)`)
      .join(' · ') + (cs.length > 6 ? ` · +${cs.length - 6}` : '');

  const rienARedire = shopify.length === 0 && preparationEnRetard.length === 0 && nonScannees.length === 0;

  return (
    <View className="mb-4">
      {/* Suivi La Poste (retour utilisateur du 2026-12-15) : colis imprimés il y a plus de 4 jours
          que La Poste n'a jamais scannés — perdus, oubliés ou pas déposés. */}
      {nonScannees.length > 0 && (
        <CarteAlerte
          couleur="rouge"
          icone="mail-unread"
          titre={`${nonScannees.length} colis La Poste pas scanné${nonScannees.length > 1 ? 's' : ''} ${JOURS_SANS_SCAN} jours après l'impression`}
          detail={nonScannees.map((c) => `${c.nom} (imprimé le ${format(new Date(c.lot_at), 'dd/MM')})`).join(' · ')}
        />
      )}
      {urgentes.length > 0 && (
        <CarteAlerte
          couleur="rouge"
          icone="alert-circle"
          titre={`URGENT : ${urgentes.length} commande${urgentes.length > 1 ? 's' : ''} non traitée${urgentes.length > 1 ? 's' : ''} depuis ${JOURS_URGENT} jours ou plus`}
          detail={liste(urgentes)}
        />
      )}
      {enAttente.length > 0 && (
        <CarteAlerte
          couleur="orange"
          icone="warning"
          titre={`Attention : ${enAttente.length} commande${enAttente.length > 1 ? 's' : ''} en attente depuis ${JOURS_ATTENTION}-${JOURS_URGENT - 1} jours`}
          detail={liste(enAttente)}
        />
      )}
      {preparationEnRetard.length > 0 && (
        <CarteAlerte
          couleur="orange"
          icone="time"
          titre={`${preparationEnRetard.length} commande${preparationEnRetard.length > 1 ? 's' : ''} imprimée${preparationEnRetard.length > 1 ? 's' : ''} avant aujourd'hui, pas encore préparée${preparationEnRetard.length > 1 ? 's' : ''}`}
          detail={liste(preparationEnRetard)}
          action={{ label: 'Actualiser', ...actualiser }}
        />
      )}
      {shopify.length > 0 && (
        <CarteAlerte
          couleur="gris"
          icone="cart"
          titre={`${shopify.length} commande${shopify.length > 1 ? 's' : ''} Shopify pas encore imprimée${shopify.length > 1 ? 's' : ''} sur le Hub`}
          detail={`La plus ancienne date de ${ageEnJours(shopify[0].cree_le)} jour(s)`}
        />
      )}
      {rienARedire && <CarteAlerte couleur="vert" icone="checkmark-circle" titre="Aucune commande en retard" />}
    </View>
  );
}

/** Une ligne de la vérification du jour : faite (qui, quand) ou encore à faire. */
function LigneVerification({
  commande,
  onOuvrir,
  onRemettre,
}: {
  commande: CommandeWeb;
  onOuvrir: () => void;
  onRemettre: () => void;
}) {
  const faite = commande.statut === 'faite';
  return (
    <Pressable
      onPress={faite ? undefined : onOuvrir}
      className={`mb-1.5 flex-row items-center rounded-xl border px-3 py-2.5 ${faite ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50'}`}
    >
      <Ionicons name={faite ? 'checkmark-circle' : 'time'} size={20} color={faite ? '#10B981' : '#EF4444'} />
      <View className="ml-2 flex-1">
        <Text className="text-sm font-bold text-slate-800">
          {commande.nom} · {commande.client ?? ''}
        </Text>
        <Text className={`text-xs ${faite ? 'text-emerald-700' : 'font-semibold text-red-600'}`}>
          {faite && commande.faite_par_laposte
            ? `Scannée par La Poste le ${commande.laposte_premier_scan_at ? format(new Date(commande.laposte_premier_scan_at), 'dd/MM à HH:mm') : '?'}`
            : faite
            ? `Faite par ${commande.faite_par_nom ?? '?'} à ${commande.faite_at ? format(new Date(commande.faite_at), 'HH:mm') : '?'}`
            : 'Pas encore faite — touche pour la préparer'}
        </Text>
      </View>
      {faite && (
        <Pressable onPress={onRemettre} className="rounded-lg bg-white px-2.5 py-1.5">
          <Text className="text-xs font-semibold text-slate-600">Remettre</Text>
        </Pressable>
      )}
    </Pressable>
  );
}

/** Onglet "Commandes web" (Stock > Local) : le tableau des commandes Shopify imprimées sur le Hub
 * (dans l'ordre du PDF, Sendcloud en dernier). On touche une commande → elle s'ouvre seule (client,
 * numéro, articles) → "OK, commande faite" enregistre qui l'a faite et ouvre directement la
 * suivante. "Vérif." = toutes les commandes imprimées aujourd'hui, faites ou non. */
export function CommandesWebEcran({ profile, onRetour }: { profile: Profile; onRetour: () => void }) {
  const { data, isLoading } = useCommandesWeb();
  const { data: shopifyNonTraitees } = useCommandesShopifyNonTraitees();
  const { data: nonScannees } = useCommandesNonScannees();
  const actualiserSuivi = useActualiserSuiviLaPoste();
  const lancerActualisation = () =>
    actualiserSuivi.mutate(undefined, {
      onSuccess: (r) =>
        Alert.alert(
          'Suivi La Poste',
          r.passeesFaites > 0
            ? `${r.passeesFaites} commande${r.passeesFaites > 1 ? 's' : ''} scannée${r.passeesFaites > 1 ? 's' : ''} par La Poste, passée${r.passeesFaites > 1 ? 's' : ''} en faite${r.passeesFaites > 1 ? 's' : ''}.`
            : `Aucun nouveau scan La Poste (${r.verifiees} vérifiée${r.verifiees > 1 ? 's' : ''}).`,
        ),
      onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : 'Suivi La Poste indisponible.'),
    });
  const { data: pins } = usePins();
  const { marquerFaite, remettreAFaire } = useGererCommandesWeb();
  const [onglet, setOnglet] = useState<'liste' | 'verif'>('liste');
  const [ouverteId, setOuverteId] = useState<string | null>(null);

  const pinsParSku = useMemo(() => {
    const map = new Map<string, StockPin>();
    for (const p of pins ?? []) {
      if (p.sku_pimpit) map.set(p.sku_pimpit, p);
    }
    return map;
  }, [pins]);

  const aFaire = useMemo(() => data?.aFaire ?? [], [data]);
  const faites = useMemo(() => data?.faites ?? [], [data]);
  const aujourdhui = format(new Date(), 'yyyy-MM-dd');
  const ouverte = ouverteId ? aFaire.find((c) => c.id === ouverteId) : undefined;

  // Vérification du jour : toutes les commandes imprimées aujourd'hui (faites ou non), celles du
  // Hub dans l'ordre d'impression puis celles à faire sur Sendcloud.
  const duJour = useMemo(() => {
    const estDuJour = (c: CommandeWeb) => format(new Date(c.lot_at), 'yyyy-MM-dd') === aujourdhui;
    const toutes = trierFile([...aFaire, ...faites].filter(estDuJour));
    return {
      hub: toutes.filter((c) => c.source !== 'sendcloud_manuel'),
      sendcloud: toutes.filter((c) => c.source === 'sendcloud_manuel'),
      total: toutes.length,
      nbFaites: toutes.filter((c) => c.statut === 'faite').length,
    };
  }, [aFaire, faites, aujourdhui]);

  const valider = () => {
    if (!ouverte) return;
    // Ouvre directement la suivante dans l'ordre (ou revient au tableau si c'était la dernière).
    const index = aFaire.indexOf(ouverte);
    const suivante = aFaire[index + 1] ?? aFaire.filter((c) => c.id !== ouverte.id)[0];
    setOuverteId(suivante?.id ?? null);
    marquerFaite.mutate(
      { commande: ouverte, profileId: profile.id, profileNom: profile.nom_complet },
      {
        onSuccess: (resultat) => {
          if (!resultat) Alert.alert('Déjà faite', `${ouverte.nom} a déjà été validée par quelqu'un d'autre.`);
        },
        onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : "La commande n'a pas pu être validée."),
      },
    );
  };

  const remettre = (commande: CommandeWeb) => {
    const action = () =>
      remettreAFaire.mutate(commande, {
        onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : 'Échec.'),
      });
    if (Platform.OS === 'web') {
      action();
      return;
    }
    Alert.alert('Remettre à faire ?', `${commande.nom} repassera dans le tableau.`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Remettre', onPress: action },
    ]);
  };

  // Une commande ouverte : rien d'autre à l'écran (aucun autre numéro de commande visible).
  if (ouverte) {
    const total = nbArticles(ouverte);
    return (
      <View className="flex-1 bg-slate-50">
        <EnteteRetour titre="Commande" onRetour={() => setOuverteId(null)} />
        <ScrollView contentContainerStyle={{ ...STYLE_CONTENU, paddingBottom: 24 }}>
          <Text className="text-3xl font-black text-slate-900">{ouverte.client ?? 'Client inconnu'}</Text>
          <Text className="mt-1 text-2xl font-bold text-indigo-600">{ouverte.nom}</Text>
          <View className="mt-3">
            <BadgeSource commande={ouverte} />
          </View>
          <View className="mt-4" />
          {ouverte.lignes.map((l, i) => (
            <LigneProduit key={`${l.sku ?? l.titre}-${i}`} ligne={l} pin={l.sku ? pinsParSku.get(l.sku) : undefined} />
          ))}
          {/* Total en bas, sous le dernier article, bien visible : on met tout dans le colis puis on
              recompte (retour utilisateur du 2026-12-15). */}
          <Text className="mt-4 text-center text-2xl font-black text-red-600">
            {total} article{total > 1 ? 's' : ''} à mettre
          </Text>
        </ScrollView>
        <View className="border-t border-slate-200 bg-white px-4 pb-8 pt-3">
          <Pressable
            onPress={valider}
            className="items-center rounded-2xl bg-emerald-500 py-5"
            style={{ maxWidth: LARGEUR_MAX, width: '100%', alignSelf: 'center' }}
          >
            <Text className="text-xl font-black text-white">OK, commande faite ✓</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-slate-50">
      <EnteteRetour titre="Commandes web" onRetour={onRetour} />
      <View className="px-4 pb-2" style={{ maxWidth: LARGEUR_MAX, width: '100%', alignSelf: 'center' }}>
        <BarreOnglets
          valeur={onglet}
          onChange={setOnglet}
          options={[
            { valeur: 'liste', label: 'À faire', badge: aFaire.length },
            { valeur: 'verif', label: `Vérif ${duJour.nbFaites}/${duJour.total}` },
          ]}
        />
      </View>

      {isLoading ? (
        <ActivityIndicator color="#6366F1" style={{ marginTop: 32 }} />
      ) : onglet === 'verif' ? (
        <ScrollView contentContainerStyle={STYLE_CONTENU}>
          <View className={`mb-4 rounded-2xl p-4 ${duJour.total > 0 && duJour.nbFaites === duJour.total ? 'bg-emerald-500' : 'bg-slate-800'}`}>
            <Text className="text-xs font-semibold uppercase tracking-wide text-white/70">Imprimées aujourd&apos;hui</Text>
            <Text className="mt-1 text-3xl font-black text-white">
              {duJour.nbFaites} / {duJour.total} faites
            </Text>
            {duJour.total > duJour.nbFaites && (
              <Text className="mt-1 text-sm font-semibold text-white">Il en reste {duJour.total - duJour.nbFaites} à faire</Text>
            )}
          </View>

          <Text className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Hub ({duJour.hub.length}) — dans l&apos;ordre d&apos;impression
          </Text>
          {duJour.hub.length === 0 && <Text className="mb-3 text-sm text-slate-400">Aucune aujourd&apos;hui.</Text>}
          {duJour.hub.map((c) => (
            <LigneVerification key={c.id} commande={c} onOuvrir={() => setOuverteId(c.id)} onRemettre={() => remettre(c)} />
          ))}

          <Text className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-amber-600">Sendcloud ({duJour.sendcloud.length})</Text>
          {duJour.sendcloud.length === 0 && <Text className="text-sm text-slate-400">Aucune aujourd&apos;hui.</Text>}
          {duJour.sendcloud.map((c) => (
            <LigneVerification key={c.id} commande={c} onOuvrir={() => setOuverteId(c.id)} onRemettre={() => remettre(c)} />
          ))}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={STYLE_CONTENU}>
          <TableauAlertes shopify={shopifyNonTraitees ?? []} aFaire={aFaire} nonScannees={nonScannees ?? []}
            actualiser={{ enCours: actualiserSuivi.isPending, onPress: lancerActualisation }}
          />

          {aFaire.length === 0 ? (
            <View className="items-center rounded-2xl bg-white p-8">
              <Ionicons name="checkmark-done-circle" size={56} color="#10B981" />
              <Text className="mt-2 text-center text-lg font-bold text-slate-800">Tout est fait 🎉</Text>
              <Text className="mt-1 text-center text-sm text-slate-400">
                Les prochaines commandes arriveront ici dès que les étiquettes seront ouvertes sur le Hub.
              </Text>
            </View>
          ) : (
            <View className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <View className="flex-row border-b border-slate-100 bg-slate-50 px-3 py-2">
                <Text className="w-8 text-[11px] font-semibold uppercase text-slate-400">#</Text>
                <Text className="flex-1 text-[11px] font-semibold uppercase text-slate-400">Client · commande</Text>
                <Text className="w-16 text-right text-[11px] font-semibold uppercase text-slate-400">Articles</Text>
              </View>
              {aFaire.map((c, i) => {
                const manuel = c.source === 'sendcloud_manuel';
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => setOuverteId(c.id)}
                    className={`flex-row items-center border-b border-slate-100 px-3 py-3 ${manuel ? 'bg-amber-50' : ''}`}
                  >
                    <Text className="w-8 text-sm font-bold text-slate-400">{i + 1}</Text>
                    <View className="flex-1">
                      <Text className="text-sm font-bold text-slate-800">{c.client ?? 'Client inconnu'}</Text>
                      <Text className="text-xs text-slate-500">
                        {c.nom}
                        {manuel ? ' · à faire sur Sendcloud' : c.transporteur ? ` · ${c.transporteur}` : ''}
                      </Text>
                    </View>
                    <Text className="w-16 text-right text-base font-black text-slate-700">{nbArticles(c)}</Text>
                    <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}
