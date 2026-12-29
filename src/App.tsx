/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { ResetPasswordView } from './components/ResetPasswordView';
import { Sidebar } from './components/Sidebar';
import { BottomNav } from './components/BottomNav';
import { DashboardView } from './components/views/DashboardView';
import { TransactionsView } from './components/views/TransactionsView';
import { AddTransactionView } from './components/views/AddTransactionView';
import { WalletsView } from './components/views/WalletsView';
import { DebtsView } from './components/views/DebtsView';
import { ReportsView } from './components/views/ReportsView';
import { CategoriesView } from './components/views/CategoriesView';
import { SettingsView } from './components/views/SettingsView';
import { Icon } from './components/Icon';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PAGES } from './utils/constants';
import { ini } from './utils/formatters';
import { normalizeAndSortWallets } from './utils/walletBalance';
import { authService, AuthUserInfo, isPasswordRecoveryUrl } from './services/auth';
import {
  buildFallbackProfile,
  loadFinancialSnapshotWithFallback,
  readCachedSnapshot,
  syncProfileWithFallback,
  writeCachedSnapshot,
} from './services/authSyncClient';
import { dbService } from './services/db';
import {
  initPushAndSync,
  emitDataSync,
  notifyDataSync,
  subscribeDataSync,
  unregisterDevicePush,
  DataSyncScope,
} from './lib/push';
import {
  Account,
  CreateWalletInput,
  Transaction,
  Category,
  Debt,
  DebtType,
  UpdateDebtInput,
  DuplicateDebtOverrides,
  BulkMoveDebtsOptions,
  BulkScheduleDebtsOptions,
  DebtPayment,
  Bill,
  Profile,
  UserSettings,
  ViewPage,
} from './types';

function shiftYearMonth(ym: string, offset: number): string {
  const clean = /^\d{4}-\d{2}/.test(ym) ? ym.slice(0, 7) : new Date().toISOString().slice(0, 7);
  const year = Number(clean.slice(0, 4));
  const monthIdx = Number(clean.slice(5, 7)) - 1;
  const target = new Date(year, monthIdx + offset, 1);
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
}

function shiftDueDateToTargetMonth(dueDate: string, targetMonth: string): string {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}/.test(dueDate) || !/^\d{4}-\d{2}$/.test(targetMonth)) {
    return dueDate;
  }
  const year = Number(targetMonth.slice(0, 4));
  const monthNum = Number(targetMonth.slice(5, 7));
  const origDay = Number(dueDate.slice(8, 10));
  const maxDays = new Date(year, monthNum, 0).getDate();
  const safeDay = Math.min(Math.max(1, origDay), maxDays);
  return `${targetMonth}-${String(safeDay).padStart(2, '0')}`;
}

function resolveDebtBaseMonth(debt: Debt): string {
  if (debt.period_month && /^\d{4}-\d{2}/.test(debt.period_month)) {
    return debt.period_month.slice(0, 7);
  }
  if (debt.due_date && /^\d{4}-\d{2}-\d{2}/.test(debt.due_date)) {
    return debt.due_date.slice(0, 7);
  }
  if (debt.created_at && /^\d{4}-\d{2}/.test(debt.created_at)) {
    return debt.created_at.slice(0, 7);
  }
  return new Date().toISOString().slice(0, 7);
}

export default function App() {
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authLoadError, setAuthLoadError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [retryingSync, setRetryingSync] = useState<boolean>(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => isPasswordRecoveryUrl());

  // App data states
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [debtPayments, setDebtPayments] = useState<DebtPayment[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);

  // Navigation and UI states
  const [currentPage, setCurrentPage] = useState<ViewPage>('dashboard');
  const [hideBalance, setHideBalance] = useState<boolean>(false);
  const [theme, setTheme] = useState<string>('light');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [showMoreModal, setShowMoreModal] = useState<boolean>(false);

  // Quick action from Wallet to Tambah
  const [quickIncomeWalletId, setQuickIncomeWalletId] = useState<string | undefined>(undefined);
  const isSyncingRef = useRef(false);
  const isMountedRef = useRef(true);
  const syncSeqRef = useRef(0);
  const togglingDebtIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // 1. Inisialisasi tema
  useEffect(() => {
    const savedTheme = localStorage.getItem('dk_t') || 'light';
    setTheme(savedTheme);
    document.documentElement.dataset.theme = savedTheme;
  }, []);

  const handleToggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('dk_t', next);
    document.documentElement.dataset.theme = next;
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
  };

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => {
      setToastMessage(null);
    }, 2500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  // 2. Hash route sync
  useEffect(() => {
    const parseHash = () => {
      const h = (window.location.hash || '#dashboard').replace('#', '') as ViewPage;
      const validPages = PAGES.map((p) => p[0]);
      if (validPages.includes(h)) {
        setCurrentPage(h);
      }
    };

    parseHash();
    window.addEventListener('hashchange', parseHash);
    return () => window.removeEventListener('hashchange', parseHash);
  }, []);

  const navigateTo = (page: ViewPage) => {
    setShowMoreModal(false);
    window.location.hash = page;
    setCurrentPage(page);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const loadAuthenticatedUserData = useCallback(
    async (authUser: AuthUserInfo, options?: { silent?: boolean }) => {
      const seq = ++syncSeqRef.current;
      const cachedSnapshot = readCachedSnapshot(authUser.uid);

      setProfile((prev) => prev ?? buildFallbackProfile(authUser));
      if (cachedSnapshot) {
        setAccounts((prev) => (prev.length > 0 ? prev : cachedSnapshot.accounts));
        setCategories((prev) => (prev.length > 0 ? prev : cachedSnapshot.categories));
        setTransactions((prev) => (prev.length > 0 ? prev : cachedSnapshot.transactions));
        setDebts((prev) => (prev.length > 0 ? prev : cachedSnapshot.debts));
        setDebtPayments((prev) => (prev.length > 0 ? prev : cachedSnapshot.debtPayments));
        setBills((prev) => (prev.length > 0 ? prev : cachedSnapshot.bills));
      }

      if (!options?.silent && !cachedSnapshot) {
        setLoading(true);
      }
      setAuthLoadError(null);

      try {
        const profileResult = await syncProfileWithFallback(authUser);
        if (!isMountedRef.current || seq !== syncSeqRef.current) return;
        setProfile(profileResult.profile);

        const snapshotResult = await loadFinancialSnapshotWithFallback(authUser.uid);
        if (!isMountedRef.current || seq !== syncSeqRef.current) return;

        setAccounts(snapshotResult.accounts);
        setCategories(snapshotResult.categories);
        setTransactions(snapshotResult.transactions);
        setDebts(snapshotResult.debts);
        setDebtPayments(snapshotResult.debtPayments);
        setBills(snapshotResult.bills);

        if (!profileResult.synced || !snapshotResult.synced) {
          setSyncWarning(
            'Sinkronisasi akun tertunda sementara. Anda tetap dapat melanjutkan dan mencoba sinkronisasi ulang.'
          );
        } else {
          setSyncWarning(null);
        }
      } catch {
        if (!isMountedRef.current || seq !== syncSeqRef.current) return;
        setProfile((prev) => prev ?? buildFallbackProfile(authUser));
        setSyncWarning(
          'Sinkronisasi akun tertunda sementara. Anda tetap dapat melanjutkan dan mencoba sinkronisasi ulang.'
        );
      } finally {
        if (isMountedRef.current && seq === syncSeqRef.current) {
          setLoading(false);
          setRetryingSync(false);
        }
      }
    },
    []
  );

  const handleRetryAccountSync = useCallback(async () => {
    if (!user || retryingSync) return;
    setRetryingSync(true);
    await loadAuthenticatedUserData(user, { silent: true });
  }, [user, retryingSync, loadAuthenticatedUserData]);

  const syncFinancialData = useCallback(
    async (uid: string, options?: { force?: boolean; scopes?: DataSyncScope[] }) => {
      if (!isMountedRef.current) return;
      if (!options?.force && isSyncingRef.current) return;

      const scopes = options?.scopes;
      const isAll = !scopes || scopes.length === 0 || scopes.includes('all');
      const needWallets = isAll || scopes.includes('wallets');
      const needTransactions = isAll || scopes.includes('transactions');
      const needDebts = isAll || scopes.includes('debts');
      const needBills = isAll || scopes.includes('bills');
      const needCategories = isAll || scopes.includes('categories');

      const seq = ++syncSeqRef.current;
      isSyncingRef.current = true;
      try {
        const currentMonth = new Date().toISOString().slice(0, 7);
        const [accs, cats, txs, dbts, dpmts, blls] = await Promise.all([
          needWallets ? dbService.getAccounts(uid) : Promise.resolve(null),
          needCategories ? dbService.getCategories(uid) : Promise.resolve(null),
          needTransactions ? dbService.getTransactions(uid) : Promise.resolve(null),
          needDebts ? dbService.getDebts(uid) : Promise.resolve(null),
          needDebts ? dbService.getDebtPayments(uid) : Promise.resolve(null),
          needBills ? dbService.getBills(uid) : Promise.resolve(null),
          isAll ? dbService.getBudgets(uid, currentMonth).catch(() => []) : Promise.resolve(null),
        ]);

        if (!isMountedRef.current || seq !== syncSeqRef.current) return;
        const normalizedAccounts = accs !== null ? normalizeAndSortWallets(Array.isArray(accs) ? accs : []) : null;
        const normalizedCategories = cats !== null ? (Array.isArray(cats) ? cats : []) : null;
        const normalizedTransactions = txs !== null ? (Array.isArray(txs) ? txs : []) : null;
        const normalizedDebts = dbts !== null ? (Array.isArray(dbts) ? dbts : []) : null;
        const normalizedDebtPayments = dpmts !== null ? (Array.isArray(dpmts) ? dpmts : []) : null;
        const normalizedBills = blls !== null ? (Array.isArray(blls) ? blls : []) : null;

        if (normalizedAccounts !== null) setAccounts(normalizedAccounts);
        if (normalizedCategories !== null) setCategories(normalizedCategories);
        if (normalizedTransactions !== null) setTransactions(normalizedTransactions);
        if (normalizedDebts !== null) setDebts(normalizedDebts);
        if (normalizedDebtPayments !== null) setDebtPayments(normalizedDebtPayments);
        if (normalizedBills !== null) setBills(normalizedBills);

        if (
          isAll &&
          normalizedAccounts !== null &&
          normalizedCategories !== null &&
          normalizedTransactions !== null &&
          normalizedDebts !== null &&
          normalizedDebtPayments !== null &&
          normalizedBills !== null
        ) {
          writeCachedSnapshot(uid, {
            accounts: normalizedAccounts,
            categories: normalizedCategories,
            transactions: normalizedTransactions,
            debts: normalizedDebts,
            debtPayments: normalizedDebtPayments,
            bills: normalizedBills,
          });
          setSyncWarning(null);
        }
      } catch {
        // Silent background sync: pertahankan state terakhir jika sedang offline/transient
      } finally {
        if (seq === syncSeqRef.current) {
          isSyncingRef.current = false;
        }
      }
    },
    []
  );

  const handleRefresh = useCallback(
    async (options?: { silent?: boolean; scopes?: DataSyncScope[] }) => {
      if (!user || !isMountedRef.current) return;
      await syncFinancialData(user.uid, { force: true, scopes: options?.scopes });
    },
    [user, syncFinancialData]
  );

  const refreshWalletsOnly = useCallback(async () => {
    if (!user || !isMountedRef.current) return;
    try {
      const latestWallets = await dbService.getWallets(user.uid);
      if (isMountedRef.current) {
        setAccounts(normalizeAndSortWallets(Array.isArray(latestWallets) ? latestWallets : []));
      }
    } catch {
      // Pertahankan daftar dompet terakhir jika gagal menyegarkan
    }
  }, [user]);

  // 3. Auth Listener & Initial Data Load (Firebase Auth + fallback non-blocking)
  useEffect(() => {
    let active = true;
    const unsubscribe = authService.onAuthStateChange(
      async (authUser) => {
        if (!active) return;
        setUser(authUser);

        if (authUser) {
          await loadAuthenticatedUserData(authUser);
        } else {
          setProfile(null);
          setAuthLoadError(null);
          setSyncWarning(null);
          setRetryingSync(false);
          setAccounts([]);
          setCategories([]);
          setTransactions([]);
          setDebts([]);
          setDebtPayments([]);
          setBills([]);
          setLoading(false);
        }
      },
      () => {
        if (!active) return;
        setIsPasswordRecovery(true);
        setUser(null);
        setProfile(null);
        setSyncWarning(null);
        setLoading(false);
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadAuthenticatedUserData]);

  // Background retry otomatis saat sinkronisasi akun tertunda
  useEffect(() => {
    if (!user || !syncWarning || isPasswordRecovery) return;

    const triggerRetry = () => {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        void loadAuthenticatedUserData(user, { silent: true });
      }
    };

    window.addEventListener('online', triggerRetry);
    const timer = window.setInterval(triggerRetry, 20000);

    return () => {
      window.removeEventListener('online', triggerRetry);
      window.clearInterval(timer);
    };
  }, [user, syncWarning, isPasswordRecovery, loadAuthenticatedUserData]);

  // 4. Push Notifications (FCM + Local) & Coordinated Realtime Sync lintas web/APK
  useEffect(() => {
    if (!user || isPasswordRecovery || authLoadError) return;

    const unsubscribeSync = subscribeDataSync((source, scopes) => {
      if (source === 'mutation') {
        void syncFinancialData(user.uid, { force: true, scopes });
      }
    });

    const cleanupPush = initPushAndSync({
      uid: user.uid,
      onDataChanged: (source) => {
        void syncFinancialData(user.uid, { force: source !== 'poll' });
      },
      onNavigate: (page) => {
        navigateTo(page);
      },
      pollIntervalMs: 30000,
    });

    return () => {
      unsubscribeSync();
      cleanupPush();
    };
  }, [user, isPasswordRecovery, authLoadError, syncFinancialData]);

  // Handler: Tambah Transaksi
  const handleSaveTransaction = async (data: {
    type: 'in' | 'out';
    category_name: string;
    account_id: string;
    amount: number;
    title: string;
    date: string;
    receipt_url?: string;
  }) => {
    if (!user) return;
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    try {
      const createdTx = await dbService.createTransaction(user.uid, {
        ...data,
        wallet_id: data.account_id,
        account_id: data.account_id,
        time,
      });

      const normalizedTx = dbService.normalizeTransaction(createdTx, {
        user_id: user.uid,
        type: data.type,
        category_name: data.category_name,
        account_id: data.account_id,
        wallet_id: data.account_id,
        amount: Number(data.amount) || 0,
        title: data.title || data.category_name || 'Transaksi',
        date: data.date || new Date().toISOString().split('T')[0],
        time,
        receipt_url: data.receipt_url || undefined,
      });

      if (!isMountedRef.current) return;
      // Naikkan sequence agar fetch latar sebelumnya yang terlambat tidak menimpa state optimistic
      syncSeqRef.current += 1;

      const txDate = new Date(`${normalizedTx.date}T00:00:00`);
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);
      const isFuture = !Number.isNaN(txDate.getTime()) && txDate > todayEnd;
      const signedDelta = isFuture
        ? 0
        : normalizedTx.type === 'in'
        ? Number(normalizedTx.amount) || 0
        : -(Number(normalizedTx.amount) || 0);
      const targetWalletId = String(normalizedTx.wallet_id || normalizedTx.account_id || '').trim();

      setTransactions((prev) => [
        normalizedTx,
        ...prev.filter((item) => item && item.id !== normalizedTx.id),
      ]);
      if (signedDelta !== 0 && targetWalletId) {
        setAccounts((prev) =>
          normalizeAndSortWallets(
            prev.map((w) => {
              if (w.id !== targetWalletId) return w;
              const nextCurrent =
                typeof w.current_balance === 'number' && Number.isFinite(w.current_balance)
                  ? w.current_balance + signedDelta
                  : w.current_balance;
              const nextBal =
                typeof w.balance === 'number' && Number.isFinite(w.balance)
                  ? w.balance + signedDelta
                  : w.balance;
              return {
                ...w,
                current_balance: nextCurrent,
                balance: nextBal,
              };
            })
          )
        );
      }
      setQuickIncomeWalletId(undefined);

      showToast(isFuture ? 'Transaksi terjadwal disimpan' : 'Transaksi disimpan');
      navigateTo('transaksi');

      emitDataSync(['wallets', 'transactions']);
    } catch (err: any) {
      const msg = err?.message || 'Gagal menyimpan transaksi';
      showToast(msg);
      throw err;
    }
  };

  // Handler: Hapus Transaksi
  const handleDeleteTransaction = async (txId: string) => {
    if (!user) return;
    const deletedTx = transactions.find((t) => t.id === txId);
    try {
      await dbService.deleteTransaction(user.uid, txId);
      setTransactions((prev) => prev.filter((t) => t.id !== txId));
      if (deletedTx) {
        const walletId = String(deletedTx.wallet_id || deletedTx.account_id || '').trim();
        const revertDelta =
          deletedTx.type === 'in'
            ? -(Number(deletedTx.amount) || 0)
            : Number(deletedTx.amount) || 0;
        if (walletId && revertDelta !== 0) {
          setAccounts((prev) =>
            normalizeAndSortWallets(
              prev.map((w) => {
                if (w.id !== walletId) return w;
                return {
                  ...w,
                  current_balance:
                    typeof w.current_balance === 'number' && Number.isFinite(w.current_balance)
                      ? w.current_balance + revertDelta
                      : w.current_balance,
                  balance:
                    typeof w.balance === 'number' && Number.isFinite(w.balance)
                      ? w.balance + revertDelta
                      : w.balance,
                };
              })
            )
          );
        }
      }
      showToast('Transaksi dihapus');
      emitDataSync(['wallets', 'transactions']);
    } catch (err: any) {
      showToast('Gagal menghapus transaksi: ' + (err.message || 'Error'));
    }
  };

  // Handler: Hapus Massal Transaksi Terpilih
  const handleBulkDeleteTransactions = async (txIds: string[]) => {
    if (!user || txIds.length === 0) return;
    const idSet = new Set(txIds);
    const removedTxs = transactions.filter((t) => idSet.has(t.id));
    try {
      await dbService.deleteTransactions(user.uid, txIds);
      setTransactions((prev) => prev.filter((t) => !idSet.has(t.id)));
      if (removedTxs.length > 0) {
        const deltaByWallet = new Map<string, number>();
        removedTxs.forEach((tx) => {
          const walletId = String(tx.wallet_id || tx.account_id || '').trim();
          if (!walletId) return;
          const revertDelta = tx.type === 'in' ? -(Number(tx.amount) || 0) : Number(tx.amount) || 0;
          deltaByWallet.set(walletId, (deltaByWallet.get(walletId) || 0) + revertDelta);
        });
        if (deltaByWallet.size > 0) {
          setAccounts((prev) =>
            normalizeAndSortWallets(
              prev.map((w) => {
                const delta = deltaByWallet.get(w.id);
                if (!delta) return w;
                return {
                  ...w,
                  current_balance:
                    typeof w.current_balance === 'number' && Number.isFinite(w.current_balance)
                      ? w.current_balance + delta
                      : w.current_balance,
                  balance:
                    typeof w.balance === 'number' && Number.isFinite(w.balance)
                      ? w.balance + delta
                      : w.balance,
                };
              })
            )
          );
        }
      }
      showToast(`${txIds.length} transaksi dihapus`);
      emitDataSync(['wallets', 'transactions']);
    } catch (err: any) {
      showToast('Gagal menghapus transaksi terpilih: ' + (err.message || 'Error'));
      throw err;
    }
  };

  // Handler: Reset Seluruh Data Transaksi / Keuangan Pengguna
  const handleResetAllData = async () => {
    if (!user) return;
    try {
      await dbService.resetAllData(user.uid, 'RESET_DUITKU');
      await loadAuthenticatedUserData(user);
      showToast('Data DUITKU berhasil direset');
      notifyDataSync('mutation');
    } catch (err: any) {
      showToast('Gagal mereset data: ' + (err.message || 'Error'));
      throw err;
    }
  };

  // Handler: Toggle Tagihan Lunas
  const handleToggleBill = async (billId: string) => {
    if (!user) return;
    try {
      const newPaid = await dbService.toggleBillPaid(user.uid, billId);
      setBills((prev) =>
        prev.map((b) => (b.id === billId ? { ...b, is_paid: newPaid } : b))
      );
      showToast(newPaid ? 'Tagihan ditandai lunas' : 'Status tagihan diperbarui');
      notifyDataSync('mutation');
    } catch (err: any) {
      console.error(err);
    }
  };

  // Handler: Toggle Utang Lunas (Optimistic update + rollback + cegah klik ganda)
  const handleToggleDebt = async (debtId: string) => {
    if (!user || togglingDebtIdsRef.current.has(debtId)) return;

    const target = debts.find((d) => d.id === debtId);
    if (!target) return;

    const previousPaid = Boolean(target.is_paid);
    const optimisticPaid = !previousPaid;

    togglingDebtIdsRef.current.add(debtId);
    syncSeqRef.current += 1;
    setDebts((prev) =>
      prev.map((d) => (d.id === debtId ? { ...d, is_paid: optimisticPaid } : d))
    );

    try {
      const confirmedPaid = await dbService.toggleDebtPaid(user.uid, debtId, optimisticPaid);
      if (!isMountedRef.current) return;

      syncSeqRef.current += 1;
      setDebts((prev) =>
        prev.map((d) => (d.id === debtId ? { ...d, is_paid: confirmedPaid } : d))
      );
      showToast(confirmedPaid ? 'Catatan ditandai lunas' : 'Status diperbarui');
      emitDataSync(['debts', 'transactions', 'wallets']);
    } catch (err: any) {
      if (isMountedRef.current) {
        setDebts((prev) =>
          prev.map((d) => (d.id === debtId ? { ...d, is_paid: previousPaid } : d))
        );
        showToast(err?.message || 'Gagal memperbarui status utang');
      }
    } finally {
      togglingDebtIdsRef.current.delete(debtId);
    }
  };

  // Handler: Catat Utang Baru
  const handleAddDebt = async (debtData: {
    person: string;
    note: string;
    amount: number;
    type: DebtType;
    due_date: string;
    period_month?: string | null;
  }) => {
    if (!user) return;
    try {
      const created = await dbService.createDebt(user.uid, debtData);
      if (!isMountedRef.current) return;
      syncSeqRef.current += 1;
      setDebts((prev) => [created, ...prev]);
      showToast('Catatan ditambahkan');
      emitDataSync(['debts', 'transactions', 'wallets']);
    } catch (err: any) {
      const msg = err?.message || 'Gagal mencatat utang';
      showToast(msg);
      throw err;
    }
  };

  // Handler: Edit Utang/Piutang (Optimistic update + rollback)
  const handleUpdateDebt = async (debtId: string, payload: UpdateDebtInput) => {
    if (!user) return;
    const previous = debts.find((d) => d.id === debtId);
    if (!previous) return;

    const optimisticDue =
      payload.due_date !== undefined ? payload.due_date || '' : previous.due_date;
    const optimisticPeriod =
      payload.period_month !== undefined
        ? payload.period_month
        : payload.due_date !== undefined && optimisticDue
        ? optimisticDue.slice(0, 7)
        : previous.period_month;

    syncSeqRef.current += 1;
    setDebts((prev) =>
      prev.map((d) =>
        d.id === debtId
          ? {
              ...d,
              person: payload.person ?? d.person,
              note: payload.note ?? d.note,
              amount: payload.amount ?? d.amount,
              type: payload.type ?? d.type,
              due_date: optimisticDue,
              period_month: optimisticPeriod,
              is_paid: payload.is_paid !== undefined ? payload.is_paid : d.is_paid,
            }
          : d
      )
    );

    try {
      const updated = await dbService.updateDebt(user.uid, debtId, payload);
      if (!isMountedRef.current) return;
      syncSeqRef.current += 1;
      setDebts((prev) =>
        prev.map((d) =>
          d.id === debtId
            ? {
                ...d,
                ...updated,
                person: updated.person || payload.person || d.person,
                note: updated.note || payload.note || d.note,
                amount: updated.amount || payload.amount || d.amount,
                type: updated.type || payload.type || d.type,
                due_date:
                  payload.due_date !== undefined ? updated.due_date : d.due_date,
                period_month:
                  payload.period_month !== undefined
                    ? updated.period_month
                    : d.period_month,
              }
            : d
        )
      );
      showToast('Catatan diperbarui');
      emitDataSync(['debts', 'transactions', 'wallets']);
    } catch (err: any) {
      if (isMountedRef.current) {
        setDebts((prev) => prev.map((d) => (d.id === debtId ? previous : d)));
        showToast(err?.message || 'Gagal memperbarui catatan');
      }
      throw err;
    }
  };

  // Handler: Salin (Duplicate) Utang/Piutang ke bulan lain
  const handleDuplicateDebt = async (
    debtId: string,
    overrides: DuplicateDebtOverrides
  ) => {
    if (!user) return;
    const source = debts.find((d) => d.id === debtId);
    try {
      const duplicated = await dbService.duplicateDebt(user.uid, debtId, overrides);
      if (!isMountedRef.current) return;
      const merged = dbService.normalizeDebt(duplicated, {
        ...(source || {}),
        user_id: user.uid,
        id: duplicated.id || `dup-${Date.now()}`,
        person: overrides.person ?? source?.person,
        note: overrides.note ?? source?.note,
        amount: overrides.amount ?? source?.amount,
        type: overrides.type ?? source?.type,
        due_date: overrides.due_date !== undefined ? overrides.due_date || '' : source?.due_date,
        period_month:
          overrides.period_month !== undefined
            ? overrides.period_month
            : source?.period_month,
        is_paid: false,
      });

      syncSeqRef.current += 1;
      setDebts((prev) => [merged, ...prev.filter((d) => d.id !== merged.id)]);
      showToast('Catatan berhasil disalin');
      emitDataSync(['debts', 'transactions', 'wallets']);
    } catch (err: any) {
      const msg = err?.message || 'Gagal menyalin catatan';
      showToast(msg);
      throw err;
    }
  };

  // Handler: Pindah Massal Utang/Piutang (+1 bulan atau ke bulan tertentu)
  const handleBulkMoveDebts = async (ids: string[], options: BulkMoveDebtsOptions) => {
    if (!user || ids.length === 0) return;
    const idSet = new Set(ids);
    const previousDebts = debts;
    const syncDue = options.sync_due_date ?? true;

    syncSeqRef.current += 1;
    setDebts((prev) =>
      prev.map((d) => {
        if (!idSet.has(d.id)) return d;
        const baseMonth = resolveDebtBaseMonth(d);
        const targetMonth =
          options.target_month && /^\d{4}-\d{2}$/.test(options.target_month)
            ? options.target_month
            : shiftYearMonth(baseMonth, options.shift_months ?? 1);
        const nextDue =
          syncDue && d.due_date ? shiftDueDateToTargetMonth(d.due_date, targetMonth) : d.due_date;
        return {
          ...d,
          period_month: targetMonth,
          due_date: nextDue,
        };
      })
    );

    try {
      const result = await dbService.bulkMoveDebts(user.uid, ids, options);
      if (!isMountedRef.current) return;

      if (result.debts.length > 0) {
        const byId = new Map(result.debts.map((item) => [item.id, item]));
        syncSeqRef.current += 1;
        setDebts((prev) => prev.map((d) => byId.get(d.id) || d));
      }

      const count = result.moved_count ?? ids.length;
      showToast(`${count} catatan dipindahkan`);
      emitDataSync(['debts']);
      void syncFinancialData(user.uid, { force: true, scopes: ['debts'] });
    } catch (err: any) {
      if (isMountedRef.current) {
        setDebts(previousDebts);
        showToast(err?.message || 'Gagal memindahkan catatan terpilih');
      }
      throw err;
    }
  };

  // Handler: Jadwalkan / Salin Berurutan Massal s/d Bulan Target
  const handleBulkScheduleDebts = async (ids: string[], options: BulkScheduleDebtsOptions) => {
    if (!user || ids.length === 0) return;
    const idSet = new Set(ids);
    const previousDebts = debts;
    const syncDue = options.sync_due_date ?? true;
    const skipExisting = options.skip_existing ?? true;

    const existingKeys = new Set(
      previousDebts.map(
        (d) =>
          `${d.type}|${(d.person || '').trim().toLowerCase()}|${(d.note || '').trim().toLowerCase()}|${resolveDebtBaseMonth(d)}`
      )
    );

    const optimisticCreated: Debt[] = [];
    const endMonth = options.end_month;
    const sourceDebts = previousDebts.filter((d) => idSet.has(d.id));

    for (const src of sourceDebts) {
      let cursor = shiftYearMonth(resolveDebtBaseMonth(src), 1);
      let guard = 0;
      while (cursor <= endMonth && guard < 60) {
        const key = `${src.type}|${(src.person || '').trim().toLowerCase()}|${(src.note || '').trim().toLowerCase()}|${cursor}`;
        if (!skipExisting || !existingKeys.has(key)) {
          existingKeys.add(key);
          optimisticCreated.push({
            ...src,
            id: `opt-sched-${src.id}-${cursor}-${guard}`,
            period_month: cursor,
            due_date:
              syncDue && src.due_date
                ? shiftDueDateToTargetMonth(src.due_date, cursor)
                : src.due_date,
            is_paid: false,
          });
        }
        cursor = shiftYearMonth(cursor, 1);
        guard += 1;
      }
    }

    if (optimisticCreated.length > 0) {
      syncSeqRef.current += 1;
      setDebts((prev) => [...optimisticCreated, ...prev]);
    }

    try {
      const result = await dbService.bulkScheduleDebts(user.uid, ids, options);
      if (!isMountedRef.current) return;

      if (result.debts.length > 0) {
        syncSeqRef.current += 1;
        setDebts((prev) => {
          const withoutOptimistic = prev.filter((d) => !d.id.startsWith('opt-sched-'));
          const existingIds = new Set(withoutOptimistic.map((d) => d.id));
          const fresh = result.debts.filter((d) => d.id && !existingIds.has(d.id));
          return [...fresh, ...withoutOptimistic];
        });
      }

      const createdCount = result.created_count ?? optimisticCreated.length;
      showToast(
        createdCount > 0
          ? `${createdCount} jadwal catatan dibuat`
          : 'Tidak ada jadwal baru yang perlu ditambahkan'
      );
      emitDataSync(['debts']);
      await syncFinancialData(user.uid, { force: true, scopes: ['debts'] });
    } catch (err: any) {
      if (isMountedRef.current) {
        setDebts(previousDebts);
        showToast(err?.message || 'Gagal menjadwalkan catatan terpilih');
      }
      throw err;
    }
  };

  // Handler: Hapus Utang/Piutang (Optimistic update + rollback)
  const handleDeleteDebt = async (debtId: string) => {
    if (!user) return;
    const previousList = debts;
    syncSeqRef.current += 1;
    setDebts((prev) => prev.filter((d) => d.id !== debtId));

    try {
      await dbService.deleteDebt(user.uid, debtId);
      if (!isMountedRef.current) return;
      showToast('Catatan dihapus');
      emitDataSync(['debts', 'transactions', 'wallets']);
    } catch (err: any) {
      if (isMountedRef.current) {
        setDebts(previousList);
        showToast(err?.message || 'Gagal menghapus catatan');
      }
      throw err;
    }
  };

  // Handler: Bayar Sebagian / Cicilan Utang (Atomic)
  const handleRecordPayment = async (params: {
    debtId: string;
    accountId: string;
    amount: number;
    note?: string;
  }) => {
    if (!user) return;
    try {
      const result = await dbService.recordDebtPayment(user.uid, params);
      if (!isMountedRef.current) return;
      syncSeqRef.current += 1;
      setDebtPayments((prev) => [result.payment, ...prev]);

      // Refresh transaksi, debts, dan saldo dompet secara terkoordinasi
      const [latestTxs, latestDebts, latestWallets] = await Promise.all([
        dbService.getTransactions(user.uid),
        dbService.getDebts(user.uid),
        dbService.getWallets(user.uid),
      ]);
      if (!isMountedRef.current) return;
      setTransactions(latestTxs);
      setDebts(latestDebts);
      setAccounts(normalizeAndSortWallets(latestWallets));

      showToast(result.isFullyPaid ? 'Cicilan dicatat & utang telah lunas!' : 'Cicilan berhasil dicatat');
      emitDataSync(['debts', 'transactions', 'wallets']);
    } catch (err: any) {
      const msg = err?.message || 'Gagal memproses cicilan';
      showToast(msg);
      throw err;
    }
  };

  // Handler: Tambah Dompet
  const handleAddWallet = async (walletData: CreateWalletInput) => {
    if (!user) return;
    try {
      const created = await dbService.createAccount(user.uid, {
        ...walletData,
        is_priority: Boolean(walletData.is_priority),
      });
      if (!isMountedRef.current) return;
      syncSeqRef.current += 1;
      setAccounts((prev) => {
        const base = created.is_priority
          ? prev.map((w) => ({ ...w, is_priority: false }))
          : prev;
        return normalizeAndSortWallets([...base.filter((w) => w.id !== created.id), created]);
      });
      showToast('Dompet ditambahkan');

      const latestWallets = await dbService.getWallets(user.uid);
      if (isMountedRef.current) {
        syncSeqRef.current += 1;
        setAccounts(normalizeAndSortWallets(latestWallets));
      }
      notifyDataSync('mutation');
    } catch (err: any) {
      const msg = err?.message || 'Gagal menambah dompet';
      showToast(msg);
      throw err;
    }
  };

  // Handler: Set Prioritas Dompet
  const handleSetPriority = async (walletId: string) => {
    if (!user) return;
    try {
      await dbService.setPriorityAccount(user.uid, walletId);
      setAccounts((prev) =>
        normalizeAndSortWallets(prev.map((w) => ({ ...w, is_priority: w.id === walletId })))
      );
      showToast('Dompet prioritas diubah');
      notifyDataSync('mutation');
    } catch (err: any) {
      console.error(err);
    }
  };

  // Handler: Hapus Dompet
  const handleDeleteWallet = async (walletId: string) => {
    if (!user) return;
    try {
      await dbService.deleteAccount(user.uid, walletId);
      setAccounts((prev) => prev.filter((w) => w.id !== walletId));
      showToast('Dompet dihapus');
      notifyDataSync('mutation');
    } catch (err: any) {
      showToast('Gagal menghapus dompet: ' + (err.message || 'Error'));
    }
  };

  // Handler: Transfer Antar Akun
  const handleTransfer = async (fromId: string, toId: string, amount: number) => {
    if (!user) return;
    try {
      await dbService.transferBalance(user.uid, fromId, toId, amount);
      const [latestTxs, latestWallets] = await Promise.all([
        dbService.getTransactions(user.uid),
        dbService.getWallets(user.uid),
      ]);
      if (!isMountedRef.current) return;
      setTransactions(latestTxs);
      setAccounts(normalizeAndSortWallets(latestWallets));
      showToast('Transfer berhasil');
      emitDataSync(['wallets', 'transactions']);
    } catch (err: any) {
      showToast('Gagal transfer: ' + (err.message || 'Error'));
    }
  };

  // Handler: Kategori CRUD
  const handleAddCategory = async (catData: { name: string; type: 'in' | 'out'; budget?: number }) => {
    if (!user) return;
    try {
      const created = await dbService.createCategory(user.uid, catData);
      setCategories((prev) => [...prev, created]);
      showToast('Kategori ditambahkan');
    } catch (err: any) {
      alert('Gagal menambah kategori: ' + (err.message || 'Error'));
    }
  };

  const handleUpdateBudget = async (categoryName: string, type: 'in' | 'out', budget?: number) => {
    if (!user) return;
    try {
      await dbService.updateCategory(user.uid, categoryName, type, { budget });
      setCategories((prev) =>
        prev.map((c) => (c.name === categoryName && c.type === type ? { ...c, budget } : c))
      );
      showToast('Anggaran disimpan');
    } catch (err: any) {
      console.error(err);
    }
  };

  const handleDeleteCategory = async (categoryName: string, type: 'in' | 'out') => {
    if (!user) return;
    try {
      await dbService.deleteCategory(user.uid, categoryName, type);
      setCategories((prev) => prev.filter((c) => !(c.name === categoryName && c.type === type)));
      showToast('Kategori dihapus');
    } catch (err: any) {
      console.error(err);
    }
  };

  // Handler: Update Nama & Avatar Profil
  const handleUpdateName = async (newName: string) => {
    if (!user) return;
    try {
      await authService.updateUserProfile(newName);
      await dbService.updateProfile(user.uid, { full_name: newName, name: newName });
      setProfile((prev) => (prev ? { ...prev, full_name: newName, name: newName } : null));
    } catch (err: any) {
      showToast(err?.message || 'Gagal memperbarui nama profil');
    }
  };

  const handleUpdateAvatar = async (avatarUrl: string | null) => {
    if (!user) return;
    try {
      await authService.updateUserProfile(profile?.full_name || user.displayName, avatarUrl);
      await dbService.updateProfile(user.uid, { avatar_url: avatarUrl, avatar: avatarUrl });
      setProfile((prev) => (prev ? { ...prev, avatar_url: avatarUrl, avatar: avatarUrl } : null));
    } catch (err: any) {
      showToast(err?.message || 'Gagal memperbarui foto profil');
    }
  };

  const handleUpdateSettings = async (newSettings: UserSettings) => {
    if (!user) return;
    try {
      await dbService.updateSettings(user.uid, newSettings);
      setProfile((prev) => (prev ? { ...prev, settings: newSettings } : null));
    } catch (err: any) {
      showToast(err?.message || 'Gagal menyimpan preferensi');
    }
  };

  const handleLogout = async () => {
    try {
      if (user) {
        await unregisterDevicePush(user.uid);
      }
      await authService.signOut();
      showToast('Kamu sudah keluar');
    } catch (err: any) {
      showToast(err?.message || 'Gagal keluar dari akun');
    }
  };

  const handleQuickIncome = (walletId: string) => {
    setQuickIncomeWalletId(walletId);
    navigateTo('tambah');
  };

  // Tampilkan halaman reset password jika pengguna mengakses /reset-password atau callback PASSWORD_RECOVERY
  if (isPasswordRecovery) {
    return (
      <>
        <ResetPasswordView
          onBackToLogin={() => {
            window.history.replaceState({}, '', '/');
            setIsPasswordRecovery(false);
            setUser(null);
            setLoading(false);
          }}
          onToast={showToast}
        />
        {toastMessage && (
          <div className="toast">
            <Icon name="check" />
            {toastMessage}
          </div>
        )}
      </>
    );
  }

  // Tampilkan loading screen bersih dengan logo DUITKU dan spinner
  if (loading) {
    return (
      <div className="app-loader" role="status" aria-label="Memuat DUITKU">
        <div className="app-loader-inner">
          <div className="app-loader-brand">
            <span className="app-spinner" aria-hidden="true" />
            <div className="lgm app-loader-logo">
              <Icon name="wallet" />
            </div>
          </div>
          <h2 className="app-loader-title">DUITKU</h2>
        </div>
      </div>
    );
  }

  // Tampilkan Auth Screen jika belum memiliki sesi Firebase Auth
  if (!user) {
    return (
      <>
        <AuthScreen
          onSuccess={(msg) => {
            showToast(msg);
            navigateTo('dashboard');
          }}
        />
        {toastMessage && (
          <div className="toast">
            <Icon name="check" />
            {toastMessage}
          </div>
        )}
      </>
    );
  }

  // Tampilkan error database jika profil / tabel API gagal dimuat (jangan lanjut ke dashboard kosong)
  if (authLoadError) {
    return (
      <div id="auth" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', background: 'var(--sf)', padding: '24px' }}>
        <div className="card" style={{ maxWidth: '460px', width: '100%', padding: '28px', display: 'grid', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div className="lgm" style={{ width: '44px', height: '44px', borderRadius: '14px' }}>
              <Icon name="wallet" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '18px' }}>Gagal Memuat Akun</h2>
              <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--mut)' }}>
                {user.email}
              </p>
            </div>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: '14px',
              background: 'rgba(224, 97, 138, 0.12)',
              color: 'var(--neg)',
              fontSize: '13px',
              fontWeight: 600,
              lineHeight: 1.5,
            }}
          >
            {authLoadError}
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn lime"
              style={{ flex: 1 }}
              onClick={() => loadAuthenticatedUserData(user)}
            >
              <Icon name="history" />
              Coba Lagi
            </button>
            <button
              type="button"
              className="chip"
              onClick={handleLogout}
            >
              <Icon name="out" />
              Keluar
            </button>
          </div>
        </div>
      </div>
    );
  }

  const initials = profile?.name ? ini(profile.name) : '?';

  return (
    <div className="app overflow-x-clip">
      {/* SIDEBAR NAVIGATION */}
      <Sidebar
        currentPage={currentPage}
        onNavigate={navigateTo}
        profile={profile}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onLogout={handleLogout}
      />

      {/* MAIN VIEW AREA */}
      <main className="w-full min-w-0 mx-auto max-w-4xl lg:max-w-6xl pb-24 md:pb-12 px-3.5 sm:px-5 lg:px-8">
        {/* MOBILE TOP BAR */}
        <div className="mt md:hidden">
          <div className="lg">
            <div className="lgm">
              <Icon name="wallet" />
            </div>
            <span className="lgt">DUITKU</span>
          </div>
          <div
            className="av"
            id="mav"
            style={profile?.avatar ? { backgroundImage: `url(${profile.avatar})` } : {}}
            onClick={() => navigateTo('pengaturan')}
            role="button"
            tabIndex={0}
          >
            {profile?.avatar ? '' : initials}
          </div>
        </div>

        {syncWarning && (
          <div
            role="status"
            style={{
              marginBottom: '14px',
              padding: '12px 14px',
              borderRadius: '18px',
              background: 'var(--card, #ffffff)',
              border: '1px solid rgba(114, 92, 173, 0.2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--ink)' }}>
              {syncWarning}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
              <button
                type="button"
                className="btn lime"
                style={{ padding: '8px 14px', fontSize: '12px' }}
                onClick={handleRetryAccountSync}
                disabled={retryingSync}
              >
                <Icon name="history" />
                {retryingSync ? 'Mencoba...' : 'Coba Lagi'}
              </button>
              <button
                type="button"
                className="chip"
                style={{ padding: '8px 12px', fontSize: '12px' }}
                onClick={handleLogout}
              >
                <Icon name="out" />
                Keluar
              </button>
            </div>
          </div>
        )}

        {/* ACTIVE VIEW */}
        <section id="view" className="enter">
          <ErrorBoundary
            key={currentPage}
            onReset={() => {
              if (user) {
                void syncFinancialData(user.uid);
              }
            }}
          >
            {currentPage === 'dashboard' && (
              <DashboardView
                accounts={accounts}
                transactions={transactions}
                bills={bills}
                debts={debts}
                hideBalance={hideBalance}
                onToggleHide={() => setHideBalance(!hideBalance)}
                onNavigate={navigateTo}
                onToggleBill={handleToggleBill}
              />
            )}

            {currentPage === 'transaksi' && (
              <TransactionsView
                transactions={transactions}
                accounts={accounts}
                onNavigate={navigateTo}
                onDeleteTransaction={handleDeleteTransaction}
                onDeleteTransactions={handleBulkDeleteTransactions}
                onResetAllData={handleResetAllData}
              />
            )}

          {currentPage === 'tambah' && (
            <AddTransactionView
              wallets={accounts}
              accounts={accounts}
              transactions={transactions}
              categories={categories}
              initialType={quickIncomeWalletId ? 'in' : 'out'}
              initialAccountId={quickIncomeWalletId}
              onSave={handleSaveTransaction}
              onRefresh={handleRefresh}
              onNavigate={navigateTo}
            />
          )}

          {currentPage === 'dompet' && (
            <WalletsView
              accounts={accounts}
              transactions={transactions}
              hideBalance={hideBalance}
              onToggleHide={() => setHideBalance(!hideBalance)}
              onNavigate={navigateTo}
              onAddWallet={handleAddWallet}
              onSetPriority={handleSetPriority}
              onDeleteWallet={handleDeleteWallet}
              onTransfer={handleTransfer}
              onQuickIncome={handleQuickIncome}
            />
          )}

          {currentPage === 'utang' && (
            <DebtsView
              debts={debts}
              debtPayments={debtPayments}
              accounts={accounts}
              transactions={transactions}
              onToggleDebt={handleToggleDebt}
              onAddDebt={handleAddDebt}
              onUpdateDebt={handleUpdateDebt}
              onDuplicateDebt={handleDuplicateDebt}
              onBulkMoveDebts={handleBulkMoveDebts}
              onBulkScheduleDebts={handleBulkScheduleDebts}
              onDeleteDebt={handleDeleteDebt}
              onRecordPayment={handleRecordPayment}
              onRefreshWallets={refreshWalletsOnly}
              onRefresh={handleRefresh}
            />
          )}

          {currentPage === 'laporan' && (
            <ReportsView transactions={transactions} accounts={accounts} />
          )}

          {currentPage === 'kategori' && (
            <CategoriesView
              categories={categories}
              transactions={transactions}
              onAddCategory={handleAddCategory}
              onUpdateBudget={handleUpdateBudget}
              onDeleteCategory={handleDeleteCategory}
            />
          )}

            {currentPage === 'pengaturan' && (
              <SettingsView
                profile={profile}
                onUpdateName={handleUpdateName}
                onUpdateAvatar={handleUpdateAvatar}
                onUpdateSettings={handleUpdateSettings}
                onLogout={handleLogout}
                onToast={showToast}
              />
            )}
          </ErrorBoundary>
        </section>
      </main>

      {/* MOBILE BOTTOM NAVIGATION */}
      <BottomNav
        currentPage={currentPage}
        onNavigate={navigateTo}
        onOpenMore={() => setShowMoreModal(true)}
      />

      {/* MOBILE "MORE" MODAL */}
      {showMoreModal && (
        <div className="md" onClick={() => setShowMoreModal(false)}>
          <div className="mb" onClick={(e) => e.stopPropagation()}>
            <h3>Menu lainnya</h3>
            <div className="stk">
              {PAGES.filter((p) => ['utang', 'laporan', 'kategori', 'pengaturan'].includes(p[0])).map(
                ([k, n, i]) => (
                  <button
                    key={k}
                    className="mrow"
                    onClick={() => navigateTo(k as ViewPage)}
                  >
                    <Icon name={i} />
                    {n}
                  </button>
                )
              )}

              <button className="mrow" onClick={handleToggleTheme}>
                <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
                {theme === 'dark' ? 'Tema terang' : 'Tema gelap'}
              </button>

              <button
                className="mrow neg"
                onClick={() => {
                  setShowMoreModal(false);
                  handleLogout();
                }}
              >
                <Icon name="out" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOAST NOTIFICATION POPUP */}
      {toastMessage && (
        <div className="toast">
          <Icon name="check" />
          {toastMessage}
        </div>
      )}
    </div>
  );
}
