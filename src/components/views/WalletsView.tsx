import React, { useState, useRef, useEffect } from 'react';
import { Account, CreateWalletInput, Transaction, ViewPage } from '../../types';
import { Icon } from '../Icon';
import { rp, num, wIcon } from '../../utils/formatters';
import { BANKS, ATM_CARD_COLORS } from '../../utils/constants';
import { getWalletDisplayBalance, normalizeAndSortWallets } from '../../utils/walletBalance';

interface WalletsViewProps {
  accounts: Account[];
  transactions: Transaction[];
  hideBalance: boolean;
  onToggleHide: () => void;
  onNavigate: (page: ViewPage) => void;
  onAddWallet: (wallet: CreateWalletInput) => Promise<void> | void;
  onSetPriority: (id: string) => void;
  onDeleteWallet: (id: string) => void;
  onTransfer: (fromId: string, toId: string, amount: number) => void;
  onQuickIncome: (walletId: string) => void;
}

const isLightHex = (hex?: string): boolean => {
  if (!hex) return false;
  const clean = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.68;
};

export const WalletsView: React.FC<WalletsViewProps> = ({
  accounts,
  transactions,
  hideBalance,
  onToggleHide,
  onNavigate,
  onAddWallet,
  onSetPriority,
  onDeleteWallet,
  onTransfer,
  onQuickIncome,
}) => {
  const [walletFilter, setWalletFilter] = useState<'Semua' | 'Bank' | 'ATM' | 'E-Wallet' | 'Tunai'>('Semua');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [activeMenuWalletId, setActiveMenuWalletId] = useState<string | null>(null);

  // Form states for Add Wallet
  const [selectedBankIdx, setSelectedBankIdx] = useState(0);
  const [customName, setCustomName] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [cardLast4, setCardLast4] = useState('');
  const [cardColor, setCardColor] = useState(ATM_CARD_COLORS[0].value);
  const [isPriority, setIsPriority] = useState(false);
  const [initialBalanceStr, setInitialBalanceStr] = useState('');
  const [addError, setAddError] = useState('');
  const [isSavingWallet, setIsSavingWallet] = useState(false);

  // Form states for Transfer
  const [transferFromId, setTransferFromId] = useState(accounts[0]?.id || '');
  const [transferToId, setTransferToId] = useState(accounts[1]?.id || '');
  const [transferAmountStr, setTransferAmountStr] = useState('');
  const [transferError, setTransferError] = useState('');

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    if ((!transferFromId || !accounts.some((a) => a.id === transferFromId)) && accounts.length > 0) {
      setTransferFromId(accounts[0].id);
    }
    if ((!transferToId || !accounts.some((a) => a.id === transferToId)) && accounts.length > 1) {
      setTransferToId(accounts[1].id);
    } else if (!transferToId && accounts.length > 0) {
      setTransferToId(accounts[0].id);
    }
  }, [accounts, transferFromId, transferToId]);

  const safeAccounts = React.useMemo(() => normalizeAndSortWallets(accounts), [accounts]);

  const selectedBank = BANKS[selectedBankIdx] || BANKS[0];
  const isCustomAtm = Boolean(selectedBank?.isCustomAtm || selectedBank?.type === 'ATM');

  // Perhitungan saldo tiap akun menggunakan helper terpusat
  const getAccountBalance = (accId: string) => {
    const acc = safeAccounts.find((a) => a.id === accId);
    return getWalletDisplayBalance(acc, transactions);
  };

  const totalBalance = safeAccounts.reduce((sum, a) => sum + getWalletDisplayBalance(a, transactions), 0);

  // Filter accounts
  const filteredAccounts = safeAccounts.filter(
    (w) => walletFilter === 'Semua' || w.type === walletFilter
  );

  // Top wallet for allocation insight
  const sortedByBal = [...safeAccounts].sort(
    (a, b) => getWalletDisplayBalance(b, transactions) - getWalletDisplayBalance(a, transactions)
  );
  const topWallet = sortedByBal[0];
  const topShare = totalBalance > 0 && topWallet ? Math.round((getAccountBalance(topWallet.id) / totalBalance) * 100) : 0;

  const resetAddForm = () => {
    setSelectedBankIdx(0);
    setCustomName('');
    setCustomNote('');
    setCardLast4('');
    setCardColor(ATM_CARD_COLORS[0].value);
    setIsPriority(false);
    setInitialBalanceStr('');
    setAddError('');
  };

  const closeAddModal = () => {
    if (isSavingWallet) return;
    setShowAddModal(false);
    resetAddForm();
  };

  // Handlers
  const handleSaveWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingWallet) return;
    setAddError('');

    const trimmedName = customName.trim();
    const trimmedNote = customNote.trim();
    const cleanLast4 = cardLast4.replace(/\D/g, '').slice(0, 4);

    if (isCustomAtm && !trimmedName) {
      setAddError('Nama ATM atau bank wajib diisi.');
      return;
    }

    if (isCustomAtm && cleanLast4.length > 0 && cleanLast4.length < 4) {
      setAddError('4 digit terakhir kartu harus terdiri dari 4 angka.');
      return;
    }

    const name = trimmedName || selectedBank.name;
    const initial_balance = num(initialBalanceStr);
    const defaultNote =
      selectedBank.type === 'Bank'
        ? selectedBank.provider_code === 'KROM'
          ? 'Krom Bank'
          : `•••• ${Math.floor(1000 + Math.random() * 9000)}`
        : selectedBank.type === 'ATM'
        ? cleanLast4
          ? `•••• ${cleanLast4}`
          : 'Kartu ATM'
        : selectedBank.type === 'E-Wallet'
        ? 'Dompet digital'
        : 'Uang saku';

    const payload: CreateWalletInput = {
      name,
      type: selectedBank.type,
      provider_code: selectedBank.provider_code,
      card_last4: isCustomAtm ? cleanLast4 || undefined : undefined,
      card_color: isCustomAtm ? cardColor : undefined,
      note: trimmedNote || defaultNote,
      initial_balance,
      is_priority: isPriority,
    };

    setIsSavingWallet(true);
    try {
      await onAddWallet(payload);
      if (isMountedRef.current) {
        setShowAddModal(false);
        resetAddForm();
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setAddError(err?.message || 'Gagal menyimpan dompet ke server.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSavingWallet(false);
      }
    }
  };

  const handleExecuteTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setTransferError('');
    if (transferFromId === transferToId) {
      setTransferError('Pilih dua akun yang berbeda.');
      return;
    }
    const amt = num(transferAmountStr);
    if (!amt) {
      setTransferError('Isi nominal transfer.');
      return;
    }
    const fromBal = getAccountBalance(transferFromId);
    if (amt > fromBal) {
      setTransferError('Saldo akun asal tidak cukup.');
      return;
    }

    onTransfer(transferFromId, transferToId, amt);
    setShowTransferModal(false);
    setTransferAmountStr('');
  };

  return (
    <div>
      <div className="ph rv">
        <div>
          <h1>Dompet Saya</h1>
          <p>Saldo semua akun dalam satu tempat</p>
        </div>
      </div>

      {/* HERO DOMPET */}
      <section className="hero dk rv">
        <div className="glow g1" />
        <div className="glow g2" />
        <div className="hrow">
          <span className="cap">Total saldo aktif</span>
          <button
            className="eye"
            onClick={onToggleHide}
            aria-label="Tampilkan atau sembunyikan saldo"
          >
            <Icon name={hideBalance ? 'eyeoff' : 'eye'} />
          </button>
        </div>
        <div className="big">{hideBalance ? 'Rp ••••••' : rp(totalBalance)}</div>
        <div className="hfoot">
          <div className="hbtns">
            <span className="pill-g">
              <Icon name="up2" /> +4,2% bln ini
            </span>
            <span className="cap sm">{accounts.length} akun terhubung</span>
          </div>
          <div className="hbtns">
            <button className="btn lime" onClick={() => setShowTransferModal(true)}>
              <Icon name="swap" />
              Transfer antar akun
            </button>
            <button
              className="btn ghost"
              onClick={() => onNavigate('transaksi')}
              aria-label="Riwayat mutasi"
              style={{ padding: '13px 16px' }}
            >
              <Icon name="history" />
            </button>
          </div>
        </div>
      </section>

      {/* CHIPS FILTER */}
      <div className="ch rv" style={{ margin: '26px 0 12px' }}>
        <h3>Daftar Rekening &amp; Dompet</h3>
        <div className="chips sc" id="wfc">
          {(['Semua', 'Bank', 'ATM', 'E-Wallet', 'Tunai'] as const).map((filter) => {
            const count =
              filter === 'Semua'
                ? accounts.length
                : accounts.filter((w) => w.type === filter).length;
            return (
              <button
                key={filter}
                className={`chip ${walletFilter === filter ? 'on' : ''}`}
                onClick={() => setWalletFilter(filter)}
              >
                {filter} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* GRID KARTU DOMPET */}
      <div className="wgrid" id="wg">
        {filteredAccounts.map((w, i) => {
          const bal = getAccountBalance(w.id);
          const hasCustomColor = Boolean(w.card_color);
          const customIsLight = isLightHex(w.card_color);
          const cardClass = hasCustomColor
            ? customIsLight
              ? 'lm'
              : 'c1'
            : w.is_priority
            ? 'lm'
            : i % 2
            ? 'c2'
            : 'c1';
          const customStyle = hasCustomColor
            ? {
                background: w.card_color,
                color: customIsLight ? '#2e2150' : '#ffffff',
              }
            : undefined;
          const cardSubtitle = [w.card_last4 ? `•••• ${w.card_last4}` : '', w.note || '']
            .filter(Boolean)
            .filter((part, idx, arr) => idx === 0 || (!arr[0].includes(part) && !part.includes(arr[0])))
            .join(' · ');

          return (
            <div key={w.id} className={`wc ${cardClass} rv`} style={customStyle}>
              <div className="wt">
                <div className="wi">
                  <Icon name={wIcon(w.type)} />
                </div>
                <div>
                  <div className="wn">
                    <b>{w.name}</b>
                    <em className="bdg">{w.type}</em>
                  </div>
                  <small>{cardSubtitle}</small>
                </div>
                {w.is_priority && <em className="pri">Prioritas</em>}
                <button
                  className="mb2"
                  onClick={() => setActiveMenuWalletId(w.id)}
                  aria-label={`Opsi ${w.name}`}
                >
                  <Icon name="dots" />
                </button>
              </div>

              <div className="wb">
                <div>
                  <span className="cap sm">Saldo tersedia</span>
                  <div className="wv">{hideBalance ? 'Rp ••••••' : rp(bal)}</div>
                </div>
                <button className="btn wbtn" onClick={() => onQuickIncome(w.id)}>
                  <Icon name="plus" />
                  Pendapatan
                </button>
              </div>
            </div>
          );
        })}

        <button className="addw rv" onClick={() => setShowAddModal(true)}>
          <span className="circ">
            <Icon name="plus" />
          </span>
          Tambah dompet baru
        </button>
      </div>

      {/* INSIGHT ALOKASI */}
      {topWallet && (
        <div className="insight rv">
          <div
            className="mi pe"
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '15px',
              display: 'grid',
              placeItems: 'center',
              background: 'var(--c3)',
              color: '#2e2150',
            }}
          >
            <Icon name="target" />
          </div>
          <div>
            <b>Alokasi rekening</b>
            <small>
              {topShare}% dana tersimpan di {topWallet.name}, siap dianggarkan.
            </small>
          </div>
        </div>
      )}

      {/* MODAL MENU DOMPET */}
      {activeMenuWalletId && (() => {
        const targetWallet = accounts.find((w) => w.id === activeMenuWalletId);
        if (!targetWallet) return null;
        return (
          <div className="md" onClick={() => setActiveMenuWalletId(null)}>
            <div className="mb" onClick={(e) => e.stopPropagation()}>
              <h3>{targetWallet.name}</h3>
              <p className="sub">Saldo {rp(getAccountBalance(targetWallet.id))}</p>
              <div className="stk">
                <button
                  className="btn"
                  onClick={() => {
                    onSetPriority(targetWallet.id);
                    setActiveMenuWalletId(null);
                  }}
                >
                  Jadikan prioritas
                </button>
                <button
                  className="btn neg2"
                  onClick={() => {
                    const hasTx = transactions.some(
                      (t) => t.account_id === targetWallet.id || t.wallet_id === targetWallet.id
                    );
                    if (hasTx) {
                      alert('Dompet masih punya riwayat transaksi');
                      return;
                    }
                    if (accounts.length <= 1) {
                      alert('Minimal ada satu dompet');
                      return;
                    }
                    onDeleteWallet(targetWallet.id);
                    setActiveMenuWalletId(null);
                  }}
                >
                  Hapus dompet
                </button>
                <button
                  className="chip"
                  onClick={() => setActiveMenuWalletId(null)}
                  style={{ justifyContent: 'center' }}
                >
                  Batal
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL TAMBAH DOMPET */}
      {showAddModal && (
        <div className="md" onClick={closeAddModal}>
          <div className="mb" onClick={(e) => e.stopPropagation()}>
            <h3>Tambah dompet</h3>
            <form onSubmit={handleSaveWallet} className="fm" style={{ gap: '14px' }}>
              <label className="fld">
                Bank atau dompet
                <select
                  value={selectedBankIdx}
                  onChange={(e) => {
                    setSelectedBankIdx(Number(e.target.value));
                    setAddError('');
                  }}
                  disabled={isSavingWallet}
                >
                  {BANKS.map((bank, idx) => (
                    <option key={`${bank.provider_code}-${bank.name}`} value={idx}>
                      {bank.name} ({bank.type})
                    </option>
                  ))}
                </select>
              </label>

              {isCustomAtm ? (
                <>
                  <label className="fld">
                    Nama ATM / bank
                    <input
                      maxLength={30}
                      placeholder="Contoh: ATM BCA Prioritas"
                      value={customName}
                      onChange={(e) => {
                        setCustomName(e.target.value);
                        if (addError) setAddError('');
                      }}
                      disabled={isSavingWallet}
                      required
                    />
                  </label>

                  <label className="fld">
                    4 digit terakhir kartu (opsional)
                    <input
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="Contoh: 4821"
                      value={cardLast4}
                      onChange={(e) => {
                        setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4));
                        if (addError) setAddError('');
                      }}
                      disabled={isSavingWallet}
                    />
                  </label>

                  <div className="fld">
                    <span>Warna kartu</span>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      {ATM_CARD_COLORS.map((preset) => {
                        const active = cardColor.toLowerCase() === preset.value.toLowerCase();
                        return (
                          <button
                            key={preset.value}
                            type="button"
                            title={preset.label}
                            aria-label={`Warna kartu ${preset.label}`}
                            aria-pressed={active}
                            disabled={isSavingWallet}
                            onClick={() => setCardColor(preset.value)}
                            style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: '99px',
                              background: preset.value,
                              color: preset.lightText ? '#ffffff' : '#2e2150',
                              display: 'grid',
                              placeItems: 'center',
                              border: active ? '2px solid var(--ink)' : '2px solid transparent',
                              boxShadow: active ? '0 0 0 2px var(--lime)' : 'none',
                              transition: 'transform 0.2s',
                            }}
                          >
                            {active && <Icon name="check" />}
                          </button>
                        );
                      })}

                      <label
                        title="Pilih warna kustom"
                        style={{
                          width: '32px',
                          height: '32px',
                          borderRadius: '99px',
                          overflow: 'hidden',
                          border: '2px solid var(--gh)',
                          cursor: 'pointer',
                          display: 'grid',
                          placeItems: 'center',
                          background: 'var(--gh)',
                        }}
                      >
                        <input
                          type="color"
                          aria-label="Warna kartu kustom"
                          value={cardColor}
                          disabled={isSavingWallet}
                          onChange={(e) => setCardColor(e.target.value)}
                          style={{
                            width: '44px',
                            height: '44px',
                            padding: 0,
                            border: 0,
                            background: 'transparent',
                            cursor: 'pointer',
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  <label className="fld">
                    Catatan (opsional)
                    <input
                      maxLength={60}
                      placeholder="Contoh: Kartu debit rekening gaji"
                      value={customNote}
                      onChange={(e) => setCustomNote(e.target.value)}
                      disabled={isSavingWallet}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="fld">
                    Nama tampilan (opsional)
                    <input
                      maxLength={30}
                      placeholder={
                        selectedBank.provider_code === 'KROM'
                          ? 'Contoh: Krom Tabungan'
                          : 'Contoh: BNI gaji'
                      }
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      disabled={isSavingWallet}
                    />
                  </label>

                  <label className="fld">
                    Catatan (opsional)
                    <input
                      maxLength={60}
                      placeholder={
                        selectedBank.type === 'Bank'
                          ? 'Contoh: Rekening tabungan utama'
                          : 'Contoh: Dompet harian'
                      }
                      value={customNote}
                      onChange={(e) => setCustomNote(e.target.value)}
                      disabled={isSavingWallet}
                    />
                  </label>
                </>
              )}

              <label className="fld">
                Saldo awal
                <input
                  inputMode="numeric"
                  placeholder="Rp 0"
                  value={initialBalanceStr}
                  disabled={isSavingWallet}
                  onChange={(e) => {
                    const n = num(e.target.value);
                    setInitialBalanceStr(n ? n.toLocaleString('id-ID') : '');
                  }}
                />
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  cursor: 'pointer',
                  fontSize: '14px',
                  fontWeight: 700,
                  color: 'var(--ink)',
                  padding: '4px 2px',
                }}
              >
                <input
                  type="checkbox"
                  checked={isPriority}
                  disabled={isSavingWallet}
                  onChange={(e) => setIsPriority(e.target.checked)}
                  style={{ width: '18px', height: '18px', accentColor: 'var(--bar)' }}
                />
                Jadikan dompet prioritas
              </label>

              {addError && <p className="er">{addError}</p>}

              <div className="mact">
                <button
                  type="button"
                  className="chip"
                  onClick={closeAddModal}
                  disabled={isSavingWallet}
                >
                  Batal
                </button>
                <button type="submit" className="btn lime" disabled={isSavingWallet}>
                  {isSavingWallet ? 'Menyimpan...' : 'Simpan dompet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL TRANSFER ANTAR AKUN */}
      {showTransferModal && (
        <div className="md" onClick={() => setShowTransferModal(false)}>
          <div className="mb" onClick={(e) => e.stopPropagation()}>
            <h3>Transfer antar akun</h3>
            <form onSubmit={handleExecuteTransfer} className="fm" style={{ gap: '14px' }}>
              <label className="fld">
                Dari
                <select
                  value={transferFromId}
                  onChange={(e) => setTransferFromId(e.target.value)}
                >
                  {accounts.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({rp(getAccountBalance(w.id))})
                    </option>
                  ))}
                </select>
              </label>

              <label className="fld">
                Ke
                <select
                  value={transferToId}
                  onChange={(e) => setTransferToId(e.target.value)}
                >
                  {accounts.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="fld">
                Nominal
                <input
                  inputMode="numeric"
                  placeholder="Rp 0"
                  value={transferAmountStr}
                  onChange={(e) => {
                    const n = num(e.target.value);
                    setTransferAmountStr(n ? n.toLocaleString('id-ID') : '');
                  }}
                />
              </label>

              {transferError && <p className="er">{transferError}</p>}

              <div className="mact">
                <button
                  type="button"
                  className="chip"
                  onClick={() => setShowTransferModal(false)}
                >
                  Batal
                </button>
                <button type="submit" className="btn lime">
                  Transfer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
