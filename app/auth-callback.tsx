import BrandLogo from '@/assets/images/figma/justipers-logo.svg';
import { CountryPicker } from '@/components/country-picker';
import { FormField } from '@/components/ui/form-field';
import { Text } from '@/components/ui/text';
import { ActiveElsewhereError, AuthError, useAuth } from '@/lib/auth-store';
import { useT } from '@/lib/i18n';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useRouter } from 'expo-router';
import * as React from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';

// Where Google's sign-in page sends the user back ("Lanjut dengan Google"
// on login and sign-up, lib/auth-store.tsx startGoogle). The session comes
// in the URL fragment; this page puts it in place and finishes logging in.
// A brand-new account is first asked for its shop's name and country, as
// on the sign-up form. components/auth-gate.tsx moves on to the Dashboard
// once logged in.
type Phase = 'working' | 'profile' | 'takeOver' | 'error';

export default function AuthCallbackScreen() {
  const { ready, completeGoogle, finishGoogleSignUp, cancelGoogle } = useAuth();
  const t = useT();
  const router = useRouter();
  const [phase, setPhase] = React.useState<Phase>('working');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [nama, setNama] = React.useState('');
  const [namaJastip, setNamaJastip] = React.useState('');
  const [country, setCountry] = React.useState('');
  const started = React.useRef(false);

  async function finish(takeOver = false) {
    setBusy(true);
    try {
      const result = await completeGoogle(takeOver);
      if (result === 'needs_profile') {
        const { data } = await supabase.auth.getUser();
        const meta = (data.user?.user_metadata ?? {}) as Record<string, unknown>;
        const fromGoogle = [meta.full_name, meta.name].find(
          (v): v is string => typeof v === 'string'
        );
        setNama((n) => n || fromGoogle || '');
        setPhase('profile');
      }
    } catch (e) {
      if (e instanceof ActiveElsewhereError) {
        setPhase('takeOver');
        return;
      }
      setError(e instanceof AuthError ? e.message : t('Login dengan Google gagal. Coba lagi.'));
      setPhase('error');
    } finally {
      setBusy(false);
    }
  }

  // Once the saved session (if any) has been read, so the two don't race.
  React.useEffect(() => {
    if (!ready || started.current || Platform.OS !== 'web') return;
    started.current = true;
    (async () => {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const query = new URLSearchParams(window.location.search);
      const failed = hash.get('error_description') ?? query.get('error_description');
      const access = hash.get('access_token');
      const refresh = hash.get('refresh_token');
      // Keep the tokens out of the address bar and history.
      window.history.replaceState(null, '', window.location.pathname);
      if (failed) {
        setError(
          /denied|cancel/i.test(failed)
            ? t('Login dengan Google dibatalkan.')
            : t('Login dengan Google gagal. Coba lagi.')
        );
        setPhase('error');
        return;
      }
      if (access && refresh) {
        const { error: sessionError } = await supabase.auth.setSession({
          access_token: access,
          refresh_token: refresh,
        });
        if (sessionError) {
          setError(t('Login dengan Google gagal. Coba lagi.'));
          setPhase('error');
          return;
        }
      }
      // No tokens: a reload of this page mid-way; carry on with the
      // session already saved, if there is one.
      await finish();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  async function submitProfile() {
    if (!nama.trim() || !namaJastip.trim() || !country || busy) return;
    setBusy(true);
    setError('');
    try {
      await finishGoogleSignUp({ nama: nama.trim(), namaJastip: namaJastip.trim(), country });
    } catch (e) {
      setError(e instanceof AuthError ? e.message : t('Terjadi kesalahan. Coba lagi sebentar lagi.'));
    } finally {
      setBusy(false);
    }
  }

  async function backToLogin() {
    await cancelGoogle();
    router.replace('/login');
  }

  const profileValid = nama.trim().length > 0 && namaJastip.trim().length > 0 && country.length > 0;

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-white"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View className="items-center gap-[13px] px-[10px] pt-[57px]">
        <BrandLogo width={161.78} height={56} />
        <Text className="text-center font-poppins text-[15px] text-neutral-900">
          {t('Kelola jastip tanpa ribet!')}
        </Text>
      </View>

      <View className="mt-[54px] flex-1 overflow-hidden rounded-t-[110px] bg-orange-500">
        <ScrollView
          className="flex-1"
          contentContainerClassName="grow items-center px-[10px] pb-[32px] pt-[85px]"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View className="w-full max-w-[271px] gap-[21px]">
            {phase === 'working' ? (
              <Text className="text-center font-inter-semibold text-[14px] text-neutral-50">
                {t('Menghubungkan akun Google...')}
              </Text>
            ) : phase === 'profile' ? (
              <>
                <Text className="font-inter-bold text-[16px] text-neutral-50">
                  {t('Satu langkah lagi!')}
                </Text>
                <Text className="font-inter text-[12px] text-neutral-50">
                  {t('Akun Google kamu sudah terhubung. Lengkapi data jastip kamu untuk mulai.')}
                </Text>
                <View className="w-full gap-[10px]">
                  <FormField
                    label={t('Nama')}
                    value={nama}
                    onChangeText={setNama}
                    placeholder={t('Nama Lengkap')}
                  />
                  <FormField
                    label={t('Nama Jastip')}
                    value={namaJastip}
                    onChangeText={setNamaJastip}
                    placeholder={t('Nama Jastip')}
                  />
                  <CountryPicker value={country} onChange={setCountry} />
                </View>
                {error ? (
                  <Text className="font-inter-semibold text-[10px] text-neutral-50">{error}</Text>
                ) : null}
                <Pressable
                  onPress={submitProfile}
                  disabled={!profileValid || busy}
                  accessibilityRole="button"
                  className={cn(
                    'w-full items-center justify-center rounded-[12px] px-[10px] py-[16px]',
                    profileValid ? 'bg-neutral-50 shadow-md shadow-black/15' : 'bg-orange-600'
                  )}>
                  <Text
                    className={cn(
                      'font-inter-semibold text-[14px]',
                      profileValid ? 'text-orange-500' : 'text-orange-700'
                    )}>
                    {busy ? t('Memproses...') : t('Mulai')}
                  </Text>
                </Pressable>
                <Pressable onPress={backToLogin} accessibilityRole="button" className="self-center">
                  <Text className="font-inter text-[12px] text-neutral-50 underline">
                    {t('Batal')}
                  </Text>
                </Pressable>
              </>
            ) : phase === 'takeOver' ? (
              <>
                <Text className="font-inter text-[13px] leading-[20px] text-neutral-50">
                  {t(
                    'Akun ini sedang aktif di browser/perangkat lain. Apakah kamu mau keluar dari browser lain dan login di sini? Jika setuju, akunmu di browser lain akan secara otomatis keluar.'
                  )}
                </Text>
                <View className="flex-row gap-[10px]">
                  <Pressable
                    onPress={backToLogin}
                    disabled={busy}
                    accessibilityRole="button"
                    className="flex-1 items-center justify-center rounded-[8px] border border-neutral-50 p-[10px]">
                    <Text className="font-inter-semibold text-[12px] text-neutral-50">
                      {t('Tidak setuju')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => finish(true)}
                    disabled={busy}
                    accessibilityRole="button"
                    className="flex-1 items-center justify-center rounded-[8px] bg-neutral-50 p-[10px]">
                    <Text className="font-inter-semibold text-[12px] text-orange-500">
                      {busy ? t('Memproses...') : t('Setuju')}
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                <Text className="text-center font-inter-semibold text-[14px] text-neutral-50">
                  {error}
                </Text>
                <Pressable
                  onPress={backToLogin}
                  accessibilityRole="button"
                  className="w-full items-center justify-center rounded-[12px] bg-neutral-50 px-[10px] py-[16px]">
                  <Text className="font-inter-semibold text-[14px] text-orange-500">
                    {t('Kembali ke login')}
                  </Text>
                </Pressable>
              </>
            )}
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}
