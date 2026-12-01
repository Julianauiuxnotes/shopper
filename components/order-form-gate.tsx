import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { AuthError, useAuth } from '@/lib/auth-store';
import type { JastipEvent } from '@/lib/events-store';
import { useT } from '@/lib/i18n';
import * as React from 'react';

// PROTOTYPE (branch prototype/sale-items): sharing a sale item needs the
// event's order form to be active, since the caption links to it. The
// first share of an event that isn't published yet asks to activate it
// (the usual publish: 1 token, once per event). The share itself can't
// follow in the same tap (activating needs the server, and the share sheet
// only opens during a tap), so the jastiper taps Bagikan once more.
export function useOrderFormGate(event: JastipEvent | undefined) {
  const t = useT();
  const { charges, isAdmin, prices, publishEvent, shop } = useAuth();
  const published = !!event && charges.published.includes(event.id);
  const [asking, setAsking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState('');

  /** True when sharing can go ahead; otherwise opens the pop-up. */
  function check() {
    if (published) return true;
    if (!isAdmin) {
      setNotice(t('Minta admin toko untuk mengaktifkan link form order event ini.'));
      return false;
    }
    setNotice('');
    setAsking(true);
    return false;
  }

  async function activate() {
    if (!event || busy) return;
    setAsking(false);
    setBusy(true);
    try {
      await publishEvent(event.id);
      setNotice(t('✓ Link form order aktif. Tap bagikan sekali lagi.'));
    } catch (error) {
      setNotice(
        error instanceof AuthError ? error.message : t('Terjadi kesalahan. Coba lagi sebentar lagi.')
      );
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <ConfirmDialog
      visible={asking}
      title={t('Aktifkan link form order?')}
      message={[
        prices.publishEvent === 0
          ? t('Membagikan barang jastip memerlukan link order form yang aktif. Gratis selama masa beta.')
          : t(
              'Membagikan barang jastip memerlukan link order form yang aktif. Aktifkan link form order barang hanya dengan {n} token per event.',
              { n: prices.publishEvent }
            ),
        prices.publishEvent === 0
          ? null
          : t('Saldo sekarang: {balance} token.', { balance: shop?.tokenBalance ?? 0 }),
      ]
        .filter(Boolean)
        .join('\n\n')}
      confirmLabel={t('Aktifkan')}
      cancelLabel={t('Batal')}
      tone="primary"
      onConfirm={activate}
      onCancel={() => setAsking(false)}
    />
  );

  return { published, check, busy, notice, setNotice, dialog };
}
