import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Platform, Pressable, ScrollView, Text, View } from 'react-native';

import { formatEmplacement } from '@/api/stock';
import { trierFile, type CommandeWeb, type LigneCommandeWeb } from '@/api/commandesWeb';
import { EnteteRetour } from '@/components/nav/EnteteRetour';
import { BarreOnglets } from '@/components/ui/BarreOnglets';
import { useCommandesWeb, useGererCommandesWeb } from '@/hooks/useCommandesWeb';
import { usePins } from '@/hooks/useStock';
import type { Profile, StockPin } from '@/types/database.types';

const LARGEUR_MAX = Platform.OS === 'web' ? 640 : undefined;

/** Une ligne produit, en gros : photo du pin (retrouvé par SKU), nom, emplacement, et la quantité
 * énorme en rose dès qu'il en faut plus d'un — pour ne plus oublier le 2ᵉ exemplaire. */
function LigneProduit({ ligne, pin }: { ligne: LigneCommandeWeb; pin: StockPin | undefined }) {
  const plusieurs = ligne.quantite > 1;
  const emplacement = pin ? formatEmplacement(pin) : null;
  return (
    <View
      className={`mb-3 flex-row items-center rounded-2xl border-2 bg-white p-3 ${plusieurs ? 'border-pink-500' : 'border-slate-200'}`}
    >
      {pin?.photo_url ? (
        <Image source={{ uri: pin.photo_url }} className="h-24 w-24 rounded-xl bg-slate-100" resizeMode="cover" />
      ) : (
        <View className="h-24 w-24 items-center justify-center rounded-xl bg-slate-100">
          <Ionicons name="image-outline" size={28} color="#CBD5E1" />
        </View>
      )}
      <View className="ml-3 flex-1">
        <Text className="text-lg font-bold leading-6 text-slate-900">{ligne.titre}</Text>
        {ligne.variante ? <Text className="mt-0.5 text-sm font-semibold text-slate-500">{ligne.variante}</Text> : null}
        {emplacement ? <Text className="mt-1 text-sm font-bold text-indigo-600">{emplacement}</Text> : null}
      </View>
      <View
        className={`ml-2 items-center justify-center rounded-2xl ${plusieurs ? 'h-20 w-20 bg-pink-500' : 'h-14 w-14 bg-slate-100'}`}
      >
        <Text className={plusieurs ? 'text-4xl font-black text-white' : 'text-xl font-bold text-slate-500'}>×{ligne.quantite}</Text>
      </View>
    </View>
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

/** Une ligne de la vérification du jour : faite (qui, quand) ou encore à faire. */
function LigneVerification({ commande, onOuvrir }: { commande: CommandeWeb; onOuvrir: () => void }) {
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
          {faite
            ? `Faite par ${commande.faite_par_nom ?? '?'} à ${commande.faite_at ? format(new Date(commande.faite_at), 'HH:mm') : '?'}`
            : 'Pas encore faite — touche pour la préparer'}
        </Text>
      </View>
    </Pressable>
  );
}

/** Onglet "Commandes web" (Stock > Local) : les commandes Shopify imprimées sur le Hub, une par
 * une dans l'ordre du PDF. "OK, faite" enregistre qui l'a faite et passe directement à la suivante. */
export function CommandesWebEcran({ profile, onRetour }: { profile: Profile; onRetour: () => void }) {
  const { data, isLoading } = useCommandesWeb();
  const { data: pins } = usePins();
  const { marquerFaite, remettreAFaire } = useGererCommandesWeb();
  const [onglet, setOnglet] = useState<'file' | 'jour' | 'faites'>('file');
  const [choisieId, setChoisieId] = useState<string | null>(null);

  const pinsParSku = useMemo(() => {
    const map = new Map<string, StockPin>();
    for (const p of pins ?? []) {
      if (p.sku_pimpit) map.set(p.sku_pimpit, p);
    }
    return map;
  }, [pins]);

  const aFaire = useMemo(() => data?.aFaire ?? [], [data]);
  const faites = useMemo(() => data?.faites ?? [], [data]);
  const actuelle = aFaire.find((c) => c.id === choisieId) ?? aFaire[0];
  const position = actuelle ? aFaire.indexOf(actuelle) + 1 : 0;
  const nbArticles = actuelle?.lignes.reduce((s, l) => s + l.quantite, 0) ?? 0;
  const aujourdhui = format(new Date(), 'yyyy-MM-dd');
  const faitesAujourdhui = faites.filter((c) => c.faite_at?.startsWith(aujourdhui)).length;

  // Vérification du jour : toutes les commandes imprimées aujourd'hui (faites ou non), celles du
  // Hub dans l'ordre d'impression puis celles à faire sur Sendcloud.
  const imprimeesAujourdhui = useMemo(() => {
    const estDuJour = (c: CommandeWeb) => format(new Date(c.lot_at), 'yyyy-MM-dd') === aujourdhui;
    const toutes = trierFile([...aFaire, ...faites].filter(estDuJour));
    return {
      hub: toutes.filter((c) => c.source !== 'sendcloud_manuel'),
      sendcloud: toutes.filter((c) => c.source === 'sendcloud_manuel'),
      total: toutes.length,
      nbFaites: toutes.filter((c) => c.statut === 'faite').length,
    };
  }, [aFaire, faites, aujourdhui]);

  const ouvrirDansFile = (id: string) => {
    setChoisieId(id);
    setOnglet('file');
  };

  const valider = () => {
    if (!actuelle) return;
    setChoisieId(null); // revient à la première de la file = la suivante
    marquerFaite.mutate(
      { commande: actuelle, profileId: profile.id, profileNom: profile.nom_complet },
      {
        onSuccess: (resultat) => {
          if (!resultat) Alert.alert('Déjà faite', `${actuelle.nom} a déjà été validée par quelqu'un d'autre.`);
        },
        onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : "La commande n'a pas pu être validée."),
      },
    );
  };

  const annulerFaite = (commande: CommandeWeb) => {
    const action = () =>
      remettreAFaire.mutate(commande, {
        onError: (e) => Alert.alert('Erreur', e instanceof Error ? e.message : 'Échec.'),
      });
    if (Platform.OS === 'web') {
      action();
      return;
    }
    Alert.alert('Remettre à faire ?', `${commande.nom} repassera dans la file.`, [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Remettre', onPress: action },
    ]);
  };

  return (
    <View className="flex-1 bg-slate-50">
      <EnteteRetour titre="Commandes web" onRetour={onRetour} />
      <View className="px-4 pb-2" style={{ maxWidth: LARGEUR_MAX, width: '100%', alignSelf: 'center' }}>
        <BarreOnglets
          valeur={onglet}
          onChange={setOnglet}
          options={[
            { valeur: 'file', label: 'À faire', badge: aFaire.length },
            { valeur: 'jour', label: `Vérif. ${imprimeesAujourdhui.nbFaites}/${imprimeesAujourdhui.total}` },
            { valeur: 'faites', label: `Faites (${faitesAujourdhui} auj.)` },
          ]}
        />
      </View>

      {isLoading ? (
        <ActivityIndicator color="#6366F1" style={{ marginTop: 32 }} />
      ) : onglet === 'jour' ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, maxWidth: LARGEUR_MAX, width: '100%', alignSelf: 'center' }}>
          <View
            className={`mb-4 rounded-2xl p-4 ${
              imprimeesAujourdhui.total > 0 && imprimeesAujourdhui.nbFaites === imprimeesAujourdhui.total ? 'bg-emerald-500' : 'bg-slate-800'
            }`}
          >
            <Text className="text-xs font-semibold uppercase tracking-wide text-white/70">Imprimées aujourd&apos;hui</Text>
            <Text className="mt-1 text-3xl font-black text-white">
              {imprimeesAujourdhui.nbFaites} / {imprimeesAujourdhui.total} faites
            </Text>
            {imprimeesAujourdhui.total > imprimeesAujourdhui.nbFaites && (
              <Text className="mt-1 text-sm font-semibold text-white">
                Il en reste {imprimeesAujourdhui.total - imprimeesAujourdhui.nbFaites} à faire
              </Text>
            )}
          </View>

          <Text className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Hub ({imprimeesAujourdhui.hub.length}) — dans l&apos;ordre d&apos;impression
          </Text>
          {imprimeesAujourdhui.hub.length === 0 && <Text className="mb-3 text-sm text-slate-400">Aucune aujourd&apos;hui.</Text>}
          {imprimeesAujourdhui.hub.map((c) => (
            <LigneVerification key={c.id} commande={c} onOuvrir={() => ouvrirDansFile(c.id)} />
          ))}

          <Text className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-amber-600">
            Sendcloud ({imprimeesAujourdhui.sendcloud.length})
          </Text>
          {imprimeesAujourdhui.sendcloud.length === 0 && <Text className="text-sm text-slate-400">Aucune aujourd&apos;hui.</Text>}
          {imprimeesAujourdhui.sendcloud.map((c) => (
            <LigneVerification key={c.id} commande={c} onOuvrir={() => ouvrirDansFile(c.id)} />
          ))}
        </ScrollView>
      ) : onglet === 'faites' ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, maxWidth: LARGEUR_MAX, width: '100%', alignSelf: 'center' }}>
          {faites.length === 0 && <Text className="text-center text-sm text-slate-400">Aucune commande faite ces 7 derniers jours.</Text>}
          {faites.map((c) => (
            <View key={c.id} className="mb-2 flex-row items-center rounded-2xl bg-white p-3">
              <Ionicons name="checkmark-circle" size={22} color="#10B981" />
              <View className="ml-2 flex-1">
                <Text className="text-sm font-bold text-slate-800">
                  {c.nom} · {c.client ?? ''}
                </Text>
                <Text className="text-xs text-slate-500">
                  Faite par {c.faite_par_nom ?? '?'} · {c.faite_at ? format(new Date(c.faite_at), 'dd/MM HH:mm') : ''}
                </Text>
              </View>
              <Pressable onPress={() => annulerFaite(c)} className="rounded-lg bg-slate-100 px-2.5 py-1.5">
                <Text className="text-xs font-semibold text-slate-600">Remettre</Text>
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : !actuelle ? (
        <View className="flex-1 items-center justify-center p-8">
          <Ionicons name="checkmark-done-circle" size={64} color="#10B981" />
          <Text className="mt-3 text-center text-lg font-bold text-slate-800">Tout est fait 🎉</Text>
          <Text className="mt-1 text-center text-sm text-slate-400">
            Les prochaines commandes arriveront ici dès que les étiquettes seront ouvertes sur le Hub.
          </Text>
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 24, maxWidth: LARGEUR_MAX, width: '100%', alignSelf: 'center' }}>
            <View className="mb-3 flex-row items-end justify-between">
              <View className="flex-1">
                <Text className="text-4xl font-black text-slate-900">{actuelle.nom}</Text>
                <Text className="text-base font-semibold text-slate-600">{actuelle.client ?? ''}</Text>
              </View>
              <Text className="text-sm font-bold text-slate-400">
                {position} / {aFaire.length}
              </Text>
            </View>
            <BadgeSource commande={actuelle} />
            <Text className="mb-3 mt-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
              {nbArticles} article{nbArticles > 1 ? 's' : ''} à mettre
            </Text>
            {actuelle.lignes.map((l, i) => (
              <LigneProduit key={`${l.sku ?? l.titre}-${i}`} ligne={l} pin={l.sku ? pinsParSku.get(l.sku) : undefined} />
            ))}

            {aFaire.length > 1 && (
              <>
                <Text className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">Ensuite</Text>
                {aFaire
                  .filter((c) => c.id !== actuelle.id)
                  .slice(0, 30)
                  .map((c) => (
                    <Pressable
                      key={c.id}
                      onPress={() => setChoisieId(c.id)}
                      className="mb-1.5 flex-row items-center justify-between rounded-xl bg-white px-3 py-2.5"
                    >
                      <Text className="text-sm font-semibold text-slate-700">
                        {c.nom} · {c.client ?? ''}
                      </Text>
                      <Text className={`text-xs ${c.source === 'sendcloud_manuel' ? 'font-bold text-amber-600' : 'text-slate-400'}`}>
                        {c.source === 'sendcloud_manuel' ? 'Sendcloud' : `${c.lignes.reduce((s, l) => s + l.quantite, 0)} art.`}
                      </Text>
                    </Pressable>
                  ))}
              </>
            )}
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
        </>
      )}
    </View>
  );
}
