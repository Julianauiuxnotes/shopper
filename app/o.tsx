import CaretCircleLeftIcon from '@/assets/images/figma/icon-caret-circle-left.svg';
import MagnifyingGlassIcon from '@/assets/images/figma/icon-magnifying-glass.svg';
import PaperPlaneTiltIcon from '@/assets/images/figma/icon-paper-plane-tilt.svg';
import SparkleIcon from '@/assets/images/figma/icon-sparkle.svg';
import BrandLogo from '@/assets/images/figma/justipers-logo.svg';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { parseLinkLanguage, useLinkLanguage } from '@/lib/i18n';
import {
  fetchSaleCatalog,
  type KnownCustomer,
  lookupCustomer,
  parseSaleItemFragment,
} from '@/lib/sale-catalog';
import { decodeOrderFormInfo, type OrderFormInfo } from '@/lib/order-form-link';
import { submitOrder, type SubmittedOrder } from '@/lib/order-inbox';
import { cn } from '@/lib/utils';
import { useLocalSearchParams } from 'expo-router';
import Head from 'expo-router/head';
import * as React from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';

// The customer's side of an event's "Bagikan form order jastip" link
// (Figma section 63:4140 "ORDER FORM - CUSTOMER SIDE"): a public order
// form, opened from the link the jastiper shares on Event Detail. Like
// the public receipt (app/r.tsx) it is not part of the jastiper's app —
// no login, nothing read from this device's storage; the event details
// come out of the link itself (lib/order-form-link.ts).
//
// "Buat pesanan" sends the order to the jastiper's order inbox on the
// server (lib/order-inbox.ts); the jastiper's app collects it from there
// and it shows up as a new order on the event. The bukti has no order
// number, unlike Figma's: numbers are assigned by the jastiper's app when
// it collects the order, after this page is done.
//
// Not shown from Figma: the jastiper's logo and the event photo. Both
// are images stored on the jastiper's device and can't travel in a link.
//
// `?l=en` shows the form in English (see lib/i18n.tsx).

type ItemDraft = { key: string; namaProduk: string; jumlah: string };

let nextItemKey = 0;
function blankItem(): ItemDraft {
  nextItemKey += 1;
  return { key: `item-${nextItemKey}`, namaProduk: '', jumlah: '' };
}

function PoweredBy({ className }: { className?: string }) {
  return (
    <View className={cn('items-end', className)}>
      <Text className="font-poppins text-[7px] leading-[10px] text-orange-500">Powered by:</Text>
      <BrandLogo width={46.22} height={16} />
    </View>
  );
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="flex-row items-start gap-[3px] px-[16px]">
      <Text className="w-[131px] font-inter text-[12px] text-neutral-800">{label}</Text>
      <Text className="flex-1 font-inter text-[12px] text-neutral-800">: {children}</Text>
    </View>
  );
}

type SavedCustomer = {
  nama: string;
  alamat: string;
  whatsapp: string;
  metodePengiriman: 'instant' | 'ekspedisi';
};
const CUSTOMER_KEY = 'justipers-customer';

function readSavedCustomer(): SavedCustomer | null {
  try {
    if (Platform.OS !== 'web') return null;
    const raw = window.localStorage.getItem(CUSTOMER_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<SavedCustomer>;
    if (
      typeof v.nama !== 'string' ||
      typeof v.alamat !== 'string' ||
      typeof v.whatsapp !== 'string'
    )
      return null;
    return {
      nama: v.nama,
      alamat: v.alamat,
      whatsapp: v.whatsapp.replace(/\D/g, ''),
      metodePengiriman: v.metodePengiriman === 'ekspedisi' ? 'ekspedisi' : 'instant',
    };
  } catch {
    return null;
  }
}

function saveCustomer(customer: SavedCustomer) {
  try {
    if (Platform.OS === 'web') window.localStorage.setItem(CUSTOMER_KEY, JSON.stringify(customer));
  } catch {
    // storage blocked (private mode): they type it again next time.
  }
}

function PickedItemCard({
  item,
  jumlah,
  onMinus,
  onPlus,
  minusLabel,
  plusLabel,
}: {
  item: { kode: string; nama: string; harga: string };
  jumlah: number;
  onMinus: () => void;
  onPlus: () => void;
  minusLabel: string;
  plusLabel: string;
}) {
  return (
    <View className="flex-row items-center gap-[10px] rounded-[10px] border border-orange-300 bg-orange-50 p-[12px]">
      <View className="flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <View className="rounded-[99px] bg-orange-500 px-[7px] py-[1px]">
            <Text className="font-inter-bold text-[10px] text-white">{item.kode}</Text>
          </View>
          <Text
            numberOfLines={2}
            className="flex-1 font-inter-semibold text-[12px] text-neutral-900">
            {item.nama || item.kode}
          </Text>
        </View>
        <Text className="font-inter-bold text-[14px] text-orange-600">{item.harga}</Text>
      </View>
      <View className="flex-row items-center gap-[6px]">
        <Pressable
          onPress={onMinus}
          accessibilityRole="button"
          accessibilityLabel={minusLabel}
          className="size-[30px] items-center justify-center rounded-full border border-orange-400 bg-white">
          <Text className="font-inter-bold text-[16px] text-orange-500">−</Text>
        </Pressable>
        <Text className="w-[28px] text-center font-inter-bold text-[16px] text-neutral-900">
          {jumlah}
        </Text>
        <Pressable
          onPress={onPlus}
          accessibilityRole="button"
          accessibilityLabel={plusLabel}
          className="size-[30px] items-center justify-center rounded-full bg-orange-500">
          <Text className="font-inter-bold text-[16px] text-white">+</Text>
        </Pressable>
      </View>
    </View>
  );
}

// What this customer ordered at an event from this phone, newest last.
// Kept only in this browser, like their details above.
type PastOrder = { at: string; items: Array<{ namaProduk: string; jumlah: number }> };
const pastKey = (inboxId: string, kodeEvent: string) => `justipers-orders:${inboxId}:${kodeEvent}`;

function readPastOrders(inboxId: string, kodeEvent: string): PastOrder[] {
  try {
    if (Platform.OS !== 'web') return [];
    const raw = window.localStorage.getItem(pastKey(inboxId, kodeEvent));
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list)
      ? list.filter(
          (o): o is PastOrder => !!o && typeof o.at === 'string' && Array.isArray(o.items)
        )
      : [];
  } catch {
    return [];
  }
}

function savePastOrder(
  inboxId: string,
  kodeEvent: string,
  items: Array<{ namaProduk: string; jumlah: number }>
) {
  const list = [
    ...readPastOrders(inboxId, kodeEvent),
    {
      at: new Date().toISOString(),
      items: items.map(({ namaProduk, jumlah }) => ({ namaProduk, jumlah })),
    },
  ].slice(-30);
  try {
    if (Platform.OS === 'web')
      window.localStorage.setItem(pastKey(inboxId, kodeEvent), JSON.stringify(list));
  } catch {
    // storage blocked: nothing to show next time.
  }
  return list;
}

/** Same product across past orders added up, in first-ordered order. */
function totalPastItems(orders: PastOrder[]) {
  const totals = new Map<string, number>();
  for (const order of orders)
    for (const item of order.items)
      totals.set(item.namaProduk, (totals.get(item.namaProduk) ?? 0) + item.jumlah);
  return [...totals].map(([namaProduk, jumlah]) => ({ namaProduk, jumlah }));
}

/** "Ini pesananmu?": shown after the WhatsApp number when it already
 * ordered at this event. Masked details when they come from the server. */
function ConfirmCustomer({
  t,
  nama,
  alamat,
  whatsapp,
  items,
  itemCount,
  onYes,
  onNo,
}: {
  t: (key: string, vars?: Record<string, string | number>) => string;
  nama: string;
  alamat: string;
  whatsapp: string;
  items: Array<{ namaProduk: string; jumlah: number }>;
  itemCount: number;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <View className="gap-[20px] px-[28px] pt-[4px]">
      <View className="gap-[6px]">
        <Text className="font-inter-bold text-[18px] text-neutral-900">
          {t('Halo, {nama} 👋', { nama })}
        </Text>
        <Text className="font-inter text-[13px] text-neutral-600">
          {t('Kami menemukan pesananmu di event ini. Pastikan ini data kamu:')}
        </Text>
      </View>
      <View className="gap-[14px] rounded-[12px] border border-neutral-300 bg-neutral-50 p-[16px]">
        <View className="gap-[2px]">
          <Text className="font-inter text-[11px] text-neutral-500">{t('Nama')}</Text>
          <Text className="font-inter-semibold text-[14px] text-neutral-900">{nama || '-'}</Text>
        </View>
        <View className="gap-[2px]">
          <Text className="font-inter text-[11px] text-neutral-500">{t('No. Whatsapp')}</Text>
          <Text className="font-inter-semibold text-[14px] text-neutral-900">+62 {whatsapp}</Text>
        </View>
        <View className="gap-[2px]">
          <Text className="font-inter text-[11px] text-neutral-500">{t('Alamat pengiriman')}</Text>
          <Text className="font-inter-semibold text-[14px] text-neutral-900">{alamat || '-'}</Text>
        </View>
        {itemCount > 0 || items.length > 0 ? (
          <View className="gap-[6px] border-t border-neutral-200 pt-[12px]">
            <Text className="font-inter text-[11px] text-neutral-500">
              {t('Pesananmu sebelumnya: {n} barang', {
                n: itemCount || items.reduce((n, it) => n + it.jumlah, 0),
              })}
            </Text>
            {items.map((item) => (
              <View key={item.namaProduk} className="flex-row gap-[8px]">
                <Text className="flex-1 font-inter text-[13px] text-neutral-800">
                  {item.namaProduk}
                </Text>
                <Text className="font-inter-semibold text-[13px] text-neutral-800">
                  ×{item.jumlah}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <View className="gap-[10px]">
        <Pressable
          onPress={onYes}
          accessibilityRole="button"
          className="w-full items-center justify-center rounded-[12px] bg-orange-500 px-[10px] py-[16px]">
          <Text className="font-inter-semibold text-[14px] text-white">
            {t('Ya, ini saya. Lanjut pesan')}
          </Text>
        </Pressable>
        <Pressable
          onPress={onNo}
          accessibilityRole="button"
          className="w-full items-center justify-center rounded-[12px] border border-neutral-300 bg-white px-[10px] py-[14px]">
          <Text className="font-inter-semibold text-[14px] text-neutral-700">
            {t('Bukan saya, ganti nomor')}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function DashedLine() {
  return <View className="w-full border-t-2 border-dashed border-neutral-500" />;
}

export default function CustomerOrderFormScreen() {
  const { d, l } = useLocalSearchParams<{ d?: string; l?: string }>();
  // Before the decode below, so the date is read in the link's language.
  const { t } = useLinkLanguage(parseLinkLanguage(l));
  // undefined = not read yet (the static HTML is rendered without a URL
  // fragment, so it can only be read after mount), null = unreadable link.
  const [info, setInfo] = React.useState<OrderFormInfo | null | undefined>(undefined);
  // A sale item's link whose item has since been removed from the list.
  const [missingKode, setMissingKode] = React.useState<string | null>(null);
  // The item link's event list id, for the "already ordered" hint.
  const [catalogId, setCatalogId] = React.useState<string | null>(null);

  React.useEffect(() => {
    const fromHash = Platform.OS === 'web' ? window.location.hash.slice(1) : '';
    const encoded = fromHash || d || '';
    // A sale item's link (lib/sale-catalog.ts): the form data and the
    // event's current items are on the server.
    const saleLink = parseSaleItemFragment(encoded);
    if (saleLink) {
      let alive = true;
      fetchSaleCatalog(saleLink.catalogId)
        .then((catalog) => {
          if (!alive) return;
          const base = catalog ? decodeOrderFormInfo(catalog.form) : null;
          if (!base || !catalog) {
            setInfo(null);
            return;
          }
          const item = catalog.items.find((it) => it.kode === saleLink.kode);
          setMissingKode(item ? null : saleLink.kode);
          setCatalogId(saleLink.catalogId);
          setStep('phone');
          setInfo({
            ...base,
            ...(item ? { item } : {}),
            catalog: catalog.items.filter((it) => it.kode !== saleLink.kode),
          });
        })
        .catch(() => alive && setInfo(null));
      return () => {
        alive = false;
      };
    }
    setInfo(encoded ? decodeOrderFormInfo(encoded) : null);
  }, [d, l]);

  const [nama, setNama] = React.useState('');
  const [alamat, setAlamat] = React.useState('');
  const [whatsapp, setWhatsapp] = React.useState('');
  const [metodePengiriman, setMetodePengiriman] = React.useState<'instant' | 'ekspedisi' | null>(
    null
  );
  const [items, setItems] = React.useState<ItemDraft[]>([blankItem()]);
  // PROTOTYPE (branch prototype/sale-items): sale items picked from the
  // link's item and the event's list, with how many of each. The linked
  // item starts picked, 1 of it.
  const [picked, setPicked] = React.useState<Array<{ kode: string; jumlah: number }>>([]);
  const [query, setQuery] = React.useState('');
  React.useEffect(() => {
    setPicked(info?.item ? [{ kode: info.item.kode, jumlah: 1 }] : []);
  }, [info]);
  const allSaleItems = info ? [...(info.item ? [info.item] : []), ...info.catalog] : [];
  const findSaleItem = (kode: string) => allSaleItems.find((it) => it.kode === kode);
  function changeJumlah(kode: string, delta: number) {
    setPicked((prev) =>
      prev
        .map((p) => (p.kode === kode ? { ...p, jumlah: Math.min(999, p.jumlah + delta) } : p))
        .filter((p) => p.jumlah > 0)
    );
  }
  // PROTOTYPE: this phone's earlier orders at this event.
  const [pastOrders, setPastOrders] = React.useState<PastOrder[]>([]);
  React.useEffect(() => {
    setPastOrders(info ? readPastOrders(info.inboxId, info.kodeEvent) : []);
  }, [info]);

  // Step 1 of an item link ("Ikuti 2 langkah mudah untuk pesan"): the
  // WhatsApp number. Then either this phone already has the customer's
  // details (`sameDevice`: shown in full, it's their own phone), or the
  // server knows the number from an earlier order at this event (`known`:
  // masked only, see migration 0021), or neither (an empty form).
  const [known, setKnown] = React.useState<KnownCustomer | null>(null);
  const [usePrevious, setUsePrevious] = React.useState(true);
  const [sameDevice, setSameDevice] = React.useState(false);
  const [lookingUp, setLookingUp] = React.useState(false);
  const reusing = !!known && usePrevious && !sameDevice;

  async function handleNext() {
    if (whatsapp.length < 8 || lookingUp) return;
    const saved = readSavedCustomer();
    const mine = !!saved && saved.whatsapp === whatsapp;
    setSameDevice(mine);
    setKnown(null);
    setUsePrevious(true);
    if (mine && saved) {
      setNama(saved.nama);
      setAlamat(saved.alamat);
      setMetodePengiriman(saved.metodePengiriman);
      // Their own phone with earlier orders here: confirm, as below.
      setStep(pastOrders.length > 0 ? 'confirm' : 'form');
      return;
    } else {
      setNama('');
      setAlamat('');
      setMetodePengiriman(null);
      if (catalogId) {
        setLookingUp(true);
        try {
          const found = await lookupCustomer(catalogId, whatsapp);
          setKnown(found);
          // Recognised: "Ini pesananmu?" first, then the new order.
          if (found) {
            setStep('confirm');
            return;
          }
        } catch {
          // offline or server busy: they fill in the form as new.
        } finally {
          setLookingUp(false);
        }
      }
    }
    setStep('form');
  }

  const [dropdownOpen, setDropdownOpen] = React.useState(false);
  const searchRef = React.useRef<React.ElementRef<typeof Input>>(null);
  function pick(kode: string) {
    setPicked((prev) =>
      prev.some((p) => p.kode === kode) ? prev : [...prev, { kode, jumlah: 1 }]
    );
    setQuery('');
  }
  const needle = query.trim().toLowerCase();
  const searchResults = allSaleItems.filter(
    (it) =>
      !picked.some((p) => p.kode === it.kode) &&
      (it.nama.toLowerCase().includes(needle) || it.kode.toLowerCase().includes(needle))
  );

  // PROTOTYPE (branch prototype/sale-items): the customer's details are
  // remembered in this browser after an order, so the next item link opens
  // ready to send. Only on the customer's own phone; sent nowhere but with
  // their own order.
  // Plain order-form links have no number step: details fill in at once.
  // Item links ask for the number first (handleNext).
  React.useEffect(() => {
    const saved = readSavedCustomer();
    if (!saved) return;
    if (Platform.OS === 'web' && window.location.hash.startsWith('#c.')) {
      setWhatsapp(saved.whatsapp);
      return;
    }
    setNama(saved.nama);
    setAlamat(saved.alamat);
    setWhatsapp(saved.whatsapp);
    setMetodePengiriman(saved.metodePengiriman);
    setSameDevice(true);
  }, []);
  // 'phone' (item links only) → 'confirm' (only when the number is
  // recognised: "Ini pesananmu?") → 'form' → 'sent' (after Buat pesanan) →
  // 'bukti' (the order summary)
  const [step, setStep] = React.useState<'phone' | 'confirm' | 'form' | 'sent' | 'bukti'>(
    'form'
  );
  const [submitted, setSubmitted] = React.useState<SubmittedOrder | null>(null);

  function updateItem(key: string, patch: Partial<ItemDraft>) {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }

  const validItems = items
    .map((it) => ({ namaProduk: it.namaProduk.trim(), jumlah: Number(it.jumlah) || 0 }))
    .filter((it) => it.namaProduk.length > 0 && it.jumlah > 0);

  const pickedItems = picked.flatMap((p) => {
    const it = findSaleItem(p.kode);
    return it
      ? [
          {
            namaProduk: it.nama ? `${it.kode} · ${it.nama}` : it.kode,
            jumlah: p.jumlah,
            kode: it.kode,
          },
        ]
      : [];
  });
  const orderItems = [...pickedItems, ...validItems];

  const isValid =
    whatsapp.length >= 8 &&
    orderItems.length > 0 &&
    (reusing || (nama.trim().length > 0 && alamat.trim().length > 0 && metodePengiriman !== null));

  const [sending, setSending] = React.useState(false);
  const [sendFailed, setSendFailed] = React.useState(false);
  // What the customer had already ordered at this event before this order,
  // for the bukti: from the server lookup when the number was recognised,
  // or this phone's own earlier orders for the same number.
  const [earlierItems, setEarlierItems] = React.useState<
    Array<{ namaProduk: string; jumlah: number }>
  >([]);

  async function handleSubmit() {
    if (!info || !isValid || sending) return;
    if (!reusing && !metodePengiriman) return;
    const order: SubmittedOrder = reusing
      ? {
          nama: '',
          alamat: '',
          whatsapp,
          // Replaced by the earlier order's choice in the jastiper's app.
          metodePengiriman: 'instant',
          items: orderItems,
          pakaiDataSebelumnya: true,
        }
      : {
          nama: nama.trim(),
          alamat: alamat.trim(),
          whatsapp,
          metodePengiriman: metodePengiriman ?? 'instant',
          items: orderItems,
        };
    const earlier = known
      ? known.list
      : readSavedCustomer()?.whatsapp === whatsapp
        ? totalPastItems(pastOrders)
        : [];
    setSending(true);
    setSendFailed(false);
    try {
      await submitOrder(info.inboxId, info.kodeEvent, order);
      setEarlierItems(earlier);
      // Only typed details are remembered on this phone, never masked ones.
      if (!reusing && metodePengiriman)
        saveCustomer({ nama: order.nama, alamat: order.alamat, whatsapp, metodePengiriman });
      setPastOrders(savePastOrder(info.inboxId, info.kodeEvent, order.items));
      setSubmitted(reusing && known ? { ...order, nama: known.nama, alamat: known.alamat } : order);
      setStep('sent');
    } catch {
      // Stays on the form with everything still filled in, to try again.
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  }

  const title = info
    ? `${t('Form order')} ${info.namaAcara} - ${info.namaJastip}`
    : t('Form order');

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-white"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {Platform.OS === 'web' ? (
        <Head>
          <title>{title}</title>
          <meta name="robots" content="noindex" />
        </Head>
      ) : null}

      {info === null ? (
        <View className="flex-1 items-center justify-center gap-[8px] px-[20px]">
          <Text className="font-inter-bold text-[16px] text-neutral-900">
            {t('Form order tidak ditemukan')}
          </Text>
          <Text className="text-center font-inter text-[12px] text-neutral-600">
            {t(
              'Link form order ini tidak lengkap atau rusak. Minta jastiper mengirim ulang linknya.'
            )}
          </Text>
        </View>
      ) : !info ? null : step === 'form' || step === 'phone' || step === 'confirm' ? (
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-[24px] pb-[18px] pt-[12px]"
          keyboardShouldPersistTaps="handled">
          <View className="gap-[12px] px-[28px]">
            <View className="h-[47px] flex-row items-center justify-between">
              <Text
                numberOfLines={2}
                className="flex-1 pr-[12px] font-inter-bold text-[14px] text-neutral-800">
                {info.namaJastip}
              </Text>
              <PoweredBy />
            </View>
            <View className="gap-[10px] rounded-[12px] bg-orange-500 p-[20px]">
              <Text className="font-inter-bold text-[16px] text-neutral-50">{info.namaAcara}</Text>
              <View className="gap-[4px]">
                <Text className="font-inter text-[12px] text-neutral-50">{t('Tanggal acara')}</Text>
                <Text className="font-inter-semibold text-[14px] text-neutral-50">
                  {info.tanggalAcara}
                </Text>
              </View>
              <View className="gap-[4px]">
                <Text className="font-inter text-[12px] text-neutral-50">{t('Lokasi')}</Text>
                <Text className="font-inter-semibold text-[14px] text-neutral-50">
                  {info.lokasi}
                </Text>
              </View>
            </View>
          </View>

          {step === 'phone' ? (
            <View className="gap-[20px] px-[28px] pt-[4px]">
              <View className="gap-[6px]">
                <Text className="font-inter-bold text-[18px] text-neutral-900">
                  {t('Ikuti 2 langkah mudah untuk pesan')}
                </Text>
                <View className="gap-[4px]">
                  <Text className="font-inter-semibold text-[13px] text-orange-600">
                    {t('1. Masukkan No. WhatsApp kamu')}
                  </Text>
                  <Text className="font-inter text-[13px] text-neutral-500">
                    {t('2. Isi dan kirim pesananmu')}
                  </Text>
                </View>
              </View>
              <View className="gap-[6px]">
                <Text className="font-inter text-[13px] text-[#1e1e1e]">{t('No. Whatsapp')}</Text>
                <View className="flex-row items-center gap-[10px] rounded-[10px] border border-neutral-400 bg-white px-[14px]">
                  <Text className="font-inter text-[16px] text-neutral-500">+62</Text>
                  <Input
                    value={whatsapp}
                    onChangeText={(v) => setWhatsapp(v.replace(/\D/g, '').replace(/^0+/, ''))}
                    onSubmitEditing={handleNext}
                    placeholder="81234567890"
                    placeholderTextColor="#9ca3af"
                    keyboardType="phone-pad"
                    inputMode="tel"
                    autoFocus
                    accessibilityLabel={t('No. Whatsapp')}
                    className="h-auto min-h-[52px] min-w-0 flex-1 border-0 bg-transparent p-0 text-[16px] text-neutral-800 shadow-none md:text-[16px]"
                  />
                </View>
                <Text className="font-inter text-[11px] text-neutral-500">
                  {t(
                    'Kalau kamu sudah pernah pesan di event ini, data pesananmu akan kami kenali.'
                  )}
                </Text>
              </View>
              <Pressable
                onPress={handleNext}
                disabled={whatsapp.length < 8 || lookingUp}
                accessibilityRole="button"
                className={cn(
                  'w-full items-center justify-center rounded-[12px] px-[10px] py-[16px]',
                  whatsapp.length >= 8 ? 'bg-orange-500' : 'bg-orange-200'
                )}>
                <Text
                  className={cn(
                    'font-inter-semibold text-[14px]',
                    whatsapp.length >= 8 ? 'text-white' : 'text-orange-300'
                  )}>
                  {lookingUp ? t('Mencari...') : t('Next')}
                </Text>
              </Pressable>
            </View>
          ) : step === 'confirm' ? (
            <ConfirmCustomer
              t={t}
              nama={sameDevice ? nama : (known?.nama ?? '')}
              alamat={sameDevice ? alamat : (known?.alamat ?? '')}
              whatsapp={whatsapp}
              items={sameDevice ? totalPastItems(pastOrders) : (known?.list ?? [])}
              itemCount={
                sameDevice
                  ? totalPastItems(pastOrders).reduce((n, it) => n + it.jumlah, 0)
                  : (known?.items ?? 0)
              }
              onYes={() => {
                setUsePrevious(true);
                setStep('form');
              }}
              onNo={() => {
                setKnown(null);
                setSameDevice(false);
                setNama('');
                setAlamat('');
                setMetodePengiriman(null);
                setStep('phone');
              }}
            />
          ) : (
            <>
              {/* Above the Buat pesanan button below, so the item dropdown opens over it. */}
              <View className="gap-[22px] px-[28px]" style={{ zIndex: 30 }}>
                <Text className="font-inter-semibold text-[14px] text-neutral-800">
                  {t('Isi detail pesanan dibawah ini:')}
                </Text>

                {known && !sameDevice ? (
                  <View className="gap-[6px] rounded-[12px] border border-green-300 bg-green-50 p-[14px]">
                    {usePrevious ? (
                      <>
                        <View className="flex-row items-start justify-between gap-[10px]">
                          <View className="flex-1 gap-[2px]">
                            <Text className="font-inter text-[11px] text-neutral-500">
                              {t('Dikirim ke')}
                            </Text>
                            <Text className="font-inter-bold text-[14px] text-neutral-900">
                              {known.nama}
                            </Text>
                            <Text className="font-inter text-[12px] text-neutral-700">
                              {known.alamat || '-'}
                            </Text>
                          </View>
                          <Pressable onPress={() => setUsePrevious(false)} hitSlop={8}>
                            <Text className="font-inter-semibold text-[13px] text-orange-500 underline">
                              {t('Ubah')}
                            </Text>
                          </Pressable>
                        </View>
                        <Text className="font-inter text-[11px] text-neutral-500">
                          {t('Pesanan baru akan digabung dengan pesanan sebelumnya.')}
                        </Text>
                      </>
                    ) : (
                      <View className="flex-row items-center justify-between gap-[10px]">
                        <Text className="flex-1 font-inter text-[12px] text-neutral-700">
                          {t('Isi nama dan alamat baru di bawah ini.')}
                        </Text>
                        <Pressable onPress={() => setUsePrevious(true)} hitSlop={8}>
                          <Text className="font-inter-semibold text-[12px] text-orange-500 underline">
                            {t('Pakai alamat sebelumnya')}
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ) : null}

                {reusing ? null : (
                  <>
                    <View className="gap-[4px]">
                      <Text className="font-inter text-[12px] text-[#1e1e1e]">{t('Nama')}</Text>
                      <View className="rounded-[8px] border border-neutral-400 bg-white p-[10px]">
                        <Input
                          value={nama}
                          onChangeText={setNama}
                          placeholder={t('Nama')}
                          placeholderTextColor="#9ca3af"
                          className="h-auto border-0 bg-transparent p-0 text-[12px] text-neutral-800 shadow-none"
                        />
                      </View>
                    </View>

                    <View className="gap-[4px]">
                      <Text className="font-inter text-[12px] text-[#1e1e1e]">{t('Alamat')}</Text>
                      <View className="h-[75px] rounded-[8px] border border-neutral-400 bg-white p-[10px]">
                        <Input
                          value={alamat}
                          onChangeText={setAlamat}
                          placeholder={t('Alamat')}
                          placeholderTextColor="#9ca3af"
                          multiline
                          textAlignVertical="top"
                          style={{ height: '100%' }}
                          className="flex-1 border-0 bg-transparent p-0 text-[12px] text-neutral-800 shadow-none"
                        />
                      </View>
                    </View>
                  </>
                )}

                <View className="gap-[4px]">
                  <Text className="font-inter text-[12px] text-[#1e1e1e]">{t('No. Whatsapp')}</Text>
                  <View className="flex-row items-center gap-[10px] rounded-[8px] border border-neutral-400 bg-white p-[10px]">
                    <Text className="font-inter text-[12px] text-neutral-400">+62</Text>
                    {catalogId ? (
                      // Item links: the number from step 1, changed only there.
                      <>
                        <Text className="flex-1 font-inter-semibold text-[12px] text-neutral-800">
                          {whatsapp}
                        </Text>
                        <Pressable onPress={() => setStep('phone')} hitSlop={8}>
                          <Text className="font-inter-semibold text-[12px] text-orange-500 underline">
                            {t('Ubah')}
                          </Text>
                        </Pressable>
                      </>
                    ) : (
                      <Input
                        value={whatsapp}
                        onChangeText={(v) => setWhatsapp(v.replace(/\D/g, '').replace(/^0+/, ''))}
                        placeholder="81234567890"
                        placeholderTextColor="#9ca3af"
                        keyboardType="phone-pad"
                        className="h-auto min-w-0 flex-1 border-0 bg-transparent p-0 text-[12px] text-neutral-800 shadow-none"
                      />
                    )}
                  </View>
                </View>

                {reusing ? null : (
                  <View className="gap-[10px]">
                    <Text className="font-inter text-[12px] text-[#1e1e1e]">
                      {t('Metode pengiriman')}
                    </Text>
                    <View className="flex-row gap-[10px]">
                      {(
                        [
                          ['instant', 'Instant'],
                          ['ekspedisi', 'Via Expedisi'],
                        ] as const
                      ).map(([value, label]) => {
                        const selected = metodePengiriman === value;
                        return (
                          <Pressable
                            key={value}
                            onPress={() => setMetodePengiriman(value)}
                            accessibilityRole="radio"
                            accessibilityState={{ selected }}
                            className={cn(
                              'items-center justify-center rounded-[4px] border px-[10px] py-[6px]',
                              selected
                                ? 'border-orange-500 bg-orange-500'
                                : 'border-[#5d5d5d] bg-white'
                            )}>
                            <Text
                              className={cn(
                                'font-inter text-[10px]',
                                selected ? 'text-white' : 'text-[#5d5d5d]'
                              )}>
                              {t(label)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                )}

                {pastOrders.length > 0 && (!catalogId || sameDevice) ? (
                  <View className="gap-[6px] rounded-[10px] border border-neutral-300 bg-neutral-50 p-[12px]">
                    <Text className="font-inter-bold text-[13px] text-[#1e1e1e]">
                      {t('Pesananmu di event ini')}
                    </Text>
                    {totalPastItems(pastOrders).map((item) => (
                      <View key={item.namaProduk} className="flex-row gap-[8px]">
                        <Text className="flex-1 font-inter text-[12px] text-neutral-800">
                          {item.namaProduk}
                        </Text>
                        <Text className="font-inter-semibold text-[12px] text-neutral-800">
                          ×{item.jumlah}
                        </Text>
                      </View>
                    ))}
                    <Text className="font-inter text-[11px] text-neutral-600">
                      {t('Pesanan baru akan digabung dengan pesanan sebelumnya.')}
                    </Text>
                  </View>
                ) : null}

                <View className="gap-[8px]" style={{ zIndex: 30 }}>
                  <Text className="font-inter-bold text-[14px] text-[#1e1e1e]">
                    {t('List pesanan')}
                  </Text>
                  {allSaleItems.length > 0 ? (
                    // A dropdown: closed until the field is tapped, then a
                    // floating list over the content below (zIndex here and on
                    // its parents), 4 rows tall (60px each) and scrollable,
                    // filtered as the customer types.
                    <View className="gap-[6px]" style={{ zIndex: 20 }}>
                      <Text className="font-inter-semibold text-[14px] text-[#1e1e1e]">
                        {picked.length > 0
                          ? t('Tambah barang lain dari daftar')
                          : t('Pilih barang')}
                      </Text>
                      <View style={{ zIndex: 20 }}>
                        <View
                          className={cn(
                            'flex-row items-center gap-[10px] rounded-[10px] border bg-white px-[14px]',
                            dropdownOpen ? 'border-orange-500' : 'border-neutral-400'
                          )}>
                          <MagnifyingGlassIcon width={22} height={22} />
                          <Input
                            ref={searchRef}
                            value={query}
                            onChangeText={(v) => {
                              setQuery(v);
                              setDropdownOpen(true);
                            }}
                            onFocus={() => setDropdownOpen(true)}
                            // Later than the tap on an option, so the tap still lands.
                            onBlur={() => setTimeout(() => setDropdownOpen(false), 200)}
                            placeholder={t('Pilih atau cari barang')}
                            placeholderTextColor="#9ca3af"
                            autoCorrect={false}
                            accessibilityLabel={t('Cari barang')}
                            className="h-auto min-h-[52px] min-w-0 flex-1 border-0 bg-transparent p-0 text-[16px] text-neutral-800 shadow-none md:text-[16px]"
                          />
                          <Pressable
                            onPress={() => {
                              if (dropdownOpen) {
                                setDropdownOpen(false);
                                searchRef.current?.blur();
                              } else {
                                searchRef.current?.focus();
                              }
                            }}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel={t('Buka daftar barang')}>
                            <Text
                              className="font-inter text-[16px] text-neutral-500"
                              style={{ transform: [{ rotate: dropdownOpen ? '180deg' : '0deg' }] }}>
                              ▼
                            </Text>
                          </Pressable>
                        </View>
                        {dropdownOpen ? (
                          <View
                            className="absolute left-0 right-0 top-full mt-[6px] max-h-[245px] overflow-hidden rounded-[10px] border border-neutral-300 bg-white"
                            style={{ boxShadow: '0px 6px 16px rgba(0, 0, 0, 0.15)', elevation: 6 }}>
                            {searchResults.length === 0 ? (
                              <Text className="px-[14px] py-[16px] font-inter text-[14px] italic text-neutral-500">
                                {needle
                                  ? t('Barang tidak ditemukan')
                                  : t('Semua barang sudah dipilih')}
                              </Text>
                            ) : (
                              <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                                {searchResults.map((it, i) => (
                                  <Pressable
                                    key={it.kode}
                                    onPress={() => {
                                      pick(it.kode);
                                      setDropdownOpen(false);
                                      searchRef.current?.blur();
                                    }}
                                    accessibilityRole="button"
                                    accessibilityLabel={t('Pilih {name}', {
                                      name: it.nama || it.kode,
                                    })}
                                    className={cn(
                                      'min-h-[60px] flex-row items-center gap-[10px] bg-white px-[14px] py-[14px] active:bg-orange-50',
                                      i > 0 && 'border-t border-neutral-200'
                                    )}>
                                    <View className="rounded-[99px] bg-orange-100 px-[9px] py-[3px]">
                                      <Text className="font-inter-bold text-[12px] text-orange-600">
                                        {it.kode}
                                      </Text>
                                    </View>
                                    <Text
                                      numberOfLines={1}
                                      className="flex-1 font-inter text-[15px] text-neutral-900">
                                      {it.nama || it.kode}
                                    </Text>
                                    <Text className="font-inter-semibold text-[15px] text-orange-600">
                                      {it.harga}
                                    </Text>
                                  </Pressable>
                                ))}
                              </ScrollView>
                            )}
                          </View>
                        ) : null}
                      </View>
                    </View>
                  ) : null}
                  {missingKode ? (
                    <Text className="font-inter text-[12px] text-red-500">
                      {t('Barang {kode} sudah tidak tersedia. Pilih barang lain di bawah ini.', {
                        kode: missingKode,
                      })}
                    </Text>
                  ) : null}
                  {picked.map((p) => {
                    const it = findSaleItem(p.kode);
                    return it ? (
                      <PickedItemCard
                        key={p.kode}
                        item={it}
                        jumlah={p.jumlah}
                        onMinus={() => changeJumlah(p.kode, -1)}
                        onPlus={() => changeJumlah(p.kode, 1)}
                        minusLabel={t('Kurangi jumlah')}
                        plusLabel={t('Tambah jumlah')}
                      />
                    ) : null;
                  })}

                  {allSaleItems.length > 0 ? (
                    <Text className="pt-[4px] font-inter text-[11px] text-neutral-600">
                      {t(
                        'Barang yang tidak ada di daftar? Tulis di bawah ini (boleh dikosongkan).'
                      )}
                    </Text>
                  ) : null}
                  {items.map((item, index) => (
                    <View key={item.key} className="flex-row items-start gap-[8px]">
                      <View className="flex-1 gap-[4px]">
                        {index === 0 ? (
                          <Text className="font-inter text-[12px] text-[#1e1e1e]">
                            {t('Nama produk')}
                          </Text>
                        ) : null}
                        <View className="rounded-[8px] border border-neutral-400 bg-white p-[10px]">
                          <Input
                            value={item.namaProduk}
                            onChangeText={(v) => updateItem(item.key, { namaProduk: v })}
                            placeholder="item"
                            placeholderTextColor="#9ca3af"
                            accessibilityLabel={t('Nama produk {n}', { n: index + 1 })}
                            className="h-auto border-0 bg-transparent p-0 text-[12px] text-neutral-800 shadow-none"
                          />
                        </View>
                      </View>
                      <View className="w-[52px] gap-[4px]">
                        {index === 0 ? (
                          <Text className="font-inter text-[12px] text-[#1e1e1e]">
                            {t('Jumlah')}
                          </Text>
                        ) : null}
                        <View className="rounded-[8px] border border-neutral-400 bg-white p-[10px]">
                          <Input
                            value={item.jumlah}
                            onChangeText={(v) =>
                              updateItem(item.key, { jumlah: v.replace(/\D/g, '').slice(0, 3) })
                            }
                            placeholder="0"
                            placeholderTextColor="#9ca3af"
                            keyboardType="number-pad"
                            accessibilityLabel={t('Jumlah produk {n}', { n: index + 1 })}
                            className="h-auto border-0 bg-transparent p-0 text-[12px] text-neutral-800 shadow-none"
                          />
                        </View>
                      </View>
                    </View>
                  ))}
                  <Pressable
                    onPress={() => setItems((prev) => [...prev, blankItem()])}
                    accessibilityRole="button"
                    className="w-[82px] items-center rounded-[8px] border border-orange-400 bg-orange-50 p-[10px]">
                    <Text className="font-inter text-[12px] text-orange-500">{t('+Tambah')}</Text>
                  </Pressable>
                </View>
              </View>

              <View className="px-[22px] pt-[16px]" style={{ zIndex: 0 }}>
                <Pressable
                  onPress={handleSubmit}
                  disabled={!isValid || sending}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !isValid || sending, busy: sending }}
                  className={cn(
                    'w-full items-center justify-center rounded-[12px] px-[10px] py-[16px]',
                    isValid ? 'bg-orange-500' : 'bg-orange-200'
                  )}>
                  <Text
                    className={cn(
                      'font-inter-semibold text-[14px]',
                      isValid ? 'text-white' : 'text-orange-300'
                    )}>
                    {sending ? t('Mengirim pesanan...') : t('Buat pesanan')}
                  </Text>
                </Pressable>
                {sendFailed ? (
                  <Text className="pt-[8px] text-center font-inter text-[12px] text-red-500">
                    {t('Pesanan belum terkirim. Cek koneksi internet, lalu coba lagi.')}
                  </Text>
                ) : null}
              </View>
            </>
          )}
        </ScrollView>
      ) : step === 'sent' ? (
        <View className="flex-1 items-center justify-center px-[28px]">
          <View className="w-full max-w-[260px] items-center gap-[49px]">
            <View className="items-center gap-[15px]">
              {/* Figma 62:4109: the 60px paper plane sits 10px below the
                  top of its box, with the 24px sparkle at the top-left. */}
              <View className="h-[70px] w-[60px]">
                <View className="absolute left-0 top-[10px]">
                  <PaperPlaneTiltIcon width={60} height={60} />
                </View>
                <View className="absolute left-[2px] top-0">
                  <SparkleIcon width={24} height={24} />
                </View>
              </View>
              <Text className="text-center font-inter-semibold text-[16px] text-neutral-800">
                {t('Pesananmu sudah tercatat!')}
              </Text>
              <Text className="text-center font-inter text-[14px] text-neutral-700">
                {t(
                  'Hi, list pesananmu sudah terkirim ke Jastiper. Tunggu konfirmasi dari Jastiper untuk konfirmasi pesanan dan pembayaran ya.'
                )}
              </Text>
            </View>
            <View className="w-full gap-[10px]">
              <Pressable
                onPress={() => setStep('bukti')}
                accessibilityRole="button"
                className="h-[49px] w-full items-center justify-center rounded-[12px] bg-orange-500 px-[10px]">
                <Text className="font-inter-semibold text-[14px] text-white">
                  {t('Lihat bukti pesanan')}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : submitted ? (
        <ScrollView contentContainerClassName="items-center pb-[24px]">
          <Pressable
            onPress={() => setStep('sent')}
            accessibilityRole="button"
            accessibilityLabel={t('Kembali')}
            hitSlop={8}
            className="w-full px-[16px] pt-[20px]">
            <CaretCircleLeftIcon width={24} height={24} />
          </Pressable>
          {/* Figma 62:3888 "Download bukti pesanan". */}
          <View className="w-full max-w-[390px] items-center gap-[24px] py-[24px]">
            <View className="w-full items-center gap-[11px]">
              <View className="items-center gap-[8px] px-[16px]">
                <Text className="text-center font-inter text-[14px] text-neutral-800">
                  {info.namaJastip}
                </Text>
                {info.whatsappJastip ? (
                  <Text className="font-inter text-[14px] text-neutral-800">
                    +62{info.whatsappJastip}
                  </Text>
                ) : null}
              </View>
              <DashedLine />
              <Text className="pt-[12px] font-inter-bold text-[16px] text-orange-500">
                {t('Bukti cetak pesanan')}
              </Text>
            </View>

            <DashedLine />

            <View className="w-full gap-[10px]">
              <InfoRow label={t('Nama acara')}>{info.namaAcara}</InfoRow>
              <InfoRow label={t('Tanggal acara')}>{info.tanggalAcara}</InfoRow>
              <InfoRow label={t('Nama customer')}>{submitted.nama}</InfoRow>
              <InfoRow label={t('Alamat')}>{submitted.alamat}</InfoRow>
              <InfoRow label={t('Total pesanan')}>
                {t('{n} items', { n: submitted.items.length + earlierItems.length })}
              </InfoRow>
              <InfoRow label={t('Status pembayaran')}>
                {t('Menunggu konfirmasi dan total pembayaran')}
              </InfoRow>
            </View>

            <DashedLine />

            <View className="w-full gap-[11px] px-[16px]">
              <Text className="font-inter-bold text-[14px] text-[#1e1e1e]">
                {t('List pesanan')}
              </Text>
              <View className="flex-row gap-[8px]">
                <Text className="flex-1 font-inter-semibold text-[12px] text-neutral-500">
                  {t('Nama produk')}
                </Text>
                <Text className="w-[44px] font-inter-semibold text-[12px] text-neutral-500">
                  {t('Jumlah')}
                </Text>
              </View>
              {(earlierItems.length > 0
                ? [
                    { title: t('Pesanan sebelumnya'), items: earlierItems },
                    { title: t('Pesanan baru'), items: submitted.items },
                  ]
                : [{ title: null, items: submitted.items }]
              ).map((group) => (
                <View key={group.title ?? 'all'} className="gap-[11px]">
                  {group.title ? (
                    <Text className="pt-[4px] font-inter-semibold text-[12px] text-orange-500">
                      {group.title}
                    </Text>
                  ) : null}
                  {group.items.map((item, index) => (
                    <View
                      key={index}
                      className={cn(
                        'flex-row gap-[8px]',
                        index > 0 && 'border-t border-neutral-400 pt-[11px]'
                      )}>
                      <Text className="flex-1 font-inter text-[12px] text-[#1e1e1e]">
                        {item.namaProduk}
                      </Text>
                      <Text className="w-[44px] font-inter text-[12px] text-[#1e1e1e]">
                        {item.jumlah}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>

            <DashedLine />
          </View>

          <View className="items-center pt-[16px]">
            <Text className="font-poppins text-[12px] text-orange-500">Powered by:</Text>
            <BrandLogo width={80.89} height={28} />
          </View>
        </ScrollView>
      ) : null}
    </KeyboardAvoidingView>
  );
}
