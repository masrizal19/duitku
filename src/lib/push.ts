import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import {
  PushNotifications,
  type Token,
  type PushNotificationSchema,
  type ActionPerformed,
} from '@capacitor/push-notifications';
import {
  LocalNotifications,
  type LocalNotificationSchema,
  type ActionPerformed as LocalActionPerformed,
} from '@capacitor/local-notifications';
import { ViewPage } from '../types';
import { dbService } from '../services/db';

export const NOTIFICATION_CHANNELS = {
  TRANSACTIONS: 'transactions',
  DEBTS_BILLS: 'debts_bills',
} as const;

const DEVICE_ID_STORAGE_KEY = 'dk_device_id';
const FCM_TOKEN_STORAGE_KEY = 'dk_fcm_token';
const VALID_ROUTES: ViewPage[] = [
  'dashboard',
  'transaksi',
  'tambah',
  'dompet',
  'utang',
  'laporan',
  'kategori',
  'pengaturan',
];

export type PushPlatform = 'android' | 'ios' | 'web';

export type DataSyncScope = 'debts' | 'transactions' | 'wallets' | 'bills' | 'categories' | 'all';
export type DataSyncSource = 'push' | 'resume' | 'online' | 'poll' | 'mutation';
export type DataSyncListener = (source: DataSyncSource, scopes?: DataSyncScope[]) => void;

const dataSyncListeners = new Set<DataSyncListener>();

export function emitDataSync(
  scopes: DataSyncScope[] = ['all'],
  source: DataSyncSource = 'mutation'
): void {
  dataSyncListeners.forEach((listener) => {
    try {
      listener(source, scopes);
    } catch {
      // Abaikan error pada listener individual
    }
  });
}

export function notifyDataSync(source: DataSyncSource = 'mutation'): void {
  emitDataSync(['all'], source);
}

export function subscribeDataSync(listener: DataSyncListener): () => void {
  dataSyncListeners.add(listener);
  return () => {
    dataSyncListeners.delete(listener);
  };
}

export interface InitPushAndSyncOptions {
  uid: string;
  onDataChanged: (source: DataSyncSource) => void;
  onNavigate?: (page: ViewPage) => void;
  pollIntervalMs?: number;
}

export function getDevicePlatform(): PushPlatform {
  const platform = Capacitor.getPlatform();
  if (platform === 'android') return 'android';
  if (platform === 'ios') return 'ios';
  return 'web';
}

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY)?.trim();
    if (existing) return existing;

    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dk-${Date.now()}`;
  }
}

export function getSavedFcmToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(FCM_TOKEN_STORAGE_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

function saveFcmToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
  } catch {
    // Abaikan jika storage tidak tersedia
  }
}

function resolveChannelId(data?: Record<string, unknown>): string {
  const raw = String(data?.channel_id || data?.channel || data?.type || '').toLowerCase();
  if (
    raw === NOTIFICATION_CHANNELS.DEBTS_BILLS ||
    raw.includes('debt') ||
    raw.includes('utang') ||
    raw.includes('piutang') ||
    raw.includes('bill') ||
    raw.includes('tagihan')
  ) {
    return NOTIFICATION_CHANNELS.DEBTS_BILLS;
  }
  return NOTIFICATION_CHANNELS.TRANSACTIONS;
}

function resolveTargetPage(data?: Record<string, unknown>): ViewPage | null {
  const route = String(data?.route || data?.page || '').toLowerCase().trim() as ViewPage;
  if (VALID_ROUTES.includes(route)) return route;

  const type = String(data?.type || '').toLowerCase();
  if (type.includes('debt') || type.includes('utang') || type.includes('piutang')) {
    return 'utang';
  }
  if (type.includes('bill') || type.includes('tagihan')) {
    return 'dashboard';
  }
  if (type.includes('transaction') || type.includes('tx') || type.includes('income')) {
    return 'transaksi';
  }
  return null;
}

async function ensureAndroidChannels(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;

  await Promise.all([
    PushNotifications.createChannel({
      id: NOTIFICATION_CHANNELS.TRANSACTIONS,
      name: 'Transaksi & Dana Masuk',
      description: 'Notifikasi transaksi baru dan dana masuk ke dompet DUITKU.',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
      lightColor: '#d3f75f',
    }),
    PushNotifications.createChannel({
      id: NOTIFICATION_CHANNELS.DEBTS_BILLS,
      name: 'Utang, Piutang & Tagihan',
      description: 'Pengingat jatuh tempo H-3, H-1, dan hari jatuh tempo.',
      importance: 4,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
      lightColor: '#9a98cf',
    }),
  ]);
}

async function scheduleForegroundNotification(
  notification: PushNotificationSchema
): Promise<void> {
  const data = (notification.data || {}) as Record<string, unknown>;
  const title = notification.title || String(data.title || 'DUITKU');
  const body = notification.body || String(data.body || '');

  // Silent sync ping tanpa banner notifikasi
  if (data.silent === true || data.silent === '1' || (!title && !body)) {
    return;
  }

  const channelId = resolveChannelId(data);
  const localItem: LocalNotificationSchema = {
    id: Math.floor(Date.now() % 2147483000),
    title,
    body,
    channelId,
    smallIcon: 'ic_stat_duitku',
    iconColor: '#d3f75f',
    sound: 'default',
    extra: data,
    schedule: { at: new Date(Date.now() + 100) },
  };

  await LocalNotifications.schedule({ notifications: [localItem] });
}

export async function unregisterDevicePush(uid: string): Promise<void> {
  const deviceId = getOrCreateDeviceId();
  try {
    await dbService.unregisterDeviceToken(uid, deviceId);
  } catch {
    // Abaikan kegagalan jaringan saat logout
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);
    } catch {
      // Abaikan
    }
  }
}

export function initPushAndSync(options: InitPushAndSyncOptions): () => void {
  const { uid, onDataChanged, onNavigate, pollIntervalMs = 30000 } = options;
  const isNative = Capacitor.isNativePlatform();
  const cleanups: Array<() => void> = [];
  let disposed = false;

  const emitChange = (source: DataSyncSource) => {
    if (disposed) return;
    onDataChanged(source);
    notifyDataSync(source);
  };

  // 1. Web & Native: refetch saat tab/app kembali aktif atau koneksi pulih
  const handleVisibilityChange = () => {
    if (!disposed && document.visibilityState === 'visible') {
      emitChange('resume');
    }
  };
  const handleOnline = () => {
    if (!disposed) {
      emitChange('online');
    }
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('online', handleOnline);
  cleanups.push(() => {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('online', handleOnline);
  });

  // 2. Polling ringan hanya ketika app/tab sedang aktif di layar
  if (pollIntervalMs > 0) {
    const timer = window.setInterval(() => {
      if (!disposed && document.visibilityState === 'visible' && navigator.onLine !== false) {
        emitChange('poll');
      }
    }, pollIntervalMs);
    cleanups.push(() => window.clearInterval(timer));
  }

  // 3. Capacitor Native: Push FCM + Local Notifications + appStateChange
  if (isNative) {
    const setupNative = async () => {
      try {
        await ensureAndroidChannels();

        // Permission PushNotifications & LocalNotifications (Android 13+ POST_NOTIFICATIONS)
        let pushPerm = await PushNotifications.checkPermissions();
        if (pushPerm.receive === 'prompt') {
          pushPerm = await PushNotifications.requestPermissions();
        }

        let localPerm = await LocalNotifications.checkPermissions();
        if (localPerm.display === 'prompt') {
          localPerm = await LocalNotifications.requestPermissions();
        }

        // Listener app resume (native)
        const appStateHandle = await CapApp.addListener('appStateChange', ({ isActive }) => {
          if (!disposed && isActive) {
            emitChange('resume');
          }
        });
        cleanups.push(() => {
          void appStateHandle.remove();
        });

        // Listener registrasi FCM token -> simpan ke MySQL cPanel via POST /api/devices.php
        const regHandle = await PushNotifications.addListener('registration', async (token: Token) => {
          if (disposed || !token?.value) return;
          saveFcmToken(token.value);
          try {
            await dbService.registerDeviceToken(uid, {
              fcm_token: token.value,
              platform: getDevicePlatform(),
              device_id: getOrCreateDeviceId(),
            });
          } catch (err) {
            console.warn('Gagal menyimpan FCM token perangkat:', err);
          }
        });
        cleanups.push(() => {
          void regHandle.remove();
        });

        const regErrHandle = await PushNotifications.addListener('registrationError', (err) => {
          console.warn('Registrasi FCM gagal:', err);
        });
        cleanups.push(() => {
          void regErrHandle.remove();
        });

        // Foreground push -> tampilkan di bilah layar via LocalNotifications + sinkronkan data
        const fgHandle = await PushNotifications.addListener(
          'pushNotificationReceived',
          async (notification: PushNotificationSchema) => {
            if (disposed) return;
            emitChange('push');
            if (localPerm.display === 'granted') {
              await scheduleForegroundNotification(notification).catch(() => {});
            }
          }
        );
        cleanups.push(() => {
          void fgHandle.remove();
        });

        // Tap notifikasi dari background / killed state
        const actionHandle = await PushNotifications.addListener(
          'pushNotificationActionPerformed',
          (action: ActionPerformed) => {
            if (disposed) return;
            const data = (action.notification?.data || {}) as Record<string, unknown>;
            const target = resolveTargetPage(data);
            if (target && onNavigate) onNavigate(target);
            emitChange('push');
          }
        );
        cleanups.push(() => {
          void actionHandle.remove();
        });

        // Tap notifikasi lokal (yang dijadwalkan saat foreground)
        const localActionHandle = await LocalNotifications.addListener(
          'localNotificationActionPerformed',
          (action: LocalActionPerformed) => {
            if (disposed) return;
            const data = (action.notification?.extra || {}) as Record<string, unknown>;
            const target = resolveTargetPage(data);
            if (target && onNavigate) onNavigate(target);
            emitChange('push');
          }
        );
        cleanups.push(() => {
          void localActionHandle.remove();
        });

        if (pushPerm.receive === 'granted') {
          await PushNotifications.register();
        }
      } catch (err) {
        console.warn('Inisialisasi push native dilewati:', err);
      }
    };

    void setupNative();
  }

  return () => {
    disposed = true;
    for (const cleanup of cleanups) {
      cleanup();
    }
  };
}
