import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Account, Category, Transaction, ViewPage } from '../../types';
import { DataSyncScope } from '../../lib/push';
import { Icon } from '../Icon';
import { rp, num, catIc, wIcon } from '../../utils/formatters';
import { getWalletDisplayBalance, normalizeAndSortWallets } from '../../utils/walletBalance';

interface AddTransactionViewProps {
  wallets?: Account[];
  accounts?: Account[];
  transactions?: Transaction[];
  categories: Category[];
  initialType?: 'in' | 'out';
  initialAccountId?: string;
  onSave: (tx: {
    type: 'in' | 'out';
    category_name: string;
    account_id: string;
    amount: number;
    title: string;
    date: string;
    receipt_url?: string;
  }) => Promise<void> | void;
  onRefresh?: (options?: {
    silent?: boolean;
    scopes?: DataSyncScope[];
  }) => Promise<void> | void;
  onNavigate: (page: ViewPage) => void;
}

function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const AddTransactionView: React.FC<AddTransactionViewProps> = ({
  wallets,
  accounts,
  transactions = [],
  categories = [],
  initialType = 'out',
  initialAccountId,
  onSave,
  onRefresh,
}) => {
  const safeWallets = useMemo(() => {
    const raw = Array.isArray(wallets) ? wallets : Array.isArray(accounts) ? accounts : [];
    return normalizeAndSortWallets(raw);
  }, [wallets, accounts]);

  const safeTransactions = Array.isArray(transactions) ? transactions : [];
  const safeCategories = Array.isArray(categories) ? categories : [];

  const [type, setType] = useState<'in' | 'out'>(initialType);
  const [amountStr, setAmountStr] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => getTodayIsoDate());
  const [receiptName, setReceiptName] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isMountedRef = useRef(true);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    isMountedRef.current = true;
    void onRefreshRef.current?.({ silent: true, scopes: ['wallets', 'transactions'] });
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const defaultWalletId =
    initialAccountId && safeWallets.some((w) => w.id === initialAccountId)
      ? initialAccountId
      : safeWallets[0]?.id || '';
  const [selectedWalletId, setSelectedWalletId] = useState<string>(defaultWalletId);

  useEffect(() => {
    if (initialAccountId && safeWallets.some((a) => a.id === initialAccountId)) {
      setSelectedWalletId(initialAccountId);
      return;
    }
    if (!selectedWalletId || !safeWallets.some((a) => a.id === selectedWalletId)) {
      setSelectedWalletId(safeWallets[0]?.id || '');
    }
  }, [initialAccountId, safeWallets, selectedWalletId]);

  const availableCats = safeCategories.filter((c) => c?.type === type);
  const [selectedCategory, setSelectedCategory] = useState<string>(
    availableCats[0]?.name || (type === 'out' ? 'Makan' : 'Gaji')
  );

  useEffect(() => {
    setType(initialType);
  }, [initialType]);

  useEffect(() => {
    if (availableCats.length > 0 && !availableCats.some((c) => c.name === selectedCategory)) {
      setSelectedCategory(availableCats[0].name);
    } else if (!selectedCategory) {
      setSelectedCategory(type === 'out' ? 'Makan' : 'Gaji');
    }
  }, [type, availableCats, selectedCategory]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleTypeChange = (newType: 'in' | 'out') => {
    setType(newType);
    const newCats = safeCategories.filter((c) => c?.type === newType);
    if (!newCats.some((c) => c.name === selectedCategory)) {
      setSelectedCategory(newCats[0]?.name || (newType === 'out' ? 'Makan' : 'Gaji'));
    }
  };

  const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const n = num(val);
    setAmountStr(n ? n.toLocaleString('id-ID') : '');
    if (formError) setFormError('');
  };

  const handleReceiptChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        setFormError('Ukuran struk maksimal 5 MB.');
        return;
      }
      setReceiptName(file.name);
      if (formError) setFormError('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const amountNum = num(amountStr);
    if (!amountNum) {
      setFormError('Isi nominal transaksi terlebih dahulu.');
      return;
    }

    const walletId = selectedWalletId || safeWallets[0]?.id || '';
    if (!walletId) {
      setFormError('Pilih dompet/akun terlebih dahulu.');
      return;
    }

    const safeCat = (selectedCategory || '').trim() || (type === 'out' ? 'Makan' : 'Gaji');
    const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getTodayIsoDate();

    setFormError('');
    setIsSubmitting(true);
    try {
      await onSave({
        type,
        category_name: safeCat,
        account_id: walletId,
        amount: amountNum,
        title: title.trim() || safeCat,
        date: safeDate,
        receipt_url: receiptName || undefined,
      });
      void onRefreshRef.current?.({ silent: true, scopes: ['wallets', 'transactions'] });
    } catch (err: any) {
      if (isMountedRef.current) {
        setFormError(err?.message || 'Gagal menyimpan transaksi. Silakan coba lagi.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const currentWallet = safeWallets.find((a) => a.id === selectedWalletId) || safeWallets[0];
  const parsedAmount = num(amountStr);
  const parsedDate = date ? new Date(`${date}T00:00:00`) : new Date(NaN);
  const isDateValid = !Number.isNaN(parsedDate.getTime());
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);
  const isScheduled = isDateValid && parsedDate > todayEnd;

  const currentWalletBalance = getWalletDisplayBalance(currentWallet, safeTransactions);
  const projectedBalance =
    currentWalletBalance + (isScheduled ? 0 : type === 'in' ? parsedAmount : -parsedAmount);

  return (
    <div>
      <div className="ph rv">
        <div>
          <span className="kick">Input cepat</span>
          <h1>Tambah Transaksi</h1>
          <p>Catat dalam hitungan detik</p>
        </div>
      </div>

      <div className="two tw">
        <div className="card rv">
          <form onSubmit={handleSubmit} className="fm">
            {/* SEGMENTED CONTROL: PENGELUARAN / PEMASUKAN */}
            <div
              className="seg full"
              id="ks"
              style={{
                // @ts-ignore
                '--n': 2,
                '--p': type === 'in' ? 1 : 0,
              }}
            >
              <i />
              <button
                type="button"
                className={type === 'out' ? 'on' : ''}
                onClick={() => handleTypeChange('out')}
                disabled={isSubmitting}
              >
                <Icon name="down" />
                Pengeluaran
              </button>
              <button
                type="button"
                className={type === 'in' ? 'on' : ''}
                onClick={() => handleTypeChange('in')}
                disabled={isSubmitting}
              >
                <Icon name="up" />
                Pemasukan
              </button>
            </div>

            {/* NOMINAL INPUT */}
            <div className="ab">
              <div className="t">
                <label htmlFor="fa">Nominal uang</label>
                <em className={`bdg ${type === 'in' ? 'lm' : 'rd'}`} id="ki" style={{ margin: 0 }}>
                  {type === 'in' ? 'Masuk (+)' : 'Keluar (-)'}
                </em>
              </div>
              <div className="r">
                <span>Rp</span>
                <input
                  id="fa"
                  inputMode="numeric"
                  placeholder="0"
                  value={amountStr}
                  onChange={handleAmountChange}
                  autoComplete="off"
                  disabled={isSubmitting}
                />
              </div>
            </div>

            {/* KETERANGAN */}
            <label className="fld">
              Keterangan / catatan
              <span className="dsc">
                <span className="i">
                  <Icon name="note" />
                </span>
                <input
                  id="ft"
                  placeholder="Contoh: makan siang nasi padang"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={60}
                  disabled={isSubmitting}
                />
              </span>
            </label>

            {/* KATEGORI CHIPS */}
            <div className="fld">
              Kategori
              <div className="chips sc" id="cats">
                {availableCats.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    className={`chip ${selectedCategory === c.name ? 'on' : ''}`}
                    onClick={() => setSelectedCategory(c.name)}
                    disabled={isSubmitting}
                  >
                    <Icon name={catIc(c.name)} />
                    {c.name}
                  </button>
                ))}
              </div>
            </div>

            {/* PILIH DOMPET / AKUN */}
            <div className="fld">
              <span>{type === 'in' ? 'Masuk ke dompet / rekening' : 'Bayar dari dompet / rekening'}</span>
              <div className="wos" id="wos">
                {safeWallets.map((w) => {
                  const displayBalance = getWalletDisplayBalance(w, safeTransactions);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      className={`wo ${selectedWalletId === w.id ? 'on' : ''}`}
                      onClick={() => setSelectedWalletId(w.id)}
                      disabled={isSubmitting}
                    >
                      <span className="wi2">
                        <Icon name={wIcon(w.type)} />
                      </span>
                      <span>
                        <b>{w.name}</b>
                        <small className="tabular-nums">{rp(displayBalance)}</small>
                      </span>
                      <span className="ck">
                        <Icon name="check" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* TANGGAL TRANSAKSI */}
            <label className="fld">
              Tanggal transaksi
              <input
                id="fd"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                disabled={isSubmitting}
              />
            </label>

            {/* LAMPIRKAN STRUK */}
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleReceiptChange}
              accept="image/*,application/pdf"
              hidden
            />
            <div className="rc">
              <div className="l">
                <div className="ico in" style={{ width: '40px', height: '40px' }}>
                  <Icon name="receipt" />
                </div>
                <div>
                  <span id="rn">{receiptName || 'Lampirkan struk'}</span>
                  <small>Maks. 5 MB (opsional)</small>
                </div>
              </div>
              <button
                type="button"
                className="circ"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Pilih struk"
                disabled={isSubmitting}
              >
                <Icon name="camera" />
              </button>
            </div>

            {formError && <p className="er">{formError}</p>}

            {/* SIMPAN BUTTON */}
            <button
              type="submit"
              className="btn lime"
              disabled={isSubmitting}
              style={{
                padding: '17px',
                fontSize: '17px',
                opacity: isSubmitting ? 0.7 : 1,
                cursor: isSubmitting ? 'wait' : 'pointer',
              }}
            >
              <Icon name="check" />
              {isSubmitting ? 'Menyimpan...' : 'Simpan transaksi'}
            </button>
          </form>
        </div>

        {/* PRATINJAU TRANSAKSI (STICKY SIDEBAR) */}
        <aside className="card prev rv" id="pv">
          <div className="pvh">
            <span className="cap">Pratinjau</span>
            <em className={`bdg ${type === 'in' ? 'lm' : ''}`}>
              {type === 'in' ? 'Pemasukan' : 'Pengeluaran'}
            </em>
          </div>

          <div className={`pva ${type}`}>
            {type === 'in' ? '+' : '-'}
            {rp(parsedAmount)}
          </div>

          <div className="pvt">{title || 'Tanpa keterangan'}</div>

          <div className="pvm">
            <span>
              <Icon name={catIc(selectedCategory)} />
              {selectedCategory || '-'}
            </span>
            <span>
              <Icon name={wIcon(currentWallet?.type || 'Bank')} />
              {currentWallet?.name || '-'}
            </span>
            <span>
              <Icon name="cal" />
              {isDateValid
                ? parsedDate.toLocaleDateString('id-ID', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })
                : '-'}
            </span>
          </div>

          <div className="pvb">
            <span>
              {isScheduled
                ? 'Terjadwal, saldo belum berubah'
                : `Saldo ${currentWallet?.name || ''} setelah transaksi`}
            </span>
            <b className={`tabular-nums ${projectedBalance < 0 ? 'neg' : ''}`}>
              {rp(projectedBalance)}
            </b>
          </div>
        </aside>
      </div>
    </div>
  );
};
