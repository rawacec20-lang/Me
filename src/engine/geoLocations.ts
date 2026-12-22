import type { GeoPointCoordinate, LocationZone, SecurityCameraDevice } from './types';

const EARTH_RADIUS_METERS = 6_378_137;

export type CardinalDirectionEs = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SO' | 'O' | 'NO';

export interface LatLngLiteral {
  lat: number;
  lng: number;
}

export interface ExternalMapLinks {
  googleMapsUrl: string;
  googleEarthUrl: string;
  googleStreetViewUrl: string;
  openStreetMapUrl: string;
  appleMapsUrl: string;
}

export function normalizeHeadingDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped === 360 ? 0 : wrapped;
}

export function headingToCardinalEs(deg: number): CardinalDirectionEs {
  const dirs: CardinalDirectionEs[] = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round(normalizeHeadingDeg(deg) / 45) % 8;
  return dirs[idx];
}

export function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function haversineDistanceMeters(a: LatLngLiteral, b: LatLngLiteral): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDegrees(from: LatLngLiteral, to: LatLngLiteral): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return normalizeHeadingDeg(toDeg(Math.atan2(y, x)));
}

/**
 * Projects a local tangent-plane offset (eastMeters, northMeters) onto WGS84 lat/lng.
 * In our 3D spatial engine, +x maps to East and -z maps to North.
 */
export function offsetLatLngByMeters(
  origin: LatLngLiteral,
  eastMeters: number,
  northMeters: number
): LatLngLiteral {
  const dLat = (northMeters / EARTH_RADIUS_METERS) * (180 / Math.PI);
  const cosLat = Math.max(0.01, Math.cos((origin.lat * Math.PI) / 180));
  const dLng = (eastMeters / (EARTH_RADIUS_METERS * cosLat)) * (180 / Math.PI);
  const lat = Math.max(-90, Math.min(90, origin.lat + dLat));
  let lng = origin.lng + dLng;
  if (lng > 180) lng -= 360;
  if (lng < -180) lng += 360;
  return { lat, lng };
}

/**
 * Assigns real-world GPS coordinates & headings to cameras associated with a GPS-tagged location.
 * Preserves manually placed camera GPS pins unless overwriteExisting is true.
 */
export function autoPlaceCamerasForLocation(
  location: LocationZone,
  cameras: SecurityCameraDevice[],
  options?: { overwriteExisting?: boolean; fallbackRadiusMeters?: number }
): SecurityCameraDevice[] {
  if (!location.gps || !isValidLatLng(location.gps.lat, location.gps.lng)) {
    return cameras;
  }
  const overwrite = options?.overwriteExisting ?? false;
  const fallbackRadius = Math.max(
    4,
    options?.fallbackRadiusMeters ?? Math.min(18, Math.max(6, location.radiusMeters * 1.15))
  );
  const origin: LatLngLiteral = { lat: location.gps.lat, lng: location.gps.lng };
  const rotationRad = ((location.gps.headingDeg ?? 0) * Math.PI) / 180;
  const now = Date.now();

  const candidates = cameras.filter(
    (cam) => !cam.locationId || cam.locationId === location.id
  );
  const total = Math.max(1, candidates.length);

  return cameras.map((cam) => {
    const belongsHere = !cam.locationId || cam.locationId === location.id;
    if (!belongsHere) return cam;
    if (!overwrite && cam.gps && isValidLatLng(cam.gps.lat, cam.gps.lng)) {
      return cam;
    }

    const idx = candidates.findIndex((c) => c.id === cam.id);
    const localDx = cam.position.x - location.center.x;
    const localDz = cam.position.z - location.center.z;
    const localDist = Math.hypot(localDx, localDz);

    let eastMeters: number;
    let northMeters: number;
    let headingDeg: number;

    if (localDist > 0.35) {
      // Rotate local 3D offset by location compass heading (+x East, -z North)
      const rawEast = localDx * 1.4;
      const rawNorth = -localDz * 1.4;
      eastMeters = rawEast * Math.cos(rotationRad) + rawNorth * Math.sin(rotationRad);
      northMeters = -rawEast * Math.sin(rotationRad) + rawNorth * Math.cos(rotationRad);
      // Aim camera inward toward location center
      const projected = offsetLatLngByMeters(origin, eastMeters, northMeters);
      headingDeg = Math.round(bearingDegrees(projected, origin));
    } else {
      const angleDeg = (location.gps?.headingDeg ?? 0) + (idx / total) * 360;
      const angleRad = (angleDeg * Math.PI) / 180;
      eastMeters = Math.sin(angleRad) * fallbackRadius;
      northMeters = Math.cos(angleRad) * fallbackRadius;
      headingDeg = Math.round(normalizeHeadingDeg(angleDeg + 180));
    }

    const target = offsetLatLngByMeters(origin, eastMeters, northMeters);
    const gps: GeoPointCoordinate = {
      lat: Number(target.lat.toFixed(6)),
      lng: Number(target.lng.toFixed(6)),
      accuracyM: location.gps?.accuracyM,
      headingDeg,
      capturedAt: now,
    };

    return {
      ...cam,
      locationId: cam.locationId ?? location.id,
      locationName: cam.locationName ?? location.name,
      gps,
      headingDeg,
    };
  });
}

export function buildExternalMapLinks(params: {
  lat: number;
  lng: number;
  headingDeg?: number;
}): ExternalMapLinks {
  const latStr = params.lat.toFixed(6);
  const lngStr = params.lng.toFixed(6);
  const hdg = Math.round(normalizeHeadingDeg(params.headingDeg ?? 0));

  return {
    googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${latStr},${lngStr}`,
    googleEarthUrl: `https://earth.google.com/web/@${latStr},${lngStr},30a,240d,35y,${hdg}h,55t,0r`,
    googleStreetViewUrl: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latStr},${lngStr}&heading=${hdg}`,
    openStreetMapUrl: `https://www.openstreetmap.org/?mlat=${latStr}&mlon=${lngStr}#map=19/${latStr}/${lngStr}`,
    appleMapsUrl: `https://maps.apple.com/?ll=${latStr},${lngStr}&q=${latStr},${lngStr}`,
  };
}

/**
 * Projects a local 3D spatial point (x East, -z North) onto real WGS84 coordinates
 * anchored to a GPS-tagged LocationZone and its compass heading.
 */
export function projectLocalPointToGps(
  location: LocationZone,
  point: { x: number; z: number }
): LatLngLiteral | null {
  if (!location.gps || !isValidLatLng(location.gps.lat, location.gps.lng)) {
    return null;
  }
  const dx = point.x - location.center.x;
  const dz = point.z - location.center.z;
  const rawEast = dx;
  const rawNorth = -dz;
  const rotRad = ((location.gps.headingDeg ?? 0) * Math.PI) / 180;
  const eastMeters = rawEast * Math.cos(rotRad) + rawNorth * Math.sin(rotRad);
  const northMeters = -rawEast * Math.sin(rotRad) + rawNorth * Math.cos(rotRad);
  const projected = offsetLatLngByMeters(location.gps, eastMeters, northMeters);
  return {
    lat: Number(projected.lat.toFixed(6)),
    lng: Number(projected.lng.toFixed(6)),
  };
}

/**
 * Log-distance path loss estimate (in meters) from RSSI in dBm.
 */
export function estimateDistanceFromRssi(rssiDbm: number, txPowerAt1m = -52, pathLossExp = 2.4): number {
  if (!Number.isFinite(rssiDbm)) return 0;
  const clamped = Math.max(-105, Math.min(-20, rssiDbm));
  const dist = Math.pow(10, (txPowerAt1m - clamped) / (10 * pathLossExp));
  return Number(Math.max(0.2, Math.min(120, dist)).toFixed(1));
}

export function describeEmitterKindEs(kind: string): string {
  switch (kind) {
    case 'bluetooth':
      return 'Bluetooth / BLE';
    case 'wifi_router':
      return 'Wi-Fi / Punto de acceso';
    case 'wifi_video_tx':
      return 'Transmisor de video Wi-Fi';
    case 'cellular_5g':
      return 'Señal celular / 5G';
    case 'emf_source':
      return 'Campo electromagnético (EMF)';
    case 'infrared_led':
      return 'Emisor infrarrojo (IR)';
    default:
      return 'Señal RF';
  }
}

export function describeHumanSourceEs(source: string): string {
  switch (source) {
    case 'sonar_acoustic':
      return 'Sonar acústico';
    case 'wifi_csi':
      return 'Wi-Fi CSI / rebote';
    case 'lidar_fusion':
      return 'Fusión LiDAR';
    case 'optical_motion':
      return 'Movimiento óptico';
    case 'mesh_peer':
      return 'Nodo mesh LAN';
    default:
      return 'Radar espacial';
  }
}

export function describeHumanPostureEs(posture: string): string {
  switch (posture) {
    case 'standing':
      return 'De pie';
    case 'walking':
      return 'Caminando';
    case 'seated':
      return 'Sentado';
    case 'crouching':
      return 'Agachado';
    default:
      return posture;
  }
}

