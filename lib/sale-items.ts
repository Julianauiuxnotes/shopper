import * as React from 'react';
import { roundMoney } from './money';
import { storage } from './storage';

// PROTOTYPE (branch prototype/sale-items): "Barang jualan", the products a
// jastiper photographs while scouting an event, prices for customers and
// posts to their WhatsApp groups and status.
//
// On this device only for now: the list sits in lib/storage.ts per event
// and the photos in IndexedDB (a whole event's photos would overflow
// localStorage's ~5 MB). Nothing reaches Supabase yet; that comes if the
// idea holds up.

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
};

export type SaleItemInput = Omit<SaleItem, 'id' | 'kode' | 'dibuat' | 'dibagikan'>;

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
    return () => {
      listeners.delete(refresh);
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
    items.map((item) => (item.id === id ? { ...item, ...input } : item))
  );
}

export async function deleteSaleItem(eventId: string, id: string) {
  const items = await read(eventId);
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
        ? { ...item, dibagikan: now }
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
