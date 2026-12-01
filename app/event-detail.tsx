import CaretCircleLeftIcon from '@/assets/images/figma/icon-caret-circle-left.svg';
import ChartDonutIcon from '@/assets/images/figma/icon-chart-donut.svg';
import ListPlusIcon from '@/assets/images/figma/icon-list-plus.svg';
import MagnifyingGlassIcon from '@/assets/images/figma/icon-magnifying-glass.svg';
import ShareIcon from '@/assets/images/figma/icon-share.svg';
import { TambahPengeluaranSheet } from '@/components/tambah-pengeluaran-sheet';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { MoreMenu } from '@/components/ui/more-menu';
import { Text } from '@/components/ui/text';
import { AuthError, costLabel, useAuth } from '@/lib/auth-store';
import { canExportReport, downloadEventReport } from '@/lib/export-event-report';
import {
  type Expense,
  getEventProfit,
  getKelebihanBayar,
  getSisaPembayaran,
  getTotalTagihan,
  type Order,
  type PaymentStatus,
  useEvents,
} from '@/lib/events-store';
import { formatDate, formatDateRange } from '@/lib/format';
import { countryName } from '@/lib/countries';
import { useT } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { buildOrderFormLink } from '@/lib/order-form-link';
import { saleItemsEnabled, useSaleItems } from '@/lib/sale-items';
import { useSettings } from '@/lib/settings-store';
import { useAutoReset } from '@/lib/use-auto-reset';
import * as Clipboard from 'expo-clipboard';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import * as React from 'react';
import { Animated, Easing, Image, Pressable, ScrollView, Share, View } from 'react-native';

// Figma section BUKA EVENT JASTIP, node 53:3113 "After click Simpan" —
// the event detail screen a jastiper lands on right after creating an
// event. Reads the event from the shared store (lib/events-store.tsx) by
// id, rather than route params, so Dashboard's future "Lihat detail"
// links can reach the same screen. The mockup's stock plaza photo
// (`imgRectangle2`, between the share box and Tanggal acara/Lokasi) isn't
// copied — instead the event's OWN uploaded `fotoUri` renders there when
// one exists (set via expo-image-picker in buka-event-jastip.tsx), and
// the whole block is omitted for events with no photo (it's optional),
// rather than showing a fake placeholder.
export default function EventDetailScreen() {
  const router = useRouter();
  const { getEvent, deleteEvent, addExpense, deleteExpense } = useEvents();
  const [addingExpense, setAddingExpense] = React.useState(false);
  const [expenseToDelete, setExpenseToDelete] = React.useState<Expense | null>(null);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  // Search box: matches the customer's name, any product name, or the
  // order number, ignoring case.
  const [query, setQuery] = React.useState('');
  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;
  const matchesQuery = (order: Order) =>
    !searching ||
    order.nama.toLowerCase().includes(needle) ||
    order.orderNumber.toLowerCase().includes(needle) ||
    order.items.some((item) => item.namaProduk.toLowerCase().includes(needle));
  const { shop, isAdmin, charges, prices, publishEvent, refundEvent } = useAuth();
  const t = useT();
  const [confirmingPublish, setConfirmingPublish] = React.useState(false);
  const [tokenBusy, setTokenBusy] = React.useState(false);
  // Result of publishing or deleting, shown under the order-form box.
  const [tokenNotice, setTokenNotice] = React.useState<string | null>(null);
  const {
    userProfile,
    adminWhatsapp,
    orderInbox,
    ensureOrderInbox,
    publikasiOpening,
    ready: settingsReady,
  } = useSettings();
  const {
    id,
    tab: tabParam,
    status: statusParam,
  } = useLocalSearchParams<{ id?: string; tab?: string; status?: string }>();
  // Laporan (the event's numbers) or List pesanan (the orders). Screens
  // that come back here after working on an order pass `tab=pesanan` so
  // the jastiper lands on the list they left.
  const [tab, setTab] = React.useState<EventTab>(tabParam === 'pesanan' ? 'pesanan' : 'laporan');
  // Which orders the List pesanan tab shows.
  const [paidFilter, setPaidFilter] = React.useState<PaymentStatus>(
    statusParam === 'belumLunas' || statusParam === 'lunas' ? statusParam : 'belum'
  );
  // Switching tabs slides the white pill across and fades the new content
  // in; switching the paid/unpaid chip fades the list in. The switch
  // itself happens at once — only the look is animated.
  const [reportNotice, setReportNotice] = React.useState('');
  const [tabsWidth, setTabsWidth] = React.useState(0);
  const pillPosition = React.useRef(new Animated.Value(tab === 'pesanan' ? 1 : 0)).current;
  const contentFade = React.useRef(new Animated.Value(1)).current;
  const listFade = React.useRef(new Animated.Value(1)).current;
  const chipPosition = React.useRef(
    new Animated.Value(PAID_FILTERS.findIndex(([value]) => value === paidFilter))
  ).current;
  const chipWidth =
    tabsWidth > 0 ? (tabsWidth - CHIP_GAP * (PAID_FILTERS.length - 1)) / PAID_FILTERS.length : 0;
  const fadeIn = (value: Animated.Value, duration = TRANSITION_MS) => {
    value.setValue(0);
    Animated.timing(value, {
      toValue: 1,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  };
  const switchTab = (next: EventTab) => {
    if (next === tab) return;
    setTab(next);
    Animated.timing(pillPosition, {
      toValue: next === 'pesanan' ? 1 : 0,
      duration: TRANSITION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    fadeIn(contentFade);
  };
  const switchPaidFilter = (next: PaymentStatus) => {
    if (next === paidFilter) return;
    setPaidFilter(next);
    Animated.timing(chipPosition, {
      toValue: PAID_FILTERS.findIndex(([value]) => value === next),
      duration: TRANSITION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    fadeIn(listFade, LIST_TRANSITION_MS);
  };
  const event = id ? getEvent(id) : undefined;
  // PROTOTYPE (branch prototype/sale-items): the event's Barang jualan.
  const saleItems = useSaleItems(event?.id);

  // The customer order form for this event (app/o.tsx). The link carries
  // the event's details itself (lib/order-form-link.ts) plus the id of
  // this jastiper's order inbox, where submitted orders are sent — so
  // there's no link until the inbox exists. The contact number shown on
  // the customer's bukti is the admin number from Pengaturan Publikasi if
  // set, else the jastiper's own from Pengaturan.
  React.useEffect(() => {
    if (settingsReady && !orderInbox) ensureOrderInbox().catch(() => {});
  }, [settingsReady, orderInbox, ensureOrderInbox]);
  const shareLink =
    event && orderInbox
      ? buildOrderFormLink(event, {
          namaJastip: userProfile.namaJastip || 'Jastip by Juli',
          whatsapp: adminWhatsapp || userProfile.telepon || '',
          inboxId: orderInbox.id,
        })
      : '';
  const [linkCopied, setLinkCopied] = React.useState(false);
  useAutoReset(linkCopied, () => setLinkCopied(false));
  const lunasOrders = event?.orders.filter((o) => o.statusPembayaran === 'lunas') ?? [];
  const sebagianOrders = event?.orders.filter((o) => o.statusPembayaran === 'belumLunas') ?? [];
  const belumOrders = event?.orders.filter((o) => o.statusPembayaran === 'belum') ?? [];
  const ordersByStatus = { lunas: lunasOrders, belumLunas: sebagianOrders, belum: belumOrders };
  // Receivable per status: what customers have paid vs. still owe.
  const lunasTotal = lunasOrders.reduce((sum, o) => sum + getTotalTagihan(o), 0);
  const belumTotal = belumOrders.reduce((sum, o) => sum + getTotalTagihan(o), 0);
  // For partly paid orders: what is still owed after their DP.
  const sebagianSisa = sebagianOrders.reduce((sum, o) => sum + getSisaPembayaran(o), 0);
  const expenses = event?.pengeluaran ?? [];
  const expenseTotal = expenses.reduce((sum, x) => sum + x.jumlah, 0);

  // The order form costs a token, once per event; until then there's no
  // link to share.
  const published = !!event && charges.published.includes(event.id);
  // Deleting gives the "Buka event" tokens back while the event has no
  // orders and hasn't started (the server makes the final call). Events
  // opened free during the beta have nothing to give back.
  const refundable =
    !!event &&
    charges.openedPaid.includes(event.id) &&
    event.orders.length === 0 &&
    startOfDay(event.tanggalDari) > new Date();

  async function handlePublish() {
    if (!event || tokenBusy) return;
    setConfirmingPublish(false);
    setTokenBusy(true);
    setTokenNotice(null);
    try {
      await publishEvent(event.id);
    } catch (error) {
      setTokenNotice(
        error instanceof AuthError
          ? error.message
          : t('Terjadi kesalahan. Coba lagi sebentar lagi.')
      );
    } finally {
      setTokenBusy(false);
    }
  }

  async function handleDeleteEvent() {
    if (!event || tokenBusy) return;
    setConfirmingDelete(false);
    if (refundable) {
      // The refund needs the server, so it happens before the event goes;
      // if it can't be reached, nothing is deleted.
      setTokenBusy(true);
      try {
        await refundEvent(event.id);
      } catch (error) {
        setTokenBusy(false);
        setTokenNotice(
          error instanceof AuthError
            ? `${error.message} ${t('Event belum dihapus.')}`
            : t('Terjadi kesalahan. Event belum dihapus.')
        );
        return;
      }
    }
    // Leaves the screen first, then deletes: the event this screen is
    // showing must not vanish from under it.
    router.replace('/dashboard');
    deleteEvent(event.id);
  }

  async function handleCopyLink() {
    if (!shareLink) return;
    try {
      await Clipboard.setStringAsync(shareLink);
      setLinkCopied(true);
    } catch {
      // clipboard blocked — the share icon still works.
    }
  }

  // Saves the event's report as an Excel file (lib/export-event-report.ts).
  async function handleDownloadReport() {
    if (!event) return;
    if (!canExportReport) {
      setReportNotice(t('Download laporan baru tersedia di versi web.'));
      return;
    }
    try {
      await downloadEventReport(event, countryName(shop?.country ?? 'ID'));
      setReportNotice(t('Laporan Excel sudah diunduh.'));
    } catch {
      setReportNotice(t('Laporan gagal dibuat. Coba lagi.'));
    }
  }

  // The message that goes out with the link: the same layout as the
  // preview on Pengaturan Publikasi — the jastiper's own opening sentence,
  // the event's details, then the link. *...* is WhatsApp's bold.
  function buildShareMessage() {
    if (!event) return '';
    const opening =
      publikasiOpening.trim() || t('Yuk order di {event}!', { event: event.namaAcara });
    return [
      opening,
      '',
      `*${t('Nama acara')}*: ${event.namaAcara}`,
      `*${t('Tanggal acara:')}* ${formatDateRange(event.tanggalDari, event.tanggalSampai)}`,
      `*${t('Lokasi:')}* ${event.lokasi}`,
      '',
      `*${t('Klik link dibawah ini untuk pemesanan:')}*`,
      shareLink,
    ].join('\n');
  }

  async function handleShare() {
    if (!shareLink || !event) return;
    const message = buildShareMessage();
    try {
      await Share.share({ message });
    } catch {
      // No share sheet (most desktop browsers) or dismissed; copying the
      // whole message is the useful fallback either way.
      try {
        await Clipboard.setStringAsync(message);
        setLinkCopied(true);
      } catch {
        // clipboard blocked too — nothing more to try.
      }
    }
  }

  if (!event) {
    return (
      <View className="flex-1 items-center justify-center gap-[8px] bg-white px-[20px]">
        <Text className="font-inter-bold text-[16px] text-neutral-900">
          {t('Event tidak ditemukan')}
        </Text>
        <Pressable onPress={() => router.replace('/dashboard')}>
          <Text className="font-inter-semibold text-[14px] text-orange-500">
            {t('Kembali ke Dashboard')}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-white">
      <View className="flex-row items-center gap-[5px] px-[20px] pt-[20px]">
        <Pressable onPress={() => router.replace('/dashboard')} hitSlop={8}>
          <CaretCircleLeftIcon width={24} height={24} />
        </Pressable>
        <Text numberOfLines={1} className="flex-1 font-inter-bold text-[16px] text-[#5d5d5d]">
          {event.namaAcara}
        </Text>
        <MoreMenu
          label={t('Menu event')}
          items={[
            {
              label: t('Hapus event'),
              destructive: true,
              onPress: () => setConfirmingDelete(true),
            },
          ]}
        />
      </View>

      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-[20px] px-[20px] pb-[40px] pt-[18px]">
        <View className="gap-[4px]">
          <Text className="font-inter text-[12px] text-black">{t('Kode Event')}</Text>
          <Text className="font-inter-semibold text-[14px] text-black">{event.kodeEvent}</Text>
        </View>

        {/* Once published, tap the link to copy it; the icon opens the
            share sheet. Before that, an admin can publish it for a token. */}
        {published ? (
          <View className="gap-[10px] rounded-[10px] bg-orange-500 p-[10px]">
            <Text className="font-inter-semibold text-[10px] text-neutral-50">
              {t('Bagikan form order jastip')}
            </Text>
            <View className="flex-row items-center gap-[10px]">
              <Pressable
                onPress={handleCopyLink}
                accessibilityRole="button"
                accessibilityLabel={t('Salin link form order')}
                className="flex-1 rounded-[7px] bg-white p-[4px]">
                <Text numberOfLines={1} className="font-inter text-[10px] text-[#5d5d5d]">
                  {linkCopied ? t('✓ Link tersalin') : shareLink || t('Menyiapkan link...')}
                </Text>
              </Pressable>
              <Pressable
                onPress={handleShare}
                accessibilityRole="button"
                accessibilityLabel={t('Bagikan link form order')}
                hitSlop={8}>
                <ShareIcon width={25} height={25} />
              </Pressable>
            </View>
          </View>
        ) : (
          <View className="gap-[8px] rounded-[10px] border border-orange-300 bg-orange-50 p-[10px]">
            <View className="gap-[4px]">
              <Text className="font-inter-semibold text-[10px] text-orange-600">
                {t('Form order untuk customer')}
              </Text>
              <Text className="font-inter text-[10px] text-neutral-700">
                {t('Publikasikan form order supaya customer bisa memesan lewat link.')}{' '}
                {prices.publishEvent === 0
                  ? t('Gratis selama masa beta.')
                  : t('Biaya {n} token, sekali per event. Saldo: {balance} token.', {
                      n: prices.publishEvent,
                      balance: shop?.tokenBalance ?? 0,
                    })}
              </Text>
            </View>
            {isAdmin ? (
              <Pressable
                onPress={() => setConfirmingPublish(true)}
                disabled={tokenBusy}
                accessibilityRole="button"
                className="items-center rounded-[8px] bg-orange-500 px-[10px] py-[8px]">
                <Text className="font-inter-semibold text-[12px] text-white">
                  {tokenBusy
                    ? t('Memproses...')
                    : t('Publikasikan form order · {cost}', {
                        cost: costLabel(prices.publishEvent),
                      })}
                </Text>
              </Pressable>
            ) : (
              <Text className="font-inter text-[10px] text-neutral-700">
                {t('Minta admin toko untuk mempublikasikan form order.')}
              </Text>
            )}
          </View>
        )}
        {tokenNotice ? (
          <Text className="font-inter text-[12px] text-red-500">{tokenNotice}</Text>
        ) : null}

        {/* Figma node 221:900: date and place over the event's own photo,
            darkened so the text stays readable; just the dark panel when
            the event has no photo. */}
        <View
          style={BANNER_SHADOW}
          className="h-[118px] justify-end overflow-hidden rounded-[12px]">
          {event.fotoUri ? (
            <Image
              source={{ uri: event.fotoUri }}
              resizeMode="cover"
              className="absolute inset-0 h-full w-full"
            />
          ) : null}
          <View style={BANNER_SHADE} className="absolute inset-0" />
          <View className="gap-[2px] pb-[23px] pl-[17px] pr-[27px]">
            <Text className="font-inter-semibold text-[14px] text-neutral-50">
              {formatDateRange(event.tanggalDari, event.tanggalSampai)}
            </Text>
            <Text numberOfLines={1} className="font-inter-semibold text-[14px] text-neutral-50">
              {event.lokasi}
            </Text>
          </View>
        </View>

        {/* PROTOTYPE (branch prototype/sale-items): products photographed
            and priced at the event, posted to WhatsApp groups and status. */}
        {saleItemsEnabled(shop?.id) ? (
          <Pressable
            onPress={() =>
              router.push({ pathname: '/barang-jualan', params: { eventId: event.id } })
            }
            accessibilityRole="button"
            className="flex-row items-center gap-[10px] rounded-[10px] border border-orange-300 bg-orange-50 p-[12px]">
            <View className="flex-1 gap-[2px]">
              <Text className="font-inter-semibold text-[14px] text-orange-600">
                {t('Daftar barang jualan')}
                {saleItems && saleItems.length > 0 ? ` (${saleItems.length})` : ''}
              </Text>
              <Text className="font-inter text-[11px] text-neutral-700">
                {t('Daftar barang yang dijual di event ini dan bagikan ke WhatsApp grup.')}
              </Text>
            </View>
            <Text className="font-inter-bold text-[18px] text-orange-500">›</Text>
          </Pressable>
        ) : null}

        {/* Figma node 221:925. */}
        <View
          accessibilityRole="tablist"
          onLayout={(e) => setTabsWidth(e.nativeEvent.layout.width)}
          className="flex-row rounded-[99px] bg-neutral-300 p-[5px]">
          {/* The white pill behind the selected tab. Animated.View takes
              no className, hence the inline style. */}
          {tabsWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                TAB_PILL,
                {
                  width: (tabsWidth - 10) / 2,
                  transform: [
                    {
                      translateX: pillPosition.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, (tabsWidth - 10) / 2],
                      }),
                    },
                  ],
                },
              ]}
            />
          ) : null}
          <TabButton
            label={t('Laporan')}
            Icon={ChartDonutIcon}
            active={tab === 'laporan'}
            onPress={() => switchTab('laporan')}
          />
          <TabButton
            label={t('List pesanan')}
            Icon={ListPlusIcon}
            active={tab === 'pesanan'}
            onPress={() => switchTab('pesanan')}
          />
        </View>

        <Animated.View style={{ gap: 20, opacity: contentFade }}>
          {tab === 'laporan' ? (
            <>
              {/* Figma node 221:914. */}
              <View className="gap-[24px] rounded-[12px] bg-neutral-200 p-[20px]">
                <View className="gap-[12px]">
                  <View className="flex-row items-center justify-between">
                    <Text className="font-inter-bold text-[14px] text-neutral-900">
                      {t('Keuangan')}
                    </Text>
                    <MoreMenu
                      label={t('Menu laporan')}
                      items={[
                        {
                          label: t('Edit event detail'),
                          onPress: () =>
                            router.push({
                              pathname: '/buka-event-jastip',
                              params: { editId: event.id },
                            }),
                        },
                        { label: t('Download laporan Excel'), onPress: handleDownloadReport },
                      ]}
                    />
                  </View>
                  <View className="flex-row gap-[12px]">
                    <Stat label={t('Jastip budget')} value={formatMoney(event.budget ?? 0)} />
                    <Stat label={t('Pengeluaran')} value={formatMoney(expenseTotal)} />
                  </View>
                  <View className="flex-row flex-wrap gap-x-[48px] gap-y-[12px]">
                    <Stat label={t('Pesanan')} value={String(event.totalOrder)} />
                    <Stat label={t('Revenue')} value={formatMoney(event.revenue)} />
                    <Stat label={t('Profit')} value={formatMoney(getEventProfit(event))} />
                  </View>
                </View>
                <View className="gap-[12px]">
                  <Text className="font-inter-bold text-[14px] text-neutral-900">
                    {t('Status pembayaran')}
                  </Text>
                  <View className="flex-row flex-wrap gap-x-[32px] gap-y-[12px]">
                    <Stat
                      label={t('Lunas')}
                      value={String(lunasOrders.length)}
                      note={formatMoney(lunasTotal)}
                    />
                    <Stat
                      label={t('Belum lunas')}
                      value={String(sebagianOrders.length)}
                      note={`Sisa ${formatMoney(sebagianSisa)}`}
                    />
                    <Stat
                      label={t('Belum Dibayar')}
                      value={String(belumOrders.length)}
                      note={formatMoney(belumTotal)}
                    />
                  </View>
                </View>
              </View>

              {reportNotice ? (
                <Text className="font-inter text-[12px] text-neutral-700">{reportNotice}</Text>
              ) : null}

              {/* Figma node 222:950. */}
              <View className="gap-[10px]">
                <Text className="font-inter-semibold text-[16px] text-neutral-800">
                  {t('Pengeluaran')}
                </Text>
                {expenses.length === 0 ? (
                  <Text className="font-inter text-[10px] italic text-neutral-800">
                    {t('Belum ada pengeluaran')}
                  </Text>
                ) : (
                  expenses.map((expense) => (
                    <View
                      key={expense.id}
                      className="flex-row items-center gap-[10px] rounded-[8px] bg-neutral-200 p-[10px]">
                      <View className="flex-1 gap-[2px]">
                        <Text numberOfLines={1} className="font-inter text-[12px] text-neutral-900">
                          {expense.nama}
                        </Text>
                        {expense.tanggal ? (
                          <Text className="font-inter text-[10px] text-neutral-700">
                            {formatDate(new Date(expense.tanggal))}
                          </Text>
                        ) : null}
                      </View>
                      <Text className="font-inter-semibold text-[12px] text-neutral-900">
                        {formatMoney(expense.jumlah)}
                      </Text>
                      <Pressable
                        onPress={() => setExpenseToDelete(expense)}
                        accessibilityRole="button"
                        accessibilityLabel={t('Hapus pengeluaran {name}', { name: expense.nama })}
                        hitSlop={8}>
                        <Text className="font-inter text-[12px] text-red-500">{t('Hapus')}</Text>
                      </Pressable>
                    </View>
                  ))
                )}
                <Pressable
                  onPress={() => setAddingExpense(true)}
                  accessibilityRole="button"
                  className="self-start rounded-[8px] border border-orange-400 bg-orange-50 p-[10px]">
                  <Text className="font-inter text-[12px] text-orange-500">
                    {t('+Tambah pengeluaran')}
                  </Text>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <Link href={{ pathname: '/tambah-pesanan', params: { eventId: event.id } }} asChild>
                <Pressable className="w-full items-center justify-center rounded-[12px] bg-orange-500 px-[10px] py-[16px]">
                  <Text className="font-inter-semibold text-[14px] text-orange-50">
                    {t('+ Tambah pesanan')}
                  </Text>
                </Pressable>
              </Link>

              {/* Figma node 218:833. Filters both lists below as you type. */}
              <View className="flex-row items-center gap-[10px] rounded-[8px] border border-neutral-400 bg-white px-[10px]">
                <MagnifyingGlassIcon width={16} height={16} />
                <Input
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t('Cari pesanan dengan nama atau barang')}
                  placeholderTextColor="#d1d5db"
                  accessibilityLabel={t('Cari pesanan')}
                  autoCapitalize="none"
                  autoCorrect={false}
                  className="h-auto min-h-[37px] min-w-0 flex-1 border-0 bg-transparent p-0 text-[12px] text-neutral-800 shadow-none"
                />
              </View>

              {/* Figma node 222:1085, with a third chip for partly paid
                orders: one list at a time. Three layers so the white pill
                can slide between the chips: the grey chip shapes, the
                pill, then the labels on top. The chips share the row's
                width equally. */}
              <View className="flex-row" style={{ gap: CHIP_GAP }}>
                <View
                  className="absolute bottom-0 left-0 right-0 top-0 flex-row"
                  style={{ gap: CHIP_GAP }}
                  pointerEvents="none">
                  {PAID_FILTERS.map(([value]) => (
                    <View
                      key={value}
                      className="flex-1 rounded-[36px] border border-neutral-300 bg-neutral-200"
                    />
                  ))}
                </View>
                {chipWidth > 0 ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      CHIP_PILL,
                      {
                        width: chipWidth,
                        transform: [
                          {
                            translateX: chipPosition.interpolate({
                              inputRange: [0, 1],
                              outputRange: [0, chipWidth + CHIP_GAP],
                            }),
                          },
                        ],
                      },
                    ]}
                  />
                ) : null}
                {PAID_FILTERS.map(([value, label]) => (
                  <FilterChip
                    key={value}
                    label={t(label)}
                    active={paidFilter === value}
                    onPress={() => switchPaidFilter(value)}
                  />
                ))}
              </View>

              <Animated.View
                style={{
                  opacity: listFade,
                  transform: [
                    {
                      translateY: listFade.interpolate({
                        inputRange: [0, 1],
                        outputRange: [10, 0],
                      }),
                    },
                  ],
                }}>
                <OrderList
                  searching={searching}
                  orders={ordersByStatus[paidFilter].filter(matchesQuery)}
                  eventId={event.id}
                />
              </Animated.View>
            </>
          )}
        </Animated.View>
      </ScrollView>

      <TambahPengeluaranSheet
        visible={addingExpense}
        onClose={() => setAddingExpense(false)}
        onSave={(input) => addExpense(event.id, input)}
      />
      <ConfirmDialog
        visible={expenseToDelete !== null}
        title={t('Hapus pengeluaran?')}
        message={t('Pengeluaran "{name}" akan dihapus dan tidak bisa dikembalikan.', {
          name: expenseToDelete?.nama ?? '',
        })}
        confirmLabel={t('Hapus')}
        onConfirm={() => {
          if (expenseToDelete) deleteExpense(event.id, expenseToDelete.id);
          setExpenseToDelete(null);
        }}
        onCancel={() => setExpenseToDelete(null)}
      />
      <ConfirmDialog
        visible={confirmingDelete}
        title={t('Hapus event?')}
        message={[
          event.orders.length > 0
            ? t(
                'Event "{event}" dan {n} pesanan di dalamnya akan dihapus dari semua perangkat toko ini dan tidak bisa dikembalikan.',
                { event: event.namaAcara, n: event.orders.length }
              )
            : t(
                'Event "{event}" akan dihapus dari semua perangkat toko ini dan tidak bisa dikembalikan.',
                { event: event.namaAcara }
              ),
          refundable
            ? t('Token buka event akan dikembalikan ke saldo toko.')
            : !charges.openedPaid.includes(event.id)
              ? null
              : event.orders.length > 0
                ? t('Token tidak dikembalikan karena event ini sudah punya pesanan.')
                : t('Token tidak dikembalikan karena event ini sudah dimulai.'),
        ]
          .filter(Boolean)
          .join('\n\n')}
        confirmLabel={t('Hapus')}
        onConfirm={handleDeleteEvent}
        onCancel={() => setConfirmingDelete(false)}
      />
      <ConfirmDialog
        visible={confirmingPublish}
        title={t('Publikasikan form order?')}
        message={
          prices.publishEvent === 0
            ? t('Gratis selama masa beta. Setelah itu link form order bisa dibagikan ke customer.')
            : t(
                '{n} token akan dipakai dari saldo toko (saldo sekarang {balance} token). Setelah itu link form order bisa dibagikan ke customer, dan membagikannya lagi tidak dikenai biaya.',
                { n: prices.publishEvent, balance: shop?.tokenBalance ?? 0 }
              )
        }
        confirmLabel={t('Publikasikan')}
        tone="primary"
        onConfirm={handlePublish}
        onCancel={() => setConfirmingPublish(false)}
      />
    </View>
  );
}

type EventTab = 'laporan' | 'pesanan';

function startOfDay(date: Date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

const BANNER_SHADOW = { boxShadow: '0px 4px 6.1px rgba(0, 0, 0, 0.25)' };
// Both spellings: `backgroundImage` is what the web build reads, the
// experimental one what native does.
const BANNER_GRADIENT = 'linear-gradient(to bottom, rgba(102,102,102,0.8), rgba(0,0,0,0.8))';
const BANNER_SHADE = {
  backgroundImage: BANNER_GRADIENT,
  experimental_backgroundImage: BANNER_GRADIENT,
} as object;

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <View className="gap-[4px]">
      <Text className="font-inter text-[12px] text-neutral-900">{label}</Text>
      <Text className="font-inter-semibold text-[14px] text-neutral-900">{value}</Text>
      {note ? <Text className="font-inter text-[12px] text-neutral-900">{note}</Text> : null}
    </View>
  );
}

function TabButton({
  label,
  Icon,
  active,
  onPress,
}: {
  label: string;
  Icon: React.ComponentType<{ width: number; height: number; color: string }>;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      aria-selected={active}
      className="flex-1 flex-row items-center justify-center gap-[10px] rounded-[36px] border border-transparent px-[16px] py-[6px]">
      <Icon width={24} height={24} color={active ? '#1f2937' : '#4b5563'} />
      <Text
        className={
          active
            ? 'font-inter-semibold text-[14px] text-neutral-900'
            : 'font-inter-semibold text-[14px] text-neutral-700'
        }>
        {label}
      </Text>
    </Pressable>
  );
}

const TRANSITION_MS = 220;
const TAB_PILL = {
  position: 'absolute',
  top: 5,
  bottom: 5,
  left: 5,
  borderRadius: 36,
  borderWidth: 1,
  borderColor: '#e5e7eb',
  backgroundColor: '#fafafa',
  boxShadow: '0px 4px 4.1px rgba(0, 0, 0, 0.15)',
} as const;

function FilterChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      aria-pressed={active}
      className="flex-1 items-center justify-center rounded-[36px] border border-transparent px-[4px] py-[6px]">
      <Text numberOfLines={1} className="font-inter-semibold text-[13px] text-neutral-700">
        {label}
      </Text>
    </Pressable>
  );
}

// The List pesanan chips, in the order they appear. Labels go through t().
const PAID_FILTERS: Array<[PaymentStatus, string]> = [
  ['belum', 'Belum dibayar'],
  ['belumLunas', 'Belum lunas'],
  ['lunas', 'Sudah dibayar'],
];
const CHIP_GAP = 9;
const LIST_TRANSITION_MS = 300;
const CHIP_PILL = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: 0,
  borderRadius: 36,
  backgroundColor: '#fafafa',
  boxShadow: '0px 4px 4.25px rgba(0, 0, 0, 0.15)',
} as const;

function OrderList({
  orders,
  eventId,
  searching,
}: {
  orders: Order[];
  eventId: string;
  /** A search is active, so an empty list means "no match", not "no orders". */
  searching: boolean;
}) {
  const t = useT();
  return (
    <View className="gap-[8px]">
      {orders.length === 0 ? (
        <Text className="font-inter text-[10px] italic text-neutral-800">
          {searching ? t('Tidak ada pesanan yang cocok') : t('Belum ada pesanan')}
        </Text>
      ) : (
        <View className="gap-[8px]">
          {orders.map((order) => (
            <Link
              key={order.id}
              href={{ pathname: '/order-detail', params: { eventId, orderId: order.id } }}
              asChild>
              <Pressable className="flex-row items-center justify-between rounded-[8px] bg-orange-50 p-[10px]">
                <View className="gap-[2px]">
                  <Text className="font-inter-semibold text-[12px] text-neutral-800">
                    {order.orderNumber} · {order.nama}
                    {order.sumber === 'customer' && order.totalPembayaran === 0
                      ? t(' · dari form customer, isi harga')
                      : ''}
                  </Text>
                  <Text className="font-inter text-[10px] text-neutral-600">
                    {t('{n} barang', { n: order.items.length })} ·{' '}
                    {formatMoney(order.totalPembayaran)}
                  </Text>
                  {getKelebihanBayar(order) > 0 ? (
                    <Text className="font-inter-semibold text-[10px] text-red-600">
                      {t('Kelebihan bayar: kembalikan {amount}', {
                        amount: formatMoney(getKelebihanBayar(order)),
                      })}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            </Link>
          ))}
        </View>
      )}
    </View>
  );
}
