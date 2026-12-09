import GoogleG from '@/assets/images/google-g.svg';
import { Text } from '@/components/ui/text';
import { AuthError, useAuth } from '@/lib/auth-store';
import { useT } from '@/lib/i18n';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';

// "Lanjut dengan Google", under the login and sign-up forms (web only).
// Leaves for Google's sign-in page; app/auth-callback.tsx finishes it.
// `remember` = the login form's "Tetap masuk"; sign-up keeps the session.
export function GoogleButton({ remember }: { remember: boolean }) {
  const { startGoogle } = useAuth();
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  if (Platform.OS !== 'web') return null;

  async function go() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await startGoogle(remember);
      // The browser is now leaving for Google; stay busy until it does.
    } catch (e) {
      setError(e instanceof AuthError ? e.message : t('Login dengan Google gagal. Coba lagi.'));
      setBusy(false);
    }
  }

  return (
    <View className="w-full gap-[12px]">
      <View className="flex-row items-center gap-[10px]">
        <View className="h-px flex-1 bg-orange-300" />
        <Text className="font-inter text-[12px] text-neutral-50">{t('atau')}</Text>
        <View className="h-px flex-1 bg-orange-300" />
      </View>
      <Pressable
        onPress={go}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ busy }}
        className="w-full flex-row items-center justify-center gap-[10px] rounded-[12px] bg-white px-[10px] py-[14px]">
        <GoogleG width={20} height={20} />
        <Text className="font-inter-semibold text-[14px] text-neutral-800">
          {busy ? t('Membuka Google...') : t('Lanjut dengan Google')}
        </Text>
      </Pressable>
      {error ? (
        <Text className="font-inter-semibold text-[10px] text-neutral-50">{error}</Text>
      ) : null}
    </View>
  );
}
