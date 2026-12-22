// Synchronise les ventes SumUp dans public.ventes_sumup, pour l'écran Finance (admin uniquement).
// Déclenchée par l'admin (montage de l'écran + bouton "Actualiser"), ET par un cron toutes les 15
// minutes (cf. migration 0076 — pg_cron + pg_net) pour que le CA du jour soit à jour même si
// personne n'ouvre Finance, y compris tôt le matin (un cron une fois par nuit, cf. ancienne
// migration 0070, laissait le CA à zéro jusqu'à la première ouverture de l'écran dans la journée).
//
// Trois passes distinctes et volontairement séparées :
//   1) Repart d'au plus tôt entre la dernière vente déjà enregistrée chez nous (max(horodatage)) et
//      FENETRE_JOURS_RATTRAPAGE_STATUT jours en arrière — pas juste "ce qui est arrivé après la
//      dernière vente connue", pour que la fenêtre revoie systématiquement aussi les ventes
//      récentes déjà connues et détecte un changement de statut dessus (ex. un remboursement
//      décidé après coup, SUCCESSFUL → REFUNDED sur SumUp — sans ce plancher, dès qu'une vente plus
//      récente était synchronisée la fenêtre passait devant, et le remboursement n'était plus
//      jamais rattrapé, cf. retour utilisateur : "les remboursements de la journée" absents des
//      chiffres Finance).
//   1bis) Sur cette même fenêtre, une vente déjà connue dont le statut a changé reçoit juste une
//      mise à jour de `statut` (pas un retraitement complet : les lignes produit déjà écrites ne
//      changent pas et ne doivent pas être dupliquées).
//   2) Réattribue pop_up_id/profile_id sur TOUTES les ventes déjà connues (pas seulement celles de
//      cette synchro), en pur calcul local (proximité GPS, email SumUp mappé) : ça permet à un
//      ajout tardif de coordonnées de pop-up ou de mapping salarié de corriger rétroactivement des
//      ventes déjà synchronisées, sans re-solliciter l'API SumUp.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const enTetesCors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function reponseJson(corps: unknown, status: number) {
  return new Response(JSON.stringify(corps), {
    status,
    headers: { ...enTetesCors, 'Content-Type': 'application/json' },
  });
}

const SUMUP_API = 'https://api.sumup.com';
const FENETRE_JOURS_DEFAUT = 45;
// Fenêtre de rattrapage des changements de statut (remboursements notamment) sur des ventes déjà
// connues — cf. en-tête du fichier. 14 jours couvre largement le délai habituel entre une vente et
// son remboursement éventuel, sans re-scanner tout l'historique à chaque appel.
const FENETRE_JOURS_RATTRAPAGE_STATUT = 14;
// Dimensionné pour un premier backfill (potentiellement des mois d'historique), pas pour le
// volume quotidien d'une petite structure — pour ne pas tronquer silencieusement le premier import.
const MAX_PAGES = 100;
// Précision GPS observée en conditions réelles : 10-20m. Seuil plus généreux pour absorber le
// bruit, tout en restant net pour distinguer des pop-ups qui ne sont pas à quelques mètres l'un
// de l'autre.
const SEUIL_DISTANCE_METRES = 200;
// Plafond de re-fetchs détail par invocation (chaque appel est un aller-retour HTTP séquentiel
// vers SumUp) — évite qu'un gros rattrapage (premier backfill, ou correction d'un bug affectant
// tout l'historique) dépasse la limite de temps d'exécution de l'Edge Function. Le reste est
// traité aux invocations suivantes (les lignes déjà à jour ne sont plus "changée" au prochain tour).
const MAX_DETAILS_PAR_APPEL = 250;
// Écrit au fil de l'eau plutôt qu'en un seul upsert final : si l'invocation est interrompue
// (timeout), le travail déjà fait reste enregistré au lieu d'être perdu.
const TAILLE_LOT_UPSERT = 50;
// Taille des lots pour les mises à jour groupées par .in() (statuts, réattribution) — les filtres
// PostgREST passent par la query string : au-delà de quelques centaines d'ids, l'URL générée
// devient déraisonnable. Choisi assez grand pour rester efficace, assez petit pour rester sûr.
const TAILLE_LOT_MAJ = 200;

function versLots<T>(items: T[], taille: number): T[][] {
  const lots: T[][] = [];
  for (let i = 0; i < items.length; i += taille) lots.push(items.slice(i, i + taille));
  return lots;
}

function distanceMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rayonTerre = 6371000;
  const versRad = (d: number) => (d * Math.PI) / 180;
  const dLat = versRad(lat2 - lat1);
  const dLon = versRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(versRad(lat1)) * Math.cos(versRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * rayonTerre * Math.asin(Math.sqrt(a));
}

interface TransactionResume {
  id?: string;
  transaction_id?: string;
  amount: number;
  currency: string;
  status: string;
  payment_type?: string;
  card_type?: string;
  timestamp: string;
  user?: string;
  username?: string;
}

interface TransactionDetail {
  location?: { lat: number; lon: number };
  // Contrairement à tip_amount, fee_amount n'est pas un champ de premier niveau — il est propre à
  // chaque événement de paiement (vérifié sur une vraie transaction) : on additionne les
  // événements de type PAYOUT (généralement un seul pour un paiement simple).
  events?: { type: string; fee_amount?: number }[];
  tip_amount?: number;
  // Produits du catalogue SumUp vendus dans cette transaction (nom + description + quantité) —
  // pas d'id/sku stable côté SumUp. `description` porte parfois la variante choisie (ex.
  // "36-37 · Gris" pour "Clogs") — exploité côté app pour rapprocher les ventes chaussures du
  // stock (cf. chaussures_mapping_sumup / description parsée), stocké tel quel dans
  // ventes_sumup_lignes.
  products?: { name?: string; description?: string; quantity?: number }[];
  // « urn:sumup:pos:sale:<marchand>:<id vente de caisse>[:;]<horodatage> » pour une vente faite
  // depuis la caisse SumUp : clé de l'API « ventes de caisse » ci-dessous.
  client_transaction_id?: string;
}

type ProduitVente = { name?: string; description?: string; quantity?: number };

// Constaté le 2026-12-22 : pour les paiements par carte, l'API transactions renvoie les produits
// SANS nom ni variante (≈ 70 % des ventes : « 1 produit à 40 € »). L'API « ventes de caisse »
// (/v1.0/merchants/{mc}/sales/{id}) donne items[].name et la variante dans
// features[name=variant_name] (« 38-39 · Noir ») — même format que `description` côté
// transactions, donc lu tel quel par chaussure_de_vente(). null = pas une vente de caisse / échec.
async function produitsVenteCaisse(
  merchantCode: string,
  clientTransactionId: string | undefined | null,
  headers: Record<string, string>,
): Promise<ProduitVente[] | null> {
  const m = /pos:sale:[^:]+:([0-9a-f-]{36})/i.exec(clientTransactionId ?? '');
  if (!m) return null;
  const rep = await fetch(`${SUMUP_API}/v1.0/merchants/${merchantCode}/sales/${m[1]}`, { headers });
  if (!rep.ok) return null;
  const vente = await rep.json();
  const items = (vente.items ?? []) as {
    name?: string | null;
    quantity?: number;
    features?: { name: string; value: string }[] | null;
  }[];
  return items.map((it) => ({
    name: it.name || 'Montant personnalisé',
    description: (it.features ?? []).find((x) => x.name === 'variant_name')?.value ?? '',
    quantity: Math.round(Number(it.quantity ?? 1)) || 1,
  }));
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: enTetesCors });
  }
  if (req.method !== 'POST') {
    return reponseJson({ error: 'Méthode non autorisée' }, 405);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return reponseJson({ error: 'Non authentifié' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const sumupApiKey = Deno.env.get('SUMUP_API_KEY')!;
  const clientAdmin = createClient(supabaseUrl, serviceRoleKey);

  // Appel système (cron toutes les 15 minutes, cf. migration 0076) : reconnu via un secret dédié
  // transmis dans l'en-tête `x-cron-secret`, comparé à vault.decrypted_secrets (lu via la fonction
  // SQL get_vault_secret, seule façon d'accéder à Vault depuis une Edge Function qui n'a qu'un
  // accès PostgREST). Le cron transmet aussi un Authorization: Bearer <clé anon> — nécessaire pour
  // passer la vérification JWT de la plateforme (verify_jwt: true), mais c'est bien x-cron-secret
  // qui élève l'appel au rang d'appel système, pas ce header. Ancien schéma (comparaison à la clé
  // service_role elle-même) abandonné : ce secret n'a jamais pu être posé dans Vault (page
  // service_role introuvable par un outil distant), le cron échouait silencieusement chaque nuit
  // depuis sa création — cf. migration 0075 pour le détail.
  //
  // Sinon, n'importe quel compte connecté peut déclencher la synchro (pas admin-only,
  // volontairement — cf. discussion : l'écran Chaussures doit pouvoir se resynchroniser pour un
  // employé non-admin qui fait l'inventaire sur place). Rien de sensible n'est exposé par cet
  // appel : la réponse ne contient que des compteurs, et la lecture des ventes elles-mêmes reste
  // verrouillée par les RLS habituelles (ventes_sumup admin-only, ventes_sumup_lignes scopée par
  // pop-up) — seule l'écriture privilégiée (rôle exclusif du client service ci-dessous) change de
  // rien à ces droits de lecture.
  const cronSecretHeader = req.headers.get('x-cron-secret');
  let estAppelSysteme = false;
  if (cronSecretHeader) {
    const { data: secretAttendu } = await clientAdmin.rpc('get_vault_secret', {
      p_nom: 'cron_sync_ventes_sumup_secret',
    });
    estAppelSysteme = !!secretAttendu && cronSecretHeader === secretAttendu;
  }
  // Présence de l'en-tête (indépendamment de sa validité) suffit à qualifier l'appelant pour le
  // suivi ci-dessous — un secret Vault absent/désaligné doit apparaître comme un échec du cron, pas
  // disparaître silencieusement dans un 401 générique (cf. régression historique, migration 0075).
  const declenchePar = cronSecretHeader ? 'cron' : 'app';
  // cf. migration 0077 — trace la dernière exécution (succès ou échec) pour un signal de fraîcheur
  // observable dans le Hub, `cron.job_run_details` ne renseignant que l'envoi de la requête HTTP.
  const journaliser = async (ok: boolean, message: string) => {
    await clientAdmin
      .from('ventes_sumup_sync_etat')
      .upsert({ id: true, derniere_execution_le: new Date().toISOString(), ok, message, declenche_par: declenchePar });
  };
  if (!estAppelSysteme) {
    const clientAppelant = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: erreurUser,
    } = await clientAppelant.auth.getUser();
    if (erreurUser || !user) {
      await journaliser(false, 'Authentification échouée (secret cron absent/invalide ou session app expirée)');
      return reponseJson({ error: 'Non authentifié' }, 401);
    }
  }
  const sumupHeaders = { Authorization: `Bearer ${sumupApiKey}` };

  // Repères de timing temporaires (cf. incident du 2026-09-06/07 : la fonction timeout côté
  // plateforme sans jamais logguer d'erreur applicative — ces repères servent à localiser la
  // phase réellement lente avant de décider quoi optimiser). À retirer une fois le diagnostic fait.
  const t0 = Date.now();
  const chrono = (etape: string) => console.log(`[chrono] ${etape} : ${Date.now() - t0}ms`);

  const body = await req.json().catch(() => ({}) as { depuis?: string; jusqua?: string });
  const maintenant = new Date();
  const jusqua = body?.jusqua ?? maintenant.toISOString();

  // Point de départ : au plus tôt entre la dernière vente déjà connue chez nous et
  // FENETRE_JOURS_RATTRAPAGE_STATUT jours en arrière (cf. en-tête du fichier — comparaison de
  // chaînes ISO8601 valide pour l'ordre chronologique, même format des deux côtés) — `depuis` en
  // paramètre reste possible pour un backfill ponctuel plus ancien.
  let depuis = body?.depuis;
  if (!depuis) {
    const { data: derniereVente } = await clientAdmin
      .from('ventes_sumup')
      .select('horodatage')
      .order('horodatage', { ascending: false })
      .limit(1)
      .maybeSingle();
    const depuisDerniereVente =
      derniereVente?.horodatage ?? new Date(maintenant.getTime() - FENETRE_JOURS_DEFAUT * 86400000).toISOString();
    const depuisRattrapage = new Date(maintenant.getTime() - FENETRE_JOURS_RATTRAPAGE_STATUT * 86400000).toISOString();
    depuis = depuisDerniereVente < depuisRattrapage ? depuisDerniereVente : depuisRattrapage;
  }

  // Un seul compte SumUp (un seul SIRET) : le merchant_code est résolu à chaque appel plutôt que
  // codé en dur, pour ne pas figer une valeur magique dans le code.
  const repMe = await fetch(`${SUMUP_API}/v0.1/me`, { headers: sumupHeaders });
  if (!repMe.ok) {
    const corpsErreur = await repMe.text().catch(() => '');
    console.error(`GET /v0.1/me a échoué : ${repMe.status} ${corpsErreur}`);
    await journaliser(false, `GET /v0.1/me a échoué (${repMe.status})`);
    return reponseJson({ error: `Connexion SumUp impossible (${repMe.status}) : ${corpsErreur.slice(0, 300)}` }, 502);
  }
  const me = await repMe.json();
  const merchantCode: string | undefined = me.merchant_profile?.merchant_code;
  if (!merchantCode) {
    console.error(`merchant_code introuvable, réponse /v0.1/me : ${JSON.stringify(me).slice(0, 500)}`);
    await journaliser(false, 'merchant_code introuvable dans la réponse SumUp');
    return reponseJson({ error: 'merchant_code introuvable' }, 502);
  }
  chrono('GET /v0.1/me terminé');

  // 1a. Liste des transactions de la fenêtre, en suivant la pagination (l'API renvoie le lien
  // "next" comme une simple chaîne de requête à ajouter au même endpoint).
  // order=descending (le plus récent d'abord) : quand un gros arriéré s'accumule (ex. cron
  // nocturne en panne pendant des jours, cf. migration 0070), `nouvelles` est traité dans cet
  // ordre, et le plafond MAX_DETAILS_PAR_APPEL touche donc toujours l'historique le plus ancien en
  // premier — jamais les ventes du jour, qui restaient invisibles sur Finance tant que tout
  // l'arriéré plus ancien n'était pas rattrapé (symptôme observé : "les ventes d'aujourd'hui
  // n'apparaissent pas" alors que la synchro rapportait bien des centaines de transactions vues).
  const resumes: TransactionResume[] = [];
  let requete = `limit=100&oldest_time=${encodeURIComponent(depuis)}&newest_time=${encodeURIComponent(jusqua)}&order=descending`;
  let pages = 0;
  while (requete && pages < MAX_PAGES) {
    pages += 1;
    const rep = await fetch(`${SUMUP_API}/v2.1/merchants/${merchantCode}/transactions/history?${requete}`, {
      headers: sumupHeaders,
    });
    if (!rep.ok) {
      const corpsErreur = await rep.text().catch(() => '');
      console.error(`GET /transactions/history a échoué : ${rep.status} ${corpsErreur}`);
      await journaliser(false, `GET /transactions/history a échoué (${rep.status})`);
      return reponseJson(
        { error: `Échec de récupération des transactions SumUp (${rep.status}) : ${corpsErreur.slice(0, 300)}` },
        502,
      );
    }
    const page = await rep.json();
    resumes.push(...((page.items ?? []) as TransactionResume[]));
    const suivant = ((page.links ?? []) as { rel: string; href: string }[]).find((l) => l.rel === 'next');
    requete = suivant?.href ?? '';
  }
  chrono(`liste transactions terminée (${pages} page(s), ${resumes.length} résumé(s))`);

  // 1b. Sépare les transactions pas encore connues chez nous (traitement complet, y compris
  // détail/produits) de celles déjà connues dont le statut a changé depuis (ex. remboursement —
  // simple mise à jour de `statut`, cf. 1bis plus bas, jamais un retraitement complet qui
  // dupliquerait les lignes produit déjà écrites).
  // Batché comme les écritures ci-dessous : sur une fenêtre chargée (rattrapage 14 jours),
  // idsResumes peut dépasser le millier — un seul .in() avec autant d'ids dans la query string
  // PostgREST devenait lui-même le point de blocage (observé : plus de 60s sans réponse sur cette
  // seule requête, avant même d'avoir écrit une seule ligne) — cf. incident du 2026-09-07.
  const idsResumes = resumes.map((t) => t.id ?? t.transaction_id).filter((id): id is string => !!id);
  const connues: { sumup_transaction_id: string; statut: string }[] = [];
  for (const lot of versLots(idsResumes, TAILLE_LOT_MAJ)) {
    const { data: page } = await clientAdmin.from('ventes_sumup').select('sumup_transaction_id, statut').in('sumup_transaction_id', lot);
    connues.push(...((page ?? []) as { sumup_transaction_id: string; statut: string }[]));
  }
  const statutConnuParId = new Map(connues.map((v) => [v.sumup_transaction_id, v.statut]));
  const nouvelles = resumes.filter((r) => {
    const id = r.id ?? r.transaction_id;
    return !!id && !statutConnuParId.has(id);
  });
  chrono(`tri connues/nouvelles terminé (${connues?.length ?? 0} connue(s), ${nouvelles.length} nouvelle(s))`);
  // r.status manquant/vide (ex. forme de réponse SumUp différente sur un item) ne doit jamais être
  // traité comme "changé" : sinon `statutConnu !== r.status` reste vrai à CHAQUE appel pour cette
  // vente indéfiniment (écrire `statut: undefined` est un no-op JSON, le statut connu ne bouge
  // jamais réellement) — cf. incident du 2026-09-06 : ça a fait boucler la mise à jour sur des
  // centaines de ventes déjà connues à chaque cycle, en écriture une par une, jusqu'à épuiser le
  // temps d'exécution de la fonction avant même d'atteindre la réattribution (plus aucune synchro
  // n'aboutissait, `ventes_sumup_sync_etat` restait figé sur le dernier succès malgré le cron actif).
  const statutsChanges = resumes.filter((r) => {
    const id = r.id ?? r.transaction_id;
    if (!id || !r.status) return false;
    const statutConnu = statutConnuParId.get(id);
    return statutConnu !== undefined && statutConnu !== r.status;
  });
  // Un aller-retour par ligne (potentiellement des centaines sur une fenêtre chargée) épuisait le
  // temps d'exécution — regroupées par valeur de statut cible (une poignée de valeurs possibles :
  // SUCCESSFUL/FAILED/REFUNDED/...), un seul .in() par groupe (par lots) suffit.
  let statutsMisAJour = 0;
  const idsParStatut = new Map<string, string[]>();
  for (const r of statutsChanges) {
    const id = (r.id ?? r.transaction_id)!;
    const liste = idsParStatut.get(r.status) ?? [];
    liste.push(id);
    idsParStatut.set(r.status, liste);
  }
  for (const [statut, ids] of idsParStatut) {
    for (const lot of versLots(ids, TAILLE_LOT_MAJ)) {
      const { error: erreurMajStatut } = await clientAdmin
        .from('ventes_sumup')
        .update({ statut, updated_at: new Date().toISOString() })
        .in('sumup_transaction_id', lot);
      if (!erreurMajStatut) statutsMisAJour += lot.length;
    }
  }
  chrono(`statuts mis à jour (${statutsMisAJour})`);

  let lignesEnAttente: Record<string, unknown>[] = [];
  // Produits SumUp par transaction, en attente d'écriture — on ne connaît le vente_id (uuid généré
  // par la base) qu'une fois la ligne ventes_sumup effectivement écrite, d'où la relecture après
  // upsert ci-dessous plutôt qu'un id généré côté fonction.
  let produitsParTransactionEnAttente = new Map<string, ProduitVente[]>();
  let totalEcrites = 0;
  let detailsRestants = MAX_DETAILS_PAR_APPEL;

  const ecrireLot = async () => {
    if (lignesEnAttente.length === 0) return;
    const { data: ventesEcrites, error: erreurUpsert } = await clientAdmin
      .from('ventes_sumup')
      .upsert(lignesEnAttente, { onConflict: 'sumup_transaction_id' })
      .select('id, sumup_transaction_id, pop_up_id, horodatage');
    if (erreurUpsert) {
      throw new Error(erreurUpsert.message);
    }
    totalEcrites += lignesEnAttente.length;

    const lignesProduits: Record<string, unknown>[] = [];
    for (const vente of ventesEcrites ?? []) {
      const produits = produitsParTransactionEnAttente.get(vente.sumup_transaction_id) ?? [];
      let ligneNo = 0;
      for (const p of produits) {
        if (!p.name || !p.quantity) continue;
        lignesProduits.push({
          ligne_no: ligneNo++,
          vente_id: vente.id,
          pop_up_id: vente.pop_up_id,
          horodatage: vente.horodatage,
          nom_produit: p.name,
          // Chaîne vide (pas null) quand SumUp ne renvoie vraiment aucune description : null reste
          // réservé à "pas encore vérifié", pour que la passe de réparation ci-dessous sache quelles
          // lignes retenter sans reboucler indéfiniment sur celles qui n'en ont simplement pas.
          description: p.description ?? '',
          quantite: p.quantity,
        });
      }
    }
    if (lignesProduits.length > 0) {
      // (vente_id, ligne_no) unique (migration 0169) : deux synchros qui se chevauchent
      // n'insèrent plus la même vente deux fois.
      const { error: erreurLignes } = await clientAdmin
        .from('ventes_sumup_lignes')
        .upsert(lignesProduits, { onConflict: 'vente_id,ligne_no', ignoreDuplicates: true });
      if (erreurLignes) {
        throw new Error(erreurLignes.message);
      }
    }

    lignesEnAttente = [];
    produitsParTransactionEnAttente = new Map();
  };

  try {
    for (const resume of nouvelles) {
      const id = (resume.id ?? resume.transaction_id)!;
      if (detailsRestants <= 0) {
        // Plafond atteint pour cette invocation (gros rattrapage) : le reste sera repris au
        // prochain appel, `depuis` n'ayant pas encore avancé jusqu'à cette vente.
        break;
      }
      detailsRestants -= 1;

      let detailAJour = {
        lat: null as number | null,
        lon: null as number | null,
        frais_montant: null as number | null,
        pourboire_montant: null as number | null,
        client_transaction_id: null as string | null,
        lignes_caisse_le: null as string | null,
      };
      const repDetail = await fetch(`${SUMUP_API}/v2.1/merchants/${merchantCode}/transactions?id=${encodeURIComponent(id)}`, {
        headers: sumupHeaders,
      });
      if (repDetail.ok) {
        const detail: TransactionDetail = await repDetail.json();
        const fraisMontant = (detail.events ?? [])
          .filter((e) => e.type === 'PAYOUT')
          .reduce((somme, e) => somme + (e.fee_amount ?? 0), 0);
        detailAJour = {
          lat: detail.location?.lat ?? null,
          lon: detail.location?.lon ?? null,
          frais_montant: fraisMontant,
          pourboire_montant: detail.tip_amount ?? null,
          client_transaction_id: detail.client_transaction_id ?? null,
          lignes_caisse_le: null,
        };
        const caisse = await produitsVenteCaisse(merchantCode, detail.client_transaction_id, sumupHeaders);
        if (caisse && caisse.length > 0) {
          produitsParTransactionEnAttente.set(id, caisse);
          detailAJour.lignes_caisse_le = new Date().toISOString();
        } else if ((detail.products ?? []).length > 0) {
          produitsParTransactionEnAttente.set(id, detail.products!);
        }
      }

      lignesEnAttente.push({
        sumup_transaction_id: id,
        montant: resume.amount,
        devise: resume.currency,
        statut: resume.status,
        moyen_paiement: resume.card_type ?? resume.payment_type ?? null,
        horodatage: resume.timestamp,
        sumup_email: resume.user ?? resume.username ?? null,
        ...detailAJour,
        updated_at: new Date().toISOString(),
      });

      if (lignesEnAttente.length >= TAILLE_LOT_UPSERT) {
        await ecrireLot();
        chrono(`lot de ${TAILLE_LOT_UPSERT} nouvelles ventes écrit (${totalEcrites} au total)`);
      }
    }
    await ecrireLot();
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Échec de l’écriture des ventes';
    await journaliser(false, message);
    return reponseJson({ error: message }, 500);
  }
  chrono(`nouvelles ventes écrites (${totalEcrites}, plafond atteint : ${detailsRestants <= 0})`);

  // 1c. Reconstruit les lignes produit des ventes déjà connues depuis l'API « ventes de caisse »
  // (cf. produitsVenteCaisse) : ventes carte enregistrées sans nom/variante, et lignes en double
  // d'avant la migration 0169. Les plus récentes d'abord, sur FENETRE_JOURS_RATTRAPAGE_STATUT jours,
  // bornée par appel ; lignes_caisse_le marque une vente traitée (même sans vente de caisse) pour
  // ne jamais la retenter.
  const MAX_RECONSTRUCTIONS_PAR_APPEL = 120;
  const { data: aReconstruire } = await clientAdmin
    .from('ventes_sumup')
    .select('id, sumup_transaction_id, client_transaction_id, pop_up_id, horodatage')
    .is('lignes_caisse_le', null)
    // Paiements refusés : jamais comptés, inutile de les relire (ils bloquaient la file).
    .eq('statut', 'SUCCESSFUL')
    .gte('horodatage', new Date(maintenant.getTime() - FENETRE_JOURS_RATTRAPAGE_STATUT * 86400000).toISOString())
    .order('horodatage', { ascending: false })
    .limit(MAX_RECONSTRUCTIONS_PAR_APPEL);
  let reconstruites = 0;
  for (const vente of aReconstruire ?? []) {
    if (Date.now() - t0 > 100000) break; // marge avant la limite d'exécution
    let cti = vente.client_transaction_id as string | null;
    if (!cti) {
      const repDetail = await fetch(
        `${SUMUP_API}/v2.1/merchants/${merchantCode}/transactions?id=${encodeURIComponent(vente.sumup_transaction_id)}`,
        { headers: sumupHeaders },
      );
      if (!repDetail.ok) continue;
      cti = ((await repDetail.json()) as TransactionDetail).client_transaction_id ?? null;
    }
    const caisse = await produitsVenteCaisse(merchantCode, cti, sumupHeaders);
    if (cti && !caisse && /pos:sale:/i.test(cti)) continue; // échec passager : retenté au prochain appel
    if (caisse && caisse.length > 0) {
      const { error: erreurSuppr } = await clientAdmin.from('ventes_sumup_lignes').delete().eq('vente_id', vente.id);
      if (erreurSuppr) continue;
      const { error: erreurIns } = await clientAdmin.from('ventes_sumup_lignes').insert(
        caisse.map((p, n) => ({
          vente_id: vente.id,
          pop_up_id: vente.pop_up_id,
          horodatage: vente.horodatage,
          ligne_no: n,
          nom_produit: p.name,
          description: p.description ?? '',
          quantite: p.quantity,
        })),
      );
      if (erreurIns) continue;
      reconstruites += 1;
    }
    await clientAdmin
      .from('ventes_sumup')
      .update({ client_transaction_id: cti, lignes_caisse_le: new Date().toISOString() })
      .eq('id', vente.id);
  }
  chrono(`reconstruction lignes caisse terminée (${reconstruites} vente(s))`);

  // 2. Réattribution complète (email → pop-up mappé en priorité, sinon proximité GPS ; email →
  // salarié mappé), sur toutes les ventes connues.
  const { data: popUps } = await clientAdmin
    .from('pop_ups')
    .select('id, lat, lon')
    .not('lat', 'is', null)
    .not('lon', 'is', null);
  const { data: rh } = await clientAdmin
    .from('informations_rh')
    .select('profile_id, sumup_email')
    .not('sumup_email', 'is', null);
  const profilParEmail = new Map((rh ?? []).map((r) => [(r.sumup_email as string).toLowerCase(), r.profile_id]));
  const { data: emailsPopUp } = await clientAdmin.from('sumup_emails_pop_up').select('email, pop_up_id');
  const popUpParEmail = new Map((emailsPopUp ?? []).map((e) => [e.email.toLowerCase(), e.pop_up_id]));

  // PostgREST plafonne une sélection sans .range() à 1000 lignes par défaut : avec plus de ventes
  // que ça en base, la réattribution s'arrêtait silencieusement avant d'avoir tout revu (des
  // ventes récentes avec un email pourtant mappé restaient orphelines, cf. retour utilisateur :
  // "Créteil soleil n'est pas attribué au mail que je t'avais dit"). On pagine explicitement.
  const TAILLE_PAGE = 1000;
  const toutesLesVentes: {
    id: string;
    lat: number | null;
    lon: number | null;
    sumup_email: string | null;
    pop_up_id: string | null;
    profile_id: string | null;
    distance_pop_up_metres: number | null;
  }[] = [];
  for (let debut = 0; ; debut += TAILLE_PAGE) {
    const { data: page } = await clientAdmin
      .from('ventes_sumup')
      .select('id, lat, lon, sumup_email, pop_up_id, profile_id, distance_pop_up_metres')
      .range(debut, debut + TAILLE_PAGE - 1);
    if (!page || page.length === 0) break;
    toutesLesVentes.push(...page);
    if (page.length < TAILLE_PAGE) break;
  }
  chrono(`ventes rechargées pour réattribution (${toutesLesVentes.length})`);

  // Un aller-retour par ligne (jusqu'à plusieurs milliers de ventes) épuisait le temps d'exécution
  // avant même de traiter les ventes du jour — cf. en-tête de fichier sur l'incident du 2026-09-06.
  // On calcule d'abord tous les changements en mémoire, puis on écrit par lots groupés par valeurs
  // cibles identiques (peu de combinaisons réelles : une poignée de pop-ups / salariés mappés).
  let reattributions = 0;
  const changements: { id: string; popUpId: string | null; profileId: string | null; distance: number | null }[] = [];
  for (const vente of toutesLesVentes) {
    // Un email explicitement rattaché à un pop-up (sumup_emails_pop_up) prime sur le GPS : plus
    // fiable/intentionnel qu'une proximité calculée, et ne dépend pas de coordonnées GPS
    // renseignées ni précises. distanceTrouvee reste null dans ce cas (pas de calcul GPS fait).
    const popUpParEmailTrouve = vente.sumup_email
      ? (popUpParEmail.get((vente.sumup_email as string).toLowerCase()) ?? null)
      : null;
    let popUpIdTrouve: string | null = popUpParEmailTrouve;
    let distanceTrouvee: number | null = null;
    if (!popUpIdTrouve && vente.lat != null && vente.lon != null) {
      for (const p of popUps ?? []) {
        const d = distanceMetres(vente.lat, vente.lon, p.lat!, p.lon!);
        if (d <= SEUIL_DISTANCE_METRES && (distanceTrouvee === null || d < distanceTrouvee)) {
          distanceTrouvee = d;
          popUpIdTrouve = p.id;
        }
      }
    }
    const profileIdTrouve = vente.sumup_email ? (profilParEmail.get((vente.sumup_email as string).toLowerCase()) ?? null) : null;

    if (
      popUpIdTrouve !== vente.pop_up_id ||
      profileIdTrouve !== vente.profile_id ||
      distanceTrouvee !== vente.distance_pop_up_metres
    ) {
      reattributions += 1;
      changements.push({ id: vente.id, popUpId: popUpIdTrouve, profileId: profileIdTrouve, distance: distanceTrouvee });
    }
  }
  chrono(`calcul réattributions terminé (${changements.length} changement(s))`);

  const groupesVentes = new Map<
    string,
    { popUpId: string | null; profileId: string | null; distance: number | null; ids: string[] }
  >();
  for (const c of changements) {
    const cle = JSON.stringify([c.popUpId, c.profileId, c.distance]);
    const groupe = groupesVentes.get(cle) ?? { popUpId: c.popUpId, profileId: c.profileId, distance: c.distance, ids: [] };
    groupe.ids.push(c.id);
    groupesVentes.set(cle, groupe);
  }
  for (const { popUpId, profileId, distance, ids } of groupesVentes.values()) {
    for (const lot of versLots(ids, TAILLE_LOT_MAJ)) {
      await clientAdmin
        .from('ventes_sumup')
        .update({ pop_up_id: popUpId, profile_id: profileId, distance_pop_up_metres: distance })
        .in('id', lot);
    }
  }
  chrono('écriture réattributions ventes_sumup terminée');

  // Les lignes produit dénormalisent pop_up_id (cf. migration 0068, RLS scopée par lieu) : à
  // maintenir à jour pour les seules ventes dont le pop-up a réellement changé, regroupées par
  // pop-up cible pour la même raison qu'au-dessus.
  const venteParId = new Map(toutesLesVentes.map((v) => [v.id, v]));
  const groupesLignes = new Map<string, string[]>();
  for (const c of changements) {
    const venteAvant = venteParId.get(c.id);
    if (venteAvant && c.popUpId !== venteAvant.pop_up_id) {
      const cle = c.popUpId ?? '__aucun__';
      const liste = groupesLignes.get(cle) ?? [];
      liste.push(c.id);
      groupesLignes.set(cle, liste);
    }
  }
  for (const [cle, venteIds] of groupesLignes) {
    const popUpId = cle === '__aucun__' ? null : cle;
    for (const lot of versLots(venteIds, TAILLE_LOT_MAJ)) {
      await clientAdmin.from('ventes_sumup_lignes').update({ pop_up_id: popUpId }).in('vente_id', lot);
    }
  }
  chrono('écriture réattributions ventes_sumup_lignes terminée');

  await journaliser(true, `OK — ${resumes.length} vues, ${totalEcrites} nouvelles/modifiées, ${reconstruites} détails caisse, ${reattributions} réattributions`);

  return reponseJson(
    {
      transactions_vues: resumes.length,
      nouvelles_ou_modifiees: totalEcrites,
      statuts_mis_a_jour: statutsMisAJour,
      reattributions,
      plafond_details_atteint: detailsRestants <= 0,
    },
    200,
  );
});
