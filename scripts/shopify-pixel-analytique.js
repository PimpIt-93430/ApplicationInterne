// Pixel d'analyse complet Pimp It — à coller dans Shopify : Paramètres > Événements clients >
// Ajouter un pixel personnalisé (remplace le pixel "Ajouts panier" s'il existe déjà).
// Enregistre tous les événements standard (pages, produits, collections, recherches, panier,
// chaque étape du paiement, commandes, erreurs affichées au paiement) avec la session, la source
// d'acquisition (UTM, identifiants de clic des pubs, navigateurs intégrés TikTok/Instagram…),
// l'appareil et la page exacte. Aucune donnée personnelle (ni nom, ni e-mail, ni adresse : pays
// seulement). Destination : Supabase, table shopify_evenements (migration 0139).
// Résultats : Hub > Gestion des produits > Statistiques site.
// La clé ci-dessous est la clé publique (anon) : elle ne permet que d'écrire dans cette table.
const SUPABASE_URL = 'https://vctrmckziomiutstndmn.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZjdHJtY2t6aW9taXV0c3RuZG1uIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5MDUxNDcsImV4cCI6MjA5ODQ4MTE0N30.YhYsHtQyrgyIGMAy8sXHGx0z9Q6Vft8wFtOU6waxNKw';
const DUREE_SESSION_MS = 30 * 60 * 1000;
const CLE_SESSION = 'pimpit_session_v1';

// ---------- Utilitaires ----------
function couper(v, max) {
  return v === undefined || v === null || v === '' ? null : String(v).slice(0, max);
}
function nombre(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function montant(m) {
  return m && m.amount !== undefined ? nombre(m.amount) : null;
}
function hote(url) {
  try {
    return new URL(url).hostname.replace(/^(www|m|l|lm|mobile)\./, '');
  } catch (e) {
    return null;
  }
}
// Regroupe les URL à jeton (paiement, statut de commande) sous un seul chemin lisible.
function cheminPropre(chemin) {
  if (!chemin) return null;
  return chemin
    .replace(/\/checkouts\/.*$/, '/checkouts')
    .replace(/\/orders\/[^/]+.*$/, '/orders')
    .replace(/\/account\/.*$/, '/account')
    .slice(0, 500);
}

// ---------- Appareil ----------
function navigateurIntegre(ua) {
  if (/musical_ly|Bytedance|TikTok|trill/i.test(ua)) return 'tiktok';
  if (/Instagram/i.test(ua)) return 'instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'facebook';
  if (/Snapchat/i.test(ua)) return 'snapchat';
  if (/Pinterest/i.test(ua)) return 'pinterest';
  return null;
}
function appareil(event) {
  const nav = (event.context && event.context.navigator) || {};
  const win = (event.context && event.context.window) || {};
  const ua = nav.userAgent || '';
  const integre = navigateurIntegre(ua);
  const type = /iPad|Tablet/i.test(ua) ? 'tablette' : /Mobi|iPhone|Android/i.test(ua) ? 'mobile' : 'ordinateur';
  const os = /iPhone|iPad|iPod/i.test(ua)
    ? 'iOS'
    : /Android/i.test(ua)
      ? 'Android'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X/i.test(ua)
          ? 'macOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Autre';
  let navigateur = 'Autre';
  if (integre) navigateur = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', snapchat: 'Snapchat', pinterest: 'Pinterest' }[integre] + ' (intégré)';
  else if (/Edg\//.test(ua)) navigateur = 'Edge';
  else if (/SamsungBrowser/.test(ua)) navigateur = 'Samsung';
  else if (/CriOS|Chrome\//.test(ua)) navigateur = 'Chrome';
  else if (/FxiOS|Firefox\//.test(ua)) navigateur = 'Firefox';
  else if (/Safari\//.test(ua)) navigateur = 'Safari';
  return {
    appareil: type,
    os: os,
    navigateur: navigateur,
    largeur_ecran: nombre((win.screen && win.screen.width) || win.innerWidth),
    langue: couper(nav.language, 20),
    integre: integre,
  };
}

// ---------- Attribution (source / medium / campagne) ----------
const MOTEURS = { google: 'google', bing: 'bing', yahoo: 'yahoo', duckduckgo: 'duckduckgo', ecosia: 'ecosia', qwant: 'qwant', yandex: 'yandex', baidu: 'baidu' };
const RESEAUX = { facebook: 'facebook', instagram: 'instagram', tiktok: 'tiktok', snapchat: 'snapchat', pinterest: 'pinterest', youtube: 'youtube', twitter: 'twitter', 'x.com': 'twitter', 't.co': 'twitter', linkedin: 'linkedin', reddit: 'reddit', whatsapp: 'whatsapp' };
const IA = { chatgpt: 'chatgpt', openai: 'chatgpt', perplexity: 'perplexity', gemini: 'gemini', copilot: 'copilot', claude: 'claude' };
const ALIAS = { ig: 'instagram', fb: 'facebook', tt: 'tiktok', tiktokads: 'tiktok', sc: 'snapchat', meta: 'facebook' };
const NOMS_RESEAUX = Object.keys(RESEAUX).map((k) => RESEAUX[k]);
const NOMS_IA = Object.keys(IA).map((k) => IA[k]);

function chercher(table, domaine) {
  for (const cle in table) if (domaine.indexOf(cle) !== -1) return table[cle];
  return null;
}
function attribution(event, infosAppareil) {
  const doc = (event.context && event.context.document) || {};
  const loc = doc.location || {};
  const p = new URLSearchParams(loc.search || '');
  const monHote = hote(loc.href || '');
  const ref = hote(doc.referrer || '');
  const refExterne = ref && ref !== monHote && !/shopify|myshopify|shop\.app|paypal|stripe|klarna|alma/.test(ref) ? ref : null;

  let clic = null;
  let plateformeClic = null;
  if (p.get('fbclid')) {
    clic = 'fbclid';
    plateformeClic = 'facebook';
  } else if (p.get('ttclid')) {
    clic = 'ttclid';
    plateformeClic = 'tiktok';
  } else if (p.get('gclid') || p.get('gbraid') || p.get('wbraid')) {
    clic = 'gclid';
    plateformeClic = 'google';
  } else if (p.get('ScCid') || p.get('sccid')) {
    clic = 'sccid';
    plateformeClic = 'snapchat';
  } else if (p.get('msclkid')) {
    clic = 'msclkid';
    plateformeClic = 'bing';
  } else if (p.get('epik')) {
    clic = 'epik';
    plateformeClic = 'pinterest';
  }

  const utmSource = (p.get('utm_source') || '').toLowerCase().trim();
  const utmMedium = (p.get('utm_medium') || '').toLowerCase().trim();
  let source = utmSource ? ALIAS[utmSource] || utmSource : null;
  let medium = utmMedium || null;

  if (!source && plateformeClic) source = plateformeClic;
  if (!source && refExterne) source = chercher(MOTEURS, refExterne) || chercher(RESEAUX, refExterne) || chercher(IA, refExterne) || refExterne;
  if (!source && infosAppareil.integre) source = infosAppareil.integre;
  if (!source) source = 'direct';

  if (!medium) {
    if (clic) medium = 'payant';
    else if (MOTEURS[source]) medium = 'recherche';
    else if (NOMS_RESEAUX.indexOf(source) !== -1 || infosAppareil.integre) medium = 'social';
    else if (NOMS_IA.indexOf(source) !== -1) medium = 'ia';
    else if (source === 'direct') medium = 'direct';
    else medium = 'referent';
  } else if (/cpc|ppc|paid|ads/.test(medium)) {
    medium = 'payant';
  }

  return {
    source: couper(source, 100),
    medium: couper(medium, 100),
    campagne: couper(p.get('utm_campaign') || p.get('campaign_id') || p.get('ad_id'), 200),
    contenu: couper(p.get('utm_content'), 200),
    terme: couper(p.get('utm_term'), 200),
    click_id: clic,
    page_entree: cheminPropre(loc.pathname),
    referrer: couper(refExterne, 500),
    aUtm: !!(utmSource || clic),
  };
}

// ---------- Session (30 min d'inactivité, ou nouvelle campagne = nouvelle session) ----------
let file = Promise.resolve();
function nouvelId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
async function lireSession(event, infosAppareil) {
  const maintenant = Date.now();
  let session = null;
  try {
    const brut = await browser.localStorage.getItem(CLE_SESSION);
    session = brut ? JSON.parse(brut) : null;
  } catch (e) {
    session = null;
  }
  const attr = attribution(event, infosAppareil);
  let nouvelle = false;
  if (!session || maintenant - session.dernier > DUREE_SESSION_MS || (attr.aUtm && event.name === 'page_viewed')) {
    session = { id: nouvelId(), attr: attr };
    nouvelle = true;
  }
  session.dernier = maintenant;
  try {
    await browser.localStorage.setItem(CLE_SESSION, JSON.stringify(session));
  } catch (e) {
    /* stockage indisponible : session limitée à cet événement */
  }
  return { id: session.id, attr: session.attr, nouvelle: nouvelle };
}

// ---------- Envoi ----------
function envoyer(ligne) {
  const options = {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(ligne),
  };
  try {
    fetch(SUPABASE_URL + '/rest/v1/shopify_evenements', Object.assign({ keepalive: true }, options)).catch(() => {});
  } catch (e) {
    fetch(SUPABASE_URL + '/rest/v1/shopify_evenements', options).catch(() => {});
  }
}

// ---------- Détails propres à chaque événement ----------
function variante(v) {
  v = v || {};
  const p = v.product || {};
  return {
    produit_id: couper(p.id, 60),
    produit_titre: couper(p.title, 300),
    variante_id: couper(v.id, 60),
    variante_titre: couper(v.title, 300),
    sku: couper(v.sku, 100),
    type_produit: couper(p.type, 100),
  };
}
function lignesCheckout(checkout) {
  return (checkout.lineItems || []).slice(0, 100).map((li) => ({
    titre: couper((li.variant && li.variant.product && li.variant.product.title) || li.title, 200),
    variante: couper(li.variant && li.variant.title, 200),
    sku: couper(li.variant && li.variant.sku, 100),
    quantite: li.quantity,
    prix: li.variant ? montant(li.variant.price) : null,
  }));
}
function livraison(checkout) {
  const d = checkout.delivery && checkout.delivery.selectedDeliveryOptions && checkout.delivery.selectedDeliveryOptions[0];
  return couper((d && d.title) || (checkout.shippingLine && checkout.shippingLine.title), 150);
}
function details(event) {
  const d = event.data || {};
  switch (event.name) {
    case 'product_viewed': {
      const v = d.productVariant || {};
      return Object.assign(variante(v), { valeur: montant(v.price), devise: couper(v.price && v.price.currencyCode, 10) });
    }
    case 'collection_viewed':
      return { donnees: { collection: couper(d.collection && d.collection.title, 200), nb_produits: ((d.collection && d.collection.productVariants) || []).length } };
    case 'search_submitted':
      return { recherche: couper(d.searchResult && d.searchResult.query, 200), donnees: { nb_resultats: ((d.searchResult && d.searchResult.productVariants) || []).length } };
    case 'product_added_to_cart':
    case 'product_removed_from_cart': {
      const ligne = d.cartLine || {};
      return Object.assign(variante(ligne.merchandise), {
        quantite: typeof ligne.quantity === 'number' ? Math.min(ligne.quantity, 1000) : null,
        valeur: montant(ligne.cost && ligne.cost.totalAmount),
        devise: couper(ligne.cost && ligne.cost.totalAmount && ligne.cost.totalAmount.currencyCode, 10),
      });
    }
    case 'cart_viewed': {
      const panier = d.cart || {};
      return { quantite: nombre(panier.totalQuantity), valeur: montant(panier.cost && panier.cost.totalAmount), donnees: { nb_lignes: (panier.lines || []).length } };
    }
    case 'checkout_started':
    case 'checkout_contact_info_submitted':
    case 'checkout_address_info_submitted':
    case 'checkout_shipping_info_submitted':
    case 'payment_info_submitted':
    case 'checkout_completed': {
      const c = d.checkout || {};
      const lignes = lignesCheckout(c);
      const base = {
        valeur: montant(c.totalPrice),
        devise: couper(c.currencyCode, 10),
        quantite: Math.min(lignes.reduce((s, l) => s + (l.quantite || 0), 0), 1000),
        pays: couper(c.shippingAddress && c.shippingAddress.countryCode, 10),
      };
      if (event.name === 'checkout_shipping_info_submitted') {
        base.donnees = { livraison: livraison(c), frais_livraison: montant(c.shippingLine && c.shippingLine.price) };
      }
      if (event.name === 'checkout_completed') {
        const remises = c.discountApplications || [];
        base.commande_id = couper(c.order && c.order.id, 60);
        base.donnees = {
          lignes: lignes,
          codes: remises.filter((a) => a.type === 'DISCOUNT_CODE').map((a) => couper(a.title, 80)),
          sous_total: montant(c.subtotalPrice),
          frais_livraison: montant(c.shippingLine && c.shippingLine.price),
          taxes: montant(c.totalTax),
          livraison: livraison(c),
          paiement: couper(c.transactions && c.transactions[0] && c.transactions[0].gateway, 80),
          nouveau_client: c.order && c.order.customer && typeof c.order.customer.isFirstOrder === 'boolean' ? c.order.customer.isFirstOrder : null,
        };
      }
      return base;
    }
    case 'alert_displayed':
      return { donnees: { message: couper(d.alert && d.alert.message, 300), cible: couper(d.alert && d.alert.target, 100), type: couper(d.alert && d.alert.type, 50) } };
    default:
      return {};
  }
}

// ---------- Abonnements ----------


function traiter(event) {
  file = file
    .then(async () => {
      const infosAppareil = appareil(event);
      const session = await lireSession(event, infosAppareil);
      const doc = (event.context && event.context.document) || {};
      const loc = doc.location || {};
      const attr = session.attr || {};
      envoyer(
        Object.assign(
          {
            evenement: event.name,
            horodatage: event.timestamp || new Date().toISOString(),
            session_id: session.id,
            client_id: couper(event.clientId, 100),
            nouvelle_session: session.nouvelle,
            page_path: cheminPropre(loc.pathname),
            page_titre: couper(doc.title, 300),
            source: attr.source || null,
            medium: attr.medium || null,
            campagne: attr.campagne || null,
            contenu: attr.contenu || null,
            terme: attr.terme || null,
            click_id: attr.click_id || null,
            page_entree: attr.page_entree || null,
            referrer: attr.referrer || null,
            appareil: infosAppareil.appareil,
            os: infosAppareil.os,
            navigateur: infosAppareil.navigateur,
            largeur_ecran: infosAppareil.largeur_ecran,
            langue: infosAppareil.langue,
          },
          details(event),
        ),
      );
    })
    .catch(() => {});
}

// Abonnements écrits un par un : Shopify ne détecte que les appels analytics.subscribe("nom", …) littéraux.
analytics.subscribe('page_viewed', (event) => traiter(event));
analytics.subscribe('product_viewed', (event) => traiter(event));
analytics.subscribe('collection_viewed', (event) => traiter(event));
analytics.subscribe('search_submitted', (event) => traiter(event));
analytics.subscribe('product_added_to_cart', (event) => traiter(event));
analytics.subscribe('product_removed_from_cart', (event) => traiter(event));
analytics.subscribe('cart_viewed', (event) => traiter(event));
analytics.subscribe('checkout_started', (event) => traiter(event));
analytics.subscribe('checkout_contact_info_submitted', (event) => traiter(event));
analytics.subscribe('checkout_address_info_submitted', (event) => traiter(event));
analytics.subscribe('checkout_shipping_info_submitted', (event) => traiter(event));
analytics.subscribe('payment_info_submitted', (event) => traiter(event));
analytics.subscribe('checkout_completed', (event) => traiter(event));
analytics.subscribe('alert_displayed', (event) => traiter(event));
