import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Debt,
  DebtType,
  Account,
  DebtPayment,
  UpdateDebtInput,
  DuplicateDebtOverrides,
} from '../../types';
import { Icon } from '../Icon';
import { MONTH_NAMES, FULL_MONTH_NAMES } from '../../utils/constants';
import { rp, num, fmtDue } from '../../utils/formatters';

interface DebtsViewProps {
  debts: Debt[];
  debtPayments: DebtPayment[];
  accounts: Account[];
  onToggleDebt: (debtId: string) => Promise<void> | void;
  onAddDebt: (debt: {
    person: string;
    note: string;
    amount: number;
    type: DebtType;
    due_date: string;
    period_month?: string | null;
  }) => Promise<void> | void;
  onUpdateDebt: (debtId: string, payload: UpdateDebtInput) => Promise<void> | void;
  onDuplicateDebt: (
    debtId: string,
    overrides: DuplicateDebtOverrides
  ) => Promise<void> | void;
  onDeleteDebt: (debtId: string) => Promise<void> | void;
  onRecordPayment: (params: {
    debtId: string;
    accountId: string;
    amount: number;
    note?: string;
  }) => Promise<void> | void;
  onRefreshWallets?: () => Promise<void>;
}

interface ActionMenuState {
  debt: Debt;
  mode: 'floating' | 'sheet';
  x: number;
  y: number;
}

const LONG_PRESS_MS = 3000;
const MOVE_CANCEL_THRESHOLD_PX = 10;

const getWalletDisplayBalance = (w: Account, transactionsFallback?: number): number => {
  const raw = w.current_balance ?? w.balance;
  if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  if (transactionsFallback !== undefined && Number.isFinite(transactionsFallback)) {
    return transactionsFallback;
  }
  return Number(w.initial_balance) || 0;
};

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function addMonthsToYearMonth(ym: string, offset: number): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) {
    return getCurrentYearMonth();
  }
  const year = Number(ym.slice(0, 4));
  const monthIdx = Number(ym.slice(5, 7)) - 1;
  const target = new Date(year, monthIdx + offset, 1);
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
}

function shiftDueDateToMonth(originalDueDate: string, targetMonth: string): string {
  if (!originalDueDate || !/^\d{4}-\d{2}-\d{2}$/.test(originalDueDate)) return '';
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) return originalDueDate;
  const year = Number(targetMonth.slice(0, 4));
  const monthNum = Number(targetMonth.slice(5, 7));
  const origDay = Number(originalDueDate.slice(8, 10));
  const maxDays = new Date(year, monthNum, 0).getDate();
  const safeDay = Math.min(Math.max(1, origDay), maxDays);
  return `${targetMonth}-${String(safeDay).padStart(2, '0')}`;
}

function getDebtPeriodMonth(debt: Debt): string {
  if (debt.period_month && /^\d{4}-\d{2}/.test(debt.period_month)) {
    return debt.period_month.slice(0, 7);
  }
  if (debt.due_date && /^\d{4}-\d{2}-\d{2}/.test(debt.due_date)) {
    return debt.due_date.slice(0, 7);
  }
  if (debt.created_at && /^\d{4}-\d{2}/.test(debt.created_at)) {
    return debt.created_at.slice(0, 7);
  }
  return 'unscheduled';
}

function formatMonthShort(ym: string): string {
  if (ym === 'unscheduled' || !/^\d{4}-\d{2}$/.test(ym)) return 'Tanpa Bulan';
  const year = ym.slice(0, 4);
  const monthIdx = Number(ym.slice(5, 7)) - 1;
  const label = MONTH_NAMES[monthIdx] || ym.slice(5, 7);
  return `${label} ${year}`;
}

function formatMonthFull(ym: string): string {
  if (ym === 'unscheduled' || !/^\d{4}-\d{2}$/.test(ym)) return 'Tanpa Bulan';
  const year = ym.slice(0, 4);
  const monthIdx = Number(ym.slice(5, 7)) - 1;
  const label = FULL_MONTH_NAMES[monthIdx] || ym.slice(5, 7);
  return `${label} ${year}`;
}

export const DebtsView: React.FC<DebtsViewProps> = ({
  debts,
  debtPayments,
  accounts,
  onToggleDebt,
  onAddDebt,
  onUpdateDebt,
  onDuplicateDebt,
  onDeleteDebt,
  onRecordPayment,
  onRefreshWallets,
}) => {
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedDebtForPayment, setSelectedDebtForPayment] = useState<Debt | null>(null);

  // Gesture action menu state
  const [holdingDebtId, setHoldingDebtId] = useState<string | null>(null);
  const [actionMenu, setActionMenu] = useState<ActionMenuState | null>(null);

  // Edit modal state
  const [editingDebt, setEditingDebt] = useState<Debt | null>(null);
  const [editType, setEditType] = useState<DebtType>('utang');
  const [editPerson, setEditPerson] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editAmountStr, setEditAmountStr] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editPeriodMonth, setEditPeriodMonth] = useState('');
  const [isEditPeriodManual, setIsEditPeriodManual] = useState(false);
  const [editError, setEditError] = useState('');
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  // Duplicate modal state
  const [duplicatingDebt, setDuplicatingDebt] = useState<Debt | null>(null);
  const [dupPeriodMonth, setDupPeriodMonth] = useState(() => getCurrentYearMonth());
  const [dupDueDate, setDupDueDate] = useState('');
  const [dupNote, setDupNote] = useState('');
  const [dupError, setDupError] = useState('');
  const [isSubmittingDup, setIsSubmittingDup] = useState(false);

  // Delete confirmation modal state
  const [deletingDebt, setDeletingDebt] = useState<Debt | null>(null);
  const [isSubmittingDelete, setIsSubmittingDelete] = useState(false);

  // Form states for Add Debt
  const [addType, setAddType] = useState<DebtType>('utang');
  const [person, setPerson] = useState('');
  const [note, setNote] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [dueDateIso, setDueDateIso] = useState('');
  const [addPeriodMonth, setAddPeriodMonth] = useState(() => getCurrentYearMonth());
  const [isAddPeriodManual, setIsAddPeriodManual] = useState(false);
  const [addError, setAddError] = useState('');
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  // Form states for Installment / Cicilan Payment
  const [paymentAmountStr, setPaymentAmountStr] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState(accounts[0]?.id || '');
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [isRefreshingWallets, setIsRefreshingWallets] = useState(false);

  // Guard against double-clicks when toggling paid status
  const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
  const togglingRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);

  // Long-press gesture refs
  const holdTimerRef = useRef<number | null>(null);
  const holdStartPosRef = useRef<{ x: number; y: number; debtId: string } | null>(null);
  const suppressNextClickIdRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!actionMenu) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActionMenu(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [actionMenu]);

  useEffect(() => {
    if ((!paymentAccountId || !accounts.some((a) => a.id === paymentAccountId)) && accounts.length > 0) {
      setPaymentAccountId(accounts[0].id);
    }
  }, [accounts, paymentAccountId]);

  useEffect(() => {
    if (!selectedDebtForPayment || !onRefreshWallets) return;
    let active = true;
    setIsRefreshingWallets(true);
    Promise.resolve(onRefreshWallets())
      .catch(() => {})
      .finally(() => {
        if (active && isMountedRef.current) {
          setIsRefreshingWallets(false);
        }
      });
    return () => {
      active = false;
    };
  }, [selectedDebtForPayment?.id, onRefreshWallets]);

  // Perhitungan sisa utang/piutang dengan memperhitungkan riwayat cicilan
  const paymentsByDebt = useMemo(() => {
    const map = new Map<string, DebtPayment[]>();
    for (const p of debtPayments) {
      const list = map.get(p.debt_id) || [];
      list.push(p);
      map.set(p.debt_id, list);
    }
    return map;
  }, [debtPayments]);

  const getRemainingAmount = (debt: Debt) => {
    const payments = paymentsByDebt.get(debt.id) || [];
    const sumPaid = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
    return Math.max(0, (Number(debt.amount) || 0) - sumPaid);
  };

  // Ringkasan per bulan untuk filter chip & pengelompokan
  const monthSummaries = useMemo(() => {
    const groups = new Map<
      string,
      { month: string; count: number; remainingTotal: number; nominalTotal: number }
    >();

    for (const d of debts) {
      const key = getDebtPeriodMonth(d);
      const current = groups.get(key) || {
        month: key,
        count: 0,
        remainingTotal: 0,
        nominalTotal: 0,
      };
      current.count += 1;
      current.nominalTotal += Number(d.amount) || 0;
      if (!d.is_paid) {
        current.remainingTotal += getRemainingAmount(d);
      }
      groups.set(key, current);
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (a.month === 'unscheduled') return 1;
      if (b.month === 'unscheduled') return -1;
      return a.month.localeCompare(b.month);
    });
  }, [debts, paymentsByDebt]);

  useEffect(() => {
    if (selectedMonth !== 'all' && !monthSummaries.some((m) => m.month === selectedMonth)) {
      setSelectedMonth('all');
    }
  }, [selectedMonth, monthSummaries]);

  const filteredDebts = useMemo(() => {
    if (selectedMonth === 'all') return debts;
    return debts.filter((d) => getDebtPeriodMonth(d) === selectedMonth);
  }, [debts, selectedMonth]);

  const allRemainingTotal = useMemo(
    () => debts.filter((d) => !d.is_paid).reduce((s, d) => s + getRemainingAmount(d), 0),
    [debts, paymentsByDebt]
  );

  const utangTotal = filteredDebts
    .filter((d) => d.type === 'utang' && !d.is_paid)
    .reduce((s, d) => s + getRemainingAmount(d), 0);

  const piutangTotal = filteredDebts
    .filter((d) => d.type === 'piutang' && !d.is_paid)
    .reduce((s, d) => s + getRemainingAmount(d), 0);

  const netPosition = piutangTotal - utangTotal;

  const clearHoldGesture = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartPosRef.current = null;
    setHoldingDebtId(null);
  };

  const openActionMenuForDebt = (
    debt: Debt,
    trigger: 'context' | 'longpress',
    clientX = 0,
    clientY = 0
  ) => {
    const isDesktopFloating =
      trigger === 'context' && typeof window !== 'undefined' && window.innerWidth >= 768;

    let clampedX = clientX;
    let clampedY = clientY;
    if (isDesktopFloating && typeof window !== 'undefined') {
      clampedX = Math.max(12, Math.min(clientX, window.innerWidth - 284));
      clampedY = Math.max(12, Math.min(clientY, window.innerHeight - 330));
    }

    if (
      trigger === 'longpress' &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      try {
        navigator.vibrate(25);
      } catch {
        // Abaikan jika browser memblokir getaran
      }
    }

    setActionMenu({
      debt,
      mode: isDesktopFloating ? 'floating' : 'sheet',
      x: clampedX,
      y: clampedY,
    });
  };

  const openEditModal = (debt: Debt) => {
    const resolvedDue = debt.due_date ? debt.due_date.slice(0, 10) : '';
    const resolvedPeriod =
      debt.period_month && /^\d{4}-\d{2}/.test(debt.period_month)
        ? debt.period_month.slice(0, 7)
        : resolvedDue
        ? resolvedDue.slice(0, 7)
        : getCurrentYearMonth();

    const differsFromDue = Boolean(
      resolvedDue && resolvedPeriod && resolvedDue.slice(0, 7) !== resolvedPeriod
    );

    setEditingDebt(debt);
    setEditType(debt.type);
    setEditPerson(debt.person || '');
    setEditNote(debt.note === 'Tanpa keterangan' ? '' : debt.note || '');
    setEditAmountStr(debt.amount ? Number(debt.amount).toLocaleString('id-ID') : '');
    setEditDueDate(resolvedDue);
    setEditPeriodMonth(resolvedPeriod);
    setIsEditPeriodManual(differsFromDue);
    setEditError('');
  };

  const openDuplicateModal = (debt: Debt) => {
    const currentYm = getCurrentYearMonth();
    const baseDue = debt.due_date ? debt.due_date.slice(0, 10) : '';
    setDuplicatingDebt(debt);
    setDupPeriodMonth(currentYm);
    setDupDueDate(shiftDueDateToMonth(baseDue, currentYm));
    setDupNote(debt.note || '');
    setDupError('');
  };

  const handleToggleChecklist = async (debtId: string) => {
    if (togglingRef.current.has(debtId)) return;
    togglingRef.current.add(debtId);
    setTogglingIds((prev) => ({ ...prev, [debtId]: true }));
    try {
      await onToggleDebt(debtId);
    } finally {
      togglingRef.current.delete(debtId);
      if (isMountedRef.current) {
        setTogglingIds((prev) => {
          const next = { ...prev };
          delete next[debtId];
          return next;
        });
      }
    }
  };

  const handleOpenAddModal = () => {
    setAddError('');
    setDueDateIso('');
    const defaultPeriod =
      selectedMonth !== 'all' && selectedMonth !== 'unscheduled'
        ? selectedMonth
        : getCurrentYearMonth();
    setAddPeriodMonth(defaultPeriod);
    setIsAddPeriodManual(false);
    setShowAddModal(true);
  };

  const handleSaveDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingAdd) return;
    setAddError('');
    if (!person.trim()) {
      setAddError('Isi nama orang.');
      return;
    }
    const amt = num(amountStr);
    if (!amt) {
      setAddError('Isi nominal.');
      return;
    }

    const cleanDue = dueDateIso ? dueDateIso.slice(0, 10) : '';
    const resolvedPeriod =
      addPeriodMonth && /^\d{4}-\d{2}$/.test(addPeriodMonth)
        ? addPeriodMonth
        : cleanDue
        ? cleanDue.slice(0, 7)
        : null;

    setIsSubmittingAdd(true);
    try {
      await onAddDebt({
        person: person.trim(),
        note: note.trim() || 'Tanpa keterangan',
        amount: amt,
        type: addType,
        due_date: cleanDue,
        period_month: resolvedPeriod,
      });

      if (isMountedRef.current) {
        setShowAddModal(false);
        setPerson('');
        setNote('');
        setAmountStr('');
        setDueDateIso('');
        setIsAddPeriodManual(false);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setAddError(err?.message || 'Gagal mencatat utang/piutang.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmittingAdd(false);
      }
    }
  };

  const handleSaveEditDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDebt || isSubmittingEdit) return;
    setEditError('');

    if (!editPerson.trim()) {
      setEditError('Isi nama pihak.');
      return;
    }
    const amt = num(editAmountStr);
    if (!amt) {
      setEditError('Isi nominal.');
      return;
    }

    const cleanDue = editDueDate ? editDueDate.slice(0, 10) : '';
    const cleanPeriod =
      editPeriodMonth && /^\d{4}-\d{2}$/.test(editPeriodMonth)
        ? editPeriodMonth
        : cleanDue
        ? cleanDue.slice(0, 7)
        : null;

    setIsSubmittingEdit(true);
    try {
      await onUpdateDebt(editingDebt.id, {
        person: editPerson.trim(),
        note: editNote.trim() || 'Tanpa keterangan',
        amount: amt,
        type: editType,
        due_date: cleanDue || null,
        period_month: cleanPeriod,
      });
      if (isMountedRef.current) {
        setEditingDebt(null);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setEditError(err?.message || 'Gagal memperbarui catatan utang.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmittingEdit(false);
      }
    }
  };

  const handleExecuteDuplicate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!duplicatingDebt || isSubmittingDup) return;
    setDupError('');

    if (!dupPeriodMonth || !/^\d{4}-\d{2}$/.test(dupPeriodMonth)) {
      setDupError('Pilih bulan tujuan yang valid.');
      return;
    }

    setIsSubmittingDup(true);
    try {
      await onDuplicateDebt(duplicatingDebt.id, {
        period_month: dupPeriodMonth,
        due_date: dupDueDate ? dupDueDate.slice(0, 10) : null,
        note: dupNote.trim() || duplicatingDebt.note || 'Tanpa keterangan',
      });
      if (isMountedRef.current) {
        setDuplicatingDebt(null);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setDupError(err?.message || 'Gagal menyalin catatan.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmittingDup(false);
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingDebt || isSubmittingDelete) return;
    setIsSubmittingDelete(true);
    try {
      await onDeleteDebt(deletingDebt.id);
      if (isMountedRef.current) {
        setDeletingDebt(null);
      }
    } catch {
      // Toast error ditangani oleh App.tsx
    } finally {
      if (isMountedRef.current) {
        setIsSubmittingDelete(false);
      }
    }
  };

  const handleExecutePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingPayment) return;
    setPaymentError('');
    if (!selectedDebtForPayment) return;

    const amt = num(paymentAmountStr);
    if (!amt) {
      setPaymentError('Isi nominal pembayaran.');
      return;
    }

    if (!paymentAccountId) {
      setPaymentError('Pilih dompet pembayaran.');
      return;
    }

    const remaining = getRemainingAmount(selectedDebtForPayment);
    if (amt > remaining) {
      setPaymentError(`Nominal melebihi sisa kewajiban (${rp(remaining)}).`);
      return;
    }

    setIsSubmittingPayment(true);
    try {
      await onRecordPayment({
        debtId: selectedDebtForPayment.id,
        accountId: paymentAccountId,
        amount: amt,
        note: paymentNote.trim() || 'Cicilan',
      });

      if (isMountedRef.current) {
        setSelectedDebtForPayment(null);
        setPaymentAmountStr('');
        setPaymentNote('');
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setPaymentError(err?.message || 'Gagal mencatat cicilan.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSubmittingPayment(false);
      }
    }
  };

  const renderActionButtons = (debt: Debt, buttonClassName: string) => {
    const remaining = getRemainingAmount(debt);
    return (
      <>
        <button
          type="button"
          className={buttonClassName}
          onClick={() => {
            setActionMenu(null);
            openEditModal(debt);
          }}
        >
          <Icon name="edit" />
          Edit catatan
        </button>

        <button
          type="button"
          className={buttonClassName}
          onClick={() => {
            setActionMenu(null);
            openDuplicateModal(debt);
          }}
        >
          <Icon name="copy" />
          Salin ke bulan lain
        </button>

        <button
          type="button"
          className={buttonClassName}
          onClick={() => {
            setActionMenu(null);
            void handleToggleChecklist(debt.id);
          }}
        >
          <Icon name="check" />
          {debt.is_paid ? 'Tandai belum lunas' : 'Tandai lunas'}
        </button>

        {!debt.is_paid && (
          <button
            type="button"
            className={buttonClassName}
            onClick={() => {
              setActionMenu(null);
              setPaymentError('');
              setSelectedDebtForPayment(debt);
              setPaymentAmountStr(remaining ? remaining.toLocaleString('id-ID') : '');
            }}
          >
            <Icon name="coins" />
            Bayar / Cicil
          </button>
        )}

        <button
          type="button"
          className={`${buttonClassName} neg`}
          onClick={() => {
            setActionMenu(null);
            setDeletingDebt(debt);
          }}
        >
          <Icon name="trash" />
          Hapus catatan
        </button>
      </>
    );
  };

  const renderSection = (type: DebtType, title: string) => {
    const list = filteredDebts.filter((d) => d.type === type);
    const sumRemaining = list
      .filter((d) => !d.is_paid)
      .reduce((s, d) => s + getRemainingAmount(d), 0);

    // Kelompokkan per bulan (YYYY-MM)
    const monthGroupsMap = new Map<string, Debt[]>();
    for (const item of list) {
      const mKey = getDebtPeriodMonth(item);
      const bucket = monthGroupsMap.get(mKey) || [];
      bucket.push(item);
      monthGroupsMap.set(mKey, bucket);
    }

    const monthGroups = Array.from(monthGroupsMap.entries())
      .sort(([a], [b]) => {
        if (a === 'unscheduled') return 1;
        if (b === 'unscheduled') return -1;
        return a.localeCompare(b);
      })
      .map(([monthKey, items]) => {
        const groupRemaining = items
          .filter((d) => !d.is_paid)
          .reduce((s, d) => s + getRemainingAmount(d), 0);
        const groupTotal = items.reduce((s, d) => s + (Number(d.amount) || 0), 0);
        return { monthKey, items, groupRemaining, groupTotal };
      });

    return (
      <div className="card rv">
        <div className="ch">
          <h3>{title}</h3>
          <span>Sisa {rp(sumRemaining)}</span>
        </div>

        {monthGroups.length > 0 ? (
          monthGroups.map((group) => (
            <div key={group.monthKey} style={{ marginBottom: '6px' }}>
              <div
                className="dg"
                style={{ justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}
              >
                <span>
                  {formatMonthFull(group.monthKey)} · {group.items.length} item
                </span>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {group.groupRemaining > 0
                    ? `${formatMonthFull(group.monthKey)} · ${rp(group.groupRemaining)}`
                    : rp(group.groupTotal)}
                </span>
              </div>

              {group.items.map((d) => {
                const remaining = getRemainingAmount(d);
                const payments = paymentsByDebt.get(d.id) || [];
                const isPartial = payments.length > 0 && !d.is_paid;
                const isToggling = Boolean(togglingIds[d.id]);
                const isHolding = holdingDebtId === d.id;
                const dueLabel = fmtDue(d.due_date);
                const dueDisplay =
                  dueLabel === 'Tanpa jatuh tempo' ? dueLabel : `Jatuh tempo ${dueLabel}`;

                return (
                  <div
                    key={d.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={d.is_paid}
                    aria-busy={isToggling}
                    className={`chk debt-card-gesture cursor-pointer ${d.is_paid ? 'd' : ''}`}
                    style={{
                      cursor: isToggling ? 'wait' : 'pointer',
                      opacity: isToggling ? 0.72 : undefined,
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      clearHoldGesture();
                      openActionMenuForDebt(d, 'context', e.clientX, e.clientY);
                    }}
                    onPointerDown={(e) => {
                      if (e.pointerType === 'mouse' && e.button !== 0) return;
                      if ((e.target as HTMLElement)?.closest('button')) return;

                      clearHoldGesture();
                      const startX = e.clientX;
                      const startY = e.clientY;
                      holdStartPosRef.current = { x: startX, y: startY, debtId: d.id };
                      setHoldingDebtId(d.id);

                      holdTimerRef.current = window.setTimeout(() => {
                        holdTimerRef.current = null;
                        holdStartPosRef.current = null;
                        suppressNextClickIdRef.current = d.id;
                        setHoldingDebtId(null);
                        openActionMenuForDebt(d, 'longpress', startX, startY);
                      }, LONG_PRESS_MS);
                    }}
                    onPointerMove={(e) => {
                      const start = holdStartPosRef.current;
                      if (!start || start.debtId !== d.id) return;
                      const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
                      if (dist > MOVE_CANCEL_THRESHOLD_PX) {
                        clearHoldGesture();
                      }
                    }}
                    onPointerUp={clearHoldGesture}
                    onPointerCancel={clearHoldGesture}
                    onClick={() => {
                      if (suppressNextClickIdRef.current === d.id) {
                        suppressNextClickIdRef.current = null;
                        return;
                      }
                      void handleToggleChecklist(d.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        void handleToggleChecklist(d.id);
                      } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                        e.preventDefault();
                        openActionMenuForDebt(d, 'longpress');
                      }
                    }}
                  >
                    <span className="o" aria-hidden="true">
                      {d.is_paid && <Icon name="check" />}
                    </span>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <b>
                          {d.person} · {d.note}
                        </b>
                        {isPartial && <em className="bdg lm">Dicicil ({payments.length}x)</em>}
                      </div>
                      <small>
                        {d.is_paid
                          ? 'Lunas'
                          : `${dueDisplay}${isPartial ? ` · Sisa: ${rp(remaining)}` : ''}`}
                      </small>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <span className="ca">{rp(d.amount)}</span>
                      {!d.is_paid && (
                        <button
                          type="button"
                          className="btn ghost"
                          style={{ padding: '6px 12px', fontSize: '12px', borderRadius: '99px' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPaymentError('');
                            setSelectedDebtForPayment(d);
                            setPaymentAmountStr(remaining ? remaining.toLocaleString('id-ID') : '');
                          }}
                        >
                          Bayar / Cicil
                        </button>
                      )}
                    </div>

                    {isHolding && <span className="debt-hold-bar" aria-hidden="true" />}
                  </div>
                );
              })}
            </div>
          ))
        ) : (
          <div className="empty">
            {selectedMonth !== 'all' ? (
              <div style={{ display: 'grid', gap: '10px', justifyItems: 'center' }}>
                <span>Tidak ada catatan pada bulan {formatMonthFull(selectedMonth)}.</span>
                <button
                  type="button"
                  className="chip"
                  onClick={() => setSelectedMonth('all')}
                >
                  Lihat Semua Bulan
                </button>
              </div>
            ) : (
              'Belum ada catatan.'
            )}
          </div>
        )}
      </div>
    );
  };

  const currentYm = getCurrentYearMonth();
  const nextYm = addMonthsToYearMonth(currentYm, 1);

  return (
    <div>
      <div className="ph rv">
        <div>
          <h1>Utang-Piutang</h1>
          <p>Tandai yang sudah lunas, sisanya tetap terpantau</p>
        </div>
        <div className="pr">
          <button type="button" className="btn lime" onClick={handleOpenAddModal}>
            <Icon name="plus" />
            Catat baru
          </button>
        </div>
      </div>

      {/* MONTH FILTER CHIPS */}
      {monthSummaries.length > 0 && (
        <div className="chips sc rv mb-4" role="tablist" aria-label="Filter bulan utang-piutang">
          <button
            type="button"
            className={`chip ${selectedMonth === 'all' ? 'on' : ''}`}
            onClick={() => setSelectedMonth('all')}
          >
            <span>Semua Bulan</span>
            <span className="n" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {rp(allRemainingTotal)}
            </span>
          </button>

          {monthSummaries.map((m) => (
            <button
              key={m.month}
              type="button"
              className={`chip ${selectedMonth === m.month ? 'on' : ''}`}
              onClick={() => setSelectedMonth(m.month)}
            >
              <span>{formatMonthShort(m.month)}</span>
              <span className="n" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {m.remainingTotal > 0 ? rp(m.remainingTotal) : 'Lunas'}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* SUMMARY */}
      <div className="sum rv">
        <div>
          <small>
            {selectedMonth === 'all' ? 'Utang saya' : `Utang · ${formatMonthShort(selectedMonth)}`}
          </small>
          <b style={{ color: 'var(--neg)' }}>{rp(utangTotal)}</b>
        </div>
        <div>
          <small>
            {selectedMonth === 'all'
              ? 'Piutang saya'
              : `Piutang · ${formatMonthShort(selectedMonth)}`}
          </small>
          <b style={{ color: 'var(--in)' }}>{rp(piutangTotal)}</b>
        </div>
        <div className="acc">
          <small>Posisi bersih</small>
          <b>{rp(netPosition)}</b>
        </div>
      </div>

      {/* TWO COLUMNS: UTANG & PIUTANG */}
      <div className="two">
        {renderSection('utang', 'Utang saya')}
        {renderSection('piutang', 'Piutang saya')}
      </div>

      {/* CONTEXT MENU / ACTION SHEET */}
      {actionMenu && actionMenu.mode === 'floating' && (
        <div
          className="fixed inset-0 z-50"
          onClick={() => setActionMenu(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setActionMenu(null);
          }}
        >
          <div
            className="debt-ctx"
            style={{ left: `${actionMenu.x}px`, top: `${actionMenu.y}px` }}
            role="menu"
            aria-label="Menu aksi catatan utang"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="debt-ctx-head">
              <div style={{ fontSize: '13.5px', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {actionMenu.debt.person} · {actionMenu.debt.note}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--mut)', fontWeight: 600 }}>
                {actionMenu.debt.type === 'utang' ? 'Utang' : 'Piutang'} · {rp(actionMenu.debt.amount)}
              </div>
            </div>
            {renderActionButtons(actionMenu.debt, 'debt-ctx-btn')}
          </div>
        </div>
      )}

      {actionMenu && actionMenu.mode === 'sheet' && (
        <div className="md" onClick={() => setActionMenu(null)}>
          <div
            className="mb max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 style={{ fontSize: '19px' }}>
                {actionMenu.debt.person} · {actionMenu.debt.note}
              </h3>
              <p className="sub" style={{ marginTop: '4px' }}>
                {actionMenu.debt.type === 'utang' ? 'Utang saya' : 'Piutang saya'} ·{' '}
                {rp(actionMenu.debt.amount)} ·{' '}
                {formatMonthFull(getDebtPeriodMonth(actionMenu.debt))}
              </p>
            </div>
            <div className="stk">{renderActionButtons(actionMenu.debt, 'mrow')}</div>
            <div className="mact">
              <button type="button" className="chip" onClick={() => setActionMenu(null)}>
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CATAT UTANG/PIUTANG BARU */}
      {showAddModal && (
        <div className="md" onClick={() => !isSubmittingAdd && setShowAddModal(false)}>
          <div
            className="mb max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Catat utang atau piutang</h3>
            <div
              className="seg full"
              id="dk"
              style={{
                // @ts-ignore
                '--n': 2,
                '--p': addType === 'piutang' ? 1 : 0,
              }}
            >
              <i />
              <button
                type="button"
                className={addType === 'utang' ? 'on' : ''}
                onClick={() => setAddType('utang')}
                disabled={isSubmittingAdd}
              >
                Utang saya
              </button>
              <button
                type="button"
                className={addType === 'piutang' ? 'on' : ''}
                onClick={() => setAddType('piutang')}
                disabled={isSubmittingAdd}
              >
                Piutang
              </button>
            </div>

            <form onSubmit={handleSaveDebt} className="fm" style={{ gap: '14px', marginTop: '10px' }}>
              <label className="fld">
                Nama orang
                <input
                  maxLength={30}
                  placeholder="Contoh: Bayu"
                  value={person}
                  onChange={(e) => setPerson(e.target.value)}
                  disabled={isSubmittingAdd}
                />
              </label>

              <label className="fld">
                Keterangan
                <input
                  maxLength={40}
                  placeholder="Contoh: Pinjam makan malam"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={isSubmittingAdd}
                />
              </label>

              <label className="fld">
                Nominal
                <input
                  inputMode="numeric"
                  placeholder="Rp 0"
                  value={amountStr}
                  disabled={isSubmittingAdd}
                  onChange={(e) => {
                    const n = num(e.target.value);
                    setAmountStr(n ? n.toLocaleString('id-ID') : '');
                  }}
                />
              </label>

              <label className="fld">
                Jatuh tempo (opsional)
                <input
                  type="date"
                  value={dueDateIso}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDueDateIso(val);
                    if (!isAddPeriodManual && val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
                      setAddPeriodMonth(val.slice(0, 7));
                    }
                  }}
                  disabled={isSubmittingAdd}
                />
              </label>

              <label className="fld">
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <span>Bulan kelompok</span>
                  {isAddPeriodManual && dueDateIso && (
                    <button
                      type="button"
                      className="link"
                      style={{ fontSize: '12px' }}
                      onClick={() => {
                        setIsAddPeriodManual(false);
                        setAddPeriodMonth(dueDateIso.slice(0, 7));
                      }}
                    >
                      Samakan jatuh tempo
                    </button>
                  )}
                </span>
                <input
                  type="month"
                  value={addPeriodMonth}
                  onChange={(e) => {
                    setAddPeriodMonth(e.target.value);
                    setIsAddPeriodManual(true);
                  }}
                  disabled={isSubmittingAdd}
                />
              </label>

              {addError && <p className="er">{addError}</p>}

              <div className="mact">
                <button
                  type="button"
                  className="chip"
                  onClick={() => setShowAddModal(false)}
                  disabled={isSubmittingAdd}
                >
                  Batal
                </button>
                <button type="submit" className="btn lime" disabled={isSubmittingAdd}>
                  {isSubmittingAdd ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL EDIT UTANG/PIUTANG */}
      {editingDebt && (
        <div className="md" onClick={() => !isSubmittingEdit && setEditingDebt(null)}>
          <div
            className="mb max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Edit utang atau piutang</h3>
            <div
              className="seg full"
              style={{
                // @ts-ignore
                '--n': 2,
                '--p': editType === 'piutang' ? 1 : 0,
              }}
            >
              <i />
              <button
                type="button"
                className={editType === 'utang' ? 'on' : ''}
                onClick={() => setEditType('utang')}
                disabled={isSubmittingEdit}
              >
                Utang saya
              </button>
              <button
                type="button"
                className={editType === 'piutang' ? 'on' : ''}
                onClick={() => setEditType('piutang')}
                disabled={isSubmittingEdit}
              >
                Piutang
              </button>
            </div>

            <form
              onSubmit={handleSaveEditDebt}
              className="fm"
              style={{ gap: '14px', marginTop: '10px' }}
            >
              <label className="fld">
                Nama pihak
                <input
                  maxLength={30}
                  placeholder="Contoh: Bayu"
                  value={editPerson}
                  onChange={(e) => setEditPerson(e.target.value)}
                  disabled={isSubmittingEdit}
                />
              </label>

              <label className="fld">
                Catatan / Keterangan
                <input
                  maxLength={40}
                  placeholder="Contoh: Pinjam makan malam"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  disabled={isSubmittingEdit}
                />
              </label>

              <label className="fld">
                Jumlah nominal
                <input
                  inputMode="numeric"
                  placeholder="Rp 0"
                  value={editAmountStr}
                  disabled={isSubmittingEdit}
                  onChange={(e) => {
                    const n = num(e.target.value);
                    setEditAmountStr(n ? n.toLocaleString('id-ID') : '');
                  }}
                />
              </label>

              <label className="fld">
                Tanggal jatuh tempo (opsional)
                <input
                  type="date"
                  value={editDueDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditDueDate(val);
                    if (!isEditPeriodManual && val && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
                      setEditPeriodMonth(val.slice(0, 7));
                    }
                  }}
                  disabled={isSubmittingEdit}
                />
              </label>

              <label className="fld">
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <span>Bulan kelompok</span>
                  {isEditPeriodManual && editDueDate && (
                    <button
                      type="button"
                      className="link"
                      style={{ fontSize: '12px' }}
                      onClick={() => {
                        setIsEditPeriodManual(false);
                        setEditPeriodMonth(editDueDate.slice(0, 7));
                      }}
                    >
                      Samakan jatuh tempo
                    </button>
                  )}
                </span>
                <input
                  type="month"
                  value={editPeriodMonth}
                  onChange={(e) => {
                    setEditPeriodMonth(e.target.value);
                    setIsEditPeriodManual(true);
                  }}
                  disabled={isSubmittingEdit}
                />
              </label>

              {editError && <p className="er">{editError}</p>}

              <div className="mact">
                <button
                  type="button"
                  className="chip"
                  onClick={() => setEditingDebt(null)}
                  disabled={isSubmittingEdit}
                >
                  Batal
                </button>
                <button type="submit" className="btn lime" disabled={isSubmittingEdit}>
                  {isSubmittingEdit ? 'Menyimpan...' : 'Simpan perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL SALIN (DUPLICATE) KE BULAN LAIN */}
      {duplicatingDebt && (
        <div className="md" onClick={() => !isSubmittingDup && setDuplicatingDebt(null)}>
          <div
            className="mb max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Salin catatan</h3>
            <p className="sub">
              {duplicatingDebt.person} · {rp(duplicatingDebt.amount)} (
              {duplicatingDebt.type === 'utang' ? 'Utang' : 'Piutang'})
            </p>

            <div className="chips">
              <button
                type="button"
                className={`chip ${dupPeriodMonth === currentYm ? 'on' : ''}`}
                onClick={() => {
                  setDupPeriodMonth(currentYm);
                  if (duplicatingDebt.due_date) {
                    setDupDueDate(shiftDueDateToMonth(duplicatingDebt.due_date, currentYm));
                  }
                }}
                disabled={isSubmittingDup}
              >
                Bulan ini ({formatMonthShort(currentYm)})
              </button>
              <button
                type="button"
                className={`chip ${dupPeriodMonth === nextYm ? 'on' : ''}`}
                onClick={() => {
                  setDupPeriodMonth(nextYm);
                  if (duplicatingDebt.due_date) {
                    setDupDueDate(shiftDueDateToMonth(duplicatingDebt.due_date, nextYm));
                  }
                }}
                disabled={isSubmittingDup}
              >
                Bulan depan ({formatMonthShort(nextYm)})
              </button>
            </div>

            <form
              onSubmit={handleExecuteDuplicate}
              className="fm"
              style={{ gap: '14px', marginTop: '4px' }}
            >
              <label className="fld">
                Bulan tujuan
                <input
                  type="month"
                  value={dupPeriodMonth}
                  onChange={(e) => {
                    const nextMonth = e.target.value;
                    setDupPeriodMonth(nextMonth);
                    if (duplicatingDebt.due_date && /^\d{4}-\d{2}$/.test(nextMonth)) {
                      setDupDueDate(shiftDueDateToMonth(duplicatingDebt.due_date, nextMonth));
                    }
                  }}
                  disabled={isSubmittingDup}
                />
              </label>

              <label className="fld">
                Jatuh tempo baru (opsional)
                <input
                  type="date"
                  value={dupDueDate}
                  onChange={(e) => setDupDueDate(e.target.value)}
                  disabled={isSubmittingDup}
                />
              </label>

              <label className="fld">
                Catatan
                <input
                  maxLength={40}
                  value={dupNote}
                  onChange={(e) => setDupNote(e.target.value)}
                  disabled={isSubmittingDup}
                />
              </label>

              {dupError && <p className="er">{dupError}</p>}

              <div className="mact">
                <button
                  type="button"
                  className="chip"
                  onClick={() => setDuplicatingDebt(null)}
                  disabled={isSubmittingDup}
                >
                  Batal
                </button>
                <button type="submit" className="btn lime" disabled={isSubmittingDup}>
                  {isSubmittingDup ? 'Menyalin...' : 'Salin catatan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL KONFIRMASI HAPUS */}
      {deletingDebt && (
        <div className="md" onClick={() => !isSubmittingDelete && setDeletingDebt(null)}>
          <div
            className="mb max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Hapus catatan?</h3>
            <p className="sub">
              Catatan <b>{deletingDebt.person}</b> ({deletingDebt.note}) sebesar{' '}
              <b>{rp(deletingDebt.amount)}</b> akan dihapus permanen.
            </p>
            <div className="mact">
              <button
                type="button"
                className="chip"
                onClick={() => setDeletingDebt(null)}
                disabled={isSubmittingDelete}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn neg2"
                onClick={() => void handleConfirmDelete()}
                disabled={isSubmittingDelete}
              >
                {isSubmittingDelete ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL BAYAR SEBAGIAN / CICILAN ATOMIK */}
      {selectedDebtForPayment && (
        <div
          className="md"
          onClick={() => !isSubmittingPayment && setSelectedDebtForPayment(null)}
        >
          <div
            className="mb max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>
              {selectedDebtForPayment.type === 'utang'
                ? 'Bayar Cicilan Utang'
                : 'Terima Cicilan Piutang'}
            </h3>
            <p className="sub">
              {selectedDebtForPayment.person} · Total {rp(selectedDebtForPayment.amount)} · Sisa{' '}
              {rp(getRemainingAmount(selectedDebtForPayment))}
            </p>

            <form
              onSubmit={handleExecutePayment}
              className="fm"
              style={{ gap: '14px', marginTop: '10px' }}
            >
              <label className="fld">
                Nominal pembayaran cicilan
                <input
                  inputMode="numeric"
                  placeholder="Rp 0"
                  value={paymentAmountStr}
                  disabled={isSubmittingPayment}
                  onChange={(e) => {
                    const n = num(e.target.value);
                    setPaymentAmountStr(n ? n.toLocaleString('id-ID') : '');
                  }}
                />
              </label>

              <label className="fld">
                {selectedDebtForPayment.type === 'utang'
                  ? 'Bayar menggunakan dompet'
                  : 'Terima ke dompet'}
                <select
                  value={paymentAccountId}
                  onChange={(e) => setPaymentAccountId(e.target.value)}
                  disabled={isSubmittingPayment || isRefreshingWallets}
                >
                  {accounts.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({rp(getWalletDisplayBalance(w))})
                    </option>
                  ))}
                </select>
              </label>

              <label className="fld">
                Catatan cicilan
                <input
                  placeholder="Contoh: Cicilan ke-1"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  disabled={isSubmittingPayment}
                />
              </label>

              {paymentError && <p className="er">{paymentError}</p>}

              <div className="mact">
                <button
                  type="button"
                  className="chip"
                  onClick={() => setSelectedDebtForPayment(null)}
                  disabled={isSubmittingPayment}
                >
                  Batal
                </button>
                <button type="submit" className="btn lime" disabled={isSubmittingPayment}>
                  {isSubmittingPayment ? 'Memproses...' : 'Catat Transaksi Cicilan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
