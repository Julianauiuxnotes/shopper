import { formatMoney } from './money';

type T = (text: string, params?: Record<string, string | number>) => string;

/**
 * The caption sent with sale-item images (PROTOTYPE, branch prototype/sale-items).
 * Format decided by the user 2026-12-01/02 (customers order through the
 * link, so the "Balas di gambar ini…" line was dropped):
 *
 *   [Nama produk] [Harga ke pelanggan]
 *
 *   Klik link dibawah untuk order
 *   <link to the order form with this item filled in>
 *
 * Several items shared together get one line each: WhatsApp puts a single
 * caption on the batch, not one per image.
 */
export function saleCaption(
  items: Array<{ nama: string; kode?: string; hargaPelanggan: number; link?: string }>,
  t: T
) {
  const lines = items.map((item) =>
    [item.nama.trim(), formatMoney(item.hargaPelanggan)].filter(Boolean).join(' ')
  );
  const withLinks = items.filter((item) => item.link);
  const linkLines =
    withLinks.length === 0
      ? []
      : [
          '',
          t('Klik link dibawah untuk order'),
          ...(items.length === 1
            ? [withLinks[0].link as string]
            : withLinks.map((item) => `${item.nama.trim() || item.kode || ''}: ${item.link}`)),
        ];
  return [
    ...lines,
    ...linkLines,
  ].join('\n');
}
