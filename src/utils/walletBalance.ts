import { Transaction, Wallet } from '../types';

function toFiniteNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Menghitung saldo dompet dari initial_balance + riwayat transaksi dompet terkait.
 */
export function computeWalletBalanceFromTransactions(
  wallet?: Partial<Wallet> | null,
  transactions?: Transaction[]
): number {
  if (!wallet) return 0;
  const base = toFiniteNumber(wallet.initial_balance) ?? 0;
  const walletId = String(wallet.id ?? '').trim();
  if (!walletId || !Array.isArray(transactions) || transactions.length === 0) {
    return base;
  }

  const delta = transactions.reduce((sum, tx) => {
    if (!tx) return sum;
    const txWalletId = String(tx.wallet_id ?? tx.account_id ?? '').trim();
    if (txWalletId !== walletId) return sum;
    const amount = toFiniteNumber(tx.amount) ?? 0;
    return sum + (tx.type === 'in' ? amount : -amount);
  }, 0);

  return base + delta;
}

/**
 * Mengambil saldo tampilan dompet secara konsisten:
 * current_balance -> balance -> (initial_balance + transaksi jika tersedia) -> initial_balance -> 0.
 */
export function getWalletDisplayBalance(
  wallet?: Partial<Wallet> | null,
  transactions?: Transaction[]
): number {
  if (!wallet) return 0;

  const currentBal = toFiniteNumber(wallet.current_balance);
  if (currentBal !== null) {
    return currentBal;
  }

  const bal = toFiniteNumber(wallet.balance);
  if (bal !== null) {
    return bal;
  }

  if (Array.isArray(transactions) && String(wallet.id ?? '').trim()) {
    return computeWalletBalanceFromTransactions(wallet, transactions);
  }

  return toFiniteNumber(wallet.initial_balance) ?? 0;
}

function parseTimestampMs(raw?: string): number {
  if (!raw) return Number.MAX_SAFE_INTEGER;
  const normalized = raw.includes(' ') && !raw.includes('T') ? raw.replace(' ', 'T') : raw;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/**
 * Menghapus dompet dengan id kosong atau duplikat, lalu mengurutkan:
 * is_priority terlebih dahulu, kemudian created_at (stabil).
 */
export function normalizeAndSortWallets(wallets: Wallet[]): Wallet[] {
  if (!Array.isArray(wallets)) return [];

  const deduped = new Map<string, { wallet: Wallet; order: number }>();
  wallets.forEach((w, index) => {
    if (!w || typeof w !== 'object') return;
    const cleanId = String(w.id ?? '').trim();
    if (!cleanId) return;

    const existing = deduped.get(cleanId);
    if (!existing) {
      deduped.set(cleanId, {
        wallet: { ...w, id: cleanId },
        order: index,
      });
    } else {
      deduped.set(cleanId, {
        wallet: {
          ...existing.wallet,
          ...w,
          id: cleanId,
        },
        order: existing.order,
      });
    }
  });

  return Array.from(deduped.values())
    .sort((a, b) => {
      const priorityDiff =
        Number(Boolean(b.wallet.is_priority)) - Number(Boolean(a.wallet.is_priority));
      if (priorityDiff !== 0) return priorityDiff;

      const timeDiff =
        parseTimestampMs(a.wallet.created_at) - parseTimestampMs(b.wallet.created_at);
      if (timeDiff !== 0) return timeDiff;

      return a.order - b.order;
    })
    .map((entry) => entry.wallet);
}
