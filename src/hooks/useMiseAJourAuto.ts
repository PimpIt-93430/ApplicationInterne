import * as Updates from 'expo-updates';
import { useEffect, useRef } from 'react';
import { Alert, AppState, Platform } from 'react-native';

/** Propose la nouvelle version dès qu'elle existe — retour utilisateur du 2026-12-16 : des
 * téléphones restaient des jours sur une ancienne version (une mise à jour EAS ne s'applique qu'au
 * redémarrage suivant de l'app, et l'app reste souvent ouverte en arrière-plan). Vérifie à
 * l'ouverture et à chaque retour dans l'app (au plus toutes les 5 min), télécharge, puis demande
 * « Mettre à jour » → redémarrage sur la nouvelle version. Rien sur le web ni en développement. */
export function useMiseAJourAuto() {
  const derniereVerif = useRef(0);
  const enCours = useRef(false);

  useEffect(() => {
    if (Platform.OS === 'web' || __DEV__ || !Updates.isEnabled) return;

    const verifier = async () => {
      if (enCours.current || Date.now() - derniereVerif.current < 5 * 60_000) return;
      enCours.current = true;
      derniereVerif.current = Date.now();
      try {
        const { isAvailable } = await Updates.checkForUpdateAsync();
        if (!isAvailable) return;
        const { isNew } = await Updates.fetchUpdateAsync();
        if (!isNew) return;
        Alert.alert('Nouvelle version disponible', "L'app va redémarrer sur la dernière version (quelques secondes).", [
          { text: 'Plus tard', style: 'cancel' },
          { text: 'Mettre à jour', onPress: () => void Updates.reloadAsync() },
        ]);
      } catch (e) {
        // Pas de réseau, serveur indisponible… : on réessaiera au prochain retour dans l'app.
        console.warn('Vérification de mise à jour échouée :', e instanceof Error ? e.message : e);
      } finally {
        enCours.current = false;
      }
    };

    void verifier();
    const abonnement = AppState.addEventListener('change', (etat) => {
      if (etat === 'active') void verifier();
    });
    return () => abonnement.remove();
  }, []);
}
