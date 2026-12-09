import * as React from 'react';
import { roundMoney } from './money';
import { storage } from './storage';
import { supabase } from './supabase';

// PROTOTYPE (branch prototype/sale-items): "Barang jualan", the products a
// jastiper photographs while scouting an event, prices for customers and
// posts to their WhatsApp groups and status.
//
// The list sits in lib/storage.ts per event and is synced to the shop's
// account (migration 0023, shop_sale_items), so it comes back after logging
// in on any phone or browser. The photos stay on the phone that took them,
// in IndexedDB (a whole event's photos would overflow localStorage's ~5 MB);
// elsewhere an item shows without its photo until one is added again.

// Live on app.justipers.com for these shops only while it's a prototype
// (decided 2026-12-02): "Jastip by Juli". Everyone else's app is unchanged.
// Add a shop id here, or drop the check, to open it up.
const SALE_ITEMS_SHOPS = ['f4280d0b-2bb0-46fb-808e-056e42a614c8'];

export function saleItemsEnabled(shopId: string | null | undefined) {
  return !!shopId && SALE_ITEMS_SHOPS.includes(shopId);
}

export type SaleItem = {
  id: string;
  /** Short code customers reply with, e.g. "A01". Unique within the event. */
  kode: string;
  nama: string;
  /** The price at the event, in the shop's currency. */
  hargaAsli: number;
  /** As typed, for Internasional events. */
  hargaAsliAsing?: number;
  /** Harga normal: the usual price outside the event, in the shop's
   * currency (what the customer would pay at home). Optional; shown struck
   * through on the image when it's above the customer price. */
  hargaNormal?: number;
  feeType: 'percent' | 'flat';
  /** Percent (0-100), or a flat amount in the shop's currency. */
  feeValue: number;
  /** Round the customer price up to the next 1.000 (IDR/VND) or whole unit. */
  bulatkan: boolean;
  /** Harga ke pelanggan: hargaAsli + fee, rounded if asked. */
  hargaPelanggan: number;
  dibuat: string;
  /** Last time it was shared (ISO); absent = not shared yet. */
  dibagikan?: string;
  /** Last change (ISO), for merging the list across phones; else `dibuat`. */
  diubah?: string;
};

export type SaleItemInput = Omit<SaleItem, 'id' | 'kode' | 'dibuat' | 'dibagikan' | 'diubah'>;

/** What the customer pays for one item. */
export function hargaKePelanggan(
  hargaAsli: number,
  feeType: SaleItem['feeType'],
  feeValue: number,
  bulatkan: boolean,
  wholeCurrency: boolean
) {
  const fee = feeType === 'percent' ? hargaAsli * (feeValue / 100) : feeValue;
  const total = hargaAsli + fee;
  if (!bulatkan || total <= 0) return roundMoney(total);
  const step = wholeCurrency ? 1000 : 1;
  return Math.ceil(total / step) * step;
}

export function nextKode(items: SaleItem[]) {
  const highest = items.reduce((max, item) => {
    const n = Number(item.kode.replace(/\D/g, ''));
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  return `A${String(highest + 1).padStart(2, '0')}`;
}

// ---------- Photos (IndexedDB) ----------
// Two blobs per item: `<id>:foto` (the photo as taken, shrunk) and
// `<id>:post` (the finished image with the price, what gets shared).

const DB_NAME = 'justipers-sale-items';
const STORE = 'photos';

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const request = run(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).finally(() => db.close());
}

// Stored as raw bytes, not as a Blob: Safari on iPhone can fail to put a
// Blob into IndexedDB ("Error preparing Blob/File data").
type StoredPhoto = { type: string; data: ArrayBuffer };

export async function savePhoto(key: string, blob: Blob) {
  const value: StoredPhoto = { type: blob.type || 'image/jpeg', data: await blob.arrayBuffer() };
  await tx('readwrite', (store) => store.put(value, key));
}

export async function loadPhoto(key: string): Promise<Blob | null> {
  try {
    const value = (await tx('readonly', (store) => store.get(key))) as
      | StoredPhoto
      | Blob
      | undefined;
    if (!value) return null;
    if (value instanceof Blob) return value;
    return new Blob([value.data], { type: value.type });
  } catch {
    return null;
  }
}

function deletePhoto(key: string) {
  return tx('readwrite', (store) => store.delete(key)).catch(() => {});
}

/** An object URL for a stored photo, revoked when the component unmounts or the key changes. */
export function usePhotoUrl(key: string | null, version?: unknown) {
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!key) {
      setUrl(null);
      return;
    }
    let alive = true;
    let made: string | null = null;
    loadPhoto(key).then((blob) => {
      if (!alive || !blob) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [key, version]);
  return url;
}

// ---------- The list ----------

const listKey = (eventId: string) => `saleItems:${eventId}`;
// Deleted items' ids and when, so the server copy doesn't bring them back.
const deletedKey = (eventId: string) => `saleItemsDeleted:${eventId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, SaleItem[]>();

function emit() {
  listeners.forEach((fn) => fn());
}

async function read(eventId: string) {
  const cached = cache.get(eventId);
  if (cached) return cached;
  const items = await storage.get<SaleItem[]>(listKey(eventId), []);
  cache.set(eventId, items);
  return items;
}

async function write(eventId: string, items: SaleItem[]) {
  cache.set(eventId, items);
  emit();
  await storage.set(listKey(eventId), items);
  scheduleSync(eventId);
}

// ---------- Sync with the account (migration 0023) ----------

type Tombstone = { id: string; deleted: true; diubah: string };
type Entry = SaleItem | Tombstone;

const stamp = (e: Entry) => ('deleted' in e ? e.diubah : (e.diubah ?? e.dibuat ?? ''));

function isEntry(x: unknown): x is Entry {
  if (!x || typeof x !== 'object') return false;
  const e = x as Record<string, unknown>;
  if (typeof e.id !== 'string') return false;
  if (e.deleted === true) return typeof e.diubah === 'string';
  return (
    typeof e.kode === 'string' &&
    typeof e.nama === 'string' &&
    typeof e.hargaAsli === 'number' &&
    typeof e.hargaPelanggan === 'number' &&
    typeof e.dibuat === 'string'
  );
}

/** Per item, the newer of the two copies wins; a delete counts as a change. */
function merge(a: Entry[], b: Entry[]) {
  const byId = new Map<string, Entry>();
  for (const e of [...a, ...b]) {
    const have = byId.get(e.id);
    if (!have || stamp(e) > stamp(have)) byId.set(e.id, e);
  }
  return [...byId.values()];
}

const syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
const syncing = new Map<string, Promise<void>>();

function scheduleSync(eventId: string) {
  clearTimeout(syncTimers.get(eventId));
  syncTimers.set(
    eventId,
    setTimeout(() => void syncSaleItems(eventId), 800)
  );
}

/**
 * Brings this phone's list and the account's copy together: pulls, merges,
 * saves the result here and pushes it back when the server is behind.
 * Quietly does nothing when offline or logged out; the next change or
 * visit tries again.
 */
export function syncSaleItems(eventId: string): Promise<void> {
  const running = syncing.get(eventId);
  if (running) return running.then(() => syncSaleItems(eventId));
  const run = (async () => {
    try {
      const { data, error } = await supabase.rpc('shopper_get_sale_items', {
        p_event_id: eventId,
      });
      if (error) return;
      const remote = (Array.isArray(data) ? data : []).filter(isEntry);
      const local: Entry[] = [
        ...(await read(eventId)),
        ...Object.entries(await storage.get<Record<string, string>>(deletedKey(eventId), {})).map(
          ([id, diubah]): Tombstone => ({ id, deleted: true, diubah })
        ),
      ];
      const merged = merge(local, remote);
      const items = merged
        .filter((e): e is SaleItem => !('deleted' in e))
        .sort((x, y) => (x.dibuat < y.dibuat ? 1 : x.dibuat > y.dibuat ? -1 : 0));
      const deleted = Object.fromEntries(
        merged.filter((e): e is Tombstone => 'deleted' in e).map((e) => [e.id, e.diubah])
      );
      const key = (list: Entry[]) =>
        JSON.stringify([...list].sort((x, y) => (x.id < y.id ? -1 : 1)));
      if (key(local) !== key(merged)) {
        cache.set(eventId, items);
        await storage.set(listKey(eventId), items);
        await storage.set(deletedKey(eventId), deleted);
        emit();
      }
      if (key(remote) !== key(merged)) {
        await supabase.rpc('shopper_save_sale_items', {
          p_event_id: eventId,
          p_items: merged,
        });
      }
    } catch {
      // offline: try again later
    }
  })();
  syncing.set(eventId, run);
  return run.finally(() => {
    if (syncing.get(eventId) === run) syncing.delete(eventId);
  });
}

export function useSaleItems(eventId: string | undefined) {
  const [items, setItems] = React.useState<SaleItem[] | null>(
    eventId ? (cache.get(eventId) ?? null) : []
  );
  React.useEffect(() => {
    if (!eventId) return;
    const refresh = () => read(eventId).then(setItems);
    refresh();
    listeners.add(refresh);
    // The account's copy: on opening, and when coming back to the app.
    void syncSaleItems(eventId);
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible')
        void syncSaleItems(eventId);
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    return () => {
      listeners.delete(refresh);
      if (typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', onVisible);
    };
  }, [eventId]);
  return items;
}

/** `kode` is the one drawn on the post image (from nextKode when the form opened). */
export async function addSaleItem(
  eventId: string,
  kode: string,
  input: SaleItemInput,
  foto: Blob,
  post: Blob
) {
  const items = await read(eventId);
  const item: SaleItem = {
    ...input,
    id: Math.random().toString(36).slice(2) + Date.now().toString(36),
    kode: items.some((other) => other.kode === kode) ? nextKode(items) : kode,
    dibuat: new Date().toISOString(),
    diubah: new Date().toISOString(),
  };
  await Promise.all([savePhoto(`${item.id}:foto`, foto), savePhoto(`${item.id}:post`, post)]);
  await write(eventId, [item, ...items]);
  return item;
}

export async function updateSaleItem(
  eventId: string,
  id: string,
  input: SaleItemInput,
  foto: Blob | null,
  post: Blob
) {
  const items = await read(eventId);
  await Promise.all([
    foto ? savePhoto(`${id}:foto`, foto) : Promise.resolve(),
    savePhoto(`${id}:post`, post),
  ]);
  await write(
    eventId,
    items.map((item) =>
      item.id === id ? { ...item, ...input, diubah: new Date().toISOString() } : item
    )
  );
}

export async function deleteSaleItem(eventId: string, id: string) {
  const items = await read(eventId);
  const deleted = await storage.get<Record<string, string>>(deletedKey(eventId), {});
  await storage.set(deletedKey(eventId), { ...deleted, [id]: new Date().toISOString() });
  await write(
    eventId,
    items.filter((item) => item.id !== id)
  );
  await Promise.all([deletePhoto(`${id}:foto`), deletePhoto(`${id}:post`)]);
}

export async function markShared(eventId: string, ids: string[]) {
  const items = await read(eventId);
  const now = new Date().toISOString();
  await write(
    eventId,
    items.map((item) =>
      ids.includes(item.id)
        ? { ...item, dibagikan: now, diubah: now }
        : item
    )
  );
}

/** All of an event's sale items. */
export function getSaleItems(eventId: string) {
  return read(eventId);
}

export async function getSaleItem(eventId: string, id: string) {
  return (await read(eventId)).find((item) => item.id === id) ?? null;
}

// The fee choice carries over from one item to the next, so scouting a
// whole event means typing the fee once.
export type FeePref = { feeType: SaleItem['feeType']; feeValue: string; bulatkan: boolean };
const FEE_PREF_KEY = 'saleItemFeePref';

export function loadFeePref() {
  return storage.get<FeePref>(FEE_PREF_KEY, { feeType: 'percent', feeValue: '', bulatkan: true });
}

export function saveFeePref(pref: FeePref) {
  return storage.set(FEE_PREF_KEY, pref);
}
