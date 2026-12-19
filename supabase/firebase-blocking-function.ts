/**
 * DUITKU - Firebase Auth Blocking Functions (Untuk Deployment Tanpa Express Backend / GitHub Pages)
 *
 * Pasang fungsi ini di Firebase Cloud Functions (Blaze Plan / Identity Platform)
 * agar setiap ID Token Firebase otomatis memiliki custom claim `role: 'authenticated'`
 * yang dibutuhkan oleh Supabase Third-Party Authentication & RLS.
 *
 * Referensi deployment:
 *   firebase init functions
 *   npm install firebase-functions
 *   firebase deploy --only functions
 */

/*
import { beforeUserCreated, beforeUserSignedIn } from 'firebase-functions/v2/identity';

export const beforecreated = beforeUserCreated(() => {
  return {
    customClaims: {
      role: 'authenticated',
    },
  };
});

export const beforesignedin = beforeUserSignedIn(() => {
  return {
    customClaims: {
      role: 'authenticated',
    },
  };
});
*/

export {};
