import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  basculerRuptureLigne,
  confirmerReceptionCommande,
  fetchHistoriqueCommandes,
  type TypeCommande,
} from '@/api/commandesSuivi';

/** Historique des commandes (toutes familles) d'un pop-up, ou de tous les pop-ups (local/admin). */
export function useHistoriqueCommandes(popUpId: string | undefined, tous = false) {
  return useQuery({
    queryKey: ['historique-commandes', tous ? 'tous' : popUpId],
    queryFn: () => fetchHistoriqueCommandes({ popUpId: tous ? undefined : popUpId }),
    enabled: tous || !!popUpId,
  });
}

const CLE_DETAIL: Record<Exclude<TypeCommande, 'consommables'>, string> = {
  pins: 'stock-commande-detail',
  produits: 'produits-commande-detail',
};

/** Local : marquer une ligne en rupture. Patch immédiat du détail (pin's, produits), comme la coche. */
export function useBasculerRupture() {
  const queryClient = useQueryClient();

  const patch = (type: TypeCommande, commandeId: string, ligneId: string, rupture: boolean) => {
    if (type === 'consommables') return;
    queryClient.setQueryData<{ lignes: { id: string; fait: boolean; rupture: boolean }[] } | undefined>(
      [CLE_DETAIL[type], commandeId],
      (old) =>
        old
          ? { ...old, lignes: old.lignes.map((l) => (l.id === ligneId ? { ...l, rupture, fait: rupture ? false : l.fait } : l)) }
          : old,
    );
  };

  return useMutation({
    mutationFn: (p: { type: TypeCommande; commandeId: string; ligneId: string; rupture: boolean }) =>
      basculerRuptureLigne(p.type, p.ligneId, p.rupture),
    onMutate: (p) => patch(p.type, p.commandeId, p.ligneId, p.rupture),
    onError: (_e, p) => patch(p.type, p.commandeId, p.ligneId, !p.rupture),
    onSettled: (_d, _e, p) => {
      if (p.type === 'consommables') queryClient.invalidateQueries({ queryKey: ['consommables-commande-active'] });
      else queryClient.invalidateQueries({ queryKey: [CLE_DETAIL[p.type], p.commandeId] });
    },
  });
}

/** Pop-up : déclarer ce qui a été reçu et clore la commande. */
export function useConfirmerReception(popUpId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (p: { type: TypeCommande; commandeId: string; lignes: { id: string; quantite?: number; recu?: boolean }[] }) =>
      confirmerReceptionCommande(p),
    onSuccess: () => {
      for (const cle of [
        'stock-commande-active',
        'stock-grille',
        'stock-commandes-terminees',
        'produits-commande-active',
        'produits-commandes-terminees',
        'consommables-commande-active',
        'consommables-commandes-terminees',
      ]) {
        queryClient.invalidateQueries({ queryKey: [cle, popUpId] });
      }
      queryClient.invalidateQueries({ queryKey: ['historique-commandes'] });
    },
  });
}
