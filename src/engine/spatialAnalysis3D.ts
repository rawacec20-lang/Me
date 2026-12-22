import type { DepthAcquisitionSource } from './experimentDb';
import type { LidarPoint, PhotogrammetryPoint, Vec3 as Vector3, WallSegment } from './types';

export interface SpatialPlane {
  id: string;
  kind: 'floor' | 'ceiling' | 'wall';
  label: string;
  centroid: Vector3;
  normal: Vector3;
  widthM: number;
  heightOrDepthM: number;
  areaM2: number;
  supportPoints: number;
}

export interface SpatialMetricsSummary {
  pointCount: number;
  minBounds: Vector3;
  maxBounds: Vector3;
  widthM: number;
  heightM: number;
  depthM: number;
  estimatedFloorAreaM2: number;
  estimatedVolumeM3: number;
  totalWallLengthM: number;
  depthSource: DepthAcquisitionSource;
  depthSourceLabel: string;
}

export interface PolygonalSurfaceMeshData {
  positions: Float32Array;
  colors: Float32Array;
  triangleCount: number;
}

export interface TwoScanChangeRegion {
  id: string;
  kind: 'added' | 'removed';
  center: Vector3;
  radiusM: number;
  pointCount: number;
}

export interface PointCloudComparisonResult {
  scanALabel: string;
  scanBLabel: string;
  thresholdMeters: number;
  alignedOffset: Vector3;
  alignedYawDeg: number;
  rmsDeviationM: number;
  p95DistanceM: number;
  unchangedRatio: number;
  addedPoints: PhotogrammetryPoint[];
  removedPoints: PhotogrammetryPoint[];
  volumeDeltaEstM3: number;
  changeRegions: TwoScanChangeRegion[];
}

export function getDepthSourceLabel(source: DepthAcquisitionSource): string {
  switch (source) {
    case 'lidar_arkit':
      return 'LiDAR ARKit Real';
    case 'arcore_depth':
      return 'ARCore Depth API Real';
    case 'external_depth':
      return 'Sensor de Profundidad Externo';
    case 'imported_point_cloud':
      return 'Nube de Puntos Importada (.ply/.xyz/.pcd)';
    case 'acoustic_sonar_tof':
      return 'Ecos Acústicos Sonar ToF';
    case 'monocular_estimated':
    default:
      return 'Estimación Monocular RGB (NO es profundidad LiDAR real)';
  }
}

/**
 * Parses ASCII .ply, .pcd, .xyz/.txt, or EchoMesh JSON point clouds into PhotogrammetryPoint[].
 */
export function parsePointCloudFile(
  rawText: string,
  fileName: string
): {
  points: PhotogrammetryPoint[];
  format: 'ply' | 'pcd' | 'xyz' | 'json';
  depthSource: DepthAcquisitionSource;
} {
  const lower = fileName.toLowerCase();
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('El archivo de nube de puntos está vacío.');
  }

  // 1. JSON format
  if (lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed) as
      | Array<{ x: number; y: number; z: number; r?: number; g?: number; b?: number }>
      | { coloredMeshPoints?: PhotogrammetryPoint[]; realPointCloud?: LidarPoint[]; points?: PhotogrammetryPoint[] };
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed.coloredMeshPoints || parsed.points || parsed.realPointCloud || [];
    const points: PhotogrammetryPoint[] = [];
    for (const p of arr) {
      if (typeof p?.x === 'number' && typeof p?.y === 'number' && typeof p?.z === 'number') {
        const pr = typeof (p as PhotogrammetryPoint).r === 'number' ? (p as PhotogrammetryPoint).r : 0.22;
        const pg = typeof (p as PhotogrammetryPoint).g === 'number' ? (p as PhotogrammetryPoint).g : 0.82;
        const pb = typeof (p as PhotogrammetryPoint).b === 'number' ? (p as PhotogrammetryPoint).b : 0.94;
        points.push({
          x: Number(p.x.toFixed(3)),
          y: Number(p.y.toFixed(3)),
          z: Number(p.z.toFixed(3)),
          r: pr > 1 ? pr / 255 : pr,
          g: pg > 1 ? pg / 255 : pg,
          b: pb > 1 ? pb / 255 : pb,
        });
      }
    }
    if (points.length === 0) throw new Error('JSON sin coordenadas XYZ válidas.');
    return { points: points.slice(0, 12000), format: 'json', depthSource: 'imported_point_cloud' };
  }

  const lines = trimmed.split(/\r?\n/);

  // 2. ASCII PLY
  if (lower.endsWith('.ply') || lines[0]?.trim().toLowerCase() === 'ply') {
    let inBody = false;
    let isAscii = false;
    const props: string[] = [];
    const points: PhotogrammetryPoint[] = [];
    for (const line of lines) {
      const l = line.trim();
      if (!l) continue;
      if (!inBody) {
        if (l.startsWith('format ')) {
          isAscii = l.includes('ascii');
        } else if (l.startsWith('property ')) {
          const parts = l.split(/\s+/);
          props.push(parts[parts.length - 1]);
        } else if (l === 'end_header') {
          if (!isAscii) {
            throw new Error('Solo se soporta PLY en formato ASCII.');
          }
          inBody = true;
        }
        continue;
      }
      const cols = l.split(/\s+/).map(Number);
      const ix = props.indexOf('x');
      const iy = props.indexOf('y');
      const iz = props.indexOf('z');
      if (ix < 0 || iy < 0 || iz < 0 || cols.length < 3) continue;
      const x = cols[ix];
      const y = cols[iy];
      const z = cols[iz];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const ir = props.indexOf('red');
      const ig = props.indexOf('green');
      const ib = props.indexOf('blue');
      const r = ir >= 0 && Number.isFinite(cols[ir]) ? cols[ir] / 255 : 0.25;
      const g = ig >= 0 && Number.isFinite(cols[ig]) ? cols[ig] / 255 : 0.85;
      const b = ib >= 0 && Number.isFinite(cols[ib]) ? cols[ib] / 255 : 0.95;
      points.push({ x, y, z, r, g, b });
      if (points.length >= 12000) break;
    }
    if (points.length === 0) throw new Error('Archivo PLY sin vértices válidos.');
    return { points, format: 'ply', depthSource: 'imported_point_cloud' };
  }

  // 3. ASCII PCD
  if (lower.endsWith('.pcd') || lines.some((l) => l.startsWith('FIELDS '))) {
    let inData = false;
    let fields: string[] = ['x', 'y', 'z'];
    const points: PhotogrammetryPoint[] = [];
    for (const line of lines) {
      const l = line.trim();
      if (!l || l.startsWith('#')) continue;
      if (!inData) {
        if (l.startsWith('FIELDS ')) {
          fields = l.slice(7).trim().split(/\s+/);
        } else if (l.startsWith('DATA ')) {
          if (!l.includes('ascii')) {
            throw new Error('Solo se soporta PCD en formato DATA ascii.');
          }
          inData = true;
        }
        continue;
      }
      const cols = l.split(/\s+/).map(Number);
      const ix = fields.indexOf('x');
      const iy = fields.indexOf('y');
      const iz = fields.indexOf('z');
      const x = cols[ix >= 0 ? ix : 0];
      const y = cols[iy >= 0 ? iy : 1];
      const z = cols[iz >= 0 ? iz : 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      points.push({ x, y, z, r: 0.2, g: 0.84, b: 0.94 });
      if (points.length >= 12000) break;
    }
    if (points.length === 0) throw new Error('Archivo PCD sin puntos válidos.');
    return { points, format: 'pcd', depthSource: 'imported_point_cloud' };
  }

  // 4. XYZ / TXT / CSV generic
  const points: PhotogrammetryPoint[] = [];
  for (const line of lines) {
    const l = line.trim();
    if (!l || l.startsWith('#') || l.startsWith('//')) continue;
    const cols = l.split(/[\s,;]+/).map(Number);
    if (cols.length < 3) continue;
    const [x, y, z, rRaw, gRaw, bRaw] = cols;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const hasRgb = Number.isFinite(rRaw) && Number.isFinite(gRaw) && Number.isFinite(bRaw);
    const r = hasRgb ? (rRaw > 1 ? rRaw / 255 : rRaw) : 0.22;
    const g = hasRgb ? (gRaw > 1 ? gRaw / 255 : gRaw) : 0.82;
    const b = hasRgb ? (bRaw > 1 ? bRaw / 255 : bRaw) : 0.94;
    points.push({ x, y, z, r, g, b });
    if (points.length >= 12000) break;
  }
  if (points.length === 0) {
    throw new Error('No se encontraron coordenadas X Y Z válidas.');
  }
  return { points, format: 'xyz', depthSource: 'imported_point_cloud' };
}

export function exportPointCloudToPly(points: PhotogrammetryPoint[]): string {
  const header = [
    'ply',
    'format ascii 1.0',
    `comment Exportado por OMNISCAN AR / EchoMesh 3D`,
    `element vertex ${points.length}`,
    'property float x',
    'property float y',
    'property float z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    'end_header',
  ];
  const body = points.map((p) => {
    const r = Math.max(0, Math.min(255, Math.round((p.r <= 1 ? p.r * 255 : p.r))));
    const g = Math.max(0, Math.min(255, Math.round((p.g <= 1 ? p.g * 255 : p.g))));
    const b = Math.max(0, Math.min(255, Math.round((p.b <= 1 ? p.b * 255 : p.b))));
    return `${p.x.toFixed(3)} ${p.y.toFixed(3)} ${p.z.toFixed(3)} ${r} ${g} ${b}`;
  });
  return [...header, ...body].join('\n');
}

export function measurePointDistance(a: Vector3, b: Vector3): {
  distanceM: number;
  dx: number;
  dy: number;
  dz: number;
} {
  const dx = Number((b.x - a.x).toFixed(3));
  const dy = Number((b.y - a.y).toFixed(3));
  const dz = Number((b.z - a.z).toFixed(3));
  return {
    distanceM: Number(Math.hypot(dx, dy, dz).toFixed(3)),
    dx,
    dy,
    dz,
  };
}

/**
 * Computes spatial bounding box, surface floor area (m2), interior volume (m3), and wall length.
 */
export function computeSpatialMetrics(params: {
  points: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  walls: WallSegment[];
  depthSource: DepthAcquisitionSource;
}): SpatialMetricsSummary {
  const combined: Array<{ x: number; y: number; z: number }> = [
    ...params.points,
    ...params.lidarPoints,
  ];
  for (const w of params.walls) {
    combined.push({ x: w.start.x, y: 0, z: w.start.z });
    combined.push({ x: w.end.x, y: w.height, z: w.end.z });
  }

  let totalWallLengthM = 0;
  let maxWallH = 0;
  for (const w of params.walls) {
    totalWallLengthM += Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
    maxWallH = Math.max(maxWallH, w.height);
  }

  if (combined.length === 0) {
    return {
      pointCount: 0,
      minBounds: { x: 0, y: 0, z: 0 },
      maxBounds: { x: 0, y: 0, z: 0 },
      widthM: 0,
      heightM: 0,
      depthM: 0,
      estimatedFloorAreaM2: 0,
      estimatedVolumeM3: 0,
      totalWallLengthM: 0,
      depthSource: params.depthSource,
      depthSourceLabel: getDepthSourceLabel(params.depthSource),
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const p of combined) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (p.z > maxZ) maxZ = p.z;
  }

  const widthM = Number(Math.max(0, maxX - minX).toFixed(2));
  const heightM = Number(Math.max(maxWallH, maxY - minY, 0).toFixed(2));
  const depthM = Number(Math.max(0, maxZ - minZ).toFixed(2));
  const estimatedFloorAreaM2 = Number((widthM * depthM).toFixed(2));
  const estimatedVolumeM3 = Number((estimatedFloorAreaM2 * Math.max(heightM, 2.4)).toFixed(2));

  return {
    pointCount: params.points.length + params.lidarPoints.length,
    minBounds: { x: Number(minX.toFixed(2)), y: Number(minY.toFixed(2)), z: Number(minZ.toFixed(2)) },
    maxBounds: { x: Number(maxX.toFixed(2)), y: Number(maxY.toFixed(2)), z: Number(maxZ.toFixed(2)) },
    widthM,
    heightM,
    depthM,
    estimatedFloorAreaM2,
    estimatedVolumeM3,
    totalWallLengthM: Number(totalWallLengthM.toFixed(2)),
    depthSource: params.depthSource,
    depthSourceLabel: getDepthSourceLabel(params.depthSource),
  };
}

/**
 * Segments floor, ceiling, and vertical wall planes from point cloud + mapped walls.
 */
export function detectSpatialPlanes(
  points: Array<{ x: number; y: number; z: number }>,
  walls: WallSegment[]
): SpatialPlane[] {
  const planes: SpatialPlane[] = [];

  const floorPts = points.filter((p) => p.y <= 0.35);
  if (floorPts.length >= 6 || walls.length > 0) {
    const xs = floorPts.length > 0 ? floorPts.map((p) => p.x) : walls.flatMap((w) => [w.start.x, w.end.x]);
    const zs = floorPts.length > 0 ? floorPts.map((p) => p.z) : walls.flatMap((w) => [w.start.z, w.end.z]);
    const w = Math.max(1, Math.max(...xs) - Math.min(...xs));
    const d = Math.max(1, Math.max(...zs) - Math.min(...zs));
    planes.push({
      id: 'plane-floor',
      kind: 'floor',
      label: 'Plano Suelo (Horizontal)',
      centroid: {
        x: Number(((Math.min(...xs) + Math.max(...xs)) * 0.5).toFixed(2)),
        y: 0,
        z: Number(((Math.min(...zs) + Math.max(...zs)) * 0.5).toFixed(2)),
      },
      normal: { x: 0, y: 1, z: 0 },
      widthM: Number(w.toFixed(2)),
      heightOrDepthM: Number(d.toFixed(2)),
      areaM2: Number((w * d).toFixed(2)),
      supportPoints: floorPts.length,
    });
  }

  const ceilingPts = points.filter((p) => p.y >= 2.25);
  if (ceilingPts.length >= 8) {
    const xs = ceilingPts.map((p) => p.x);
    const zs = ceilingPts.map((p) => p.z);
    const avgY = ceilingPts.reduce((s, p) => s + p.y, 0) / ceilingPts.length;
    const w = Math.max(0.5, Math.max(...xs) - Math.min(...xs));
    const d = Math.max(0.5, Math.max(...zs) - Math.min(...zs));
    planes.push({
      id: 'plane-ceiling',
      kind: 'ceiling',
      label: `Plano Techo (${avgY.toFixed(2)}m)`,
      centroid: {
        x: Number(((Math.min(...xs) + Math.max(...xs)) * 0.5).toFixed(2)),
        y: Number(avgY.toFixed(2)),
        z: Number(((Math.min(...zs) + Math.max(...zs)) * 0.5).toFixed(2)),
      },
      normal: { x: 0, y: -1, z: 0 },
      widthM: Number(w.toFixed(2)),
      heightOrDepthM: Number(d.toFixed(2)),
      areaM2: Number((w * d).toFixed(2)),
      supportPoints: ceilingPts.length,
    });
  }

  for (const wall of walls) {
    const dx = wall.end.x - wall.start.x;
    const dz = wall.end.z - wall.start.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.25) continue;
    const nx = -dz / len;
    const nz = dx / len;
    const cx = (wall.start.x + wall.end.x) * 0.5;
    const cz = (wall.start.z + wall.end.z) * 0.5;

    // Count point support within 0.35m of wall plane segment
    let support = 0;
    for (const p of points) {
      if (p.y < 0.2 || p.y > wall.height + 0.4) continue;
      const distPlane = Math.abs((p.x - cx) * nx + (p.z - cz) * nz);
      if (distPlane <= 0.35) support += 1;
    }

    planes.push({
      id: `plane-${wall.id}`,
      kind: 'wall',
      label: `Pared: ${wall.label}`,
      centroid: { x: Number(cx.toFixed(2)), y: Number((wall.height * 0.5).toFixed(2)), z: Number(cz.toFixed(2)) },
      normal: { x: Number(nx.toFixed(3)), y: 0, z: Number(nz.toFixed(3)) },
      widthM: Number(len.toFixed(2)),
      heightOrDepthM: Number(wall.height.toFixed(2)),
      areaM2: Number((len * wall.height).toFixed(2)),
      supportPoints: support,
    });
  }

  return planes;
}

/**
 * Generates an indexed/unindexed polygonal triangle mesh connecting spatially coherent
 * neighbor points (suitable for THREE.BufferGeometry surface mesh rendering).
 */
export function buildSurfaceTrianglesFromPointCloud(
  points: PhotogrammetryPoint[],
  maxEdgeMeters = 1.05,
  maxTriangles = 2400
): PolygonalSurfaceMeshData {
  if (points.length < 3) {
    return {
      positions: new Float32Array(0),
      colors: new Float32Array(0),
      triangleCount: 0,
    };
  }

  // Deterministic subsample up to ~480 vertices so neighborhood search stays real-time
  const step = Math.max(1, Math.floor(points.length / 480));
  const verts: PhotogrammetryPoint[] = [];
  for (let i = 0; i < points.length; i += step) {
    verts.push(points[i]);
  }

  const posOut: number[] = [];
  const colOut: number[] = [];
  const maxD2 = maxEdgeMeters * maxEdgeMeters;
  let triCount = 0;

  for (let i = 0; i < verts.length && triCount < maxTriangles; i++) {
    const a = verts[i];
    // Find 2 closest distinct neighbors within maxEdgeMeters
    let best1 = -1;
    let d1 = maxD2;
    let best2 = -1;
    let d2 = maxD2;
    for (let j = i + 1; j < verts.length; j++) {
      const b = verts[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < 0.002 || distSq > maxD2) continue;
      if (distSq < d1) {
        best2 = best1;
        d2 = d1;
        best1 = j;
        d1 = distSq;
      } else if (distSq < d2) {
        best2 = j;
        d2 = distSq;
      }
    }

    if (best1 >= 0 && best2 >= 0) {
      const b = verts[best1];
      const c = verts[best2];
      const bcDistSq = (c.x - b.x) ** 2 + (c.y - b.y) ** 2 + (c.z - b.z) ** 2;
      if (bcDistSq <= maxD2 * 1.6) {
        posOut.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        colOut.push(a.r, a.g, a.b, b.r, b.g, b.b, c.r, c.g, c.b);
        triCount += 1;
      }
    }
  }

  return {
    positions: new Float32Array(posOut),
    colors: new Float32Array(colOut),
    triangleCount: triCount,
  };
}

function subsampleCloud(pts: PhotogrammetryPoint[], limit = 600): PhotogrammetryPoint[] {
  if (pts.length <= limit) return pts;
  const step = pts.length / limit;
  const out: PhotogrammetryPoint[] = [];
  for (let i = 0; i < limit; i++) {
    out.push(pts[Math.floor(i * step)]);
  }
  return out;
}

function nearestDistSq(p: { x: number; y: number; z: number }, cloud: PhotogrammetryPoint[]): number {
  let minSq = Infinity;
  for (let i = 0; i < cloud.length; i++) {
    const q = cloud[i];
    const dSq = (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
    if (dSq < minSq) minSq = dSq;
  }
  return minSq;
}

/**
 * Registers/aligns Scan B against Scan A (optional centroid translation + optimal yaw search)
 * and computes bidirectional Euclidean nearest-neighbor change detection.
 */
export function comparePointClouds(params: {
  scanALabel: string;
  scanAPoints: PhotogrammetryPoint[];
  scanBLabel: string;
  scanBPoints: PhotogrammetryPoint[];
  thresholdMeters?: number;
  autoAlign?: boolean;
}): PointCloudComparisonResult {
  const threshold = params.thresholdMeters ?? 0.35;
  const aSub = subsampleCloud(params.scanAPoints, 550);
  const bRawSub = subsampleCloud(params.scanBPoints, 550);

  if (aSub.length === 0 || bRawSub.length === 0) {
    return {
      scanALabel: params.scanALabel,
      scanBLabel: params.scanBLabel,
      thresholdMeters: threshold,
      alignedOffset: { x: 0, y: 0, z: 0 },
      alignedYawDeg: 0,
      rmsDeviationM: 0,
      p95DistanceM: 0,
      unchangedRatio: 0,
      addedPoints: bRawSub,
      removedPoints: aSub,
      volumeDeltaEstM3: 0,
      changeRegions: [],
    };
  }

  let offset = { x: 0, y: 0, z: 0 };
  let bestYawDeg = 0;
  let bAligned = bRawSub;

  if (params.autoAlign) {
    const centA = aSub.reduce(
      (acc, p) => ({ x: acc.x + p.x / aSub.length, y: acc.y + p.y / aSub.length, z: acc.z + p.z / aSub.length }),
      { x: 0, y: 0, z: 0 }
    );
    const centB = bRawSub.reduce(
      (acc, p) => ({ x: acc.x + p.x / bRawSub.length, y: acc.y + p.y / bRawSub.length, z: acc.z + p.z / bRawSub.length }),
      { x: 0, y: 0, z: 0 }
    );

    offset = {
      x: Number((centA.x - centB.x).toFixed(3)),
      y: Number((centA.y - centB.y).toFixed(3)),
      z: Number((centA.z - centB.z).toFixed(3)),
    };

    // Coarse-to-fine yaw alignment around centroid (every 15°, then refine ±12°)
    let bestScore = Infinity;
    const probeSample = bRawSub.slice(0, 120);
    const evalYaw = (deg: number): number => {
      const rad = (deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      let sumSq = 0;
      for (const p of probeSample) {
        const dx = p.x - centB.x;
        const dz = p.z - centB.z;
        const rx = centA.x + dx * cos - dz * sin;
        const ry = p.y + offset.y;
        const rz = centA.z + dx * sin + dz * cos;
        sumSq += nearestDistSq({ x: rx, y: ry, z: rz }, aSub);
      }
      return sumSq;
    };

    for (let deg = 0; deg < 360; deg += 15) {
      const s = evalYaw(deg);
      if (s < bestScore) {
        bestScore = s;
        bestYawDeg = deg;
      }
    }
    const baseYaw = bestYawDeg;
    for (let d = -12; d <= 12; d += 3) {
      const deg = (baseYaw + d + 360) % 360;
      const s = evalYaw(deg);
      if (s < bestScore) {
        bestScore = s;
        bestYawDeg = deg;
      }
    }

    const rad = (bestYawDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    bAligned = bRawSub.map((p) => {
      const dx = p.x - centB.x;
      const dz = p.z - centB.z;
      return {
        ...p,
        x: Number((centA.x + dx * cos - dz * sin).toFixed(3)),
        y: Number((p.y + offset.y).toFixed(3)),
        z: Number((centA.z + dx * sin + dz * cos).toFixed(3)),
      };
    });
  }

  const thSq = threshold * threshold;
  const dists: number[] = [];
  const addedPoints: PhotogrammetryPoint[] = [];
  const removedPoints: PhotogrammetryPoint[] = [];
  let unchangedCount = 0;

  for (const pb of bAligned) {
    const dSq = nearestDistSq(pb, aSub);
    const d = Math.sqrt(dSq);
    dists.push(d);
    if (dSq > thSq) {
      addedPoints.push({ ...pb, r: 0.1, g: 0.92, b: 0.52 });
    } else {
      unchangedCount += 1;
    }
  }

  for (const pa of aSub) {
    const dSq = nearestDistSq(pa, bAligned);
    if (dSq > thSq) {
      removedPoints.push({ ...pa, r: 0.96, g: 0.28, b: 0.35 });
    }
  }

  const rmsDeviationM = Number(
    Math.sqrt(dists.reduce((s, d) => s + d * d, 0) / Math.max(1, dists.length)).toFixed(3)
  );
  const sorted = [...dists].sort((a, b) => a - b);
  const p95DistanceM = Number((sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(3));
  const unchangedRatio = Number((unchangedCount / Math.max(1, bAligned.length)).toFixed(3));

  const changeRegions: TwoScanChangeRegion[] = [];
  if (addedPoints.length > 0) {
    const c = addedPoints.reduce(
      (acc, p) => ({
        x: acc.x + p.x / addedPoints.length,
        y: acc.y + p.y / addedPoints.length,
        z: acc.z + p.z / addedPoints.length,
      }),
      { x: 0, y: 0, z: 0 }
    );
    changeRegions.push({
      id: 'chg-added-main',
      kind: 'added',
      center: { x: Number(c.x.toFixed(2)), y: Number(c.y.toFixed(2)), z: Number(c.z.toFixed(2)) },
      radiusM: Number(Math.max(0.4, Math.min(3.5, Math.sqrt(addedPoints.length) * 0.14)).toFixed(2)),
      pointCount: addedPoints.length,
    });
  }
  if (removedPoints.length > 0) {
    const c = removedPoints.reduce(
      (acc, p) => ({
        x: acc.x + p.x / removedPoints.length,
        y: acc.y + p.y / removedPoints.length,
        z: acc.z + p.z / removedPoints.length,
      }),
      { x: 0, y: 0, z: 0 }
    );
    changeRegions.push({
      id: 'chg-removed-main',
      kind: 'removed',
      center: { x: Number(c.x.toFixed(2)), y: Number(c.y.toFixed(2)), z: Number(c.z.toFixed(2)) },
      radiusM: Number(Math.max(0.4, Math.min(3.5, Math.sqrt(removedPoints.length) * 0.14)).toFixed(2)),
      pointCount: removedPoints.length,
    });
  }

  const volumeDeltaEstM3 = Number(
    ((addedPoints.length - removedPoints.length) * 0.015).toFixed(3)
  );

  return {
    scanALabel: params.scanALabel,
    scanBLabel: params.scanBLabel,
    thresholdMeters: threshold,
    alignedOffset: offset,
    alignedYawDeg: bestYawDeg,
    rmsDeviationM,
    p95DistanceM,
    unchangedRatio,
    addedPoints,
    removedPoints,
    volumeDeltaEstM3,
    changeRegions,
  };
}
