import { supabase } from './supabaseClient';
import { TYPES_CONSOMMABLES } from './consommables';
import type { CategorieProduit } from '@/types/database.types';

/** Suivi des commandes pop-up (retour utilisateur du 2026-12-16, migration 0159) : rupture
 * signalée par le local, réception déclarée ligne par ligne par le pop-up, historique avec qui a
 * préparé. Trois familles de commandes, mêmes règles. */
export type TypeCommande = 'pins' | 'produits' | 'consommables';

const TABLE_LIGNES: Record<TypeCommande, string> = {
  pins: 'commande_lignes',
  produits: 'commande_produits_lignes',
  consommables: 'commande_consommables_lignes',
};

/** Le local marque une ligne en rupture (ou l'enlève). Une ligne en rupture n'est plus « faite ». */
export async function basculerRuptureLigne(type: TypeCommande, ligneId: string, rupture: boolean): Promise<void> {
  const changements: Record<string, unknown> = { rupture };
  if (type !== 'consommables' && rupture) changements.fait = false;
  if (type === 'pins') changements.updated_at = new Date().toISOString();
  // .select() : une écriture refusée par RLS ne renvoie pas d'erreur, seulement 0 ligne.
  const { data, error } = await supabase.from(TABLE_LIGNES[type]).update(changements).eq('id', ligneId).select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error("Impossible d'enregistrer la rupture (commande déjà validée ?)");
}

/** Le pop-up déclare ce qu'il a reçu et clôt la commande (fonction confirmer_reception_commande).
 * lignes : quantité reçue (pin's, produits) ou reçu oui/non (consommables) par ligne. */
export async function confirmerReceptionCommande(params: {
  type: TypeCommande;
  commandeId: string;
  lignes: { id: string; quantite?: number; recu?: boolean }[];
}): Promise<void> {
  const { error } = await supabase.rpc('confirmer_reception_commande', {
    p_type: params.type,
    p_commande_id: params.commandeId,
    p_lignes: params.lignes,
  });
  if (error) throw error;
}

export interface LigneHistorique {
  id: string;
  libelle: string;
  detail: string | null;
  /** Quantité demandée (1 pour un consommable). */
  quantite: number;
  rupture: boolean;
  /** Quantité reçue déclarée par le pop-up — null tant que la commande n'est pas reçue, ou pour
   * les commandes reçues avant la migration 0159. */
  recue: number | null;
}

export interface CommandeHistorique {
  type: TypeCommande;
  id: string;
  popUpId: string;
  popUpNom: string;
  statut: string;
  demandeeAt: string;
  demandeePar: string | null;
  prepareeAt: string | null;
  prepareePar: string | null;
  recueAt: string | null;
  recuePar: string | null;
  lignes: LigneHistorique[];
}

const LABEL_CATEGORIE: Record<CategorieProduit, string> = {
  chaussures: 'Chaussures',
  coques: 'Coques',
  sacs: 'Sacs',
  lanieres: 'Lanières',
};

/** Historique des commandes (toutes familles), les plus récentes d'abord. popUpId : un seul
 * pop-up ; sinon tous (vue du local / admin). */
export async function fetchHistoriqueCommandes(params: { popUpId?: string; limite?: number }): Promise<CommandeHistorique[]> {
  const limite = params.limite ?? 40;
  let qPins = supabase
    .from('commandes_pop_up')
    .select('*, pop_up:pop_ups(nom), lignes:commande_lignes(id, quantite, rupture, quantite_recue, pin:stock_pins(nom))');
  let qProduits = supabase
    .from('commandes_produits')
    .select('*, pop_up:pop_ups(nom), lignes:commande_produits_lignes(id, categorie, libelle, quantite, rupture, quantite_recue)');
  let qConsommables = supabase
    .from('commandes_consommables')
    .select('*, pop_up:pop_ups(nom), lignes:commande_consommables_lignes(id, type, description, rupture, recu)');
  if (params.popUpId) {
    qPins = qPins.eq('pop_up_id', params.popUpId);
    qProduits = qProduits.eq('pop_up_id', params.popUpId);
    qConsommables = qConsommables.eq('pop_up_id', params.popUpId);
  }
  const [pins, produits, consommables] = await Promise.all([
    qPins.order('envoyee_at', { ascending: false }).limit(limite),
    qProduits.order('demandee_at', { ascending: false }).limit(limite),
    qConsommables.order('demandee_at', { ascending: false }).limit(limite),
  ]);
  if (pins.error) throw pins.error;
  if (produits.error) throw produits.error;
  if (consommables.error) throw consommables.error;

  type Brut = Record<string, unknown> & { pop_up: { nom: string } | null; lignes: Record<string, unknown>[] };
  const commun = (c: Brut) => ({
    id: c.id as string,
    popUpId: c.pop_up_id as string,
    popUpNom: c.pop_up?.nom ?? '?',
    statut: c.statut as string,
    recueAt: (c.recue_at as string | null) ?? null,
    recuePar: (c.recue_par as string | null) ?? null,
  });

  const resultat: CommandeHistorique[] = [
    ...((pins.data ?? []) as unknown as Brut[]).map((c) => ({
      ...commun(c),
      type: 'pins' as const,
      demandeeAt: c.envoyee_at as string,
      demandeePar: (c.envoyee_par as string | null) ?? null,
      prepareeAt: (c.preparee_at as string | null) ?? null,
      prepareePar: (c.preparee_par as string | null) ?? null,
      lignes: c.lignes.map((l) => ({
        id: l.id as string,
        libelle: (l.pin as { nom: string } | null)?.nom ?? "Pin's",
        detail: null,
        quantite: Number(l.quantite),
        rupture: !!l.rupture,
        recue: l.quantite_recue === null || l.quantite_recue === undefined ? null : Number(l.quantite_recue),
      })),
    })),
    ...((produits.data ?? []) as unknown as Brut[]).map((c) => ({
      ...commun(c),
      type: 'produits' as const,
      demandeeAt: c.demandee_at as string,
      demandeePar: (c.demandee_par as string | null) ?? null,
      prepareeAt: (c.envoyee_at as string | null) ?? null,
      prepareePar: (c.envoyee_par as string | null) ?? null,
      lignes: c.lignes.map((l) => ({
        id: l.id as string,
        libelle: l.libelle as string,
        detail: LABEL_CATEGORIE[l.categorie as CategorieProduit] ?? null,
        quantite: Number(l.quantite),
        rupture: !!l.rupture,
        recue: l.quantite_recue === null || l.quantite_recue === undefined ? null : Number(l.quantite_recue),
      })),
    })),
    ...((consommables.data ?? []) as unknown as Brut[]).map((c) => ({
      ...commun(c),
      type: 'consommables' as const,
      demandeeAt: c.demandee_at as string,
      demandeePar: (c.demandee_par as string | null) ?? null,
      prepareeAt: (c.envoyee_at as string | null) ?? null,
      prepareePar: (c.envoyee_par as string | null) ?? null,
      lignes: c.lignes.map((l) => ({
        id: l.id as string,
        libelle: TYPES_CONSOMMABLES.find((t) => t.valeur === l.type)?.label ?? String(l.type),
        detail: (l.description as string | null) ?? null,
        quantite: 1,
        rupture: !!l.rupture,
        recue: l.recu === null || l.recu === undefined ? null : l.recu ? 1 : 0,
      })),
    })),
  ];
  return resultat.sort((a, b) => (a.demandeeAt < b.demandeeAt ? 1 : -1));
}
