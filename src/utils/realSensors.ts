import type { RealDeviceTelemetry } from '../engine/types';

export interface NativeWifiScanItem {
  bssid: string;
  ssid: string;
  rssiDbm: number;
  frequencyMhz: number;
}

export interface NativeBleScanItem {
  address: string;
  name: string;
  rssiDbm: number;
}

export interface NativeSensorPayload {
  magnetometerUt?: number;
  wifi?: NativeWifiScanItem[];
  ble?: NativeBleScanItem[];
}

export interface MeshPeerSyncItem {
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
  detections: Array<{
    id: string;
    label: string;
    kind: string;
    distanceMeters?: number;
    rssiDbm?: number | null;
    emfMicroTesla?: number;
  }>;
  updatedAt: number;
}

interface NetworkInfoLike {
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  addEventListener?: (type: string, cb: () => void) => void;
  removeEventListener?: (type: string, cb: () => void) => void;
}

interface MagnetometerLike {
  x?: number;
  y?: number;
  z?: number;
  start: () => void;
  stop: () => void;
  addEventListener: (type: string, cb: () => void) => void;
}

export function detectDevicePlatform(): string {
  if (typeof navigator === 'undefined') return 'Web';
  const ua = navigator.userAgent || '';
  if (/iPad|Macintosh.*Mobile/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'iPadOS';
  }
  if (/iPhone|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  return 'Desktop';
}

export function getOrCreateNodeId(): string {
  const key = 'echomesh_node_id';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const generated = `node-${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return `node-${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function readNavigatorLinkInfo(): {
  linkType: string;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
} {
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { connection?: NetworkInfoLike })
    : undefined;
  const conn = nav?.connection;
  return {
    linkType: conn?.type || (conn?.effectiveType ? `net:${conn.effectiveType}` : 'web'),
    effectiveType: conn?.effectiveType || 'desconocido',
    downlinkMbps: typeof conn?.downlink === 'number' ? conn.downlink : null,
    rttMs: typeof conn?.rtt === 'number' ? conn.rtt : null,
  };
}

export async function measureRealHttpPingMs(): Promise<number | null> {
  try {
    const t0 = performance.now();
    const res = await fetch('/api/mesh/ping', { cache: 'no-store' });
    if (!res.ok) return null;
    await res.json();
    return Number((performance.now() - t0).toFixed(1));
  } catch {
    return null;
  }
}

/**
 * Starts real W3C Magnetometer API (if supported by device/browser) to read live EMF in microTesla (uT).
 */
export function startRealMagnetometer(
  onSample: (uT: number) => void,
  onUnavailable: () => void
): () => void {
  const win = typeof window !== 'undefined'
    ? (window as unknown as { Magnetometer?: new (opts: { frequency: number }) => MagnetometerLike })
    : undefined;

  if (!win?.Magnetometer) {
    onUnavailable();
    return () => {};
  }

  let sensor: MagnetometerLike | null = null;
  try {
    sensor = new win.Magnetometer({ frequency: 5 });
    sensor.addEventListener('reading', () => {
      if (
        typeof sensor?.x === 'number' &&
        typeof sensor?.y === 'number' &&
        typeof sensor?.z === 'number'
      ) {
        const mag = Math.hypot(sensor.x, sensor.y, sensor.z);
        onSample(Number(mag.toFixed(1)));
      }
    });
    sensor.addEventListener('error', () => {
      onUnavailable();
    });
    sensor.start();
  } catch {
    onUnavailable();
    return () => {};
  }

  return () => {
    try {
      sensor?.stop();
    } catch {
      // Ignore stop errors on unmounted sensor
    }
  };
}

/**
 * Registers global handler for Android APK native JavaScriptInterface updates (Wi-Fi RSSI, BLE RSSI, Magnetometer).
 */
export function registerAndroidNativeBridge(
  onPayload: (payload: NativeSensorPayload) => void
): () => void {
  const win = window as unknown as {
    __ECHOMESH_NATIVE_UPDATE__?: (payload: NativeSensorPayload) => void;
    EchoMeshNative?: { requestImmediateScan?: () => void };
  };
  win.__ECHOMESH_NATIVE_UPDATE__ = onPayload;
  try {
    win.EchoMeshNative?.requestImmediateScan?.();
  } catch {
    // Ignore when running outside Android WebView
  }
  return () => {
    if (win.__ECHOMESH_NATIVE_UPDATE__ === onPayload) {
      delete win.__ECHOMESH_NATIVE_UPDATE__;
    }
  };
}

export interface SharedRoomMapData {
  updatedAt: number;
  updatedByNodeId: string;
  walls: unknown[];
  locations: unknown[];
  definedItems: unknown[];
}

/**
 * Syncs local device telemetry with the real Express Mesh Room API (/api/mesh/sync)
 * for instant multi-device discovery and shared 3D map synchronization.
 */
export async function syncWithMeshRoom(payload: {
  roomId: string;
  nodeId: string;
  label: string;
  platform: string;
  position: { x: number; y: number; z: number };
  yawDeg: number;
  telemetry: RealDeviceTelemetry;
  lanAuthToken?: string | null;
}): Promise<{ peers: MeshPeerSyncItem[]; sharedMap: SharedRoomMapData | null }> {
  const body = {
    roomId: payload.roomId,
    nodeId: payload.nodeId,
    label: payload.label,
    platform: payload.platform,
    position: payload.position,
    yawDeg: payload.yawDeg,
    linkType: payload.telemetry.linkType,
    rttMs: payload.telemetry.rttMs,
    downlinkMbps: payload.telemetry.downlinkMbps,
    magnetometerUt: payload.telemetry.magnetometerUt,
    detections: [],
  };

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-EchoMesh-Device-Id': payload.nodeId,
    };
    if (payload.lanAuthToken) {
      headers.Authorization = `Bearer ${payload.lanAuthToken}`;
    }
    const res = await fetch('/api/mesh/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        peers?: MeshPeerSyncItem[];
        sharedMap?: SharedRoomMapData | null;
      };
      return {
        peers: Array.isArray(data.peers) ? data.peers : [],
        sharedMap: data.sharedMap ?? null,
      };
    }
  } catch {
    // Fall back gracefully if offline
  }
  return { peers: [], sharedMap: null };
}

export async function publishRoomSpatialMap(payload: {
  roomId: string;
  nodeId: string;
  walls: unknown[];
  locations: unknown[];
  definedItems: unknown[];
  lanAuthToken?: string | null;
}): Promise<SharedRoomMapData | null> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-EchoMesh-Device-Id': payload.nodeId,
    };
    if (payload.lanAuthToken) {
      headers.Authorization = `Bearer ${payload.lanAuthToken}`;
    }
    const { lanAuthToken: _omit, ...body } = payload;
    const res = await fetch('/api/mesh/map', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { sharedMap?: SharedRoomMapData };
    return data.sharedMap ?? null;
  } catch {
    return null;
  }
}
