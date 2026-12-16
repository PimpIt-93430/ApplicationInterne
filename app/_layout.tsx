import '../global.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useMiseAJourAuto } from '@/hooks/useMiseAJourAuto';

// staleTime > 0 : sans ça (défaut React Query = 0), chaque navigation entre écrans du hub
// redéclenche un aller-retour Supabase même quand les données n'ont pas changé (spinner visible
// à chaque clic dans le menu). Audit latences 2026-09-05.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
    },
  },
});

export default function RootLayout() {
  useMiseAJourAuto();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <Stack screenOptions={{ headerShown: false }} />
          <StatusBar style="auto" />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
