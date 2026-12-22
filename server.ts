import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import { sanitizeApplicationId } from './src/utils/androidApkPackager.ts';
import { buildSignedAndroidApk } from './src/utils/apkBinaryBuilder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Server-side HMAC signing key (process.env override or ephemeral random 256-bit key in memory)
const LAN_SIGNING_SECRET =
  process.env.ECHOMESH_LAN_SIGNING_KEY || crypto.randomBytes(32).toString('hex');

const aiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const GEMINI_FALLBACK_MODELS = [
  'gemini-helium',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;

function isTransientGeminiError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return /\b(503|429|500|502|504)\b|high demand|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|temporarily|try again|NOT_FOUND|404/i.test(
    raw
  );
}

function formatGeminiErrorEs(err: unknown, fallbackLabel: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (/\b(503|429)\b|high demand|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded/i.test(raw)) {
    return {
      status: 503,
      message:
        'Los modelos de IA están temporalmente saturados por alta demanda. Intenta de nuevo en unos segundos; mientras tanto puedes usar la cámara LiDAR en vivo sin conexión.',
    };
  }
  return {
    status: 502,
    message: raw || fallbackLabel,
  };
}

async function runWithGeminiFallback<T>(
  task: (model: string) => Promise<T>
): Promise<{ result: T; modelUsed: string }> {
  let lastErr: unknown;
  for (let i = 0; i < GEMINI_FALLBACK_MODELS.length; i++) {
    const model = GEMINI_FALLBACK_MODELS[i];
    try {
      const result = await task(model);
      return { result, modelUsed: model };
    } catch (err) {
      lastErr = err;
      if (!isTransientGeminiError(err)) {
        throw err;
      }
      if (i < GEMINI_FALLBACK_MODELS.length - 1) {
        await new Promise((r) => setTimeout(r, 350 * (i + 1)));
      }
    }
  }
  throw lastErr;
}

interface MeshPeerDetection {
  id: string;
  label: string;
  kind: string;
  distanceMeters?: number;
  rssiDbm?: number | null;
  emfMicroTesla?: number;
}

interface MeshPeerRecord {
  nodeId: string;
  roomId: string;
  label: string;
  platform: string;
  position: { x: number; y: number; z: number };
  yawDeg: number;
  linkType: string;
  rttMs: number | null;
  downlinkMbps: number | null;
  magnetometerUt: number | null;
  detections: MeshPeerDetection[];
  updatedAt: number;
}

interface SharedMapPayload {
  updatedAt: number;
  updatedByNodeId: string;
  walls: unknown[];
  locations: unknown[];
  definedItems: unknown[];
}

interface AuthorizedLanDevice {
  deviceId: string;
  label: string;
  platform: string;
  fingerprint: string;
  role: 'host' | 'peer' | 'camera_node' | 'remote_viewer';
  accessMode?: 'local_ble' | 'verified_remote_wifi';
  pairedAt: number;
  lastSeenAt: number;
}

interface BlockedConnectionAttempt {
  id: string;
  timestamp: number;
  remoteAddr: string;
  deviceId: string;
  reason: string;
  path: string;
}

interface PairingTicket {
  ticket: string;
  roomId: string;
  createdAt: number;
  expiresAt: number;
  used: boolean;
  issuedByDeviceId: string;
  purpose: 'local_peer' | 'remote_verified';
}

interface LanSecurityRoomState {
  roomId: string;
  passcodeSaltHex: string;
  passcodeHashHex: string;
  bunkerLocked: boolean;
  remoteAccessEnabled: boolean;
  authorizedDevices: Map<string, AuthorizedLanDevice>;
  blockedAttempts: BlockedConnectionAttempt[];
  sharedCameras: Map<string, Record<string, unknown>>;
}

interface VerifiedLanToken {
  roomId: string;
  deviceId: string;
  issuedAt: number;
}

const MESH_TTL_MS = 20000;
const TICKET_TTL_MS = 120_000;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const LOCKOUT_MAX_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000;

const rooms = new Map<string, Map<string, MeshPeerRecord>>();
const roomMaps = new Map<string, SharedMapPayload>();
const securityRooms = new Map<string, LanSecurityRoomState>();
const pairingTickets = new Map<string, PairingTicket>();
const authFailures = new Map<string, { count: number; lockedUntil: number }>();

interface AuthedWsClient {
  ws: WebSocket;
  roomId: string;
  deviceId: string;
}
const wsClients = new Set<AuthedWsClient>();

function sanitizeRoomId(raw: unknown): string {
  const cleaned = String(raw || 'SALA-01')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 24) || 'SALA-01';
}

function sanitizeId(raw: unknown, maxLen = 64): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '')
    .slice(0, maxLen);
}

function getClientIp(req: http.IncomingMessage | Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function hashPasscodeScrypt(passcode: string, saltHex: string): string {
  return crypto.scryptSync(passcode, saltHex, 64).toString('hex');
}

function signDeviceToken(roomId: string, deviceId: string): string {
  const issuedAt = Date.now();
  const payload = `${roomId}.${deviceId}.${issuedAt}`;
  const sig = crypto
    .createHmac('sha256', LAN_SIGNING_SECRET)
    .update(payload)
    .digest('hex');
  return `v1.${payload}.${sig}`;
}

function verifyDeviceToken(token: string): VerifiedLanToken | null {
  const parts = token.trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [, roomIdRaw, deviceIdRaw, issuedAtStr, sigHex] = parts;
  const roomId = sanitizeRoomId(roomIdRaw);
  const deviceId = sanitizeId(deviceIdRaw);
  const issuedAt = Number(issuedAtStr);
  if (!roomId || !deviceId || !Number.isFinite(issuedAt)) return null;
  if (Date.now() - issuedAt > TOKEN_TTL_MS) return null;

  const payload = `${roomId}.${deviceId}.${issuedAtStr}`;
  const expectedHex = crypto
    .createHmac('sha256', LAN_SIGNING_SECRET)
    .update(payload)
    .digest('hex');

  const sigBuf = Buffer.from(sigHex, 'hex');
  const expBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  const secRoom = securityRooms.get(roomId);
  if (!secRoom) return null;
  const dev = secRoom.authorizedDevices.get(deviceId);
  if (!dev) return null;
  dev.lastSeenAt = Date.now();
  return { roomId, deviceId, issuedAt };
}

function recordBlockedAttempt(
  roomId: string,
  remoteAddr: string,
  deviceId: string,
  reason: string,
  reqPath: string
): void {
  const room = securityRooms.get(roomId);
  if (!room) return;
  room.blockedAttempts.unshift({
    id: `blk-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: Date.now(),
    remoteAddr,
    deviceId: deviceId || 'desconocido',
    reason,
    path: reqPath,
  });
  if (room.blockedAttempts.length > 60) {
    room.blockedAttempts.length = 60;
  }
}

function extractBearerToken(req: Request): string {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function requireLanAuth(
  req: Request & { lanAuth?: VerifiedLanToken },
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  const verified = token ? verifyDeviceToken(token) : null;
  if (!verified) {
    const targetRoom = sanitizeRoomId(
      req.body?.roomId || req.query?.roomId || req.params?.roomId
    );
    recordBlockedAttempt(
      targetRoom,
      getClientIp(req),
      sanitizeId(req.headers['x-echomesh-device-id'] || ''),
      token ? 'Token inválido, expirado o revocado' : 'Conexión sin token autorizado',
      req.path
    );
    res.status(401).json({
      error: 'Acceso denegado: dispositivo no autorizado en esta red local.',
    });
    return;
  }
  req.lanAuth = verified;
  next();
}

function getActivePeers(roomId: string): MeshPeerRecord[] {
  const room = rooms.get(roomId);
  if (!room) return [];
  const now = Date.now();
  const active: MeshPeerRecord[] = [];
  for (const [id, peer] of room.entries()) {
    if (now - peer.updatedAt > MESH_TTL_MS) {
      room.delete(id);
    } else {
      active.push(peer);
    }
  }
  if (room.size === 0) {
    rooms.delete(roomId);
  }
  return active;
}

function broadcastToRoom(roomId: string, msg: Record<string, unknown>, excludeDeviceId?: string): void {
  const json = JSON.stringify(msg);
  for (const client of wsClients) {
    if (
      client.roomId === roomId &&
      client.deviceId !== excludeDeviceId &&
      client.ws.readyState === WebSocket.OPEN
    ) {
      client.ws.send(json);
    }
  }
}

function disconnectDeviceSockets(roomId: string, targetDeviceId: string): void {
  for (const client of wsClients) {
    if (client.roomId === roomId && client.deviceId === targetDeviceId) {
      try {
        client.ws.send(
          JSON.stringify({
            type: 'security:revoked',
            reason: 'Acceso revocado por el anfitrión del escudo local.',
          })
        );
        client.ws.close(4003, 'Revoked');
      } catch {
        // Ignore close errors
      }
      wsClients.delete(client);
    }
  }
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '12mb' }));

  // Real-time RTT Ping endpoint
  app.get('/api/mesh/ping', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, serverTimeMs: Date.now() });
  });

  // Direct signed Android .apk binary compiler endpoint (no ZIP wrapper)
  const handleBuildAndroidApk = async (req: Request, res: Response) => {
    try {
      const source = (req.method === 'POST' ? req.body : req.query) as Record<
        string,
        unknown
      >;
      const rawAppName = String(source?.appName || 'EchoMesh 3D')
        .trim()
        .slice(0, 48);
      const applicationId = sanitizeApplicationId(
        String(source?.applicationId || 'com.echomesh.spatial3d')
      );
      const versionName =
        String(source?.versionName || '1.2.0')
          .trim()
          .replace(/[^0-9a-zA-Z._-]/g, '')
          .slice(0, 24) || '1.2.0';
      const versionCode = Number.isFinite(Number(source?.versionCode))
        ? Math.max(1, Math.min(999999, Math.round(Number(source.versionCode))))
        : 12;

      const protoHeader =
        String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
          .split(',')[0]
          .trim() || 'https';
      const hostHeader = String(req.headers.host || 'localhost:3000').trim();
      const defaultOrigin = `${protoHeader}://${hostHeader}`;

      const rawUrl = String(source?.appUrl || defaultOrigin).trim().slice(0, 300);
      let validatedUrl = defaultOrigin;
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          validatedUrl = parsed.toString().replace(/\/$/, '');
        }
      } catch {
        validatedUrl = defaultOrigin;
      }

      const { apkBuffer, fileName, sha256Hex, embeddedAssetCount } =
        await buildSignedAndroidApk({
          appName: rawAppName || 'EchoMesh 3D',
          applicationId,
          versionName,
          versionCode,
          appUrl: validatedUrl,
        });

      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${fileName}"`
      );
      res.setHeader('Content-Length', String(apkBuffer.length));
      res.setHeader('X-Apk-Sha256', sha256Hex);
      res.setHeader('X-Apk-Assets', String(embeddedAssetCount));
      res.setHeader('Cache-Control', 'no-store');
      res.send(apkBuffer);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Error al compilar el archivo .apk.';
      res.status(500).json({ error: msg });
    }
  };

  app.get('/api/android/build-apk', handleBuildAndroidApk);
  app.post('/api/android/build-apk', handleBuildAndroidApk);

  // =========================================================================
  // ZERO-TRUST LAN SHIELD & PAIRING ROUTES
  // =========================================================================

  // Public minimal check whether a room already has a Zero-Trust Shield owner
  app.get('/api/lan/room/:roomId/state', (req: Request, res: Response) => {
    const roomId = sanitizeRoomId(req.params.roomId);
    const secRoom = securityRooms.get(roomId);
    res.json({
      roomId,
      claimed: !!secRoom,
      bunkerLocked: secRoom?.bunkerLocked ?? false,
    });
  });

  // First-run Room Shield Claim (atomically creates scrypt passcode hash & host device token)
  app.post('/api/lan/room/claim', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const deviceId = sanitizeId(body.deviceId);
    const passcode = String(body.passcode || '').trim();
    const label = String(body.label || 'Anfitrión Local').trim().slice(0, 48);
    const platform = String(body.platform || 'Web').trim().slice(0, 32);
    const fingerprint = sanitizeId(body.fingerprint || deviceId, 64);

    if (!deviceId || passcode.length < 6) {
      res.status(400).json({
        error: 'Se requiere deviceId válido y clave de seguridad mínima de 6 caracteres.',
      });
      return;
    }

    if (securityRooms.has(roomId)) {
      recordBlockedAttempt(
        roomId,
        getClientIp(req),
        deviceId,
        'Intento de reclamar sala ya protegida',
        req.path
      );
      res.status(409).json({
        error: 'Esta sala ya tiene un Escudo Cero-Confianza activo. Usa Desbloquear o QR de vinculación.',
      });
      return;
    }

    const saltHex = crypto.randomBytes(16).toString('hex');
    const hashHex = hashPasscodeScrypt(passcode, saltHex);
    const now = Date.now();
    const hostDevice: AuthorizedLanDevice = {
      deviceId,
      label,
      platform,
      fingerprint,
      role: 'host',
      accessMode: 'local_ble',
      pairedAt: now,
      lastSeenAt: now,
    };

    const secRoom: LanSecurityRoomState = {
      roomId,
      passcodeSaltHex: saltHex,
      passcodeHashHex: hashHex,
      bunkerLocked: false,
      remoteAccessEnabled: false,
      authorizedDevices: new Map([[deviceId, hostDevice]]),
      blockedAttempts: [],
      sharedCameras: new Map(),
    };
    securityRooms.set(roomId, secRoom);

    const token = signDeviceToken(roomId, deviceId);
    res.json({
      ok: true,
      roomId,
      token,
      device: hostDevice,
      bunkerLocked: false,
    });
  });

  // Unlock existing claimed Room Shield (rate-limited, scrypt + timingSafeEqual, Bunker-enforced)
  app.post('/api/lan/room/unlock', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const deviceId = sanitizeId(body.deviceId);
    const passcode = String(body.passcode || '').trim();
    const label = String(body.label || 'Equipo LAN').trim().slice(0, 48);
    const platform = String(body.platform || 'Web').trim().slice(0, 32);
    const fingerprint = sanitizeId(body.fingerprint || deviceId, 64);
    const ip = getClientIp(req);

    const secRoom = securityRooms.get(roomId);
    if (!secRoom) {
      res.status(404).json({ error: 'Sala aún no reclamada.' });
      return;
    }

    const failKey = `${roomId}:${ip}`;
    const failState = authFailures.get(failKey);
    if (failState && failState.lockedUntil > Date.now()) {
      recordBlockedAttempt(roomId, ip, deviceId, 'Bloqueo por fuerza bruta (rate limit)', req.path);
      res.status(429).json({
        error: 'Demasiados intentos fallidos. Espera 5 minutos antes de reintentar.',
      });
      return;
    }

    if (!deviceId || !passcode) {
      res.status(400).json({ error: 'Credenciales incompletas.' });
      return;
    }

    const computedHex = hashPasscodeScrypt(passcode, secRoom.passcodeSaltHex);
    const okPass = crypto.timingSafeEqual(
      Buffer.from(computedHex, 'hex'),
      Buffer.from(secRoom.passcodeHashHex, 'hex')
    );

    if (!okPass) {
      const nextCount = (failState?.count ?? 0) + 1;
      authFailures.set(failKey, {
        count: nextCount,
        lockedUntil: nextCount >= LOCKOUT_MAX_ATTEMPTS ? Date.now() + LOCKOUT_WINDOW_MS : 0,
      });
      recordBlockedAttempt(roomId, ip, deviceId, 'Clave de sala incorrecta', req.path);
      res.status(401).json({ error: 'Clave de seguridad incorrecta.' });
      return;
    }

    authFailures.delete(failKey);

    const existingDevice = secRoom.authorizedDevices.get(deviceId);
    if (secRoom.bunkerLocked && !existingDevice) {
      recordBlockedAttempt(
        roomId,
        ip,
        deviceId,
        'Modo Búnker activo: equipo nuevo rechazado',
        req.path
      );
      res.status(403).json({
        error: 'Modo Búnker activo: el anfitrión bloqueó el ingreso de dispositivos nuevos.',
      });
      return;
    }

    const now = Date.now();
    const deviceRecord: AuthorizedLanDevice = existingDevice
      ? { ...existingDevice, label, platform, lastSeenAt: now }
      : {
          deviceId,
          label,
          platform,
          fingerprint,
          role: secRoom.authorizedDevices.size === 0 ? 'host' : 'peer',
          pairedAt: now,
          lastSeenAt: now,
        };
    secRoom.authorizedDevices.set(deviceId, deviceRecord);

    const token = signDeviceToken(roomId, deviceId);
    res.json({
      ok: true,
      roomId,
      token,
      device: deviceRecord,
      bunkerLocked: secRoom.bunkerLocked,
    });
  });

  // Issue single-use 120s QR pairing ticket (authorized host only)
  app.post(
    '/api/lan/room/ticket',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      const dev = secRoom?.authorizedDevices.get(auth.deviceId);
      if (!secRoom || !dev || dev.role !== 'host') {
        res.status(403).json({ error: 'Solo el dispositivo anfitrión puede emitir QR de vinculación.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const purpose: PairingTicket['purpose'] =
        body.purpose === 'remote_verified' ? 'remote_verified' : 'local_peer';

      if (secRoom.bunkerLocked) {
        res.status(403).json({ error: 'Desactiva el Modo Búnker antes de emitir nuevos códigos de vinculación.' });
        return;
      }
      if (purpose === 'remote_verified' && !secRoom.remoteAccessEnabled) {
        res.status(403).json({ error: 'Activa primero "Permitir Acceso Remoto Verificado" para generar un código fuera de casa.' });
        return;
      }

      const ticketStr = crypto.randomBytes(18).toString('hex');
      const now = Date.now();
      const ttlMs = purpose === 'remote_verified' ? 5 * 60_000 : TICKET_TTL_MS;
      const ticket: PairingTicket = {
        ticket: ticketStr,
        roomId: auth.roomId,
        createdAt: now,
        expiresAt: now + ttlMs,
        used: false,
        issuedByDeviceId: auth.deviceId,
        purpose,
      };
      pairingTickets.set(ticketStr, ticket);

      res.json({
        ok: true,
        roomId: auth.roomId,
        ticket: ticketStr,
        purpose,
        expiresAt: ticket.expiresAt,
        hostFingerprint: dev.fingerprint,
      });
    }
  );

  // Redeem single-use QR pairing ticket from another LAN device (iPad/Android)
  app.post('/api/lan/room/redeem-ticket', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ticketStr = String(body.ticket || '').trim();
    const deviceId = sanitizeId(body.deviceId);
    const label = String(body.label || 'Equipo Vinculado QR').trim().slice(0, 48);
    const platform = String(body.platform || 'Web').trim().slice(0, 32);
    const fingerprint = sanitizeId(body.fingerprint || deviceId, 64);
    const ip = getClientIp(req);

    const ticket = pairingTickets.get(ticketStr);
    if (!ticket || ticket.used || ticket.expiresAt < Date.now()) {
      const targetRoom = ticket?.roomId || sanitizeRoomId(body.roomId);
      recordBlockedAttempt(
        targetRoom,
        ip,
        deviceId,
        'Ticket QR inválido, expirado o reutilizado',
        req.path
      );
      res.status(403).json({ error: 'Ticket QR inválido, expirado o ya utilizado.' });
      return;
    }

    const secRoom = securityRooms.get(ticket.roomId);
    if (!secRoom || secRoom.bunkerLocked) {
      if (secRoom) {
        recordBlockedAttempt(
          ticket.roomId,
          ip,
          deviceId,
          'Modo Búnker activo durante canje QR',
          req.path
        );
      }
      res.status(403).json({ error: 'La sala está bloqueada en Modo Búnker.' });
      return;
    }

    if (!deviceId) {
      res.status(400).json({ error: 'deviceId requerido.' });
      return;
    }

    if (ticket.purpose === 'remote_verified' && !secRoom.remoteAccessEnabled) {
      recordBlockedAttempt(
        ticket.roomId,
        ip,
        deviceId,
        'Acceso remoto deshabilitado durante canje de código verificado',
        req.path
      );
      res.status(403).json({ error: 'El anfitrión desactivó el acceso remoto verificado.' });
      return;
    }

    ticket.used = true;
    pairingTickets.delete(ticketStr);

    const now = Date.now();
    const isRemote = ticket.purpose === 'remote_verified';
    const peerDevice: AuthorizedLanDevice = {
      deviceId,
      label: isRemote ? `${label} (Remoto)` : label,
      platform,
      fingerprint,
      role: isRemote ? 'remote_viewer' : 'peer',
      accessMode: isRemote ? 'verified_remote_wifi' : 'local_ble',
      pairedAt: now,
      lastSeenAt: now,
    };
    secRoom.authorizedDevices.set(deviceId, peerDevice);
    const token = signDeviceToken(ticket.roomId, deviceId);

    broadcastToRoom(ticket.roomId, {
      type: 'security:device_joined',
      device: peerDevice,
    });

    res.json({
      ok: true,
      roomId: ticket.roomId,
      token,
      device: peerDevice,
      bunkerLocked: secRoom.bunkerLocked,
    });
  });

  app.get(
    '/api/lan/security/status',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      if (!secRoom) {
        res.status(404).json({ error: 'Sala no encontrada.' });
        return;
      }
      res.json({
        roomId: secRoom.roomId,
        claimed: true,
        bunkerLocked: secRoom.bunkerLocked,
        remoteAccessEnabled: secRoom.remoteAccessEnabled,
        authorizedDevices: Array.from(secRoom.authorizedDevices.values()),
        blockedAttempts: secRoom.blockedAttempts,
      });
    }
  );

  app.post(
    '/api/lan/security/bunker',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      const caller = secRoom?.authorizedDevices.get(auth.deviceId);
      if (!secRoom || caller?.role !== 'host') {
        res.status(403).json({ error: 'Solo el anfitrión puede cambiar el Modo Búnker.' });
        return;
      }
      secRoom.bunkerLocked = Boolean((req.body as Record<string, unknown>)?.locked);
      broadcastToRoom(auth.roomId, {
        type: 'security:bunker_updated',
        bunkerLocked: secRoom.bunkerLocked,
      });
      res.json({ ok: true, bunkerLocked: secRoom.bunkerLocked });
    }
  );

  app.post(
    '/api/lan/security/remote-access',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      const caller = secRoom?.authorizedDevices.get(auth.deviceId);
      if (!secRoom || caller?.role !== 'host') {
        res.status(403).json({ error: 'Solo el anfitrión puede habilitar o cortar el acceso remoto verificado.' });
        return;
      }
      const enabled = Boolean((req.body as Record<string, unknown>)?.enabled);
      secRoom.remoteAccessEnabled = enabled;
      if (!enabled) {
        for (const [devId, dev] of secRoom.authorizedDevices.entries()) {
          if (dev.role === 'remote_viewer' || dev.accessMode === 'verified_remote_wifi') {
            secRoom.authorizedDevices.delete(devId);
            disconnectDeviceSockets(auth.roomId, devId);
          }
        }
      }
      broadcastToRoom(auth.roomId, {
        type: 'security:remote_access_updated',
        remoteAccessEnabled: secRoom.remoteAccessEnabled,
      });
      res.json({
        ok: true,
        remoteAccessEnabled: secRoom.remoteAccessEnabled,
        authorizedDevices: Array.from(secRoom.authorizedDevices.values()),
      });
    }
  );

  app.delete(
    '/api/lan/security/device/:targetDeviceId',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      const caller = secRoom?.authorizedDevices.get(auth.deviceId);
      if (!secRoom || caller?.role !== 'host') {
        res.status(403).json({ error: 'Solo el anfitrión puede revocar dispositivos.' });
        return;
      }
      const targetId = sanitizeId(req.params.targetDeviceId);
      if (!targetId || targetId === auth.deviceId) {
        res.status(400).json({ error: 'No puedes revocar tu propia sesión de anfitrión activa.' });
        return;
      }
      secRoom.authorizedDevices.delete(targetId);
      disconnectDeviceSockets(auth.roomId, targetId);
      res.json({
        ok: true,
        authorizedDevices: Array.from(secRoom.authorizedDevices.values()),
      });
    }
  );

  app.post(
    '/api/lan/security/clear-logs',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      const caller = secRoom?.authorizedDevices.get(auth.deviceId);
      if (!secRoom || caller?.role !== 'host') {
        res.status(403).json({ error: 'Solo el anfitrión puede limpiar registros IDS.' });
        return;
      }
      secRoom.blockedAttempts = [];
      res.json({ ok: true });
    }
  );

  // =========================================================================
  // AUTHENTICATED LAN SURVEILLANCE CAMERAS REGISTRY (ZERO SECRETS ON SERVER)
  // =========================================================================

  app.get(
    '/api/lan/cameras',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      res.json({
        roomId: auth.roomId,
        cameras: secRoom ? Array.from(secRoom.sharedCameras.values()) : [],
      });
    }
  );

  app.post(
    '/api/lan/cameras',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      if (!secRoom) {
        res.status(404).json({ error: 'Sala no encontrada.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const cam = (body.camera ?? {}) as Record<string, unknown>;
      const camId = sanitizeId(cam.id, 64);
      if (!camId) {
        res.status(400).json({ error: 'ID de cámara inválido.' });
        return;
      }

      // Never accept plaintext secrets in shared LAN camera metadata
      const sanitizedCam: Record<string, unknown> = {
        id: camId,
        name: String(cam.name || 'Cámara Yi LAN').slice(0, 60),
        protocol: String(cam.protocol || 'yi_iot_lan').slice(0, 32),
        localIp: String(cam.localIp || '').slice(0, 64),
        port: Number.isFinite(Number(cam.port)) ? Number(cam.port) : 80,
        streamUrl: String(cam.streamUrl || '').slice(0, 260),
        wifiSsid: String(cam.wifiSsid || '').slice(0, 64),
        bluetoothDeviceId: cam.bluetoothDeviceId ? String(cam.bluetoothDeviceId).slice(0, 64) : undefined,
        bluetoothName: cam.bluetoothName ? String(cam.bluetoothName).slice(0, 64) : undefined,
        locationId: cam.locationId ? String(cam.locationId).slice(0, 64) : undefined,
        locationName: cam.locationName ? String(cam.locationName).slice(0, 64) : undefined,
        position: cam.position && typeof cam.position === 'object' ? cam.position : { x: 0, y: 2.1, z: 0 },
        scheduleMode: String(cam.scheduleMode || '24_7').slice(0, 32),
        scheduleStartHour: Number.isFinite(Number(cam.scheduleStartHour)) ? Number(cam.scheduleStartHour) : 20,
        scheduleEndHour: Number.isFinite(Number(cam.scheduleEndHour)) ? Number(cam.scheduleEndHour) : 7,
        aiEnabled: Boolean(cam.aiEnabled ?? true),
        autoRecordOnAlert: Boolean(cam.autoRecordOnAlert ?? true),
        lensMode: String(cam.lensMode || 'normal').slice(0, 32),
        resetConfirmed: Boolean(cam.resetConfirmed),
        pairedVia: String(cam.pairedVia || 'qr_yi').slice(0, 24),
        pairedAt: Number.isFinite(Number(cam.pairedAt)) ? Number(cam.pairedAt) : Date.now(),
        lastSeenAt: Date.now(),
        status: String(cam.status || 'online').slice(0, 24),
        cameraFingerprint: sanitizeId(cam.cameraFingerprint || camId, 64),
        peerNodeId: cam.peerNodeId ? sanitizeId(cam.peerNodeId, 64) : undefined,
      };

      secRoom.sharedCameras.set(camId, sanitizedCam);
      const cameras = Array.from(secRoom.sharedCameras.values());
      broadcastToRoom(auth.roomId, { type: 'cameras:updated', cameras }, auth.deviceId);
      res.json({ ok: true, camera: sanitizedCam, cameras });
    }
  );

  app.delete(
    '/api/lan/cameras/:cameraId',
    requireLanAuth,
    (req: Request & { lanAuth?: VerifiedLanToken }, res: Response) => {
      const auth = req.lanAuth!;
      const secRoom = securityRooms.get(auth.roomId);
      const camId = sanitizeId(req.params.cameraId, 64);
      if (secRoom && camId) {
        secRoom.sharedCameras.delete(camId);
        const cameras = Array.from(secRoom.sharedCameras.values());
        broadcastToRoom(auth.roomId, { type: 'cameras:updated', cameras }, auth.deviceId);
      }
      res.json({ ok: true });
    }
  );

  // =========================================================================
  // SERVER-SIDE GEMINI VISION AI ANALYSIS FOR SECURITY CAMERAS
  // =========================================================================

  app.post('/api/cameras/ai-analyze', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        recordBlockedAttempt(
          roomId,
          getClientIp(req),
          sanitizeId(req.headers['x-echomesh-device-id'] || ''),
          'Intento no autorizado de análisis IA de cámara',
          req.path
        );
        res.status(401).json({ error: 'Token LAN requerido para analizar cámaras de esta sala.' });
        return;
      }
    }

    if (!aiClient) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY no configurada en Settings > Secrets. El sistema continúa operando con IA Local sin conexión.',
      });
      return;
    }

    const imageBase64 = String(body.imageBase64 || '').trim();
    const mimeType =
      body.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
    const cameraName = String(body.cameraName || 'Cámara de Vigilancia').slice(0, 60);
    const locationName = String(body.locationName || 'Zona General').slice(0, 60);

    if (!imageBase64 || imageBase64.length > 2_500_000) {
      res.status(400).json({ error: 'Imagen JPEG/PNG válida requerida para análisis IA.' });
      return;
    }

    try {
      const { result: response, modelUsed } = await runWithGeminiFallback((model) =>
        aiClient.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: imageBase64,
                },
              },
              {
                text: `Analiza este fotograma de la cámara de seguridad "${cameraName}" ubicada en "${locationName}". Identifica personas, objetos relevantes, señales infrarrojas o anomalías de seguridad de forma concisa en español.`,
              },
            ],
          },
          config: {
            systemInstruction:
              'Eres un analizador técnico de videovigilancia y seguridad espacial. Responde exclusivamente en español con precisión objetiva.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
              threatLevel: {
                type: Type.STRING,
                description: 'Uno de: normal, atencion, alerta',
              },
              summary: {
                type: Type.STRING,
                description: 'Resumen claro de lo observado en la escena.',
              },
              entities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Lista breve de personas, puertas, luces IR o equipos detectados.',
              },
              irOrTamperIndicator: {
                type: Type.BOOLEAN,
                description: 'true si se observa posible luz IR externa, obstrucción o manipulación.',
              },
              recommendedAction: {
                type: Type.STRING,
                description: 'Acción recomendada para el operador.',
              },
            },
          },
        },
      }));

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        threatLevel?: string;
        summary?: string;
        entities?: string[];
        irOrTamperIndicator?: boolean;
        recommendedAction?: string;
      };

      const threatLevel =
        parsed.threatLevel === 'alerta' || parsed.threatLevel === 'atencion'
          ? parsed.threatLevel
          : 'normal';

      res.json({
        ok: true,
        modelUsed,
        analysis: {
          threatLevel,
          summary: parsed.summary || 'Análisis completado.',
          entities: Array.isArray(parsed.entities) ? parsed.entities.slice(0, 8) : [],
          irDetected: Boolean(parsed.irOrTamperIndicator),
          recommendedAction: parsed.recommendedAction || 'Continuar monitoreo.',
        },
      });
    } catch (err) {
      const { status, message } = formatGeminiErrorEs(err, 'Error llamando a Gemini Vision.');
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // SERVER-SIDE GEMINI 3D MULTI-PHOTO + AERIAL ANOMALY RECONSTRUCTION ROUTE
  // =========================================================================

  app.post('/api/spatial/reconstruct-anomalies', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        recordBlockedAttempt(
          roomId,
          getClientIp(req),
          sanitizeId(req.headers['x-echomesh-device-id'] || ''),
          'Intento no autorizado de análisis 3D de anomalías',
          req.path
        );
        res.status(401).json({ error: 'Token LAN requerido para analizar este espacio.' });
        return;
      }
    }

    if (!aiClient) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY no configurada en Settings > Secrets. Usando análisis de anormalidades local sin conexión.',
      });
      return;
    }

    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const spanMeters = Number.isFinite(Number(body.spanMeters))
      ? Math.max(4, Math.min(60, Number(body.spanMeters)))
      : 12;
    const telemetrySummary = String(body.telemetrySummary || '').slice(0, 800);

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];

    for (const item of rawImages) {
      const entry = (item ?? {}) as Record<string, unknown>;
      const base64 = String(entry.base64 || '').trim();
      const slot = String(entry.slot || 'angle').slice(0, 20);
      if (!base64 || base64.length > 2_000_000) continue;
      parts.push({ text: `Vista "${slot}" del lugar (escala aprox ${spanMeters}m x ${spanMeters}m):` });
      parts.push({
        inlineData: {
          mimeType: entry.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
          data: base64,
        },
      });
    }

    if (parts.length === 0) {
      res.status(400).json({ error: 'Envía al menos una foto o toma aérea para analizar.' });
      return;
    }

    parts.push({
      text: `Telemetría LiDAR/EMF/RF actual: ${telemetrySummary || 'Sin anomalías previas reportadas'}. Analiza la toma aérea y las vistas del lugar para identificar zonas/locaciones, objetos relevantes y cualquier anormalidad física, estructural, térmica/IR, electromagnética o punto ciego en coordenadas 3D centradas en (0, 0) dentro de ±${(spanMeters / 2).toFixed(1)} metros.`,
    });

    try {
      const { result: response, modelUsed } = await runWithGeminiFallback((model) =>
        aiClient.models.generateContent({
          model,
          contents: { parts },
          config: {
            systemInstruction:
              'Eres un ingeniero de reconstrucción espacial 3D LiDAR/fotogrametría y auditor de anomalías. Responde en español con JSON estructurado.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
              spatialSummary: {
                type: Type.STRING,
                description: 'Descripción general del espacio reconstruido.',
              },
              detectedZones: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    x: { type: Type.NUMBER },
                    z: { type: Type.NUMBER },
                    radiusMeters: { type: Type.NUMBER },
                  },
                },
              },
              anomalies: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    kind: {
                      type: Type.STRING,
                      description:
                        'Uno de: cavidad_estructural, anomalia_emf, emisor_ir_oculto, transmision_rf, diferencia_aerea, obstaculo_no_mapeado',
                    },
                    severity: {
                      type: Type.STRING,
                      description: 'Uno de: baja, media, alta',
                    },
                    x: { type: Type.NUMBER },
                    y: { type: Type.NUMBER },
                    z: { type: Type.NUMBER },
                    detail: { type: Type.STRING },
                    recommendation: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      }));

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        spatialSummary?: string;
        detectedZones?: Array<{ name?: string; x?: number; z?: number; radiusMeters?: number }>;
        anomalies?: Array<{
          title?: string;
          kind?: string;
          severity?: string;
          x?: number;
          y?: number;
          z?: number;
          detail?: string;
          recommendation?: string;
        }>;
      };

      res.json({
        ok: true,
        modelUsed,
        spatialSummary: parsed.spatialSummary || 'Modelo 3D analizado.',
        detectedZones: Array.isArray(parsed.detectedZones)
          ? parsed.detectedZones.slice(0, 8)
          : [],
        anomalies: Array.isArray(parsed.anomalies)
          ? parsed.anomalies.slice(0, 12)
          : [],
      });
    } catch (err) {
      const { status, message } = formatGeminiErrorEs(err, 'Error analizando modelo 3D con Gemini.');
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // SERVER-SIDE GEMINI INTERACTIONS API: FLAT PHOTOS -> REALISTIC 3D ROOM
  // =========================================================================

  app.post('/api/spatial/ai-room-model', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        recordBlockedAttempt(
          roomId,
          getClientIp(req),
          sanitizeId(req.headers['x-echomesh-device-id'] || ''),
          'Intento no autorizado de generación de modelo 3D por IA',
          req.path
        );
        res.status(401).json({ error: 'Token LAN requerido para generar el modelo 3D de esta sala.' });
        return;
      }
    }

    if (!aiClient) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY no configurada en Settings > Secrets. Configura la clave para estimar medidas automáticas con IA.',
      });
      return;
    }

    const rawImages = Array.isArray(body.images) ? body.images.slice(0, 6) : [];
    const requestedName = String(body.roomName || '').trim().slice(0, 60);
    const userHint = String(body.notes || '').trim().slice(0, 400);

    const contentBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [];

    for (const item of rawImages) {
      const entry = (item ?? {}) as Record<string, unknown>;
      const base64 = String(entry.base64 || '').trim();
      const slot = String(entry.slot || 'vista').slice(0, 20);
      if (!base64 || base64.length > 2_500_000) continue;
      contentBlocks.push({
        type: 'text',
        text: `Foto de referencia "${slot}" del espacio:`,
      });
      contentBlocks.push({
        type: 'image',
        mime_type: entry.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
        data: base64,
      });
    }

    if (contentBlocks.length === 0) {
      res.status(400).json({ error: 'Sube al menos una foto de referencia válida.' });
      return;
    }

    contentBlocks.push({
      type: 'text',
      text: `Analiza TODAS estas fotos planas en conjunto para reconstruir una réplica 3D hiper-detallada y realista del cuarto/espacio.${
        requestedName ? ` Nombre sugerido por el usuario: "${requestedName}".` : ''
      }${
        userHint ? ` Notas del usuario: ${userHint}.` : ''
      } Estima con precisión las medidas métricas (ancho X, profundidad Z, altura Y en metros) usando pistas visuales estándar (puertas ~2.05m x 0.85m, camas, sofás, sillas, losetas, enchufes, ventanas). Detecta: (1) colores hex REALES (#rrggbb) de cada pared visible (north/east/south/west), del piso y del techo; (2) textura de las paredes (wallTexture: plaster, paint_matte, brick, concrete, wood_panel o tile) y material del piso (floorMaterial: wood, tile, carpet, concrete o marble); (3) TODOS los detalles arquitectónicos en pared (wallDetails): ventanas (window), puertas (door), cuadros/pinturas con marco (painting), espejos (mirror), repisas flotantes (shelf), TVs montadas (tv_mount), cortinas (curtain), lámparas de muro (sconce) y apagadores/contactos (outlet), indicando en qué pared van (wallSide: north/east/south/west), su posición horizontal relativa (offsetFrac 0.1..0.9), anchoM, altoM, elevación desde el piso (elevationM), color dominante (colorHex), color de marco (frameColorHex) y estilo (styleHint: ej. abstract, landscape, botanical, minimalist, wood, dark); (4) TODOS los muebles y objetos visibles (furniture) incluyendo alfombras, camas, sofás, mesas, escritorios, sillas, burós, armarios, libreros, lámparas, plantas y pantallas, con sus coordenadas (x, z, y) relativas al centro (0,0), dimensiones aproximadas (widthM, depthM, heightM), rotación en grados (rotationDeg), colores hex reales (primaryColorHex y secondaryColorHex) y material (materialHint: wood, fabric, metal, glass, leather, plastic o ceramic).`,
    });

    try {
      const { result: interaction, modelUsed } = await runWithGeminiFallback((model) =>
        aiClient.interactions.create({
          model,
          input: contentBlocks,
          system_instruction:
            'Eres un arquitecto y artista 3D experto en reconstrucción fotorrealista de interiores a partir de fotos. Responde siempre en español con JSON válido exacto. No omitas cuadros, ventanas, puertas, cortinas, repisas, lámparas, plantas ni muebles: describe cada uno con su color hex real, textura/material, tamaño y posición precisa.',
          store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              roomName: { type: 'string', description: 'Nombre descriptivo del cuarto en español.' },
              shape: {
                type: 'string',
                description: 'Uno de: rectangle, square, l_shape, corridor',
              },
              widthMeters: { type: 'number', description: 'Ancho estimado eje X en metros (2.2 a 18.0).' },
              depthMeters: { type: 'number', description: 'Fondo estimado eje Z en metros (2.2 a 18.0).' },
              heightMeters: { type: 'number', description: 'Altura estimada de techo en metros (2.2 a 4.8).' },
              wallMaterial: {
                type: 'string',
                description: 'Material predominante: drywall, concrete o glass',
              },
              wallTexture: {
                type: 'string',
                description: 'Acabado visual de paredes: plaster, paint_matte, brick, concrete, wood_panel o tile',
              },
              floorMaterial: {
                type: 'string',
                description: 'Material del piso: wood, tile, carpet, concrete o marble',
              },
              floorColorHex: { type: 'string', description: 'Color hex real del piso (#rrggbb).' },
              ceilingColorHex: { type: 'string', description: 'Color hex real del techo (#rrggbb).' },
              wallColors: {
                type: 'object',
                properties: {
                  northHex: { type: 'string' },
                  eastHex: { type: 'string' },
                  southHex: { type: 'string' },
                  westHex: { type: 'string' },
                },
                required: ['northHex', 'eastHex', 'southHex', 'westHex'],
              },
              wallDetails: {
                type: 'array',
                description: 'Ventanas, puertas, cuadros, espejos, repisas, cortinas, TVs de pared, lámparas de muro y contactos visibles.',
                items: {
                  type: 'object',
                  properties: {
                    kind: {
                      type: 'string',
                      description: 'Uno de: window, door, painting, mirror, shelf, tv_mount, curtain, sconce, outlet',
                    },
                    wallSide: {
                      type: 'string',
                      description: 'Uno de: north, east, south, west',
                    },
                    offsetFrac: { type: 'number', description: 'Posición horizontal a lo largo del muro (0.1 a 0.9).' },
                    widthM: { type: 'number', description: 'Ancho del elemento en metros.' },
                    heightM: { type: 'number', description: 'Alto del elemento en metros.' },
                    elevationM: { type: 'number', description: 'Altura desde el piso al borde inferior en metros (0 para puertas).' },
                    colorHex: { type: 'string', description: 'Color dominante (#rrggbb) de arte/hoja/cortina/vidrio.' },
                    frameColorHex: { type: 'string', description: 'Color hex (#rrggbb) del marco o moldura.' },
                    label: { type: 'string', description: 'Etiqueta corta en español (ej. Cuadro abstracto, Ventana principal).' },
                    styleHint: { type: 'string', description: 'Estilo opcional: abstract, landscape, botanical, minimalist, wood, dark.' },
                  },
                  required: ['kind', 'wallSide', 'offsetFrac', 'widthM', 'heightM', 'elevationM'],
                },
              },
              furniture: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    category: {
                      type: 'string',
                      description: 'Uno de: mobiliario, puerta_acceso, camara_sensor, equipo_rf, referencia',
                    },
                    x: { type: 'number', description: 'Posición X en metros relativa al centro.' },
                    z: { type: 'number', description: 'Posición Z en metros relativa al centro.' },
                    y: { type: 'number', description: 'Altura Y aproximada del centro del objeto en metros.' },
                    widthM: { type: 'number', description: 'Ancho real estimado del mueble en metros.' },
                    depthM: { type: 'number', description: 'Profundidad real estimada del mueble en metros.' },
                    heightM: { type: 'number', description: 'Altura real estimada del mueble en metros.' },
                    rotationDeg: { type: 'number', description: 'Rotación en grados sobre el eje vertical (-180 a 180).' },
                    primaryColorHex: { type: 'string', description: 'Color hex principal del mueble (#rrggbb).' },
                    secondaryColorHex: { type: 'string', description: 'Color hex secundario/cojines/cubierta/patas (#rrggbb).' },
                    materialHint: {
                      type: 'string',
                      description: 'Uno de: wood, fabric, metal, glass, leather, plastic, ceramic',
                    },
                    notes: { type: 'string' },
                  },
                  required: ['name', 'category', 'x', 'z', 'y'],
                },
              },
              measurementConfidence: {
                type: 'string',
                description: 'Uno de: alta, media, estimada',
              },
              architecturalSummary: {
                type: 'string',
                description: 'Resumen breve en español de la distribución, acabados, cuadros, ventanas y muebles detectados.',
              },
              estimationNotes: {
                type: 'string',
                description: 'Referencia usada para estimar la escala (puertas, muebles, losetas, etc.).',
              },
            },
            required: [
              'roomName',
              'shape',
              'widthMeters',
              'depthMeters',
              'heightMeters',
              'wallMaterial',
              'floorColorHex',
              'ceilingColorHex',
              'wallColors',
              'wallDetails',
              'furniture',
              'measurementConfidence',
              'architecturalSummary',
              'estimationNotes',
            ],
          },
        },
      }));

      const rawJson = (interaction.output_text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({ error: 'El modelo de IA no devolvió medidas válidas.' });
        return;
      }

      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      res.json({ ok: true, modelUsed, model: parsed });
    } catch (err) {
      const { status, message } = formatGeminiErrorEs(
        err,
        'Error analizando las fotos de referencia con Gemini.'
      );
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // SERVER-SIDE GEMINI CAMERA APP SCREENSHOT / STICKER PAIRING EXTRACTOR
  // =========================================================================

  app.post('/api/cameras/extract-pairing-info', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        recordBlockedAttempt(
          roomId,
          getClientIp(req),
          sanitizeId(req.headers['x-echomesh-device-id'] || ''),
          'Intento no autorizado de extracción de vinculación de cámara',
          req.path
        );
        res.status(401).json({ error: 'Token LAN requerido para extraer datos de cámaras.' });
        return;
      }
    }

    if (!aiClient) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY no está configurada en el servidor. Aún puedes pegar el QR, enlace o IP manualmente.',
      });
      return;
    }

    const imageBase64 = String(body.imageBase64 || '').trim();
    const mimeType = body.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
    const vendorHint = String(body.vendorHint || '').slice(0, 32);

    if (!imageBase64 || imageBase64.length > 3_500_000) {
      res.status(400).json({ error: 'Captura JPEG/PNG válida requerida.' });
      return;
    }

    try {
      const { result: interaction, modelUsed } = await runWithGeminiFallback((model) =>
        aiClient.interactions.create({
          model,
          store: false,
        input: [
          {
            type: 'text',
            text: `Analiza esta captura de pantalla de una app de cámaras (Yi IoT / YI Home, V360 Pro / V360L, TP-Link Tapo, EZVIZ, Reolink, Tuya / Smart Life u ONVIF) o foto de la etiqueta/QR físico de una cámara${vendorHint ? ` (pista: ${vendorHint})` : ''}. Extrae únicamente los datos visibles con exactitud; deja cadenas vacías si no aparecen. NUNCA inventes IPs, contraseñas ni códigos de verificación. No incluyas contraseñas ni claves Wi-Fi en la salida; usa verificationCodePresent=true solo si ves un código impreso.`,
          },
          {
            type: 'image',
            data: imageBase64,
            mime_type: mimeType,
          },
        ],
        system_instruction:
          'Eres un lector técnico de configuración de cámaras IP y aplicaciones de videovigilancia. Responde solo en JSON válido conforme al esquema. Jamás inventes datos que no sean visibles en la imagen y jamás devuelvas contraseñas en texto plano.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              vendor: {
                type: 'string',
                enum: [
                  'yi_iot',
                  'v360_pro',
                  'tapo',
                  'ezviz',
                  'reolink',
                  'tuya',
                  'onvif_generic',
                  'rtsp_lan',
                ],
              },
              cameraName: { type: 'string' },
              model: { type: 'string' },
              serialOrUid: { type: 'string' },
              macAddress: { type: 'string' },
              localIp: { type: 'string' },
              port: { type: 'integer' },
              wifiSsid: { type: 'string' },
              firmware: { type: 'string' },
              rtspUrl: { type: 'string' },
              onvifPath: { type: 'string' },
              verificationCodePresent: { type: 'boolean' },
              supportsPtz: { type: 'boolean' },
              supportsTwoWayAudio: { type: 'boolean' },
              supportsIrNightVision: { type: 'boolean' },
              confidence: {
                type: 'string',
                enum: ['alta', 'media', 'estimada'],
              },
              detectedNotes: { type: 'string' },
            },
            required: [
              'vendor',
              'cameraName',
              'model',
              'serialOrUid',
              'macAddress',
              'localIp',
              'port',
              'wifiSsid',
              'firmware',
              'rtspUrl',
              'onvifPath',
              'verificationCodePresent',
              'supportsPtz',
              'supportsTwoWayAudio',
              'supportsIrNightVision',
              'confidence',
              'detectedNotes',
            ],
          },
        },
      }));

      const rawJson = (interaction.output_text ?? '').trim();
      if (!rawJson) {
        res.status(502).json({ error: 'La IA no devolvió datos legibles de la imagen.' });
        return;
      }
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      // Extra safeguard: scrub any accidental inline password in rtspUrl
      if (typeof parsed.rtspUrl === 'string' && /^rtsps?:\/\//i.test(parsed.rtspUrl)) {
        parsed.rtspUrl = parsed.rtspUrl.replace(
          /^(rtsps?:\/\/[^/:@]+):([^@]+)@/i,
          '$1:***@'
        );
      }
      res.json({ ok: true, modelUsed, extracted: parsed });
    } catch (err) {
      const { status, message } = formatGeminiErrorEs(
        err,
        'Error analizando la captura de la app de cámaras.'
      );
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // MESH ROOM & 3D MAP SYNC (ENFORCES ZERO-TRUST TOKEN WHEN ROOM IS CLAIMED)
  // =========================================================================

  app.post('/api/mesh/sync', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const nodeId = sanitizeId(body.nodeId, 64);
    if (!nodeId) {
      res.status(400).json({ error: 'nodeId requerido' });
      return;
    }

    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        recordBlockedAttempt(
          roomId,
          getClientIp(req),
          nodeId,
          'Sincronización Mesh rechazada (sin autorización)',
          req.path
        );
        res.status(401).json({
          error: 'Sala protegida por Escudo Cero-Confianza. Desbloquea o vincula por QR.',
        });
        return;
      }
    }

    let room = rooms.get(roomId);
    if (!room) {
      room = new Map<string, MeshPeerRecord>();
      rooms.set(roomId, room);
    }

    const rawPos = (body.position ?? {}) as Record<string, unknown>;
    const posX = Number.isFinite(Number(rawPos.x)) ? Number(rawPos.x) : 0;
    const posY = Number.isFinite(Number(rawPos.y)) ? Number(rawPos.y) : 1.25;
    const posZ = Number.isFinite(Number(rawPos.z)) ? Number(rawPos.z) : 0;

    const record: MeshPeerRecord = {
      nodeId,
      roomId,
      label: String(body.label || 'Dispositivo Mesh').slice(0, 48),
      platform: String(body.platform || 'Web').slice(0, 32),
      position: { x: posX, y: posY, z: posZ },
      yawDeg: Number.isFinite(Number(body.yawDeg)) ? Number(body.yawDeg) : 0,
      linkType: String(body.linkType || 'desconocido').slice(0, 24),
      rttMs: typeof body.rttMs === 'number' && Number.isFinite(body.rttMs) ? body.rttMs : null,
      downlinkMbps:
        typeof body.downlinkMbps === 'number' && Number.isFinite(body.downlinkMbps)
          ? body.downlinkMbps
          : null,
      magnetometerUt:
        typeof body.magnetometerUt === 'number' && Number.isFinite(body.magnetometerUt)
          ? body.magnetometerUt
          : null,
      detections: Array.isArray(body.detections) ? body.detections.slice(0, 20) : [],
      updatedAt: Date.now(),
    };

    room.set(nodeId, record);
    const peers = getActivePeers(roomId);
    const sharedMap = roomMaps.get(roomId) ?? null;
    res.json({ roomId, serverTimeMs: Date.now(), peers, sharedMap });
  });

  app.post('/api/mesh/map', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const roomId = sanitizeRoomId(body.roomId);
    const nodeId = sanitizeId(body.nodeId || 'local', 64);

    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        recordBlockedAttempt(
          roomId,
          getClientIp(req),
          nodeId,
          'Publicación de Mapa 3D rechazada (sin autorización)',
          req.path
        );
        res.status(401).json({ error: 'No autorizado para modificar el Mapa 3D de esta sala.' });
        return;
      }
    }

    const sharedMap: SharedMapPayload = {
      updatedAt: Date.now(),
      updatedByNodeId: nodeId,
      walls: Array.isArray(body.walls) ? body.walls.slice(0, 120) : [],
      locations: Array.isArray(body.locations) ? body.locations.slice(0, 80) : [],
      definedItems: Array.isArray(body.definedItems)
        ? body.definedItems.slice(0, 150)
        : [],
    };
    roomMaps.set(roomId, sharedMap);
    broadcastToRoom(roomId, { type: 'map:updated', sharedMap }, nodeId);
    res.json({ ok: true, roomId, sharedMap });
  });

  app.get('/api/mesh/room/:roomId', (req: Request, res: Response) => {
    const roomId = sanitizeRoomId(req.params.roomId);
    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        res.status(401).json({ error: 'Sala protegida: token requerido.' });
        return;
      }
    }
    res.json({
      roomId,
      serverTimeMs: Date.now(),
      peers: getActivePeers(roomId),
      sharedMap: roomMaps.get(roomId) ?? null,
    });
  });

  app.delete('/api/mesh/room/:roomId/node/:nodeId', (req: Request, res: Response) => {
    const roomId = sanitizeRoomId(req.params.roomId);
    const secRoom = securityRooms.get(roomId);
    if (secRoom) {
      const token = extractBearerToken(req);
      const verified = token ? verifyDeviceToken(token) : null;
      if (!verified || verified.roomId !== roomId) {
        res.status(401).json({ error: 'No autorizado.' });
        return;
      }
    }
    const nodeId = sanitizeId(req.params.nodeId);
    const room = rooms.get(roomId);
    if (room && nodeId) {
      room.delete(nodeId);
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // AUTHENTICATED WEBSOCKET HUB FOR LAN REALTIME SYNC & WEBRTC CAMERA P2P
  // =========================================================================

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const urlStr = req.url || '/';
    if (!urlStr.startsWith('/ws/lan')) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const url = new URL(req.url || '/ws/lan', 'http://localhost');
    const roomParam = sanitizeRoomId(url.searchParams.get('roomId') || 'SALA-01');
    const deviceParam = sanitizeId(url.searchParams.get('deviceId') || '');
    const ip = getClientIp(req);

    let clientEntry: AuthedWsClient | null = null;

    const authTimeout = setTimeout(() => {
      if (!clientEntry) {
        recordBlockedAttempt(
          roomParam,
          ip,
          deviceParam,
          'WebSocket desconocido sin autenticación inicial',
          '/ws/lan'
        );
        try {
          ws.send(
            JSON.stringify({
              type: 'security:blocked',
              reason: 'Conexión WebSocket rechazada: tiempo de autenticación expirado.',
            })
          );
        } catch {
          // Ignore
        }
        ws.close(4003, 'Unauthorized');
      }
    }, 4000);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        const msgType = String(msg.type || '');

        if (!clientEntry) {
          if (msgType !== 'auth' || typeof msg.token !== 'string') {
            clearTimeout(authTimeout);
            recordBlockedAttempt(
              roomParam,
              ip,
              deviceParam,
              'WebSocket desconocido rechazado (primer mensaje sin token)',
              '/ws/lan'
            );
            ws.close(4003, 'Unauthorized');
            return;
          }

          const verified = verifyDeviceToken(msg.token);
          clearTimeout(authTimeout);
          if (!verified) {
            recordBlockedAttempt(
              roomParam,
              ip,
              deviceParam,
              'WebSocket rechazado: token inválido o revocado',
              '/ws/lan'
            );
            ws.send(
              JSON.stringify({
                type: 'security:blocked',
                reason: 'Conexión WebSocket rechazada: dispositivo no autorizado.',
              })
            );
            ws.close(4003, 'Unauthorized');
            return;
          }

          clientEntry = {
            ws,
            roomId: verified.roomId,
            deviceId: verified.deviceId,
          };
          wsClients.add(clientEntry);
          ws.send(
            JSON.stringify({
              type: 'lan:welcome',
              roomId: verified.roomId,
              deviceId: verified.deviceId,
            })
          );
          return;
        }

        // Re-verify authorization on every incoming message in case device was revoked
        const secRoom = securityRooms.get(clientEntry.roomId);
        if (!secRoom || !secRoom.authorizedDevices.has(clientEntry.deviceId)) {
          ws.close(4003, 'Revoked');
          wsClients.delete(clientEntry);
          return;
        }

        if (
          msgType === 'webrtc:offer' ||
          msgType === 'webrtc:answer' ||
          msgType === 'webrtc:ice'
        ) {
          const targetDeviceId = sanitizeId(msg.targetDeviceId);
          for (const peer of wsClients) {
            if (
              peer.roomId === clientEntry.roomId &&
              peer.deviceId !== clientEntry.deviceId &&
              (!targetDeviceId || peer.deviceId === targetDeviceId) &&
              peer.ws.readyState === WebSocket.OPEN
            ) {
              peer.ws.send(
                JSON.stringify({
                  ...msg,
                  fromDeviceId: clientEntry.deviceId,
                })
              );
            }
          }
        } else if (msgType === 'security:alert') {
          broadcastToRoom(
            clientEntry.roomId,
            {
              type: 'security:alert',
              fromDeviceId: clientEntry.deviceId,
              alert: msg.alert,
            },
            clientEntry.deviceId
          );
        }
      } catch {
        // Ignore malformed payloads
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (clientEntry) {
        wsClients.delete(clientEntry);
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    if (process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (result?.code) {
          res.setHeader('Content-Type', 'application/javascript');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(
            result.code.replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled */'
            )
          );
          return;
        }
      } catch {
        // Fallback to Vite middleware
      }
      next();
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`EchoMesh 3D server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
