import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { auth } from './firebase';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

const hasValidUrl =
  Boolean(supabaseUrl) &&
  supabaseUrl.startsWith('https://') &&
  !supabaseUrl.includes('your-project') &&
  !supabaseUrl.includes('placeholder');

const hasValidKey =
  Boolean(supabaseAnonKey) &&
  supabaseAnonKey.length > 20 &&
  !supabaseAnonKey.includes('your-anon-key') &&
  !supabaseAnonKey.includes('placeholder');

// Validasi apakah environment variable Supabase telah dikonfigurasi dengan benar
export const isSupabaseConfigured = hasValidUrl && hasValidKey;

export const supabaseConfigError: string | null = isSupabaseConfigured
  ? null
  : 'Konfigurasi Supabase tidak valid atau belum diisi. Pastikan VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY telah diatur di environment / GitHub Secrets.';

// Inisialisasi Supabase Client terintegrasi dengan Firebase Third-Party Auth via accessToken
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      accessToken: async () => {
        const currentUser = auth?.currentUser;
        if (!currentUser) return null;
        return await currentUser.getIdToken();
      },
    })
  : null;

export function getSupabaseClient(): SupabaseClient {
  if (!supabase || !isSupabaseConfigured) {
    throw new Error(
      supabaseConfigError ||
        'Supabase belum dikonfigurasi. Tidak dapat mengakses database.'
    );
  }
  return supabase;
}

// Helper untuk menguji konektivitas langsung ke Supabase dengan token Firebase
export async function testSupabaseConnection(): Promise<{ ok: boolean; message: string }> {
  if (!supabase || !isSupabaseConfigured) {
    return {
      ok: false,
      message:
        supabaseConfigError ||
        'Kredensial VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum diisi.',
    };
  }

  try {
    const { error } = await supabase.from('profiles').select('id').limit(1);

    if (error) {
      const msg = error.message || '';
      if (
        msg.toLowerCase().includes('no suitable key') ||
        msg.toLowerCase().includes('jwserror') ||
        msg.toLowerCase().includes('role')
      ) {
        return {
          ok: false,
          message:
            'Third-Party Auth / custom claim role="authenticated" pada JWT Firebase belum aktif di Supabase.',
        };
      }
      if (
        error.code === 'PGRST116' ||
        msg.includes('permission denied') ||
        error.code === '42501'
      ) {
        return { ok: true, message: 'Terhubung ke Supabase (RLS & Firebase Auth aktif)' };
      }
      return { ok: false, message: `Gagal query Supabase: ${msg}` };
    }

    return { ok: true, message: 'Koneksi Supabase PostgreSQL aktif dan terhubung via Firebase JWT' };
  } catch (err: any) {
    return { ok: false, message: err.message || 'Koneksi ke Supabase gagal' };
  }
}
