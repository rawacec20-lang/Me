import type {
  CameraSecretCredentials,
  SecurityCameraDevice,
} from '../engine/types';

export interface EncryptedCameraVaultBlob {
  version: 1;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: number;
  cameraCount: number;
}

export interface DecryptedCameraVaultData {
  cameras: SecurityCameraDevice[];
  secrets: Record<string, CameraSecretCredentials>;
  updatedAt: number;
}

const VAULT_STORAGE_KEY = 'echomesh_encrypted_camera_vault_v1';
const DEVICE_FP_STORAGE_KEY = 'echomesh_device_fingerprint_v1';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

/**
 * Generates or retrieves a persistent cryptographic device fingerprint
 * (no sensitive secret stored—only a SHA-256 derived public identifier).
 */
export async function getOrCreateDeviceFingerprint(): Promise<string> {
  try {
    const existing = localStorage.getItem(DEVICE_FP_STORAGE_KEY);
    if (existing && /^[a-f0-9]{24,64}$/i.test(existing)) {
      return existing;
    }
  } catch {
    // Ignore storage errors
  }

  const entropy = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(entropy);
  } else {
    for (let i = 0; i < entropy.length; i++) {
      entropy[i] = Math.floor(Math.random() * 256);
    }
  }

  let hex = '';
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(entropy));
    hex = Array.from(new Uint8Array(digest))
      .slice(0, 16)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } else {
    hex = Array.from(entropy.slice(0, 16))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  try {
    localStorage.setItem(DEVICE_FP_STORAGE_KEY, hex);
  } catch {
    // Ignore storage quota errors
  }
  return hex;
}

async function deriveAesKey(
  pinOrPassphrase: string,
  salt: Uint8Array
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(enc.encode(pinOrPassphrase)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 210000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts all surveillance cameras and Wi-Fi/RTSP credentials with AES-256-GCM
 * derived via PBKDF2 so everything is saved safely offline on one device.
 */
export async function encryptAndSaveCameraVault(
  data: DecryptedCameraVaultData,
  masterPin: string
): Promise<EncryptedCameraVaultBlob> {
  const cleanPin = masterPin.trim();
  if (cleanPin.length < 4) {
    throw new Error('El PIN maestro debe tener al menos 4 caracteres.');
  }

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(cleanPin, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintext)
  );

  const payload: EncryptedCameraVaultBlob = {
    version: 1,
    saltB64: toBase64(salt),
    ivB64: toBase64(iv),
    ciphertextB64: toBase64(new Uint8Array(encrypted)),
    updatedAt: Date.now(),
    cameraCount: data.cameras.length,
  };

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(payload));
  }
  return payload;
}

export function loadEncryptedCameraVaultMeta(): EncryptedCameraVaultBlob | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EncryptedCameraVaultBlob>;
    if (
      parsed.version !== 1 ||
      typeof parsed.saltB64 !== 'string' ||
      typeof parsed.ivB64 !== 'string' ||
      typeof parsed.ciphertextB64 !== 'string'
    ) {
      return null;
    }
    return parsed as EncryptedCameraVaultBlob;
  } catch {
    return null;
  }
}

export async function decryptCameraVault(
  masterPin: string,
  overrideBlob?: EncryptedCameraVaultBlob
): Promise<DecryptedCameraVaultData> {
  const blob = overrideBlob ?? loadEncryptedCameraVaultMeta();
  if (!blob) {
    return { cameras: [], secrets: {}, updatedAt: Date.now() };
  }

  const key = await deriveAesKey(masterPin.trim(), fromBase64(blob.saltB64));
  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(fromBase64(blob.ivB64)) },
      key,
      toArrayBuffer(fromBase64(blob.ciphertextB64))
    );
  } catch {
    throw new Error('PIN maestro incorrecto o bóveda dañada.');
  }

  const jsonStr = new TextDecoder().decode(new Uint8Array(decryptedBuf));
  const parsed = JSON.parse(jsonStr) as Partial<DecryptedCameraVaultData>;
  return {
    cameras: Array.isArray(parsed.cameras) ? parsed.cameras : [],
    secrets:
      parsed.secrets && typeof parsed.secrets === 'object' ? parsed.secrets : {},
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
  };
}

/**
 * Validates stream URLs to allow only safe http/https/blob endpoints (blocks javascript:/data:).
 */
export function sanitizeCameraStreamUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'blob:') {
      return u.toString();
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Builds the scannable QR payload used by Yi IoT / LAN cameras right after a physical reset,
 * combining local Wi-Fi credentials, pairing bind key, and local LAN hub info (offline-ready).
 */
export function buildYiIotQuickQrPayload(params: {
  ssid: string;
  wifiPassword: string;
  bindToken: string;
  roomId: string;
  lanHostOrigin: string;
}): string {
  return JSON.stringify({
    v: 2,
    t: 'yi-lan-pair',
    s: params.ssid.trim(),
    p: params.wifiPassword,
    b: params.bindToken,
    r: params.roomId,
    l: params.lanHostOrigin,
  });
}

/**
 * Builds a short-lived Zero-Trust Peer QR link for joining another iPad/Android on LAN.
 */
export function buildLanPeerPairingQrPayload(params: {
  origin: string;
  roomId: string;
  ticket: string;
  hostFingerprint: string;
}): string {
  return JSON.stringify({
    t: 'echomesh-lan-peer',
    origin: params.origin,
    roomId: params.roomId,
    ticket: params.ticket,
    fp: params.hostFingerprint,
  });
}

export interface ParsedScannedQr {
  kind: 'yi_camera' | 'lan_peer' | 'camera_id_label' | 'unknown';
  ssid?: string;
  cameraId?: string;
  localIp?: string;
  roomId?: string;
  ticket?: string;
  rawText: string;
}

export function parseScannedCameraOrPeerQr(rawText: string): ParsedScannedQr {
  const trimmed = rawText.trim();
  if (!trimmed) return { kind: 'unknown', rawText };

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed.t === 'echomesh-lan-peer' && typeof parsed.ticket === 'string') {
      return {
        kind: 'lan_peer',
        roomId: typeof parsed.roomId === 'string' ? parsed.roomId : 'SALA-01',
        ticket: parsed.ticket,
        rawText: trimmed,
      };
    }
    if (parsed.t === 'yi-lan-pair' || typeof parsed.s === 'string') {
      return {
        kind: 'yi_camera',
        ssid: typeof parsed.s === 'string' ? parsed.s : undefined,
        cameraId: typeof parsed.b === 'string' ? parsed.b : undefined,
        rawText: trimmed,
      };
    }
    if (typeof parsed.id === 'string' || typeof parsed.mac === 'string' || typeof parsed.sn === 'string') {
      return {
        kind: 'camera_id_label',
        cameraId: String(parsed.id || parsed.mac || parsed.sn),
        localIp: typeof parsed.ip === 'string' ? parsed.ip : undefined,
        rawText: trimmed,
      };
    }
  } catch {
    // Non-JSON QR formats (e.g. WIFI:S:...;; or RTSP/HTTP URL or serial number)
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    const safeUrl = sanitizeCameraStreamUrl(trimmed);
    if (safeUrl) {
      const host = new URL(safeUrl).hostname;
      return { kind: 'camera_id_label', localIp: host, rawText: safeUrl };
    }
  }

  const wifiMatch = trimmed.match(/WIFI:.*S:([^;]+)/i);
  if (wifiMatch) {
    return { kind: 'yi_camera', ssid: wifiMatch[1], rawText: trimmed };
  }

  if (/^[A-Z0-9:_-]{6,32}$/i.test(trimmed)) {
    return { kind: 'camera_id_label', cameraId: trimmed, rawText: trimmed };
  }

  return { kind: 'unknown', rawText: trimmed };
}
