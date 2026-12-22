import type {
  DefinedMapItem,
  LidarPoint,
  LocationZone,
  PhotogrammetryPoint,
  SpatialAnomaly,
  SpatialWorldState,
  WallMaterial,
  WallSegment,
} from './types';

export type RoomShapeKind =
  | 'rectangular'
  | 'l_shape'
  | 'u_shape'
  | 't_shape'
  | 'corridor'
  | 'octagonal'
  | 'polygon';

export interface RoomShapeMeta {
  id: RoomShapeKind;
  label: string;
  shortLabel: string;
  description: string;
  hasWings: boolean;
}

export const ROOM_SHAPES: RoomShapeMeta[] = [
  {
    id: 'rectangular',
    label: 'Rectangular / Cuadrado',
    shortLabel: 'Rectángulo',
    description: 'Cuarto estándar de 4 muros cerrados.',
    hasWings: false,
  },
  {
    id: 'l_shape',
    label: 'En L (Esquina)',
    shortLabel: 'En L',
    description: 'Estancia principal con ala lateral.',
    hasWings: true,
  },
  {
    id: 'u_shape',
    label: 'En U (Patio / Galería)',
    shortLabel: 'En U',
    description: 'Dos alas paralelas unidas por un puente.',
    hasWings: true,
  },
  {
    id: 't_shape',
    label: 'En T (Vestíbulo)',
    shortLabel: 'En T',
    description: 'Salón transversal con pasillo central.',
    hasWings: true,
  },
  {
    id: 'corridor',
    label: 'Pasillo / Corredor',
    shortLabel: 'Pasillo',
    description: 'Espacio alargado con accesos extremos.',
    hasWings: false,
  },
  {
    id: 'octagonal',
    label: 'Octagonal / Sala Circular',
    shortLabel: 'Octágono',
    description: '8 muros perimetrales para salas amplias.',
    hasWings: false,
  },
  {
    id: 'polygon',
    label: 'Polígono Libre (Cámara)',
    shortLabel: 'Polígono',
    description: 'Forma medida punto por punto desde la cámara.',
    hasWings: false,
  },
];

export interface RoomShapeParams {
  name: string;
  shape: RoomShapeKind;
  widthM: number;
  depthM: number;
  heightM: number;
  wingWidthM?: number;
  wingDepthM?: number;
  material: WallMaterial;
  offsetX?: number;
  offsetZ?: number;
  colorHex?: string;
  polygonPoints?: Array<{ x: number; z: number }>;
  leaveDoorGap?: boolean;
  notes?: string;
}

export interface GeneratedRoomModel {
  location: LocationZone;
  walls: WallSegment[];
  vertices: Array<{ x: number; z: number }>;
  lidarPoints: LidarPoint[];
  coloredPoints: PhotogrammetryPoint[];
  areaM2: number;
  volumeM3: number;
  perimeterM: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  shape: RoomShapeKind;
  shapeLabel: string;
}

export type SceneDepthSource =
  | 'empty'
  | 'measured_geometry'
  | 'monocular_estimated'
  | 'real_lidar_import'
  | 'mixed';

export interface SpatialSceneRecord {
  id: string;
  name: string;
  roomId: string;
  createdAt: number;
  updatedAt: number;
  shapeLabel: string;
  walls: WallSegment[];
  locations: LocationZone[];
  definedItems: DefinedMapItem[];
  realPointCloud: LidarPoint[];
  coloredMeshPoints: PhotogrammetryPoint[];
  aerialFloorDataUrl?: string;
  aerialSpanMeters: number;
  anomalies: SpatialAnomaly[];
  depthSource: SceneDepthSource;
}

export const SCENES_STORAGE_KEY = 'omniscan_scenes_v1';
export const ACTIVE_SCENE_STORAGE_KEY = 'omniscan_active_scene_v1';
export const LEGACY_MAP_STORAGE_KEY = 'echomesh_scanned_map_v1';

const MATERIAL_ATTENUATION_DB: Record<WallMaterial, number> = {
  concrete: 10.5,
  drywall: 4.2,
  glass: 1.9,
};

const MATERIAL_THICKNESS_M: Record<WallMaterial, number> = {
  concrete: 0.2,
  drywall: 0.12,
  glass: 0.06,
};

const MATERIAL_RGB: Record<WallMaterial, [number, number, number]> = {
  concrete: [0.56, 0.64, 0.74],
  drywall: [0.76, 0.81, 0.86],
  glass: [0.35, 0.78, 0.94],
};

const LOCATION_COLORS = [
  '#38BDF8',
  '#10B981',
  '#F59E0B',
  '#A78BFA',
  '#FB7185',
  '#22D3EE',
];

function clampNum(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function getShapeLabel(shape: RoomShapeKind): string {
  return ROOM_SHAPES.find((s) => s.id === shape)?.shortLabel ?? 'Polígono';
}

export function buildRoomPolygonVertices(params: RoomShapeParams): Array<{ x: number; z: number }> {
  const ox = Number.isFinite(params.offsetX) ? (params.offsetX as number) : 0;
  const oz = Number.isFinite(params.offsetZ) ? (params.offsetZ as number) : 0;
  const w = clampNum(params.widthM, 1.5, 45, 6);
  const d = clampNum(params.depthM, 1.5, 45, 5);
  const hw = w / 2;
  const hd = d / 2;

  const wingW = clampNum(params.wingWidthM ?? w * 0.45, 1, w * 0.8, w * 0.45);
  const wingD = clampNum(params.wingDepthM ?? d * 0.45, 1, d * 0.8, d * 0.45);

  let raw: Array<{ x: number; z: number }> = [];

  switch (params.shape) {
    case 'rectangular': {
      raw = [
        { x: -hw, z: -hd },
        { x: hw, z: -hd },
        { x: hw, z: hd },
        { x: -hw, z: hd },
      ];
      break;
    }
    case 'corridor': {
      const cw = Math.max(1.2, Math.min(3.5, Math.min(w, d) * 0.6));
      const cl = Math.max(w, d, 4.5);
      const chw = cw / 2;
      const chl = cl / 2;
      raw = [
        { x: -chl, z: -chw },
        { x: chl, z: -chw },
        { x: chl, z: chw },
        { x: -chl, z: chw },
      ];
      break;
    }
    case 'l_shape': {
      const cutX = -hw + wingW;
      const cutZ = -hd + wingD;
      raw = [
        { x: -hw, z: -hd },
        { x: hw, z: -hd },
        { x: hw, z: cutZ },
        { x: cutX, z: cutZ },
        { x: cutX, z: hd },
        { x: -hw, z: hd },
      ];
      break;
    }
    case 'u_shape': {
      const leftInner = -hw + Math.min(wingW, w * 0.36);
      const rightInner = hw - Math.min(wingW, w * 0.36);
      const innerBackZ = -hd + Math.min(wingD, d * 0.65);
      raw = [
        { x: -hw, z: -hd },
        { x: hw, z: -hd },
        { x: hw, z: hd },
        { x: rightInner, z: hd },
        { x: rightInner, z: innerBackZ },
        { x: leftInner, z: innerBackZ },
        { x: leftInner, z: hd },
        { x: -hw, z: hd },
      ];
      break;
    }
    case 't_shape': {
      const barD = Math.min(wingD, d * 0.55);
      const stemHW = Math.min(wingW, w * 0.5) / 2;
      const barBottomZ = -hd + barD;
      raw = [
        { x: -hw, z: -hd },
        { x: hw, z: -hd },
        { x: hw, z: barBottomZ },
        { x: stemHW, z: barBottomZ },
        { x: stemHW, z: hd },
        { x: -stemHW, z: hd },
        { x: -stemHW, z: barBottomZ },
        { x: -hw, z: barBottomZ },
      ];
      break;
    }
    case 'octagonal': {
      const rx = hw;
      const rz = hd;
      const sides = 8;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2 + Math.PI / 8;
        raw.push({ x: Math.cos(a) * rx, z: Math.sin(a) * rz });
      }
      break;
    }
    case 'polygon': {
      if (params.polygonPoints && params.polygonPoints.length >= 3) {
        raw = params.polygonPoints.map((p) => ({
          x: clampNum(p.x, -60, 60, 0),
          z: clampNum(p.z, -60, 60, 0),
        }));
      } else {
        raw = [
          { x: -hw, z: -hd },
          { x: hw * 0.85, z: -hd * 0.7 },
          { x: hw, z: hd * 0.55 },
          { x: -hw * 0.1, z: hd },
          { x: -hw, z: hd * 0.4 },
        ];
      }
      break;
    }
  }

  return raw.map((p) => ({ x: round2(p.x + ox), z: round2(p.z + oz) }));
}

export function computePolygonMetrics(vertices: Array<{ x: number; z: number }>, heightM: number): {
  areaM2: number;
  volumeM3: number;
  perimeterM: number;
  centroid: { x: number; z: number };
  radiusMeters: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
} {
  if (vertices.length < 3) {
    return {
      areaM2: 0,
      volumeM3: 0,
      perimeterM: 0,
      centroid: { x: 0, z: 0 },
      radiusMeters: 2,
      bounds: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    };
  }

  let twiceArea = 0;
  let perimeter = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let cx = 0;
  let cz = 0;

  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const cross = a.x * b.z - b.x * a.z;
    twiceArea += cross;
    cx += (a.x + b.x) * cross;
    cz += (a.z + b.z) * cross;
    perimeter += Math.hypot(b.x - a.x, b.z - a.z);
    if (a.x < minX) minX = a.x;
    if (a.x > maxX) maxX = a.x;
    if (a.z < minZ) minZ = a.z;
    if (a.z > maxZ) maxZ = a.z;
  }

  const areaM2 = Math.abs(twiceArea) * 0.5;
  const centroid =
    Math.abs(twiceArea) > 1e-4
      ? { x: round2(cx / (3 * twiceArea)), z: round2(cz / (3 * twiceArea)) }
      : { x: round2((minX + maxX) * 0.5), z: round2((minZ + maxZ) * 0.5) };

  let maxR = 1.5;
  for (const v of vertices) {
    const r = Math.hypot(v.x - centroid.x, v.z - centroid.z);
    if (r > maxR) maxR = r;
  }

  return {
    areaM2: round2(areaM2),
    volumeM3: round2(areaM2 * Math.max(1.5, heightM)),
    perimeterM: round2(perimeter),
    centroid,
    radiusMeters: round2(Math.max(1.5, Math.min(25, maxR))),
    bounds: {
      minX: round2(minX),
      maxX: round2(maxX),
      minZ: round2(minZ),
      maxZ: round2(maxZ),
    },
  };
}

export function generateShapedRoomModel(params: RoomShapeParams): GeneratedRoomModel {
  const heightM = clampNum(params.heightM, 2.0, 9.0, 2.8);
  const vertices = buildRoomPolygonVertices(params);
  const metrics = computePolygonMetrics(vertices, heightM);
  const stamp = Date.now();
  const safeName = params.name.trim() || `Cuarto ${getShapeLabel(params.shape)}`;
  const slug = safeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 18) || 'lugar';
  const locId = `loc-${slug}-${stamp}`;

  const colorHex =
    params.colorHex ||
    LOCATION_COLORS[Math.abs(safeName.length + vertices.length) % LOCATION_COLORS.length];

  const attenuationDb = MATERIAL_ATTENUATION_DB[params.material] ?? 10.5;
  const thickness = MATERIAL_THICKNESS_M[params.material] ?? 0.18;
  const [mr, mg, mb] = MATERIAL_RGB[params.material] ?? [0.56, 0.64, 0.74];

  const walls: WallSegment[] = [];
  const lidarPoints: LidarPoint[] = [];
  const coloredPoints: PhotogrammetryPoint[] = [];

  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 0.2) continue;

    // Optional doorway gap on the last segment so user/avatar can visually enter
    if (params.leaveDoorGap && i === vertices.length - 1 && segLen >= 2.2) {
      const doorWidth = Math.min(1.0, segLen * 0.32);
      const t1 = (segLen - doorWidth) * 0.5 / segLen;
      const t2 = (segLen + doorWidth) * 0.5 / segLen;
      const p1 = { x: round2(a.x + (b.x - a.x) * t1), z: round2(a.z + (b.z - a.z) * t1) };
      const p2 = { x: round2(a.x + (b.x - a.x) * t2), z: round2(a.z + (b.z - a.z) * t2) };

      walls.push({
        id: `w-${slug}-${stamp}-${i}a`,
        label: `${safeName} M${i + 1}A (${Math.hypot(p1.x - a.x, p1.z - a.z).toFixed(1)}m)`,
        start: a,
        end: p1,
        height: heightM,
        thickness,
        material: params.material,
        attenuationDb,
      });
      walls.push({
        id: `w-${slug}-${stamp}-${i}b`,
        label: `${safeName} M${i + 1}B (${Math.hypot(b.x - p2.x, b.z - p2.z).toFixed(1)}m)`,
        start: p2,
        end: b,
        height: heightM,
        thickness,
        material: params.material,
        attenuationDb,
      });
    } else {
      walls.push({
        id: `w-${slug}-${stamp}-${i}`,
        label: `${safeName} M${i + 1} (${segLen.toFixed(1)}m)`,
        start: a,
        end: b,
        height: heightM,
        thickness,
        material: params.material,
        attenuationDb,
      });
    }
  }

  // Generate clean structural LiDAR & colored preview points along every wall
  for (const w of walls) {
    const len = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
    const cols = Math.max(4, Math.min(20, Math.round(len * 2.4)));
    const rows = 5;
    for (let c = 0; c <= cols; c++) {
      const t = c / cols;
      const x = round2(w.start.x + (w.end.x - w.start.x) * t);
      const z = round2(w.start.z + (w.end.z - w.start.z) * t);
      for (let r = 0; r < rows; r++) {
        const y = round2(0.15 + (r / (rows - 1)) * (heightM - 0.25));
        const shade = 0.85 + 0.15 * Math.sin(t * Math.PI + r * 0.7);
        lidarPoints.push({ x, y, z, intensity: round2(Math.min(1, 0.55 + (r / rows) * 0.4)) });
        coloredPoints.push({
          x,
          y,
          z,
          r: round2(Math.min(1, mr * shade)),
          g: round2(Math.min(1, mg * shade)),
          b: round2(Math.min(1, mb * shade)),
        });
      }
    }
  }

  const location: LocationZone = {
    id: locId,
    name: safeName,
    center: metrics.centroid,
    radiusMeters: metrics.radiusMeters,
    colorHex,
    notes:
      params.notes?.trim() ||
      `Forma: ${getShapeLabel(params.shape)} • ${metrics.areaM2} m² • ${metrics.volumeM3} m³ • Altura ${heightM.toFixed(1)} m`,
    createdAt: stamp,
  };

  return {
    location,
    walls,
    vertices,
    lidarPoints,
    coloredPoints,
    areaM2: metrics.areaM2,
    volumeM3: metrics.volumeM3,
    perimeterM: metrics.perimeterM,
    bounds: metrics.bounds,
    shape: params.shape,
    shapeLabel: getShapeLabel(params.shape),
  };
}

/**
 * Generates a closed room model from camera/compass corner captures (bearing deg + distance m).
 */
export function buildRoomFromCameraCorners(params: {
  name: string;
  samples: Array<{ headingDeg: number; distanceMeters: number }>;
  heightM: number;
  material: WallMaterial;
  offsetX?: number;
  offsetZ?: number;
  leaveDoorGap?: boolean;
}): GeneratedRoomModel {
  const ox = params.offsetX ?? 0;
  const oz = params.offsetZ ?? 0;
  const sorted = [...params.samples]
    .filter((s) => Number.isFinite(s.headingDeg) && Number.isFinite(s.distanceMeters) && s.distanceMeters >= 0.6)
    .sort((a, b) => (((a.headingDeg % 360) + 360) % 360) - (((b.headingDeg % 360) + 360) % 360));

  const polygonPoints =
    sorted.length >= 3
      ? sorted.map((s) => {
          const rad = (s.headingDeg * Math.PI) / 180;
          const dist = Math.max(0.8, Math.min(25, s.distanceMeters));
          return {
            x: round2(Math.sin(rad) * dist),
            z: round2(-Math.cos(rad) * dist),
          };
        })
      : undefined;

  return generateShapedRoomModel({
    name: params.name || 'Cuarto Escaneado',
    shape: polygonPoints ? 'polygon' : 'rectangular',
    widthM: 6,
    depthM: 5,
    heightM: params.heightM,
    material: params.material,
    offsetX: ox,
    offsetZ: oz,
    polygonPoints,
    leaveDoorGap: params.leaveDoorGap,
    notes: polygonPoints
      ? `Polígono generado desde cámara/brújula (${polygonPoints.length} vértices medidos)`
      : 'Forma rectangular por defecto (menos de 3 esquinas capturadas)',
  });
}

export function createEmptySceneRecord(name?: string, roomId = 'local-1'): SpatialSceneRecord {
  const now = Date.now();
  return {
    id: `scene-${now}-${Math.random().toString(36).slice(2, 6)}`,
    name: (name ?? '').trim() || 'Nueva Escena Vacía',
    roomId,
    createdAt: now,
    updatedAt: now,
    shapeLabel: 'Vacía',
    walls: [],
    locations: [],
    definedItems: [],
    realPointCloud: [],
    coloredMeshPoints: [],
    aerialFloorDataUrl: undefined,
    aerialSpanMeters: 12,
    anomalies: [],
    depthSource: 'empty',
  };
}

export function sceneRecordFromWorld(
  base: SpatialSceneRecord,
  world: SpatialWorldState
): SpatialSceneRecord {
  const hasReal = world.realPointCloud.length > 0;
  const hasColor = world.coloredMeshPoints.length > 0;
  const hasWalls = world.walls.length > 0;
  let depthSource: SceneDepthSource = base.depthSource;
  if (!hasReal && !hasColor && !hasWalls && !world.aerialFloorDataUrl) {
    depthSource = 'empty';
  } else if (hasColor && base.depthSource === 'empty') {
    depthSource = 'monocular_estimated';
  } else if (hasWalls && base.depthSource === 'empty') {
    depthSource = 'measured_geometry';
  }

  return {
    ...base,
    updatedAt: Date.now(),
    walls: world.walls.map((w) => ({
      ...w,
      start: { ...w.start },
      end: { ...w.end },
    })),
    locations: world.locations.map((l) => ({
      ...l,
      center: { ...l.center },
    })),
    definedItems: world.definedItems.map((it) => ({
      ...it,
      position: { ...it.position },
    })),
    realPointCloud: world.realPointCloud.slice(-3000),
    coloredMeshPoints: world.coloredMeshPoints.slice(-3500),
    aerialFloorDataUrl: world.aerialFloorDataUrl,
    aerialSpanMeters: world.aerialSpanMeters || 12,
    anomalies: world.anomalies.slice(0, 40),
    depthSource,
  };
}

export function applySceneToWorld(world: SpatialWorldState, scene: SpatialSceneRecord): void {
  world.walls = scene.walls.map((w) => ({
    ...w,
    start: { ...w.start },
    end: { ...w.end },
  }));
  world.locations = scene.locations.map((l) => ({
    ...l,
    center: { ...l.center },
  }));
  world.definedItems = scene.definedItems.map((it) => ({
    ...it,
    position: { ...it.position },
  }));
  world.realPointCloud = scene.realPointCloud.slice(-3000);
  world.coloredMeshPoints = scene.coloredMeshPoints.slice(-3500);
  world.aerialFloorDataUrl = scene.aerialFloorDataUrl;
  world.aerialSpanMeters = scene.aerialSpanMeters || 12;
  world.anomalies = scene.anomalies.slice(0, 40);
  world.sonarPulseActive = false;
  world.sonarPulseRadius = 0;
}

export function sanitizeSceneRecord(raw: unknown): SpatialSceneRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id) return null;

  const walls = Array.isArray(obj.walls)
    ? (obj.walls as WallSegment[]).filter(
        (w) =>
          w &&
          typeof w.id === 'string' &&
          w.start &&
          Number.isFinite(w.start.x) &&
          Number.isFinite(w.start.z) &&
          w.end &&
          Number.isFinite(w.end.x) &&
          Number.isFinite(w.end.z) &&
          Number.isFinite(w.height)
      )
    : [];

  const locations = Array.isArray(obj.locations)
    ? (obj.locations as LocationZone[]).filter(
        (l) =>
          l &&
          typeof l.id === 'string' &&
          typeof l.name === 'string' &&
          l.center &&
          Number.isFinite(l.center.x) &&
          Number.isFinite(l.center.z)
      )
    : [];

  const definedItems = Array.isArray(obj.definedItems)
    ? (obj.definedItems as DefinedMapItem[]).filter(
        (it) =>
          it &&
          typeof it.id === 'string' &&
          it.position &&
          Number.isFinite(it.position.x) &&
          Number.isFinite(it.position.y) &&
          Number.isFinite(it.position.z)
      )
    : [];

  const realPointCloud = Array.isArray(obj.realPointCloud)
    ? (obj.realPointCloud as LidarPoint[])
        .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))
        .slice(-3000)
    : [];

  const coloredMeshPoints = Array.isArray(obj.coloredMeshPoints)
    ? (obj.coloredMeshPoints as PhotogrammetryPoint[])
        .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))
        .slice(-3500)
    : [];

  const anomalies = Array.isArray(obj.anomalies)
    ? (obj.anomalies as SpatialAnomaly[]).filter(
        (a) =>
          a &&
          typeof a.id === 'string' &&
          a.position &&
          Number.isFinite(a.position.x) &&
          Number.isFinite(a.position.y) &&
          Number.isFinite(a.position.z)
      )
    : [];

  return {
    id: obj.id,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Escena Guardada',
    roomId: typeof obj.roomId === 'string' ? obj.roomId : 'local-1',
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
    shapeLabel: typeof obj.shapeLabel === 'string' ? obj.shapeLabel : 'Personalizada',
    walls,
    locations,
    definedItems,
    realPointCloud,
    coloredMeshPoints,
    aerialFloorDataUrl:
      typeof obj.aerialFloorDataUrl === 'string' && obj.aerialFloorDataUrl.startsWith('data:image/')
        ? obj.aerialFloorDataUrl
        : undefined,
    aerialSpanMeters:
      typeof obj.aerialSpanMeters === 'number' && Number.isFinite(obj.aerialSpanMeters)
        ? Math.max(4, Math.min(80, obj.aerialSpanMeters))
        : 12,
    anomalies,
    depthSource:
      obj.depthSource === 'measured_geometry' ||
      obj.depthSource === 'monocular_estimated' ||
      obj.depthSource === 'real_lidar_import' ||
      obj.depthSource === 'mixed' ||
      obj.depthSource === 'empty'
        ? obj.depthSource
        : walls.length > 0
          ? 'measured_geometry'
          : 'empty',
  };
}

export function loadSceneLibrary(storage?: Storage): SpatialSceneRecord[] {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(SCENES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeSceneRecord(item))
      .filter((s): s is SpatialSceneRecord => s !== null);
  } catch {
    return [];
  }
}

export function saveSceneLibrary(scenes: SpatialSceneRecord[], storage?: Storage): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    // Keep up to 16 scenes; drop aerial dataUrl on oldest scenes if quota gets tight
    const capped = scenes.slice(0, 16);
    store.setItem(SCENES_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    try {
      const stripped = scenes.slice(0, 12).map((s, idx) =>
        idx === 0
          ? { ...s, coloredMeshPoints: s.coloredMeshPoints.slice(-1500) }
          : { ...s, aerialFloorDataUrl: undefined, coloredMeshPoints: s.coloredMeshPoints.slice(-800) }
      );
      store.setItem(SCENES_STORAGE_KEY, JSON.stringify(stripped));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function loadActiveSceneId(storage?: Storage): string | null {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return null;
  try {
    return store.getItem(ACTIVE_SCENE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveActiveSceneId(sceneId: string, storage?: Storage): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(ACTIVE_SCENE_STORAGE_KEY, sceneId);
  } catch {
    // ignore
  }
}

export function clearLegacyMapKey(storage?: Storage): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    store.removeItem(LEGACY_MAP_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function upsertSceneRecord(
  scenes: SpatialSceneRecord[],
  record: SpatialSceneRecord
): SpatialSceneRecord[] {
  const idx = scenes.findIndex((s) => s.id === record.id);
  if (idx === -1) return [record, ...scenes];
  const next = [...scenes];
  next[idx] = record;
  return next;
}

export function deleteSceneRecord(
  scenes: SpatialSceneRecord[],
  sceneId: string
): SpatialSceneRecord[] {
  return scenes.filter((s) => s.id !== sceneId);
}

export function resetSceneRecord(record: SpatialSceneRecord): SpatialSceneRecord {
  return {
    ...record,
    updatedAt: Date.now(),
    shapeLabel: 'Vacía',
    walls: [],
    locations: [],
    definedItems: [],
    realPointCloud: [],
    coloredMeshPoints: [],
    aerialFloorDataUrl: undefined,
    aerialSpanMeters: 12,
    anomalies: [],
    depthSource: 'empty',
  };
}
