import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, LocaleProvider, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAuth } from '@/lib/api';
import { applyDirection, useI18n, useRtl } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import { usePushRegistration, usePushTaps } from '@/lib/push';
import { usePrefs, usePrefsHydrated } from '@/lib/prefs';
import { queryClient, wireQueryToApp } from '@/lib/query';
import { headerFont } from '@/lib/theme';
import { useColors, useNativeAppearance, useScheme } from '@/lib/use-theme';
import { ToastHost } from '@/ui/toast';

void SplashScreen.preventAutoHideAsync();

/** Phones get Readex Pro from the build (app.json); the web preview loads it here. */
const WEB_FONTS: Record<string, number> =
  Platform.OS === 'web'
    ? {
        'ReadexPro-Regular': require('../../assets/fonts/ReadexPro_400Regular.ttf'),
        'ReadexPro-Medium': require('../../assets/fonts/ReadexPro_500Medium.ttf'),
        'ReadexPro-SemiBold': require('../../assets/fonts/ReadexPro_600SemiBold.ttf'),
        'ReadexPro-Bold': require('../../assets/fonts/ReadexPro_700Bold.ttf'),
      }
    : {};

/** A screen that throws shows its error instead of a blank screen. */
export { ErrorScreen as ErrorBoundary } from '@/ui/error-screen';

export default function RootLayout() {
  const [fontsReady] = useFonts(WEB_FONTS);
  const status = useAuth((s) => s.status);
  const locale = usePrefs((s) => s.locale);
  const prefsReady = usePrefsHydrated();

  useEffect(() => wireQueryToApp(), []);
  useEffect(() => void useAuth.getState().restore(), []);
  useEffect(() => {
    if (prefsReady) void applyDirection(locale);
  }, [locale, prefsReady]);
  useEffect(() => {
    if (status !== 'loading' && fontsReady && prefsReady) void SplashScreen.hideAsync();
  }, [status, fontsReady, prefsReady]);
  useEffect(() => {
    if (status === 'signedOut') queryClient.clear();
  }, [status]);

  if (status === 'loading' || !fontsReady || !prefsReady) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <BottomSheetModalProvider>
            <Navigation signedIn={status === 'signedIn'} />
            <ToastHost />
          </BottomSheetModalProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Navigation({ signedIn }: { signedIn: boolean }) {
  useNativeAppearance();
  useLive(signedIn);
  const scheme = useScheme();
  const c = useColors();
  const { t } = useI18n();
  const rtl = useRtl();
  usePushRegistration(signedIn, t);
  usePushTaps(signedIn);
  const navTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: c.action,
        background: c.ground,
        card: c.surface,
        text: c.ink,
        border: c.line,
        notification: c.urgent,
      },
    };
  }, [scheme, c]);
  // LocaleProvider turns the header's back arrow around in Arabic.
  return (
    <LocaleProvider direction={rtl ? 'rtl' : 'ltr'}>
      <ThemeProvider value={navTheme}>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        <Stack
          screenOptions={{
            headerTitleStyle: { ...headerFont(600), color: c.ink },
            headerLargeTitleStyle: { ...headerFont(700), color: c.ink },
            headerTintColor: c.action,
            headerStyle: { backgroundColor: c.surface },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: c.ground },
            headerBackButtonDisplayMode: 'minimal',
            // Hidden on screen, but it's what VoiceOver and the long-press menu say (otherwise "(tabs)").
            headerBackTitle: t('common.back'),
          }}
        >
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="sign-in" options={{ headerShown: false }} />
          </Stack.Protected>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="lead/[id]" options={{ title: t('mobile.lead') }} />
            <Stack.Screen name="agenda" options={{ title: t('agenda.title') }} />
            <Stack.Screen name="deals" options={{ title: t('nav.myDeals') }} />
            <Stack.Screen name="deal/[id]" options={{ title: t('mobile.deal') }} />
            <Stack.Screen name="meetings" options={{ title: t('meetings.title') }} />
            <Stack.Screen name="campaigns/index" options={{ title: t('campaigns.insights.title') }} />
            <Stack.Screen name="campaigns/[id]" options={{ title: t('campaigns.campaign') }} />
            <Stack.Screen name="campaigns/leads" options={{ title: t('manage.leads') }} />
            <Stack.Screen name="performance" options={{ title: t('nav.myPerformance') }} />
            <Stack.Screen name="to-collect/index" options={{ title: t('nav.collect') }} />
            <Stack.Screen name="to-collect/[id]" options={{ title: t('nav.collect') }} />
            <Stack.Screen name="work/index" options={{ title: t('hr.mine.title') }} />
            <Stack.Screen name="work/attendance" options={{ title: t('nav.attendance') }} />
            <Stack.Screen name="work/time-off" options={{ title: t('nav.time') }} />
            <Stack.Screen name="work/pay" options={{ title: t('hr.salary') }} />
            <Stack.Screen name="work/letters" options={{ title: t('mobile.letters') }} />
            <Stack.Screen name="work/jobs" options={{ title: t('mobile.jobs') }} />
            <Stack.Screen name="work/file" options={{ title: t('mobile.details') }} />
            <Stack.Screen name="work/requests" options={{ title: t('mobile.requests') }} />
            <Stack.Screen name="profile" options={{ title: t('mobile.profile') }} />
          </Stack.Protected>
        </Stack>
      </ThemeProvider>
    </LocaleProvider>
  );
}
