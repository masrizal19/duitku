import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, Auth, User } from 'firebase/auth';
import firebaseAppletConfig from '../firebase-applet-config.json';

const EXPECTED_PROJECT_ID = 'peaceful-velocity-sv0ns';

const firebaseConfig = {
  apiKey: String(firebaseAppletConfig.apiKey || '').trim(),
  authDomain: String(firebaseAppletConfig.authDomain || '').trim(),
  projectId: String(firebaseAppletConfig.projectId || '').trim(),
  appId: String(firebaseAppletConfig.appId || '').trim(),
  storageBucket: String(firebaseAppletConfig.storageBucket || '').trim(),
  messagingSenderId: String(firebaseAppletConfig.messagingSenderId || '').trim(),
};

const hasRequiredFields = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);

const isExpectedProject = firebaseConfig.projectId === EXPECTED_PROJECT_ID;

export const isFirebaseConfigured = hasRequiredFields && isExpectedProject;

export const firebaseConfigError: string | null = !hasRequiredFields
  ? 'Konfigurasi Firebase Authentication tidak lengkap. Periksa firebase-applet-config.json.'
  : !isExpectedProject
  ? `Project ID Firebase tidak sesuai (diharapkan ${EXPECTED_PROJECT_ID}).`
  : null;

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;

if (isFirebaseConfigured) {
  firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  firebaseAuth = getAuth(firebaseApp);
}

export const app: FirebaseApp | null = firebaseApp;
export const auth: Auth | null = firebaseAuth;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export function getFirebaseAuth(): Auth {
  if (!firebaseAuth || !isFirebaseConfigured) {
    throw new Error(firebaseConfigError || 'Firebase Authentication belum dikonfigurasi.');
  }
  return firebaseAuth;
}

export async function getSafeUserIdToken(
  user: User | null | undefined,
  forceRefresh = false
): Promise<string | null> {
  if (!user) return null;

  try {
    const token = await user.getIdToken(forceRefresh);
    return token || null;
  } catch {
    if (forceRefresh) {
      try {
        const cachedToken = await user.getIdToken(false);
        return cachedToken || null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function safeGetIdToken(forceRefresh = false): Promise<string | null> {
  const currentUser = firebaseAuth?.currentUser;
  return getSafeUserIdToken(currentUser, forceRefresh);
}

export const firebaseProjectId = firebaseConfig.projectId || EXPECTED_PROJECT_ID;
