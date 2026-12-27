// DUITKU - cPanel MySQL REST API Database Service
// Seluruh operasi database dikirim ke PHP 8+ PDO REST API (https://api-duitku.mkverse.my.id/api)
// dengan otorisasi Bearer (Firebase ID Token atau duitku_api_token dari sessionStorage)

import {
  apiRequest,
  getVerifiedFirebaseSession,
  isApiConfigured,
  apiConfigError,
  setStoredApiToken,
  testApiConnection,
  unwrapApiArray,
} from '../lib/api';
import {
  Wallet,
  WalletType,
  CreateWalletInput,
  Transaction,
  Category,
  Debt,
  DebtType,
  UpdateDebtInput,
  DuplicateDebtOverrides,
  BulkMoveDebtsOptions,
  BulkScheduleDebtsOptions,
  BulkDebtsResult,
  DebtPayment,
  Bill,
  Budget,
  Profile,
  UserSettings,
  DatabaseStatus,
} from '../types';
import { normalizeAndSortWallets } from '../utils/walletBalance';

const DEFAULT_SETTINGS: UserSettings = { notif: 1, kunci: 0, ringkas: 1, tgt: 1 };

function readLocalPreferences(uid: string): UserSettings {
  try {
    const raw = localStorage.getItem(`dk_prefs_${uid}`);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      notif: parsed.notif ?? DEFAULT_SETTINGS.notif,
      kunci: parsed.kunci ?? DEFAULT_SETTINGS.kunci,
      ringkas: parsed.ringkas ?? DEFAULT_SETTINGS.ringkas,
      tgt: parsed.tgt ?? DEFAULT_SETTINGS.tgt,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeLocalPreferences(uid: string, settings: UserSettings): void {
  localStorage.setItem(`dk_prefs_${uid}`, JSON.stringify(settings));
}

interface DbProfileRow {
  id?: string;
  full_name?: string | null;
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
  avatar?: string | null;
  created_at?: string;
  updated_at?: string;
}

interface FirebaseSyncResponse {
  ok?: boolean;
  token?: string;
  api_token?: string;
  access_token?: string;
  data?: DbProfileRow & {
    token?: string;
    api_token?: string;
    access_token?: string;
    profile?: DbProfileRow;
    user?: DbProfileRow;
  };
  profile?: DbProfileRow;
  user?: DbProfileRow;
}

export interface InitProfileOptions {
  allowUnverified?: boolean;
  skipSeed?: boolean;
}

function parseBool(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    return clean === '1' || clean === 'true' || clean === 'yes';
  }
  return false;
}

function normalizeDueDate(raw: unknown): string {
  const clean = String(raw ?? '').trim();
  if (
    !clean ||
    clean === '-' ||
    clean === 'null' ||
    clean === 'undefined' ||
    clean === '0000-00-00' ||
    clean.startsWith('0000-00-00')
  ) {
    return '';
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) {
    return clean.slice(0, 10);
  }
  return clean;
}

function normalizePeriodMonth(raw: unknown, fallbackDueDate?: string): string | null {
  const clean = String(raw ?? '').trim();
  if (
    clean &&
    clean !== '-' &&
    clean !== 'null' &&
    clean !== 'undefined' &&
    !clean.startsWith('0000-00') &&
    /^\d{4}-\d{2}/.test(clean)
  ) {
    const monthPart = Number(clean.slice(5, 7));
    if (monthPart >= 1 && monthPart <= 12) {
      return clean.slice(0, 7);
    }
  }
  const cleanDue = normalizeDueDate(fallbackDueDate);
  if (/^\d{4}-\d{2}-\d{2}/.test(cleanDue)) {
    return cleanDue.slice(0, 7);
  }
  return null;
}

function isForbiddenOrMethodBlocked(err: unknown): boolean {
  const e = err as { status?: number; message?: string } | null;
  if (e?.status === 403 || e?.status === 405) return true;
  const msg = String(e?.message ?? '').toLowerCase();
  return msg.includes('403') || msg.includes('forbidden') || msg.includes('405');
}

function mapDbProfile(
  row: DbProfileRow,
  fallbackUser: { uid: string; email: string | null; displayName: string | null; photoURL: string | null }
): Profile {
  const uid = row.id || fallbackUser.uid;
  const resolvedEmail = (row.email || fallbackUser.email || '').trim().toLowerCase();
  const resolvedName = (
    row.full_name ||
    row.name ||
    fallbackUser.displayName ||
    resolvedEmail.split('@')[0] ||
    'Pengguna DUITKU'
  ).trim();
  const resolvedAvatar = row.avatar_url ?? row.avatar ?? fallbackUser.photoURL ?? null;

  return {
    id: uid,
    full_name: resolvedName,
    email: resolvedEmail,
    avatar_url: resolvedAvatar,
    created_at: row.created_at,
    updated_at: row.updated_at,
    name: resolvedName,
    avatar: resolvedAvatar,
    settings: readLocalPreferences(uid),
  };
}

export const dbService = {
  // Cek status koneksi cPanel MySQL API via GET /health.php
  async getConnectionStatus(): Promise<DatabaseStatus> {
    if (!isApiConfigured) {
      return {
        isConfigured: false,
        isConnected: false,
        message: apiConfigError || 'VITE_API_BASE_URL belum dikonfigurasi.',
        lastChecked: new Date().toLocaleTimeString('id-ID'),
      };
    }

    const test = await testApiConnection();
    return {
      isConfigured: true,
      isConnected: test.ok,
      message: test.message,
      lastChecked: new Date().toLocaleTimeString('id-ID'),
    };
  },

  // 1. PROFILES (sinkronisasi akun Firebase -> POST /auth.php?action=firebase-sync)
  async initUserProfile(
    uid: string,
    email: string,
    name: string,
    avatar: string | null,
    options?: InitProfileOptions
  ): Promise<Profile> {
    const allowUnverified = Boolean(options?.allowUnverified);
    const user = await getVerifiedFirebaseSession(uid, allowUnverified);

    const cleanEmail = (user.email || email || '').trim().toLowerCase();
    const fallbackName = (
      name ||
      user.displayName ||
      cleanEmail.split('@')[0] ||
      'Pengguna DUITKU'
    ).trim();
    const resolvedAvatar = avatar ?? user.photoURL ?? null;

    const response = await apiRequest<FirebaseSyncResponse>('/auth.php?action=firebase-sync', {
      method: 'POST',
      expectedUid: user.uid,
      allowUnverified,
      preferFirebaseToken: true,
      returnRaw: true,
      body: {
        uid: user.uid,
        email: cleanEmail,
        full_name: fallbackName,
        name: fallbackName,
        avatar_url: resolvedAvatar,
        email_verified: user.emailVerified,
      },
    });

    const issuedToken =
      response?.token ||
      response?.api_token ||
      response?.access_token ||
      response?.data?.token ||
      response?.data?.api_token ||
      response?.data?.access_token;

    if (issuedToken && !allowUnverified) {
      setStoredApiToken(issuedToken);
    }

    const profileRow: DbProfileRow =
      response?.profile ||
      response?.user ||
      response?.data?.profile ||
      response?.data?.user ||
      response?.data ||
      { id: user.uid };

    if (!options?.skipSeed && !allowUnverified) {
      await this.seedDefaultDataIfEmpty(user.uid);
    }

    return mapDbProfile(profileRow, user);
  },

  async seedDefaultDataIfEmpty(uid: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);

    const existingWallets = await this.getWallets(user.uid);
    if (existingWallets.length === 0) {
      const defaultWallets: Array<Omit<Wallet, 'id' | 'user_id'>> = [
        {
          name: 'Bank Utama',
          type: 'Bank',
          note: 'Rekening tabungan',
          initial_balance: 0,
          is_priority: true,
        },
        {
          name: 'E-Wallet',
          type: 'E-Wallet',
          note: 'Dompet digital',
          initial_balance: 0,
          is_priority: false,
        },
        {
          name: 'Dompet Tunai',
          type: 'Tunai',
          note: 'Uang tunai',
          initial_balance: 0,
          is_priority: false,
        },
      ];
      for (const wallet of defaultWallets) {
        await this.createWallet(user.uid, wallet);
      }
    }

    const existingCats = await this.getCategories(user.uid);
    if (existingCats.length === 0) {
      const defaultCats: Array<Omit<Category, 'id' | 'user_id'>> = [
        { name: 'Makan', type: 'out', budget: 1200000, icon: 'food' },
        { name: 'Transport', type: 'out', budget: 600000, icon: 'car' },
        { name: 'Belanja', type: 'out', budget: 1000000, icon: 'bag' },
        { name: 'Tagihan', type: 'out', budget: 900000, icon: 'receipt' },
        { name: 'Hiburan', type: 'out', budget: 400000, icon: 'game' },
        { name: 'Gaji', type: 'in', icon: 'coins' },
        { name: 'Freelance', type: 'in', icon: 'brief' },
        { name: 'Lainnya', type: 'in', icon: 'dots' },
      ];
      for (const cat of defaultCats) {
        await this.createCategory(user.uid, cat);
      }
    }
  },

  async updateProfile(
    uid: string,
    updates: { full_name?: string; avatar_url?: string | null; name?: string; avatar?: string | null }
  ): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);

    const payload: { full_name?: string; avatar_url?: string | null } = {};
    if (updates.full_name !== undefined || updates.name !== undefined) {
      payload.full_name = (updates.full_name ?? updates.name ?? '').trim();
    }
    if (updates.avatar_url !== undefined || updates.avatar !== undefined) {
      payload.avatar_url =
        updates.avatar_url !== undefined ? updates.avatar_url : updates.avatar ?? null;
    }

    await apiRequest('/profiles.php', {
      method: 'PATCH',
      expectedUid: user.uid,
      body: payload,
    });
  },

  async updateSettings(uid: string, settings: UserSettings): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    writeLocalPreferences(user.uid, settings);
  },

  // 2. WALLETS (DOMPET & REKENING)
  normalizeWallet(raw: unknown, fallback: Partial<Wallet> = {}): Wallet {
    const obj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, any>)
        : {};
    const inner =
      obj.wallet && typeof obj.wallet === 'object'
        ? (obj.wallet as Record<string, any>)
        : obj.item && typeof obj.item === 'object'
        ? (obj.item as Record<string, any>)
        : obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, any>)
        : obj;

    const resolvedId = String(
      inner.id ??
        obj.id ??
        inner.insertId ??
        obj.insertId ??
        fallback.id ??
        ''
    ).trim();

    const rawType = String(inner.type ?? fallback.type ?? 'Bank').trim();
    const validTypes: WalletType[] = ['Bank', 'E-Wallet', 'Tunai', 'ATM'];
    const resolvedType: WalletType = validTypes.includes(rawType as WalletType)
      ? (rawType as WalletType)
      : rawType.toUpperCase() === 'ATM'
      ? 'ATM'
      : 'Bank';

    const parsedBalance = Number(inner.initial_balance ?? fallback.initial_balance ?? 0);
    const resolvedInitialBalance = Number.isFinite(parsedBalance) ? parsedBalance : 0;

    const rawCurrentBalance = inner.current_balance ?? fallback.current_balance;
    const parsedCurrent =
      rawCurrentBalance !== undefined && rawCurrentBalance !== null && rawCurrentBalance !== ''
        ? Number(rawCurrentBalance)
        : undefined;
    const resolvedCurrentBalance =
      parsedCurrent !== undefined && Number.isFinite(parsedCurrent) ? parsedCurrent : undefined;

    const rawBalance = inner.balance ?? fallback.balance;
    const parsedBal =
      rawBalance !== undefined && rawBalance !== null && rawBalance !== ''
        ? Number(rawBalance)
        : undefined;
    const resolvedBalance =
      parsedBal !== undefined && Number.isFinite(parsedBal) ? parsedBal : undefined;

    const rawProvider = inner.provider_code ?? fallback.provider_code;
    const rawLast4 = inner.card_last4 ?? fallback.card_last4;
    const rawColor = inner.card_color ?? fallback.card_color;

    const cleanLast4 = rawLast4
      ? String(rawLast4).replace(/\D/g, '').slice(-4) || undefined
      : undefined;

    return {
      id: resolvedId,
      user_id: String(inner.user_id ?? fallback.user_id ?? '').trim(),
      name: String(inner.name ?? fallback.name ?? 'Dompet').trim() || 'Dompet',
      type: resolvedType,
      note: String(inner.note ?? fallback.note ?? '').trim(),
      initial_balance: resolvedInitialBalance,
      current_balance: resolvedCurrentBalance,
      balance: resolvedBalance,
      is_priority: parseBool(inner.is_priority ?? fallback.is_priority ?? false),
      provider_code: rawProvider ? String(rawProvider).trim() : undefined,
      card_last4: cleanLast4,
      card_color: rawColor ? String(rawColor).trim() : undefined,
      created_at: inner.created_at ?? fallback.created_at,
      updated_at: inner.updated_at ?? fallback.updated_at,
    };
  },

  async getWallets(uid: string): Promise<Wallet[]> {
    const user = await getVerifiedFirebaseSession(uid);
    const payload = await apiRequest<Wallet[] | { ok?: boolean; data?: Wallet[] }>('/wallets.php', {
      method: 'GET',
      expectedUid: user.uid,
    });
    const normalized = unwrapApiArray<Wallet>(payload)
      .filter((w) => w && typeof w === 'object')
      .map((w) => this.normalizeWallet(w, { user_id: user.uid }));
    return normalizeAndSortWallets(normalized);
  },

  async getAccounts(uid: string): Promise<Wallet[]> {
    return this.getWallets(uid);
  },

  async createWallet(uid: string, wallet: CreateWalletInput): Promise<Wallet> {
    const user = await getVerifiedFirebaseSession(uid);
    const safeName = String(wallet.name || '').trim();
    if (!safeName) throw new Error('Nama dompet harus diisi');

    const safeType: WalletType = wallet.type || 'Bank';
    const parsedBalance = Number(wallet.initial_balance);
    const validBalance = Number.isFinite(parsedBalance) && parsedBalance >= 0 ? parsedBalance : 0;
    const safeProviderCode = wallet.provider_code ? String(wallet.provider_code).trim() : undefined;
    const safeLast4 = wallet.card_last4
      ? String(wallet.card_last4).replace(/\D/g, '').slice(-4) || undefined
      : undefined;
    const safeCardColor = wallet.card_color ? String(wallet.card_color).trim() : undefined;
    const safeNote = String(wallet.note || '').trim();
    const safePriority = Boolean(wallet.is_priority);

    const created = await apiRequest<Wallet>('/wallets.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: {
        name: safeName,
        type: safeType,
        provider_code: safeProviderCode || null,
        card_last4: safeLast4 || null,
        card_color: safeCardColor || null,
        note: safeNote,
        initial_balance: validBalance,
        is_priority: safePriority,
      },
    });

    return this.normalizeWallet(created, {
      user_id: user.uid,
      name: safeName,
      type: safeType,
      provider_code: safeProviderCode,
      card_last4: safeLast4,
      card_color: safeCardColor,
      note: safeNote,
      initial_balance: validBalance,
      is_priority: safePriority,
    });
  },

  async createAccount(uid: string, account: CreateWalletInput): Promise<Wallet> {
    return this.createWallet(uid, account);
  },

  async setPriorityWallet(uid: string, walletId: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest('/wallets.php', {
      method: 'PATCH',
      expectedUid: user.uid,
      body: { id: walletId, is_priority: true },
    });
  },

  async setPriorityAccount(uid: string, accountId: string): Promise<void> {
    return this.setPriorityWallet(uid, accountId);
  },

  async deleteWallet(uid: string, walletId: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest(`/wallets.php?id=${encodeURIComponent(walletId)}`, {
      method: 'DELETE',
      expectedUid: user.uid,
    });
  },

  async deleteAccount(uid: string, accountId: string): Promise<void> {
    return this.deleteWallet(uid, accountId);
  },

  async transferBalance(
    uid: string,
    fromWalletId: string,
    toWalletId: string,
    amount: number
  ): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    if (!fromWalletId || !toWalletId || fromWalletId === toWalletId) {
      throw new Error('Pilih dua dompet berbeda untuk transfer.');
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Nominal transfer harus lebih dari 0.');
    }

    const wallets = await this.getWallets(user.uid);
    const fromName = wallets.find((w) => w.id === fromWalletId)?.name || 'Dompet Asal';
    const toName = wallets.find((w) => w.id === toWalletId)?.name || 'Dompet Tujuan';
    const dateStr = new Date().toISOString().split('T')[0];
    const timeStr = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const outTx = await apiRequest<Transaction>('/transactions.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: {
        wallet_id: fromWalletId,
        category_name: 'Transfer',
        type: 'out',
        amount,
        title: `Transfer ke ${toName}`,
        date: dateStr,
        time: timeStr,
      },
    });

    try {
      await apiRequest<Transaction>('/transactions.php', {
        method: 'POST',
        expectedUid: user.uid,
        body: {
          wallet_id: toWalletId,
          category_name: 'Transfer',
          type: 'in',
          amount,
          title: `Transfer dari ${fromName}`,
          date: dateStr,
          time: timeStr,
        },
      });
    } catch (err) {
      if (outTx?.id) {
        await apiRequest(`/transactions.php?id=${encodeURIComponent(outTx.id)}`, {
          method: 'DELETE',
          expectedUid: user.uid,
        }).catch(() => {});
      }
      throw err;
    }
  },

  // 3. CATEGORIES
  async getCategories(uid: string): Promise<Category[]> {
    const user = await getVerifiedFirebaseSession(uid);
    const payload = await apiRequest<Category[] | { ok?: boolean; data?: Category[] }>(
      '/categories.php',
      {
        method: 'GET',
        expectedUid: user.uid,
      }
    );
    return unwrapApiArray<Category>(payload).map((c) => ({
      ...c,
      budget: c.budget !== null && c.budget !== undefined ? Number(c.budget) : undefined,
    }));
  },

  async createCategory(
    uid: string,
    category: Omit<Category, 'id' | 'user_id'>
  ): Promise<Category> {
    const user = await getVerifiedFirebaseSession(uid);
    const created = await apiRequest<Category>('/categories.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: category,
    });
    return {
      ...created,
      budget:
        created.budget !== null && created.budget !== undefined
          ? Number(created.budget)
          : undefined,
    };
  },

  async updateCategory(
    uid: string,
    categoryName: string,
    type: 'in' | 'out',
    updates: Partial<Category>
  ): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest('/categories.php', {
      method: 'PATCH',
      expectedUid: user.uid,
      body: {
        name: categoryName,
        type,
        ...updates,
      },
    });
  },

  async deleteCategory(uid: string, categoryName: string, type: 'in' | 'out'): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest(
      `/categories.php?name=${encodeURIComponent(categoryName)}&type=${encodeURIComponent(type)}`,
      {
        method: 'DELETE',
        expectedUid: user.uid,
      }
    );
  },

  // 4. TRANSACTIONS
  normalizeTransaction(
    raw: unknown,
    fallback: Partial<Transaction> = {}
  ): Transaction {
    const obj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, any>)
        : {};
    const inner =
      obj.transaction && typeof obj.transaction === 'object'
        ? (obj.transaction as Record<string, any>)
        : obj.item && typeof obj.item === 'object'
        ? (obj.item as Record<string, any>)
        : obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, any>)
        : obj;

    const resolvedId = String(
      inner.id ??
        obj.id ??
        inner.insertId ??
        obj.insertId ??
        inner.lastInsertId ??
        obj.lastInsertId ??
        fallback.id ??
        `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    ).trim();

    const rawWalletId =
      inner.wallet_id ??
      inner.account_id ??
      fallback.wallet_id ??
      fallback.account_id ??
      '';
    const resolvedWalletId = rawWalletId !== null && rawWalletId !== undefined ? String(rawWalletId).trim() : '';

    const rawType = String(inner.type ?? fallback.type ?? 'out').toLowerCase().trim();
    const resolvedType: 'in' | 'out' = rawType === 'in' ? 'in' : 'out';

    const rawCategory =
      inner.category_name ?? inner.category ?? fallback.category_name ?? 'Lainnya';
    const resolvedCategory = String(rawCategory ?? 'Lainnya').trim() || 'Lainnya';

    const parsedAmount = Number(inner.amount ?? fallback.amount ?? 0);
    const resolvedAmount = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0;

    const rawTitle =
      inner.title ??
      inner.description ??
      fallback.title ??
      resolvedCategory;
    const resolvedTitle = String(rawTitle ?? '').trim() || resolvedCategory;

    const todayIso = new Date().toISOString().split('T')[0];
    const rawDate = String(inner.date ?? fallback.date ?? todayIso).trim();
    const resolvedDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : todayIso;

    const rawTime = String(inner.time ?? fallback.time ?? '12:00').trim();
    const resolvedTime = rawTime || '12:00';

    const rawReceipt = inner.receipt_url ?? fallback.receipt_url;
    const rawDebtId = inner.debt_id ?? fallback.debt_id;

    return {
      id: resolvedId,
      user_id: String(inner.user_id ?? fallback.user_id ?? '').trim() || undefined,
      wallet_id: resolvedWalletId || undefined,
      account_id: resolvedWalletId,
      category_name: resolvedCategory,
      type: resolvedType,
      amount: resolvedAmount,
      title: resolvedTitle,
      date: resolvedDate,
      time: resolvedTime,
      receipt_url: rawReceipt ? String(rawReceipt) : undefined,
      debt_id: rawDebtId ? String(rawDebtId) : undefined,
      created_at: inner.created_at ?? fallback.created_at,
    };
  },

  async getTransactions(uid: string): Promise<Transaction[]> {
    const user = await getVerifiedFirebaseSession(uid);
    const payload = await apiRequest<any[] | { ok?: boolean; data?: any[] }>('/transactions.php', {
      method: 'GET',
      expectedUid: user.uid,
    });
    return unwrapApiArray<any>(payload)
      .filter((t) => t && typeof t === 'object')
      .map((t) => this.normalizeTransaction(t, { user_id: user.uid }));
  },

  async createTransaction(
    uid: string,
    tx: Omit<Transaction, 'id' | 'user_id'>
  ): Promise<Transaction> {
    const user = await getVerifiedFirebaseSession(uid);
    const targetWalletId = String(tx.wallet_id || tx.account_id || '').trim();
    if (!targetWalletId) throw new Error('Dompet/akun harus dipilih');

    const safeAmount = Number(tx.amount);
    const validAmount = Number.isFinite(safeAmount) && safeAmount > 0 ? safeAmount : 0;
    if (!validAmount) throw new Error('Nominal transaksi harus lebih dari 0');

    const safeCategory = String(tx.category_name || 'Lainnya').trim() || 'Lainnya';
    const safeTitle = String(tx.title || safeCategory).trim() || safeCategory;
    const safeDate = String(tx.date || new Date().toISOString().split('T')[0]).slice(0, 10);
    const safeTime = String(tx.time || '12:00').trim() || '12:00';
    const safeType: 'in' | 'out' = tx.type === 'in' ? 'in' : 'out';

    const created = await apiRequest<any>('/transactions.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: {
        wallet_id: targetWalletId,
        category_name: safeCategory,
        type: safeType,
        amount: validAmount,
        title: safeTitle,
        date: safeDate,
        time: safeTime,
        receipt_url: tx.receipt_url || null,
        debt_id: tx.debt_id || null,
      },
    });

    return this.normalizeTransaction(created, {
      user_id: user.uid,
      wallet_id: targetWalletId,
      account_id: targetWalletId,
      category_name: safeCategory,
      type: safeType,
      amount: validAmount,
      title: safeTitle,
      date: safeDate,
      time: safeTime,
      receipt_url: tx.receipt_url || undefined,
      debt_id: tx.debt_id || undefined,
    });
  },

  async deleteTransaction(uid: string, txId: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    try {
      await apiRequest(`/transactions.php?id=${encodeURIComponent(txId)}`, {
        method: 'DELETE',
        expectedUid: user.uid,
      });
    } catch (err) {
      if (!isForbiddenOrMethodBlocked(err)) throw err;
      await apiRequest(`/transactions.php?action=delete&id=${encodeURIComponent(txId)}`, {
        method: 'POST',
        expectedUid: user.uid,
        headers: {
          'X-HTTP-Method-Override': 'DELETE',
        },
        body: { id: txId, action: 'delete' },
      });
    }
  },

  async deleteTransactions(uid: string, txIds: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(txIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    await Promise.all(uniqueIds.map((txId) => this.deleteTransaction(uid, txId)));
  },

  async resetAllData(uid: string, confirm: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    if (confirm !== 'RESET_DUITKU') {
      throw new Error('Konfirmasi reset tidak valid.');
    }

    await apiRequest('/reset.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: { confirm },
    });
  },

  // 5. DEBTS & CICILAN
  normalizeDebt(raw: unknown, fallback: Partial<Debt> = {}): Debt {
    const obj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, any>)
        : {};
    const inner =
      obj.debt && typeof obj.debt === 'object'
        ? (obj.debt as Record<string, any>)
        : obj.item && typeof obj.item === 'object'
        ? (obj.item as Record<string, any>)
        : obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, any>)
        : obj;

    const parsedAmount = Number(inner.amount ?? fallback.amount ?? 0);
    const rawType = String(inner.type ?? fallback.type ?? 'utang').toLowerCase().trim();
    const resolvedDueDate = normalizeDueDate(inner.due_date ?? fallback.due_date);
    const resolvedPeriodMonth = normalizePeriodMonth(
      inner.period_month ?? fallback.period_month,
      resolvedDueDate
    );

    return {
      id: String(inner.id ?? obj.id ?? fallback.id ?? '').trim(),
      user_id: String(inner.user_id ?? fallback.user_id ?? '').trim() || undefined,
      person: String(inner.person ?? fallback.person ?? 'Anonim').trim() || 'Anonim',
      note: String(inner.note ?? fallback.note ?? '').trim() || 'Tanpa keterangan',
      amount: Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0,
      type: rawType === 'piutang' ? 'piutang' : 'utang',
      due_date: resolvedDueDate,
      period_month: resolvedPeriodMonth,
      is_paid: parseBool(inner.is_paid ?? fallback.is_paid ?? false),
      created_at: inner.created_at ?? fallback.created_at,
    };
  },

  async getDebts(uid: string): Promise<Debt[]> {
    const user = await getVerifiedFirebaseSession(uid);
    const payload = await apiRequest<Debt[] | { ok?: boolean; data?: Debt[] }>('/debts.php', {
      method: 'GET',
      expectedUid: user.uid,
    });
    return unwrapApiArray<Debt>(payload)
      .filter((d) => d && typeof d === 'object')
      .map((d) => this.normalizeDebt(d, { user_id: user.uid }));
  },

  async getDebtPayments(uid: string, debtId?: string): Promise<DebtPayment[]> {
    const user = await getVerifiedFirebaseSession(uid);
    const query = debtId ? `?debt_id=${encodeURIComponent(debtId)}` : '';
    const payload = await apiRequest<DebtPayment[] | { ok?: boolean; data?: DebtPayment[] }>(
      `/debt-payments.php${query}`,
      {
        method: 'GET',
        expectedUid: user.uid,
      }
    );
    return unwrapApiArray<DebtPayment>(payload).map((p) => ({
      ...p,
      amount: Number(p.amount || 0),
    }));
  },

  async createDebt(uid: string, debt: Omit<Debt, 'id' | 'user_id' | 'is_paid'>): Promise<Debt> {
    const user = await getVerifiedFirebaseSession(uid);
    const cleanDue = normalizeDueDate(debt.due_date);
    const cleanPeriod = normalizePeriodMonth(debt.period_month, cleanDue);
    const created = await apiRequest<Debt>('/debts.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: {
        ...debt,
        due_date: cleanDue || null,
        period_month: cleanPeriod || null,
        is_paid: 0,
      },
    });
    return this.normalizeDebt(created, {
      ...debt,
      user_id: user.uid,
      due_date: cleanDue,
      period_month: cleanPeriod,
      is_paid: false,
    });
  },

  async updateDebt(uid: string, debtId: string, payload: UpdateDebtInput): Promise<Debt> {
    const user = await getVerifiedFirebaseSession(uid);
    const body: Record<string, unknown> = { id: debtId };

    if (payload.person !== undefined) {
      const cleanPerson = String(payload.person).trim();
      if (!cleanPerson) throw new Error('Nama pihak harus diisi');
      body.person = cleanPerson;
    }
    if (payload.note !== undefined) {
      body.note = String(payload.note).trim() || 'Tanpa keterangan';
    }
    if (payload.amount !== undefined) {
      const safeAmt = Number(payload.amount);
      if (!Number.isFinite(safeAmt) || safeAmt <= 0) {
        throw new Error('Nominal harus lebih dari 0');
      }
      body.amount = safeAmt;
    }
    if (payload.type !== undefined) {
      const cleanType: DebtType = payload.type === 'piutang' ? 'piutang' : 'utang';
      body.type = cleanType;
    }
    if (payload.due_date !== undefined) {
      const cleanDue = normalizeDueDate(payload.due_date);
      body.due_date = cleanDue || null;
    }
    if (payload.period_month !== undefined) {
      const cleanPeriod = normalizePeriodMonth(payload.period_month);
      body.period_month = cleanPeriod || null;
    }
    if (payload.is_paid !== undefined) {
      body.is_paid = payload.is_paid ? 1 : 0;
    }

    let result: unknown;
    try {
      result = await apiRequest('/debts.php', {
        method: 'PATCH',
        expectedUid: user.uid,
        body,
      });
    } catch (err) {
      if (!isForbiddenOrMethodBlocked(err)) throw err;
      result = await apiRequest(`/debts.php?action=update&id=${encodeURIComponent(debtId)}`, {
        method: 'POST',
        expectedUid: user.uid,
        headers: {
          'X-HTTP-Method-Override': 'PATCH',
        },
        body: {
          ...body,
          action: 'update',
        },
      });
    }

    return this.normalizeDebt(result, {
      id: debtId,
      user_id: user.uid,
      person: payload.person,
      note: payload.note,
      amount: payload.amount,
      type: payload.type,
      due_date: payload.due_date !== undefined ? normalizeDueDate(payload.due_date) : undefined,
      period_month:
        payload.period_month !== undefined
          ? normalizePeriodMonth(payload.period_month)
          : undefined,
      is_paid: payload.is_paid,
    });
  },

  async duplicateDebt(
    uid: string,
    debtId: string,
    overrides: DuplicateDebtOverrides = {}
  ): Promise<Debt> {
    const user = await getVerifiedFirebaseSession(uid);
    const body: Record<string, unknown> = { id: debtId };

    if (overrides.person !== undefined) body.person = String(overrides.person).trim();
    if (overrides.note !== undefined) body.note = String(overrides.note).trim();
    if (overrides.amount !== undefined) {
      const safeAmt = Number(overrides.amount);
      if (Number.isFinite(safeAmt) && safeAmt > 0) body.amount = safeAmt;
    }
    if (overrides.type !== undefined) {
      body.type = overrides.type === 'piutang' ? 'piutang' : 'utang';
    }
    if (overrides.due_date !== undefined) {
      body.due_date = normalizeDueDate(overrides.due_date) || null;
    }
    if (overrides.period_month !== undefined) {
      body.period_month = normalizePeriodMonth(overrides.period_month) || null;
    }

    const result = await apiRequest<Debt>('/debts.php?action=duplicate', {
      method: 'POST',
      expectedUid: user.uid,
      body,
    });

    return this.normalizeDebt(result, {
      user_id: user.uid,
      person: overrides.person,
      note: overrides.note,
      amount: overrides.amount,
      type: overrides.type,
      due_date: overrides.due_date !== undefined ? normalizeDueDate(overrides.due_date) : undefined,
      period_month:
        overrides.period_month !== undefined
          ? normalizePeriodMonth(overrides.period_month)
          : undefined,
      is_paid: false,
    });
  },

  async bulkMoveDebts(
    uid: string,
    ids: string[],
    options: BulkMoveDebtsOptions = {}
  ): Promise<BulkDebtsResult> {
    const user = await getVerifiedFirebaseSession(uid);
    const cleanIds = Array.from(
      new Set((Array.isArray(ids) ? ids : []).map((id) => String(id ?? '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) {
      throw new Error('Pilih minimal satu catatan utang/piutang.');
    }

    const body: Record<string, unknown> = {
      ids: cleanIds,
      sync_due_date: options.sync_due_date ?? true,
    };

    if (options.target_month !== undefined && options.target_month !== '') {
      const cleanTarget = normalizePeriodMonth(options.target_month);
      if (!cleanTarget || !/^\d{4}-\d{2}$/.test(cleanTarget)) {
        throw new Error('Bulan tujuan tidak valid.');
      }
      body.target_month = cleanTarget;
    } else {
      const shift = Number(options.shift_months ?? 1);
      if (!Number.isFinite(shift) || shift === 0) {
        throw new Error('Pergeseran bulan tidak valid.');
      }
      body.shift_months = Math.trunc(shift);
    }

    const raw = await apiRequest<Record<string, any>>('/debts.php?action=bulk_move', {
      method: 'POST',
      expectedUid: user.uid,
      returnRaw: true,
      body,
    });

    const candidateList = Array.isArray(raw?.debts)
      ? raw.debts
      : Array.isArray(raw?.moved)
      ? raw.moved
      : Array.isArray(raw?.items)
      ? raw.items
      : Array.isArray(raw?.data)
      ? raw.data
      : Array.isArray(raw)
      ? raw
      : [];

    const normalizedDebts = candidateList
      .filter((d: unknown) => d && typeof d === 'object')
      .map((d: unknown) => this.normalizeDebt(d, { user_id: user.uid }));

    const movedCountRaw = Number(raw?.moved_count ?? raw?.updated_count ?? raw?.count);
    const movedCount = Number.isFinite(movedCountRaw)
      ? movedCountRaw
      : normalizedDebts.length > 0
      ? normalizedDebts.length
      : cleanIds.length;

    return {
      debts: normalizedDebts,
      moved_count: movedCount,
    };
  },

  async bulkScheduleDebts(
    uid: string,
    ids: string[],
    options: BulkScheduleDebtsOptions
  ): Promise<BulkDebtsResult> {
    const user = await getVerifiedFirebaseSession(uid);
    const cleanIds = Array.from(
      new Set((Array.isArray(ids) ? ids : []).map((id) => String(id ?? '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) {
      throw new Error('Pilih minimal satu catatan utang/piutang.');
    }

    const cleanEndMonth = normalizePeriodMonth(options?.end_month);
    if (!cleanEndMonth || !/^\d{4}-\d{2}$/.test(cleanEndMonth)) {
      throw new Error('Bulan target penjadwalan tidak valid.');
    }

    const raw = await apiRequest<Record<string, any>>('/debts.php?action=bulk_schedule', {
      method: 'POST',
      expectedUid: user.uid,
      returnRaw: true,
      body: {
        ids: cleanIds,
        end_month: cleanEndMonth,
        sync_due_date: options.sync_due_date ?? true,
        skip_existing: options.skip_existing ?? true,
      },
    });

    const candidateList = Array.isArray(raw?.debts)
      ? raw.debts
      : Array.isArray(raw?.created)
      ? raw.created
      : Array.isArray(raw?.items)
      ? raw.items
      : Array.isArray(raw?.data)
      ? raw.data
      : Array.isArray(raw)
      ? raw
      : [];

    const normalizedDebts = candidateList
      .filter((d: unknown) => d && typeof d === 'object')
      .map((d: unknown) => this.normalizeDebt(d, { user_id: user.uid }));

    const createdCountRaw = Number(raw?.created_count ?? raw?.count);
    const skippedCountRaw = Number(raw?.skipped_count);

    return {
      debts: normalizedDebts,
      created_count: Number.isFinite(createdCountRaw)
        ? createdCountRaw
        : normalizedDebts.length,
      skipped_count: Number.isFinite(skippedCountRaw) ? skippedCountRaw : 0,
    };
  },

  async deleteDebt(uid: string, debtId: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    try {
      await apiRequest(`/debts.php?id=${encodeURIComponent(debtId)}`, {
        method: 'DELETE',
        expectedUid: user.uid,
      });
    } catch (err) {
      if (!isForbiddenOrMethodBlocked(err)) throw err;
      await apiRequest(`/debts.php?action=delete&id=${encodeURIComponent(debtId)}`, {
        method: 'POST',
        expectedUid: user.uid,
        headers: {
          'X-HTTP-Method-Override': 'DELETE',
        },
        body: { id: debtId, action: 'delete' },
      });
    }
  },

  async toggleDebtPaid(uid: string, debtId: string, nextPaid?: boolean): Promise<boolean> {
    const user = await getVerifiedFirebaseSession(uid);
    const body: Record<string, unknown> = {
      id: debtId,
      toggle_paid: true,
    };
    if (nextPaid !== undefined) {
      body.is_paid = nextPaid ? 1 : 0;
    }

    let result: { is_paid?: boolean | number | string; debt?: { is_paid?: boolean | number | string } };
    try {
      result = await apiRequest('/debts.php', {
        method: 'PATCH',
        expectedUid: user.uid,
        body,
      });
    } catch (err) {
      if (!isForbiddenOrMethodBlocked(err)) throw err;
      result = await apiRequest(`/debts.php?action=update&id=${encodeURIComponent(debtId)}`, {
        method: 'POST',
        expectedUid: user.uid,
        headers: {
          'X-HTTP-Method-Override': 'PATCH',
        },
        body: { ...body, action: 'update' },
      });
    }

    const rawPaid = result?.is_paid ?? result?.debt?.is_paid;
    if (rawPaid !== undefined && rawPaid !== null) {
      return parseBool(rawPaid);
    }
    return nextPaid !== undefined ? Boolean(nextPaid) : true;
  },

  async recordDebtPayment(
    uid: string,
    params: {
      debtId: string;
      accountId: string;
      amount: number;
      note?: string;
    }
  ): Promise<{ payment: DebtPayment; isFullyPaid: boolean }> {
    const user = await getVerifiedFirebaseSession(uid);
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

    const result = await apiRequest<{ payment: DebtPayment; isFullyPaid: boolean }>(
      '/debt-payments.php',
      {
        method: 'POST',
        expectedUid: user.uid,
        body: {
          debt_id: params.debtId,
          wallet_id: params.accountId,
          amount: params.amount,
          note: params.note || '',
          date: dateStr,
          time: timeStr,
        },
      }
    );

    return {
      payment: {
        ...result.payment,
        amount: Number(result.payment.amount || 0),
      },
      isFullyPaid: parseBool(result.isFullyPaid),
    };
  },

  // 6. BILLS
  async getBills(uid: string): Promise<Bill[]> {
    const user = await getVerifiedFirebaseSession(uid);
    const payload = await apiRequest<Bill[] | { ok?: boolean; data?: Bill[] }>('/bills.php', {
      method: 'GET',
      expectedUid: user.uid,
    });
    return unwrapApiArray<Bill>(payload).map((b) => ({
      ...b,
      due_date: normalizeDueDate(b.due_date),
      amount: Number(b.amount || 0),
      is_paid: parseBool(b.is_paid),
    }));
  },

  async createBill(uid: string, bill: Omit<Bill, 'id' | 'user_id' | 'is_paid'>): Promise<Bill> {
    const user = await getVerifiedFirebaseSession(uid);
    const created = await apiRequest<Bill>('/bills.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: { ...bill, is_paid: false },
    });
    return {
      ...created,
      due_date: normalizeDueDate(created.due_date ?? bill.due_date),
      amount: Number(created.amount || 0),
      is_paid: parseBool(created.is_paid),
    };
  },

  async toggleBillPaid(uid: string, billId: string): Promise<boolean> {
    const user = await getVerifiedFirebaseSession(uid);
    const result = await apiRequest<{ is_paid?: boolean | number | string }>('/bills.php', {
      method: 'PATCH',
      expectedUid: user.uid,
      body: { id: billId, toggle_paid: true },
    });
    return parseBool(result?.is_paid);
  },

  async deleteBill(uid: string, billId: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest(`/bills.php?id=${encodeURIComponent(billId)}`, {
      method: 'DELETE',
      expectedUid: user.uid,
    });
  },

  // 7. BUDGETS
  async getBudgets(uid: string, month: string): Promise<Budget[]> {
    const user = await getVerifiedFirebaseSession(uid);
    const payload = await apiRequest<Budget[] | { ok?: boolean; data?: Budget[] }>(
      `/budgets.php?month=${encodeURIComponent(month)}`,
      {
        method: 'GET',
        expectedUid: user.uid,
      }
    );
    return unwrapApiArray<Budget>(payload).map((b) => ({
      ...b,
      amount: Number(b.amount || 0),
    }));
  },

  async setBudget(uid: string, categoryName: string, month: string, amount: number): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest('/budgets.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: {
        category_name: categoryName,
        month,
        amount,
      },
    });
  },

  // 8. DEVICES (FCM Push Token Registration)
  async registerDeviceToken(
    uid: string,
    params: {
      fcm_token: string;
      platform: 'android' | 'ios' | 'web';
      device_id: string;
    }
  ): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest('/devices.php', {
      method: 'POST',
      expectedUid: user.uid,
      body: {
        user_id: user.uid,
        fcm_token: params.fcm_token,
        platform: params.platform,
        device_id: params.device_id,
      },
    });
  },

  async unregisterDeviceToken(uid: string, deviceId: string): Promise<void> {
    const user = await getVerifiedFirebaseSession(uid);
    await apiRequest(`/devices.php?device_id=${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      expectedUid: user.uid,
    });
  },
};
