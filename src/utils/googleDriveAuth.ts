import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  type Auth,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

let auth: Auth | null = null;
try {
  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  auth = getAuth(app);
} catch {
  auth = null;
}

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}

// In-memory token cache only (never store access tokens in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  webViewLink?: string;
  createdTime?: string;
}

export function initGoogleDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  if (!auth) {
    onAuthFailure?.();
    return () => {};
  }
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
} | null> {
  if (!auth) {
    throw new Error('Autenticación de Google no disponible en este visor.');
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('No se obtuvo token de acceso de Google Drive.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleDrive(): Promise<void> {
  if (auth) {
    await auth.signOut();
  }
  cachedAccessToken = null;
}

export async function ensureEchoMeshDriveFolder(
  accessToken: string
): Promise<string> {
  const query = encodeURIComponent(
    "name = 'EchoMesh 3D' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=5`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!searchRes.ok) {
    throw new Error(`Error al consultar Google Drive (${searchRes.status}).`);
  }
  const searchData = (await searchRes.json()) as {
    files?: Array<{ id: string; name: string }>;
  };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: 'EchoMesh 3D',
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`No se pudo crear la carpeta EchoMesh 3D (${createRes.status}).`);
  }
  const folder = (await createRes.json()) as { id: string };
  return folder.id;
}

export async function uploadBlobToGoogleDrive(params: {
  accessToken: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  description?: string;
}): Promise<DriveFileItem> {
  const folderId = await ensureEchoMeshDriveFolder(params.accessToken);
  const metadata = {
    name: params.fileName,
    mimeType: params.mimeType,
    parents: [folderId],
    description: params.description ?? 'Generado desde EchoMesh 3D',
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', params.blob, params.fileName);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,createdTime',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: form,
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Error al subir a Google Drive (${res.status}): ${errText}`);
  }
  return (await res.json()) as DriveFileItem;
}

export async function listEchoMeshDriveFiles(
  accessToken: string
): Promise<DriveFileItem[]> {
  const query = encodeURIComponent(
    "trashed = false and mimeType != 'application/vnd.google-apps.folder'"
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&orderBy=createdTime desc&pageSize=25&fields=files(id,name,mimeType,size,webViewLink,createdTime)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Error al listar archivos de Drive (${res.status}).`);
  }
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files ?? [];
}

export async function deleteDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`No se pudo eliminar el archivo de Drive (${res.status}).`);
  }
}

export async function downloadDriveFileText(
  accessToken: string,
  fileId: string
): Promise<string> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`No se pudo descargar el respaldo de Drive (${res.status}).`);
  }
  return res.text();
}

export const CLOUD_STATE_FILE_NAME = 'OMNISKAN-Cloud-State.json';
const DRIVE_AUTO_SYNC_KEY = 'omniskan_drive_autosync_v1';
const DRIVE_LAST_EMAIL_KEY = 'omniskan_drive_last_email_v1';

export function loadDriveCloudPrefs(): {
  autoSyncEnabled: boolean;
  lastEmail: string | null;
} {
  if (typeof localStorage === 'undefined') {
    return { autoSyncEnabled: false, lastEmail: null };
  }
  try {
    return {
      autoSyncEnabled: localStorage.getItem(DRIVE_AUTO_SYNC_KEY) === '1',
      lastEmail: localStorage.getItem(DRIVE_LAST_EMAIL_KEY) || null,
    };
  } catch {
    return { autoSyncEnabled: false, lastEmail: null };
  }
}

export function saveDriveAutoSyncPref(enabled: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(DRIVE_AUTO_SYNC_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function saveDriveLastEmailHint(email: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (email) {
      localStorage.setItem(DRIVE_LAST_EMAIL_KEY, email.slice(0, 120));
    } else {
      localStorage.removeItem(DRIVE_LAST_EMAIL_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function findLatestCloudStateFile(
  accessToken: string
): Promise<DriveFileItem | null> {
  const query = encodeURIComponent(
    `name = '${CLOUD_STATE_FILE_NAME}' and trashed = false`
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&orderBy=modifiedTime desc&pageSize=3&fields=files(id,name,mimeType,size,webViewLink,createdTime)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`No se pudo consultar tu respaldo en Drive (${res.status}).`);
  }
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files && data.files.length > 0 ? data.files[0] : null;
}

export async function upsertCloudStateJsonToDrive(params: {
  accessToken: string;
  jsonContent: string;
  existingFileId?: string | null;
}): Promise<DriveFileItem> {
  const blob = new Blob([params.jsonContent], { type: 'application/json' });
  const targetId =
    params.existingFileId ?? (await findLatestCloudStateFile(params.accessToken))?.id ?? null;

  if (!targetId) {
    return uploadBlobToGoogleDrive({
      accessToken: params.accessToken,
      blob,
      fileName: CLOUD_STATE_FILE_NAME,
      mimeType: 'application/json',
      description: 'Estado sincronizado automático de OMNISKAN (escenas, 3D, dispositivos y preferencias)',
    });
  }

  const metadata = {
    name: CLOUD_STATE_FILE_NAME,
    mimeType: 'application/json',
    description: 'Estado sincronizado automático de OMNISKAN (escenas, 3D, dispositivos y preferencias)',
  };
  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blob, CLOUD_STATE_FILE_NAME);

  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      targetId
    )}?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,createdTime`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${params.accessToken}` },
      body: form,
    }
  );
  if (!res.ok) {
    throw new Error(`Error al actualizar respaldo en Google Drive (${res.status}).`);
  }
  return (await res.json()) as DriveFileItem;
}


