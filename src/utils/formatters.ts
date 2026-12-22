// DUITKU - Helper formatters & CSV Exporter

import { CI, MONTH_NAMES } from './constants';
import { Account, Transaction } from '../types';

export const rp = (n: number): string => {
  const safe = Number(n);
  return 'Rp ' + Math.round(Number.isFinite(safe) ? safe : 0).toLocaleString('id-ID');
};

export const num = (s: string | number): number => {
  if (typeof s === 'number') return Number.isFinite(s) ? s : 0;
  return parseInt(String(s ?? '').replace(/\D/g, ''), 10) || 0;
};

export const ini = (n: string): string => {
  const clean = String(n ?? '').trim();
  if (!clean) return '?';
  return (
    clean
      .split(/\s+/)
      .filter(Boolean)
      .map((x) => x[0] || '')
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?'
  );
};

export const catIc = (name: string): string => {
  return CI[String(name ?? '')] || 'tag';
};

export const wIcon = (type: string): string => {
  return type === 'Bank' ? 'bank' : type === 'ATM' ? 'card' : type === 'E-Wallet' ? 'phone' : 'cash';
};

export const esc = (s: string): string => {
  return String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
};

export const dlong = (dayOrIso: number | string): string => {
  if (typeof dayOrIso === 'number') {
    return new Date(2026, 10, dayOrIso).toLocaleDateString('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
    });
  }
  const raw = String(dayOrIso ?? '').trim();
  if (!raw) return '-';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`) : new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
};

export const dshort = (day: number): string => {
  return ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'][new Date(2026, 10, day).getDay()];
};

export const fmtDue = (isoDate?: string | null): string => {
  const clean = String(isoDate ?? '').trim();
  if (
    !clean ||
    clean === '-' ||
    clean === 'null' ||
    clean === 'undefined' ||
    clean === '0000-00-00' ||
    clean.startsWith('0000-00-00')
  ) {
    return 'Tanpa jatuh tempo';
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) {
    const d = new Date(`${clean.slice(0, 10)}T00:00:00`);
    if (Number.isNaN(d.getTime())) return 'Tanpa jatuh tempo';
    return `${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
  }
  return clean;
};

// Export transactions to CSV
export function exportTransactionsToCSV(transactions: Transaction[], accounts: Account[]) {
  const getWalletName = (id?: string) => (id ? accounts.find((a) => a.id === id)?.name || id : '-');

  const headers = ['ID', 'Tanggal', 'Waktu', 'Keterangan', 'Kategori', 'Tipe', 'Nominal (IDR)', 'Dompet/Akun'];
  const rows = transactions.map((t) => [
    t.id || '',
    t.date || '',
    t.time || '12:00',
    `"${String(t.title ?? '').replace(/"/g, '""')}"`,
    `"${String(t.category_name ?? 'Lainnya').replace(/"/g, '""')}"`,
    t.type === 'in' ? 'Pemasukan' : 'Pengeluaran',
    Number(t.amount) || 0,
    `"${String(getWalletName(t.account_id || t.wallet_id)).replace(/"/g, '""')}"`,
  ]);

  const csvContent = [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `DUITKU_Laporan_Transaksi_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
