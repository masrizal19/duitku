import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Account, Transaction, ViewPage } from '../../types';
import { Icon } from '../Icon';
import { rp, ini, dlong, exportTransactionsToCSV } from '../../utils/formatters';

interface TransactionsViewProps {
  transactions: Transaction[];
  accounts: Account[];
  onNavigate: (page: ViewPage) => void;
  onDeleteTransaction: (id: string) => Promise<void> | void;
  onDeleteTransactions: (ids: string[]) => Promise<void> | void;
  onResetAllData: () => Promise<void> | void;
}

const safeAmount = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
};

const safeDateStr = (val: unknown): string => {
  const raw = String(val ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  return '';
};

const isFutureDate = (dateStr: string): boolean => {
  if (!dateStr) return false;
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed > new Date(2026, 10, 12, 23, 59);
};

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  transactions = [],
  accounts = [],
  onNavigate,
  onDeleteTransaction,
  onDeleteTransactions,
  onResetAllData,
}) => {
  const [filterType, setFilterType] = useState<'Semua' | 'Masuk' | 'Keluar'>('Semua');
  const [searchQuery, setSearchQuery] = useState('');

  // Select mode & bulk delete states
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [isDeletingBulk, setIsDeletingBulk] = useState(false);

  // Reset modal states
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetError, setResetError] = useState('');
  const [isResetting, setIsResetting] = useState(false);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const safeAccounts = Array.isArray(accounts) ? accounts : [];

  const normalizedTransactions = useMemo(() => {
    if (!Array.isArray(transactions)) return [];
    return transactions
      .filter((t): t is Transaction => Boolean(t && typeof t === 'object'))
      .map((t, idx) => {
        const category = String(t.category_name ?? 'Lainnya').trim() || 'Lainnya';
        const title = String(t.title ?? '').trim() || category;
        const walletId = String(t.account_id ?? t.wallet_id ?? '').trim();
        const date = safeDateStr(t.date) || '2026-11-12';
        const time = String(t.time ?? '').trim() || '12:00';
        const type: 'in' | 'out' = t.type === 'in' ? 'in' : 'out';

        return {
          ...t,
          id: String(t.id ?? `tx-fallback-${idx}`),
          type,
          category_name: category,
          title,
          account_id: walletId,
          wallet_id: walletId || undefined,
          amount: safeAmount(t.amount),
          date,
          time,
        };
      });
  }, [transactions]);

  const getWalletName = (id?: string) => {
    if (!id) return '-';
    return safeAccounts.find((a) => String(a?.id ?? '') === String(id))?.name || '-';
  };

  // Perhitungan ringkasan (tanpa menghitung transfer antar dompet sebagai pendapatan atau pengeluaran)
  const totalIn = useMemo(
    () =>
      normalizedTransactions
        .filter((t) => t.type === 'in' && t.category_name !== 'Transfer')
        .reduce((s, t) => s + safeAmount(t.amount), 0),
    [normalizedTransactions]
  );

  const totalOut = useMemo(
    () =>
      normalizedTransactions
        .filter((t) => t.type === 'out' && t.category_name !== 'Transfer')
        .reduce((s, t) => s + safeAmount(t.amount), 0),
    [normalizedTransactions]
  );

  const scheduledTxs = useMemo(
    () => normalizedTransactions.filter((t) => isFutureDate(t.date)),
    [normalizedTransactions]
  );

  const scheduledSum = useMemo(
    () =>
      scheduledTxs.reduce(
        (s, t) => s + (t.type === 'in' ? safeAmount(t.amount) : -safeAmount(t.amount)),
        0
      ),
    [scheduledTxs]
  );

  // Filter & sort transaksi
  const sorted = useMemo(() => {
    const normalizedQuery = String(searchQuery ?? '').trim().toLowerCase();

    const filtered = normalizedTransactions.filter((t) => {
      const matchesFilter =
        filterType === 'Semua' ||
        (filterType === 'Masuk' && t.type === 'in') ||
        (filterType === 'Keluar' && t.type === 'out');

      if (!matchesFilter) return false;
      if (!normalizedQuery) return true;

      const wName = getWalletName(t.account_id || t.wallet_id);
      const searchTarget = `${String(t.title ?? '')} ${String(t.category_name ?? '')} ${String(wName ?? '')}`.toLowerCase();
      return searchTarget.includes(normalizedQuery);
    });

    return [...filtered].sort((a, b) => {
      const dateComp = String(b.date ?? '').localeCompare(String(a.date ?? ''));
      if (dateComp !== 0) return dateComp;
      return String(b.time ?? '').localeCompare(String(a.time ?? ''));
    });
  }, [normalizedTransactions, safeAccounts, filterType, searchQuery]);

  // Group by date
  const grouped = useMemo(() => {
    const groups: Record<string, Transaction[]> = {};
    sorted.forEach((t) => {
      const key = t.date || 'Tanpa Tanggal';
      if (!groups[key]) groups[key] = [];
      groups[key].push(t);
    });
    return groups;
  }, [sorted]);

  const countSemua = normalizedTransactions.length;
  const countMasuk = normalizedTransactions.filter((t) => t.type === 'in').length;
  const countKeluar = normalizedTransactions.filter((t) => t.type === 'out').length;

  const visibleIds = sorted.map((t) => t.id);
  const selectedSet = new Set(selectedIds);
  const selectedCount = selectedIds.length;
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));

  const exitSelectMode = () => {
    setIsSelectMode(false);
    setSelectedIds([]);
    setShowBulkConfirm(false);
  };

  const toggleSelectMode = () => {
    if (isSelectMode) {
      exitSelectMode();
    } else {
      setIsSelectMode(true);
      setSelectedIds([]);
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setIsDeletingBulk(true);
    try {
      await onDeleteTransactions(selectedIds);
      if (isMountedRef.current) {
        exitSelectMode();
      }
    } finally {
      if (isMountedRef.current) {
        setIsDeletingBulk(false);
      }
    }
  };

  const openResetModal = () => {
    setResetConfirmText('');
    setResetError('');
    setShowResetModal(true);
  };

  const closeResetModal = () => {
    if (isResetting) return;
    setShowResetModal(false);
    setResetConfirmText('');
    setResetError('');
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetConfirmText.trim() !== 'RESET_DUITKU') {
      setResetError('Ketik RESET_DUITKU untuk mengonfirmasi.');
      return;
    }

    setResetError('');
    setIsResetting(true);
    try {
      await onResetAllData();
      if (isMountedRef.current) {
        setShowResetModal(false);
        setResetConfirmText('');
        exitSelectMode();
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setResetError(err?.message || 'Gagal mereset data. Silakan coba lagi.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsResetting(false);
      }
    }
  };

  return (
    <div className="w-full min-w-0">
      <div className="ph rv">
        <div className="min-w-0">
          <h1>Transaksi</h1>
          <p>Riwayat uang masuk dan keluar</p>
        </div>
        <div className="pr w-full sm:w-auto">
          <label className="fld tx-search w-full sm:w-auto">
            <Icon name="search" />
            <input
              id="sq"
              placeholder="Cari transaksi"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="btn ghost"
            onClick={() => exportTransactionsToCSV(normalizedTransactions, safeAccounts)}
            title="Download CSV"
          >
            <Icon name="download" />
            Export CSV
          </button>

          <button type="button" className="btn lime" onClick={() => onNavigate('tambah')}>
            <Icon name="plus" />
            Tambah Transaksi
          </button>
        </div>
      </div>

      {/* STATS */}
      <div className="stats rv grid grid-cols-1 md:grid-cols-3 gap-3.5 lg:gap-4" style={{ marginBottom: '20px' }}>
        <div className="mini">
          <div className="mi in">
            <Icon name="up2" />
          </div>
          <div className="min-w-0">
            <small>Total masuk</small>
            <b className="tabular-nums" style={{ color: 'var(--in)' }}>+{rp(totalIn)}</b>
          </div>
        </div>

        <div className="mini">
          <div className="mi out">
            <Icon name="down2" />
          </div>
          <div className="min-w-0">
            <small>Total keluar</small>
            <b className="tabular-nums">-{rp(totalOut)}</b>
          </div>
        </div>

        <div className="mini">
          <div className="mi pe">
            <Icon name="cal" />
          </div>
          <div className="min-w-0">
            <small>{scheduledTxs.length} terjadwal</small>
            <b className="tabular-nums">{rp(scheduledSum)}</b>
          </div>
        </div>
      </div>

      {/* TRANSACTIONS CARD */}
      <div className="card rv">
        <div className="tx-bar">
          <div className="chips" id="fch">
            <button
              type="button"
              className={`chip ${filterType === 'Semua' ? 'on' : ''}`}
              onClick={() => setFilterType('Semua')}
            >
              Semua
              <span className="n">{countSemua}</span>
            </button>
            <button
              type="button"
              className={`chip ${filterType === 'Masuk' ? 'on' : ''}`}
              onClick={() => setFilterType('Masuk')}
            >
              <Icon name="down" />
              Masuk
              <span className="n">{countMasuk}</span>
            </button>
            <button
              type="button"
              className={`chip ${filterType === 'Keluar' ? 'on' : ''}`}
              onClick={() => setFilterType('Keluar')}
            >
              <Icon name="up" />
              Keluar
              <span className="n">{countKeluar}</span>
            </button>
          </div>

          <div className="tx-actions">
            <button
              type="button"
              className={`chip ${isSelectMode ? 'on' : ''}`}
              onClick={toggleSelectMode}
              disabled={!isSelectMode && sorted.length === 0}
              style={!isSelectMode && sorted.length === 0 ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
            >
              <Icon name="check" />
              {isSelectMode ? 'Selesai Pilih' : 'Pilih'}
            </button>

            <button
              type="button"
              className="chip tx-reset-chip"
              onClick={openResetModal}
              title="Reset semua data"
            >
              <Icon name="history" />
              Reset
            </button>
          </div>
        </div>

        {/* BULK SELECT ACTION BAR */}
        {isSelectMode && (
          <div className="tx-bulkbar">
            <div className="tx-bulk-left">
              <button
                type="button"
                className="tx-select-all"
                onClick={toggleSelectAll}
                aria-pressed={allVisibleSelected}
              >
                <span className={`tx-cb ${allVisibleSelected ? 'on' : ''}`}>
                  {allVisibleSelected && <Icon name="check" />}
                </span>
                Pilih Semua
              </button>
              <span className="bdg lm" style={{ marginLeft: 0 }}>
                {selectedCount} dipilih
              </span>
            </div>

            <div className="tx-actions">
              <button
                type="button"
                className="btn ghost"
                onClick={exitSelectMode}
                style={{ padding: '10px 16px', fontSize: '14px' }}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn neg2"
                onClick={() => setShowBulkConfirm(true)}
                disabled={selectedCount === 0 || isDeletingBulk}
                style={{
                  padding: '10px 16px',
                  fontSize: '14px',
                  opacity: selectedCount === 0 ? 0.5 : 1,
                  cursor: selectedCount === 0 ? 'not-allowed' : 'pointer',
                }}
              >
                <Icon name="trash" />
                Hapus Terpilih
              </button>
            </div>
          </div>
        )}

        <div id="txl">
          {Object.keys(grouped).length > 0 ? (
            Object.entries(grouped).map(([dateStr, items]) => {
              const isToday = dateStr.endsWith('-12') || dateStr === '2026-11-12';
              const isFuture = isFutureDate(dateStr);

              return (
                <div key={dateStr}>
                  <div className="dg">
                    {dlong(dateStr)}
                    {isToday && <em className="bdg lm">Hari ini</em>}
                    {isFuture && <em className="bdg">Terjadwal</em>}
                  </div>

                  {items.map((t) => {
                    const isSelected = selectedSet.has(t.id);
                    const walletLabel = getWalletName(t.account_id || t.wallet_id);

                    return (
                      <div
                        key={t.id}
                        className={`row ${isSelectMode ? 'sel-mode' : ''} ${isSelected ? 'selected' : ''}`}
                        onClick={isSelectMode ? () => toggleSelectOne(t.id) : undefined}
                        role={isSelectMode ? 'checkbox' : undefined}
                        aria-checked={isSelectMode ? isSelected : undefined}
                        tabIndex={isSelectMode ? 0 : undefined}
                        onKeyDown={
                          isSelectMode
                            ? (e) => {
                                if (e.key === ' ' || e.key === 'Enter') {
                                  e.preventDefault();
                                  toggleSelectOne(t.id);
                                }
                              }
                            : undefined
                        }
                      >
                        {isSelectMode && (
                          <span className={`tx-cb ${isSelected ? 'on' : ''}`} aria-hidden="true">
                            {isSelected && <Icon name="check" />}
                          </span>
                        )}
                        <div className={`ico ${t.type === 'in' ? 'in' : ''}`}>{ini(t.title)}</div>
                        <div className="rm">
                          <b>
                            {t.title}
                            {isFuture && <em className="bdg" style={{ marginLeft: 0 }}>Terjadwal</em>}
                          </b>
                          <small>
                            {t.category_name} · {walletLabel} · {t.date} {t.time || ''}
                          </small>
                        </div>
                        <div className={`amt tabular-nums ${t.type === 'in' ? 'in' : 'out'}`}>
                          {t.type === 'in' ? '+' : '-'}
                          {rp(safeAmount(t.amount))}
                        </div>
                        {!isSelectMode && (
                          <button
                            type="button"
                            className="del"
                            onClick={() => onDeleteTransaction(t.id)}
                            aria-label="Hapus transaksi"
                          >
                            <Icon name="trash" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })
          ) : (
            <div className="empty">Tidak ada transaksi yang cocok.</div>
          )}
        </div>
      </div>

      {/* BULK DELETE CONFIRM MODAL */}
      {showBulkConfirm && (
        <div className="md" onClick={() => !isDeletingBulk && setShowBulkConfirm(false)}>
          <div className="mb" onClick={(e) => e.stopPropagation()}>
            <h3>Hapus {selectedCount} transaksi?</h3>
            <p className="mu">
              Transaksi yang dipilih akan dihapus permanen dari riwayat keuanganmu.
            </p>
            <div className="mact">
              <button
                type="button"
                className="btn ghost"
                onClick={() => setShowBulkConfirm(false)}
                disabled={isDeletingBulk}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn neg2"
                onClick={handleConfirmBulkDelete}
                disabled={isDeletingBulk}
              >
                <Icon name="trash" />
                {isDeletingBulk ? 'Menghapus...' : 'Hapus Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RESET DUITKU CONFIRM MODAL */}
      {showResetModal && (
        <div className="md" onClick={closeResetModal}>
          <form className="mb" onClick={(e) => e.stopPropagation()} onSubmit={handleConfirmReset}>
            <h3>Reset Data DUITKU</h3>
            <p className="mu">
              Tindakan ini akan menghapus seluruh transaksi dan mengatur ulang data keuanganmu.
              Ketik <b>RESET_DUITKU</b> di bawah untuk melanjutkan.
            </p>

            <label className="fld">
              <span>Konfirmasi</span>
              <input
                autoFocus
                placeholder="RESET_DUITKU"
                value={resetConfirmText}
                onChange={(e) => {
                  setResetConfirmText(e.target.value);
                  if (resetError) setResetError('');
                }}
                disabled={isResetting}
              />
            </label>

            {resetError && <p className="er">{resetError}</p>}

            <div className="mact">
              <button
                type="button"
                className="btn ghost"
                onClick={closeResetModal}
                disabled={isResetting}
              >
                Batal
              </button>
              <button
                type="submit"
                className="btn neg2"
                disabled={isResetting || resetConfirmText.trim() !== 'RESET_DUITKU'}
                style={{
                  opacity: resetConfirmText.trim() === 'RESET_DUITKU' ? 1 : 0.5,
                  cursor: resetConfirmText.trim() === 'RESET_DUITKU' ? 'pointer' : 'not-allowed',
                }}
              >
                <Icon name="history" />
                {isResetting ? 'Mereset...' : 'Reset Data'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
