import { type JastipEvent, type OrderItem, useEvents } from '@/lib/events-store';
import { getSaleItems, type SaleItem } from '@/lib/sale-items';
import { ackIncomingOrders, fetchIncomingOrders } from '@/lib/order-inbox';
import { backendConfigured } from '@/lib/backend';
import { useSettings } from '@/lib/settings-store';
import { storage } from '@/lib/storage';
import * as React from 'react';
import { AppState } from 'react-native';

const POLL_MS = 60_000;
// How many already-saved submission ids to remember. Guards against
// adding an order twice if it was saved here but the acknowledgement
// never reached the server.
const REMEMBERED_IDS = 500;

// Collects orders customers submitted through the public order form
// (app/o.tsx) from this jastiper's order inbox and adds them to the
// matching event, as orders with no prices yet. Renders nothing; mounted
// once in app/_layout.tsx. Checks when the app opens, when it comes back
// to the foreground, and once a minute while open.
//
// Orders for an event this device doesn't have are left on the server
// rather than discarded.
function IncomingOrdersSync() {
  const { events, addOrder, addOrderItem, ready: eventsReady } = useEvents();
  const { orderInbox, ready: settingsReady } = useSettings();

  // The poll outlives renders; read the latest values through a ref.
  const latest = React.useRef({ events, addOrder, addOrderItem });
  latest.current = { events, addOrder, addOrderItem };
  const running = React.useRef(false);

  const sync = React.useCallback(async () => {
    if (!backendConfigured || !orderInbox || running.current) return;
    running.current = true;
    try {
      const { orders, invalidIds } = await fetchIncomingOrders(orderInbox);
      if (orders.length === 0 && invalidIds.length === 0) return;

      const seen = await storage.get<string[]>('processedSubmissions', []);
      const toAck = [...invalidIds];
      // Orders made in this run, by event and WhatsApp number: the events
      // list in `latest` doesn't show them until the next render.
      const madeNow = new Map<string, string>();
      for (const incoming of orders) {
        if (seen.includes(incoming.id)) {
          toAck.push(incoming.id);
          continue;
        }
        const event = latest.current.events.find((e) => e.kodeEvent === incoming.kodeEvent);
        if (!event) continue;
        const whatsapp = `+62${incoming.order.whatsapp}`;
        // PROTOTYPE (branch prototype/sale-items): items ordered through a
        // sale item's link come with that item's price from Barang jualan.
        const saleItems = await getSaleItems(event.id);
        const items = incoming.order.items.map((it) =>
          toOrderItem(
            it,
            saleItems.find((sale) => it.kode && sale.kode === it.kode)
          )
        );

        // Same WhatsApp number, same event, not paid in full yet: the items
        // join that customer's order instead of starting a new one.
        const key = `${event.id}|${whatsapp}`;
        const existingId = madeNow.get(key) ?? findOpenOrder(event, whatsapp)?.id;
        let added = false;
        if (existingId) {
          for (const item of items) latest.current.addOrderItem(event.id, existingId, item);
          added = true;
        } else {
          // "Pakai data sebelumnya": the form sent no name or address; take
          // them from this customer's latest order at the event (Lunas
          // ones too, which is why there's nothing to join).
          const previous =
            incoming.order.pakaiDataSebelumnya || !incoming.order.nama.trim()
              ? findLatestOrder(event, whatsapp)
              : undefined;
          const order = latest.current.addOrder(event.id, {
            nama: previous?.nama || incoming.order.nama || whatsapp,
            alamat: previous?.alamat || incoming.order.alamat,
            whatsapp,
            metodePengiriman: previous?.metodePengiriman ?? incoming.order.metodePengiriman,
            items: items.map(({ dibeli: _d, fotoStruk: _f, ...item }) => item),
            sumber: 'customer',
          });
          if (order) {
            madeNow.set(key, order.id);
            added = true;
          }
        }
        if (added) {
          seen.push(incoming.id);
          toAck.push(incoming.id);
        }
      }
      await storage.set('processedSubmissions', seen.slice(-REMEMBERED_IDS));
      await ackIncomingOrders(orderInbox, toAck);
    } catch {
      // offline or server unavailable — the next check will try again.
    } finally {
      running.current = false;
    }
  }, [orderInbox]);

  React.useEffect(() => {
    if (!eventsReady || !settingsReady || !orderInbox) return;
    sync();
    const timer = setInterval(sync, POLL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [eventsReady, settingsReady, orderInbox, sync]);

  return null;
}

/** Digits only, so "+62 812-3456" and "+628123456" match. */
function sameNumber(a: string, b: string) {
  return a.replace(/\D/g, '') === b.replace(/\D/g, '');
}

/** The customer's latest order at this event, paid or not. */
function findLatestOrder(event: JastipEvent, whatsapp: string) {
  return [...event.orders].reverse().find((o) => sameNumber(o.whatsapp, whatsapp) && o.nama);
}

/** The customer's latest order at this event that isn't Lunas yet. */
function findOpenOrder(event: JastipEvent, whatsapp: string) {
  return [...event.orders]
    .reverse()
    .find((o) => o.statusPembayaran !== 'lunas' && sameNumber(o.whatsapp, whatsapp));
}

/**
 * One submitted line as an order item. A sale item's line is priced from
 * Daftar barang jualan: Harga ke pelanggan exactly as on Tambah barang
 * (fee and rounding already inside it), Harga di event as harga asli, and
 * no separate jastip fee. The bill is harga ke pelanggan x jumlah, and the
 * gap to harga di event counts as profit (getItemMarkup).
 * Anything else arrives unpriced, for the jastiper to fill in.
 */
function toOrderItem(
  it: { namaProduk: string; jumlah: number },
  sale: SaleItem | undefined
): Omit<OrderItem, 'id'> {
  if (!sale) {
    return {
      namaProduk: it.namaProduk,
      jumlah: it.jumlah,
      harga: 0,
      feeType: 'percent',
      feeValue: 0,
      dibeli: false,
      fotoStruk: null,
    };
  }
  // Internasional events: the customer price in the event's currency, at
  // the kurs the item was entered with.
  const kurs =
    sale.hargaAsliAsing && sale.hargaAsliAsing > 0 ? sale.hargaAsli / sale.hargaAsliAsing : null;
  return {
    namaProduk: sale.nama ? `${sale.kode} · ${sale.nama}` : sale.kode,
    jumlah: it.jumlah,
    harga: sale.hargaPelanggan,
    hargaAsli: sale.hargaAsli,
    ...(kurs && sale.hargaAsliAsing !== undefined
      ? {
          hargaAsing: Math.round((sale.hargaPelanggan / kurs) * 100) / 100,
          hargaAsliAsing: sale.hargaAsliAsing,
        }
      : {}),
    feeType: 'flat',
    feeValue: 0,
    dibeli: false,
    fotoStruk: null,
  };
}

export { IncomingOrdersSync };
