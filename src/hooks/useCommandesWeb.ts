import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import {
  fetchCommandesNonScannees,
  fetchCommandesShopifyNonTraitees,
  fetchCommandesWeb,
  marquerCommandeWebFaite,
  remettreCommandeWebAFaire,
  trierFile,
  type CommandeWeb,
} from '@/api/commandesWeb';
import { supabase } from '@/api/supabaseClient';

const QUERY_KEY = ['commandes-web'];
type DonneesFile = { aFaire: CommandeWeb[]; faites: CommandeWeb[] };

/** File des commandes web, mise à jour en temps réel (nouveau lot imprimé sur le Hub, commande
 * validée par un collègue). */
export function useCommandesWeb(actif = true) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!actif) return;
    const channel = supabase
      .channel(`commandes-web-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'commandes_web' }, () => {
        queryClient.invalidateQueries({ queryKey: QUERY_KEY });
        queryClient.invalidateQueries({ queryKey: ['commandes-shopify-non-traitees'] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [actif, queryClient]);

  return useQuery({ queryKey: QUERY_KEY, queryFn: fetchCommandesWeb, enabled: actif });
}

/** "OK, faite" : mise à jour optimiste (la suivante s'affiche tout de suite, sans attendre le
 * réseau), puis écriture en base. Si un collègue l'avait déjà faite, renvoie null et on resynchronise. */
export function useGererCommandesWeb() {
  const queryClient = useQueryClient();

  const marquerFaite = useMutation({
    mutationFn: ({ commande, profileId }: { commande: CommandeWeb; profileId: string; profileNom: string }) =>
      marquerCommandeWebFaite(commande.id, profileId),
    onMutate: async ({ commande, profileId, profileNom }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const avant = queryClient.getQueryData<DonneesFile>(QUERY_KEY);
      if (avant) {
        const faite: CommandeWeb = {
          ...commande,
          statut: 'faite',
          faite_par: profileId,
          faite_par_nom: profileNom,
          faite_at: new Date().toISOString(),
        };
        queryClient.setQueryData<DonneesFile>(QUERY_KEY, {
          aFaire: avant.aFaire.filter((c) => c.id !== commande.id),
          faites: [faite, ...avant.faites],
        });
      }
      return { avant };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.avant) queryClient.setQueryData(QUERY_KEY, ctx.avant);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  const remettreAFaire = useMutation({
    mutationFn: (commande: CommandeWeb) => remettreCommandeWebAFaire(commande.id),
    onMutate: async (commande) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const avant = queryClient.getQueryData<DonneesFile>(QUERY_KEY);
      if (avant) {
        queryClient.setQueryData<DonneesFile>(QUERY_KEY, {
          aFaire: trierFile([...avant.aFaire, { ...commande, statut: 'a_faire', faite_par: null, faite_par_nom: null, faite_at: null }]),
          faites: avant.faites.filter((c) => c.id !== commande.id),
        });
      }
      return { avant };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.avant) queryClient.setQueryData(QUERY_KEY, ctx.avant);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  return { marquerFaite, remettreAFaire };
}

/** Commandes Shopify pas encore imprimées (tableau d'alertes), rafraîchi toutes les 2 minutes. */
export function useCommandesShopifyNonTraitees(actif = true) {
  return useQuery({
    queryKey: ['commandes-shopify-non-traitees'],
    queryFn: fetchCommandesShopifyNonTraitees,
    enabled: actif,
    refetchInterval: 120_000,
  });
}

/** Bouton « Actualiser » (retour utilisateur du 2026-12-15) : relit tout de suite le suivi La Poste
 * des commandes encore à faire (celles déjà scannées passent en « faite »), puis recharge la file. */
export function useActualiserSuiviLaPoste() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('suivi-laposte-commandes-web', {
        body: { seulementAFaire: true },
      });
      if (error) throw error;
      return data as { verifiees: number; passeesFaites: number };
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['commandes-web-non-scannees'] });
    },
  });
}

/** Colis La Poste pas scannés plus de 4 jours après l'impression (tableau d'alertes). */
export function useCommandesNonScannees(actif = true) {
  return useQuery({
    queryKey: ['commandes-web-non-scannees'],
    queryFn: fetchCommandesNonScannees,
    enabled: actif,
    refetchInterval: 600_000,
  });
}
