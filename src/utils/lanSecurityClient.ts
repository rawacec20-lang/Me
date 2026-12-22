import type {
  AuthorizedLanDevice,
  LanRoomSecurityStatus,
  SecurityCameraDevice,
} from '../engine/types';

export async function fetchLanRoomState(
  roomId: string
): Promise<{ claimed: boolean; bunkerLocked: boolean }> {
  try {
    const res = await fetch(`/api/lan/room/${encodeURIComponent(roomId)}/state`, {
      cache: 'no-store',
    });
    if (!res.ok) return { claimed: false, bunkerLocked: false };
    return (await res.json()) as { claimed: boolean; bunkerLocked: boolean };
  } catch {
    return { claimed: false, bunkerLocked: false };
  }
}

export async function claimLanRoomShield(params: {
  roomId: string;
  deviceId: string;
  passcode: string;
  label: string;
  platform: string;
  fingerprint: string;
}): Promise<{ token: string; device: AuthorizedLanDevice; bunkerLocked: boolean }> {
  const res = await fetch('/api/lan/room/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    error?: string;
    token?: string;
    device?: AuthorizedLanDevice;
    bunkerLocked?: boolean;
  };
  if (!res.ok || !data.token || !data.device) {
    throw new Error(data.error || 'No se pudo activar el Escudo Cero-Confianza.');
  }
  return {
    token: data.token,
    device: data.device,
    bunkerLocked: Boolean(data.bunkerLocked),
  };
}

export async function unlockLanRoomShield(params: {
  roomId: string;
  deviceId: string;
  passcode: string;
  label: string;
  platform: string;
  fingerprint: string;
}): Promise<{ token: string; device: AuthorizedLanDevice; bunkerLocked: boolean }> {
  const res = await fetch('/api/lan/room/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    error?: string;
    token?: string;
    device?: AuthorizedLanDevice;
    bunkerLocked?: boolean;
  };
  if (!res.ok || !data.token || !data.device) {
    throw new Error(data.error || 'No se pudo desbloquear la sala.');
  }
  return {
    token: data.token,
    device: data.device,
    bunkerLocked: Boolean(data.bunkerLocked),
  };
}

export async function issueLanQrPairingTicket(
  token: string,
  deviceId: string,
  purpose: 'local_peer' | 'remote_verified' = 'local_peer'
): Promise<{
  roomId: string;
  ticket: string;
  expiresAt: number;
  hostFingerprint: string;
}> {
  const res = await fetch('/api/lan/room/ticket', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-EchoMesh-Device-Id': deviceId,
    },
    body: JSON.stringify({ purpose }),
  });
  const data = (await res.json()) as {
    error?: string;
    roomId?: string;
    ticket?: string;
    expiresAt?: number;
    hostFingerprint?: string;
  };
  if (!res.ok || !data.ticket || !data.roomId) {
    throw new Error(data.error || 'No se pudo generar el ticket QR.');
  }
  return {
    roomId: data.roomId,
    ticket: data.ticket,
    expiresAt: data.expiresAt || Date.now() + 120000,
    hostFingerprint: data.hostFingerprint || '',
  };
}

export async function redeemLanQrPairingTicket(params: {
  ticket: string;
  roomId?: string;
  deviceId: string;
  label: string;
  platform: string;
  fingerprint: string;
}): Promise<{
  roomId: string;
  token: string;
  device: AuthorizedLanDevice;
  bunkerLocked: boolean;
}> {
  const res = await fetch('/api/lan/room/redeem-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    error?: string;
    roomId?: string;
    token?: string;
    device?: AuthorizedLanDevice;
    bunkerLocked?: boolean;
  };
  if (!res.ok || !data.token || !data.device || !data.roomId) {
    throw new Error(data.error || 'Ticket QR inválido o expirado.');
  }
  return {
    roomId: data.roomId,
    token: data.token,
    device: data.device,
    bunkerLocked: Boolean(data.bunkerLocked),
  };
}

export async function fetchLanSecurityStatus(
  token: string,
  deviceId: string
): Promise<LanRoomSecurityStatus | null> {
  try {
    const res = await fetch('/api/lan/security/status', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-EchoMesh-Device-Id': deviceId,
      },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as LanRoomSecurityStatus;
  } catch {
    return null;
  }
}

export async function toggleLanBunkerLock(
  token: string,
  deviceId: string,
  locked: boolean
): Promise<boolean> {
  const res = await fetch('/api/lan/security/bunker', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-EchoMesh-Device-Id': deviceId,
    },
    body: JSON.stringify({ locked }),
  });
  const data = (await res.json()) as { error?: string; bunkerLocked?: boolean };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo cambiar Modo Búnker.');
  }
  return Boolean(data.bunkerLocked);
}

export async function toggleLanRemoteAccess(
  token: string,
  deviceId: string,
  enabled: boolean
): Promise<{ remoteAccessEnabled: boolean; authorizedDevices: AuthorizedLanDevice[] }> {
  const res = await fetch('/api/lan/security/remote-access', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-EchoMesh-Device-Id': deviceId,
    },
    body: JSON.stringify({ enabled }),
  });
  const data = (await res.json()) as {
    error?: string;
    remoteAccessEnabled?: boolean;
    authorizedDevices?: AuthorizedLanDevice[];
  };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo cambiar el acceso remoto verificado.');
  }
  return {
    remoteAccessEnabled: Boolean(data.remoteAccessEnabled),
    authorizedDevices: data.authorizedDevices ?? [],
  };
}

export async function revokeLanDevice(
  token: string,
  deviceId: string,
  targetDeviceId: string
): Promise<AuthorizedLanDevice[]> {
  const res = await fetch(
    `/api/lan/security/device/${encodeURIComponent(targetDeviceId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-EchoMesh-Device-Id': deviceId,
      },
    }
  );
  const data = (await res.json()) as {
    error?: string;
    authorizedDevices?: AuthorizedLanDevice[];
  };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo revocar el dispositivo.');
  }
  return data.authorizedDevices ?? [];
}

export async function clearLanBlockedLogs(
  token: string,
  deviceId: string
): Promise<void> {
  await fetch('/api/lan/security/clear-logs', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-EchoMesh-Device-Id': deviceId,
    },
  });
}

export async function publishCameraToLanRoom(
  token: string,
  deviceId: string,
  camera: SecurityCameraDevice
): Promise<SecurityCameraDevice[]> {
  const res = await fetch('/api/lan/cameras', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-EchoMesh-Device-Id': deviceId,
    },
    body: JSON.stringify({ camera }),
  });
  const data = (await res.json()) as {
    error?: string;
    cameras?: SecurityCameraDevice[];
  };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo sincronizar la cámara en la red local.');
  }
  return data.cameras ?? [];
}

export async function fetchLanRoomCameras(
  token: string,
  deviceId: string
): Promise<SecurityCameraDevice[]> {
  try {
    const res = await fetch('/api/lan/cameras', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-EchoMesh-Device-Id': deviceId,
      },
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { cameras?: SecurityCameraDevice[] };
    return Array.isArray(data.cameras) ? data.cameras : [];
  } catch {
    return [];
  }
}

export async function deleteCameraFromLanRoom(
  token: string,
  deviceId: string,
  cameraId: string
): Promise<void> {
  await fetch(`/api/lan/cameras/${encodeURIComponent(cameraId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-EchoMesh-Device-Id': deviceId,
    },
  });
}

export async function analyzeCameraFrameWithGemini(params: {
  roomId: string;
  token: string | null;
  deviceId: string;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  cameraName: string;
  locationName: string;
}): Promise<{
  threatLevel: 'normal' | 'atencion' | 'alerta';
  summary: string;
  entities: string[];
  irDetected: boolean;
  recommendedAction: string;
}> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-EchoMesh-Device-Id': params.deviceId,
  };
  if (params.token) {
    headers.Authorization = `Bearer ${params.token}`;
  }
  const res = await fetch('/api/cameras/ai-analyze', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      roomId: params.roomId,
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      cameraName: params.cameraName,
      locationName: params.locationName,
    }),
  });
  const data = (await res.json()) as {
    error?: string;
    analysis?: {
      threatLevel: 'normal' | 'atencion' | 'alerta';
      summary: string;
      entities: string[];
      irDetected: boolean;
      recommendedAction: string;
    };
  };
  if (!res.ok || !data.analysis) {
    throw new Error(data.error || 'No se pudo completar el análisis de Gemini Vision.');
  }
  return data.analysis;
}

export async function analyzeSpatialReconstructWithGemini(params: {
  roomId: string;
  token: string | null;
  deviceId: string;
  spanMeters: number;
  telemetrySummary: string;
  images: Array<{
    slot: string;
    base64: string;
    mimeType: 'image/jpeg' | 'image/png';
  }>;
}): Promise<{
  spatialSummary: string;
  detectedZones: Array<{ name: string; x: number; z: number; radiusMeters: number }>;
  anomalies: Array<{
    title: string;
    kind: string;
    severity: 'baja' | 'media' | 'alta';
    x: number;
    y: number;
    z: number;
    detail: string;
    recommendation: string;
  }>;
}> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-EchoMesh-Device-Id': params.deviceId,
  };
  if (params.token) {
    headers.Authorization = `Bearer ${params.token}`;
  }
  const res = await fetch('/api/spatial/reconstruct-anomalies', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      roomId: params.roomId,
      spanMeters: params.spanMeters,
      telemetrySummary: params.telemetrySummary,
      images: params.images,
    }),
  });
  const data = (await res.json()) as {
    error?: string;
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
  if (!res.ok) {
    throw new Error(
      data.error || 'No se pudo completar el análisis 3D de anomalías con Gemini.'
    );
  }
  return {
    spatialSummary: data.spatialSummary || 'Análisis 3D completado.',
    detectedZones: (data.detectedZones ?? []).map((z) => ({
      name: String(z.name || 'Zona Detectada'),
      x: Number.isFinite(Number(z.x)) ? Number(z.x) : 0,
      z: Number.isFinite(Number(z.z)) ? Number(z.z) : 0,
      radiusMeters: Number.isFinite(Number(z.radiusMeters)) ? Number(z.radiusMeters) : 2.2,
    })),
    anomalies: (data.anomalies ?? []).map((a) => ({
      title: String(a.title || 'Anomalía Espacial'),
      kind: String(a.kind || 'anomalia_emf'),
      severity: a.severity === 'alta' || a.severity === 'media' ? a.severity : 'baja',
      x: Number.isFinite(Number(a.x)) ? Number(a.x) : 0,
      y: Number.isFinite(Number(a.y)) ? Number(a.y) : 1.2,
      z: Number.isFinite(Number(a.z)) ? Number(a.z) : 0,
      detail: String(a.detail || ''),
      recommendation: String(a.recommendation || 'Inspeccionar en Mapa 3D.'),
    })),
  };
}

export interface AiRoomModelWallDetail {
  kind:
    | 'window'
    | 'door'
    | 'painting'
    | 'mirror'
    | 'shelf'
    | 'tv_mount'
    | 'curtain'
    | 'sconce'
    | 'outlet';
  wallSide: 'north' | 'east' | 'south' | 'west';
  offsetFrac: number;
  widthM: number;
  heightM: number;
  elevationM: number;
  colorHex?: string;
  frameColorHex?: string;
  label?: string;
  styleHint?: string;
}

export interface AiRoomModelEstimation {
  roomName: string;
  shape: 'rectangle' | 'square' | 'l_shape' | 'corridor';
  widthMeters: number;
  depthMeters: number;
  heightMeters: number;
  wallMaterial: 'drywall' | 'concrete' | 'glass';
  wallTexture?: 'plaster' | 'paint_matte' | 'brick' | 'concrete' | 'wood_panel' | 'tile';
  floorMaterial?: 'wood' | 'tile' | 'carpet' | 'concrete' | 'marble';
  floorColorHex: string;
  ceilingColorHex: string;
  wallColors: {
    northHex: string;
    eastHex: string;
    southHex: string;
    westHex: string;
  };
  wallDetails?: AiRoomModelWallDetail[];
  furniture: Array<{
    name: string;
    category: 'mobiliario' | 'puerta_acceso' | 'camara_sensor' | 'equipo_rf' | 'referencia';
    x: number;
    z: number;
    y: number;
    widthM?: number;
    depthM?: number;
    heightM?: number;
    rotationDeg?: number;
    primaryColorHex?: string;
    secondaryColorHex?: string;
    materialHint?: 'wood' | 'fabric' | 'metal' | 'glass' | 'leather' | 'plastic' | 'ceramic';
    notes?: string;
  }>;
  measurementConfidence: 'alta' | 'media' | 'estimada';
  architecturalSummary: string;
  estimationNotes: string;
}

const SAFE_HEX_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeHex(val: unknown, fallback: string): string {
  const s = String(val ?? '').trim();
  return SAFE_HEX_RE.test(s) ? s.toLowerCase() : fallback;
}

const VALID_WALL_TEXTURES = new Set([
  'plaster',
  'paint_matte',
  'brick',
  'concrete',
  'wood_panel',
  'tile',
]);
const VALID_FLOOR_MATERIALS = new Set(['wood', 'tile', 'carpet', 'concrete', 'marble']);
const VALID_FURN_MATERIALS = new Set([
  'wood',
  'fabric',
  'metal',
  'glass',
  'leather',
  'plastic',
  'ceramic',
]);
const VALID_WALL_DETAIL_KINDS = new Set([
  'window',
  'door',
  'painting',
  'mirror',
  'shelf',
  'tv_mount',
  'curtain',
  'sconce',
  'outlet',
]);
const VALID_WALL_SIDES = new Set(['north', 'east', 'south', 'west']);

export async function generateAiRoomModelFromPhotos(params: {
  roomId: string;
  token: string | null;
  deviceId: string;
  roomName?: string;
  notes?: string;
  images: Array<{
    slot: string;
    base64: string;
    mimeType: 'image/jpeg' | 'image/png';
  }>;
}): Promise<AiRoomModelEstimation> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-EchoMesh-Device-Id': params.deviceId,
  };
  if (params.token) {
    headers.Authorization = `Bearer ${params.token}`;
  }
  const res = await fetch('/api/spatial/ai-room-model', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      roomId: params.roomId,
      roomName: params.roomName,
      notes: params.notes,
      images: params.images,
    }),
  });
  const data = (await res.json()) as {
    error?: string;
    model?: Record<string, unknown>;
  };
  if (!res.ok || !data.model) {
    throw new Error(
      data.error || 'No se pudo estimar el modelo 3D del cuarto con IA.'
    );
  }
  const m = data.model;
  const rawWc = (m.wallColors ?? {}) as Record<string, unknown>;
  const clampNum = (v: unknown, min: number, max: number, fb: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Number(Math.max(min, Math.min(max, n)).toFixed(2));
  };
  const shapeRaw = String(m.shape ?? 'rectangle');
  const shape: AiRoomModelEstimation['shape'] =
    shapeRaw === 'square' || shapeRaw === 'l_shape' || shapeRaw === 'corridor'
      ? shapeRaw
      : 'rectangle';
  const matRaw = String(m.wallMaterial ?? 'drywall');
  const wallMaterial: AiRoomModelEstimation['wallMaterial'] =
    matRaw === 'concrete' || matRaw === 'glass' ? matRaw : 'drywall';
  const wtRaw = String(m.wallTexture ?? '');
  const wallTexture = VALID_WALL_TEXTURES.has(wtRaw)
    ? (wtRaw as NonNullable<AiRoomModelEstimation['wallTexture']>)
    : wallMaterial === 'concrete'
      ? 'concrete'
      : 'plaster';
  const fmRaw = String(m.floorMaterial ?? '');
  const floorMaterial = VALID_FLOOR_MATERIALS.has(fmRaw)
    ? (fmRaw as NonNullable<AiRoomModelEstimation['floorMaterial']>)
    : 'tile';
  const confRaw = String(m.measurementConfidence ?? 'estimada');
  const measurementConfidence: AiRoomModelEstimation['measurementConfidence'] =
    confRaw === 'alta' || confRaw === 'media' ? confRaw : 'estimada';

  const rawDetails = Array.isArray(m.wallDetails) ? m.wallDetails.slice(0, 28) : [];
  const wallDetails: AiRoomModelWallDetail[] = rawDetails.map((entry, idx) => {
    const d = (entry ?? {}) as Record<string, unknown>;
    const kindRaw = String(d.kind ?? 'painting');
    const kind = VALID_WALL_DETAIL_KINDS.has(kindRaw)
      ? (kindRaw as AiRoomModelWallDetail['kind'])
      : 'painting';
    const sideRaw = String(d.wallSide ?? 'north');
    const wallSide = VALID_WALL_SIDES.has(sideRaw)
      ? (sideRaw as AiRoomModelWallDetail['wallSide'])
      : 'north';
    return {
      kind,
      wallSide,
      offsetFrac: clampNum(d.offsetFrac, 0.1, 0.9, 0.5),
      widthM: clampNum(d.widthM, 0.15, 3.6, kind === 'door' ? 0.9 : kind === 'window' ? 1.4 : 0.9),
      heightM: clampNum(d.heightM, 0.15, 2.6, kind === 'door' ? 2.05 : kind === 'window' ? 1.2 : 0.7),
      elevationM: clampNum(d.elevationM, 0, 2.8, kind === 'door' ? 0 : kind === 'window' ? 0.95 : 1.25),
      colorHex: d.colorHex ? sanitizeHex(d.colorHex, '#64748b') : undefined,
      frameColorHex: d.frameColorHex ? sanitizeHex(d.frameColorHex, '#3f2e21') : undefined,
      label: d.label ? String(d.label).slice(0, 40) : `${kind} ${idx + 1}`,
      styleHint: d.styleHint ? String(d.styleHint).slice(0, 32) : undefined,
    };
  });

  const rawFurn = Array.isArray(m.furniture) ? m.furniture.slice(0, 28) : [];
  const furniture: AiRoomModelEstimation['furniture'] = rawFurn.map((entry, idx) => {
    const f = (entry ?? {}) as Record<string, unknown>;
    const catRaw = String(f.category ?? 'mobiliario');
    const category: AiRoomModelEstimation['furniture'][number]['category'] =
      catRaw === 'puerta_acceso' ||
      catRaw === 'camara_sensor' ||
      catRaw === 'equipo_rf' ||
      catRaw === 'referencia'
        ? catRaw
        : 'mobiliario';
    const mhRaw = String(f.materialHint ?? '');
    const materialHint = VALID_FURN_MATERIALS.has(mhRaw)
      ? (mhRaw as NonNullable<AiRoomModelEstimation['furniture'][number]['materialHint']>)
      : undefined;
    return {
      name: String(f.name || `Objeto ${idx + 1}`).slice(0, 48),
      category,
      x: clampNum(f.x, -9, 9, 0),
      z: clampNum(f.z, -9, 9, 0),
      y: clampNum(f.y, 0.05, 3.2, 0.6),
      widthM: f.widthM !== undefined ? clampNum(f.widthM, 0.25, 4.5, 1.0) : undefined,
      depthM: f.depthM !== undefined ? clampNum(f.depthM, 0.2, 4.5, 0.7) : undefined,
      heightM: f.heightM !== undefined ? clampNum(f.heightM, 0.04, 2.8, 0.8) : undefined,
      rotationDeg: f.rotationDeg !== undefined ? clampNum(f.rotationDeg, -180, 180, 0) : undefined,
      primaryColorHex: f.primaryColorHex ? sanitizeHex(f.primaryColorHex, '#64748b') : undefined,
      secondaryColorHex: f.secondaryColorHex ? sanitizeHex(f.secondaryColorHex, '#cbd5e1') : undefined,
      materialHint,
      notes: f.notes ? String(f.notes).slice(0, 140) : undefined,
    };
  });

  return {
    roomName: String(m.roomName || params.roomName || 'Espacio 3D IA').slice(0, 60),
    shape,
    widthMeters: clampNum(m.widthMeters, 2.0, 18.0, 4.8),
    depthMeters: clampNum(m.depthMeters, 2.0, 18.0, 4.2),
    heightMeters: clampNum(m.heightMeters, 2.2, 4.8, 2.7),
    wallMaterial,
    wallTexture,
    floorMaterial,
    floorColorHex: sanitizeHex(m.floorColorHex, '#64748b'),
    ceilingColorHex: sanitizeHex(m.ceilingColorHex, '#e2e8f0'),
    wallColors: {
      northHex: sanitizeHex(rawWc.northHex, '#cbd5e1'),
      eastHex: sanitizeHex(rawWc.eastHex, '#cbd5e1'),
      southHex: sanitizeHex(rawWc.southHex, '#cbd5e1'),
      westHex: sanitizeHex(rawWc.westHex, '#cbd5e1'),
    },
    wallDetails,
    furniture,
    measurementConfidence,
    architecturalSummary: String(m.architecturalSummary || 'Distribución 3D estimada desde fotos planas.').slice(0, 280),
    estimationNotes: String(m.estimationNotes || 'Escala estimada por referencia visual; puedes medir esquinas exactas en el visor 3D.').slice(0, 240),
  };
}

export interface ExtractedCameraPairingInfo {
  vendor:
    | 'yi_iot'
    | 'v360_pro'
    | 'tapo'
    | 'ezviz'
    | 'reolink'
    | 'tuya'
    | 'onvif_generic'
    | 'rtsp_lan';
  cameraName: string;
  model: string;
  serialOrUid: string;
  macAddress: string;
  localIp: string;
  port: number;
  wifiSsid: string;
  firmware: string;
  rtspUrl: string;
  onvifPath: string;
  verificationCodePresent: boolean;
  supportsPtz: boolean;
  supportsTwoWayAudio: boolean;
  supportsIrNightVision: boolean;
  confidence: 'alta' | 'media' | 'estimada';
  detectedNotes: string;
}

const VALID_CAM_VENDORS = new Set([
  'yi_iot',
  'v360_pro',
  'tapo',
  'ezviz',
  'reolink',
  'tuya',
  'onvif_generic',
  'rtsp_lan',
]);

export async function extractCameraPairingInfoFromImage(params: {
  roomId: string;
  token: string | null;
  deviceId: string;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  vendorHint?: string;
}): Promise<ExtractedCameraPairingInfo> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-EchoMesh-Device-Id': params.deviceId,
  };
  if (params.token) {
    headers.Authorization = `Bearer ${params.token}`;
  }
  const res = await fetch('/api/cameras/extract-pairing-info', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      roomId: params.roomId,
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      vendorHint: params.vendorHint,
    }),
  });
  const data = (await res.json()) as {
    error?: string;
    extracted?: Record<string, unknown>;
  };
  if (!res.ok || !data.extracted) {
    throw new Error(
      data.error || 'No se pudo leer la información de la captura.'
    );
  }
  const e = data.extracted;
  const vendorRaw = String(e.vendor ?? 'rtsp_lan');
  const vendor = (
    VALID_CAM_VENDORS.has(vendorRaw) ? vendorRaw : 'rtsp_lan'
  ) as ExtractedCameraPairingInfo['vendor'];
  const rawPort = Number(e.port);
  const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? Math.round(rawPort) : 0;
  const confRaw = String(e.confidence ?? 'estimada');
  const confidence: ExtractedCameraPairingInfo['confidence'] =
    confRaw === 'alta' || confRaw === 'media' ? confRaw : 'estimada';

  const rawRtsp = String(e.rtspUrl ?? '').trim().slice(0, 220);
  const safeRtsp = /^rtsps?:\/\//i.test(rawRtsp)
    ? rawRtsp.replace(/^(rtsps?:\/\/[^/:@]+):([^@]+)@/i, '$1:***@')
    : '';

  return {
    vendor,
    cameraName: String(e.cameraName ?? '').trim().slice(0, 60),
    model: String(e.model ?? '').trim().slice(0, 60),
    serialOrUid: String(e.serialOrUid ?? '').trim().slice(0, 64),
    macAddress: String(e.macAddress ?? '').trim().toUpperCase().slice(0, 24),
    localIp: String(e.localIp ?? '').trim().slice(0, 48),
    port,
    wifiSsid: String(e.wifiSsid ?? '').trim().slice(0, 64),
    firmware: String(e.firmware ?? '').trim().slice(0, 48),
    rtspUrl: safeRtsp,
    onvifPath: String(e.onvifPath ?? '').trim().slice(0, 80),
    verificationCodePresent: Boolean(e.verificationCodePresent),
    supportsPtz: Boolean(e.supportsPtz),
    supportsTwoWayAudio: Boolean(e.supportsTwoWayAudio),
    supportsIrNightVision: Boolean(e.supportsIrNightVision),
    confidence,
    detectedNotes: String(e.detectedNotes ?? '').trim().slice(0, 240),
  };
}
