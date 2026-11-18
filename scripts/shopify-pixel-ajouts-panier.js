// Pixel personnalisé Shopify — à coller dans Shopify : Paramètres > Événements clients >
// Ajouter un pixel personnalisé. Enregistre chaque ajout au panier avec la PAGE EXACTE où le bouton
// a été cliqué, et chaque commande terminée, dans Supabase (table shopify_evenements_panier,
// migration 0138). Résultats : Hub > Gestion des produits > Ajouts au panier.
// La clé ci-dessous est la clé publique (anon) : elle ne permet que d'écrire dans cette table.
const SUPABASE_URL = 'https://vctrmckziomiutstndmn.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZjdHJtY2t6aW9taXV0c3RuZG1uIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5MDUxNDcsImV4cCI6MjA5ODQ4MTE0N30.YhYsHtQyrgyIGMAy8sXHGx0z9Q6Vft8wFtOU6waxNKw';

function envoyer(ligne) {
  fetch(SUPABASE_URL + '/rest/v1/shopify_evenements_panier', {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(ligne),
  }).catch(() => {});
}

function couper(valeur, max) {
  return valeur === undefined || valeur === null ? null : String(valeur).slice(0, max);
}

function page(event) {
  const doc = (event.context && event.context.document) || {};
  const loc = doc.location || {};
  return {
    client_id: couper(event.clientId, 100),
    page_path: couper(loc.pathname, 500),
    page_url: couper(loc.href, 1000),
    referrer: couper(doc.referrer, 1000),
  };
}

analytics.subscribe('product_added_to_cart', (event) => {
  const ligne = (event.data && event.data.cartLine) || {};
  const variante = ligne.merchandise || {};
  const produit = variante.product || {};
  envoyer(Object.assign(page(event), {
    evenement: 'ajout',
    produit_id: couper(produit.id, 50),
    produit_titre: couper(produit.title, 300),
    variante_id: couper(variante.id, 50),
    variante_titre: couper(variante.title, 300),
    sku: couper(variante.sku, 100),
    quantite: typeof ligne.quantity === 'number' ? Math.min(ligne.quantity, 1000) : null,
    prix: variante.price && variante.price.amount !== undefined ? Number(variante.price.amount) : null,
  }));
});

analytics.subscribe('checkout_completed', (event) => {
  const checkout = (event.data && event.data.checkout) || {};
  envoyer(Object.assign(page(event), {
    evenement: 'commande',
    commande_id: couper(checkout.order && checkout.order.id, 50),
    prix: checkout.totalPrice && checkout.totalPrice.amount !== undefined ? Number(checkout.totalPrice.amount) : null,
    lignes: (checkout.lineItems || []).slice(0, 100).map((li) => ({
      titre: couper(li.title, 200),
      variante: couper(li.variant && li.variant.title, 200),
      sku: couper(li.variant && li.variant.sku, 100),
      quantite: li.quantity,
    })),
  }));
});
