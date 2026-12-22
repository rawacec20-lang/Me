import type {
  LidarPoint,
  LocationZone,
  PhotogrammetryPoint,
  PhotoScanSlot,
  SpatialAnomaly,
  SpatialWorldState,
  WallSegment,
} from './types';
import { computeWallOcclusionDb } from './sonarSimulation';
import {
  generateShapedRoomModel,
  type GeneratedRoomModel,
  type RoomShapeParams,
} from './sceneStore';

const SLOT_BASE_YAW_DEG: Record<PhotoScanSlot, number> = {
  north: 0,
  east: 90,
  south: 180,
  west: 270,
  detail: 45,
  aerial: 0,
};

/**
 * Projects a real directional photo (Norte, Este, Sur, Oeste, Detalle) into a colored
 * 3D photogrammetry + LiDAR depth point cloud and extracts vertical wall contours.
 */
export function buildPhotogrammetryFromDirectionalPixels(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  slot: Exclude<PhotoScanSlot, 'aerial'>;
  spanMeters?: number;
  origin?: { x: number; z: number };
}): {
  coloredPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  inferredWalls: WallSegment[];
  depthSource: 'monocular_estimated';
  depthDisclaimer: string;
} {
  const { rgba, width, height, slot } = params;
  const origin = params.origin ?? { x: 0, z: 0 };
  const baseRange = Math.max(2.5, Math.min(9, (params.spanMeters ?? 10) * 0.44));
  const yawRad = (SLOT_BASE_YAW_DEG[slot] * Math.PI) / 180;
  const fovRad = (66 * Math.PI) / 180;

  const coloredPoints: PhotogrammetryPoint[] = [];
  const lidarPoints: LidarPoint[] = [];

  const cols = 28;
  const rows = 18;
  const columnDepths: { x: number; z: number; edge: number }[] = [];

  for (let c = 0; c < cols; c++) {
    const normX = (c + 0.5) / cols;
    const px = Math.max(2, Math.min(width - 3, Math.floor(normX * width)));
    const angle = yawRad + (normX - 0.5) * fovRad;
    let colEdgeSum = 0;

    for (let r = 0; r < rows; r++) {
      const normY = (r + 0.5) / rows;
      const py = Math.max(1, Math.min(height - 2, Math.floor(normY * height)));
      const idx = (py * width + px) * 4;
      const idxL = (py * width + (px - 2)) * 4;
      const idxR = (py * width + (px + 2)) * 4;

      const red = rgba[idx] / 255;
      const green = rgba[idx + 1] / 255;
      const blue = rgba[idx + 2] / 255;
      const lumC = 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
      const lumL = 0.2126 * rgba[idxL] + 0.7152 * rgba[idxL + 1] + 0.0722 * rgba[idxL + 2];
      const lumR = 0.2126 * rgba[idxR] + 0.7152 * rgba[idxR + 1] + 0.0722 * rgba[idxR + 2];

      const grad = Math.abs(lumR - lumL) / 255;
      colEdgeSum += grad;

      // Perspective height & depth: lower frame sits closer, bright/flat surfaces sit along room wall
      const depthDist = Number(
        Math.max(
          1.4,
          Math.min(7.5, baseRange - normY * 1.15 - grad * 0.85 + (1 - lumC / 255) * 0.45)
        ).toFixed(2)
      );

      const x = Number((origin.x + Math.sin(angle) * depthDist).toFixed(2));
      const z = Number((origin.z - Math.cos(angle) * depthDist).toFixed(2));
      const y = Number(Math.max(0.08, Math.min(2.9, (1 - normY) * 2.75)).toFixed(2));

      coloredPoints.push({ x, y, z, r: red, g: green, b: blue });
      if (r % 3 === 0) {
        lidarPoints.push({ x, y, z, intensity: Math.min(1, 0.45 + grad * 2.5) });
      }
      if (r === Math.floor(rows / 2)) {
        columnDepths.push({ x, z, edge: colEdgeSum / rows });
      }
    }
  }

  const inferredWalls: WallSegment[] = [];
  if (columnDepths.length >= 6) {
    const segStart = columnDepths[1];
    const segEnd = columnDepths[columnDepths.length - 2];
    const len = Math.hypot(segEnd.x - segStart.x, segEnd.z - segStart.z);
    if (len >= 0.9) {
      inferredWalls.push({
        id: `wall-photo-${slot}-${Date.now()}`,
        label: `Muro Foto ${slot.toUpperCase()} (${len.toFixed(1)}m)`,
        start: { x: segStart.x, z: segStart.z },
        end: { x: segEnd.x, z: segEnd.z },
        height: 2.8,
        thickness: 0.18,
        material: 'concrete',
        attenuationDb: 10.5,
      });
    }
  }

  return {
    coloredPoints,
    lidarPoints,
    inferredWalls,
    depthSource: 'monocular_estimated',
    depthDisclaimer: 'Estimación monocular por gradiente/perspectiva RGB (no es medición LiDAR ToF real).',
  };
}

/**
 * Processes an overhead/aerial shot ("toma aérea de la ubicación") into:
 * - Orthographic ground elevation + color point cloud
 * - Top-down structural wall segments along strong contrast boundaries
 */
export function build3DStructureFromAerialPixels(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  spanMeters: number;
}): {
  coloredPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  inferredWalls: WallSegment[];
  depthSource: 'monocular_estimated';
  depthDisclaimer: string;
} {
  const { rgba, width, height, spanMeters } = params;
  const half = Math.max(4, spanMeters / 2);
  const coloredPoints: PhotogrammetryPoint[] = [];
  const lidarPoints: LidarPoint[] = [];
  const inferredWalls: WallSegment[] = [];

  const grid = 24;
  const wallCandidateRows: { x: number; z: number; strength: number }[] = [];

  for (let gy = 0; gy < grid; gy++) {
    const normZ = (gy + 0.5) / grid;
    const py = Math.max(2, Math.min(height - 3, Math.floor(normZ * height)));

    for (let gx = 0; gx < grid; gx++) {
      const normX = (gx + 0.5) / grid;
      const px = Math.max(2, Math.min(width - 3, Math.floor(normX * width)));

      const idx = (py * width + px) * 4;
      const idxR = (py * width + (px + 2)) * 4;
      const idxD = ((py + 2) * width + px) * 4;

      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;
      const lum = (0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2]) / 255;
      const lumR = (0.2126 * rgba[idxR] + 0.7152 * rgba[idxR + 1] + 0.0722 * rgba[idxR + 2]) / 255;
      const lumD = (0.2126 * rgba[idxD] + 0.7152 * rgba[idxD + 1] + 0.0722 * rgba[idxD + 2]) / 255;

      const edge = Math.min(1, (Math.abs(lumR - lum) + Math.abs(lumD - lum)) * 2.6);
      const x = Number(((normX - 0.5) * spanMeters).toFixed(2));
      const z = Number(((normZ - 0.5) * spanMeters).toFixed(2));

      // Strong top-down edges correspond to perimeter walls, roofs, or tall structures
      const elev = edge >= 0.36 ? Number((0.8 + edge * 2.0).toFixed(2)) : 0.08;
      coloredPoints.push({ x, y: elev, z, r, g, b });
      if (edge >= 0.25) {
        lidarPoints.push({ x, y: elev, z, intensity: edge });
        wallCandidateRows.push({ x, z, strength: edge });
      }
    }
  }

  // Extract strong top-down perimeter edges into 3D WallSegments (capped to keep 3D crisp)
  const sortedCandidates = [...wallCandidateRows]
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 14);

  const used = new Set<number>();
  for (let i = 0; i < sortedCandidates.length; i++) {
    if (used.has(i)) continue;
    let bestJ = -1;
    let bestDist = 999;
    for (let j = i + 1; j < sortedCandidates.length; j++) {
      if (used.has(j)) continue;
      const d = Math.hypot(
        sortedCandidates[j].x - sortedCandidates[i].x,
        sortedCandidates[j].z - sortedCandidates[i].z
      );
      if (d >= 1.2 && d <= half * 1.15 && d < bestDist) {
        bestDist = d;
        bestJ = j;
      }
    }
    if (bestJ !== -1 && inferredWalls.length < 6) {
      used.add(i);
      used.add(bestJ);
      inferredWalls.push({
        id: `wall-aerial-${Date.now()}-${inferredWalls.length}`,
        label: `Estructura Aérea #${inferredWalls.length + 1} (${bestDist.toFixed(1)}m)`,
        start: { x: sortedCandidates[i].x, z: sortedCandidates[i].z },
        end: { x: sortedCandidates[bestJ].x, z: sortedCandidates[bestJ].z },
        height: 2.8,
        thickness: 0.2,
        material: 'concrete',
        attenuationDb: 11,
      });
    }
  }

  return {
    coloredPoints,
    lidarPoints,
    inferredWalls,
    depthSource: 'monocular_estimated',
    depthDisclaimer: 'Elevación estimada desde contraste superior RGB (requiere escala conocida para métrica real).',
  };
}

/**
 * Runs 100% offline 3D spatial anomaly analysis across the reconstructed LiDAR/photo mesh,
 * walls, real EMF/IR/RF sensors, and occlusion shadows.
 */
export function analyze3DSpatialAnomaliesOffline(
  world: SpatialWorldState
): SpatialAnomaly[] {
  const anomalies: SpatialAnomaly[] = [];
  const now = Date.now();

  // 1. EMF magnetic anomalies
  for (const em of world.emitters) {
    if (em.kind === 'emf_source' || em.emfMicroTesla >= 85) {
      anomalies.push({
        id: `anom-emf-${em.id}`,
        title: `Anomalía Electromagnética (${em.emfMicroTesla.toFixed(1)} μT)`,
        kind: 'anomalia_emf',
        severity: em.emfMicroTesla >= 110 ? 'alta' : 'media',
        position: { ...em.estimatedPosition },
        detail: `Pico magnético medido por sensor en ${em.roomName}. Puede corresponder a cableado oculto, transformador o equipo activo.`,
        recommendation: 'Inspeccionar muro/zona cercana con Visor Térmico/EMF y cámara.',
        source: 'lidar_foto_offline',
        detectedAt: now,
      });
    } else if (em.kind === 'infrared_led' || em.irIntensity >= 40) {
      anomalies.push({
        id: `anom-ir-${em.id}`,
        title: `Emisor Infrarrojo Detectado (${em.irIntensity}%)`,
        kind: 'emisor_ir_oculto',
        severity: 'alta',
        position: { ...em.estimatedPosition },
        detail: `Fuente infrarroja (${em.frequencyLabel}) detectada en el campo visual.`,
        recommendation: 'Verificar si pertenece a una cámara autorizada o dispositivo oculto.',
        source: 'lidar_foto_offline',
        detectedAt: now,
      });
    } else if (em.isHiddenRisk || em.status === 'moving') {
      anomalies.push({
        id: `anom-rf-${em.id}`,
        title: `Transmisión RF / Variación (${em.name})`,
        kind: 'transmision_rf',
        severity: em.isHiddenRisk ? 'alta' : 'media',
        position: { ...em.estimatedPosition },
        detail: `Señal ${em.frequencyLabel} con Δ ${em.deltaDbm.toFixed(1)} dBm dentro del modelo 3D.`,
        recommendation: 'Ubicar en el Mapa 3D y validar contra inventario de Cosas Definidas.',
        source: 'lidar_foto_offline',
        detectedAt: now,
      });
    }
  }

  // 2. Check RF / motion targets occluded behind scanned walls (structural blind spots)
  for (const hum of world.humans) {
    const occ = computeWallOcclusionDb(
      { x: world.sensorRigPos.x, z: world.sensorRigPos.z },
      { x: hum.position.x, z: hum.position.z },
      world.walls
    );
    if (occ.wallCount >= 1) {
      anomalies.push({
        id: `anom-occ-${hum.id}`,
        title: `Detección Tras Muro (${hum.label})`,
        kind: 'cavidad_estructural',
        severity: 'media',
        position: { x: hum.position.x, y: 1.4, z: hum.position.z },
        detail: `Objetivo detrás de ${occ.wallCount} muro(s) (${occ.totalLossDb.toFixed(1)} dB de atenuación).`,
        recommendation: 'Verificar acceso de esa locación en el plano 3D.',
        source: 'lidar_foto_offline',
        detectedAt: now,
      });
    }
  }

  // 3. Discontinuity / void check inside scanned walls & unmapped aerial obstacles
  if (world.coloredMeshPoints.length > 40 && world.walls.length > 0) {
    const wallPts = world.walls.map((w) => ({
      id: w.id,
      label: w.label,
      midX: (w.start.x + w.end.x) * 0.5,
      midZ: (w.start.z + w.end.z) * 0.5,
      len: Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z),
    }));
    for (const wp of wallPts) {
      const nearby = world.coloredMeshPoints.filter(
        (p) => Math.hypot(p.x - wp.midX, p.z - wp.midZ) <= 1.2
      ).length;
      if (nearby === 0 && wp.len >= 2.0) {
        anomalies.push({
          id: `anom-void-${wp.id}`,
          title: `Zona sin Cobertura Fotogramétrica (${wp.label})`,
          kind: 'diferencia_aerea',
          severity: 'baja',
          position: { x: wp.midX, y: 1.4, z: wp.midZ },
          detail: `Muro mapeado sin densidad de fotos/LiDAR directa; posible zona ciega o hueco.`,
          recommendation: 'Tomar una foto adicional apuntando a este sector.',
          source: 'lidar_foto_offline',
          detectedAt: now,
        });
      }
    }
  }

  return anomalies.slice(0, 30);
}

/**
 * Projects RGB pixels from a captured photo onto a measured wall segment of any room shape,
 * offsetting depth slightly by horizontal luminance gradient (clearly flagged as monocular_estimated).
 */
export function projectPixelsOntoWallSegment(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  wall: WallSegment;
  roomCenter: { x: number; z: number };
  cols?: number;
  rows?: number;
}): {
  coloredPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
} {
  const { rgba, width, height, wall, roomCenter } = params;
  const cols = params.cols ?? 22;
  const rows = params.rows ?? 14;
  const coloredPoints: PhotogrammetryPoint[] = [];
  const lidarPoints: LidarPoint[] = [];

  const dx = wall.end.x - wall.start.x;
  const dz = wall.end.z - wall.start.z;
  const segLen = Math.hypot(dx, dz) || 1;
  // Normal pointing inward toward the room center
  let nx = -dz / segLen;
  let nz = dx / segLen;
  const midX = (wall.start.x + wall.end.x) * 0.5;
  const midZ = (wall.start.z + wall.end.z) * 0.5;
  if ((roomCenter.x - midX) * nx + (roomCenter.z - midZ) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }

  for (let c = 0; c < cols; c++) {
    const u = (c + 0.5) / cols;
    const px = Math.max(2, Math.min(width - 3, Math.floor(u * width)));
    const bx = wall.start.x + dx * u;
    const bz = wall.start.z + dz * u;

    for (let r = 0; r < rows; r++) {
      const v = (r + 0.5) / rows;
      const py = Math.max(1, Math.min(height - 2, Math.floor(v * height)));
      const idx = (py * width + px) * 4;
      const idxL = (py * width + (px - 2)) * 4;
      const idxR = (py * width + (px + 2)) * 4;

      const red = rgba[idx] / 255;
      const green = rgba[idx + 1] / 255;
      const blue = rgba[idx + 2] / 255;
      const lumL = 0.2126 * rgba[idxL] + 0.7152 * rgba[idxL + 1] + 0.0722 * rgba[idxL + 2];
      const lumR = 0.2126 * rgba[idxR] + 0.7152 * rgba[idxR + 1] + 0.0722 * rgba[idxR + 2];
      const grad = Math.abs(lumR - lumL) / 255;

      // Subtle inward relief along the wall plane (never claims real ToF depth)
      const relief = Math.min(0.32, grad * 0.45);
      const x = Number((bx + nx * relief).toFixed(2));
      const z = Number((bz + nz * relief).toFixed(2));
      const y = Number(Math.max(0.08, Math.min(wall.height - 0.05, (1 - v) * wall.height)).toFixed(2));

      coloredPoints.push({ x, y, z, r: red, g: green, b: blue });
      if (r % 3 === 0) {
        lidarPoints.push({ x, y, z, intensity: Math.min(1, 0.45 + grad * 2.2) });
      }
    }
  }

  return { coloredPoints, lidarPoints };
}

/**
 * Generates a cohesive 3D location model (shaped walls, named LocationZone, colored point cloud,
 * and optional aerial elevation) from a room-shape specification plus any captured directional photos.
 */
export function generateLocationModelFromScan(params: {
  roomShape: RoomShapeParams;
  directionalSamples: Array<{
    slot: Exclude<PhotoScanSlot, 'aerial'>;
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  }>;
  aerialSample?: {
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
  };
}): GeneratedRoomModel & {
  location: LocationZone;
  depthSource: 'measured_geometry' | 'monocular_estimated';
  depthDisclaimer: string;
} {
  const room = generateShapedRoomModel(params.roomShape);
  const hasPhotos = params.directionalSamples.length > 0 || Boolean(params.aerialSample);
  if (!hasPhotos) {
    return {
      ...room,
      depthSource: 'measured_geometry',
      depthDisclaimer: 'Geometría generada a partir de las dimensiones y forma medidas del cuarto.',
    };
  }

  const coloredPoints: PhotogrammetryPoint[] = [];
  const lidarPoints: LidarPoint[] = [...room.lidarPoints];

  // Match each directional photo to the wall whose outward normal best aligns with the slot azimuth
  for (const sample of params.directionalSamples) {
    if (room.walls.length === 0) break;
    const yawRad = (SLOT_BASE_YAW_DEG[sample.slot] * Math.PI) / 180;
    const targetDirX = Math.sin(yawRad);
    const targetDirZ = -Math.cos(yawRad);

    let bestWall = room.walls[0];
    let bestScore = -Infinity;
    for (const w of room.walls) {
      const mx = (w.start.x + w.end.x) * 0.5 - room.location.center.x;
      const mz = (w.start.z + w.end.z) * 0.5 - room.location.center.z;
      const mag = Math.hypot(mx, mz) || 1;
      const score = (mx / mag) * targetDirX + (mz / mag) * targetDirZ;
      if (score > bestScore) {
        bestScore = score;
        bestWall = w;
      }
    }

    const projected = projectPixelsOntoWallSegment({
      rgba: sample.rgba,
      width: sample.width,
      height: sample.height,
      wall: bestWall,
      roomCenter: room.location.center,
    });
    coloredPoints.push(...projected.coloredPoints);
    lidarPoints.push(...projected.lidarPoints);
  }

  // Keep subtle structural points for any walls without photo textures
  if (coloredPoints.length < 100) {
    coloredPoints.push(...room.coloredPoints);
  }

  // Add aerial floor relief scaled to the room bounds if an aerial image was provided
  if (params.aerialSample) {
    const spanX = Math.max(2, room.bounds.maxX - room.bounds.minX);
    const spanZ = Math.max(2, room.bounds.maxZ - room.bounds.minZ);
    const aerialRes = build3DStructureFromAerialPixels({
      rgba: params.aerialSample.rgba,
      width: params.aerialSample.width,
      height: params.aerialSample.height,
      spanMeters: Math.max(spanX, spanZ),
    });
    for (const p of aerialRes.coloredPoints) {
      if (p.y <= 0.35) {
        coloredPoints.push({
          ...p,
          x: Number((p.x + room.location.center.x).toFixed(2)),
          z: Number((p.z + room.location.center.z).toFixed(2)),
        });
      }
    }
    lidarPoints.push(
      ...aerialRes.lidarPoints.map((p) => ({
        ...p,
        x: Number((p.x + room.location.center.x).toFixed(2)),
        z: Number((p.z + room.location.center.z).toFixed(2)),
      }))
    );
  }

  return {
    ...room,
    coloredPoints: coloredPoints.slice(-3400),
    lidarPoints: lidarPoints.slice(-2800),
    depthSource: 'monocular_estimated',
    depthDisclaimer:
      'Textura proyectada sobre la forma medida del cuarto; cualquier relieve derivado de fotos RGB es estimación monocular.',
  };
}

export type VideoScanGeometryMode = 'rect_auto' | 'manhattan' | 'partial';

export interface VideoWallChecklist {
  north: number; // 0..100%
  east: number;
  south: number;
  west: number;
}

export interface VideoLidarOverlayFeature {
  nx: number; // 0..1 across full uncropped video frame
  ny: number; // 0..1 down full uncropped video frame
  strength: number; // 0..1 edge contrast intensity
  depthMeters: number; // estimated distance in meters
  r: number;
  g: number;
  b: number;
}

export interface VideoLidarSector {
  angleDeg: number; // sector center 0..350
  distanceMeters: number | null;
  samples: number;
  confidence: number; // 0..1
}

export interface RgbAccum {
  r: number;
  g: number;
  b: number;
  count: number;
}

export interface VideoSurfaceColorSamples {
  floor: RgbAccum;
  ceiling: RgbAccum;
  north: RgbAccum;
  east: RgbAccum;
  south: RgbAccum;
  west: RgbAccum;
}

export interface VideoSurfaceColorsHex {
  floorHex: string;
  ceilingHex: string;
  northHex: string;
  eastHex: string;
  southHex: string;
  westHex: string;
}

export interface VideoLidarScanState {
  sectors: VideoLidarSector[]; // 36 bins x 10 deg
  voxelColoredMap: Map<string, PhotogrammetryPoint>;
  voxelLidarMap: Map<string, LidarPoint>;
  coloredPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  walls: WallSegment[];
  frameCount: number;
  coveragePct: number;
  wallChecklist: VideoWallChecklist;
  meshTriangleCount: number;
  geometryMode: VideoScanGeometryMode;
  colorAccum: VideoSurfaceColorSamples;
  surfaceColorsHex: VideoSurfaceColorsHex;
  lastOverlayFeatures: VideoLidarOverlayFeature[];
  depthSource: 'monocular_estimated';
  depthDisclaimer: string;
}

const VIDEO_SECTOR_COUNT = 36; // 10 degrees each
const MAX_VIDEO_COLORED_VOXELS = 3400;
const MAX_VIDEO_LIDAR_VOXELS = 2200;

function emptyRgbAccum(): RgbAccum {
  return { r: 0, g: 0, b: 0, count: 0 };
}

function rgbToHex(acc: RgbAccum, fallback: string): string {
  if (acc.count <= 0) return fallback;
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = toByte(acc.r / acc.count).toString(16).padStart(2, '0');
  const g = toByte(acc.g / acc.count).toString(16).padStart(2, '0');
  const b = toByte(acc.b / acc.count).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

export function createVideoLidarScanState(
  geometryMode: VideoScanGeometryMode = 'rect_auto'
): VideoLidarScanState {
  const sectors: VideoLidarSector[] = Array.from({ length: VIDEO_SECTOR_COUNT }, (_, i) => ({
    angleDeg: i * 10,
    distanceMeters: null,
    samples: 0,
    confidence: 0,
  }));
  return {
    sectors,
    voxelColoredMap: new Map(),
    voxelLidarMap: new Map(),
    coloredPoints: [],
    lidarPoints: [],
    walls: [],
    frameCount: 0,
    coveragePct: 0,
    wallChecklist: { north: 0, east: 0, south: 0, west: 0 },
    meshTriangleCount: 0,
    geometryMode,
    colorAccum: {
      floor: emptyRgbAccum(),
      ceiling: emptyRgbAccum(),
      north: emptyRgbAccum(),
      east: emptyRgbAccum(),
      south: emptyRgbAccum(),
      west: emptyRgbAccum(),
    },
    surfaceColorsHex: {
      floorHex: '#334155',
      ceilingHex: '#cbd5e1',
      northHex: '#94a3b8',
      eastHex: '#94a3b8',
      southHex: '#94a3b8',
      westHex: '#94a3b8',
    },
    lastOverlayFeatures: [],
    depthSource: 'monocular_estimated',
    depthDisclaimer:
      'Reconstrucción progresiva en tiempo real desde video RGB (estimación monocular; no equivale a LiDAR ToF de hardware).',
  };
}

function normalizeDeg360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function computePercentile(vals: number[], p: number, fallback: number): number {
  if (vals.length === 0) return fallback;
  const sorted = [...vals].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export function computeWallChecklist(sectors: VideoLidarSector[]): VideoWallChecklist {
  const avgBucket = (angles: number[]) => {
    let hit = 0;
    for (const a of angles) {
      const idx = Math.round(normalizeDeg360(a) / 10) % VIDEO_SECTOR_COUNT;
      if (sectors[idx]?.samples > 0) hit += 1;
    }
    return Math.round((hit / angles.length) * 100);
  };
  return {
    north: avgBucket([320, 330, 340, 350, 0, 10, 20, 30, 40]),
    east: avgBucket([50, 60, 70, 80, 90, 100, 110, 120, 130]),
    south: avgBucket([140, 150, 160, 170, 180, 190, 200, 210, 220]),
    west: avgBucket([230, 240, 250, 260, 270, 280, 290, 300, 310]),
  };
}

function mkStraightWall(
  id: string,
  label: string,
  sx: number,
  sz: number,
  ex: number,
  ez: number,
  height: number,
  colorHex?: string
): WallSegment {
  return {
    id,
    label,
    start: { x: Number(sx.toFixed(2)), z: Number(sz.toFixed(2)) },
    end: { x: Number(ex.toFixed(2)), z: Number(ez.toFixed(2)) },
    height,
    thickness: 0.18,
    material: 'concrete',
    attenuationDb: 10.5,
    ...(colorHex ? { colorHex } : {}),
  };
}

/**
 * Fits crisp flat architectural walls onto scanned 10-degree sectors:
 * - 'rect_auto' (default): orthogonal 90° square/rectangular room (never circular!).
 *   Grows wall-by-wall (N/E/S/W) as each side is scanned.
 * - 'manhattan': 90° axis-aligned multi-corner walls for L-shapes, corridors, and irregular rooms.
 * - 'partial': only emits the flat straight wall face(s) actually captured, without closing unseen sides.
 */
export function buildWallsFromAngleBins(
  sectors: VideoLidarSector[],
  options?: {
    roomName?: string;
    wallHeight?: number;
    origin?: { x: number; z: number };
    geometryMode?: VideoScanGeometryMode;
    idPrefix?: string;
    surfaceColorsHex?: VideoSurfaceColorsHex;
  }
): WallSegment[] {
  const origin = options?.origin ?? { x: 0, z: 0 };
  const wallHeight = Math.max(2.0, Math.min(4.8, options?.wallHeight ?? 2.8));
  const prefix = options?.roomName ? `${options.roomName} · ` : '';
  const mode: VideoScanGeometryMode = options?.geometryMode ?? 'rect_auto';
  const idPrefix = options?.idPrefix ?? 'wall-video';
  const sc = options?.surfaceColorsHex;

  const hits: Array<{ x: number; z: number; angleDeg: number; dist: number; sectorIdx: number }> = [];
  for (let i = 0; i < sectors.length; i++) {
    const s = sectors[i];
    if (s.distanceMeters === null || s.samples === 0) continue;
    const rad = (s.angleDeg * Math.PI) / 180;
    hits.push({
      x: Math.sin(rad) * s.distanceMeters,
      z: -Math.cos(rad) * s.distanceMeters,
      angleDeg: s.angleDeg,
      dist: s.distanceMeters,
      sectorIdx: i,
    });
  }
  if (hits.length === 0) return [];

  const checklist = computeWallChecklist(sectors);

  // Estimate cardinal orthogonal wall distances using robust medians in each 90° face
  const sideVals = {
    north: hits.filter((h) => h.z < -0.25 && Math.abs(h.x) <= Math.abs(h.z) * 1.45).map((h) => Math.abs(h.z)),
    south: hits.filter((h) => h.z > 0.25 && Math.abs(h.x) <= Math.abs(h.z) * 1.45).map((h) => Math.abs(h.z)),
    east: hits.filter((h) => h.x > 0.25 && Math.abs(h.z) <= Math.abs(h.x) * 1.45).map((h) => Math.abs(h.x)),
    west: hits.filter((h) => h.x < -0.25 && Math.abs(h.z) <= Math.abs(h.x) * 1.45).map((h) => Math.abs(h.x)),
  };

  const allR = hits.map((h) => h.dist);
  const fallbackHalf = computePercentile(allR, 0.55, 3.0);

  const halfN = Math.max(1.1, Math.min(9.0, computePercentile(sideVals.north, 0.6, sideVals.south.length ? computePercentile(sideVals.south, 0.6, fallbackHalf) : fallbackHalf)));
  const halfS = Math.max(1.1, Math.min(9.0, computePercentile(sideVals.south, 0.6, sideVals.north.length ? halfN : fallbackHalf)));
  const halfE = Math.max(1.1, Math.min(9.0, computePercentile(sideVals.east, 0.6, sideVals.west.length ? computePercentile(sideVals.west, 0.6, fallbackHalf) : fallbackHalf)));
  const halfW = Math.max(1.1, Math.min(9.0, computePercentile(sideVals.west, 0.6, sideVals.east.length ? halfE : fallbackHalf)));

  const minX = origin.x - halfW;
  const maxX = origin.x + halfE;
  const minZ = origin.z - halfN;
  const maxZ = origin.z + halfS;
  const widthM = maxX - minX;
  const depthM = maxZ - minZ;

  // MODE 1: PARTIAL SCAN (emit ONLY actually captured straight walls!)
  if (mode === 'partial') {
    const walls: WallSegment[] = [];
    if (checklist.north >= 22) {
      walls.push(mkStraightWall(`${idPrefix}-n`, `${prefix}Pared Norte (${widthM.toFixed(1)}m)`, minX, minZ, maxX, minZ, wallHeight, sc?.northHex));
    }
    if (checklist.east >= 22) {
      walls.push(mkStraightWall(`${idPrefix}-e`, `${prefix}Pared Este (${depthM.toFixed(1)}m)`, maxX, minZ, maxX, maxZ, wallHeight, sc?.eastHex));
    }
    if (checklist.south >= 22) {
      walls.push(mkStraightWall(`${idPrefix}-s`, `${prefix}Pared Sur (${widthM.toFixed(1)}m)`, maxX, maxZ, minX, maxZ, wallHeight, sc?.southHex));
    }
    if (checklist.west >= 22) {
      walls.push(mkStraightWall(`${idPrefix}-w`, `${prefix}Pared Oeste (${depthM.toFixed(1)}m)`, minX, maxZ, minX, minZ, wallHeight, sc?.westHex));
    }
    // Always emit at least the dominant flat front plane once 2+ sectors are captured
    if (walls.length === 0 && hits.length >= 2) {
      const avgZ = computePercentile(hits.map((h) => h.z), 0.5, -2.5);
      const avgX = computePercentile(hits.map((h) => h.x), 0.5, 0);
      if (Math.abs(avgZ) >= Math.abs(avgX)) {
        const zPlane = origin.z + avgZ;
        const x0 = origin.x + Math.min(...hits.map((h) => h.x)) - 0.35;
        const x1 = origin.x + Math.max(...hits.map((h) => h.x)) + 0.35;
        if (x1 - x0 >= 0.7) {
          walls.push(mkStraightWall(`${idPrefix}-p0`, `${prefix}Muro Parcial (${(x1 - x0).toFixed(1)}m)`, x0, zPlane, x1, zPlane, wallHeight, avgZ < 0 ? sc?.northHex : sc?.southHex));
        }
      } else {
        const xPlane = origin.x + avgX;
        const z0 = origin.z + Math.min(...hits.map((h) => h.z)) - 0.35;
        const z1 = origin.z + Math.max(...hits.map((h) => h.z)) + 0.35;
        if (z1 - z0 >= 0.7) {
          walls.push(mkStraightWall(`${idPrefix}-p0`, `${prefix}Muro Parcial (${(z1 - z0).toFixed(1)}m)`, xPlane, z0, xPlane, z1, wallHeight, avgX > 0 ? sc?.eastHex : sc?.westHex));
        }
      }
    }
    return walls;
  }

  // MODE 2: MANHATTAN 90° (supports L-shapes & corridors by snapping hit segments strictly to X/Z axes!)
  if (mode === 'manhattan' && hits.length >= 6) {
    const qHits = {
      ne: hits.filter((h) => h.x >= 0 && h.z <= 0),
      se: hits.filter((h) => h.x >= 0 && h.z > 0),
      sw: hits.filter((h) => h.x < 0 && h.z > 0),
      nw: hits.filter((h) => h.x < 0 && h.z <= 0),
    };
    const rNE = computePercentile(qHits.ne.map((h) => Math.max(Math.abs(h.x), Math.abs(h.z))), 0.6, fallbackHalf);
    const rSE = computePercentile(qHits.se.map((h) => Math.max(Math.abs(h.x), Math.abs(h.z))), 0.6, fallbackHalf);
    const rSW = computePercentile(qHits.sw.map((h) => Math.max(Math.abs(h.x), Math.abs(h.z))), 0.6, fallbackHalf);
    const rNW = computePercentile(qHits.nw.map((h) => Math.max(Math.abs(h.x), Math.abs(h.z))), 0.6, fallbackHalf);

    const maxR = Math.max(rNE, rSE, rSW, rNW);
    const minR = Math.min(rNE, rSE, rSW, rNW);
    if (maxR - minR >= 0.9 && qHits.ne.length >= 2 && qHits.se.length >= 2 && qHits.sw.length >= 2 && qHits.nw.length >= 2) {
      const notch = minR === rNE ? 'ne' : minR === rSE ? 'se' : minR === rSW ? 'sw' : 'nw';
      const cutX = origin.x + (notch === 'ne' || notch === 'se' ? minR * 0.45 : -minR * 0.45);
      const cutZ = origin.z + (notch === 'ne' || notch === 'nw' ? -minR * 0.45 : minR * 0.45);
      let poly: Array<{ x: number; z: number }>;
      if (notch === 'ne') {
        poly = [
          { x: minX, z: minZ },
          { x: cutX, z: minZ },
          { x: cutX, z: cutZ },
          { x: maxX, z: cutZ },
          { x: maxX, z: maxZ },
          { x: minX, z: maxZ },
        ];
      } else if (notch === 'se') {
        poly = [
          { x: minX, z: minZ },
          { x: maxX, z: minZ },
          { x: maxX, z: cutZ },
          { x: cutX, z: cutZ },
          { x: cutX, z: maxZ },
          { x: minX, z: maxZ },
        ];
      } else if (notch === 'sw') {
        poly = [
          { x: minX, z: minZ },
          { x: maxX, z: minZ },
          { x: maxX, z: maxZ },
          { x: cutX, z: maxZ },
          { x: cutX, z: cutZ },
          { x: minX, z: cutZ },
        ];
      } else {
        poly = [
          { x: cutX, z: minZ },
          { x: maxX, z: minZ },
          { x: maxX, z: maxZ },
          { x: minX, z: maxZ },
          { x: minX, z: cutZ },
          { x: cutX, z: cutZ },
        ];
      }
      return poly.map((a, idx) => {
        const b = poly[(idx + 1) % poly.length];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const mx = (a.x + b.x) * 0.5 - origin.x;
        const mz = (a.z + b.z) * 0.5 - origin.z;
        const wallColor =
          Math.abs(mz) >= Math.abs(mx)
            ? mz < 0
              ? sc?.northHex
              : sc?.southHex
            : mx > 0
              ? sc?.eastHex
              : sc?.westHex;
        return mkStraightWall(`${idPrefix}-m${idx}`, `${prefix}Muro 90° #${idx + 1} (${len.toFixed(1)}m)`, a.x, a.z, b.x, b.z, wallHeight, wallColor);
      });
    }
  }

  // MODE 3 (DEFAULT): RECT_AUTO — Crisp 90° Square / Rectangular Architectural Room (NEVER circular!)
  const walls: WallSegment[] = [];
  const facesCovered =
    (checklist.north > 0 ? 1 : 0) +
    (checklist.east > 0 ? 1 : 0) +
    (checklist.south > 0 ? 1 : 0) +
    (checklist.west > 0 ? 1 : 0);

  if (facesCovered >= 3 || hits.length >= 12) {
    walls.push(
      mkStraightWall(`${idPrefix}-n`, `${prefix}Pared Norte (${widthM.toFixed(1)}m)`, minX, minZ, maxX, minZ, wallHeight, sc?.northHex),
      mkStraightWall(`${idPrefix}-e`, `${prefix}Pared Este (${depthM.toFixed(1)}m)`, maxX, minZ, maxX, maxZ, wallHeight, sc?.eastHex),
      mkStraightWall(`${idPrefix}-s`, `${prefix}Pared Sur (${widthM.toFixed(1)}m)`, maxX, maxZ, minX, maxZ, wallHeight, sc?.southHex),
      mkStraightWall(`${idPrefix}-w`, `${prefix}Pared Oeste (${depthM.toFixed(1)}m)`, minX, maxZ, minX, minZ, wallHeight, sc?.westHex)
    );
  } else {
    if (checklist.north > 0) {
      walls.push(mkStraightWall(`${idPrefix}-n`, `${prefix}Pared Norte (${widthM.toFixed(1)}m)`, minX, minZ, maxX, minZ, wallHeight, sc?.northHex));
    }
    if (checklist.east > 0) {
      walls.push(mkStraightWall(`${idPrefix}-e`, `${prefix}Pared Este (${depthM.toFixed(1)}m)`, maxX, minZ, maxX, maxZ, wallHeight, sc?.eastHex));
    }
    if (checklist.south > 0) {
      walls.push(mkStraightWall(`${idPrefix}-s`, `${prefix}Pared Sur (${widthM.toFixed(1)}m)`, maxX, maxZ, minX, maxZ, wallHeight, sc?.southHex));
    }
    if (checklist.west > 0) {
      walls.push(mkStraightWall(`${idPrefix}-w`, `${prefix}Pared Oeste (${depthM.toFixed(1)}m)`, minX, maxZ, minX, minZ, wallHeight, sc?.westHex));
    }
  }
  return walls;
}

/**
 * Processes a single live video frame into the progressive 3D reconstruction state.
 * Mutates nothing external and keeps memory strictly bounded via voxel deduplication.
 */
export function processVideoLidarFrame(
  state: VideoLidarScanState,
  params: {
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
    headingDeg: number;
    pitchDeg?: number;
    fovDeg?: number;
    baseRangeMeters?: number;
    origin?: { x: number; z: number };
    roomName?: string;
    wallHeight?: number;
    geometryMode?: VideoScanGeometryMode;
    idPrefix?: string;
  }
): VideoLidarScanState {
  const { rgba, width, height } = params;
  if (width < 12 || height < 12 || rgba.length < width * height * 4) {
    return state;
  }
  const headingDeg = normalizeDeg360(params.headingDeg);
  const pitchRad = ((params.pitchDeg ?? 0) * Math.PI) / 180;
  const fovRad = ((params.fovDeg ?? 68) * Math.PI) / 180;
  const baseRange = Math.max(2.0, Math.min(8.5, params.baseRangeMeters ?? 3.8));
  const origin = params.origin ?? { x: 0, z: 0 };

  const cols = 22;
  const rows = 14;
  const overlayFeatures: VideoLidarOverlayFeature[] = [];
  const frameSectorAccum = new Map<number, { sum: number; count: number }>();

  for (let c = 0; c < cols; c++) {
    const normX = (c + 0.5) / cols;
    const px = Math.max(2, Math.min(width - 3, Math.floor(normX * width)));
    const angleDeg = normalizeDeg360(headingDeg + (((normX - 0.5) * fovRad * 180) / Math.PI));
    const angleRad = (angleDeg * Math.PI) / 180;
    const sectorIdx = Math.floor(angleDeg / 10) % VIDEO_SECTOR_COUNT;

    for (let r = 0; r < rows; r++) {
      const normY = (r + 0.5) / rows;
      const py = Math.max(2, Math.min(height - 3, Math.floor(normY * height)));

      const idx = (py * width + px) * 4;
      const idxL = (py * width + (px - 2)) * 4;
      const idxR = (py * width + (px + 2)) * 4;
      const idxU = ((py - 2) * width + px) * 4;
      const idxD = ((py + 2) * width + px) * 4;

      const rCol = rgba[idx];
      const gCol = rgba[idx + 1];
      const bCol = rgba[idx + 2];

      const lumC = 0.2126 * rCol + 0.7152 * gCol + 0.0722 * bCol;
      const lumL = 0.2126 * rgba[idxL] + 0.7152 * rgba[idxL + 1] + 0.0722 * rgba[idxL + 2];
      const lumR = 0.2126 * rgba[idxR] + 0.7152 * rgba[idxR + 1] + 0.0722 * rgba[idxR + 2];
      const lumU = 0.2126 * rgba[idxU] + 0.7152 * rgba[idxU + 1] + 0.0722 * rgba[idxU + 2];
      const lumD = 0.2126 * rgba[idxD] + 0.7152 * rgba[idxD + 1] + 0.0722 * rgba[idxD + 2];

      const gx = Math.abs(lumR - lumL) / 255;
      const gy = Math.abs(lumD - lumU) / 255;
      const grad = Math.min(1, Math.hypot(gx, gy) * 1.4);

      // Estimate surface depth from vertical perspective + edge salience + luminance cue
      const estDepth = Math.max(
        1.25,
        Math.min(7.2, baseRange - (normY - 0.5) * 1.4 - grad * 0.75 + (1 - lumC / 255) * 0.35)
      );

      // Keep high-salience edges + mid-band surface samples for real-time AR overlay
      if (grad >= 0.14 || (c % 3 === 0 && r % 3 === 0)) {
        overlayFeatures.push({
          nx: normX,
          ny: normY,
          strength: Math.max(0.18, grad),
          depthMeters: Number(estDepth.toFixed(2)),
          r: rCol / 255,
          g: gCol / 255,
          b: bCol / 255,
        });
      }

      // Accumulate mid-horizon samples for wall distance + real RGB wall/ceiling/floor colors
      if (normY < 0.22) {
        state.colorAccum.ceiling.r += rCol;
        state.colorAccum.ceiling.g += gCol;
        state.colorAccum.ceiling.b += bCol;
        state.colorAccum.ceiling.count += 1;
      } else if (normY > 0.78) {
        state.colorAccum.floor.r += rCol;
        state.colorAccum.floor.g += gCol;
        state.colorAccum.floor.b += bCol;
        state.colorAccum.floor.count += 1;
      } else if (normY >= 0.3 && normY <= 0.72) {
        const prevAcc = frameSectorAccum.get(sectorIdx) ?? { sum: 0, count: 0 };
        prevAcc.sum += estDepth;
        prevAcc.count += 1;
        frameSectorAccum.set(sectorIdx, prevAcc);

        const wallKey =
          angleDeg >= 315 || angleDeg < 45
            ? 'north'
            : angleDeg < 135
              ? 'east'
              : angleDeg < 225
                ? 'south'
                : 'west';
        state.colorAccum[wallKey].r += rCol;
        state.colorAccum[wallKey].g += gCol;
        state.colorAccum[wallKey].b += bCol;
        state.colorAccum[wallKey].count += 1;
      }

      // Project into 3D world space with pitch compensation
      const horizDist = estDepth * Math.max(0.45, Math.cos(pitchRad));
      const wx = origin.x + Math.sin(angleRad) * horizDist;
      const wz = origin.z - Math.cos(angleRad) * horizDist;
      const wy = Math.max(
        0.08,
        Math.min(
          params.wallHeight ?? 2.8,
          1.35 + (0.5 - normY) * 2.35 + Math.sin(pitchRad) * estDepth * 0.55
        )
      );

      // Spatial voxel hash (~0.25m cells) so scanning repeatedly refines instead of bloating
      const vx = Math.round(wx * 4);
      const vy = Math.round(wy * 4);
      const vz = Math.round(wz * 4);
      const vKey = `${vx},${vy},${vz}`;

      const existingColor = state.voxelColoredMap.get(vKey);
      if (existingColor) {
        // Exponential blend toward latest real video RGB
        existingColor.r = existingColor.r * 0.65 + (rCol / 255) * 0.35;
        existingColor.g = existingColor.g * 0.65 + (gCol / 255) * 0.35;
        existingColor.b = existingColor.b * 0.65 + (bCol / 255) * 0.35;
      } else if (state.voxelColoredMap.size < MAX_VIDEO_COLORED_VOXELS) {
        state.voxelColoredMap.set(vKey, {
          x: Number(wx.toFixed(2)),
          y: Number(wy.toFixed(2)),
          z: Number(wz.toFixed(2)),
          r: rCol / 255,
          g: gCol / 255,
          b: bCol / 255,
        });
      }

      if (grad >= 0.16) {
        const lKey = `${Math.round(wx * 3)},${Math.round(wy * 3)},${Math.round(wz * 3)}`;
        const prevL = state.voxelLidarMap.get(lKey);
        if (prevL) {
          prevL.intensity = Math.max(prevL.intensity, Math.min(1, 0.38 + grad * 0.7));
        } else if (state.voxelLidarMap.size < MAX_VIDEO_LIDAR_VOXELS) {
          state.voxelLidarMap.set(lKey, {
            x: Number(wx.toFixed(2)),
            y: Number(wy.toFixed(2)),
            z: Number(wz.toFixed(2)),
            intensity: Math.min(1, 0.38 + grad * 0.7),
          });
        }
      }
    }
  }

  // Smooth exponential update on each visited angular sector
  for (const [sectorIdx, acc] of frameSectorAccum.entries()) {
    const avg = acc.sum / acc.count;
    const s = state.sectors[sectorIdx];
    s.distanceMeters =
      s.distanceMeters === null
        ? Number(avg.toFixed(2))
        : Number((s.distanceMeters * 0.68 + avg * 0.32).toFixed(2));
    s.samples += 1;
    s.confidence = Math.min(1, s.samples / 8);
  }

  state.surfaceColorsHex = {
    floorHex: rgbToHex(state.colorAccum.floor, '#334155'),
    ceilingHex: rgbToHex(state.colorAccum.ceiling, '#cbd5e1'),
    northHex: rgbToHex(state.colorAccum.north, '#94a3b8'),
    eastHex: rgbToHex(state.colorAccum.east, '#94a3b8'),
    southHex: rgbToHex(state.colorAccum.south, '#94a3b8'),
    westHex: rgbToHex(state.colorAccum.west, '#94a3b8'),
  };

  const visitedCount = state.sectors.filter((s) => s.samples > 0).length;
  state.coveragePct = Math.round((visitedCount / VIDEO_SECTOR_COUNT) * 100);
  state.wallChecklist = computeWallChecklist(state.sectors);
  state.frameCount += 1;
  state.coloredPoints = Array.from(state.voxelColoredMap.values());
  state.lidarPoints = Array.from(state.voxelLidarMap.values());
  state.lastOverlayFeatures = overlayFeatures.slice(0, 180);
  state.meshTriangleCount = Math.max(0, state.coloredPoints.length * 1.45 | 0);
  if (params.geometryMode) {
    state.geometryMode = params.geometryMode;
  }
  state.walls = buildWallsFromAngleBins(state.sectors, {
    roomName: params.roomName,
    wallHeight: params.wallHeight,
    origin,
    geometryMode: state.geometryMode,
    idPrefix: params.idPrefix,
    surfaceColorsHex: state.surfaceColorsHex,
  });

  return state;
}

/**
 * Converts a live video scan state into a named LocationZone + metrics + real floor/ceiling colors for the 3D scene.
 */
export function buildLocationZoneFromVideoScan(
  state: VideoLidarScanState,
  name: string,
  wallHeight = 2.8
): { location: LocationZone; areaM2: number; volumeM3: number; bounds: { minX: number; maxX: number; minZ: number; maxZ: number } } {
  const allXs = state.walls.flatMap((w) => [w.start.x, w.end.x]);
  const allZs = state.walls.flatMap((w) => [w.start.z, w.end.z]);
  let minX = allXs.length ? Math.min(...allXs) : -2;
  let maxX = allXs.length ? Math.max(...allXs) : 2;
  let minZ = allZs.length ? Math.min(...allZs) : -2;
  let maxZ = allZs.length ? Math.max(...allZs) : 2;
  if (maxX - minX < 0.8) { minX -= 1.2; maxX += 1.2; }
  if (maxZ - minZ < 0.8) { minZ -= 1.2; maxZ += 1.2; }

  const verts = state.walls.map((w) => w.start);
  let areaM2 = Number(((maxX - minX) * (maxZ - minZ)).toFixed(2));
  if (state.walls.length >= 3 && state.geometryMode !== 'partial') {
    let sum = 0;
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % verts.length];
      sum += a.x * b.z - b.x * a.z;
    }
    const polyArea = Math.abs(sum * 0.5);
    if (polyArea >= 0.5) areaM2 = Number(polyArea.toFixed(2));
  }

  const cx = Number(((minX + maxX) * 0.5).toFixed(2));
  const cz = Number(((minZ + maxZ) * 0.5).toFixed(2));
  const radiusMeters = Number(
    Math.max(1.5, Math.min(14, Math.hypot(maxX - minX, maxZ - minZ) * 0.5)).toFixed(2)
  );
  const volumeM3 = Number((areaM2 * wallHeight).toFixed(2));

  return {
    location: {
      id: `loc-video-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: name.trim() || 'Escaneo Video 3D',
      center: { x: cx, z: cz },
      radiusMeters,
      colorHex: '#06B6D4',
      surfaceColors: {
        floorHex: state.surfaceColorsHex.floorHex,
        ceilingHex: state.surfaceColorsHex.ceilingHex,
        wallHeight,
        minX: Number(minX.toFixed(2)),
        maxX: Number(maxX.toFixed(2)),
        minZ: Number(minZ.toFixed(2)),
        maxZ: Number(maxZ.toFixed(2)),
      },
      notes: `Escaneo de video en vivo (${state.frameCount} cuadros · ${state.coveragePct}% · ${state.geometryMode} · monocular estimado)`,
      createdAt: Date.now(),
    },
    areaM2,
    volumeM3,
    bounds: { minX, maxX, minZ, maxZ },
  };
}


