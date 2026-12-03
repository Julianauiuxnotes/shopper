import * as React from 'react';
import { rpc } from './backend';
import type { JastipEvent } from './events-store';
import { linkLanguageParam } from './i18n';
import { publicBaseUrl } from './link-codec';
import { formatMoney } from './money';
import { buildOrderFormPayload, type OrderFormItem } from './order-form-link';
import type { SaleItem } from './sale-items';
import { useSettings } from './settings-store';
import { storage } from './storage';
import { supabase } from './supabase';

// PROTOTYPE (branch prototype/sale-items): an event's Daftar barang jualan
// on the server (supabase/migrations/0019_shopper_sale_catalogs.sql), for
// the customer order form. One live list per event: every item link,
// app.justipers.com/o#c.<id>.<kode>, opens the form with that item picked
// and the event's current items to search, at their current prices.

const ID = /^[A-Za-z0-9]{10}$/;
const KODE = /^[A-Za-z0-9]{1,10}$/;

/** The link in an item's caption. */
export function saleItemLink(catalogId: string, kode: string) {
  return `${publicBaseUrl()}/o${linkLanguageParam()}#c.${catalogId}.${kode}`;
}

/** Reads "c.<id>.<kode>" from a link's fragment; null for anything else. */
export function parseSaleItemFragment(fragment: string) {
  const m = /^c\.([A-Za-z0-9]{10})\.([A-Za-z0-9]{1,10})$/.exec(fragment);
  return m ? { catalogId: m[1], kode: m[2] } : null;
}

/** For the order form: the event's form data and items behind a link id. */
export async function fetchSaleCatalog(
  id: string
): Promise<{ form: string; items: OrderFormItem[] } | null> {
  if (!ID.test(id)) return null;
  const data = await rpc<{ form?: unknown; items?: unknown } | null>('shopper_get_sale_catalog', {
    p_id: id,
  });
  if (!data || typeof data.form !== 'string' || !Array.isArray(data.items)) return null;
  const items = data.items.filter(
    (it): it is OrderFormItem =>
      !!it &&
      typeof it.kode === 'string' &&
      KODE.test(it.kode) &&
      typeof it.nama === 'string' &&
      typeof it.harga === 'string'
  );
  return { form: data.form, items };
}

/** What step 1 of an item link's order form learns about a number: masked only. */
export type KnownCustomer = {
  nama: string;
  alamat: string;
  items: number;
  /** What they ordered at this event, per product (migration 0022; empty before it). */
  list: Array<{ namaProduk: string; jumlah: number }>;
};

/**
 * Whether this WhatsApp number already ordered at the item link's event
 * (migration 0021), and if so its masked name and address ("S***a"), item
 * count and, since 0022, the products and quantities. Null when it hasn't.
 * Never any full details.
 */
export async function lookupCustomer(
  catalogId: string,
  whatsapp: string
): Promise<KnownCustomer | null> {
  if (!ID.test(catalogId)) return null;
  const data = await rpc<{ nama?: unknown; alamat?: unknown; items?: unknown; list?: unknown } | null>(
    'shopper_lookup_customer',
    { p_catalog_id: catalogId, p_whatsapp: whatsapp }
  );
  if (!data || typeof data.nama !== 'string') return null;
  return {
    nama: data.nama,
    alamat: typeof data.alamat === 'string' ? data.alamat : '',
    items: typeof data.items === 'number' ? data.items : 0,
    list: Array.isArray(data.list)
      ? data.list.flatMap((it: unknown) => {
          const o = it as { nama?: unknown; jumlah?: unknown } | null;
          return o && typeof o.nama === 'string' && typeof o.jumlah === 'number'
            ? [{ namaProduk: o.nama, jumlah: o.jumlah }]
            : [];
        })
      : [],
  };
}

async function saveSaleCatalog(eventId: string, form: string, items: OrderFormItem[]) {
  const { data, error } = await supabase.rpc('shopper_save_sale_catalog', {
    p_event_id: eventId,
    p_form: form,
    p_items: items,
  });
  if (error || typeof data !== 'string' || !ID.test(data)) {
    throw error ?? new Error('catalog_save_failed');
  }
  return data;
}

const idKey = (eventId: string) => `saleCatalogId:${eventId}`;

/**
 * Keeps the event's list on the server in step with `items` (the jastiper's
 * own list, plus an item still being added, if any) while `enabled` (the
 * order form is published). Returns the list's id, which item links need;
 * it's remembered on the device, so links work at once on later visits.
 */
export function useSaleCatalog(
  event: JastipEvent | undefined,
  items: Array<Pick<SaleItem, 'kode' | 'nama' | 'hargaPelanggan'>> | null,
  enabled: boolean
) {
  const { userProfile, adminWhatsapp, orderInbox, ensureOrderInbox, ready } = useSettings();
  const [catalogId, setCatalogId] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (ready && !orderInbox) ensureOrderInbox().catch(() => {});
  }, [ready, orderInbox, ensureOrderInbox]);

  React.useEffect(() => {
    if (!event) return;
    storage.get<string | null>(idKey(event.id), null).then((id) => {
      if (id && ID.test(id)) setCatalogId(id);
    });
  }, [event?.id]);

  const list = (items ?? [])
    .filter((it) => it.hargaPelanggan > 0)
    .map((it) => ({ kode: it.kode, nama: it.nama, harga: formatMoney(it.hargaPelanggan) }))
    .sort((a, b) => a.kode.localeCompare(b.kode));
  const signature = JSON.stringify(list);

  React.useEffect(() => {
    if (!enabled || !event || !orderInbox || items === null) return;
    let alive = true;
    // Waits for typing to settle before saving.
    const timer = setTimeout(async () => {
      const form = buildOrderFormPayload(event, {
        namaJastip: userProfile.namaJastip || 'Jastip by Juli',
        whatsapp: adminWhatsapp || userProfile.telepon || '',
        inboxId: orderInbox.id,
      });
      try {
        const id = await saveSaleCatalog(event.id, form, list);
        if (!alive) return;
        setFailed(false);
        setCatalogId(id);
        storage.set(idKey(event.id), id);
      } catch {
        if (alive) setFailed(true);
      }
    }, 600);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled, event?.id, orderInbox?.id, userProfile.namaJastip, adminWhatsapp]);

  return { catalogId, failed };
}
