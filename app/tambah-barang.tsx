import CameraIcon from '@/assets/images/figma/icon-camera.svg';
import CaretCircleLeftIcon from '@/assets/images/figma/icon-caret-circle-left.svg';
import { useOrderFormGate } from '@/components/order-form-gate';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { eventCurrency, formatForeign, parseDecimal } from '@/lib/currency';
import { useEvents } from '@/lib/events-store';
import { useLanguage } from '@/lib/i18n';
import {
  amountKeyboard,
  cleanAmountInput,
  currencyLabel,
  decimalsOf,
  formatAmountInput,
  formatMoney,
  parseAmount,
  roundMoney,
} from '@/lib/money';
import {
  addSaleItem,
  getSaleItem,
  hargaKePelanggan,
  loadFeePref,
  loadPhoto,
  markShared,
  nextKode,
  type SaleItem,
  saveFeePref,
  updateSaleItem,
  useSaleItems,
} from '@/lib/sale-items';
import { saleCaption } from '@/lib/sale-caption';
import { saleItemLink, useSaleCatalog } from '@/lib/sale-catalog';
import {
  canSharePosts,
  downloadPosts,
  renderSalePost,
  sharePosts,
  shrinkPhoto,
} from '@/lib/sale-post-image';
import { useSettings } from '@/lib/settings-store';
import { cn } from '@/lib/utils';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as React from 'react';
import { Animated, Easing, Image, Platform, Pressable, ScrollView, View } from 'react-native';

// PROTOTYPE (branch prototype/sale-items): add or edit one sale item.
// Built for speed while walking an event: the camera opens from the big
// box, the fee is remembered from the last item, and the finished WhatsApp
// image (photo + price + code) is previewed live as the price is typed.

/**
 * Runs the save, and if it fails, tries again once the page is back in
 * front: on iPhone, switching to WhatsApp from the share sheet pauses
 * Safari, which can abort a database write that was still running.
 */
async function withRetry<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (err) {
      if (i >= attempts) throw err;
      if (document.visibilityState !== 'visible') {
        await new Promise<void>((resolve) => {
          const onVisible = () => {
            if (document.visibilityState !== 'visible') return;
            document.removeEventListener('visibilitychange', onVisible);
            resolve();
          };
          document.addEventListener('visibilitychange', onVisible);
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

/** Opens the phone camera (or the gallery) through a file input: web only.
 * The input is kept in the page until a photo comes back: iPhone Safari
 * drops a detached input while the camera is open, so "Use Photo" did
 * nothing. */
let pickerInput: HTMLInputElement | null = null;
function pickImage(useCamera: boolean) {
  return new Promise<File | null>((resolve) => {
    pickerInput?.remove();
    const input = document.createElement('input');
    pickerInput = input;
    input.type = 'file';
    input.accept = 'image/*';
    if (useCamera) input.setAttribute('capture', 'environment');
    input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;';
    document.body.appendChild(input);
    let done = false;
    const finish = (file: File | null) => {
      if (done) return;
      done = true;
      resolve(file);
      setTimeout(() => {
        input.remove();
        if (pickerInput === input) pickerInput = null;
      }, 0);
    };
    const onPicked = () => {
      const file = input.files?.[0];
      if (file) finish(file);
    };
    input.addEventListener('change', onPicked);
    input.addEventListener('input', onPicked);
    input.addEventListener('cancel', () => finish(null));
    input.click();
  });
}

export default function TambahBarangScreen() {
  const router = useRouter();
  const { t, language } = useLanguage();
  const { getEvent } = useEvents();
  const { userProfile, logoJastip } = useSettings();
  const { eventId, itemId } = useLocalSearchParams<{ eventId?: string; itemId?: string }>();
  const event = eventId ? getEvent(eventId) : undefined;
  const currency = eventCurrency(event);
  const items = useSaleItems(eventId);
  const editing = !!itemId;
  const shopName = userProfile.namaJastip || 'Jastip by Juli';
  const isWeb = Platform.OS === 'web';

  const [existing, setExisting] = React.useState<SaleItem | null>(null);
  const [photo, setPhoto] = React.useState<Blob | null>(null);
  const [photoChanged, setPhotoChanged] = React.useState(false);
  const [nama, setNama] = React.useState('');
  const [hargaText, setHargaText] = React.useState('');
  const [normalText, setNormalText] = React.useState('');
  const [feeType, setFeeType] = React.useState<SaleItem['feeType']>('percent');
  const [feeText, setFeeText] = React.useState('');
  const [bulatkan, setBulatkan] = React.useState(true);
  const [post, setPost] = React.useState<Blob | null>(null);
  const [postUrl, setPostUrl] = React.useState<string | null>(null);
  // Width / height of the finished image: it follows the photo's own shape.
  const [postRatio, setPostRatio] = React.useState(1080 / 1350);
  const [busy, setBusy] = React.useState(false);
  // The "saved" pop-up after Simpan & tambah barang lain.
  const [savedPopup, setSavedPopup] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');
  // Code shown on the image: the item's own when editing, else the next free one.
  const [kode, setKode] = React.useState('');

  // Load the fee choice from the last item, or the item being edited.
  React.useEffect(() => {
    if (editing && eventId && itemId) {
      getSaleItem(eventId, itemId).then(async (item) => {
        if (!item) return;
        setExisting(item);
        setKode(item.kode);
        setNama(item.nama);
        setHargaText(
          currency.foreign && item.hargaAsliAsing !== undefined
            ? String(item.hargaAsliAsing)
            : String(item.hargaAsli)
        );
        setNormalText(item.hargaNormal ? String(item.hargaNormal) : '');
        setFeeType(item.feeType);
        setFeeText(String(item.feeValue));
        setBulatkan(item.bulatkan);
        setPhoto(await loadPhoto(`${item.id}:foto`));
      });
    } else {
      loadFeePref().then((pref) => {
        setFeeType(pref.feeType);
        setFeeText(pref.feeValue);
        setBulatkan(pref.bulatkan);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, itemId]);

  React.useEffect(() => {
    if (!editing && items) setKode(nextKode(items));
  }, [editing, items]);

  // Back to Barang jualan; after a page refresh there's no history, so go there directly.
  function goBack() {
    if (router.canGoBack()) router.back();
    else if (eventId) router.replace({ pathname: '/barang-jualan', params: { eventId } });
    else router.replace('/dashboard');
  }

  // Prices: typed in the event's currency, everything else in the shop's.
  const typed = currency.foreign ? parseDecimal(hargaText) : parseAmount(hargaText);
  const hargaAsli = roundMoney(typed * currency.kurs);
  const feeValue = parseAmount(feeText);
  const whole = decimalsOf() === 0;
  const harga = hargaKePelanggan(hargaAsli, feeType, feeValue, bulatkan, whole);
  const fee = harga - hargaAsli;
  // Harga normal (outside the event), compared only when it's higher.
  const hargaNormal = parseAmount(normalText);
  const compare = hargaNormal > 0 && hargaAsli > 0 && hargaNormal > harga;
  const hematPersen = compare ? Math.floor(((hargaNormal - harga) / hargaNormal) * 100) : 0;

  // The caption's order link points at the event's list on the server
  // (lib/sale-catalog.ts), kept in step with the saved items. The new item
  // joins it once saved; the link itself is known already.
  const gate = useOrderFormGate(event);
  const { catalogId, failed: catalogFailed } = useSaleCatalog(event, items, gate.published);
  const itemLink = catalogId && kode ? saleItemLink(catalogId, kode) : undefined;

  // Draw the WhatsApp image again shortly after anything on it changes.
  React.useEffect(() => {
    if (!photo || !kode || !isWeb) {
      setPost(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      renderSalePost({
        photo,
        kode,
        nama,
        harga: hargaAsli > 0 ? formatMoney(harga) : t('Harga belum diisi'),
        hargaNormal: compare ? formatMoney(hargaNormal) : null,
        hemat: compare && hematPersen >= 1 ? t('Hemat {n}%', { n: hematPersen }) : null,
        note: t('Sudah termasuk fee jastip'),
        shopName,
        logo: logoJastip,
      })
        .then(({ blob, width, height }) => {
          if (!alive) return;
          setPost(blob);
          setPostRatio(width / height);
          setPostUrl((old) => {
            if (old) URL.revokeObjectURL(old);
            return URL.createObjectURL(blob);
          });
        })
        .catch(() => alive && setError(t('Gambar gagal dibuat. Coba foto lain.')));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo, kode, nama, harga, hargaAsli, compare, hargaNormal, hematPersen, shopName, logoJastip, language]);

  async function handlePick(useCamera: boolean) {
    if (!isWeb) {
      setError(t('Fitur ini baru tersedia di versi web.'));
      return;
    }
    const file = await pickImage(useCamera);
    if (!file) return;
    setError('');
    try {
      setPhoto(await shrinkPhoto(file));
      setPhotoChanged(true);
    } catch {
      setError(t('Foto tidak berhasil diproses. Coba pilih foto lain.'));
    }
  }

  function input() {
    return {
      nama: nama.trim(),
      hargaAsli,
      ...(currency.foreign ? { hargaAsliAsing: typed } : {}),
      feeType,
      feeValue,
      bulatkan,
      hargaPelanggan: harga,
      ...(hargaNormal > 0 ? { hargaNormal } : {}),
    };
  }

  function validate() {
    if (!photo) return t('Ambil foto produk dulu.');
    if (hargaAsli <= 0) return t('Isi harga di event dulu.');
    if (!post) return t('Gambar masih dibuat, tunggu sebentar.');
    return '';
  }

  // Saves the item; the share sheet opens in the same tap (browsers only
  // allow it during the tap), so it's called before the save finishes.
  async function handleSave(share: boolean) {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    if (!eventId || !photo || !post || busy) return;
    // Sharing needs the event's order form active (the caption links to it).
    if (share && !gate.check()) return;
    if (share && !itemLink) {
      setError(
        catalogFailed
          ? t('Link order belum bisa dibuat. Cek koneksi internet, lalu coba lagi.')
          : t('Menyiapkan link order, tunggu sebentar lalu tap lagi.')
      );
      return;
    }
    setError('');
    setBusy(true);
    saveFeePref({ feeType, feeValue: feeText, bulatkan });
    const values = input();
    const save = () =>
      existing
        ? updateSaleItem(eventId, existing.id, values, photoChanged ? photo : null, post).then(
            () => existing
          )
        : addSaleItem(eventId, kode, values, photo, post);
    const saving = withRetry(save);

    let shared: 'shared' | 'cancelled' | 'unsupported' | null = null;
    if (share) {
      const file = { blob: post, name: `${kode}.jpg` };
      shared = await sharePosts(
        [file],
        saleCaption([{ nama: nama.trim(), kode, hargaPelanggan: harga, link: itemLink }], t)
      );
      if (shared === 'unsupported') downloadPosts([file]);
    }
    try {
      const saved = await saving;
      if (shared === 'shared') await markShared(eventId, [saved.id]);
    } catch (err) {
      setBusy(false);
      const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      setError(`${t('Barang gagal disimpan. Coba lagi.')} (${detail})`);
      return;
    }
    setBusy(false);

    if (share || editing) {
      goBack();
      return;
    }
    // "Simpan, tambah lagi": a clean form for the next item, fee kept.
    setSavedPopup(
      t('{nama} telah berhasil disimpan', { nama: values.nama || kode })
    );
    setPhoto(null);
    setPhotoChanged(false);
    setNama('');
    setHargaText('');
    setNormalText('');
  }

  if (!event) {
    return (
      <View className="flex-1 items-center justify-center bg-white px-[20px]">
        <Text className="font-inter-bold text-[16px] text-neutral-900">
          {t('Event tidak ditemukan')}
        </Text>
      </View>
    );
  }

  const hargaDisplay = currency.foreign
    ? hargaText
    : formatAmountInput(hargaText);

  return (
    <View className="flex-1 bg-white">
      <View className="flex-row items-center gap-[5px] px-[20px] pt-[20px]">
        <Pressable onPress={goBack} hitSlop={8}>
          <CaretCircleLeftIcon width={24} height={24} />
        </Pressable>
        <Text numberOfLines={1} className="flex-1 font-inter-bold text-[16px] text-[#5d5d5d]">
          {editing ? t('Edit barang {kode}', { kode }) : t('Tambah barang')}
        </Text>
        {kode ? (
          <View className="rounded-[99px] bg-orange-500 px-[10px] py-[2px]">
            <Text className="font-inter-bold text-[12px] text-white">{kode}</Text>
          </View>
        ) : null}
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-[16px] px-[20px] pb-[40px] pt-[16px]">
        {/* The photo, or once there is one, the finished WhatsApp image. */}
        {photo ? (
          <View className="gap-[8px]">
            {postUrl ? (
              <Image
                source={{ uri: postUrl }}
                resizeMode="contain"
                accessibilityLabel={t('Pratinjau gambar WhatsApp')}
                className="w-full rounded-[12px] bg-neutral-100"
                style={{ aspectRatio: postRatio }}
              />
            ) : (
              <View
                className="w-full items-center justify-center rounded-[12px] bg-neutral-100"
                style={{ aspectRatio: postRatio }}>
                <Text className="font-inter text-[12px] text-neutral-500">
                  {t('Menyiapkan gambar...')}
                </Text>
              </View>
            )}
            <View className="flex-row gap-[8px]">
              <Pressable
                onPress={() => handlePick(true)}
                className="flex-1 items-center rounded-[8px] border border-neutral-400 p-[10px]">
                <Text className="font-inter text-[12px] text-neutral-800">{t('Foto ulang')}</Text>
              </Pressable>
              <Pressable
                onPress={() => handlePick(false)}
                className="flex-1 items-center rounded-[8px] border border-neutral-400 p-[10px]">
                <Text className="font-inter text-[12px] text-neutral-800">
                  {t('Pilih dari galeri')}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View className="gap-[8px]">
            <Pressable
              onPress={() => handlePick(true)}
              accessibilityRole="button"
              className="h-[220px] items-center justify-center gap-[10px] rounded-[12px] border-2 border-dashed border-orange-300 bg-orange-50">
              <CameraIcon width={40} height={40} />
              <Text className="font-inter-semibold text-[14px] text-orange-600">
                {t('Ambil foto produk')}
              </Text>
            </Pressable>
            <Pressable onPress={() => handlePick(false)} hitSlop={8} className="self-center">
              <Text className="font-inter text-[12px] text-orange-500 underline">
                {t('atau pilih dari galeri')}
              </Text>
            </Pressable>
          </View>
        )}

        <Field label={t('Nama produk (opsional)')}>
          <Input
            value={nama}
            onChangeText={setNama}
            placeholder={t('Contoh: Tumbler Starbucks Sakura')}
            placeholderTextColor="#9ca3af"
            className="h-auto min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-neutral-800 shadow-none"
          />
        </Field>

        <Field label={t('Harga di event')}>
          <Text className="font-inter text-[14px] text-neutral-400">{currency.code}</Text>
          <Input
            value={hargaDisplay}
            onChangeText={(v) =>
              setHargaText(currency.foreign ? v.replace(/[^0-9.,]/g, '') : cleanAmountInput(v))
            }
            placeholder="0"
            placeholderTextColor="#9ca3af"
            keyboardType={currency.foreign ? 'decimal-pad' : amountKeyboard()}
            inputMode={currency.foreign ? 'decimal' : decimalsOf() === 0 ? 'numeric' : 'decimal'}
            accessibilityLabel={t('Harga di event')}
            className="h-auto min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-neutral-800 shadow-none"
          />
        </Field>
        {currency.foreign && typed > 0 ? (
          <Text className="-mt-[10px] font-inter text-[10px] text-neutral-700">
            {t('{foreign} ≈ {price} (kurs 1 {code} = {rate})', {
              foreign: formatForeign(typed, currency.code),
              price: formatMoney(hargaAsli),
              code: currency.code,
              rate: formatMoney(currency.kurs),
            })}
          </Text>
        ) : null}

        <View className="gap-[4px]">
          <Text className="font-inter text-[12px] text-neutral-800">{t('Fee Jastip')}</Text>
          <View className="flex-row gap-[8px]">
            <View className="flex-1 flex-row rounded-[8px] bg-neutral-200 p-[3px]">
              {(['percent', 'flat'] as const).map((type) => (
                <Pressable
                  key={type}
                  onPress={() => {
                    if (type !== feeType) setFeeText('');
                    setFeeType(type);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: feeType === type }}
                  className={cn(
                    'flex-1 items-center justify-center rounded-[6px] py-[8px]',
                    feeType === type && 'bg-white'
                  )}>
                  <Text
                    className={cn(
                      'font-inter-semibold text-[12px]',
                      feeType === type ? 'text-neutral-900' : 'text-neutral-600'
                    )}>
                    {type === 'percent'
                      ? t('Pakai %')
                      : t('Pakai {currency}', { currency: currencyLabel() })}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View className="flex-1 flex-row items-center gap-[4px] rounded-[8px] border border-neutral-400 bg-white px-[10px]">
              {feeType === 'flat' ? (
                <Text className="font-inter text-[14px] text-neutral-400">{currencyLabel()}</Text>
              ) : null}
              <Input
                value={feeType === 'flat' ? formatAmountInput(feeText) : feeText}
                onChangeText={(v) =>
                  setFeeText(feeType === 'flat' ? cleanAmountInput(v) : v.replace(/[^0-9.]/g, ''))
                }
                placeholder="0"
                placeholderTextColor="#9ca3af"
                keyboardType="decimal-pad"
                inputMode="decimal"
                accessibilityLabel={t('Fee Jastip')}
                className="h-auto min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-neutral-800 shadow-none"
              />
              {feeType === 'percent' ? (
                <Text className="font-inter text-[14px] text-neutral-400">%</Text>
              ) : null}
            </View>
          </View>
        </View>

        <Pressable
          onPress={() => setBulatkan(!bulatkan)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: bulatkan }}
          className="flex-row items-center gap-[8px]">
          <View
            className={cn(
              'size-[18px] items-center justify-center rounded-[4px] border',
              bulatkan ? 'border-orange-500 bg-orange-500' : 'border-neutral-400 bg-white'
            )}>
            {bulatkan ? <Text className="font-inter-bold text-[12px] text-white">✓</Text> : null}
          </View>
          <Text className="font-inter text-[12px] text-neutral-800">
            {whole
              ? t('Bulatkan ke atas ke ribuan terdekat')
              : t('Bulatkan ke atas ke angka bulat')}
          </Text>
        </Pressable>

        {/* The usual price outside the event, for the comparison on the image. */}
        <View className="gap-[4px]">
          <Field label={t('Harga normal di luar event (opsional)')}>
            <Text className="font-inter text-[14px] text-neutral-400">{currencyLabel()}</Text>
            <Input
              value={formatAmountInput(normalText)}
              onChangeText={(v) => setNormalText(cleanAmountInput(v))}
              placeholder="0"
              placeholderTextColor="#9ca3af"
              keyboardType={amountKeyboard()}
              inputMode={decimalsOf() === 0 ? 'numeric' : 'decimal'}
              accessibilityLabel={t('Harga normal di luar event (opsional)')}
              className="h-auto min-w-0 flex-1 border-0 bg-transparent p-0 text-[14px] text-neutral-800 shadow-none"
            />
          </Field>
          <Text
            className={cn(
              'font-inter text-[10px]',
              hargaNormal > 0 && hargaAsli > 0 && !compare ? 'text-red-500' : 'text-neutral-600'
            )}>
            {hargaNormal > 0 && hargaAsli > 0 && !compare
              ? t('Harga normal tidak lebih mahal dari harga ke pelanggan, jadi tidak ditampilkan di gambar.')
              : t('Harga barang ini di toko biasa. Ditampilkan dicoret di gambar, supaya pelanggan lihat hematnya.')}
          </Text>
        </View>

        {/* Harga ke pelanggan: what goes on the image. */}
        <View className="gap-[4px] rounded-[12px] bg-orange-50 p-[14px]">
          <Text className="font-inter text-[12px] text-neutral-700">
            {t('Harga ke pelanggan')}
          </Text>
          <View className="flex-row flex-wrap items-baseline gap-x-[10px]">
            <Text className="font-inter-bold text-[24px] text-orange-600">
              {hargaAsli > 0 ? formatMoney(harga) : '–'}
            </Text>
            {compare ? (
              <Text className="font-inter-semibold text-[14px] text-neutral-500 line-through">
                {formatMoney(hargaNormal)}
              </Text>
            ) : null}
            {compare && hematPersen >= 1 ? (
              <View className="rounded-[99px] bg-red-600 px-[8px] py-[1px]">
                <Text className="font-inter-bold text-[11px] text-white">
                  {t('Hemat {n}%', { n: hematPersen })}
                </Text>
              </View>
            ) : null}
          </View>
          {hargaAsli > 0 ? (
            <Text className="font-inter text-[11px] text-neutral-600">
              {t('Harga di event {asli} + fee {fee}', {
                asli: formatMoney(hargaAsli),
                fee: formatMoney(fee),
              })}
            </Text>
          ) : null}
        </View>

        {/* The caption that goes with the image. */}
        {hargaAsli > 0 ? (
          <View className="gap-[4px]">
            <Text className="font-inter text-[12px] text-neutral-800">{t('Caption WhatsApp')}</Text>
            <View className="rounded-[8px] bg-[#e7fbe0] p-[10px]">
              <Text className="font-inter text-[12px] text-neutral-900">
                {saleCaption([{ nama, kode, hargaPelanggan: harga, link: itemLink }], t)}
              </Text>
            </View>
          </View>
        ) : null}

        {error ? <Text className="font-inter text-[12px] text-red-500">{error}</Text> : null}
        {gate.notice ? (
          <Text className="font-inter-semibold text-[12px] text-orange-600">{gate.notice}</Text>
        ) : null}

        <View className="gap-[8px]">
          <Pressable
            onPress={() => handleSave(true)}
            disabled={busy}
            accessibilityRole="button"
            className={cn(
              'items-center rounded-[12px] bg-orange-500 px-[10px] py-[16px]',
              busy && 'opacity-50'
            )}>
            <Text className="font-inter-semibold text-[14px] text-white">
              {busy ? t('Menyimpan...') : t('Simpan & bagikan ke WhatsApp')}
            </Text>
          </Pressable>
          <Text className="text-center font-inter text-[11px] text-neutral-500">
            {canSharePosts
              ? t(
                  'Di WhatsApp, centang grup pelanggan dan "Status saya" sekaligus. Caption juga disalin: kalau tidak ikut terkirim, tinggal tempel.'
                )
              : t('Perangkat ini tidak bisa membuka menu bagikan; gambar akan diunduh.')}
          </Text>
          {!editing ? (
            <Pressable
              onPress={() => handleSave(false)}
              disabled={busy}
              accessibilityRole="button"
              className="items-center rounded-[12px] border border-orange-500 px-[10px] py-[14px]">
              <Text className="font-inter-semibold text-[14px] text-orange-500">
                {t('Simpan & tambah barang lain')}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => handleSave(false)}
              disabled={busy}
              accessibilityRole="button"
              className="items-center rounded-[12px] border border-orange-500 px-[10px] py-[14px]">
              <Text className="font-inter-semibold text-[14px] text-orange-500">
                {t('Simpan saja')}
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
      <SavedPopup message={savedPopup} onDone={() => setSavedPopup(null)} />
      {gate.dialog}
    </View>
  );
}

const POPUP_FADE_MS = 300;
const POPUP_SHOW_MS = 3000;

/** Fades in, stays 3 seconds, fades out. Taps go through it. */
function SavedPopup({ message, onDone }: { message: string | null; onDone: () => void }) {
  const opacity = React.useRef(new Animated.Value(0)).current;
  React.useEffect(() => {
    if (!message) return;
    opacity.setValue(0);
    const run = Animated.sequence([
      Animated.timing(opacity, {
        toValue: 1,
        duration: POPUP_FADE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.delay(POPUP_SHOW_MS),
      Animated.timing(opacity, {
        toValue: 0,
        duration: POPUP_FADE_MS,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false,
      }),
    ]);
    run.start(({ finished }) => finished && onDone());
    return () => run.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message]);
  if (!message) return null;
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0 items-center justify-center px-[40px]">
      <Animated.View
        // Animated.View takes no className, hence the inline style.
        style={{
          opacity,
          transform: [
            { scale: opacity.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) },
          ],
          alignItems: 'center',
          gap: 10,
          borderRadius: 16,
          backgroundColor: 'rgba(23, 23, 23, 0.9)',
          paddingHorizontal: 24,
          paddingVertical: 20,
        }}
        accessibilityLiveRegion="polite">
        <View className="size-[40px] items-center justify-center rounded-full bg-green-500">
          <Text className="font-inter-bold text-[22px] text-white">✓</Text>
        </View>
        <Text className="text-center font-inter-semibold text-[14px] text-white">{message}</Text>
      </Animated.View>
    </View>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="gap-[4px]">
      <Text className="font-inter text-[12px] text-neutral-800">{label}</Text>
      <View className="flex-row items-center gap-[6px] rounded-[8px] border border-neutral-400 bg-white p-[10px]">
        {children}
      </View>
    </View>
  );
}
