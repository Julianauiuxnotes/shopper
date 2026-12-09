import CaretCircleLeftIcon from '@/assets/images/figma/icon-caret-circle-left.svg';
import { useOrderFormGate } from '@/components/order-form-gate';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { MoreMenu } from '@/components/ui/more-menu';
import { Text } from '@/components/ui/text';
import { useEvents } from '@/lib/events-store';
import { useT } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { saleCaption } from '@/lib/sale-caption';
import { saleItemLink, useSaleCatalog } from '@/lib/sale-catalog';
import {
  deleteSaleItem,
  loadPhoto,
  markShared,
  type SaleItem,
  usePhotoUrl,
  useSaleItems,
} from '@/lib/sale-items';
import { downloadPosts, sharePosts } from '@/lib/sale-post-image';
import { cn } from '@/lib/utils';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as React from 'react';
import { Image, Pressable, ScrollView, View } from 'react-native';

// PROTOTYPE (branch prototype/sale-items): an event's "Barang jualan", the
// products the jastiper photographed and priced while scouting, each
// ready to post to WhatsApp groups and status.
export default function BarangJualanScreen() {
  const router = useRouter();
  const t = useT();
  const { getEvent } = useEvents();
  const { eventId } = useLocalSearchParams<{ eventId?: string }>();
  const event = eventId ? getEvent(eventId) : undefined;
  const items = useSaleItems(eventId);
  const [toDelete, setToDelete] = React.useState<SaleItem | null>(null);
  const [notice, setNotice] = React.useState('');

  // The finished images, loaded ahead so a tap can open the share sheet
  // at once (browsers only allow it during the tap).
  const [posts, setPosts] = React.useState<Record<string, Blob>>({});
  const itemIds = items?.map((item) => item.id).join(',') ?? '';
  const [postVersion, setPostVersion] = React.useState(0);
  React.useEffect(() => {
    if (!items) return;
    let alive = true;
    Promise.all(
      items.map(async (item) => [item.id, await loadPhoto(`${item.id}:post`)] as const)
    ).then((entries) => {
      if (!alive) return;
      const next: Record<string, Blob> = {};
      for (const [id, blob] of entries) if (blob) next[id] = blob;
      setPosts(next);
      setPostVersion((v) => v + 1);
    });
    return () => {
      alive = false;
    };
    // Reload when items are added, removed or edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemIds, items?.map((item) => item.hargaPelanggan + item.nama).join('|')]);

  const unshared = (items ?? []).filter((item) => !item.dibagikan && posts[item.id]);

  // Captions link to the event's list on the server (lib/sale-catalog.ts),
  // kept in step with this list.
  const gate = useOrderFormGate(event);
  const { catalogId, failed: catalogFailed } = useSaleCatalog(event, items, gate.published);

  async function share(list: SaleItem[]) {
    if (!eventId) return;
    const files = list
      .filter((item) => posts[item.id])
      .map((item) => ({ blob: posts[item.id], name: `${item.kode}.jpg` }));
    if (files.length === 0) return;
    if (!gate.check()) return;
    if (!catalogId) {
      setNotice(
        catalogFailed
          ? t('Link order belum bisa dibuat. Cek koneksi internet, lalu coba lagi.')
          : t('Menyiapkan link order, tunggu sebentar lalu tap lagi.')
      );
      return;
    }
    const result = await sharePosts(
      files,
      saleCaption(
        list.map((item) => ({ ...item, link: saleItemLink(catalogId, item.kode) })),
        t
      )
    );
    if (result === 'unsupported') {
      downloadPosts(files);
      setNotice(t('Gambar diunduh. Kirim dari galeri ke WhatsApp.'));
      return;
    }
    if (result === 'shared') {
      await markShared(
        eventId,
        list.map((item) => item.id)
      );
      setNotice('');
    }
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

  return (
    <View className="flex-1 bg-white">
      <View className="flex-row items-center gap-[5px] px-[20px] pt-[20px]">
        <Pressable
          onPress={() =>
            // After a page refresh there's no history to go back to.
            router.canGoBack()
              ? router.back()
              : router.replace({ pathname: '/event-detail', params: { id: event.id } })
          }
          hitSlop={8}>
          <CaretCircleLeftIcon width={24} height={24} />
        </Pressable>
        <View className="flex-1">
          <Text numberOfLines={1} className="font-inter-bold text-[16px] text-[#5d5d5d]">
            {t('Daftar barang jualan')}
          </Text>
          <Text numberOfLines={1} className="font-inter text-[11px] text-neutral-500">
            {event.namaAcara}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerClassName="gap-[14px] px-[20px] pb-[40px] pt-[16px]">
        <View className="self-start rounded-[99px] bg-neutral-200 px-[10px] py-[3px]">
          <Text className="font-inter text-[10px] text-neutral-700">
            {t('Prototipe · tersimpan di perangkat ini saja')}
          </Text>
        </View>

        <Pressable
          onPress={() => router.push({ pathname: '/tambah-barang', params: { eventId: event.id } })}
          accessibilityRole="button"
          className="items-center rounded-[12px] bg-orange-500 px-[10px] py-[16px]">
          <Text className="font-inter-semibold text-[14px] text-white">{t('+ Tambah barang')}</Text>
        </Pressable>

        {unshared.length > 1 ? (
          <Pressable
            onPress={() => share(unshared)}
            accessibilityRole="button"
            className="items-center rounded-[12px] border border-orange-500 px-[10px] py-[14px]">
            <Text className="font-inter-semibold text-[14px] text-orange-500">
              {t('Bagikan {n} barang yang belum dibagikan', { n: unshared.length })}
            </Text>
          </Pressable>
        ) : null}

        {notice ? <Text className="font-inter text-[12px] text-neutral-700">{notice}</Text> : null}
        {gate.notice ? (
          <Text className="font-inter-semibold text-[12px] text-orange-600">{gate.notice}</Text>
        ) : null}

        {items === null ? null : items.length === 0 ? (
          <Text className="font-inter text-[12px] italic text-neutral-600">
            {t(
              'Belum ada barang. Foto barang yang kamu temukan di event, kasih harga, lalu bagikan ke grup WhatsApp dan status.'
            )}
          </Text>
        ) : (
          items.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              version={postVersion}
              ready={!!posts[item.id]}
              // Synced from another phone: its photo stayed there.
              noPhoto={postVersion > 0 && !posts[item.id]}
              onShare={() => share([item])}
              onEdit={() =>
                router.push({
                  pathname: '/tambah-barang',
                  params: { eventId: event.id, itemId: item.id },
                })
              }
              onDelete={() => setToDelete(item)}
            />
          ))
        )}
      </ScrollView>

      <ConfirmDialog
        visible={toDelete !== null}
        title={t('Hapus barang?')}
        message={t('Barang {kode} akan dihapus dari daftar ini.', { kode: toDelete?.kode ?? '' })}
        confirmLabel={t('Hapus')}
        onConfirm={() => {
          if (toDelete && eventId) deleteSaleItem(eventId, toDelete.id);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
      {gate.dialog}
    </View>
  );
}

function ItemRow({
  item,
  version,
  ready,
  noPhoto,
  onShare,
  onEdit,
  onDelete,
}: {
  item: SaleItem;
  version: number;
  ready: boolean;
  noPhoto: boolean;
  onShare: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const thumb = usePhotoUrl(`${item.id}:foto`, version);
  const sharedAt = item.dibagikan ? new Date(item.dibagikan) : null;
  return (
    <View className="flex-row gap-[10px] rounded-[10px] bg-neutral-100 p-[10px]">
      <View className="h-[72px] w-[72px] overflow-hidden rounded-[8px] bg-neutral-300">
        {thumb ? (
          <Image source={{ uri: thumb }} resizeMode="cover" className="h-full w-full" />
        ) : null}
      </View>
      <View className="flex-1 gap-[3px]">
        <View className="flex-row items-center gap-[6px]">
          <View className="rounded-[99px] bg-orange-500 px-[7px] py-[1px]">
            <Text className="font-inter-bold text-[10px] text-white">{item.kode}</Text>
          </View>
          <Text
            numberOfLines={1}
            className="flex-1 font-inter-semibold text-[12px] text-neutral-900">
            {item.nama || t('Tanpa nama')}
          </Text>
          <MoreMenu
            label={t('Menu barang')}
            items={[
              { label: t('Edit'), onPress: onEdit },
              { label: t('Hapus'), destructive: true, onPress: onDelete },
            ]}
          />
        </View>
        <Text className="font-inter-bold text-[14px] text-orange-600">
          {formatMoney(item.hargaPelanggan)}
        </Text>
        <Text className="font-inter text-[10px] text-neutral-600">
          {t('Harga di event {asli} + fee {fee}', {
            asli: formatMoney(item.hargaAsli),
            fee: formatMoney(item.hargaPelanggan - item.hargaAsli),
          })}
        </Text>
        <View className="mt-[4px] flex-row items-center justify-between">
          <Text
            className={cn(
              'font-inter text-[10px]',
              sharedAt ? 'text-green-700' : 'text-neutral-500'
            )}>
            {sharedAt
              ? t('✓ Dibagikan {time}', {
                  time: sharedAt.toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                })
              : t('Belum dibagikan')}
          </Text>
          {noPhoto ? (
            <Pressable onPress={onEdit} accessibilityRole="button" hitSlop={6}>
              <Text className="font-inter-semibold text-[11px] text-orange-600 underline">
                {t('Tambah foto untuk bagikan')}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={onShare}
              disabled={!ready}
              accessibilityRole="button"
              className={cn(
                'rounded-[8px] bg-orange-500 px-[12px] py-[6px]',
                !ready && 'opacity-50'
              )}>
              <Text className="font-inter-semibold text-[11px] text-white">
                {sharedAt ? t('Bagikan lagi') : t('Bagikan')}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}
