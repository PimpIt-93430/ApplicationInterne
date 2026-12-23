import { useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';

import { EnteteMenu } from '@/components/nav/EnteteMenu';
import { useCaJourShopify } from '@/hooks/useCaJour';
import { usePopUps } from '@/hooks/usePopUps';
import { useSumupEmailsPopUp } from '@/hooks/useSumupEmailsPopUp';
import { useVentesEspecesPeriode } from '@/hooks/useVentesEspeces';
import { useVentesSumupPeriode } from '@/hooks/useVentesSumup';

function formatMontant(n: number): string {
  return n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
}

function debutJour(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function finJour(): Date {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
}

function Carte({
  titre,
  valeur,
  couleurFond,
  couleurTexte,
  grande,
}: {
  titre: string;
  valeur: string;
  couleurFond: string;
  couleurTexte: string;
  grande?: boolean;
}) {
  return (
    <View
      style={{ backgroundColor: couleurFond, borderRadius: 20, padding: grande ? 24 : 18, flexGrow: 1, minWidth: grande ? '100%' : 150 }}
    >
      <Text style={{ fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, color: couleurTexte, opacity: 0.8 }}>
        {titre}
      </Text>
      <Text style={{ marginTop: 6, fontSize: grande ? 34 : 22, fontWeight: '800', color: couleurTexte }}>{valeur}</Text>
    </View>
  );
}

/** Contenu de "CA du jour" (cartes uniquement, sans en-tête ni ScrollView) — extrait de
 * `CaJourEcran` pour pouvoir être réutilisé tel quel en tête de l'onglet "Ventes" mobile (cf.
 * retour utilisateur du 2026-09-15 : "sur téléphone j'aimerais qu'il soit quelque part d'autre...
 * dans ventes on arrive sur ça et après on peut aller sur le pop up qu'on veut", la vue
 * d'atterrissage dédiée `/(app)/admin/ca-jour` restant par ailleurs l'écran web). Quand
 * `onChoisirPopUp` est fourni, chaque carte pop-up devient cliquable (utilisé par VentesEcran pour
 * présélectionner le pop-up visé dans le sélecteur juste en dessous). */
export function CaJourContenu({
  onChoisirPopUp,
  avecSite = true,
}: {
  onChoisirPopUp?: (popUpId: string, popUpNom: string) => void;
  /** false pour un non-admin avec le droit "voir les chiffres de tous les pop-ups" : pop-ups
   * seulement, sans le CA du site (réservé aux admins). */
  avecSite?: boolean;
}) {
  const debut = useMemo(() => debutJour(), []);
  const fin = useMemo(() => finJour(), []);
  // Hier à la même heure (cf. demande du 2026-12-23) : de minuit hier jusqu'à maintenant − 24 h.
  const debutHier = useMemo(() => new Date(debut.getTime() - 24 * 60 * 60 * 1000), [debut]);
  const finHier = useMemo(() => new Date(Date.now() - 24 * 60 * 60 * 1000), []);

  const { data: ventesSumup, isLoading: chargementSumup } = useVentesSumupPeriode(debut.toISOString(), fin.toISOString());
  const { data: ventesEspeces, isLoading: chargementEspeces } = useVentesEspecesPeriode(debut.toISOString(), fin.toISOString());
  const { data: popUps, isLoading: chargementPopUps } = usePopUps();
  const { data: emailsSumUp } = useSumupEmailsPopUp();
  const { data: ventesSumupHier } = useVentesSumupPeriode(debutHier.toISOString(), finHier.toISOString());
  const { data: ventesEspecesHier } = useVentesEspecesPeriode(debutHier.toISOString(), finHier.toISOString());
  const { data: caSite, isLoading: chargementSite, isError: erreurSite, error: erreurSiteDetail } = useCaJourShopify(avecSite);

  const chargement = chargementSumup || chargementEspeces || chargementPopUps;

  const { chiffresParPopUp, sumupHorsPopUp, caPopUps } = useMemo(() => {
    const popUpIdParEmail = new Map((emailsSumUp ?? []).map((e) => [e.email, e.pop_up_id]));
    const sumupParPopUp = new Map<string, number>();
    let sumupHorsPopUp = 0;
    for (const v of ventesSumup ?? []) {
      if (v.statut !== 'SUCCESSFUL') continue;
      const popUpId = v.sumup_email ? popUpIdParEmail.get(v.sumup_email) : undefined;
      if (popUpId) sumupParPopUp.set(popUpId, (sumupParPopUp.get(popUpId) ?? 0) + v.montant);
      else sumupHorsPopUp += v.montant;
    }
    const especesParPopUp = new Map<string, number>();
    for (const v of ventesEspeces ?? []) {
      if (v.statut !== 'confirmee') continue;
      especesParPopUp.set(v.pop_up_id, (especesParPopUp.get(v.pop_up_id) ?? 0) + v.montant);
    }
    const chiffresParPopUp = (popUps ?? [])
      .filter((p) => !p.est_local)
      .map((p) => ({ id: p.id, nom: p.nom, sumup: sumupParPopUp.get(p.id) ?? 0, appli: especesParPopUp.get(p.id) ?? 0 }))
      .filter((p) => p.sumup > 0 || p.appli > 0);
    const caPopUps = chiffresParPopUp.reduce((s, p) => s + p.sumup + p.appli, 0) + sumupHorsPopUp;
    return { chiffresParPopUp, sumupHorsPopUp, caPopUps };
  }, [ventesSumup, ventesEspeces, popUps, emailsSumUp]);

  const caSiteTotal = avecSite ? (caSite?.shopify ?? 0) + (caSite?.tiktok ?? 0) : 0;
  const caGlobal = caPopUps + caSiteTotal;

  // Même périmètre qu'aujourd'hui (paiements SumUp réussis + espèces confirmées des pop-ups, SumUp
  // hors pop-up compris, + site), mais sur hier de minuit à la même heure.
  const caGlobalHier = useMemo(() => {
    if (!ventesSumupHier || !ventesEspecesHier) return null;
    const popUpsIds = new Set((popUps ?? []).filter((p) => !p.est_local).map((p) => p.id));
    const popUpIdParEmail = new Map((emailsSumUp ?? []).map((e) => [e.email, e.pop_up_id]));
    const sumup = ventesSumupHier
      .filter((v) => {
        if (v.statut !== 'SUCCESSFUL') return false;
        const popUpId = v.sumup_email ? popUpIdParEmail.get(v.sumup_email) : undefined;
        return !popUpId || popUpsIds.has(popUpId);
      })
      .reduce((s, v) => s + v.montant, 0);
    const especes = ventesEspecesHier
      .filter((v) => v.statut === 'confirmee' && popUpsIds.has(v.pop_up_id))
      .reduce((s, v) => s + v.montant, 0);
    const site = avecSite ? (caSite?.hier ? caSite.hier.shopify + caSite.hier.tiktok : null) : 0;
    if (site === null) return null;
    return sumup + especes + site;
  }, [ventesSumupHier, ventesEspecesHier, popUps, emailsSumUp, caSite, avecSite]);
  const ecartHier = caGlobalHier !== null && caGlobalHier > 0 ? ((caGlobal - caGlobalHier) / caGlobalHier) * 100 : null;
  const heureActuelle = useMemo(() => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), []);

  if (chargement) {
    return <ActivityIndicator size="large" color="#6366F1" style={{ marginTop: 40 }} />;
  }

  return (
    <>
      <Carte
        titre={avecSite ? 'CA global de la journée' : 'CA des pop-ups de la journée'}
        valeur={formatMontant(caGlobal)}
        couleurFond="#ECFDF5"
        couleurTexte="#065F46"
        grande
      />
      {avecSite && (
        <View style={{ backgroundColor: 'white', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: '#64748B' }}>Hier à la même heure ({heureActuelle})</Text>
          {caGlobalHier === null && erreurSite ? (
            <Text style={{ fontSize: 13, color: '#94A3B8' }}>indisponible</Text>
          ) : caGlobalHier === null ? (
            <ActivityIndicator size="small" color="#94A3B8" />
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>{formatMontant(caGlobalHier)}</Text>
              {ecartHier !== null && (
                <Text style={{ fontSize: 13, fontWeight: '800', color: ecartHier >= 0 ? '#059669' : '#DC2626' }}>
                  {ecartHier >= 0 ? '+' : ''}
                  {ecartHier.toFixed(0)} %
                </Text>
              )}
            </View>
          )}
        </View>
      )}

      <Text style={{ fontSize: 12, fontWeight: '700', textTransform: 'uppercase', color: '#94A3B8', marginTop: 4 }}>
        Par pop-up{onChoisirPopUp ? ' (touchez pour y aller)' : ''}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {chiffresParPopUp.map((p) => {
          const carte = (
            <View style={{ backgroundColor: 'white', borderRadius: 18, padding: 16, flexGrow: 1, minWidth: 160, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 6, elevation: 1 }}>
              <Text style={{ fontSize: 11, fontWeight: '700', textTransform: 'uppercase', color: '#94A3B8' }} numberOfLines={1}>
                {p.nom}
              </Text>
              <View style={{ flexDirection: 'row', gap: 16, marginTop: 8 }}>
                <View>
                  <Text style={{ fontSize: 10, fontWeight: '700', textTransform: 'uppercase', color: '#94A3B8' }}>SumUp</Text>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: '#0F172A' }}>{formatMontant(p.sumup)}</Text>
                </View>
                <View>
                  <Text style={{ fontSize: 10, fontWeight: '700', textTransform: 'uppercase', color: '#94A3B8' }}>Appli</Text>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: '#0F172A' }}>{formatMontant(p.appli)}</Text>
                </View>
              </View>
            </View>
          );
          return onChoisirPopUp ? (
            <Pressable key={p.id} onPress={() => onChoisirPopUp(p.id, p.nom)} style={{ flexGrow: 1, minWidth: 160 }}>
              {carte}
            </Pressable>
          ) : (
            <View key={p.id} style={{ flexGrow: 1, minWidth: 160 }}>
              {carte}
            </View>
          );
        })}
        {chiffresParPopUp.length === 0 && (
          <View style={{ backgroundColor: 'white', borderRadius: 18, padding: 16, flexGrow: 1 }}>
            <Text style={{ fontSize: 13, color: '#94A3B8' }}>Aucune vente pop-up aujourd&apos;hui.</Text>
          </View>
        )}
      </View>

      {avecSite && (
        <Text style={{ fontSize: 12, fontWeight: '700', textTransform: 'uppercase', color: '#94A3B8', marginTop: 8 }}>
          Sur le site
        </Text>
      )}
      {!avecSite ? null : chargementSite ? (
        <ActivityIndicator color="#0EA5E9" />
      ) : erreurSite ? (
        <View style={{ backgroundColor: '#FEF2F2', borderRadius: 16, padding: 14 }}>
          <Text style={{ fontSize: 13, fontWeight: '700', color: '#B91C1C' }}>
            Chiffres du site indisponibles : {erreurSiteDetail instanceof Error ? erreurSiteDetail.message : 'erreur inconnue'}
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          <Carte titre="Shopify" valeur={formatMontant(caSite?.shopify ?? 0)} couleurFond="#F0F9FF" couleurTexte="#0C4A6E" />
          <Carte titre="TikTok Shop" valeur={formatMontant(caSite?.tiktok ?? 0)} couleurFond="#F5F3FF" couleurTexte="#4C1D95" />
        </View>
      )}

      {sumupHorsPopUp > 0 && (
        <Carte titre="SumUp hors pop-up" valeur={formatMontant(sumupHorsPopUp)} couleurFond="#FFFBEB" couleurTexte="#92400E" />
      )}
    </>
  );
}

/** "CA du jour" — vue d'atterrissage web des admins (cf. retour utilisateur du 2026-09-15 : "une
 * vue avec le CA global de la journée, le CA par pop up et sur le site"). Sur mobile, ce même
 * contenu (`CaJourContenu`) est désormais plutôt affiché en tête de l'onglet "Ventes" (barre du
 * bas), cet écran dédié restant accessible via le tiroir/lien "CA du jour". */
export function CaJourEcran() {
  return (
    <View style={{ flex: 1, backgroundColor: '#F8FAFC' }}>
      <EnteteMenu titre="CA du jour" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60, gap: 16 }}>
        <CaJourContenu />
      </ScrollView>
    </View>
  );
}
