import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { generateLidarRoomPointCloud } from '../engine/sonarSimulation';
import { buildSurfaceTrianglesFromPointCloud } from '../engine/spatialAnalysis3D';
import { computeRoomCornerVertices } from '../engine/aiRoomModel';
import {
  buildDetailedFurnitureGroup,
  buildWallDetailGroup,
  buildWallTrimMeshes,
  RealisticTextureBank,
} from '../engine/realisticRoom3D';
import type {
  DefinedMapItem,
  EmitterKind,
  HumanTarget,
  LidarPoint,
  LocationZone,
  PhotogrammetryPoint,
  RfEmitter,
  SpatialAnomaly,
  SpatialItemCategory,
  SpatialWorldState,
  Vec3 as Vector3,
  WallSegment,
} from '../engine/types';
import {
  createBlueprintFloorTexture,
  createContactShadowTexture,
  createFloorGridTexture,
  createPointCloudSpriteTexture,
  createSimpleFloorTexture,
  createWallMaterialTexture,
} from '../utils/proceduralTextures';

export type ReplicaRenderStyle = 'simple' | 'detailed' | 'blueprint';
export type CameraPreset = 'isometric' | 'top' | 'rig_pov' | 'side';
export type MapToolMode =
  | 'navigate'
  | 'draw_wall'
  | 'define_location'
  | 'define_item'
  | 'measure_distance';

export interface SpatialSelection {
  kind: 'human' | 'emitter' | 'location' | 'item' | 'wall' | 'anomaly';
  id: string;
}

interface SpatialTwinCanvasProps {
  worldRef: React.MutableRefObject<SpatialWorldState>;
  selected: SpatialSelection | null;
  onSelect: (sel: SpatialSelection | null) => void;
  cameraPreset: CameraPreset;
  cameraTriggerVersion: number;
  replicaStyle?: ReplicaRenderStyle;
  showLidarCloud: boolean;
  showPolygonalMesh?: boolean;
  showWalls: boolean;
  showTrails: boolean;
  mapToolMode?: MapToolMode;
  pendingWallStart?: { x: number; z: number } | null;
  measurePoints?: [Vector3 | null, Vector3 | null];
  comparisonOverlay?: {
    addedPoints: PhotogrammetryPoint[];
    removedPoints: PhotogrammetryPoint[];
  } | null;
  onFloorAction?: (pos: { x: number; z: number }) => void;
  onFallbackToRadar?: () => void;
}

const BASE_LANDSCAPE_FOV = 44;
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _colorA = new THREE.Color();
const _colorBase = new THREE.Color(0x0e7490);
const _colorWave = new THREE.Color(0x67e8f9);

function computeRectilinearFov(aspect: number): number {
  if (aspect >= 1) return BASE_LANDSCAPE_FOV;
  const halfRad = THREE.MathUtils.degToRad(BASE_LANDSCAPE_FOV * 0.5);
  const compRad = 2 * Math.atan(Math.tan(halfRad) / Math.max(0.62, aspect));
  return Math.min(68, THREE.MathUtils.radToDeg(compRad));
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getEmitterAccentHex(kind: EmitterKind): number {
  switch (kind) {
    case 'wifi_video_tx':
      return 0xef4444;
    case 'infrared_led':
      return 0xf43f5e;
    case 'emf_source':
      return 0xf59e0b;
    case 'cellular_5g':
      return 0x38bdf8;
    case 'bluetooth':
      return 0xa78bfa;
    case 'wifi_router':
    default:
      return 0x06b6d4;
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function createTextBadgeSprite(
  text: string,
  accentHex: string
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'rgba(6, 9, 15, 0.90)';
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4;
  drawRoundedRectPath(ctx, 12, 16, 488, 80, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 34px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.slice(0, 24), 256, 56);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.3, 0.5, 1);
  return sprite;
}

function getItemAccentHex(category: SpatialItemCategory): string {
  switch (category) {
    case 'equipo_rf':
      return '#22D3EE';
    case 'puerta_acceso':
      return '#F59E0B';
    case 'camara_sensor':
      return '#F43F5E';
    case 'persona_puesto':
      return '#10B981';
    case 'mobiliario':
      return '#A78BFA';
    case 'referencia':
    default:
      return '#38BDF8';
  }
}

function scaleGeometryUVs(geo: THREE.BufferGeometry, scaleX: number, scaleY: number): void {
  const uv = geo.getAttribute('uv');
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * scaleX, uv.getY(i) * scaleY);
  }
  uv.needsUpdate = true;
}

function buildLocationZoneGroup(
  loc: LocationZone,
  style: ReplicaRenderStyle = 'detailed',
  textureBank?: RealisticTextureBank
): {
  group: THREE.Group;
  proxy: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.position.set(loc.center.x, 0.02, loc.center.z);
  const colorVal = new THREE.Color(loc.colorHex || '#06B6D4');
  const isBp = style === 'blueprint';
  const sc = loc.surfaceColors;

  if (sc) {
    const sx = Math.max(0.8, sc.maxX - sc.minX);
    const sz = Math.max(0.8, sc.maxZ - sc.minZ);
    const ox = (sc.minX + sc.maxX) * 0.5 - loc.center.x;
    const oz = (sc.minZ + sc.maxZ) * 0.5 - loc.center.z;
    const ceilY = Math.max(2.0, sc.wallHeight || 2.8);

    // Real-color matched textured PBR floor slab (or CAD wireframe plane in blueprint)
    const floorGeo = new THREE.PlaneGeometry(sx, sz);
    const floorKind = sc.floorMaterial ?? 'tile';
    const floorPbr = !isBp && style === 'detailed' && textureBank ? textureBank.getFloorPbr(floorKind) : null;
    if (floorPbr) {
      floorPbr.map.userData.isSharedBankTexture = true;
      floorPbr.bumpMap.userData.isSharedBankTexture = true;
      scaleGeometryUVs(floorGeo, Math.max(1, sx / 1.8), Math.max(1, sz / 1.8));
    }
    const floorMat = isBp
      ? new THREE.MeshBasicMaterial({
          color: 0x0284c7,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: new THREE.Color(sc.floorHex || '#334155'),
          map: floorPbr?.map ?? null,
          bumpMap: floorPbr?.bumpMap ?? null,
          bumpScale: floorKind === 'carpet' ? 0.04 : floorKind === 'wood' ? 0.022 : 0.018,
          roughness:
            floorKind === 'marble'
              ? 0.24
              : floorKind === 'tile'
                ? 0.42
                : floorKind === 'wood'
                  ? 0.58
                  : floorKind === 'carpet'
                    ? 0.96
                    : 0.82,
          metalness: floorKind === 'marble' ? 0.12 : 0.04,
          side: THREE.DoubleSide,
        });
    const floorPlane = new THREE.Mesh(floorGeo, floorMat);
    floorPlane.rotation.x = -Math.PI / 2;
    floorPlane.position.set(ox, 0.015, oz);
    floorPlane.receiveShadow = true;
    group.add(floorPlane);

    const floorEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(floorGeo),
      new THREE.LineBasicMaterial({
        color: isBp ? 0x38bdf8 : new THREE.Color(sc.floorHex || '#334155').offsetHSL(0, 0, -0.15),
        transparent: true,
        opacity: isBp ? 0.92 : 0.55,
      })
    );
    floorEdge.rotation.x = -Math.PI / 2;
    floorEdge.position.set(ox, 0.02, oz);
    group.add(floorEdge);

    // Cutaway-friendly real-color matched textured ceiling plane
    const ceilGeo = new THREE.PlaneGeometry(sx, sz);
    const ceilPbr = !isBp && style === 'detailed' && textureBank ? textureBank.getWallPbr('plaster') : null;
    if (ceilPbr) {
      ceilPbr.map.userData.isSharedBankTexture = true;
      ceilPbr.bumpMap.userData.isSharedBankTexture = true;
      scaleGeometryUVs(ceilGeo, Math.max(1, sx / 2.2), Math.max(1, sz / 2.2));
    }
    const ceilMat = isBp
      ? new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.06,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      : new THREE.MeshStandardMaterial({
          color: new THREE.Color(sc.ceilingHex || '#cbd5e1'),
          map: ceilPbr?.map ?? null,
          bumpMap: ceilPbr?.bumpMap ?? null,
          bumpScale: 0.012,
          roughness: 0.94,
          metalness: 0.02,
          transparent: true,
          opacity: style === 'simple' ? 0.34 : 0.24,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
    const ceilPlane = new THREE.Mesh(ceilGeo, ceilMat);
    ceilPlane.rotation.x = Math.PI / 2;
    ceilPlane.position.set(ox, ceilY, oz);
    group.add(ceilPlane);

    const ceilEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(ceilGeo),
      new THREE.LineBasicMaterial({
        color: isBp ? 0x38bdf8 : new THREE.Color(sc.ceilingHex || '#cbd5e1'),
        transparent: true,
        opacity: isBp ? 0.85 : 0.6,
      })
    );
    ceilEdge.rotation.x = Math.PI / 2;
    ceilEdge.position.set(ox, ceilY, oz);
    group.add(ceilEdge);
  } else {
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(loc.radiusMeters, 40),
      new THREE.MeshBasicMaterial({
        color: colorVal,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    disc.rotation.x = -Math.PI / 2;
    group.add(disc);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(Math.max(0.2, loc.radiusMeters - 0.06), loc.radiusMeters, 48),
      new THREE.MeshBasicMaterial({
        color: colorVal,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    group.add(ring);
  }

  const label = createTextBadgeSprite(loc.name, isBp ? '#38bdf8' : loc.colorHex || '#06B6D4');
  label.position.set(0, sc ? Math.max(0.85, (sc.wallHeight || 2.8) + 0.42) : 0.85, 0);
  group.add(label);

  const proxy = new THREE.Mesh(
    new THREE.CylinderGeometry(Math.min(1.4, loc.radiusMeters * 0.65), Math.min(1.4, loc.radiusMeters * 0.65), 0.3, 12),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  proxy.position.y = 0.15;
  proxy.layers.set(1);
  proxy.userData = { selectionKind: 'location', selectionId: loc.id };
  group.add(proxy);

  return { group, proxy };
}

function buildDefinedItemGroup(
  item: DefinedMapItem,
  style: ReplicaRenderStyle = 'detailed',
  textureBank?: RealisticTextureBank,
  shadowTex?: THREE.Texture,
  isSoftwareGl = false
): {
  group: THREE.Group;
  proxy: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.position.set(item.position.x, 0, item.position.z);
  const accentHex = getItemAccentHex(item.category);
  const colorNum = new THREE.Color(style === 'blueprint' ? '#38bdf8' : accentHex);
  const isBp = style === 'blueprint';

  const labelY =
    item.category === 'puerta_acceso'
      ? 2.35
      : Math.max(1.25, (item.heightM ?? item.position.y) + 0.52);

  // Use rich multi-part volumetric PBR furniture in detailed mode!
  if (
    style === 'detailed' &&
    textureBank &&
    shadowTex &&
    (item.category === 'mobiliario' || item.category === 'persona_puesto')
  ) {
    const richGroup = buildDetailedFurnitureGroup(item, textureBank, shadowTex, isSoftwareGl);
    group.add(richGroup);
  } else {
    const mkMat = (hex: number, rough: number, metal: number, bpOpacity = 0.24) =>
      isBp
        ? new THREE.MeshBasicMaterial({
            color: 0x0ea5e9,
            transparent: true,
            opacity: bpOpacity,
            depthWrite: false,
          })
        : new THREE.MeshStandardMaterial({
            color: hex,
            roughness: rough,
            metalness: metal,
          });

    const addEdges = (mesh: THREE.Mesh, opacity = 0.92) => {
      if (!isBp) return;
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry),
        new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity })
      );
      edge.position.copy(mesh.position);
      edge.rotation.copy(mesh.rotation);
      group.add(edge);
    };

    if (item.category === 'mobiliario') {
      const lowerName = item.name.toLowerCase();
      const isSofa = /sof|sill[oó]n|couch|banco/.test(lowerName);
      const isBed = /cama|bed/.test(lowerName);
      if (isSofa) {
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.42, 0.85), mkMat(0x334155, 0.88, 0.05));
        base.position.y = 0.21;
        const back = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.52, 0.22), mkMat(0x475569, 0.85, 0.05));
        back.position.set(0, 0.62, -0.32);
        const armL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.32, 0.85), mkMat(0x1e293b, 0.78, 0.08));
        armL.position.set(-0.81, 0.52, 0);
        const armR = armL.clone();
        armR.position.x = 0.81;
        group.add(base, back, armL, armR);
        addEdges(base); addEdges(back); addEdges(armL); addEdges(armR);
      } else if (isBed) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.28, 2.05), mkMat(0x3f2e21, 0.75, 0.08));
        frame.position.y = 0.14;
        const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.26, 1.96), mkMat(0xe2e8f0, 0.92, 0.0));
        mattress.position.y = 0.41;
        const headboard = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.72, 0.12), mkMat(0x1e293b, 0.7, 0.15));
        headboard.position.set(0, 0.52, -0.96);
        group.add(frame, mattress, headboard);
        addEdges(frame); addEdges(mattress); addEdges(headboard);
      } else {
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.07, 0.72), mkMat(0x64748b, 0.5, 0.2));
        top.position.y = 0.74;
        group.add(top);
        addEdges(top);
        const legGeo = new THREE.BoxGeometry(0.06, 0.72, 0.06);
        const legMat = mkMat(0x1e293b, 0.45, 0.65);
        for (const lx of [-0.56, 0.56]) {
          for (const lz of [-0.28, 0.28]) {
            const leg = new THREE.Mesh(legGeo, legMat);
            leg.position.set(lx, 0.36, lz);
            group.add(leg);
            addEdges(leg, 0.7);
          }
        }
      }
    } else if (item.category === 'puerta_acceso') {
      const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.05, 0.14), mkMat(0x1e293b, 0.55, 0.35));
      frameL.position.set(-0.46, 1.025, 0);
      const frameR = frameL.clone();
      frameR.position.x = 0.46;
      const header = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.1, 0.14), mkMat(0x1e293b, 0.55, 0.35));
      header.position.set(0, 2.05, 0);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.84, 1.98, 0.06), mkMat(0x785a3a, 0.72, 0.08));
      panel.position.set(0, 0.99, 0);
      const handle = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), mkMat(0xe2e8f0, 0.2, 0.9));
      handle.position.set(0.32, 0.98, 0.06);
      group.add(frameL, frameR, header, panel, handle);
      addEdges(panel); addEdges(header);
    } else if (item.category === 'camara_sensor') {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, Math.max(0.8, item.position.y || 1.6), 10), mkMat(0x334155, 0.4, 0.75));
      const h = Math.max(0.8, item.position.y || 1.6);
      pole.position.y = h * 0.5;
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.34), mkMat(0x0f172a, 0.35, 0.7));
      housing.position.set(0, h, 0.08);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 14), mkMat(0x06b6d4, 0.15, 0.9, 0.45));
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, h, 0.27);
      group.add(pole, housing, lens);
      addEdges(housing); addEdges(pole, 0.6);
    } else if (item.category === 'persona_puesto') {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.48), mkMat(0x0f766e, 0.78, 0.1));
      seat.position.y = 0.46;
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.07), mkMat(0x115e59, 0.78, 0.1));
      back.position.set(0, 0.74, -0.2);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 8), mkMat(0x1e293b, 0.3, 0.85));
      stem.position.y = 0.21;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.06, 12), mkMat(0x0f172a, 0.35, 0.8));
      base.position.y = 0.03;
      group.add(seat, back, stem, base);
      addEdges(seat); addEdges(back);
    } else if (item.category === 'equipo_rf') {
      const rack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.32), mkMat(0x1e293b, 0.4, 0.75));
      rack.position.y = Math.max(0.25, item.position.y);
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.34, 8), mkMat(0x94a3b8, 0.25, 0.9));
      ant.position.set(0.14, rack.position.y + 0.26, -0.08);
      const led = new THREE.Mesh(
        new THREE.SphereGeometry(0.032, 8, 8),
        new THREE.MeshBasicMaterial({ color: isBp ? 0x38bdf8 : 0x22d3ee })
      );
      led.position.set(-0.14, rack.position.y + 0.02, 0.17);
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, rack.position.y, 8), mkMat(0x334155, 0.5, 0.6));
      stalk.position.y = rack.position.y * 0.5;
      group.add(stalk, rack, ant, led);
      addEdges(rack);
    } else {
      const heightY = Math.max(0.45, item.position.y);
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.02, heightY, 8),
        new THREE.MeshBasicMaterial({ color: colorNum, transparent: true, opacity: 0.7 })
      );
      stem.position.y = heightY * 0.5;
      const headMesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.19, 0),
        mkMat(colorNum.getHex(), 0.3, 0.45, 0.35)
      );
      headMesh.position.y = heightY;
      group.add(stem, headMesh);
      addEdges(headMesh);
    }
  }

  const baseRing = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.31, 24),
    new THREE.MeshBasicMaterial({
      color: colorNum,
      transparent: true,
      opacity: isBp ? 0.85 : 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  baseRing.rotation.x = -Math.PI / 2;
  baseRing.position.y = 0.025;
  group.add(baseRing);

  const sprite = createTextBadgeSprite(item.name, isBp ? '#38bdf8' : accentHex);
  sprite.position.set(0, labelY, 0);
  sprite.scale.set(1.9, 0.42, 1);
  group.add(sprite);

  const proxy = new THREE.Mesh(
    new THREE.BoxGeometry(1.1, 1.3, 1.1),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  proxy.position.y = 0.65;
  proxy.layers.set(1);
  proxy.userData = { selectionKind: 'item', selectionId: item.id };
  group.add(proxy);

  return { group, proxy };
}

function buildAnomalyGroup(anomaly: SpatialAnomaly): {
  group: THREE.Group;
  proxy: THREE.Mesh;
  beacon: THREE.Mesh;
  ring: THREE.Mesh;
} {
  const group = new THREE.Group();
  const px = anomaly.position.x;
  const py = Math.max(0.25, anomaly.position.y);
  const pz = anomaly.position.z;
  group.position.set(px, 0, pz);

  const hex =
    anomaly.severity === 'alta'
      ? '#EF4444'
      : anomaly.severity === 'media'
      ? '#F59E0B'
      : '#22D3EE';
  const col = new THREE.Color(hex);

  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, py, 8),
    new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.55,
    })
  );
  stem.position.y = py * 0.5;
  group.add(stem);

  const beacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.22, 0),
    new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 0.8,
      roughness: 0.25,
      metalness: 0.4,
    })
  );
  beacon.position.y = py;
  group.add(beacon);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.36, 28),
    new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  group.add(ring);

  const label = createTextBadgeSprite(`! ${anomaly.title}`, hex);
  label.position.set(0, py + 0.58, 0);
  label.scale.set(2.1, 0.45, 1);
  group.add(label);

  const proxy = new THREE.Mesh(
    new THREE.SphereGeometry(0.45, 10, 10),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  proxy.position.y = py;
  proxy.layers.set(1);
  proxy.userData = { selectionKind: 'anomaly', selectionId: anomaly.id };
  group.add(proxy);

  return { group, proxy, beacon, ring };
}

function populateWallsGroup(
  wallsGroup: THREE.Group,
  walls: WallSegment[],
  style: ReplicaRenderStyle = 'detailed',
  wallTexCache?: Record<'concrete' | 'drywall' | 'glass', THREE.CanvasTexture>,
  textureBank?: RealisticTextureBank,
  isSoftwareGl = false
): THREE.Mesh[] {
  const proxies: THREE.Mesh[] = [];
  for (const wall of walls) {
    const dx = wall.end.x - wall.start.x;
    const dz = wall.end.z - wall.start.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.1) continue;
    const angle = Math.atan2(dz, dx);
    const cx = (wall.start.x + wall.end.x) * 0.5;
    const cz = (wall.start.z + wall.end.z) * 0.5;

    const wallGeo = new THREE.BoxGeometry(length, wall.height, wall.thickness);
    let wallMat: THREE.Material;
    let edgeColor = 0x0891b2;
    let edgeOpacity = 0.65;
    let detailedWallColor: THREE.Color | null = null;

    if (style === 'simple') {
      const simpleColor = wall.colorHex
        ? new THREE.Color(wall.colorHex)
        : wall.material === 'concrete'
          ? 0x94a3b8
          : wall.material === 'drywall'
            ? 0xe2e8f0
            : 0x7dd3fc;
      wallMat = new THREE.MeshStandardMaterial({
        color: simpleColor,
        roughness: wall.material === 'glass' ? 0.28 : 0.88,
        metalness: wall.material === 'glass' ? 0.2 : 0.04,
        transparent: wall.material === 'glass',
        opacity: wall.material === 'glass' ? 0.48 : 0.96,
        depthWrite: wall.material !== 'glass',
      });
      edgeColor = 0x1e293b;
      edgeOpacity = 0.52;
    } else if (style === 'blueprint') {
      wallMat = new THREE.MeshBasicMaterial({
        color: wall.material === 'glass' ? 0x38bdf8 : 0x0284c7,
        transparent: true,
        opacity: wall.material === 'glass' ? 0.24 : 0.15,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      edgeColor = 0x38bdf8;
      edgeOpacity = 0.95;
    } else {
      // Rich textured PBR walls tinted faithfully by reference colorHex + bump relief
      const detailedColor = wall.colorHex
        ? new THREE.Color(wall.colorHex)
        : wall.material === 'concrete'
          ? new THREE.Color(0xcbd5e1)
          : wall.material === 'drywall'
            ? new THREE.Color(0xf8fafc)
            : new THREE.Color(0xbae6fd);
      detailedWallColor = detailedColor;

      if (wall.material === 'glass') {
        const gTex = wallTexCache?.glass;
        if (gTex) gTex.userData.isSharedBankTexture = true;
        wallMat = new THREE.MeshPhysicalMaterial({
          color: detailedColor,
          map: gTex,
          roughness: 0.1,
          metalness: 0.18,
          transparent: true,
          opacity: isSoftwareGl ? 0.36 : 0.44,
          depthWrite: false,
          clearcoat: isSoftwareGl ? 0 : 0.85,
        });
        edgeColor = 0x67e8f9;
        edgeOpacity = 0.85;
      } else if (textureBank) {
        const texKind = wall.textureKind ?? (wall.material === 'concrete' ? 'concrete' : 'plaster');
        const pbr = textureBank.getWallPbr(texKind);
        pbr.map.userData.isSharedBankTexture = true;
        pbr.bumpMap.userData.isSharedBankTexture = true;
        scaleGeometryUVs(wallGeo, Math.max(1, length / 2.0), Math.max(1, wall.height / 1.8));
        wallMat = new THREE.MeshStandardMaterial({
          color: detailedColor,
          map: pbr.map,
          bumpMap: pbr.bumpMap,
          bumpScale: texKind === 'brick' ? 0.045 : texKind === 'tile' ? 0.025 : texKind === 'wood_panel' ? 0.028 : 0.018,
          roughness: texKind === 'tile' ? 0.38 : texKind === 'wood_panel' ? 0.65 : texKind === 'brick' ? 0.92 : 0.88,
          metalness: texKind === 'tile' ? 0.08 : 0.03,
        });
        edgeColor = 0x334155;
        edgeOpacity = 0.35;
      } else {
        const tex = wallTexCache ? wallTexCache[wall.material] : undefined;
        if (tex) tex.userData.isSharedBankTexture = true;
        wallMat = new THREE.MeshPhysicalMaterial({
          color: detailedColor,
          map: tex,
          roughness: wall.material === 'concrete' ? 0.82 : 0.9,
          metalness: 0.05,
        });
        edgeColor = 0x334155;
        edgeOpacity = 0.45;
      }
    }

    const wallPivot = new THREE.Group();
    wallPivot.position.set(cx, wall.height * 0.5, cz);
    wallPivot.rotation.y = -angle;

    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.layers.enable(1);
    wallMesh.userData = { selectionKind: 'wall', selectionId: wall.id };
    wallPivot.add(wallMesh);
    proxies.push(wallMesh);

    const edges = new THREE.EdgesGeometry(wallGeo);
    const edgeLine = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({
        color: edgeColor,
        transparent: true,
        opacity: edgeOpacity,
      })
    );
    wallPivot.add(edgeLine);

    // Add 3D architectural baseboards, crown molding, corner pilasters & volumetric wall details!
    if (style === 'detailed' && wall.material !== 'glass' && detailedWallColor) {
      const trims = buildWallTrimMeshes(length, wall.height, wall.thickness, detailedWallColor);
      wallPivot.add(trims);
    }
    if (style === 'detailed' && textureBank && wall.details && wall.details.length > 0) {
      for (const detail of wall.details) {
        const detGroup = buildWallDetailGroup(
          detail,
          length,
          wall.thickness,
          wall.height,
          textureBank,
          isSoftwareGl
        );
        wallPivot.add(detGroup);
      }
    }

    wallsGroup.add(wallPivot);
  }
  return proxies;
}

function disposeObjectSubtree(root: THREE.Object3D, keepTextures = false): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const matObj = (obj as { material?: THREE.Material | THREE.Material[] }).material;
    if (matObj) {
      const mats = Array.isArray(matObj) ? matObj : [matObj];
      mats.forEach((m) => {
        if (!keepTextures) {
          const mapTex = (m as { map?: THREE.Texture | null }).map;
          if (mapTex && !mapTex.userData?.isSharedBankTexture) mapTex.dispose();
          const bumpTex = (m as { bumpMap?: THREE.Texture | null }).bumpMap;
          if (bumpTex && !bumpTex.userData?.isSharedBankTexture) bumpTex.dispose();
        }
        m.dispose();
      });
    }
  });
}

function buildHumanGroup(
  human: HumanTarget,
  shadowTex: THREE.Texture
): {
  group: THREE.Group;
  proxy: THREE.Mesh;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  torsoGroup: THREE.Group;
  sonarRing: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.position.set(human.position.x, 0, human.position.z);

  const primaryColor = human.behindWall ? 0x10b981 : 0x22d3ee;
  const bodyMat = new THREE.MeshStandardMaterial({
    color: primaryColor,
    emissive: primaryColor,
    emissiveIntensity: 0.45,
    roughness: 0.35,
    metalness: 0.25,
    transparent: true,
    opacity: 0.88,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: primaryColor,
    emissiveIntensity: 0.25,
    roughness: 0.2,
    metalness: 0.7,
  });

  const shadowMesh = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 24),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.015;
  group.add(shadowMesh);

  const sonarRing = new THREE.Mesh(
    new THREE.RingGeometry(0.32, 0.42, 32),
    new THREE.MeshBasicMaterial({
      color: primaryColor,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  sonarRing.rotation.x = -Math.PI / 2;
  sonarRing.position.y = 0.025;
  group.add(sonarRing);

  const scaleH = human.heightMeters / 1.75;

  const legGeo = new THREE.CapsuleGeometry(0.068, 0.58, 6, 10);
  const leftLeg = new THREE.Mesh(legGeo, bodyMat);
  leftLeg.position.set(-0.11, 0.42 * scaleH, 0);
  group.add(leftLeg);

  const rightLeg = new THREE.Mesh(legGeo, bodyMat);
  rightLeg.position.set(0.11, 0.42 * scaleH, 0);
  group.add(rightLeg);

  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.84 * scaleH;
  group.add(torsoGroup);

  const pelvis = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.12, 0.14, 12),
    jointMat
  );
  pelvis.position.y = 0.05;
  torsoGroup.add(pelvis);

  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.14, 0.46, 12),
    bodyMat
  );
  torso.position.y = 0.34;
  torsoGroup.add(torso);

  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.06, 0.09, 10),
    jointMat
  );
  neck.position.y = 0.61;
  torsoGroup.add(neck);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.115, 16, 14),
    bodyMat
  );
  head.position.y = 0.76;
  torsoGroup.add(head);

  const armGeo = new THREE.CapsuleGeometry(0.052, 0.44, 6, 10);
  const leftArm = new THREE.Mesh(armGeo, bodyMat);
  leftArm.position.set(-0.24, 0.31, 0);
  leftArm.rotation.z = 0.08;
  torsoGroup.add(leftArm);

  const rightArm = new THREE.Mesh(armGeo, bodyMat);
  rightArm.position.set(0.24, 0.31, 0);
  rightArm.rotation.z = -0.08;
  torsoGroup.add(rightArm);

  const heightRod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, human.heightMeters, 6),
    new THREE.MeshBasicMaterial({
      color: primaryColor,
      transparent: true,
      opacity: 0.4,
    })
  );
  heightRod.position.set(0.34, human.heightMeters * 0.5, 0);
  group.add(heightRod);

  const proxy = new THREE.Mesh(
    new THREE.BoxGeometry(0.65, 1.9, 0.65),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  proxy.position.y = 0.95;
  proxy.layers.set(1);
  proxy.userData = { selectionKind: 'human', selectionId: human.id };
  group.add(proxy);

  return {
    group,
    proxy,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    torsoGroup,
    sonarRing,
    bodyMat,
  };
}

function buildEmitterGroup(emitter: RfEmitter): {
  group: THREE.Group;
  proxy: THREE.Mesh;
  headGroup: THREE.Group;
  haloRing: THREE.Mesh;
  stalkLine: THREE.Mesh;
  baseFoot: THREE.Mesh;
  fovCone?: THREE.Mesh;
} {
  const group = new THREE.Group();
  const accent = getEmitterAccentHex(emitter.kind);

  const stalkLine = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 1, 8),
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.45,
    })
  );
  group.add(stalkLine);

  const baseFoot = new THREE.Mesh(
    new THREE.RingGeometry(0.11, 0.16, 20),
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  baseFoot.rotation.x = -Math.PI / 2;
  baseFoot.position.y = 0.02;
  group.add(baseFoot);

  const headGroup = new THREE.Group();
  headGroup.position.set(
    emitter.estimatedPosition.x,
    emitter.estimatedPosition.y,
    emitter.estimatedPosition.z
  );
  group.add(headGroup);

  const chassisMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.85,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 0.7,
    roughness: 0.25,
    metalness: 0.3,
  });

  let fovCone: THREE.Mesh | undefined;

  if (emitter.kind === 'wifi_video_tx' || emitter.kind === 'infrared_led') {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.12, 0.22),
      chassisMat
    );
    headGroup.add(body);

    const lensBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.055, 0.1, 16),
      chassisMat
    );
    lensBarrel.rotation.x = Math.PI / 2;
    lensBarrel.position.z = 0.14;
    headGroup.add(lensBarrel);

    const irRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.048, 0.01, 10, 20),
      accentMat
    );
    irRing.position.z = 0.19;
    headGroup.add(irRing);

    const antenna = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.012, 0.24, 8),
      chassisMat
    );
    antenna.position.set(0.06, 0.14, -0.05);
    headGroup.add(antenna);

    fovCone = new THREE.Mesh(
      new THREE.ConeGeometry(0.55, 1.45, 20, 1, true),
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    fovCone.rotation.x = -Math.PI / 2;
    fovCone.position.z = 0.92;
    headGroup.add(fovCone);
  } else if (emitter.kind === 'wifi_router') {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.07, 0.2),
      chassisMat
    );
    headGroup.add(base);
    const antL = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.015, 0.28, 8),
      chassisMat
    );
    antL.position.set(-0.1, 0.15, -0.06);
    antL.rotation.z = 0.15;
    headGroup.add(antL);
    const antR = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.015, 0.28, 8),
      chassisMat
    );
    antR.position.set(0.1, 0.15, -0.06);
    antR.rotation.z = -0.15;
    headGroup.add(antR);
    const ledBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.016, 0.02),
      accentMat
    );
    ledBar.position.set(0, 0.01, 0.1);
    headGroup.add(ledBar);
  } else if (emitter.kind === 'emf_source') {
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.15, 0.24, 14),
      chassisMat
    );
    headGroup.add(core);
    const coil = new THREE.Mesh(
      new THREE.TorusGeometry(0.17, 0.025, 10, 24),
      accentMat
    );
    coil.rotation.x = Math.PI / 2;
    headGroup.add(coil);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.13, 0.04, 14),
      accentMat
    );
    cap.position.y = 0.14;
    headGroup.add(cap);
  } else {
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.12, 0),
      accentMat
    );
    headGroup.add(core);
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.014, 8, 20),
      chassisMat
    );
    collar.rotation.x = Math.PI / 2;
    headGroup.add(collar);
  }

  const haloRing = new THREE.Mesh(
    new THREE.RingGeometry(0.22, 0.27, 28),
    new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  haloRing.rotation.x = -Math.PI / 2;
  headGroup.add(haloRing);

  const proxy = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 10, 10),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  proxy.layers.set(1);
  proxy.userData = { selectionKind: 'emitter', selectionId: emitter.id };
  headGroup.add(proxy);

  return { group, proxy, headGroup, haloRing, stalkLine, baseFoot, fovCone };
}

function buildSensorRigGroup(): THREE.Group {
  const rig = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.25,
    metalness: 0.9,
  });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x06b6d4,
    emissive: 0x0891b2,
    emissiveIntensity: 0.65,
    roughness: 0.15,
    metalness: 0.2,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.025), frameMat);
  rig.add(body);

  const display = new THREE.Mesh(
    new THREE.BoxGeometry(0.31, 0.21, 0.028),
    screenMat
  );
  rig.add(display);

  const lidarBump = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.025, 0.04, 12),
    frameMat
  );
  lidarBump.rotation.x = Math.PI / 2;
  lidarBump.position.set(0.11, 0.07, -0.02);
  rig.add(lidarBump);

  const fovCone = new THREE.Mesh(
    new THREE.ConeGeometry(1.1, 2.4, 24, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  fovCone.rotation.x = Math.PI / 2;
  fovCone.position.z = -1.22;
  rig.add(fovCone);

  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.03, 1.25, 10),
    frameMat
  );
  pedestal.position.y = -0.625;
  rig.add(pedestal);

  return rig;
}

export function SpatialTwinCanvas({
  worldRef,
  selected,
  onSelect,
  cameraPreset,
  cameraTriggerVersion,
  replicaStyle = 'detailed',
  showLidarCloud,
  showPolygonalMesh = false,
  showWalls,
  showTrails,
  mapToolMode = 'navigate',
  pendingWallStart = null,
  measurePoints,
  comparisonOverlay = null,
  onFloorAction,
  onFallbackToRadar,
}: SpatialTwinCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const webglErrorBannerRef = useRef<HTMLDivElement | null>(null);
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  const replicaStyleRef = useRef<ReplicaRenderStyle>(replicaStyle);
  const showLidarRef = useRef(showLidarCloud);
  const showPolyMeshRef = useRef(showPolygonalMesh);
  const showWallsRef = useRef(showWalls);
  const showTrailsRef = useRef(showTrails);
  const mapToolRef = useRef<MapToolMode>(mapToolMode);
  const pendingWallStartRef = useRef(pendingWallStart);
  const measurePointsRef = useRef(measurePoints);
  const comparisonOverlayRef = useRef(comparisonOverlay);
  const onFloorActionRef = useRef(onFloorAction);

  selectedRef.current = selected;
  onSelectRef.current = onSelect;
  replicaStyleRef.current = replicaStyle;
  showLidarRef.current = showLidarCloud;
  showPolyMeshRef.current = showPolygonalMesh;
  showWallsRef.current = showWalls;
  showTrailsRef.current = showTrails;
  mapToolRef.current = mapToolMode;
  pendingWallStartRef.current = pendingWallStart;
  measurePointsRef.current = measurePoints;
  comparisonOverlayRef.current = comparisonOverlay;
  onFloorActionRef.current = onFloorAction;

  const cameraTargetPresetRef = useRef<{
    pos: THREE.Vector3;
    lookAt: THREE.Vector3;
    active: boolean;
  }>({
    pos: new THREE.Vector3(-6.2, 6.4, 7.8),
    lookAt: new THREE.Vector3(0, 0.8, -0.6),
    active: false,
  });

  useEffect(() => {
    const rigPos = worldRef.current.sensorRigPos;
    if (cameraPreset === 'isometric') {
      cameraTargetPresetRef.current = {
        pos: new THREE.Vector3(-6.2, 6.4, 7.8),
        lookAt: new THREE.Vector3(0, 0.8, -0.6),
        active: true,
      };
    } else if (cameraPreset === 'top') {
      cameraTargetPresetRef.current = {
        pos: new THREE.Vector3(0, 15.5, 0.5),
        lookAt: new THREE.Vector3(0, 0, -0.4),
        active: true,
      };
    } else if (cameraPreset === 'rig_pov') {
      const yawRad = (worldRef.current.sensorRigYawDeg * Math.PI) / 180;
      const lookX = rigPos.x + Math.sin(yawRad) * 4.5;
      const lookZ = rigPos.z - Math.cos(yawRad) * 4.5;
      cameraTargetPresetRef.current = {
        pos: new THREE.Vector3(
          rigPos.x - Math.sin(yawRad) * 1.4,
          rigPos.y + 0.95,
          rigPos.z + Math.cos(yawRad) * 1.4
        ),
        lookAt: new THREE.Vector3(lookX, 1.15, lookZ),
        active: true,
      };
    } else if (cameraPreset === 'side') {
      cameraTargetPresetRef.current = {
        pos: new THREE.Vector3(10.5, 3.8, 1.8),
        lookAt: new THREE.Vector3(0, 1.0, -0.5),
        active: true,
      };
    }
  }, [cameraPreset, cameraTriggerVersion, worldRef]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || 960;
    const height = container.clientHeight || 600;
    const initAspect = width / height;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x06090f);
    scene.fog = new THREE.FogExp2(0x06090f, 0.028);

    const camera = new THREE.PerspectiveCamera(
      computeRectilinearFov(initAspect),
      initAspect,
      0.1,
      120
    );
    camera.position.set(-6.2, 6.4, 7.8);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      if (webglErrorBannerRef.current) {
        webglErrorBannerRef.current.style.display = 'flex';
      }
      return;
    }
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    let envTex: THREE.Texture | null = null;
    try {
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envTex = pmremGenerator.fromScene(roomEnv, 0.04).texture;
      scene.environment = envTex;
      roomEnv.dispose();
      pmremGenerator.dispose();
    } catch {
      envTex = null;
    }

    const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x0f172a, 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 1.35);
    keyLight.position.set(9, 14, 8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -10;
      keyLight.shadow.camera.right = 10;
      keyLight.shadow.camera.top = 10;
      keyLight.shadow.camera.bottom = -10;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x06b6d4, 0.65);
    rimLight.position.set(-10, 6, -9);
    scene.add(rimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.8, -0.6);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 2.8;
    controls.maxDistance = 26;
    controls.addEventListener('start', () => {
      cameraTargetPresetRef.current.active = false;
    });

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const textureBank = new RealisticTextureBank(maxAniso);
    const floorTex = createFloorGridTexture(maxAniso);
    const blueprintFloorTex = createBlueprintFloorTexture(maxAniso);
    const simpleFloorTex = createSimpleFloorTexture(maxAniso);
    const wallTexCache: Record<'concrete' | 'drywall' | 'glass', THREE.CanvasTexture> = {
      concrete: createWallMaterialTexture('concrete', maxAniso),
      drywall: createWallMaterialTexture('drywall', maxAniso),
      glass: createWallMaterialTexture('glass', maxAniso),
    };
    wallTexCache.concrete.userData.isSharedBankTexture = true;
    wallTexCache.drywall.userData.isSharedBankTexture = true;
    wallTexCache.glass.userData.isSharedBankTexture = true;
    const shadowTex = createContactShadowTexture();
    shadowTex.userData.isSharedBankTexture = true;
    const pointTex = createPointCloudSpriteTexture();

    const floorMeshMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: floorTex,
      roughness: 0.78,
      metalness: 0.15,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      floorMeshMat
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = !isSoftwareGl;
    scene.add(floorMesh);

    // Orthographic Aerial Floor Texture Overlay ("toma aérea de la ubicación")
    const aerialFloorMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const aerialFloorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      aerialFloorMat
    );
    aerialFloorMesh.rotation.x = -Math.PI / 2;
    aerialFloorMesh.position.y = 0.012;
    aerialFloorMesh.visible = false;
    scene.add(aerialFloorMesh);
    let lastAerialUrl = '';
    let activeAerialTexture: THREE.Texture | null = null;
    let lastAppliedStyle: ReplicaRenderStyle = replicaStyleRef.current;

    const wallsGroup = new THREE.Group();
    scene.add(wallsGroup);
    const locationsGroup = new THREE.Group();
    scene.add(locationsGroup);
    const itemsGroup = new THREE.Group();
    scene.add(itemsGroup);
    const anomaliesGroup = new THREE.Group();
    scene.add(anomaliesGroup);

    const initialWorld = worldRef.current;
    let wallProxies: THREE.Mesh[] = populateWallsGroup(
      wallsGroup,
      initialWorld.walls,
      replicaStyleRef.current,
      wallTexCache,
      textureBank,
      isSoftwareGl
    );
    let lastWallsSignature = `${replicaStyleRef.current}|${initialWorld.walls
      .map((w) => `${w.id}:${w.material}:${w.colorHex ?? ''}:${w.textureKind ?? ''}:${w.details?.length ?? 0}`)
      .join('|')}`;

    const locationVisuals = new Map<
      string,
      ReturnType<typeof buildLocationZoneGroup> & { sig: string }
    >();
    const itemVisuals = new Map<
      string,
      ReturnType<typeof buildDefinedItemGroup> & { sig: string }
    >();
    const anomalyVisuals = new Map<
      string,
      ReturnType<typeof buildAnomalyGroup> & { sig: string }
    >();

    const pendingWallMarker = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.45, 16),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee })
    );
    pendingWallMarker.visible = false;
    scene.add(pendingWallMarker);

    // Dynamic LiDAR / Real Acoustic / Real Optical Point Cloud Buffer (max 1500 pts)
    const MAX_CLOUD_PTS = 1500;
    let baseWallPts: LidarPoint[] =
      initialWorld.walls.length > 0
        ? generateLidarRoomPointCloud(initialWorld.walls, 90)
        : [];
    const pointPositions = new Float32Array(MAX_CLOUD_PTS * 3);
    const pointColors = new Float32Array(MAX_CLOUD_PTS * 3);
    const lidarGeo = new THREE.BufferGeometry();
    lidarGeo.setAttribute('position', new THREE.BufferAttribute(pointPositions, 3));
    lidarGeo.setAttribute('color', new THREE.BufferAttribute(pointColors, 3));
    lidarGeo.setDrawRange(0, 0);
    const lidarMat = new THREE.PointsMaterial({
      size: 0.15,
      map: pointTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const lidarPointsMesh = new THREE.Points(lidarGeo, lidarMat);
    scene.add(lidarPointsMesh);

    // RGB Colored Photogrammetry Point Cloud from Multi-Photo + Aerial Scan
    const MAX_COLOR_PTS = 4000;
    const colorPosArr = new Float32Array(MAX_COLOR_PTS * 3);
    const colorRgbArr = new Float32Array(MAX_COLOR_PTS * 3);
    const colorCloudGeo = new THREE.BufferGeometry();
    colorCloudGeo.setAttribute('position', new THREE.BufferAttribute(colorPosArr, 3));
    colorCloudGeo.setAttribute('color', new THREE.BufferAttribute(colorRgbArr, 3));
    colorCloudGeo.setDrawRange(0, 0);
    const colorCloudMat = new THREE.PointsMaterial({
      size: 0.17,
      map: pointTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const colorCloudMesh = new THREE.Points(colorCloudGeo, colorCloudMat);
    colorCloudMesh.visible = false;
    scene.add(colorCloudMesh);
    let lastColoredCount = -1;
    let lastColoredFirstSig = '';

    // Polygonal Surface Mesh generated from Point Cloud
    let polyMeshGeo = new THREE.BufferGeometry();
    const polyMeshMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.65,
      metalness: 0.15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.68,
    });
    const polyMeshWireMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.25,
    });
    const polySurfaceMesh = new THREE.Mesh(polyMeshGeo, polyMeshMat);
    const polyWireMesh = new THREE.Mesh(polyMeshGeo, polyMeshWireMat);
    polySurfaceMesh.visible = false;
    polyWireMesh.visible = false;
    scene.add(polySurfaceMesh);
    scene.add(polyWireMesh);
    let lastPolySig = '';

    // Two-Scan Change Detection Diff Points (Green = Added, Red = Removed)
    const MAX_DIFF_PTS = 1500;
    const diffPosArr = new Float32Array(MAX_DIFF_PTS * 3);
    const diffColArr = new Float32Array(MAX_DIFF_PTS * 3);
    const diffCloudGeo = new THREE.BufferGeometry();
    diffCloudGeo.setAttribute('position', new THREE.BufferAttribute(diffPosArr, 3));
    diffCloudGeo.setAttribute('color', new THREE.BufferAttribute(diffColArr, 3));
    diffCloudGeo.setDrawRange(0, 0);
    const diffCloudMat = new THREE.PointsMaterial({
      size: 0.22,
      map: pointTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    const diffCloudMesh = new THREE.Points(diffCloudGeo, diffCloudMat);
    diffCloudMesh.visible = false;
    scene.add(diffCloudMesh);
    let lastDiffSig = '';

    // 2-Point Distance Measurement Line & Markers
    const measureLineGeo = new THREE.BufferGeometry();
    measureLineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const measureLine = new THREE.Line(
      measureLineGeo,
      new THREE.LineBasicMaterial({ color: 0xfbbf24 })
    );
    measureLine.visible = false;
    scene.add(measureLine);
    const measureMarkerA = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
    );
    const measureMarkerB = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
    );
    measureMarkerA.visible = false;
    measureMarkerB.visible = false;
    scene.add(measureMarkerA);
    scene.add(measureMarkerB);

    const cornerPinsGroup = new THREE.Group();
    cornerPinsGroup.visible = false;
    scene.add(cornerPinsGroup);
    let lastCornerPinsSig = '';

    let measureDistSprite: THREE.Sprite | null = null;
    let lastMeasureDistText = '';

    const sonarWaveRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.0, 64),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    sonarWaveRing.rotation.x = -Math.PI / 2;
    sonarWaveRing.position.set(
      initialWorld.sensorRigPos.x,
      0.04,
      initialWorld.sensorRigPos.z
    );
    scene.add(sonarWaveRing);

    const rigGroup = buildSensorRigGroup();
    rigGroup.position.set(
      initialWorld.sensorRigPos.x,
      initialWorld.sensorRigPos.y,
      initialWorld.sensorRigPos.z
    );
    scene.add(rigGroup);

    const anchorGroup = new THREE.Group();
    scene.add(anchorGroup);
    const anchorVisuals = new Map<
      string,
      { nodeMesh: THREE.Mesh; ringMesh: THREE.Mesh }
    >();

    let interactables: THREE.Object3D[] = [];

    const humanVisuals = new Map<
      string,
      ReturnType<typeof buildHumanGroup> & { trailLine: THREE.Line }
    >();
    const trailsGroup = new THREE.Group();
    scene.add(trailsGroup);

    const emitterVisuals = new Map<
      string,
      ReturnType<typeof buildEmitterGroup>
    >();

    const rebuildInteractables = () => {
      interactables = [];
      for (const h of humanVisuals.values()) interactables.push(h.proxy);
      for (const e of emitterVisuals.values()) interactables.push(e.proxy);
      for (const an of anomalyVisuals.values()) interactables.push(an.proxy);
      for (const it of itemVisuals.values()) interactables.push(it.proxy);
      for (const loc of locationVisuals.values()) interactables.push(loc.proxy);
      for (const wp of wallProxies) interactables.push(wp);
    };
    rebuildInteractables();

    const selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.56, 36),
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.visible = false;
    scene.add(selectionRing);

    if (!isSoftwareGl) {
      try {
        renderer.compile(scene, camera);
      } catch {
        // Continue gracefully on GPUs that reject pre-compilation
      }
    }

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const floorHit = new THREE.Vector3();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (ev: PointerEvent) => {
      downX = ev.clientX;
      downY = ev.clientY;
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 9) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);

      if (mapToolRef.current !== 'navigate' && onFloorActionRef.current) {
        if (raycaster.ray.intersectPlane(groundPlane, floorHit)) {
          const clampedX = Number(Math.max(-8.8, Math.min(8.8, floorHit.x)).toFixed(2));
          const clampedZ = Number(Math.max(-8.8, Math.min(8.8, floorHit.z)).toFixed(2));
          onFloorActionRef.current({ x: clampedX, z: clampedZ });
        }
        return;
      }

      const hits = raycaster.intersectObjects(interactables, false);
      if (hits.length > 0) {
        const data = hits[0].object.userData;
        if (data.selectionKind && data.selectionId) {
          onSelectRef.current({
            kind: data.selectionKind,
            id: data.selectionId,
          });
        }
      } else {
        onSelectRef.current(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      if (webglErrorBannerRef.current) {
        webglErrorBannerRef.current.style.display = 'flex';
      }
    };
    const onContextRestored = () => {
      if (webglErrorBannerRef.current) {
        webglErrorBannerRef.current.style.display = 'none';
      }
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const syncViewportSize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      const aspect = w / h;
      const nextFov = computeRectilinearFov(aspect);
      if (Math.abs(camera.aspect - aspect) > 0.001 || Math.abs(camera.fov - nextFov) > 0.05) {
        camera.aspect = aspect;
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    };

    const resizeObserver = new ResizeObserver(syncViewportSize);
    resizeObserver.observe(container);
    window.addEventListener('orientationchange', syncViewportSize);

    let lastTimeMs = performance.now();
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as Partial<WebGL2RenderingContext> | null;
      if (!gl || typeof gl.fenceSync !== 'function' || typeof gl.getSyncParameter !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE!, 0);
      gl.flush?.();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync?.(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter!(sync, gl.SYNC_STATUS!) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync?.(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const nowMs = performance.now();
      const delta = Math.min(0.1, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
      lastTimeMs = nowMs;
      const world = worldRef.current;
      const curStyle = replicaStyleRef.current;
      const isSimple = curStyle === 'simple';
      const isBlueprint = curStyle === 'blueprint';
      const isDetailed = curStyle === 'detailed';

      if (curStyle !== lastAppliedStyle) {
        lastAppliedStyle = curStyle;
        if (isBlueprint) {
          scene.background = new THREE.Color(0x031126);
          if (scene.fog instanceof THREE.FogExp2) scene.fog.color.set(0x031126);
          floorMeshMat.map = blueprintFloorTex;
          floorMeshMat.roughness = 0.55;
        } else if (isSimple) {
          scene.background = new THREE.Color(0x0d1320);
          if (scene.fog instanceof THREE.FogExp2) scene.fog.color.set(0x0d1320);
          floorMeshMat.map = simpleFloorTex;
          floorMeshMat.roughness = 0.92;
        } else {
          scene.background = new THREE.Color(0x06090f);
          if (scene.fog instanceof THREE.FogExp2) scene.fog.color.set(0x06090f);
          floorMeshMat.map = floorTex;
          floorMeshMat.roughness = 0.78;
        }
        floorMeshMat.needsUpdate = true;
      }

      wallsGroup.visible = showWallsRef.current;
      locationsGroup.visible = !isSimple;
      itemsGroup.visible = !isSimple;
      lidarPointsMesh.visible = !isSimple && showLidarRef.current && world.lidarOverlayEnabled;
      trailsGroup.visible = !isSimple && showTrailsRef.current;

      if (cameraTargetPresetRef.current.active) {
        const targetPos = cameraTargetPresetRef.current.pos;
        const targetLook = cameraTargetPresetRef.current.lookAt;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, targetPos.x, 5.5, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, targetPos.y, 5.5, delta);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, targetPos.z, 5.5, delta);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, targetLook.x, 5.5, delta);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, targetLook.y, 5.5, delta);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, targetLook.z, 5.5, delta);

        if (
          camera.position.distanceTo(targetPos) < 0.05 &&
          controls.target.distanceTo(targetLook) < 0.05
        ) {
          cameraTargetPresetRef.current.active = false;
        }
      }
      controls.update();

      rigGroup.position.set(
        world.sensorRigPos.x,
        world.sensorRigPos.y,
        world.sensorRigPos.z
      );
      rigGroup.rotation.y = -(world.sensorRigYawDeg * Math.PI) / 180;

      // Dynamically sync remote real Mesh anchors (add/update/remove)
      const activeRemoteAnchorIds = new Set<string>();
      for (let i = 0; i < world.anchors.length; i++) {
        const anchor = world.anchors[i];
        if (i === 0) continue; // Local rig uses rigGroup
        activeRemoteAnchorIds.add(anchor.id);
        let vis = anchorVisuals.get(anchor.id);
        if (!vis) {
          const nodeMesh = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.16, 0),
            new THREE.MeshStandardMaterial({
              color: 0x06b6d4,
              emissive: 0x0891b2,
              emissiveIntensity: 0.65,
              roughness: 0.25,
              metalness: 0.8,
            })
          );
          const ringMesh = new THREE.Mesh(
            new THREE.RingGeometry(0.24, 0.3, 24),
            new THREE.MeshBasicMaterial({
              color: 0x06b6d4,
              transparent: true,
              opacity: 0.5,
              side: THREE.DoubleSide,
              depthWrite: false,
            })
          );
          ringMesh.rotation.x = -Math.PI / 2;
          anchorGroup.add(nodeMesh);
          anchorGroup.add(ringMesh);
          vis = { nodeMesh, ringMesh };
          anchorVisuals.set(anchor.id, vis);
        }
        vis.nodeMesh.position.set(anchor.position.x, anchor.position.y, anchor.position.z);
        vis.ringMesh.position.set(anchor.position.x, anchor.position.y, anchor.position.z);
        vis.ringMesh.visible = anchor.online && world.wifiBounceEnabled;
        const pulseScale = 1 + ((world.elapsed * 1.6) % 1) * 1.4;
        vis.ringMesh.scale.set(pulseScale, pulseScale, 1);
        (vis.ringMesh.material as THREE.MeshBasicMaterial).opacity =
          0.55 * (1 - ((world.elapsed * 1.6) % 1));
      }
      for (const [id, vis] of anchorVisuals.entries()) {
        if (!activeRemoteAnchorIds.has(id)) {
          anchorGroup.remove(vis.nodeMesh);
          anchorGroup.remove(vis.ringMesh);
          disposeObjectSubtree(vis.nodeMesh);
          disposeObjectSubtree(vis.ringMesh);
          anchorVisuals.delete(id);
        }
      }

      // Update Sonar Wavefront Ring & Real Point Cloud
      sonarWaveRing.visible = world.sonarPulseActive;
      const r = Math.max(0.25, world.sonarPulseRadius);
      sonarWaveRing.scale.set(r, r, 1);
      sonarWaveRing.position.set(
        world.sonarPulseOrigin.x,
        0.04,
        world.sonarPulseOrigin.z
      );
      (sonarWaveRing.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0.05,
        0.75 * (1 - r / 17)
      );

      if (lidarPointsMesh.visible) {
        const allPts =
          baseWallPts.length > 0
            ? [...baseWallPts, ...world.realPointCloud]
            : world.realPointCloud;
        const count = Math.min(MAX_CLOUD_PTS, allPts.length);
        const posAttr = lidarGeo.getAttribute('position') as THREE.BufferAttribute;
        const colorAttr = lidarGeo.getAttribute('color') as THREE.BufferAttribute;
        const ox = world.sonarPulseOrigin.x;
        const oz = world.sonarPulseOrigin.z;

        for (let i = 0; i < count; i++) {
          const pt = allPts[i];
          posAttr.setXYZ(i, pt.x, pt.y, pt.z);
          const d = Math.hypot(pt.x - ox, pt.z - oz);
          const distToWave = world.sonarPulseActive ? Math.abs(d - r) : 99;
          const waveGlow = distToWave < 1.4 ? 1 - distToWave / 1.4 : pt.intensity * 0.6;
          _colorA.copy(_colorBase).lerp(_colorWave, waveGlow);
          colorAttr.setXYZ(i, _colorA.r, _colorA.g, _colorA.b);
        }
        posAttr.needsUpdate = true;
        colorAttr.needsUpdate = true;
        lidarGeo.setDrawRange(0, count);
      }

      // Sync Orthographic Aerial Floor Texture Overlay
      const safeAerial =
        typeof world.aerialFloorDataUrl === 'string' &&
        /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(
          world.aerialFloorDataUrl
        )
          ? world.aerialFloorDataUrl
          : '';
      if (safeAerial !== lastAerialUrl) {
        lastAerialUrl = safeAerial;
        if (activeAerialTexture) {
          aerialFloorMat.map = null;
          activeAerialTexture.dispose();
          activeAerialTexture = null;
        }
        if (safeAerial) {
          const img = new Image();
          img.onload = () => {
            if (disposed || lastAerialUrl !== safeAerial) return;
            const tex = new THREE.Texture(img);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.needsUpdate = true;
            activeAerialTexture = tex;
            aerialFloorMat.map = tex;
            aerialFloorMat.needsUpdate = true;
          };
          img.src = safeAerial;
        }
      }
      const span = Math.max(6, Math.min(48, world.aerialSpanMeters || 14));
      aerialFloorMesh.scale.set(span, span, 1);
      aerialFloorMat.opacity = isBlueprint ? 0.2 : 0.78;
      aerialFloorMesh.visible = !isSimple && Boolean(safeAerial && activeAerialTexture);

      // Sync RGB Photogrammetry Colored Point Cloud
      const cPts = world.coloredMeshPoints || [];
      colorCloudMesh.visible =
        isDetailed && showLidarRef.current && world.lidarOverlayEnabled && cPts.length > 0;
      const firstPt = cPts[0];
      const firstSig = firstPt
        ? `${firstPt.x}:${firstPt.y}:${firstPt.z}:${cPts[cPts.length - 1]?.x}`
        : '';
      if (cPts.length !== lastColoredCount || firstSig !== lastColoredFirstSig) {
        lastColoredCount = cPts.length;
        lastColoredFirstSig = firstSig;
        const cCount = Math.min(MAX_COLOR_PTS, cPts.length);
        const cPos = colorCloudGeo.getAttribute('position') as THREE.BufferAttribute;
        const cRgb = colorCloudGeo.getAttribute('color') as THREE.BufferAttribute;
        for (let i = 0; i < cCount; i++) {
          const p = cPts[i];
          cPos.setXYZ(i, p.x, p.y, p.z);
          cRgb.setXYZ(i, p.r, p.g, p.b);
        }
        cPos.needsUpdate = true;
        cRgb.needsUpdate = true;
        colorCloudGeo.setDrawRange(0, cCount);
      }

      // Sync Polygonal Surface Mesh
      const wantsPolySurface =
        isDetailed && (showPolyMeshRef.current || cPts.length >= 24) && cPts.length >= 3;
      const wantsPolyWire =
        (isBlueprint && cPts.length >= 6) || (isDetailed && showPolyMeshRef.current && cPts.length >= 3);
      if (wantsPolySurface || wantsPolyWire) {
        const polySig = `${cPts.length}:${firstSig}`;
        if (polySig !== lastPolySig) {
          lastPolySig = polySig;
          const triData = buildSurfaceTrianglesFromPointCloud(cPts);
          polyMeshGeo.dispose();
          polyMeshGeo = new THREE.BufferGeometry();
          polyMeshGeo.setAttribute('position', new THREE.BufferAttribute(triData.positions, 3));
          polyMeshGeo.setAttribute('color', new THREE.BufferAttribute(triData.colors, 3));
          polyMeshGeo.computeVertexNormals();
          polySurfaceMesh.geometry = polyMeshGeo;
          polyWireMesh.geometry = polyMeshGeo;
        }
      }
      polySurfaceMesh.visible = wantsPolySurface;
      polyWireMesh.visible = wantsPolyWire;

      // Sync Two-Scan Comparison Overlay
      const comp = comparisonOverlayRef.current;
      if (comp && (comp.addedPoints.length > 0 || comp.removedPoints.length > 0)) {
        const diffSig = `${comp.addedPoints.length}:${comp.removedPoints.length}:${comp.addedPoints[0]?.x ?? ''}`;
        if (diffSig !== lastDiffSig) {
          lastDiffSig = diffSig;
          const mergedDiff = [...comp.addedPoints, ...comp.removedPoints].slice(0, MAX_DIFF_PTS);
          const dPos = diffCloudGeo.getAttribute('position') as THREE.BufferAttribute;
          const dCol = diffCloudGeo.getAttribute('color') as THREE.BufferAttribute;
          for (let i = 0; i < mergedDiff.length; i++) {
            const p = mergedDiff[i];
            dPos.setXYZ(i, p.x, p.y, p.z);
            dCol.setXYZ(i, p.r, p.g, p.b);
          }
          dPos.needsUpdate = true;
          dCol.needsUpdate = true;
          diffCloudGeo.setDrawRange(0, mergedDiff.length);
        }
        diffCloudMesh.visible = true;
      } else {
        diffCloudMesh.visible = false;
      }

      // Sync 2-point Measure Tool + interactive 3D wall corner snap pins
      const isMeasuring = mapToolRef.current === 'measure_distance';
      cornerPinsGroup.visible = isMeasuring;
      if (isMeasuring) {
        const cornerSig = world.walls
          .map((w) => `${w.start.x},${w.start.z}|${w.end.x},${w.end.z}`)
          .join(';');
        if (cornerSig !== lastCornerPinsSig) {
          lastCornerPinsSig = cornerSig;
          while (cornerPinsGroup.children.length > 0) {
            const ch = cornerPinsGroup.children[0];
            cornerPinsGroup.remove(ch);
            disposeObjectSubtree(ch);
          }
          const corners = computeRoomCornerVertices(world.walls);
          for (const c of corners) {
            const pin = new THREE.Mesh(
              new THREE.SphereGeometry(0.16, 12, 12),
              new THREE.MeshBasicMaterial({
                color: 0x22d3ee,
                transparent: true,
                opacity: 0.9,
              })
            );
            pin.position.set(c.x, 0.14, c.z);
            cornerPinsGroup.add(pin);

            const ring = new THREE.Mesh(
              new THREE.RingGeometry(0.22, 0.29, 20),
              new THREE.MeshBasicMaterial({
                color: 0x10b981,
                transparent: true,
                opacity: 0.72,
                side: THREE.DoubleSide,
                depthWrite: false,
              })
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(c.x, 0.04, c.z);
            cornerPinsGroup.add(ring);

            const badge = createTextBadgeSprite(c.label, '#22d3ee');
            badge.scale.set(0.85, 0.28, 1);
            badge.position.set(c.x, 0.56, c.z);
            cornerPinsGroup.add(badge);
          }
        }
      }

      const mp = measurePointsRef.current;
      if (mp && mp[0]) {
        measureMarkerA.visible = true;
        measureMarkerA.position.set(mp[0].x, mp[0].y + 0.12, mp[0].z);
        if (mp[1]) {
          measureMarkerB.visible = true;
          measureMarkerB.position.set(mp[1].x, mp[1].y + 0.12, mp[1].z);
          const mPos = measureLineGeo.getAttribute('position') as THREE.BufferAttribute;
          mPos.setXYZ(0, mp[0].x, mp[0].y + 0.12, mp[0].z);
          mPos.setXYZ(1, mp[1].x, mp[1].y + 0.12, mp[1].z);
          mPos.needsUpdate = true;
          measureLine.visible = true;

          const distM = Math.hypot(
            mp[1].x - mp[0].x,
            mp[1].y - mp[0].y,
            mp[1].z - mp[0].z
          );
          const distLabel = `${distM.toFixed(2)} m`;
          if (!measureDistSprite || distLabel !== lastMeasureDistText) {
            lastMeasureDistText = distLabel;
            if (measureDistSprite) {
              scene.remove(measureDistSprite);
              disposeObjectSubtree(measureDistSprite);
            }
            measureDistSprite = createTextBadgeSprite(distLabel, '#fbbf24');
            measureDistSprite.scale.set(1.8, 0.44, 1);
            scene.add(measureDistSprite);
          }
          measureDistSprite.visible = true;
          measureDistSprite.position.set(
            (mp[0].x + mp[1].x) * 0.5,
            Math.max(mp[0].y, mp[1].y) + 0.62,
            (mp[0].z + mp[1].z) * 0.5
          );
        } else {
          measureMarkerB.visible = false;
          measureLine.visible = false;
          if (measureDistSprite) measureDistSprite.visible = false;
        }
      } else {
        measureMarkerA.visible = false;
        measureMarkerB.visible = false;
        measureLine.visible = false;
        if (measureDistSprite) measureDistSprite.visible = false;
      }

      let interactablesDirty = false;

      // Dynamically sync scanned/drawn Walls, PBR textures, trims, volumetric wall details & base LiDAR wall points
      const nextWallsSig = `${curStyle}|${world.walls.map((w) => `${w.id}:${w.material}:${w.colorHex ?? ''}:${w.textureKind ?? ''}:${w.details?.length ?? 0}`).join('|')}`;
      if (nextWallsSig !== lastWallsSignature) {
        lastWallsSignature = nextWallsSig;
        while (wallsGroup.children.length > 0) {
          const child = wallsGroup.children[0];
          wallsGroup.remove(child);
          disposeObjectSubtree(child, false);
        }
        wallProxies = populateWallsGroup(
          wallsGroup,
          world.walls,
          curStyle,
          wallTexCache,
          textureBank,
          isSoftwareGl
        );
        baseWallPts =
          world.walls.length > 0 ? generateLidarRoomPointCloud(world.walls, 90) : [];
        interactablesDirty = true;
      }

      // Pending wall start anchor pin
      if (pendingWallStartRef.current) {
        pendingWallMarker.visible = true;
        pendingWallMarker.position.set(
          pendingWallStartRef.current.x,
          0.225,
          pendingWallStartRef.current.z
        );
      } else {
        pendingWallMarker.visible = false;
      }

      // Dynamically sync Location Zones (textured PBR floors & ceilings)
      const activeLocIds = new Set<string>();
      for (const loc of world.locations) {
        activeLocIds.add(loc.id);
        const sc = loc.surfaceColors;
        const scSig = sc
          ? `${sc.floorHex}:${sc.ceilingHex}:${sc.floorMaterial ?? ''}:${sc.wallHeight}:${sc.minX}:${sc.maxX}:${sc.minZ}:${sc.maxZ}`
          : '';
        const sig = `${curStyle}:${loc.name}:${loc.center.x}:${loc.center.z}:${loc.radiusMeters}:${loc.colorHex}:${scSig}`;
        const existing = locationVisuals.get(loc.id);
        if (!existing || existing.sig !== sig) {
          if (existing) {
            locationsGroup.remove(existing.group);
            disposeObjectSubtree(existing.group);
          }
          const built = buildLocationZoneGroup(loc, curStyle, textureBank);
          locationsGroup.add(built.group);
          locationVisuals.set(loc.id, { ...built, sig });
          interactablesDirty = true;
        }
      }
      for (const [id, vis] of locationVisuals.entries()) {
        if (!activeLocIds.has(id)) {
          locationsGroup.remove(vis.group);
          disposeObjectSubtree(vis.group);
          locationVisuals.delete(id);
          interactablesDirty = true;
        }
      }

      // Dynamically sync Defined Map Items (composite volumetric PBR furniture)
      const activeItemIds = new Set<string>();
      for (const item of world.definedItems) {
        activeItemIds.add(item.id);
        const sig = `${curStyle}:${item.name}:${item.category}:${item.position.x}:${item.position.y}:${item.position.z}:${item.widthM ?? ''}:${item.depthM ?? ''}:${item.heightM ?? ''}:${item.rotationDeg ?? ''}:${item.primaryColorHex ?? ''}:${item.secondaryColorHex ?? ''}:${item.materialHint ?? ''}`;
        const existing = itemVisuals.get(item.id);
        if (!existing || existing.sig !== sig) {
          if (existing) {
            itemsGroup.remove(existing.group);
            disposeObjectSubtree(existing.group);
          }
          const built = buildDefinedItemGroup(item, curStyle, textureBank, shadowTex, isSoftwareGl);
          itemsGroup.add(built.group);
          itemVisuals.set(item.id, { ...built, sig });
          interactablesDirty = true;
        }
      }
      for (const [id, vis] of itemVisuals.entries()) {
        if (!activeItemIds.has(id)) {
          itemsGroup.remove(vis.group);
          disposeObjectSubtree(vis.group);
          itemVisuals.delete(id);
          interactablesDirty = true;
        }
      }

      // Dynamically sync 3D Spatial Anomalies
      const activeAnomalyIds = new Set<string>();
      for (const an of world.anomalies || []) {
        activeAnomalyIds.add(an.id);
        const sig = `${an.title}:${an.severity}:${an.position.x}:${an.position.y}:${an.position.z}`;
        let existing = anomalyVisuals.get(an.id);
        if (!existing || existing.sig !== sig) {
          if (existing) {
            anomaliesGroup.remove(existing.group);
            disposeObjectSubtree(existing.group);
          }
          const built = buildAnomalyGroup(an);
          anomaliesGroup.add(built.group);
          existing = { ...built, sig };
          anomalyVisuals.set(an.id, existing);
          interactablesDirty = true;
        }
        existing.beacon.rotation.y += delta * 1.8;
        const aScale = 1 + Math.sin(world.elapsed * 4.2) * 0.18;
        existing.ring.scale.set(aScale, aScale, 1);
      }
      for (const [id, vis] of anomalyVisuals.entries()) {
        if (!activeAnomalyIds.has(id)) {
          anomaliesGroup.remove(vis.group);
          disposeObjectSubtree(vis.group);
          anomalyVisuals.delete(id);
          interactablesDirty = true;
        }
      }

      // Dynamically sync Real Human/Motion/Echo Silhouettes
      const activeHumanIds = new Set<string>();
      for (const hum of world.humans) {
        activeHumanIds.add(hum.id);
        let vis = humanVisuals.get(hum.id);
        if (!vis) {
          const built = buildHumanGroup(hum, shadowTex);
          scene.add(built.group);
          const trailGeo = new THREE.BufferGeometry();
          trailGeo.setAttribute(
            'position',
            new THREE.BufferAttribute(new Float32Array(28 * 3), 3)
          );
          trailGeo.setDrawRange(0, 0);
          const trailLine = new THREE.Line(
            trailGeo,
            new THREE.LineBasicMaterial({
              color: hum.behindWall ? 0x10b981 : 0x22d3ee,
              transparent: true,
              opacity: 0.65,
            })
          );
          trailsGroup.add(trailLine);
          vis = { ...built, trailLine };
          humanVisuals.set(hum.id, vis);
          interactablesDirty = true;
        }

        vis.group.position.x = THREE.MathUtils.damp(
          vis.group.position.x,
          hum.position.x,
          12,
          delta
        );
        vis.group.position.z = THREE.MathUtils.damp(
          vis.group.position.z,
          hum.position.z,
          12,
          delta
        );

        if (hum.speedMps > 0.08) {
          const swing = Math.sin(world.elapsed * 6.5) * 0.36;
          vis.leftLeg.rotation.x = swing;
          vis.rightLeg.rotation.x = -swing;
          vis.leftArm.rotation.x = -swing * 0.7;
          vis.rightArm.rotation.x = swing * 0.7;
        } else {
          vis.leftLeg.rotation.x = 0;
          vis.rightLeg.rotation.x = 0;
          vis.leftArm.rotation.x = 0;
          vis.rightArm.rotation.x = 0;
        }

        const breath = 1 + Math.sin(world.elapsed * Math.PI * 2 * hum.breathingHz) * 0.14;
        vis.sonarRing.scale.set(breath, breath, 1);

        const posAttr = vis.trailLine.geometry.getAttribute(
          'position'
        ) as THREE.BufferAttribute;
        const tCount = Math.min(28, hum.trail.length);
        for (let i = 0; i < tCount; i++) {
          posAttr.setXYZ(i, hum.trail[i].x, 0.04, hum.trail[i].z);
        }
        posAttr.needsUpdate = true;
        vis.trailLine.geometry.setDrawRange(0, tCount);
      }

      for (const [id, vis] of humanVisuals.entries()) {
        if (!activeHumanIds.has(id)) {
          scene.remove(vis.group);
          trailsGroup.remove(vis.trailLine);
          disposeObjectSubtree(vis.group);
          vis.trailLine.geometry.dispose();
          (vis.trailLine.material as THREE.Material).dispose();
          humanVisuals.delete(id);
          interactablesDirty = true;
        }
      }

      // Dynamically sync Real Emitters (BLE, Wi-Fi, EMF, IR, Mesh Peers)
      const activeEmitterIds = new Set<string>();
      for (const em of world.emitters) {
        activeEmitterIds.add(em.id);
        let vis = emitterVisuals.get(em.id);
        if (!vis) {
          vis = buildEmitterGroup(em);
          scene.add(vis.group);
          emitterVisuals.set(em.id, vis);
          interactablesDirty = true;
        }

        const isLost = em.status === 'lost';
        vis.headGroup.visible = !isLost;
        vis.stalkLine.visible = !isLost;
        const ex = em.estimatedPosition.x;
        const ey = Math.max(0.12, em.estimatedPosition.y);
        const ez = em.estimatedPosition.z;

        vis.headGroup.position.x = THREE.MathUtils.damp(vis.headGroup.position.x, ex, 10, delta);
        vis.headGroup.position.y = THREE.MathUtils.damp(vis.headGroup.position.y, ey, 10, delta);
        vis.headGroup.position.z = THREE.MathUtils.damp(vis.headGroup.position.z, ez, 10, delta);
        vis.headGroup.rotation.y += delta * 0.65;

        vis.stalkLine.scale.y = vis.headGroup.position.y;
        vis.stalkLine.position.set(
          vis.headGroup.position.x,
          vis.headGroup.position.y * 0.5,
          vis.headGroup.position.z
        );
        vis.baseFoot.position.set(
          vis.headGroup.position.x,
          0.02,
          vis.headGroup.position.z
        );

        const haloScale = 1 + Math.sin(world.elapsed * 3.2) * 0.16;
        vis.haloRing.scale.set(haloScale, haloScale, 1);
      }

      for (const [id, vis] of emitterVisuals.entries()) {
        if (!activeEmitterIds.has(id)) {
          scene.remove(vis.group);
          disposeObjectSubtree(vis.group);
          emitterVisuals.delete(id);
          interactablesDirty = true;
        }
      }

      if (interactablesDirty) {
        rebuildInteractables();
      }

      // Selection Reticle
      let selPos: THREE.Vector3 | null = null;
      if (selectedRef.current?.kind === 'human') {
        const vis = humanVisuals.get(selectedRef.current.id);
        if (vis) {
          _vec3A.set(vis.group.position.x, 0.05, vis.group.position.z);
          selPos = _vec3A;
        }
      } else if (selectedRef.current?.kind === 'emitter') {
        const vis = emitterVisuals.get(selectedRef.current.id);
        if (vis) {
          _vec3B.set(vis.headGroup.position.x, 0.06, vis.headGroup.position.z);
          selPos = _vec3B;
        }
      } else if (selectedRef.current?.kind === 'item') {
        const vis = itemVisuals.get(selectedRef.current.id);
        if (vis) {
          _vec3A.set(vis.group.position.x, 0.05, vis.group.position.z);
          selPos = _vec3A;
        }
      } else if (selectedRef.current?.kind === 'location') {
        const vis = locationVisuals.get(selectedRef.current.id);
        if (vis) {
          _vec3A.set(vis.group.position.x, 0.05, vis.group.position.z);
          selPos = _vec3A;
        }
      } else if (selectedRef.current?.kind === 'anomaly') {
        const vis = anomalyVisuals.get(selectedRef.current.id);
        if (vis) {
          _vec3A.set(vis.group.position.x, 0.06, vis.group.position.z);
          selPos = _vec3A;
        }
      }

      if (selPos) {
        selectionRing.visible = true;
        selectionRing.position.copy(selPos);
        selectionRing.rotation.z = world.elapsed * 1.4;
      } else {
        selectionRing.visible = false;
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('orientationchange', syncViewportSize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      floorTex.dispose();
      blueprintFloorTex.dispose();
      simpleFloorTex.dispose();
      wallTexCache.concrete.dispose();
      wallTexCache.drywall.dispose();
      wallTexCache.glass.dispose();
      shadowTex.dispose();
      pointTex.dispose();
      if (envTex) envTex.dispose();
      lidarGeo.dispose();
      lidarMat.dispose();
      colorCloudGeo.dispose();
      colorCloudMat.dispose();
      polyMeshGeo.dispose();
      polyMeshMat.dispose();
      polyMeshWireMat.dispose();
      diffCloudGeo.dispose();
      diffCloudMat.dispose();
      measureLineGeo.dispose();
      (measureLine.material as THREE.Material).dispose();
      measureMarkerA.geometry.dispose();
      (measureMarkerA.material as THREE.Material).dispose();
      measureMarkerB.geometry.dispose();
      (measureMarkerB.material as THREE.Material).dispose();
      disposeObjectSubtree(cornerPinsGroup);
      if (measureDistSprite) disposeObjectSubtree(measureDistSprite);
      aerialFloorMesh.geometry.dispose();
      aerialFloorMat.dispose();
      if (activeAerialTexture) activeAerialTexture.dispose();
      disposeObjectSubtree(wallsGroup, false);
      textureBank.dispose();
      for (const vis of locationVisuals.values()) {
        disposeObjectSubtree(vis.group);
      }
      for (const vis of itemVisuals.values()) {
        disposeObjectSubtree(vis.group);
      }
      for (const vis of anomalyVisuals.values()) {
        disposeObjectSubtree(vis.group);
      }
      for (const vis of humanVisuals.values()) {
        disposeObjectSubtree(vis.group);
        vis.trailLine.geometry.dispose();
        (vis.trailLine.material as THREE.Material).dispose();
      }
      for (const vis of emitterVisuals.values()) {
        disposeObjectSubtree(vis.group);
      }
      for (const vis of anchorVisuals.values()) {
        disposeObjectSubtree(vis.nodeMesh);
        disposeObjectSubtree(vis.ringMesh);
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [worldRef]);

  return (
    <div className="relative w-full h-full">
      <div
        ref={mountRef}
        data-testid="spatial-3d-canvas"
        className="w-full h-full cursor-crosshair select-none touch-none"
        aria-label="Mapa tridimensional interactivo con malla real de sensores, sonar y emisores"
      />
      <div
        ref={webglErrorBannerRef}
        style={{ display: 'none' }}
        className="absolute inset-0 bg-[#06090F] flex-col items-center justify-center p-6 text-center gap-3 z-20"
      >
        <p className="text-sm font-semibold text-slate-100">
          Visor 3D WebGL no disponible en este dispositivo o navegador.
        </p>
        <p className="text-xs text-slate-400 max-w-md">
          Puedes usar el modo Radar Polar 2D en tiempo real para detectar ecos, emisores Wi-Fi, Bluetooth e infrarrojo sin aceleración 3D.
        </p>
        {onFallbackToRadar && (
          <button
            type="button"
            onClick={onFallbackToRadar}
            className="px-4 py-2 rounded-md bg-cyan-500 text-slate-950 text-xs font-bold"
          >
            Abrir Radar Polar 2D
          </button>
        )}
      </div>
    </div>
  );
}
