import type { SecurityCameraDevice } from './types';

export type OmniskanVendorId =
  | 'yi_iot'
  | 'v360_pro'
  | 'onvif_generic'
  | 'rtsp_lan'
  | 'usb_uvc'
  | 'webrtc_peer'
  | 'radar_mmwave'
  | 'uwb_anchor'
  | 'ble_sensor';

export type DeviceConnectionType =
  | 'wifi_local'
  | 'wifi_direct'
  | 'ethernet'
  | 'usb_uvc'
  | 'ble_control'
  | 'bluetooth_classic'
  | 'webrtc_local'
  | 'uwb';

export type DeviceProtocolId =
  | 'ONVIF_S'
  | 'ONVIF_T'
  | 'ONVIF_G'
  | 'RTSP'
  | 'RTSPS'
  | 'WebRTC'
  | 'HTTP_API'
  | 'USB_UVC'
  | 'BLE_GATT'
  | 'SDK_OFFICIAL'
  | 'UWB_TWR'
  | 'MMWAVE_UART';

export type VideoTransportValidity = 'allowed_hd' | 'control_only_ble' | 'pending_probe';

export interface OmniskanDeviceDossier {
  id: string;
  label: string;
  vendor: OmniskanVendorId;
  manufacturer: string;
  model: string;
  firmware: string;
  connectionType: DeviceConnectionType;
  address: string;
  protocols: DeviceProtocolId[];
  capabilities: {
    videoHd: boolean;
    audioIn: boolean;
    twoWayAudio: boolean;
    ptz: boolean;
    irNightVision: boolean;
    localRecording: boolean;
    onvifEvents: boolean;
    radarPresence: boolean;
  };
  permissions: {
    cameraView: boolean;
    audioCapture: boolean;
    ptzControl: boolean;
    nvrRecord: boolean;
    aiAnalysis: boolean;
  };
  status: 'online' | 'pairing' | 'offline' | 'revoked' | 'requires_sdk';
  registeredAt: number;
  lastConnectedAt: number;
  signalQualityPct: number | null; // null when unmeasured (never invent)
  recordingState: 'recording' | 'idle' | 'unsupported' | 'stopped';
  audioSources: string[];
  aiCompatibility: 'edge_local' | 'server_optional' | 'unsupported';
  cryptoFingerprint: string;
  autoReconnect: boolean;
  credentialRef?: string; // opaque vault ref; NEVER plaintext password
  notes?: string;
}

export interface VendorCompatibilityEntry {
  vendor: OmniskanVendorId;
  modelPattern: string;
  firmwareMin: string;
  localRtsp: 'si' | 'depende_firmware' | 'no_oficial';
  onvifSupport: 'Profile S/T/G' | 'Profile S' | 'no' | 'parcial';
  ptzSupport: boolean;
  twoWayAudio: boolean;
  requiresOfficialSdk: boolean;
  connectionNote: string;
}

export const DEVICE_COMPATIBILITY_MATRIX: VendorCompatibilityEntry[] = [
  {
    vendor: 'yi_iot',
    modelPattern: 'YI Home / Dome / Outdoor (1080p)',
    firmwareMin: 'Stock oficial / SDK autorizado',
    localRtsp: 'no_oficial',
    onvifSupport: 'no',
    ptzSupport: true,
    twoWayAudio: true,
    requiresOfficialSdk: true,
    connectionNote:
      'Una invitación de usuario compartido NO entrega URL RTSP. Requiere SDK/API oficial autorizada o pasarela local documentada.',
  },
  {
    vendor: 'v360_pro',
    modelPattern: 'V360L / V360 Pro PTZ / Bulb',
    firmwareMin: 'v3.2+',
    localRtsp: 'depende_firmware',
    onvifSupport: 'parcial',
    ptzSupport: true,
    twoWayAudio: true,
    requiresOfficialSdk: false,
    connectionNote:
      'Algunos firmwares exponen ONVIF Profile S / RTSP en LAN tras habilitar contraseña local en la app del fabricante.',
  },
  {
    vendor: 'onvif_generic',
    modelPattern: 'Cámara IP ONVIF estándar',
    firmwareMin: 'ONVIF 2.6+',
    localRtsp: 'si',
    onvifSupport: 'Profile S/T/G',
    ptzSupport: true,
    twoWayAudio: true,
    requiresOfficialSdk: false,
    connectionNote: 'Soporte directo vía pasarela local MediaMTX/FFmpeg hacia WebRTC en el navegador.',
  },
  {
    vendor: 'rtsp_lan',
    modelPattern: 'Flujo RTSP / RTSPS en red local',
    firmwareMin: 'H.264 / H.265',
    localRtsp: 'si',
    onvifSupport: 'no',
    ptzSupport: false,
    twoWayAudio: false,
    requiresOfficialSdk: false,
    connectionNote: 'Recomendado conectar vía NVR/MediaMTX local para grabación continua y vista WebRTC.',
  },
  {
    vendor: 'usb_uvc',
    modelPattern: 'Cámara USB UVC / Térmica UVC',
    firmwareMin: 'UVC 1.1+',
    localRtsp: 'no_oficial',
    onvifSupport: 'no',
    ptzSupport: false,
    twoWayAudio: false,
    requiresOfficialSdk: false,
    connectionNote: 'Acceso directo desde Web/macOS/Android USB Host mediante getUserMedia / driver UVC.',
  },
  {
    vendor: 'radar_mmwave',
    modelPattern: 'FMCW mmWave 24/60 GHz (UART/USB)',
    firmwareMin: 'IWR6843 / LD2410 / similar',
    localRtsp: 'no_oficial',
    onvifSupport: 'no',
    ptzSupport: false,
    twoWayAudio: false,
    requiresOfficialSdk: false,
    connectionNote: 'Requiere puente serial/USB nativo (macOS/Android/NVR). Entrega distancia, velocidad radial y presencia.',
  },
  {
    vendor: 'uwb_anchor',
    modelPattern: 'Ancla UWB (DW3000 / UWB TWR)',
    firmwareMin: 'IEEE 802.15.4z',
    localRtsp: 'no_oficial',
    onvifSupport: 'no',
    ptzSupport: false,
    twoWayAudio: false,
    requiresOfficialSdk: false,
    connectionNote: 'Permite telemetría de rango submétrico entre dispositivos compatibles.',
  },
];

export const DEVICES_STORAGE_KEY = 'omniscan_devices_v1';
export const EVENT_QUEUE_STORAGE_KEY = 'omniscan_event_queue_v1';

/**
 * Enforces the architecture rule: Bluetooth (BLE/Classic) must NEVER be used to transport
 * multiple HD video streams — only pairing, configuration, control, and telemetry.
 */
export function evaluateVideoTransportPolicy(
  connectionType: DeviceConnectionType
): {
  validity: VideoTransportValidity;
  message: string;
} {
  if (connectionType === 'ble_control' || connectionType === 'bluetooth_classic') {
    return {
      validity: 'control_only_ble',
      message:
        'Bluetooth se reserva para emparejamiento, configuración, control y telemetría. Para vídeo HD usa Wi-Fi local, Wi-Fi Direct, Ethernet o USB.',
    };
  }
  if (connectionType === 'uwb') {
    return {
      validity: 'control_only_ble',
      message: 'UWB se usa para medición de distancia y posicionamiento, no para transporte de vídeo HD.',
    };
  }
  return {
    validity: 'allowed_hd',
    message: 'Transporte válido para vídeo local de alta definición (sujeto a ancho de banda y protocolo).',
  };
}

export interface InviteOrQrValidationResult {
  vendor: 'yi_iot' | 'v360_pro';
  valid: boolean;
  detectedModel: string;
  inviteKind: 'qr_pairing' | 'email_invite' | 'rtsp_url' | 'unknown';
  providesDirectRtsp: boolean;
  extractedHost: string | null;
  missingIntegration: string | null;
  recommendedMode: string;
  warnings: string[];
}

/**
 * Validates YI CONNECT QR payloads or shared email invitations honestly without attempting
 * to intercept private sessions or claim shared invites provide RTSP streams.
 */
export function validateYiConnectPayload(rawInput: string): InviteOrQrValidationResult {
  const input = rawInput.trim();
  const warnings: string[] = [];
  if (!input) {
    return {
      vendor: 'yi_iot',
      valid: false,
      detectedModel: 'No identificado',
      inviteKind: 'unknown',
      providesDirectRtsp: false,
      extractedHost: null,
      missingIntegration: 'Introduce una invitación por correo o código QR válido de YI IoT.',
      recommendedMode: 'Asistente de vinculación autorizada',
      warnings: ['Entrada vacía.'],
    };
  }

  const lower = input.toLowerCase();
  if (lower.startsWith('rtsp://') || lower.startsWith('rtsps://')) {
    const match = input.match(/^rtsps?:\/\/([^/:?#]+)/i);
    return {
      vendor: 'yi_iot',
      valid: true,
      detectedModel: 'YI compatible con pasarela RTSP local',
      inviteKind: 'rtsp_url',
      providesDirectRtsp: true,
      extractedHost: match?.[1] ?? null,
      missingIntegration: 'Pasarela local FFmpeg/MediaMTX para visualizar en navegador.',
      recommendedMode: 'Conector RTSP_LAN vía NVR local',
      warnings: [
        'Los navegadores no reproducen RTSP TCP directamente; requiere pasarela local WebRTC/MediaMTX.',
      ],
    };
  }

  if (lower.includes('@') || lower.includes('invite') || lower.includes('share') || lower.includes('yihome')) {
    warnings.push(
      'Una invitación de usuario compartido NO proporciona URL RTSP ni control directo sin el SDK/API oficial autorizado.'
    );
    return {
      vendor: 'yi_iot',
      valid: true,
      detectedModel: 'YI IoT (invitación compartida)',
      inviteKind: 'email_invite',
      providesDirectRtsp: false,
      extractedHost: null,
      missingIntegration: 'SDK/API oficial autorizado de YI IoT (o pasarela local documentada).',
      recommendedMode: 'Registro autorizado de cuenta + diagnóstico de disponibilidad',
      warnings,
    };
  }

  if (input.startsWith('{') && lower.includes('yi')) {
    return {
      vendor: 'yi_iot',
      valid: true,
      detectedModel: 'YI IoT (QR de emparejamiento)',
      inviteKind: 'qr_pairing',
      providesDirectRtsp: false,
      extractedHost: null,
      missingIntegration: 'Confirmación en app oficial o SDK autorizado para acceder a vídeo.',
      recommendedMode: 'Ficha registrada con identidad criptográfica Zero Trust',
      warnings: [
        'No se interceptan sesiones privadas ni credenciales en texto plano.',
      ],
    };
  }

  return {
    vendor: 'yi_iot',
    valid: true,
    detectedModel: 'YI IoT (identificador manual)',
    inviteKind: 'qr_pairing',
    providesDirectRtsp: false,
    extractedHost: null,
    missingIntegration: 'Verificación de modelo/firmware y SDK oficial.',
    recommendedMode: 'Modo compatible / registro en Device Manager',
    warnings: ['Formato QR/invitación genérico; verifica compatibilidad en la matriz.'],
  };
}

/**
 * Validates V360 CONNECT (V360L / V360 Pro) QR payloads, invites, ONVIF/RTSP URLs.
 */
export function validateV360ConnectPayload(rawInput: string): InviteOrQrValidationResult {
  const input = rawInput.trim();
  if (!input) {
    return {
      vendor: 'v360_pro',
      valid: false,
      detectedModel: 'No identificado',
      inviteKind: 'unknown',
      providesDirectRtsp: false,
      extractedHost: null,
      missingIntegration: 'Introduce el QR, invitación o dirección RTSP/ONVIF de V360L / V360 Pro.',
      recommendedMode: 'Escaneo LAN / asistente V360 CONNECT',
      warnings: ['Entrada vacía.'],
    };
  }

  const lower = input.toLowerCase();
  if (lower.startsWith('rtsp://') || lower.startsWith('rtsps://') || lower.startsWith('http://')) {
    const match = input.match(/^[a-z]+:\/\/([^/:?#]+)/i);
    const isRtsp = lower.startsWith('rtsp');
    return {
      vendor: 'v360_pro',
      valid: true,
      detectedModel: isRtsp ? 'V360 Pro / V360L (RTSP local)' : 'V360 Pro / V360L (HTTP/ONVIF)',
      inviteKind: 'rtsp_url',
      providesDirectRtsp: isRtsp,
      extractedHost: match?.[1] ?? null,
      missingIntegration: isRtsp
        ? 'Pasarela local MediaMTX/FFmpeg para convertir RTSP a WebRTC.'
        : 'Confirmar Profile S/ONVIF en puerto 80/8899 dentro de la red LAN.',
      recommendedMode: isRtsp ? 'NVR local + WebRTC' : 'Prueba ONVIF Profile S en LAN',
      warnings: [
        'Comprueba que el firmware de la cámara tenga habilitado acceso local ONVIF/RTSP con contraseña propia.',
      ],
    };
  }

  if (lower.includes('@') || lower.includes('invite') || lower.includes('share')) {
    return {
      vendor: 'v360_pro',
      valid: true,
      detectedModel: 'V360L / V360 Pro (invitación)',
      inviteKind: 'email_invite',
      providesDirectRtsp: false,
      extractedHost: null,
      missingIntegration: 'Habilitar ONVIF/RTSP local en la cámara o usar SDK oficial autorizado.',
      recommendedMode: 'Registro en Device Manager + comprobación ONVIF local',
      warnings: [
        'Las invitaciones compartidas no garantizan acceso RTSP ni audio bidireccional directo.',
      ],
    };
  }

  return {
    vendor: 'v360_pro',
    valid: true,
    detectedModel: lower.includes('v360l') ? 'V360L' : 'V360 Pro',
    inviteKind: 'qr_pairing',
    providesDirectRtsp: false,
    extractedHost: null,
    missingIntegration: 'Validación de IP local y puerto ONVIF/RTSP en la misma subred.',
    recommendedMode: 'Asistente de red local (sin Internet)',
    warnings: ['Verifica modelo exacto y versión de firmware en la matriz de compatibilidad.'],
  };
}

export function createDeviceDossier(params: {
  label: string;
  vendor: OmniskanVendorId;
  manufacturer?: string;
  model: string;
  firmware?: string;
  connectionType: DeviceConnectionType;
  address: string;
  protocols: DeviceProtocolId[];
  ptz?: boolean;
  twoWayAudio?: boolean;
  audioIn?: boolean;
  irNightVision?: boolean;
  notes?: string;
  cryptoFingerprint?: string;
}): OmniskanDeviceDossier {
  const now = Date.now();
  const policy = evaluateVideoTransportPolicy(params.connectionType);
  const canVideo =
    policy.validity === 'allowed_hd' &&
    params.vendor !== 'radar_mmwave' &&
    params.vendor !== 'uwb_anchor' &&
    params.vendor !== 'ble_sensor';
  const needsSdk = params.vendor === 'yi_iot' && !params.protocols.includes('RTSP') && !params.protocols.includes('WebRTC');

  const safeId = `dev-${params.vendor}-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const fingerprint =
    params.cryptoFingerprint ||
    `OMN-${params.vendor.slice(0, 3).toUpperCase()}-${now.toString(36).toUpperCase()}`;

  return {
    id: safeId,
    label: params.label.trim() || params.model.trim() || 'Dispositivo OMNISKAN',
    vendor: params.vendor,
    manufacturer:
      params.manufacturer?.trim() ||
      (params.vendor === 'yi_iot'
        ? 'YI Technology'
        : params.vendor === 'v360_pro'
          ? 'V360 / V360L'
          : 'Genérico'),
    model: params.model.trim() || 'No especificado',
    firmware: params.firmware?.trim() || 'Desconocido',
    connectionType: params.connectionType,
    address: params.address.trim() || 'LAN local',
    protocols: params.protocols,
    capabilities: {
      videoHd: canVideo,
      audioIn: Boolean(params.audioIn ?? canVideo),
      twoWayAudio: Boolean(params.twoWayAudio),
      ptz: Boolean(params.ptz),
      irNightVision: Boolean(params.irNightVision),
      localRecording: canVideo && !needsSdk,
      onvifEvents: params.protocols.some((p) => p.startsWith('ONVIF')),
      radarPresence: params.vendor === 'radar_mmwave' || params.vendor === 'uwb_anchor',
    },
    permissions: {
      cameraView: canVideo,
      audioCapture: Boolean(params.audioIn ?? canVideo),
      ptzControl: Boolean(params.ptz),
      nvrRecord: canVideo && !needsSdk,
      aiAnalysis: canVideo && !needsSdk,
    },
    status: needsSdk ? 'requires_sdk' : 'offline',
    registeredAt: now,
    lastConnectedAt: now,
    signalQualityPct: null,
    recordingState: canVideo && !needsSdk ? 'idle' : 'unsupported',
    audioSources: params.audioIn ?? canVideo ? ['Micrófono integrado'] : [],
    aiCompatibility: needsSdk ? 'unsupported' : canVideo ? 'edge_local' : 'unsupported',
    cryptoFingerprint: fingerprint,
    autoReconnect: true,
    notes: params.notes,
  };
}

/**
 * Syncs existing SecurityCameraDevice entries into the permanent OMNISKAN Device Manager
 * without duplicating records or inventing devices.
 */
export function syncCamerasIntoDeviceManager(
  existing: OmniskanDeviceDossier[],
  cameras: SecurityCameraDevice[]
): OmniskanDeviceDossier[] {
  const byId = new Map<string, OmniskanDeviceDossier>(existing.map((d) => [d.id, d]));
  for (const cam of cameras) {
    const mappedId = `cam-${cam.id}`;
    const prev = byId.get(mappedId);
    const vendor: OmniskanVendorId =
      cam.protocol === 'yi_iot_lan'
        ? 'yi_iot'
        : cam.protocol === 'webrtc_peer'
          ? 'webrtc_peer'
          : cam.protocol === 'ble_bridge'
            ? 'ble_sensor'
            : 'rtsp_lan';
    const connectionType: DeviceConnectionType =
      cam.protocol === 'ble_bridge'
        ? 'ble_control'
        : cam.protocol === 'webrtc_peer'
          ? 'webrtc_local'
          : 'wifi_local';
    const protocols: DeviceProtocolId[] =
      cam.protocol === 'rtsp_lan_gateway'
        ? ['RTSP']
        : cam.protocol === 'webrtc_peer'
          ? ['WebRTC']
          : cam.protocol === 'ble_bridge'
            ? ['BLE_GATT']
            : cam.protocol === 'mjpeg_http'
              ? ['HTTP_API']
              : ['SDK_OFFICIAL'];

    const dossier: OmniskanDeviceDossier = prev
      ? {
          ...prev,
          label: cam.name,
          address: cam.localIp || prev.address,
          status:
            cam.status === 'blocked'
              ? 'revoked'
              : cam.status === 'online'
                ? 'online'
                : cam.status === 'pairing'
                  ? 'pairing'
                  : 'offline',
          lastConnectedAt: cam.lastSeenAt || prev.lastConnectedAt,
        }
      : {
          ...createDeviceDossier({
            label: cam.name,
            vendor,
            model: cam.protocol === 'yi_iot_lan' ? 'YI IoT LAN' : cam.protocol,
            connectionType,
            address: cam.localIp || cam.streamUrl || 'LAN',
            protocols,
            cryptoFingerprint: cam.cameraFingerprint,
          }),
          id: mappedId,
          registeredAt: cam.pairedAt || Date.now(),
          lastConnectedAt: cam.lastSeenAt || Date.now(),
          status:
            cam.status === 'blocked'
              ? 'revoked'
              : cam.status === 'online'
                ? 'online'
                : cam.status === 'pairing'
                  ? 'pairing'
                  : 'offline',
        };
    byId.set(mappedId, dossier);
  }
  return Array.from(byId.values());
}

export interface OfflineQueuedEvent {
  id: string;
  timestamp: number;
  kind: string;
  payloadSummary: string;
  synced: boolean;
}

export function loadRegisteredDevices(storage?: Storage): OmniskanDeviceDossier[] {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(DEVICES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OmniskanDeviceDossier[]) : [];
  } catch {
    return [];
  }
}

export function saveRegisteredDevices(
  devices: OmniskanDeviceDossier[],
  storage?: Storage
): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(DEVICES_STORAGE_KEY, JSON.stringify(devices.slice(0, 64)));
  } catch {
    // ignore storage quota errors
  }
}

export function enqueueOfflineEvent(
  event: Omit<OfflineQueuedEvent, 'id' | 'synced'>,
  storage?: Storage
): OfflineQueuedEvent[] {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  let list: OfflineQueuedEvent[] = [];
  if (store) {
    try {
      const raw = store.getItem(EVENT_QUEUE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed as OfflineQueuedEvent[];
      }
    } catch {
      list = [];
    }
  }
  const next: OfflineQueuedEvent[] = [
    {
      ...event,
      id: `evtq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      synced: false,
    },
    ...list,
  ].slice(0, 200);
  if (store) {
    try {
      store.setItem(EVENT_QUEUE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}
