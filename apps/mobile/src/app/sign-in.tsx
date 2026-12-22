import { ApiError } from '@nova/api-client';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type TextInputInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorText, useAuth } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { usePrefs } from '@/lib/prefs';
import { space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Notice } from '@/ui/bits';
import { Button } from '@/ui/button';
import { Field } from '@/ui/field';
import { Icon, Logo } from '@/ui/icon';
import { Text } from '@/ui/text';

export default function SignIn() {
  const c = useColors();
  const i = useI18n();
  const signIn = useAuth((s) => s.signIn);
  const setLocale = usePrefs((s) => s.setLocale);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pw = useRef<TextInputInstance>(null);

  async function submit() {
    if (!email.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (e) {
      setError(
        e instanceof ApiError && (e.status === 401 || e.status === 400)
          ? i.t('login.wrong')
          : errorText(e, i.t('mobile.offline')),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.ground }}>
      {/* Edge to edge on Android too, so both phones make room for the keyboard themselves. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          contentContainerStyle={s.page}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          <Pressable
            onPress={() => setLocale(i.locale === 'ar' ? 'en' : 'ar')}
            style={s.lang}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={i.locale === 'ar' ? 'English' : 'عربي'}
          >
            <Icon name="globe" size={18} color={c.action} />
            <Text variant="smallStrong" tone="action">
              {i.locale === 'ar' ? 'English' : 'عربي'}
            </Text>
          </Pressable>
          <View style={s.brand}>
            <Logo size={56} ring={c.action} face={c.clock} />
            <Text variant="title" align="center">
              {i.t('mobile.appName')}
            </Text>
            <Text tone="muted" align="center">
              {i.t('login.title')}
            </Text>
          </View>
          <View style={s.form}>
            {error ? <Notice tone="error" text={error} /> : null}
            <Field
              label={i.t('login.email')}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="username"
              returnKeyType="next"
              onSubmitEditing={() => pw.current?.focus()}
              style={{ writingDirection: 'ltr' }}
            />
            <Field
              ref={pw}
              label={i.t('login.password')}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
            />
            <Button
              label={i.t('login.submit')}
              onPress={submit}
              busy={busy}
              disabled={!email.trim() || !password}
              haptic
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: {
    flexGrow: 1,
    padding: space.xl,
    justifyContent: 'center',
    gap: space.xl,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  lang: {
    position: 'absolute',
    top: space.lg,
    end: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
  },
  brand: { alignItems: 'center', gap: space.sm },
  form: { gap: space.lg },
});
