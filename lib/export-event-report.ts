import {
  type JastipEvent,
  type Order,
  type OrderItem,
  getEventProfit,
  getItemMarkup,
  getKelebihanBayar,
  getSisaPembayaran,
  getTotalTagihan,
} from '@/lib/events-store';
import { t } from '@/lib/i18n';
import { currencyLabel, decimalsOf, roundMoney } from '@/lib/money';
import { Platform } from 'react-native';

// The event's report as an Excel file, laid out after the owner's own
// template ("Example format for Shopper download report.xlsx"): one sheet
// with the event and its finances at the top and every order below, one
// row per product; a second sheet lists the event's expenses. Built on the
// device — nothing is sent anywhere. Web only for now: saving a file on a
// phone needs the native file/share modules, which the app doesn't include.
//
// Amounts are real numbers with an "IDR" number format (the template typed
// them as text), so they can be summed and filtered in a spreadsheet.

type CellObject = {
  value: string | number | Date;
  fontWeight?: 'bold';
  align?: 'left' | 'right';
  format?: string;
  columnSpan?: number;
};
type Cell = string | number | Date | null | CellObject;

// Amounts in the shop's currency (lib/money.ts), e.g. "IDR "#,##0 or
// "SGD "#,##0.00.
const moneyFormat = () =>
  `"${currencyLabel()} "#,##0${decimalsOf() > 0 ? '.' + '0'.repeat(decimalsOf()) : ''}`;
const DATE = 'dd/mm/yyyy';

const bold = (value: string): Cell => ({ value, fontWeight: 'bold' });
const money = (value: number): Cell => ({ value, format: moneyFormat(), align: 'right' });
const count = (value: number): Cell => ({ value, align: 'right' });
const date = (value: Date): Cell => ({ value, format: DATE, align: 'left' });

// Read when the report is built, so it's in the app's current language.
const statusLabel = (): Record<Order['statusPembayaran'], string> => ({
  lunas: t('Lunas'),
  belumLunas: t('Belum lunas'),
  belum: t('Belum dibayar'),
});

/** Jastip fee for one line: per unit, percent of the price or a flat amount. */
function itemFee(item: OrderItem) {
  const perUnit = item.feeType === 'percent' ? (item.harga * item.feeValue) / 100 : item.feeValue;
  return roundMoney(perUnit * item.jumlah);
}

const sumTagihan = (orders: Order[]) =>
  orders.reduce((total, order) => total + getTotalTagihan(order), 0);

/** Places `right` beside `left` from column D on, as in the template. */
function sideBySide(left: Cell[][], right: Cell[][]): Cell[][] {
  const rows: Cell[][] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const l = left[i] ?? [];
    rows.push([l[0] ?? null, l[1] ?? null, null, ...(right[i] ?? [])]);
  }
  return rows;
}

function headerRows(event: JastipEvent, homeCountry: string): Cell[][] {
  const lunas = event.orders.filter((o) => o.statusPembayaran === 'lunas');
  const sebagian = event.orders.filter((o) => o.statusPembayaran === 'belumLunas');
  const belum = event.orders.filter((o) => o.statusPembayaran === 'belum');
  const expenses = (event.pengeluaran ?? []).reduce((total, x) => total + x.jumlah, 0);
  const foreign = event.jenis === 'internasional';

  const left: Cell[][] = [
    [bold(t('Laporan event'))],
    [t('Nama acara'), event.namaAcara],
    [t('Kode event'), event.kodeEvent],
    [t('Tanggal mulai'), date(event.tanggalDari)],
    [t('Tanggal selesai'), date(event.tanggalSampai)],
    [t('Lokasi'), event.lokasi],
    [t('Jenis event'), foreign ? t('Internasional') : homeCountry],
    ...(foreign
      ? ([
          [t('Mata uang belanja'), event.mataUang ?? ''],
          [
            t('Kurs ke {home}', { home: currencyLabel() }),
            { value: event.kurs ?? 0, align: 'left' },
          ],
        ] as Cell[][])
      : []),
  ];
  const right: Cell[][] = [
    [bold(t('Keuangan'))],
    [t('Jastip budget'), money(event.budget ?? 0)],
    [t('Pengeluaran'), money(expenses)],
    [t('Pesanan'), count(event.totalOrder)],
    [t('Revenue'), money(event.revenue)],
    [t('Profit'), money(getEventProfit(event))],
    [],
    [bold(t('Status pembayaran')), bold(t('Jumlah pesanan')), bold(t('Total tagihan'))],
    [t('Lunas'), count(lunas.length), money(sumTagihan(lunas))],
    [t('Belum lunas'), count(sebagian.length), money(sumTagihan(sebagian))],
    [t('Belum dibayar'), count(belum.length), money(sumTagihan(belum))],
  ];
  return [
    [
      {
        value: t('Powered by Justipers. No.1 Apps for Jastiper'),
        fontWeight: 'bold',
        columnSpan: 3,
      },
    ],
    [],
    ...sideBySide(left, right),
    [],
    [],
    [],
  ];
}

function orderRows(event: JastipEvent): Cell[][] {
  const foreign = event.jenis === 'internasional';
  const header = [
    t('Tanggal pesanan'),
    t('No. order'),
    t('Nama pelanggan'),
    t('Nama produk'),
    t('Jumlah'),
    t('Harga di event'),
    t('Harga ke pelanggan'),
    t('Selisih harga'),
    t('Fee jastip'),
    t('Fee jastip (%)'),
    t('Fee jastip ({currency})', { currency: currencyLabel() }),
    t('Harga + fee jastip'),
    t('DP'),
    t('Sisa pembayaran'),
    t('Kelebihan bayar'),
    t('Payment type'),
    t('Status pembayaran'),
    t('Ongkir'),
    t('Total tagihan pesanan'),
    ...(foreign
      ? [t('Harga ({currency})', { currency: event.mataUang ?? t('mata uang asing') })]
      : []),
  ].map(bold);
  const rows: Cell[][] = [header];
  for (const order of event.orders) {
    const total = getTotalTagihan(order);
    order.items.forEach((item, index) => {
      const first = index === 0;
      // Not available at the event: listed, but nothing is charged.
      const unavailable = item.tidakTersedia === true;
      const subtotal = unavailable ? 0 : item.harga * item.jumlah;
      const fee = unavailable ? 0 : itemFee(item);
      rows.push([
        order.dibuat ? date(new Date(order.dibuat)) : null,
        // On every product row, so one customer's rows can be told apart
        // by order.
        order.orderNumber,
        order.nama,
        unavailable ? t('{name} (tidak tersedia)', { name: item.namaProduk }) : item.namaProduk,
        item.jumlah,
        // The jastiper's private note of the price before their markup.
        item.hargaAsli ? money(item.hargaAsli) : null,
        money(item.harga),
        // Markup for the whole line; counts towards profit.
        item.hargaAsli && !unavailable ? money(getItemMarkup(item)) : null,
        item.feeType === 'percent'
          ? t('Pakai %')
          : t('Pakai {currency}', { currency: currencyLabel() }),
        item.feeType === 'percent' ? item.feeValue : null,
        money(fee),
        money(subtotal + fee),
        // Order-level figures once per order, so the columns can be summed.
        first && order.dp ? money(order.dp) : null,
        first ? money(getSisaPembayaran(order)) : null,
        // DP above the bill: owed back to the customer.
        first && getKelebihanBayar(order) > 0 ? money(getKelebihanBayar(order)) : null,
        // Payment type isn't recorded in the app yet: left empty for the
        // jastiper to fill in.
        null,
        statusLabel()[order.statusPembayaran] ?? '',
        first && order.pembayaranOngkir === 'awal' ? money(order.ongkir ?? 0) : null,
        first ? money(total) : null,
        ...(foreign ? [item.hargaAsing ?? null] : []),
      ]);
    });
  }
  return rows;
}

function expenseRows(event: JastipEvent): Cell[][] {
  return [
    [t('Deskripsi'), t('Tanggal'), t('Jumlah')].map(bold),
    ...(event.pengeluaran ?? []).map((x): Cell[] => [
      x.nama,
      x.tanggal ? date(new Date(x.tanggal)) : null,
      money(x.jumlah),
    ]),
  ];
}

const widths = (...values: number[]) => values.map((width) => ({ width }));

export const canExportReport = Platform.OS === 'web';

/** Builds the report and saves it through the browser's download.
 * `homeCountry` names an event that isn't Internasional. */
export async function downloadEventReport(event: JastipEvent, homeCountry: string) {
  if (!canExportReport) throw new Error('Report download is only available on web');
  // Loaded on demand: only this action needs the spreadsheet writer.
  const { default: writeExcelFile } = await import('write-excel-file/universal');
  const blob = await writeExcelFile([
    {
      data: [...headerRows(event, homeCountry), ...orderRows(event)],
      sheet: t('Laporan'),
      columns: widths(
        17,
        13,
        28,
        26,
        19,
        16,
        19,
        15,
        16,
        14,
        17,
        19,
        12,
        18,
        17,
        14,
        18,
        14,
        22,
        16
      ),
    },
    { data: expenseRows(event), sheet: t('Pengeluaran'), columns: widths(36, 14, 16) },
  ]).toBlob();

  const safeName = event.namaAcara.replace(/[^\w\- ]+/g, '').trim() || 'event';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${t('Laporan')} ${safeName} ${event.kodeEvent}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
