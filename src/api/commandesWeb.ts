import { supabase } from './supabaseClient';

/** Une ligne produit d'une commande Shopify, telle qu'envoyée par le Hub. */
export interface LigneCommandeWeb {
  titre: string;
  variante: string | null;
  sku: string | null;
  quantite: number;
  /** Photo Shopify de l'article (variante, sinon produit), envoyée par le Hub depuis le 2026-12-04 —
   * utilisée quand l'article n'a pas de pin avec photo dans le stock (packs, pin's sans SKU, clogs). */
  photo?: string | null;
  /** Champs saisis par le client (ex. « Lettres : ABC123 » sur les clogs Gang), envoyés par le Hub. */
  proprietes?: { nom: string; valeur: string }[];
}

export type SourceCommandeWeb = 'laposte' | 'sendcloud' | 'sendcloud_manuel';

export interface CommandeWeb {
  id: string;
  shopify_order_id: number;
  nom: string;
  client: string | null;
  moyen_expedition: string | null;
  source: SourceCommandeWeb;
  transporteur: string | null;
  lignes: LigneCommandeWeb[];
  lot_at: string;
  ordre: number;
  statut: 'a_faire' | 'faite';
  faite_par: string | null;
  faite_at: string | null;
  faite_par_nom: string | null;
  /** Suivi La Poste (migration 0155, fonction suivi-laposte-commandes-web, toutes les heures). */
  laposte_premier_scan_at: string | null;
  suivi_dernier_libelle: string | null;
  suivi_verifie_at: string | null;
  /** Passée en « faite » automatiquement au premier scan La Poste (personne n'a appuyé sur OK). */
  faite_par_laposte: boolean;
}

const SELECT = '*, faite_par_profil:profiles!commandes_web_faite_par_fkey(nom_complet)';

type Brut = Omit<CommandeWeb, 'faite_par_nom'> & { faite_par_profil: { nom_complet: string } | null };

function versCommandeWeb({ faite_par_profil, ...c }: Brut): CommandeWeb {
  return { ...c, lignes: c.lignes ?? [], faite_par_nom: faite_par_profil?.nom_complet ?? null };
}

/** Ordre de préparation : les étiquettes imprimées par le Hub dans l'ordre du PDF (lot par lot),
 * puis celles à faire sur Sendcloud à la main, toujours en dernier. */
export function trierFile(commandes: CommandeWeb[]): CommandeWeb[] {
  return [...commandes].sort((a, b) => {
    const manuelA = a.source === 'sendcloud_manuel' ? 1 : 0;
    const manuelB = b.source === 'sendcloud_manuel' ? 1 : 0;
    if (manuelA !== manuelB) return manuelA - manuelB;
    if (a.lot_at !== b.lot_at) return a.lot_at < b.lot_at ? -1 : 1;
    return a.ordre - b.ordre;
  });
}

/** File "à faire" + commandes faites depuis 7 jours (historique : qui, quand). */
export async function fetchCommandesWeb(): Promise<{ aFaire: CommandeWeb[]; faites: CommandeWeb[] }> {
  // Libère d'abord les commandes « à faire sur Sendcloud » dont l'étiquette vient d'être imprimée
  // (suivi remonté sur Shopify) — sans bloquer la file si la vérification échoue ou traîne.
  await Promise.race([
    supabase.functions.invoke('suivi-commandes-web', { body: {} }).catch(() => null),
    new Promise((r) => setTimeout(r, 6000)),
  ]);
  const depuis = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const [aFaire, faites] = await Promise.all([
    supabase.from('commandes_web').select(SELECT).eq('statut', 'a_faire').eq('en_attente_suivi', false),
    supabase
      .from('commandes_web')
      .select(SELECT)
      .eq('statut', 'faite')
      .gte('faite_at', depuis)
      .order('faite_at', { ascending: false })
      .limit(300),
  ]);
  if (aFaire.error) throw aFaire.error;
  if (faites.error) throw faites.error;
  return {
    aFaire: trierFile((aFaire.data as unknown as Brut[]).map(versCommandeWeb)),
    faites: (faites.data as unknown as Brut[]).map(versCommandeWeb),
  };
}

/** Marque la commande comme faite — seulement si elle est encore "à faire" : si un collègue l'a
 * validée entre-temps, renvoie null (rien n'est écrasé). */
export async function marquerCommandeWebFaite(id: string, profileId: string): Promise<CommandeWeb | null> {
  const { data, error } = await supabase
    .from('commandes_web')
    .update({ statut: 'faite', faite_par: profileId, faite_at: new Date().toISOString() })
    .eq('id', id)
    .eq('statut', 'a_faire')
    .select(SELECT);
  if (error) throw error;
  const ligne = (data as unknown as Brut[] | null)?.[0];
  return ligne ? versCommandeWeb(ligne) : null;
}

/** Remet une commande "à faire" (validée par erreur). */
export async function remettreCommandeWebAFaire(id: string): Promise<void> {
  const { data, error } = await supabase
    .from('commandes_web')
    .update({ statut: 'a_faire', faite_par: null, faite_at: null, faite_par_laposte: false })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Modification refusée (droits insuffisants).");
}

/** Jours après l'impression au-delà desquels un colis La Poste jamais scanné ressort en alerte
 * (retour utilisateur du 2026-12-15). */
export const JOURS_SANS_SCAN = 4;

/** Colis La Poste imprimés il y a plus de JOURS_SANS_SCAN jours (et moins de 15 : au-delà, le suivi
 * n'est plus relu) dont La Poste n'a enregistré aucun scan. Seulement les commandes dont le suivi a
 * déjà été vérifié au moins une fois, pour ne pas alerter sur l'historique d'avant le suivi. */
export async function fetchCommandesNonScannees(): Promise<CommandeWeb[]> {
  const maintenant = Date.now();
  const jour = 24 * 3600 * 1000;
  const { data, error } = await supabase
    .from('commandes_web')
    .select(SELECT)
    .eq('source', 'laposte')
    .is('laposte_premier_scan_at', null)
    .not('suivi_verifie_at', 'is', null)
    .lt('lot_at', new Date(maintenant - JOURS_SANS_SCAN * jour).toISOString())
    .gte('lot_at', new Date(maintenant - 15 * jour).toISOString())
    .order('lot_at', { ascending: true });
  if (error) throw error;
  return (data as unknown as Brut[]).map(versCommandeWeb);
}

export interface CommandeShopifyNonTraitee {
  shopify_id: number;
  nom: string;
  cree_le: string;
  client: string | null;
}

/** Commandes Shopify pas encore expédiées (cache du Hub, cf. hub_commandes_shopify_cache, mis à
 * jour à chaque ouverture de la page Commandes Shopify du Hub) et pas encore imprimées pour l'appli
 * — sert au tableau d'alertes. */
export async function fetchCommandesShopifyNonTraitees(): Promise<CommandeShopifyNonTraitee[]> {
  const [cache, envoyees] = await Promise.all([
    supabase
      .from('hub_commandes_shopify_cache')
      .select('shopify_id, nom, cree_le, client')
      .in('statut_expedition', ['a_creer', 'partielle'])
      .order('cree_le', { ascending: true }),
    supabase.from('commandes_web').select('shopify_order_id'),
  ]);
  if (cache.error) throw cache.error;
  if (envoyees.error) throw envoyees.error;
  const dejaEnvoyees = new Set((envoyees.data ?? []).map((e) => Number(e.shopify_order_id)));
  return ((cache.data ?? []) as CommandeShopifyNonTraitee[]).filter((c) => !dejaEnvoyees.has(Number(c.shopify_id)));
}
