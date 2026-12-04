// Commandes web "à faire sur Sendcloud" (retour utilisateur du 2026-12-04, migration 0142) : le Hub
// les met dans la file de l'appli avec en_attente_suivi = true ; elles n'y apparaissent qu'une fois
// l'étiquette imprimée sur Sendcloud, c.-à-d. dès que Sendcloud a remonté un numéro de suivi sur la
// commande Shopify. Cette fonction regarde chaque commande en attente sur Shopify et la libère dès
// qu'un suivi existe. Appelée par le cron (toutes les 2 min, x-cron-secret) et par l'appli à chaque
// rafraîchissement de la file (JWT de l'utilisateur).
//
// Identifiants Shopify lus depuis Vault (mêmes secrets que verifier-commandes-shopify).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const enTetesCors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function reponseJson(corps: unknown, status: number) {
  return new Response(JSON.stringify(corps), { status, headers: { ...enTetesCors, 'Content-Type': 'application/json' } });
}

const API_VERSION = '2024-01';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: enTetesCors });
  if (req.method !== 'POST') return reponseJson({ error: 'Méthode non autorisée' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return reponseJson({ error: 'Non authentifié' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const cronSecret = req.headers.get('x-cron-secret');
  let autorise = false;
  if (cronSecret) {
    const { data } = await admin.rpc('get_vault_secret', { p_nom: 'cron_verifier_commandes_shopify_secret' });
    autorise = !!data && cronSecret === data;
  }
  if (!autorise) {
    const appelant = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await appelant.auth.getUser();
    if (!user) return reponseJson({ error: 'Non authentifié' }, 401);
  }

  const { data: enAttente, error } = await admin
    .from('commandes_web')
    .select('id, shopify_order_id')
    .eq('en_attente_suivi', true)
    .eq('statut', 'a_faire');
  if (error) return reponseJson({ error: error.message }, 500);
  if (!enAttente || enAttente.length === 0) return reponseJson({ enAttente: 0, liberees: 0 }, 200);

  const secret = async (nom: string): Promise<string> => {
    const { data } = await admin.rpc('get_vault_secret', { p_nom: nom });
    if (!data) throw new Error(`Secret Vault manquant : ${nom}`);
    return data as string;
  };

  try {
    const store = await secret('shopify_store');
    const [clientId, clientSecret] = await Promise.all([secret('shopify_client_id'), secret('shopify_client_secret')]);
    const repAuth = await fetch(`https://${store}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
    });
    if (!repAuth.ok) throw new Error(`Auth Shopify ${repAuth.status}`);
    const token = (await repAuth.json()).access_token as string;

    let liberees = 0;
    // Par paquets de 50 ids (limite de l'endpoint orders.json?ids=).
    for (let i = 0; i < enAttente.length; i += 50) {
      const paquet = enAttente.slice(i, i + 50);
      const ids = paquet.map((c) => c.shopify_order_id).join(',');
      const res = await fetch(
        `https://${store}/admin/api/${API_VERSION}/orders.json?status=any&ids=${ids}&fields=id,fulfillments&limit=250`,
        { headers: { 'X-Shopify-Access-Token': token } },
      );
      if (!res.ok) throw new Error(`Shopify API ${res.status} : ${await res.text()}`);
      const { orders } = await res.json();
      for (const o of orders ?? []) {
        const suivi = ((o.fulfillments ?? []) as Record<string, any>[])
          .filter((f) => f.status !== 'cancelled' && f.tracking_number)
          .pop();
        if (!suivi) continue;
        const ligne = paquet.find((c) => Number(c.shopify_order_id) === Number(o.id));
        if (!ligne) continue;
        const { error: e } = await admin
          .from('commandes_web')
          .update({
            en_attente_suivi: false,
            lot_at: new Date().toISOString(),
            transporteur: suivi.tracking_company ? `Sendcloud — ${suivi.tracking_company}` : 'Sendcloud',
          })
          .eq('id', ligne.id)
          .eq('en_attente_suivi', true);
        if (!e) liberees++;
      }
    }
    return reponseJson({ enAttente: enAttente.length, liberees }, 200);
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Erreur inconnue';
    console.error('suivi-commandes-web :', message);
    return reponseJson({ error: message }, 502);
  }
});
