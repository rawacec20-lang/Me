import type {
  OpticalLensMode,
  SecurityCameraDevice,
  SecurityCameraProtocol,
} from './types';
import {
  createDeviceDossier,
  type OmniskanDeviceDossier,
  type OmniskanVendorId,
} from './deviceManager';
import { sanitizeCameraStreamUrl } from '../utils/zeroTrustVault';

export type CameraAppVendorId =
  | 'yi_iot'
  | 'v360_pro'
  | 'tapo'
  | 'ezviz'
  | 'reolink'
  | 'tuya'
  | 'onvif_generic'
  | 'rtsp_lan'
  | 'usb_uvc';

export type CameraConnectionReadiness =
  | 'direct_browser_live'
  | 'needs_local_rtsp_gateway'
  | 'needs_app_local_enable'
  | 'needs_official_sdk';

export interface CameraVendorProfile {
  id: CameraAppVendorId;
  appName: string;
  shortLabel: string;
  colorClass: string;
  defaultPorts: number[];
  onvifPort: number | null;
  rtspPort: number;
  httpPort: number;
  rtspTemplates: string[];
  httpSnapshotTemplates: string[];
  supportsOnvif: boolean;
  supportsDirectRtsp: boolean;
  supportsPtz: boolean;
  supportsTwoWayAudio: boolean;
  defaultReadiness: CameraConnectionReadiness;
  setupSteps: string[];
  honestNote: string;
}

export const CAMERA_VENDOR_PROFILES: CameraVendorProfile[] = [
  {
    id: 'yi_iot',
    appName: 'YI IoT / YI Home',
    shortLabel: 'Yi IoT',
    colorClass: 'border-rose-500/50 text-rose-200',
    defaultPorts: [554, 80, 8080],
    onvifPort: null,
    rtspPort: 554,
    httpPort: 8080,
    rtspTemplates: [
      'rtsp://{user}:{pass}@{ip}:554/ch0_0.h264',
      'rtsp://{user}:{pass}@{ip}:554/ch0_1.h264',
      'rtsp://{ip}:554/live/ch00_0',
    ],
    httpSnapshotTemplates: [
      'http://{ip}:8080/cgi-bin/snapshot.sh',
      'http://{ip}/video',
    ],
    supportsOnvif: false,
    supportsDirectRtsp: false,
    supportsPtz: true,
    supportsTwoWayAudio: true,
    defaultReadiness: 'needs_official_sdk',
    setupSteps: [
      'Sube una captura de Ajustes → Información de la cámara en la app YI IoT o la foto del QR/etiqueta trasera.',
      'OMNISKAN extrae automáticamente modelo, UID, MAC, firmware, IP local y red Wi-Fi.',
      'El firmware oficial de YI IoT no expone RTSP abierto; si tu cámara tiene RTSP local habilitado o pasarela MediaMTX, el enlace queda listo al instante.',
    ],
    honestNote:
      'Las cámaras YI IoT usan nube cifrada propia. El navegador no puede leer sesiones privadas de la app; usa pasarela RTSP local (si el modelo lo permite) o nodo WebRTC / cámara USB.',
  },
  {
    id: 'v360_pro',
    appName: 'V360 Pro / V360L',
    shortLabel: 'V360 Pro',
    colorClass: 'border-cyan-500/50 text-cyan-200',
    defaultPorts: [554, 8899, 80, 8080],
    onvifPort: 8899,
    rtspPort: 554,
    httpPort: 80,
    rtspTemplates: [
      'rtsp://{user}:{pass}@{ip}:554/stream1',
      'rtsp://{user}:{pass}@{ip}:554/live/ch00_0',
      'rtsp://{user}:{pass}@{ip}:554/onvif1',
    ],
    httpSnapshotTemplates: [
      'http://{ip}:80/snapshot.jpg',
      'http://{ip}:8080/video',
    ],
    supportsOnvif: true,
    supportsDirectRtsp: true,
    supportsPtz: true,
    supportsTwoWayAudio: true,
    defaultReadiness: 'needs_app_local_enable',
    setupSteps: [
      'En V360 Pro entra a Configuración → Red / Avanzado y activa ONVIF o contraseña local si tu firmware lo incluye.',
      'Sube una captura de la pantalla de información o la etiqueta QR para extraer IP, modelo y UID.',
      'Descarga el Puente Local OMNISKAN o configura MediaMTX para convertir el flujo RTSP a vídeo en vivo en el navegador.',
    ],
    honestNote:
      'La disponibilidad de ONVIF/RTSP en V360L/V360 Pro depende de la versión de firmware del fabricante.',
  },
  {
    id: 'tapo',
    appName: 'TP-Link Tapo',
    shortLabel: 'Tapo',
    colorClass: 'border-teal-500/50 text-teal-200',
    defaultPorts: [554, 2020, 443],
    onvifPort: 2020,
    rtspPort: 554,
    httpPort: 80,
    rtspTemplates: [
      'rtsp://{user}:{pass}@{ip}:554/stream1',
      'rtsp://{user}:{pass}@{ip}:554/stream2',
    ],
    httpSnapshotTemplates: ['http://{ip}:80/'],
    supportsOnvif: true,
    supportsDirectRtsp: true,
    supportsPtz: true,
    supportsTwoWayAudio: true,
    defaultReadiness: 'needs_local_rtsp_gateway',
    setupSteps: [
      'En la app Tapo ve a Ajustes → Avanzado → Cuenta de cámara y crea un usuario/clave local.',
      'Sube captura de Información del dispositivo para rellenar modelo, IP y MAC.',
      'Con MediaMTX / Puente Local OMNISKAN el flujo RTSP (/stream1) se convierte a WebRTC/HLS en vivo.',
    ],
    honestNote:
      'Las cámaras Tapo soportan ONVIF (puerto 2020) y RTSP (puerto 554) de forma oficial en red local.',
  },
  {
    id: 'ezviz',
    appName: 'EZVIZ',
    shortLabel: 'EZVIZ',
    colorClass: 'border-blue-500/50 text-blue-200',
    defaultPorts: [554, 8000, 80],
    onvifPort: 80,
    rtspPort: 554,
    httpPort: 80,
    rtspTemplates: [
      'rtsp://admin:{code}@{ip}:554/h264/ch1/main/av_stream',
      'rtsp://admin:{code}@{ip}:554/h264/ch1/sub/av_stream',
    ],
    httpSnapshotTemplates: ['http://{ip}:80/'],
    supportsOnvif: false,
    supportsDirectRtsp: true,
    supportsPtz: true,
    supportsTwoWayAudio: true,
    defaultReadiness: 'needs_local_rtsp_gateway',
    setupSteps: [
      'Toma foto de la etiqueta inferior con el Serial y el Código de verificación de 6 letras.',
      'En la app EZVIZ activa LAN Live View si deseas acceso local.',
      'Usa la pasarela RTSP local (MediaMTX) con el código como clave RTSP.',
    ],
    honestNote:
      'La clave RTSP por defecto suele ser el código de verificación impreso en la etiqueta de la cámara.',
  },
  {
    id: 'reolink',
    appName: 'Reolink',
    shortLabel: 'Reolink',
    colorClass: 'border-sky-500/50 text-sky-200',
    defaultPorts: [554, 8000, 80, 443],
    onvifPort: 8000,
    rtspPort: 554,
    httpPort: 80,
    rtspTemplates: [
      'rtsp://{user}:{pass}@{ip}:554/h264Preview_01_main',
      'rtsp://{user}:{pass}@{ip}:554/h264Preview_01_sub',
    ],
    httpSnapshotTemplates: [
      'http://{ip}/cgi-bin/api.cgi?cmd=Snap&channel=0',
    ],
    supportsOnvif: true,
    supportsDirectRtsp: true,
    supportsPtz: true,
    supportsTwoWayAudio: true,
    defaultReadiness: 'needs_local_rtsp_gateway',
    setupSteps: [
      'Activa RTSP, ONVIF y HTTP en Configuración → Red → Avanzado → Ajustes de servidor.',
      'Sube captura de Información del dispositivo o pega la IP local.',
      'Soporta instantáneas HTTP locales y RTSP/ONVIF completo.',
    ],
    honestNote:
      'Reolink ofrece excelente soporte local RTSP, ONVIF y snapshot HTTP.',
  },
  {
    id: 'tuya',
    appName: 'Tuya / Smart Life',
    shortLabel: 'Tuya / Smart Life',
    colorClass: 'border-amber-500/50 text-amber-200',
    defaultPorts: [554, 8554, 80, 6668],
    onvifPort: 80,
    rtspPort: 554,
    httpPort: 80,
    rtspTemplates: [
      'rtsp://{user}:{pass}@{ip}:554/stream1',
      'rtsp://{user}:{pass}@{ip}:8554/Streaming/Channels/101',
    ],
    httpSnapshotTemplates: ['http://{ip}:80/'],
    supportsOnvif: false,
    supportsDirectRtsp: false,
    supportsPtz: true,
    supportsTwoWayAudio: true,
    defaultReadiness: 'needs_app_local_enable',
    setupSteps: [
      'Sube captura de Información del dispositivo en Tuya/Smart Life (Device ID, IP, MAC).',
      'Si tu modelo incluye la opción ONVIF en ajustes, actívala para obtener RTSP local.',
      'De lo contrario requiere SDK oficial de Tuya Cloud autorizado.',
    ],
    honestNote:
      'Solo algunos modelos Tuya/Smart Life habilitan ONVIF/RTSP en red local.',
  },
  {
    id: 'onvif_generic',
    appName: 'ONVIF Genérico (IP)',
    shortLabel: 'ONVIF / IP',
    colorClass: 'border-emerald-500/50 text-emerald-200',
    defaultPorts: [554, 80, 8899, 8000, 8080],
    onvifPort: 80,
    rtspPort: 554,
    httpPort: 80,
    rtspTemplates: [
      'rtsp://{user}:{pass}@{ip}:554/stream1',
      'rtsp://{user}:{pass}@{ip}:554/Streaming/Channels/101',
      'rtsp://{user}:{pass}@{ip}:554/cam/realmonitor?channel=1&subtype=0',
    ],
    httpSnapshotTemplates: [
      'http://{ip}:80/snapshot.jpg',
      'http://{ip}:8080/video',
    ],
    supportsOnvif: true,
    supportsDirectRtsp: true,
    supportsPtz: true,
    supportsTwoWayAudio: true,
    defaultReadiness: 'needs_local_rtsp_gateway',
    setupSteps: [
      'Ejecuta el Puente Local OMNISKAN en tu red Wi-Fi para autodescubrir todas las cámaras ONVIF por WS-Discovery.',
      'También puedes ingresar la IP o subir la foto de la etiqueta de la cámara.',
      'Los flujos RTSP pasan por MediaMTX para reproducirse fluidamente en vivo.',
    ],
    honestNote:
      'Estándar abierto compatible con Hikvision, Dahua, Amcrest, Uniview y cámaras IP ONVIF Profile S/T/G.',
  },
  {
    id: 'rtsp_lan',
    appName: 'Flujo RTSP / HTTP / MJPEG',
    shortLabel: 'RTSP / MJPEG',
    colorClass: 'border-violet-500/50 text-violet-200',
    defaultPorts: [554, 8080, 8081, 80],
    onvifPort: null,
    rtspPort: 554,
    httpPort: 8080,
    rtspTemplates: [
      'rtsp://{user}:{pass}@{ip}:554/stream1',
      'http://{ip}:8080/video',
      'http://{ip}:8081/mjpeg',
    ],
    httpSnapshotTemplates: [
      'http://{ip}:8080/video',
      'http://{ip}:8080/shot.jpg',
    ],
    supportsOnvif: false,
    supportsDirectRtsp: true,
    supportsPtz: false,
    supportsTwoWayAudio: false,
    defaultReadiness: 'direct_browser_live',
    setupSteps: [
      'Pega una URL http:// (MJPEG / HLS / MP4) para vista directa en el navegador o rtsp:// para usar con MediaMTX.',
      'Usa "Probar Enlace en Vivo" para confirmar si el navegador puede mostrar la imagen.',
    ],
    honestNote:
      'HTTP/MJPEG y WebRTC/HLS funcionan directo en el navegador; RTSP TCP requiere pasarela local MediaMTX.',
  },
  {
    id: 'usb_uvc',
    appName: 'Cámara USB / Webcam / UVC',
    shortLabel: 'USB / Web',
    colorClass: 'border-lime-500/50 text-lime-200',
    defaultPorts: [],
    onvifPort: null,
    rtspPort: 0,
    httpPort: 0,
    rtspTemplates: [],
    httpSnapshotTemplates: [],
    supportsOnvif: false,
    supportsDirectRtsp: false,
    supportsPtz: false,
    supportsTwoWayAudio: false,
    defaultReadiness: 'direct_browser_live',
    setupSteps: [
      'Pulsa "Detectar Cámaras USB / Equipo" para listar automáticamente todas las cámaras conectadas.',
      'Selecciona la cámara deseada y vincúlala en un clic: funcionará en vivo al instante.',
    ],
    honestNote:
      'Acceso directo de baja latencia mediante el navegador sin necesitar servidor ni Internet.',
  },
];

export function getVendorProfile(vendor: CameraAppVendorId): CameraVendorProfile {
  return (
    CAMERA_VENDOR_PROFILES.find((v) => v.id === vendor) ??
    CAMERA_VENDOR_PROFILES[CAMERA_VENDOR_PROFILES.length - 2]
  );
}

export interface ParsedVendorPairingData {
  vendor: CameraAppVendorId;
  appName: string;
  cameraName: string;
  model: string;
  serialOrUid: string;
  macAddress: string;
  localIp: string;
  port: number;
  wifiSsid: string;
  firmware: string;
  rtspUrl: string;
  httpStreamUrl: string;
  onvifPath: string;
  candidateRtspUrls: string[];
  candidateHttpUrls: string[];
  capabilities: {
    ptz: boolean;
    twoWayAudio: boolean;
    irNightVision: boolean;
    hd1080p: boolean;
  };
  readiness: CameraConnectionReadiness;
  setupSteps: string[];
  honestNote: string;
  source: 'qr_or_text' | 'ai_screenshot' | 'usb_auto';
  deviceId?: string;
  confidence?: 'alta' | 'media' | 'estimada';
}

export function buildCandidateUrlsForIp(params: {
  vendor: CameraAppVendorId;
  ip: string;
  port?: number;
  username?: string;
  hasPasswordPlaceholder?: boolean;
}): { rtsp: string[]; http: string[] } {
  const cleanIp = params.ip.trim();
  if (!cleanIp || cleanIp === 'USB-Direct' || cleanIp === 'LAN') {
    return { rtsp: [], http: [] };
  }
  const profile = getVendorProfile(params.vendor);
  const user = (params.username || 'admin').replace(/[^a-zA-Z0-9._-]/g, '') || 'admin';
  const pass = params.hasPasswordPlaceholder === false ? '' : 'CLAVE';

  const fill = (tpl: string) =>
    tpl
      .replace(/\{ip\}/g, cleanIp)
      .replace(/\{user\}/g, user)
      .replace(/\{pass\}/g, pass)
      .replace(/\{code\}/g, 'CODIGO');

  const rtsp = profile.rtspTemplates.map(fill);
  const http = profile.httpSnapshotTemplates.map((tpl) => {
    const filled = fill(tpl);
    if (params.port && params.port !== 80 && params.port !== 554 && filled.includes(`://${cleanIp}/`)) {
      return filled.replace(`://${cleanIp}/`, `://${cleanIp}:${params.port}/`);
    }
    return filled;
  });

  return { rtsp, http };
}

function detectVendorFromText(lower: string): CameraAppVendorId {
  if (lower.includes('yi-lan-pair') || lower.includes('yihome') || lower.includes('yi iot') || lower.includes('yiiot.net') || lower.includes('yitechnology') || lower.startsWith('yi://')) {
    return 'yi_iot';
  }
  if (lower.includes('v360') || lower.includes('v380')) {
    return 'v360_pro';
  }
  if (lower.includes('tapo') || lower.includes('tplink') || lower.includes('tp-link')) {
    return 'tapo';
  }
  if (lower.includes('ezviz') || lower.includes('hikvision') || lower.includes('h264/ch1')) {
    return 'ezviz';
  }
  if (lower.includes('reolink') || lower.includes('h264preview')) {
    return 'reolink';
  }
  if (lower.includes('tuya') || lower.includes('smartlife') || lower.includes('smart life')) {
    return 'tuya';
  }
  if (lower.includes('onvif')) {
    return 'onvif_generic';
  }
  return 'rtsp_lan';
}

export function extractLocalIpFromText(text: string): string {
  const match = text.match(/\b((?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3})\b/);
  return match?.[1] ?? '';
}

export function extractMacFromText(text: string): string {
  const match = text.match(/\b([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5}|[0-9A-Fa-f]{2}(?:-[0-9A-Fa-f]{2}){5})\b/);
  return match?.[1]?.toUpperCase().replace(/-/g, ':') ?? '';
}

/**
 * Parses QR payloads, vendor deep links, RTSP/HTTP URLs, Wi-Fi pairing strings,
 * and shared invitations automatically without inventing credentials.
 */
export function parseVendorCameraPayload(
  rawInput: string,
  hintVendor?: CameraAppVendorId
): ParsedVendorPairingData {
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();
  const detectedVendor =
    hintVendor && (lower === '' || detectVendorFromText(lower) === 'rtsp_lan')
      ? hintVendor
      : detectVendorFromText(lower);
  const profile = getVendorProfile(detectedVendor);

  let localIp = extractLocalIpFromText(trimmed);
  let macAddress = extractMacFromText(trimmed);
  let serialOrUid = '';
  let wifiSsid = '';
  let port = profile.rtspPort || 80;
  let rtspUrl = '';
  let httpStreamUrl = '';
  let model = profile.appName;
  let cameraName = `${profile.shortLabel} Cámara`;
  let firmware = '';

  // JSON QR formats (e.g. Yi IoT, V360, custom device export)
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (typeof obj.s === 'string') wifiSsid = obj.s;
      if (typeof obj.ssid === 'string') wifiSsid = obj.ssid;
      if (typeof obj.ip === 'string') localIp = obj.ip;
      if (typeof obj.mac === 'string') macAddress = obj.mac.toUpperCase();
      if (typeof obj.sn === 'string' || typeof obj.uid === 'string' || typeof obj.did === 'string' || typeof obj.b === 'string') {
        serialOrUid = String(obj.sn || obj.uid || obj.did || obj.b);
      }
      if (typeof obj.model === 'string') model = obj.model;
      if (typeof obj.name === 'string') cameraName = obj.name;
      if (typeof obj.fw === 'string' || typeof obj.firmware === 'string') {
        firmware = String(obj.fw || obj.firmware);
      }
      if (typeof obj.port === 'number' && Number.isFinite(obj.port)) {
        port = Math.max(1, Math.min(65535, Math.round(obj.port)));
      }
      if (typeof obj.rtsp === 'string' && /^rtsps?:\/\//i.test(obj.rtsp)) {
        rtspUrl = obj.rtsp;
      }
      if (typeof obj.url === 'string') {
        if (/^rtsps?:\/\//i.test(obj.url)) rtspUrl = obj.url;
        else httpStreamUrl = sanitizeCameraStreamUrl(obj.url);
      }
    } catch {
      // Fall through to regex parsing
    }
  }

  // WIFI:S:MyWifi;... QR strings
  const wifiMatch = trimmed.match(/WIFI:.*S:([^;]+)/i);
  if (wifiMatch && !wifiSsid) wifiSsid = wifiMatch[1].trim();

  // Direct RTSP / HTTP URL extraction
  const urlMatch = trimmed.match(/(rtsps?:\/\/[^\s"'<>]+|https?:\/\/[^\s"'<>]+)/i);
  if (urlMatch) {
    const rawUrl = urlMatch[1];
    if (/^rtsps?:\/\//i.test(rawUrl)) {
      rtspUrl = rawUrl;
      const hostPort = rawUrl.match(/^rtsps?:\/\/(?:[^@/]+@)?([^/:?#]+)(?::(\d+))?/i);
      if (hostPort?.[1] && !localIp) localIp = hostPort[1];
      if (hostPort?.[2]) port = Number(hostPort[2]);
    } else {
      const safe = sanitizeCameraStreamUrl(rawUrl);
      if (safe) {
        httpStreamUrl = safe;
        try {
          const parsedUrl = new URL(safe);
          if (!localIp) localIp = parsedUrl.hostname;
          if (parsedUrl.port) port = Number(parsedUrl.port);
        } catch {
          // ignore
        }
      }
    }
  }

  // Serial/UID pattern fallback
  if (!serialOrUid) {
    const uidMatch = trimmed.match(/(?:uid|did|sn|serial|id)[:=\s]+([A-Z0-9_-]{6,32})/i);
    if (uidMatch) serialOrUid = uidMatch[1];
    else if (/^[A-Z0-9_-]{8,28}$/i.test(trimmed)) serialOrUid = trimmed;
  }

  // Strip password from displayed candidate URL template if user pasted literal credentials
  const cleanRtspDisplay = rtspUrl
    ? rtspUrl.replace(/^(rtsps?:\/\/[^/:@]+):([^@]+)@/i, '$1:***@')
    : '';

  const candidates = buildCandidateUrlsForIp({
    vendor: detectedVendor,
    ip: localIp,
    port: port !== 554 ? port : undefined,
  });

  const readiness: CameraConnectionReadiness = httpStreamUrl
    ? 'direct_browser_live'
    : rtspUrl
      ? 'needs_local_rtsp_gateway'
      : profile.defaultReadiness;

  return {
    vendor: detectedVendor,
    appName: profile.appName,
    cameraName: serialOrUid ? `${profile.shortLabel} ${serialOrUid.slice(-4)}` : cameraName,
    model,
    serialOrUid,
    macAddress,
    localIp,
    port,
    wifiSsid,
    firmware,
    rtspUrl: cleanRtspDisplay || (httpStreamUrl ? '' : candidates.rtsp[0] || ''),
    httpStreamUrl: httpStreamUrl || candidates.http[0] || '',
    onvifPath: profile.onvifPort ? `/onvif/device_service` : '',
    candidateRtspUrls: candidates.rtsp,
    candidateHttpUrls: candidates.http,
    capabilities: {
      ptz: profile.supportsPtz,
      twoWayAudio: profile.supportsTwoWayAudio,
      irNightVision: true,
      hd1080p: true,
    },
    readiness,
    setupSteps: profile.setupSteps,
    honestNote: profile.honestNote,
    source: 'qr_or_text',
  };
}

export function mapVendorToSecurityProtocol(
  vendor: CameraAppVendorId,
  httpStreamUrl: string,
  rtspUrl: string
): SecurityCameraProtocol {
  if (vendor === 'usb_uvc') return 'webrtc_peer';
  if (vendor === 'yi_iot' && !httpStreamUrl && !rtspUrl) return 'yi_iot_lan';
  if (httpStreamUrl && /^https?:\/\//i.test(httpStreamUrl) && !rtspUrl) {
    return 'mjpeg_http';
  }
  if (rtspUrl || vendor === 'onvif_generic' || vendor === 'tapo' || vendor === 'reolink' || vendor === 'ezviz' || vendor === 'v360_pro') {
    return 'rtsp_lan_gateway';
  }
  return vendor === 'yi_iot' ? 'yi_iot_lan' : 'mjpeg_http';
}

export function mapVendorToDossierVendor(vendor: CameraAppVendorId): OmniskanVendorId {
  if (vendor === 'yi_iot') return 'yi_iot';
  if (vendor === 'v360_pro') return 'v360_pro';
  if (vendor === 'usb_uvc') return 'usb_uvc';
  if (vendor === 'onvif_generic' || vendor === 'tapo' || vendor === 'reolink' || vendor === 'ezviz') {
    return 'onvif_generic';
  }
  return 'rtsp_lan';
}

export function buildLinkedCameraAndDossier(params: {
  data: ParsedVendorPairingData;
  locationId?: string;
  locationName?: string;
  position?: { x: number; y: number; z: number };
  lensMode?: OpticalLensMode;
}): {
  camera: SecurityCameraDevice;
  dossier: OmniskanDeviceDossier;
} {
  const { data } = params;
  const now = Date.now();
  const safeHttp = sanitizeCameraStreamUrl(data.httpStreamUrl);
  const protocol = mapVendorToSecurityProtocol(data.vendor, safeHttp, data.rtspUrl);
  const fingerprint =
    data.macAddress ||
    data.serialOrUid ||
    `OMN-${data.vendor.slice(0, 3).toUpperCase()}-${now.toString(36).toUpperCase()}`;

  const camId = `cam-${data.vendor}-${now}-${Math.random().toString(36).slice(2, 5)}`;
  const isDirectLive = data.vendor === 'usb_uvc' || Boolean(safeHttp);

  const camera: SecurityCameraDevice = {
    id: camId,
    name: data.cameraName.trim() || `${getVendorProfile(data.vendor).shortLabel} Cámara`,
    protocol,
    localIp: data.localIp || (data.vendor === 'usb_uvc' ? 'USB-Direct' : 'LAN'),
    port: data.port || getVendorProfile(data.vendor).rtspPort || 80,
    streamUrl: safeHttp,
    wifiSsid: data.wifiSsid || (data.vendor === 'usb_uvc' ? 'USB UVC Directo' : 'Red Local LAN'),
    locationId: params.locationId,
    locationName: params.locationName || 'Zona General',
    position: params.position ?? { x: 0, y: 2.1, z: -1.2 },
    scheduleMode: '24_7',
    scheduleStartHour: 0,
    scheduleEndHour: 23,
    aiEnabled: true,
    autoRecordOnAlert: true,
    lensMode: params.lensMode ?? 'normal',
    resetConfirmed: true,
    pairedVia: data.vendor === 'usb_uvc' ? 'webrtc_node' : data.source === 'qr_or_text' ? 'qr_yi' : 'lan_scan',
    pairedAt: now,
    lastSeenAt: now,
    status: isDirectLive ? 'online' : 'pairing',
    cameraFingerprint: fingerprint,
  };

  const dossierProtocols =
    data.vendor === 'usb_uvc'
      ? (['USB_UVC'] as const)
      : data.vendor === 'onvif_generic' || data.vendor === 'tapo' || data.vendor === 'reolink'
        ? (['ONVIF_S', 'RTSP'] as const)
        : data.rtspUrl
          ? (['RTSP'] as const)
          : safeHttp
            ? (['HTTP_API'] as const)
            : (['SDK_OFFICIAL'] as const);

  const dossier = createDeviceDossier({
    label: camera.name,
    vendor: mapVendorToDossierVendor(data.vendor),
    manufacturer: data.appName,
    model: data.model || data.appName,
    firmware: data.firmware || 'Desconocido',
    connectionType: data.vendor === 'usb_uvc' ? 'usb_uvc' : 'wifi_local',
    address: data.localIp || data.rtspUrl || safeHttp || 'LAN local',
    protocols: [...dossierProtocols],
    ptz: data.capabilities.ptz,
    twoWayAudio: data.capabilities.twoWayAudio,
    irNightVision: data.capabilities.irNightVision,
    cryptoFingerprint: fingerprint,
    notes: [
      data.serialOrUid ? `UID/Serial: ${data.serialOrUid}` : '',
      data.rtspUrl ? `RTSP: ${data.rtspUrl}` : '',
      data.onvifPath ? `ONVIF: ${data.onvifPath}` : '',
      data.honestNote,
    ]
      .filter(Boolean)
      .join(' · '),
  });

  dossier.id = `cam-${camera.id}`;
  dossier.status = isDirectLive
    ? 'online'
    : data.readiness === 'needs_official_sdk'
      ? 'requires_sdk'
      : 'pairing';

  return { camera, dossier };
}

export interface BrowserStreamProbeResult {
  status: 'online_verified' | 'cors_no_readback' | 'rtsp_needs_gateway' | 'unreachable';
  latencyMs: number;
  message: string;
}

/**
 * Safely probes a camera stream URL directly from the user's browser on their own LAN.
 * Never relays private LAN traffic through the cloud backend.
 */
export async function probeCameraStreamFromBrowser(
  url: string,
  timeoutMs = 3500
): Promise<BrowserStreamProbeResult> {
  const trimmed = url.trim();
  const started = performance.now();

  if (!trimmed) {
    return {
      status: 'unreachable',
      latencyMs: 0,
      message: 'Sin URL configurada todavía. Ingresa una URL HTTP/MJPEG local o RTSP.',
    };
  }

  if (/^rtsps?:\/\//i.test(trimmed)) {
    return {
      status: 'rtsp_needs_gateway',
      latencyMs: 0,
      message:
        'URL RTSP válida. Los navegadores no reproducen RTSP directamente: usa el Puente Local / MediaMTX para convertirla a WebRTC/HLS en vivo.',
    };
  }

  const safe = sanitizeCameraStreamUrl(trimmed);
  if (!safe) {
    return {
      status: 'unreachable',
      latencyMs: 0,
      message: 'URL inválida. Debe iniciar con http://, https:// o rtsp://',
    };
  }

  // First try loading as an image (best real test for MJPEG / snapshot camera feeds)
  const imgResult = await new Promise<BrowserStreamProbeResult>((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => {
      img.src = '';
      resolve({
        status: 'unreachable',
        latencyMs: Math.round(performance.now() - started),
        message: 'Tiempo de espera agotado. Verifica que la cámara y este dispositivo estén en el mismo Wi-Fi.',
      });
    }, timeoutMs);

    img.crossOrigin = 'anonymous';
    img.onload = () => {
      window.clearTimeout(timer);
      resolve({
        status: 'online_verified',
        latencyMs: Math.round(performance.now() - started),
        message: 'Imagen en vivo verificada con acceso completo para filtros e IA.',
      });
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      // Retry WITHOUT crossOrigin to distinguish CORS-blocked vs truly unreachable
      const fallbackImg = new Image();
      const t2 = window.setTimeout(() => {
        fallbackImg.src = '';
        resolve({
          status: 'unreachable',
          latencyMs: Math.round(performance.now() - started),
          message: 'No respondió como imagen HTTP/MJPEG. Si es vídeo HLS (.m3u8) o MP4 se abrirá con el reproductor de vídeo.',
        });
      }, Math.min(2200, timeoutMs));
      fallbackImg.onload = () => {
        window.clearTimeout(t2);
        resolve({
          status: 'cors_no_readback',
          latencyMs: Math.round(performance.now() - started),
          message:
            'Cámara en línea y visible (el fabricante no envía encabezados CORS, por lo que se mostrará en modo directo sin filtro de píxeles).',
        });
      };
      fallbackImg.onerror = () => {
        window.clearTimeout(t2);
        resolve({
          status: 'unreachable',
          latencyMs: Math.round(performance.now() - started),
          message: 'No se pudo conectar desde el navegador. Comprueba IP, puerto y red Wi-Fi local.',
        });
      };
      fallbackImg.src = safe;
    };
    img.src = safe;
  });

  return imgResult;
}

export async function discoverBrowserVideoDevices(): Promise<
  Array<{ deviceId: string; label: string }>
> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }
  try {
    // Request brief permission so labels populate cleanly on mobile/desktop browsers
    const tempStream = await navigator.mediaDevices
      .getUserMedia({ video: true, audio: false })
      .catch(() => null);
    if (tempStream) {
      tempStream.getTracks().forEach((t) => t.stop());
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter((d) => d.kind === 'videoinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Cámara USB / Integrada #${idx + 1}`,
      }));
  } catch {
    return [];
  }
}

function escapeYamlDoubleQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '');
}

/**
 * Generates a ready-to-run MediaMTX YAML config so linked RTSP cameras
 * (V360 Pro, Tapo, Reolink, Ezviz, ONVIF, RTSP-enabled Yi IoT) stream
 * directly into OMNISKAN via low-latency WebRTC / HLS on the user's home LAN.
 */
export function generateMediaMtxConfigYaml(cameras: SecurityCameraDevice[]): string {
  const lines: string[] = [
    '# OMNISKAN — Configuración automática de pasarela local MediaMTX',
    '# Convierte cámaras RTSP de tu red local (V360, Tapo, Reolink, Ezviz, ONVIF, Yi RTSP) a WebRTC/HLS',
    'logLevel: info',
    'rtsp: yes',
    'hls: yes',
    'hlsAddress: :8888',
    'webrtc: yes',
    'webrtcAddress: :8889',
    'api: no',
    'paths:',
  ];

  const rtspCams = cameras.filter(
    (c) => c.protocol === 'rtsp_lan_gateway' || c.protocol === 'yi_iot_lan'
  );

  if (rtspCams.length === 0) {
    lines.push('  ejemplo_camara:');
    lines.push('    source: "rtsp://usuario:clave@192.168.1.100:554/stream1"');
    lines.push('    sourceOnDemand: yes');
  } else {
    for (const cam of rtspCams) {
      const slug =
        cam.id
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .slice(0, 28) || 'camara';
      const ip = cam.localIp && cam.localIp !== 'LAN' ? cam.localIp : '192.168.1.100';
      const port = cam.port > 0 && cam.port !== 80 ? cam.port : 554;
      const defaultPath = cam.protocol === 'yi_iot_lan' ? 'ch0_0.h264' : 'stream1';
      lines.push(`  ${slug}:`);
      lines.push(
        `    source: "${escapeYamlDoubleQuoted(`rtsp://admin:REEMPLAZA_CLAVE@${ip}:${port}/${defaultPath}`)}"`
      );
      lines.push('    sourceOnDemand: yes');
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Generates a standalone Node.js LAN auto-discovery script (no external deps)
 * that runs on the user's PC/Mac/Raspberry Pi to discover ONVIF WS-Discovery,
 * SSDP, and RTSP/HTTP cameras on the SAME Wi-Fi network as the cameras.
 */
export function generateLocalLanDiscoveryBridgeScript(): string {
  return `#!/usr/bin/env node
// OMNISKAN — Escáner Automático de Cámaras en Red Local (Sin dependencias)
// Ejecutar en tu PC, Mac o Raspberry Pi conectado al mismo Wi-Fi de tus cámaras:
//   node omniskan-camera-bridge.mjs
import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';

const PORTS = [
  { port: 554, label: 'RTSP' },
  { port: 8554, label: 'RTSP-Alt' },
  { port: 2020, label: 'ONVIF-Tapo' },
  { port: 8899, label: 'ONVIF-V360' },
  { port: 8000, label: 'Reolink/EZVIZ' },
  { port: 80, label: 'HTTP/ONVIF' },
  { port: 8080, label: 'MJPEG/HTTP' },
];

function getLocalSubnets() {
  const nets = os.networkInterfaces();
  const prefixes = new Set();
  for (const list of Object.values(nets)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        const parts = info.address.split('.');
        if (parts.length === 4) prefixes.add(\`\${parts[0]}.\${parts[1]}.\${parts[2]}\`);
      }
    }
  }
  return [...prefixes];
}

function probePort(ip, port, timeoutMs = 450) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, ip);
  });
}

function discoverOnvifWs(durationMs = 2500) {
  return new Promise((resolve) => {
    const found = new Map();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const msg = Buffer.from(\`<?xml version="1.0" encoding="UTF-8"?>
<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope"
 xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing"
 xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery"
 xmlns:dn="http://www.onvif.org/ver10/network/wsdl">
 <e:Header>
  <w:MessageID>uuid:\${Date.now()}-omniskan</w:MessageID>
  <w:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>
  <w:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action>
 </e:Header>
 <e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body>
</e:Envelope>\`);
    socket.on('message', (data, rinfo) => {
      const text = data.toString('utf8');
      const xaddrs = text.match(/<[^>]*XAddrs>([^<]+)<\\/[^>]*XAddrs>/i)?.[1] || '';
      found.set(rinfo.address, { ip: rinfo.address, onvif: xaddrs.trim() });
    });
    socket.on('error', () => {});
    socket.bind(() => {
      socket.send(msg, 0, msg.length, 3702, '239.255.255.250');
    });
    setTimeout(() => {
      socket.close();
      resolve([...found.values()]);
    }, durationMs);
  });
}

async function main() {
  console.log('OMNISKAN: Buscando cámaras ONVIF, Tapo, V360, Reolink, EZVIZ y RTSP en tu Wi-Fi...');
  const onvifHits = await discoverOnvifWs();
  if (onvifHits.length) {
    console.log('\\nONVIF encontradas automáticamente:');
    for (const h of onvifHits) console.log(\`  - \${h.ip} -> \${h.onvif}\`);
  }

  const prefixes = getLocalSubnets();
  const discovered = [];
  for (const prefix of prefixes) {
    console.log(\`\\nEscaneando subred \${prefix}.1-254 ...\`);
    const tasks = [];
    for (let i = 1; i <= 254; i++) {
      const ip = \`\${prefix}.\${i}\`;
      tasks.push((async () => {
        const open = [];
        for (const p of PORTS) {
          if (await probePort(ip, p.port)) open.push(\`\${p.port} (\${p.label})\`);
        }
        if (open.some((x) => x.startsWith('554') || x.startsWith('8554') || x.startsWith('2020') || x.startsWith('8899') || x.startsWith('8000'))) {
          discovered.push({ ip, openPorts: open });
        }
      })());
    }
    await Promise.all(tasks);
  }

  console.log('\\nResumen JSON para importar en OMNISKAN -> Dispositivos -> Auto-Conectar:');
  console.log(JSON.stringify({ onvif: onvifHits, cameras: discovered }, null, 2));
}

main();
`;
}
