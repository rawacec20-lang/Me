import type {
  DefinedMapItem,
  LidarPoint,
  LocationZone,
  PhotogrammetryPoint,
  PhotoScanSlot,
  WallOpeningDetail,
  WallSegment,
} from './types';
import { generateLocationModelFromScan } from './photogrammetryLidar';
import type { RoomShapeKind } from './sceneStore';
import type {
  AiRoomModelEstimation,
  AiRoomModelWallDetail,
} from '../utils/lanSecurityClient';

export interface CornerPointXZ {
  x: number;
  z: number;
  label: string;
}

/**
 * Extracts unique architectural wall corners (X, Z) from the active 3D wall list
 * so the user can snap measurements precisely onto corners inside the realistic 3D model.
 */
export function computeRoomCornerVertices(walls: WallSegment[], mergeRadiusM = 0.28): CornerPointXZ[] {
  const unique: Array<{ x: number; z: number }> = [];
  const pushPoint = (px: number, pz: number) => {
    for (const u of unique) {
      if (Math.hypot(u.x - px, u.z - pz) <= mergeRadiusM) return;
    }
    unique.push({ x: Number(px.toFixed(2)), z: Number(pz.toFixed(2)) });
  };
  for (const w of walls) {
    pushPoint(w.start.x, w.start.z);
    pushPoint(w.end.x, w.end.z);
  }
  return unique.map((pt, idx) => ({
    x: pt.x,
    z: pt.z,
    label: `E${idx + 1}`,
  }));
}

/**
 * Magnetically snaps a 3D floor click onto the nearest wall corner within `snapRadiusM`.
 * Returns the snapped corner coordinate and metadata if snapped.
 */
export function snapPointToWallCorner(
  point: { x: number; z: number },
  walls: WallSegment[],
  snapRadiusM = 0.85
): { x: number; z: number; snapped: boolean; cornerLabel?: string } {
  const corners = computeRoomCornerVertices(walls);
  let best: CornerPointXZ | null = null;
  let bestDist = snapRadiusM;
  for (const c of corners) {
    const d = Math.hypot(c.x - point.x, c.z - point.z);
    if (d <= bestDist) {
      bestDist = d;
      best = c;
    }
  }
  if (best) {
    return { x: best.x, z: best.z, snapped: true, cornerLabel: best.label };
  }
  return {
    x: Number(point.x.toFixed(2)),
    z: Number(point.z.toFixed(2)),
    snapped: false,
  };
}

/**
 * Computes direct measurements between wall segments for quick architectural readouts.
 */
export function computeWallSegmentLengths(
  walls: WallSegment[]
): Array<{ id: string; label: string; lengthM: number }> {
  return walls.map((w) => ({
    id: w.id,
    label: w.label,
    lengthM: Number(Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z).toFixed(2)),
  }));
}

function mapAiShapeToRoomShape(shape: AiRoomModelEstimation['shape']): RoomShapeKind {
  switch (shape) {
    case 'l_shape':
      return 'l_shape';
    case 'corridor':
      return 'corridor';
    case 'square':
    case 'rectangle':
    default:
      return 'rectangular';
  }
}

function classifyWallSide(
  wall: WallSegment,
  center: { x: number; z: number }
): 'north' | 'east' | 'south' | 'west' {
  const mx = (wall.start.x + wall.end.x) * 0.5 - center.x;
  const mz = (wall.start.z + wall.end.z) * 0.5 - center.z;
  if (Math.abs(mz) >= Math.abs(mx)) {
    return mz < 0 ? 'north' : 'south';
  }
  return mx > 0 ? 'east' : 'west';
}

function assignWallColorByDirection(
  wall: WallSegment,
  center: { x: number; z: number },
  wc: AiRoomModelEstimation['wallColors']
): string {
  const side = classifyWallSide(wall, center);
  if (side === 'north') return wc.northHex;
  if (side === 'south') return wc.southHex;
  if (side === 'east') return wc.eastHex;
  return wc.westHex;
}

/**
 * Computes which local Z normal (+1 or -1) of a rotated Three.js wall box faces the room center.
 * Matches `wallMesh.rotation.y = -Math.atan2(dz, dx)` used in SpatialTwinCanvas.
 */
export function computeWallInwardSide(
  wall: WallSegment,
  center: { x: number; z: number }
): 1 | -1 {
  const dx = wall.end.x - wall.start.x;
  const dz = wall.end.z - wall.start.z;
  const len = Math.hypot(dx, dz);
  if (len < 0.01) return 1;
  // Local +Z rotated by -atan2(dz, dx) becomes (-dz/len, 0, dx/len)
  const nzX = -dz / len;
  const nzZ = dx / len;
  const toCenterX = center.x - (wall.start.x + wall.end.x) * 0.5;
  const toCenterZ = center.z - (wall.start.z + wall.end.z) * 0.5;
  return nzX * toCenterX + nzZ * toCenterZ >= 0 ? 1 : -1;
}

function mapWallDetailsToWall(
  wall: WallSegment,
  wallSide: 'north' | 'east' | 'south' | 'west',
  center: { x: number; z: number },
  allDetails: AiRoomModelWallDetail[],
  stamp: number
): WallOpeningDetail[] {
  const wallLen = Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z);
  const inwardSide = computeWallInwardSide(wall, center);
  return allDetails
    .filter((d) => d.wallSide === wallSide)
    .map((d, idx) => {
      const clampedW = Number(Math.max(0.14, Math.min(Math.max(0.4, wallLen - 0.25), d.widthM)).toFixed(2));
      const clampedH = Number(Math.max(0.14, Math.min(wall.height - 0.1, d.heightM)).toFixed(2));
      const maxElev = Math.max(0, wall.height - clampedH - 0.05);
      const clampedElev = Number(Math.max(0, Math.min(maxElev, d.elevationM)).toFixed(2));
      return {
        id: `wd-${wallSide}-${stamp}-${idx}`,
        kind: d.kind,
        offsetFrac: Number(Math.max(0.1, Math.min(0.9, d.offsetFrac)).toFixed(3)),
        widthM: clampedW,
        heightM: clampedH,
        elevationM: clampedElev,
        colorHex: d.colorHex,
        frameColorHex: d.frameColorHex,
        label: d.label,
        styleHint: d.styleHint,
        inwardSide,
      };
    });
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixHexColors(baseHex: string, targetHex: string, weightTarget: number): string {
  const a = parseHexRgb(baseHex);
  const b = parseHexRgb(targetHex);
  if (!a) return targetHex;
  if (!b) return baseHex;
  const t = Math.max(0, Math.min(1, weightTarget));
  const r = Math.round(a[0] * (1 - t) + b[0] * t);
  const g = Math.round(a[1] * (1 - t) + b[1] * t);
  const bl = Math.round(a[2] * (1 - t) + b[2] * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

/**
 * Converts AI-estimated measurements, textures, wall openings/artwork, colors, and furniture
 * from uploaded flat photos into a complete realistic 3D scene (textured colored walls with
 * architectural details, textured floor/ceiling slab, projected RGB photogrammetry mesh,
 * and volumetric furniture objects).
 */
export function buildRealistic3DModelFromAi(params: {
  estimation: AiRoomModelEstimation;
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
  offsetX?: number;
  offsetZ?: number;
}): {
  walls: WallSegment[];
  location: LocationZone;
  definedItems: DefinedMapItem[];
  coloredPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  areaM2: number;
  volumeM3: number;
  shapeLabel: string;
} {
  const est = params.estimation;
  const ox = params.offsetX ?? 0;
  const oz = params.offsetZ ?? 0;
  const roomShapeKind = mapAiShapeToRoomShape(est.shape);
  const stamp = Date.now();

  const rebuilt = generateLocationModelFromScan({
    roomShape: {
      name: est.roomName,
      shape: roomShapeKind,
      widthM: est.widthMeters,
      depthM: est.depthMeters,
      heightM: est.heightMeters,
      wingWidthM: Number((est.widthMeters * 0.45).toFixed(2)),
      wingDepthM: Number((est.depthMeters * 0.45).toFixed(2)),
      material: est.wallMaterial,
      offsetX: ox,
      offsetZ: oz,
      leaveDoorGap: false,
      notes: `${est.architecturalSummary} (${est.estimationNotes})`,
    },
    directionalSamples: params.directionalSamples,
    aerialSample: params.aerialSample,
  });

  const wallDetailsInput = est.wallDetails ?? [];
  const defaultWallTexture =
    est.wallTexture ?? (est.wallMaterial === 'concrete' ? 'concrete' : 'plaster');

  // Paint each generated straight wall with its real hex color, PBR finish, and inward-facing openings/art
  const assignedSides = new Set<string>();
  const coloredWalls: WallSegment[] = rebuilt.walls.map((w) => {
    const side = classifyWallSide(w, rebuilt.location.center);
    // Attach wallDetails once per cardinal direction to the primary matching wall
    const includeDetails = !assignedSides.has(side);
    assignedSides.add(side);
    const details = includeDetails
      ? mapWallDetailsToWall(w, side, rebuilt.location.center, wallDetailsInput, stamp)
      : [];
    return {
      ...w,
      colorHex: assignWallColorByDirection(w, rebuilt.location.center, est.wallColors),
      textureKind: w.material === 'glass' ? undefined : defaultWallTexture,
      details: details.length > 0 ? details : undefined,
    };
  });

  // Attach real matched floor & ceiling colors + floor texture material
  const location: LocationZone = {
    ...rebuilt.location,
    colorHex: '#06B6D4',
    surfaceColors: {
      floorHex: est.floorColorHex,
      ceilingHex: est.ceilingColorHex,
      wallHeight: est.heightMeters,
      minX: Number(rebuilt.bounds.minX.toFixed(2)),
      maxX: Number(rebuilt.bounds.maxX.toFixed(2)),
      minZ: Number(rebuilt.bounds.minZ.toFixed(2)),
      maxZ: Number(rebuilt.bounds.maxZ.toFixed(2)),
      floorMaterial: est.floorMaterial ?? 'tile',
    },
    notes: `IA 3D (${est.measurementConfidence}): ${est.widthMeters.toFixed(1)}×${est.depthMeters.toFixed(1)}×${est.heightMeters.toFixed(1)}m · ${est.architecturalSummary}`,
  };

  // Clamp AI-detected furniture safely inside the room bounds while preserving size/color/material
  const pad = 0.35;
  const definedItems: DefinedMapItem[] = est.furniture.map((f, idx) => {
    const clampedX = Math.max(
      rebuilt.bounds.minX + pad,
      Math.min(rebuilt.bounds.maxX - pad, ox + f.x)
    );
    const clampedZ = Math.max(
      rebuilt.bounds.minZ + pad,
      Math.min(rebuilt.bounds.maxZ - pad, oz + f.z)
    );
    return {
      id: `item-ai-${stamp}-${idx}`,
      name: f.name,
      category: f.category,
      position: {
        x: Number(clampedX.toFixed(2)),
        y: Number(Math.max(0.05, Math.min(est.heightMeters - 0.2, f.y)).toFixed(2)),
        z: Number(clampedZ.toFixed(2)),
      },
      widthM: f.widthM,
      depthM: f.depthM,
      heightM: f.heightM,
      rotationDeg: f.rotationDeg,
      primaryColorHex: f.primaryColorHex,
      secondaryColorHex: f.secondaryColorHex,
      materialHint: f.materialHint,
      notes: f.notes || 'Detectado automáticamente por IA desde fotos de referencia',
      createdAt: stamp,
    };
  });

  const detailCount = coloredWalls.reduce((sum, w) => sum + (w.details?.length ?? 0), 0);

  return {
    walls: coloredWalls,
    location,
    definedItems,
    coloredPoints: rebuilt.coloredPoints,
    lidarPoints: rebuilt.lidarPoints,
    areaM2: rebuilt.areaM2,
    volumeM3: rebuilt.volumeM3,
    shapeLabel: `IA 3D ${est.widthMeters.toFixed(1)}×${est.depthMeters.toFixed(1)}m${detailCount > 0 ? ` (${detailCount} det.)` : ''}`,
  };
}

/**
 * Fuses a live video LiDAR sweep into an existing AI-photo-generated 3D room WITHOUT wiping
 * its volumetric walls, windows, doors, paintings, or composite furniture.
 * Real LiDAR depth points and sampled RGB wall/floor/ceiling colors refine the replica progressively.
 */
export function mergeLidarRefinementIntoAiScene(params: {
  baseWalls: WallSegment[];
  baseLocations: LocationZone[];
  baseItems: DefinedMapItem[];
  baseColoredPoints: PhotogrammetryPoint[];
  baseLidarPoints: LidarPoint[];
  lidarWalls: WallSegment[];
  lidarLocation?: LocationZone;
  lidarColoredPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  colorBlendWeight?: number;
}): {
  walls: WallSegment[];
  locations: LocationZone[];
  definedItems: DefinedMapItem[];
  coloredMeshPoints: PhotogrammetryPoint[];
  realPointCloud: LidarPoint[];
  calibratedWallCount: number;
  addedDepthPoints: number;
} {
  const blend = params.colorBlendWeight ?? 0.42;
  const center =
    params.baseLocations[0]?.center ??
    (params.baseWalls.length > 0
      ? {
          x:
            params.baseWalls.reduce((s, w) => s + (w.start.x + w.end.x) * 0.5, 0) /
            params.baseWalls.length,
          z:
            params.baseWalls.reduce((s, w) => s + (w.start.z + w.end.z) * 0.5, 0) /
            params.baseWalls.length,
        }
      : { x: 0, z: 0 });

  // Build directional RGB map from live LiDAR walls
  const lidarSideHex = new Map<'north' | 'east' | 'south' | 'west', string>();
  const lidarCenter = params.lidarLocation?.center ?? { x: 0, z: 0 };
  for (const lw of params.lidarWalls) {
    if (!lw.colorHex) continue;
    const side = classifyWallSide(lw, lidarCenter);
    if (!lidarSideHex.has(side)) {
      lidarSideHex.set(side, lw.colorHex);
    }
  }

  let calibratedWallCount = 0;
  const refinedWalls: WallSegment[] = params.baseWalls.map((bw) => {
    const side = classifyWallSide(bw, center);
    const liveHex = lidarSideHex.get(side);
    if (!liveHex) return bw;
    calibratedWallCount += 1;
    const nextColor = bw.colorHex ? mixHexColors(bw.colorHex, liveHex, blend) : liveHex;
    return {
      ...bw,
      colorHex: nextColor,
    };
  });

  // Calibrate floor and ceiling colors gently toward live LiDAR RGB samples while keeping floorMaterial
  const liveSurf = params.lidarLocation?.surfaceColors;
  const refinedLocations: LocationZone[] = params.baseLocations.map((loc, idx) => {
    if (idx !== 0 || !liveSurf || !loc.surfaceColors) return loc;
    return {
      ...loc,
      surfaceColors: {
        ...loc.surfaceColors,
        floorHex: mixHexColors(loc.surfaceColors.floorHex, liveSurf.floorHex, blend * 0.8),
        ceilingHex: mixHexColors(loc.surfaceColors.ceilingHex, liveSurf.ceilingHex, blend * 0.7),
      },
      notes: loc.notes?.includes('Refinado con LiDAR')
        ? loc.notes
        : `${loc.notes ? `${loc.notes} · ` : ''}Refinado con LiDAR en vivo`,
    };
  });

  // Append newly captured depth points without overflowing mobile GPU buffers
  const mergedColored = [...params.baseColoredPoints, ...params.lidarColoredPoints].slice(-5500);
  const mergedLidar = [...params.baseLidarPoints, ...params.lidarPoints].slice(-4200);

  return {
    walls: refinedWalls.length > 0 ? refinedWalls : params.lidarWalls,
    locations: refinedLocations.length > 0 ? refinedLocations : params.lidarLocation ? [params.lidarLocation] : [],
    definedItems: params.baseItems,
    coloredMeshPoints: mergedColored,
    realPointCloud: mergedLidar,
    calibratedWallCount,
    addedDepthPoints: params.lidarColoredPoints.length + params.lidarPoints.length,
  };
}
