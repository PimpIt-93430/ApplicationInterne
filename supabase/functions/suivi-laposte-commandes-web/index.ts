// Suivi La Poste des commandes web (retour utilisateur du 2026-12-15, migration 0155).
// Toutes les heures (cron, x-cron-secret) et à la demande (JWT d'un utilisateur connecté) : pour
// chaque commande web La Poste imprimée depuis moins de 15 jours et pas encore scannée, lit le
// suivi (API trackedItemStatus v2, 10 numéros par appel — même API que lib/laposte.ts du Hub).
// Premier vrai scan = tout événement autre que DR1 (« La Poste est prête à prendre en charge »,
// posé à la création de l'étiquette). Au premier scan : date enregistrée, et la commande passe en
// « faite » si elle était encore à faire (faite_par_laposte = true).
//
// Secrets de la fonction : LAPOSTE_CLIENT_ID, LAPOSTE_CLIENT_SECRET (mêmes valeurs que le Hub).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const TOKEN_URL = 'https://apim-gw-vente.extra.laposte.fr/token';
const SUIVI_URL = 'https://apim-gw-vente.extra.laposte.fr/trackedItemStatus/v2';
const JOURS_SUIVIS = 15;

const enTetesCors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function reponseJson(corps: unknown, status: number) {
  return new Response(JSON.stringify(corps), { status, headers: { ...enTetesCors, 'Content-Type': 'application/json' } });
}

type Evenement = { date: string; label: string; code: string };
type ReponseSuivi = { returnCode?: number; shipment?: { idShip: string; event?: Evenement[] } };

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: enTetesCors });
  if (req.method !== 'POST') return reponseJson({ error: 'Méthode non autorisée' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return reponseJson({ error: 'Non authentifié' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const cronSecret = req.headers.get('x-cron-secret');
  let autorise = false;
  if (cronSecret) {
    const { data } = await admin.rpc('get_vault_secret', { p_nom: 'cron_verifier_commandes_shopify_secret' });
    autorise = !!data && cronSecret === data;
  }
  if (!autorise) {
    const appelant = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await appelant.auth.getUser();
    if (!user) return reponseJson({ error: 'Non authentifié' }, 401);
  }

  const clientId = Deno.env.get('LAPOSTE_CLIENT_ID');
  const clientSecret = Deno.env.get('LAPOSTE_CLIENT_SECRET');
  if (!clientId || !clientSecret) return reponseJson({ error: 'Secrets LAPOSTE_CLIENT_ID / LAPOSTE_CLIENT_SECRET manquants' }, 500);

  const depuis = new Date(Date.now() - JOURS_SUIVIS * 24 * 3600 * 1000).toISOString();
  const { data: commandes, error } = await admin
    .from('commandes_web')
    .select('id, shopify_order_id, statut')
    .eq('source', 'laposte')
    .is('laposte_premier_scan_at', null)
    .gte('lot_at', depuis)
    .limit(1500);
  if (error) return reponseJson({ error: error.message }, 500);
  if (!commandes || commandes.length === 0) return reponseJson({ verifiees: 0, scannees: 0 }, 200);

  // Numéro de suivi : dernière étiquette La Poste non annulée de la commande.
  const { data: etiquettes, error: e2 } = await admin
    .from('expeditions_laposte')
    .select('commande_shopify_id, laposte_item_id, cree_le')
    .eq('statut', 'cree')
    .in('commande_shopify_id', commandes.map((c) => c.shopify_order_id))
    .order('cree_le', { ascending: true });
  if (e2) return reponseJson({ error: e2.message }, 500);
  const suiviParCommande = new Map<number, string>();
  for (const e of etiquettes ?? []) suiviParCommande.set(Number(e.commande_shopify_id), e.laposte_item_id);

  const aVerifier = commandes
    .map((c) => ({ ...c, suivi: suiviParCommande.get(Number(c.shopify_order_id)) }))
    .filter((c): c is typeof c & { suivi: string } => !!c.suivi);

  const repJeton = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  if (!repJeton.ok) return reponseJson({ error: `Jeton La Poste ${repJeton.status}` }, 502);
  const jeton = (await repJeton.json()).access_token as string;

  const maintenant = new Date().toISOString();
  let scannees = 0;
  let passeesFaites = 0;
  const erreurs: string[] = [];

  const traiterPaquet = async (paquet: typeof aVerifier) => {
    const ids = paquet.map((c) => encodeURIComponent(c.suivi)).join('%2C');
    const res = await fetch(`${SUIVI_URL}/shipments?idships=${ids}&lang=fr_FR`, {
      headers: { Authorization: `Bearer ${jeton}`, Accept: 'application/json', 'X-Forwarded-For': '90.0.0.1' },
    });
    const data = await res.json().catch(() => null);
    if (!data) {
      erreurs.push(`Suivi ${res.status}`);
      return;
    }
    const reponses: ReponseSuivi[] = Array.isArray(data) ? data : [data];
    for (let i = 0; i < paquet.length; i++) {
      const c = paquet[i];
      const evenements = reponses[i]?.shipment?.event ?? [];
      const dernier = evenements[0] ?? null; // le plus récent en premier
      const scans = evenements.filter((e) => e.code !== 'DR1').map((e) => e.date).sort();
      const maj: Record<string, unknown> = {
        suivi_verifie_at: maintenant,
        suivi_dernier_libelle: dernier?.label ?? null,
      };
      if (scans.length > 0) {
        maj.laposte_premier_scan_at = scans[0];
        scannees++;
        if (c.statut === 'a_faire') {
          maj.statut = 'faite';
          maj.faite_at = maintenant;
          maj.faite_par_laposte = true;
          passeesFaites++;
        }
      }
      const { error: e3 } = await admin.from('commandes_web').update(maj).eq('id', c.id);
      if (e3) erreurs.push(e3.message);
    }
  };

  const paquets: (typeof aVerifier)[] = [];
  for (let i = 0; i < aVerifier.length; i += 10) paquets.push(aVerifier.slice(i, i + 10));
  // 4 appels en parallèle : ~1 500 commandes tiennent dans le temps imparti.
  for (let i = 0; i < paquets.length; i += 4) {
    await Promise.all(paquets.slice(i, i + 4).map(traiterPaquet));
  }

  return reponseJson(
    { verifiees: aVerifier.length, sansEtiquette: commandes.length - aVerifier.length, scannees, passeesFaites, erreurs: erreurs.slice(0, 5) },
    200,
  );
});
