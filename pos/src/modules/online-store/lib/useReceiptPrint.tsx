// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The order's receipt is the host's own receipt (`buildReceiptPayload` +
// `printReceipt`), because the order's sale IS a sale: the same lines, the
// same fiscal block, the same paper — on the till's receipt printer when one
// is set, through the browser's print dialog otherwise. The pattern of
// `debts/lib/useReceiptPrint.tsx`, copied: one remote never imports another.

import { useCallback, useState } from 'react';
import {
  buildReceiptPayload,
  DEFAULT_RECEIPT_PAPER_WIDTH,
  getMeta,
  printReceipt,
  useAuthStore,
  usePrintableReceipt,
} from '@pos/platform';
import type { ReceiptPaperWidth, SaleDetail } from '@pos/platform';

type StoreInfo = Parameters<typeof buildReceiptPayload>[1];

export function useReceiptPrint() {
  const auth = useAuthStore((s) => s.auth);
  const { printToPdf, printablePortal } = usePrintableReceipt();
  const [printing, setPrinting] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const print = useCallback(
    async (sale: SaleDetail) => {
      const store: StoreInfo = {
        name: auth?.store.name ?? '',
        fiscal: auth?.store.fiscal ?? null,
        vertical: auth?.store.vertical?.id ?? null,
      };
      const receipt = buildReceiptPayload(sale, store);
      const [name, mm] = await Promise.all([
        getMeta<string>('receiptPrinterName'),
        getMeta<ReceiptPaperWidth>('receiptPaperWidthMm'),
      ]);
      if (!name) {
        printToPdf(receipt);
        return;
      }
      setPrinting(true);
      setStatus(null);
      try {
        await printReceipt(name, receipt, mm === 58 || mm === 80 ? mm : DEFAULT_RECEIPT_PAPER_WIDTH);
        setStatus('Чек надіслано на друк');
      } catch (e) {
        setStatus(`Не вдалося надрукувати: ${typeof e === 'string' ? e : String(e)}`);
      } finally {
        setPrinting(false);
      }
    },
    [auth, printToPdf]
  );

  return { print, printing, status, printablePortal };
}
