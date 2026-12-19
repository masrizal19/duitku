import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  initializeApp,
  getApps,
  getApp,
  cert,
  applicationDefault,
} from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

// Inisialisasi Firebase Admin SDK khusus sisi backend (tidak pernah diekspos ke frontend)
let firebaseAdminInitError: string | null = null;

function initFirebaseAdmin(): Auth | null {
  try {
    if (getApps().length > 0) {
      return getAuth(getApp());
    }

    let projectId = process.env.FIREBASE_PROJECT_ID || '';
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!projectId && fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      projectId = parsed.projectId || '';
    }

    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

    if (serviceAccountJson) {
      const credentials = JSON.parse(serviceAccountJson);
      const firebaseAdminApp = initializeApp({
        credential: cert(credentials),
        projectId: credentials.project_id || projectId,
      });
      return getAuth(firebaseAdminApp);
    }

    if (projectId && clientEmail && privateKey) {
      const firebaseAdminApp = initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        projectId,
      });
      return getAuth(firebaseAdminApp);
    }

    if (projectId && (process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.K_SERVICE)) {
      const firebaseAdminApp = initializeApp({
        credential: applicationDefault(),
        projectId,
      });
      return getAuth(firebaseAdminApp);
    }

    firebaseAdminInitError =
      'Kredensial Firebase Admin SDK (FIREBASE_SERVICE_ACCOUNT_JSON atau FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY) belum diatur di environment server.';
    return null;
  } catch (err: any) {
    firebaseAdminInitError = err?.message || 'Gagal menginisialisasi Firebase Admin SDK.';
    return null;
  }
}

const adminAuth = initFirebaseAdmin();

// API STATUS
app.get('/api/status', (_req: Request, res: Response) => {
  res.json({
    app: 'DUITKU Backend API',
    status: 'online',
    firebaseAdminConfigured: Boolean(adminAuth),
    timestamp: new Date().toISOString(),
  });
});

// BACKEND: Pastikan Firebase User memiliki custom claim { role: 'authenticated' } untuk Supabase Third-Party Auth
app.post('/api/auth/sync-claims', async (req: Request, res: Response) => {
  if (!adminAuth) {
    return res.status(503).json({
      ok: false,
      configured: false,
      message: firebaseAdminInitError || 'Firebase Admin SDK belum dikonfigurasi di server.',
    });
  }

  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!idToken) {
    return res.status(401).json({
      ok: false,
      message: 'Token otorisasi Firebase tidak ditemukan.',
    });
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const userRecord = await adminAuth.getUser(decoded.uid);
    const existingClaims = userRecord.customClaims || {};
    const alreadyAuthenticated = existingClaims.role === 'authenticated';

    if (!alreadyAuthenticated) {
      await adminAuth.setCustomUserClaims(decoded.uid, {
        ...existingClaims,
        role: 'authenticated',
      });
    }

    return res.json({
      ok: true,
      uid: decoded.uid,
      role: 'authenticated',
      refreshedRequired: !alreadyAuthenticated || decoded.role !== 'authenticated',
    });
  } catch (err: any) {
    return res.status(401).json({
      ok: false,
      message: 'Gagal memverifikasi token Firebase atau mengatur custom claim.',
    });
  }
});

// MOUNT VITE MIDDLEWARE IN DEV OR STATIC FILES IN PROD
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[DUITKU Server] Running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[DUITKU Server] Failed to start:', err);
});
