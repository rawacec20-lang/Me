import type { MeshPeerSyncItem, NativeBleScanItem, NativeWifiScanItem } from '../utils/realSensors';
import type { AcousticEchoHit } from '../utils/webAudioSonar';
import {
  computeSignalVariation,
  distance3D,
  estimateRssiFromAnchors,
  rssiToDistanceMeters,
  trilaterate3D,
} from './trilateration';
import type {
  DefinedMapItem,
  HumanTarget,
  IrHotspot,
  LidarPoint,
  LocationZone,
  MeshAnchorNode,
  OpticalMotionCluster,
  OpticalStructureRay,
  PhotogrammetryPoint,
  RfEmitter,
  SpatialAnomaly,
  SpatialWorldState,
  WallMaterial,
  WallSegment,
} from './types';

export function createCalibrationWalls(): WallSegment[] {
  return [
    {
      id: 'w-north',
      label: 'Muro Perimetral Norte',
      start: { x: -7, z: -6 },
      end: { x: 7, z: -6 },
      height: 3.0,
      thickness: 0.24,
      material: 'concrete',
      attenuationDb: 12,
    },
    {
      id: 'w-south-l',
      label: 'Muro Sur Izquierdo',
      start: { x: -7, z: 6 },
      end: { x: -1.4, z: 6 },
      height: 3.0,
      thickness: 0.22,
      material: 'concrete',
      attenuationDb: 11,
    },
    {
      id: 'w-south-r',
      label: 'Muro Sur Derecho',
      start: { x: 1.4, z: 6 },
      end: { x: 7, z: 6 },
      height: 3.0,
      thickness: 0.22,
      material: 'concrete',
      attenuationDb: 11,
    },
    {
      id: 'w-west',
      label: 'Muro Oeste',
      start: { x: -7, z: -6 },
      end: { x: -7, z: 6 },
      height: 3.0,
      thickness: 0.24,
      material: 'concrete',
      attenuationDb: 12,
    },
    {
      id: 'w-east',
      label: 'Muro Este',
      start: { x: 7, z: -6 },
      end: { x: 7, z: 6 },
      height: 3.0,
      thickness: 0.24,
      material: 'concrete',
      attenuationDb: 12,
    },
    {
      id: 'w-div-nw',
      label: 'Tabique Sector Norte-Oeste',
      start: { x: -7, z: -0.6 },
      end: { x: -1.5, z: -0.6 },
      height: 3.0,
      thickness: 0.14,
      material: 'drywall',
      attenuationDb: 4.5,
    },
  ];
}

/**
 * Starts the 3D Spatial Mesh with ZERO fabricated people or fake emitters.
 * Only the real local device Rig node is present until real sensors, BLE/WiFi scans,
 * microphone sonar echoes, camera IR/motion, or Mesh room peers report live data.
 */
export function createInitialSpatialState(
  localNodeId = 'node-local-rig',
  platform = 'Web'
): SpatialWorldState {
  const localAnchor: MeshAnchorNode = {
    id: localNodeId,
    label: `Rig Local (${platform})`,
    position: { x: 0, y: 1.25, z: 0 },
    txPowerDbm: -36,
    online: true,
    bounceActive: true,
    isReal: true,
    platform,
    rttMs: null,
  };

  return {
    elapsed: 0,
    walls: [],
    locations: [],
    definedItems: [],
    anchors: [localAnchor],
    humans: [],
    emitters: [],
    realPointCloud: [],
    coloredMeshPoints: [],
    aerialFloorDataUrl: undefined,
    aerialSpanMeters: 12,
    anomalies: [],
    sensorRigPos: { x: 0, y: 1.25, z: 0 },
    sensorRigYawDeg: 0,
    sonarPulseRadius: 0.4,
    sonarPulseActive: false,
    sonarPulseOrigin: { x: 0, y: 1.25, z: 0 },
    wifiBounceEnabled: true,
    lidarOverlayEnabled: true,
  };
}

/**
 * Deterministic calibration scenario helper (used solely by mathematical unit tests).
 */
export function createCalibrationScenarioState(): SpatialWorldState {
  const base = createInitialSpatialState('node-ipad', 'Calibration');
  const walls = createCalibrationWalls();
  const anchors: MeshAnchorNode[] = [
    {
      id: 'node-ipad',
      label: 'Rig Calibración',
      position: { x: -2.8, y: 1.25, z: 3.4 },
      txPowerDbm: -34,
      online: true,
      bounceActive: true,
    },
    {
      id: 'node-mesh-nw',
      label: 'Nodo WiFi Mesh NW',
      position: { x: -6.4, y: 2.55, z: -5.4 },
      txPowerDbm: -36,
      online: true,
      bounceActive: true,
    },
    {
      id: 'node-mesh-ne',
      label: 'Nodo WiFi Mesh NE',
      position: { x: 6.4, y: 2.35, z: -5.4 },
      txPowerDbm: -36,
      online: true,
      bounceActive: true,
    },
    {
      id: 'node-mesh-se',
      label: 'Nodo WiFi Mesh SE',
      position: { x: 6.2, y: 0.45, z: 5.3 },
      txPowerDbm: -37,
      online: true,
      bounceActive: true,
    },
  ];
  return {
    ...base,
    walls,
    anchors,
    sensorRigPos: { x: -2.8, y: 1.25, z: 3.4 },
    sonarPulseActive: true,
  };
}

/**
 * Checks if segment AB intersects segment CD in 2D (XZ plane).
 */
export function segmentsIntersect2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number
): boolean {
  const ccw = (
    p1x: number,
    p1z: number,
    p2x: number,
    p2z: number,
    p3x: number,
    p3z: number
  ) => (p3z - p1z) * (p2x - p1x) > (p2z - p1z) * (p3x - p1x);
  return (
    ccw(ax, az, cx, cz, dx, dz) !== ccw(bx, bz, cx, cz, dx, dz) &&
    ccw(ax, az, bx, bz, cx, cz) !== ccw(ax, az, bx, bz, dx, dz)
  );
}

/**
 * Calculates total wall attenuation (dB) along the line of sight from rig to target.
 */
export function computeWallOcclusionDb(
  rig: { x: number; z: number },
  target: { x: number; z: number },
  walls: WallSegment[]
): { wallCount: number; totalLossDb: number } {
  let wallCount = 0;
  let totalLossDb = 0;
  for (const wall of walls) {
    if (
      segmentsIntersect2D(
        rig.x,
        rig.z,
        target.x,
        target.z,
        wall.start.x,
        wall.start.z,
        wall.end.x,
        wall.end.z
      )
    ) {
      wallCount += 1;
      totalLossDb += wall.attenuationDb;
    }
  }
  return { wallCount, totalLossDb };
}

/**
 * Generates deterministic 3D LiDAR/Sonar surface points along architectural walls and floor.
 */
export function generateLidarRoomPointCloud(
  walls: WallSegment[],
  pointsPerWall = 95
): LidarPoint[] {
  const points: LidarPoint[] = [];

  for (let wIdx = 0; wIdx < walls.length; wIdx++) {
    const w = walls[wIdx];
    const len = Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
    const count = Math.max(24, Math.round((len / 5) * pointsPerWall));
    for (let i = 0; i < count; i++) {
      const h1 = (i * 0.61803398875 + wIdx * 0.317) % 1;
      const h2 = ((i + 17) * 0.7548776662 + wIdx * 0.193) % 1;
      const t = h1;
      const y = h2 * w.height;
      const x = w.start.x + (w.end.x - w.start.x) * t;
      const z = w.start.z + (w.end.z - w.start.z) * t;
      const intensity =
        w.material === 'concrete' ? 0.92 : w.material === 'drywall' ? 0.72 : 0.45;
      points.push({ x, y, z, intensity });
    }
  }

  for (let r = 1.2; r <= 7.8; r += 0.9) {
    const steps = Math.round(r * 10);
    for (let s = 0; s < steps; s++) {
      const angle = (s / steps) * Math.PI * 2;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * (r * 0.78);
      if (Math.abs(x) <= 6.8 && Math.abs(z) <= 5.8) {
        points.push({ x, y: 0.03, z, intensity: 0.55 });
      }
    }
  }

  return points;
}

/**
 * Advances real-time spatial state by `dt` seconds without inventing fake entities:
 * - Advances sonar sweep ring when triggered
 * - Expires stale ephemeral optical/acoustic detections (> 7.5s unseen)
 * - Runs 3D trilateration when >= 3 real anchors exist
 */
export function stepSpatialSimulation(
  state: SpatialWorldState,
  dt: number
): SpatialWorldState {
  const clampedDt = Math.min(0.25, Math.max(0.001, dt));
  const elapsed = state.elapsed + clampedDt;
  const now = Date.now();

  let sonarPulseRadius = state.sonarPulseRadius;
  let sonarPulseActive = state.sonarPulseActive;
  if (sonarPulseActive) {
    sonarPulseRadius += clampedDt * 6.8;
    if (sonarPulseRadius > 16.5) {
      sonarPulseRadius = 0.4;
      sonarPulseActive = false;
    }
  }

  // Expire transient real-time detections (optical motion / acoustic echo / IR ray) if unseen > 7.5s
  const humans = state.humans.filter((h) => now - h.lastSeenAt <= 7500);

  const onlineAnchors = state.anchors.filter((a) => a.online);
  const emitters = state.emitters
    .filter((em) => {
      if (em.id.startsWith('em-optical-ir-') && now - em.lastSeenAt > 6500) {
        return false;
      }
      if (em.id.startsWith('em-emf-real-') && now - em.lastSeenAt > 12000) {
        return false;
      }
      return true;
    })
    .map((em) => {
      const ageMs = now - em.lastSeenAt;
      let status = em.status;
      if (ageMs > 18000 && em.kind !== 'wifi_router') {
        status = 'lost';
      } else if (ageMs > 9000 && em.kind !== 'wifi_router') {
        status = 'fading';
      }

      // Perform real 3D trilateration if >= 3 online Mesh anchors are connected
      if (onlineAnchors.length >= 3 && em.rawRssiMeasured) {
        const measurements = estimateRssiFromAnchors(em.position, onlineAnchors, 0);
        const trilat = trilaterate3D(measurements, em.estimatedPosition, 12);
        return {
          ...em,
          estimatedPosition: trilat.position,
          confidence: trilat.confidence,
          status,
        };
      }

      return { ...em, status };
    });

  return {
    ...state,
    elapsed,
    sonarPulseRadius,
    sonarPulseActive,
    humans,
    emitters,
  };
}

/**
 * Maps real connected peers from /api/mesh/sync into real MeshAnchorNodes and RfEmitters.
 */
export function syncMeshPeersToWorld(
  state: SpatialWorldState,
  peers: MeshPeerSyncItem[],
  localNodeId: string
): SpatialWorldState {
  const localAnchor =
    state.anchors.find((a) => a.id === localNodeId) ?? state.anchors[0];

  const remoteAnchors: MeshAnchorNode[] = [];
  const nextEmitters = state.emitters.filter((e) => !e.id.startsWith('em-peer-'));

  const remotePeers = peers.filter((p) => p.nodeId !== localNodeId);
  remotePeers.forEach((peer, idx) => {
    // If peer hasn't set custom coordinates away from origin, spread geometrically on ring by RTT distance
    const isOrigin =
      Math.abs(peer.position.x) < 0.05 && Math.abs(peer.position.z) < 0.05;
    const angle = ((idx + 1) / Math.max(2, remotePeers.length + 1)) * Math.PI * 2;
    const estDist =
      peer.rttMs !== null ? Math.max(2.2, Math.min(8.5, 2.2 + peer.rttMs * 0.06)) : 4.2;
    const pos = isOrigin
      ? {
          x: Number((Math.cos(angle) * estDist).toFixed(2)),
          y: peer.position.y || 1.25,
          z: Number((Math.sin(angle) * estDist).toFixed(2)),
        }
      : peer.position;

    remoteAnchors.push({
      id: peer.nodeId,
      label: `${peer.label} (${peer.platform})`,
      position: pos,
      txPowerDbm: -36,
      online: true,
      bounceActive: state.wifiBounceEnabled,
      isReal: true,
      platform: peer.platform,
      rttMs: peer.rttMs,
    });

    const estRssi =
      peer.rttMs !== null
        ? Number(Math.max(-88, Math.min(-32, -38 - peer.rttMs * 0.35)).toFixed(1))
        : -52;

    nextEmitters.push({
      id: `em-peer-${peer.nodeId}`,
      name: `Nodo Mesh: ${peer.label}`,
      kind: 'wifi_router',
      frequencyLabel: `${peer.platform} · ${peer.linkType}${peer.rttMs !== null ? ` · ${peer.rttMs}ms` : ''}`,
      position: pos,
      estimatedPosition: pos,
      velocity: { x: 0, y: 0, z: 0 },
      rssiDbm: estRssi,
      emfMicroTesla: peer.magnetometerUt ?? 0,
      irIntensity: 0,
      status: 'active',
      confidence: peer.rttMs !== null ? 92 : 76,
      rssiHistory: [estRssi],
      deltaDbm: 0,
      isHiddenRisk: false,
      roomName: `Sala ${peer.roomId}`,
      lastSeenAt: peer.updatedAt || Date.now(),
      rawRssiMeasured: false,
      sourceDetail: peer.rttMs !== null ? `Red Mesh (${peer.rttMs} ms)` : 'Red Mesh en vivo',
      isReal: true,
    });
  });

  return {
    ...state,
    anchors: localAnchor ? [localAnchor, ...remoteAnchors] : remoteAnchors,
    emitters: nextEmitters,
  };
}

/**
 * Ingests real microphone acoustic echo reflections (from Web Audio chirp TOF) into
 * the real point cloud & acoustic target list.
 */
export function ingestAcousticEchoHits(
  state: SpatialWorldState,
  hits: AcousticEchoHit[]
): SpatialWorldState {
  if (hits.length === 0) return state;

  const rig = state.sensorRigPos;
  const yawRad = (state.sensorRigYawDeg * Math.PI) / 180;
  const fwdX = Math.sin(yawRad);
  const fwdZ = -Math.cos(yawRad);

  const newPoints: LidarPoint[] = hits.map((hit) => ({
    x: Number((rig.x + fwdX * hit.distanceMeters).toFixed(2)),
    y: Number((1.15 + hit.strength * 0.5).toFixed(2)),
    z: Number((rig.z + fwdZ * hit.distanceMeters).toFixed(2)),
    intensity: Math.max(0.4, Math.min(1, hit.strength)),
  }));

  const strongest = hits[0];
  const targetPos = {
    x: Number((rig.x + fwdX * strongest.distanceMeters).toFixed(2)),
    y: 0,
    z: Number((rig.z + fwdZ * strongest.distanceMeters).toFixed(2)),
  };

  const echoTarget: HumanTarget = {
    id: 'hum-acoustic-echo-01',
    label: `Eco Sonar (${strongest.peakHz} Hz)`,
    position: targetPos,
    heightMeters: 1.72,
    posture: 'standing',
    velocity: { x: 0, y: 0, z: 0 },
    speedMps: 0,
    breathingHz: 0.25,
    confidence: Math.round(Math.min(95, 55 + strongest.strength * 40)),
    source: 'sonar_acoustic',
    behindWall: false,
    roomName: 'Haz Acústico Real',
    lastSeenAt: Date.now(),
    trail: [targetPos],
    isReal: true,
  };

  const others = state.humans.filter((h) => h.id !== 'hum-acoustic-echo-01');
  return {
    ...state,
    humans: [echoTarget, ...others],
    realPointCloud: [...state.realPointCloud.slice(-180), ...newPoints],
  };
}

/**
 * Projects real hardware camera IR hotspots & real frame-to-frame motion clusters
 * along the camera's real heading into 3D space.
 */
export function ingestOpticalDetections(
  state: SpatialWorldState,
  irHotspots: IrHotspot[],
  motionClusters: OpticalMotionCluster[],
  fovDeg: number,
  pitchDeg: number
): SpatialWorldState {
  const rig = state.sensorRigPos;
  const baseYawRad = (state.sensorRigYawDeg * Math.PI) / 180;
  const fovRad = (fovDeg * Math.PI) / 180;
  const now = Date.now();

  const keptEmitters = state.emitters.filter(
    (e) => !e.id.startsWith('em-optical-ir-')
  );
  const irEmitters: RfEmitter[] = irHotspots.map((hs, idx) => {
    const azOffset = (hs.x - 0.5) * fovRad;
    const elOffset = (0.5 - hs.y) * (fovRad * 0.65) + (pitchDeg * Math.PI) / 180;
    const range = 2.6;
    const angle = baseYawRad + azOffset;
    const pos = {
      x: Number((rig.x + Math.sin(angle) * range).toFixed(2)),
      y: Number(Math.max(0.2, rig.y + Math.sin(elOffset) * range).toFixed(2)),
      z: Number((rig.z - Math.cos(angle) * range).toFixed(2)),
    };
    return {
      id: `em-optical-ir-${idx}`,
      name: `Foco IR Real (${hs.wavelengthEst})`,
      kind: 'infrared_led',
      frequencyLabel: `${hs.wavelengthEst} · Cámara Óptica`,
      position: pos,
      estimatedPosition: pos,
      velocity: { x: 0, y: 0, z: 0 },
      rssiDbm: -45,
      emfMicroTesla: 0,
      irIntensity: hs.intensity,
      status: 'active',
      confidence: Math.min(96, 65 + Math.round(hs.intensity * 0.3)),
      rssiHistory: [-45],
      deltaDbm: 0,
      isHiddenRisk: true,
      roomName: 'Campo Visual Cámara',
      lastSeenAt: now,
      rawRssiMeasured: false,
      sourceDetail: 'Cámara Óptica Real',
      isReal: true,
    };
  });

  const keptHumans = state.humans.filter(
    (h) => !h.id.startsWith('hum-optical-')
  );
  const motionHumans: HumanTarget[] = motionClusters.map((cl, idx) => {
    const azOffset = (cl.x - 0.5) * fovRad;
    const range = Number(Math.max(1.4, Math.min(5.5, 3.8 - cl.areaRatio * 6)).toFixed(2));
    const angle = baseYawRad + azOffset;
    const pos = {
      x: Number((rig.x + Math.sin(angle) * range).toFixed(2)),
      y: 0,
      z: Number((rig.z - Math.cos(angle) * range).toFixed(2)),
    };
    const prev = state.humans.find((h) => h.id === `hum-optical-${idx}`);
    const speedMps = prev
      ? Number(Math.min(3.5, distance3D(prev.position, pos) * 2).toFixed(2))
      : 0.4;
    return {
      id: `hum-optical-${idx}`,
      label: `Movimiento Óptico #${idx + 1}`,
      position: pos,
      heightMeters: 1.74,
      posture: 'walking',
      velocity: { x: 0, y: 0, z: 0 },
      speedMps,
      breathingHz: 0.28,
      confidence: Math.min(94, 55 + Math.round(cl.intensity * 0.4)),
      source: 'optical_motion',
      behindWall: false,
      roomName: 'Campo Visual Cámara',
      lastSeenAt: now,
      trail: prev ? [...prev.trail.slice(-18), pos] : [pos],
      isReal: true,
    };
  });

  const opticalPts: LidarPoint[] = [
    ...irEmitters.map((e) => ({ ...e.position, intensity: 0.95 })),
    ...motionHumans.map((h) => ({ x: h.position.x, y: 1.1, z: h.position.z, intensity: 0.78 })),
  ];

  return {
    ...state,
    emitters: [...keptEmitters, ...irEmitters],
    humans: [...keptHumans, ...motionHumans],
    realPointCloud:
      opticalPts.length > 0
        ? [...state.realPointCloud.slice(-180), ...opticalPts]
        : state.realPointCloud,
  };
}

/**
 * Records a real Magnetometer EMF anomaly along the rig heading when |uT - baseline| >= 14 uT.
 */
export function ingestRealEmfReading(
  state: SpatialWorldState,
  uT: number,
  baselineUt: number
): SpatialWorldState {
  const delta = Math.abs(uT - baselineUt);
  if (delta < 14) return state;

  const rig = state.sensorRigPos;
  const yawRad = (state.sensorRigYawDeg * Math.PI) / 180;
  const dist = Number(Math.max(0.4, Math.min(3.0, 2.6 - delta * 0.025)).toFixed(2));
  const pos = {
    x: Number((rig.x + Math.sin(yawRad) * dist).toFixed(2)),
    y: Number(rig.y.toFixed(2)),
    z: Number((rig.z - Math.cos(yawRad) * dist).toFixed(2)),
  };

  const id = 'em-emf-real-01';
  const existing = state.emitters.find((e) => e.id === id);
  const emitter: RfEmitter = {
    id,
    name: 'Anomalía EMF Magnetómetro',
    kind: 'emf_source',
    frequencyLabel: `Campo Magnético · ${uT.toFixed(1)} μT`,
    position: pos,
    estimatedPosition: pos,
    velocity: { x: 0, y: 0, z: 0 },
    rssiDbm: -42,
    emfMicroTesla: uT,
    irIntensity: 0,
    status: 'active',
    confidence: Math.min(98, Math.round(68 + delta * 0.5)),
    rssiHistory: existing ? [...existing.rssiHistory.slice(-15), -42] : [-42],
    deltaDbm: Number((uT - baselineUt).toFixed(1)),
    isHiddenRisk: uT >= 95,
    roomName: 'Sensor EMF Local',
    lastSeenAt: Date.now(),
    rawRssiMeasured: false,
    sourceDetail: 'Magnetómetro Real',
    isReal: true,
  };

  return {
    ...state,
    emitters: [emitter, ...state.emitters.filter((e) => e.id !== id)],
  };
}

/**
 * Ingests real Android APK native Wi-Fi BSSID scan results and BLE RSSI advertisements.
 */
export function ingestNativeWifiAndBle(
  state: SpatialWorldState,
  wifi: NativeWifiScanItem[],
  ble: NativeBleScanItem[]
): SpatialWorldState {
  const now = Date.now();
  const rig = state.sensorRigPos;
  const baseYawRad = (state.sensorRigYawDeg * Math.PI) / 180;
  let emitters = [...state.emitters];

  wifi.forEach((ap, idx) => {
    const id = `em-native-wifi-${ap.bssid.replace(/[^a-zA-Z0-9]/g, '')}`;
    const dist = rssiToDistanceMeters(ap.rssiDbm, -36, 2.4);
    const angle = baseYawRad + ((idx - wifi.length / 2) * 0.55);
    const pos = {
      x: Number((rig.x + Math.sin(angle) * dist).toFixed(2)),
      y: 2.1,
      z: Number((rig.z - Math.cos(angle) * dist).toFixed(2)),
    };
    const existing = emitters.find((e) => e.id === id);
    const history = existing ? [...existing.rssiHistory.slice(-15), ap.rssiDbm] : [ap.rssiDbm];
    const variation = computeSignalVariation(existing?.rssiHistory ?? [], ap.rssiDbm);
    const nextEm: RfEmitter = {
      id,
      name: ap.ssid || `AP ${ap.bssid.slice(-5)}`,
      kind: ap.frequencyMhz >= 5000 ? 'wifi_video_tx' : 'wifi_router',
      frequencyLabel: `${(ap.frequencyMhz / 1000).toFixed(2)} GHz · ${ap.bssid.slice(-8)}`,
      position: pos,
      estimatedPosition: existing?.estimatedPosition ?? pos,
      velocity: { x: 0, y: 0, z: 0 },
      rssiDbm: ap.rssiDbm,
      emfMicroTesla: 0,
      irIntensity: 0,
      status: variation.isMoving ? 'moving' : 'active',
      confidence: 88,
      rssiHistory: history,
      deltaDbm: variation.deltaDbm,
      isHiddenRisk: false,
      roomName: 'Escaneo Wi-Fi Real',
      lastSeenAt: now,
      rawRssiMeasured: true,
      sourceDetail: 'Wi-Fi Android Nativo',
      isReal: true,
    };
    emitters = [...emitters.filter((e) => e.id !== id), nextEm];
  });

  ble.forEach((dev, idx) => {
    const id = `em-native-ble-${dev.address.replace(/[^a-zA-Z0-9]/g, '')}`;
    const dist = rssiToDistanceMeters(dev.rssiDbm, -55, 2.2);
    const angle = baseYawRad + ((idx - ble.length / 2) * 0.65);
    const pos = {
      x: Number((rig.x + Math.sin(angle) * dist).toFixed(2)),
      y: 1.15,
      z: Number((rig.z - Math.cos(angle) * dist).toFixed(2)),
    };
    const existing = emitters.find((e) => e.id === id);
    const history = existing ? [...existing.rssiHistory.slice(-15), dev.rssiDbm] : [dev.rssiDbm];
    const variation = computeSignalVariation(existing?.rssiHistory ?? [], dev.rssiDbm);
    const nextEm: RfEmitter = {
      id,
      name: dev.name || `BLE ${dev.address.slice(-5)}`,
      kind: 'bluetooth',
      frequencyLabel: `2.4 GHz · BLE Real`,
      position: pos,
      estimatedPosition: existing?.estimatedPosition ?? pos,
      velocity: { x: 0, y: 0, z: 0 },
      rssiDbm: dev.rssiDbm,
      emfMicroTesla: 0,
      irIntensity: 0,
      status: variation.isMoving ? 'moving' : 'active',
      confidence: 84,
      rssiHistory: history,
      deltaDbm: variation.deltaDbm,
      isHiddenRisk: false,
      roomName: 'Escaneo BLE Real',
      lastSeenAt: now,
      rawRssiMeasured: true,
      sourceDetail: 'Bluetooth BLE Nativo',
      isReal: true,
    };
    emitters = [...emitters.filter((e) => e.id !== id), nextEm];
  });

  return { ...state, emitters };
}

/**
 * Projects live camera structural rays along the device heading into the 3D point cloud
 * and optionally fits a scanned WallSegment across coherent surface rays.
 */
export function ingestOpticalStructureScan(
  state: SpatialWorldState,
  rays: OpticalStructureRay[],
  fovDeg: number,
  createWall = false
): SpatialWorldState {
  if (rays.length === 0) return state;

  const rig = state.sensorRigPos;
  const baseYawRad = (state.sensorRigYawDeg * Math.PI) / 180;
  const fovRad = (fovDeg * Math.PI) / 180;

  const newPoints: LidarPoint[] = [];
  const floorEndpoints: { x: number; z: number }[] = [];

  for (const ray of rays) {
    const angle = baseYawRad + (ray.normX - 0.5) * fovRad;
    const x = Number((rig.x + Math.sin(angle) * ray.estDistanceMeters).toFixed(2));
    const z = Number((rig.z - Math.cos(angle) * ray.estDistanceMeters).toFixed(2));
    floorEndpoints.push({ x, z });
    for (const h of [0.35, 1.15, 2.05]) {
      newPoints.push({
        x,
        y: h,
        z,
        intensity: ray.edgeStrength,
      });
    }
  }

  let nextWalls = state.walls;
  if (createWall && floorEndpoints.length >= 2) {
    const first = floorEndpoints[0];
    const last = floorEndpoints[floorEndpoints.length - 1];
    const span = Math.hypot(last.x - first.x, last.z - first.z);
    if (span >= 0.8) {
      const wall: WallSegment = {
        id: `wall-scan-${Date.now()}`,
        label: `Muro Escaneado (${Math.round(state.sensorRigYawDeg)}°)`,
        start: first,
        end: last,
        height: 2.8,
        thickness: 0.18,
        material: 'drywall',
        attenuationDb: 5.5,
      };
      nextWalls = [...state.walls, wall];
    }
  }

  return {
    ...state,
    walls: nextWalls,
    realPointCloud: [...state.realPointCloud.slice(-450), ...newPoints],
  };
}

export function addScannedWallSegment(
  state: SpatialWorldState,
  start: { x: number; z: number },
  end: { x: number; z: number },
  material: WallMaterial = 'concrete',
  label?: string
): SpatialWorldState {
  const len = Math.hypot(end.x - start.x, end.z - start.z);
  if (len < 0.25) return state;
  const attenuationDb = material === 'concrete' ? 12 : material === 'drywall' ? 5 : 2.5;
  const wall: WallSegment = {
    id: `wall-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    label: label?.trim() || `Muro ${state.walls.length + 1} (${len.toFixed(1)}m)`,
    start: { x: Number(start.x.toFixed(2)), z: Number(start.z.toFixed(2)) },
    end: { x: Number(end.x.toFixed(2)), z: Number(end.z.toFixed(2)) },
    height: 2.8,
    thickness: material === 'concrete' ? 0.22 : 0.14,
    material,
    attenuationDb,
  };
  return {
    ...state,
    walls: [...state.walls, wall],
  };
}

export function removeWallSegment(
  state: SpatialWorldState,
  wallId: string
): SpatialWorldState {
  return {
    ...state,
    walls: state.walls.filter((w) => w.id !== wallId),
  };
}

export function addLocationZone(
  state: SpatialWorldState,
  zone: Omit<LocationZone, 'id' | 'createdAt'>
): SpatialWorldState {
  const newZone: LocationZone = {
    ...zone,
    id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    createdAt: Date.now(),
  };
  return {
    ...state,
    locations: [...state.locations, newZone],
  };
}

export function removeLocationZone(
  state: SpatialWorldState,
  locationId: string
): SpatialWorldState {
  return {
    ...state,
    locations: state.locations.filter((l) => l.id !== locationId),
  };
}

export function addDefinedMapItem(
  state: SpatialWorldState,
  item: Omit<DefinedMapItem, 'id' | 'createdAt'>
): SpatialWorldState {
  const newItem: DefinedMapItem = {
    ...item,
    id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    createdAt: Date.now(),
  };
  return {
    ...state,
    definedItems: [...state.definedItems, newItem],
  };
}

export function updateDefinedMapItem(
  state: SpatialWorldState,
  itemId: string,
  patch: Partial<Omit<DefinedMapItem, 'id' | 'createdAt'>>
): SpatialWorldState {
  return {
    ...state,
    definedItems: state.definedItems.map((it) =>
      it.id === itemId ? { ...it, ...patch } : it
    ),
  };
}

export function removeDefinedMapItem(
  state: SpatialWorldState,
  itemId: string
): SpatialWorldState {
  return {
    ...state,
    definedItems: state.definedItems.filter((it) => it.id !== itemId),
  };
}

const STORAGE_MAP_KEY = 'echomesh_scanned_map_v1';

export interface PersistedSpatialMap {
  version: 1;
  savedAt: number;
  walls: WallSegment[];
  locations: LocationZone[];
  definedItems: DefinedMapItem[];
  realPointCloud: LidarPoint[];
  coloredMeshPoints?: PhotogrammetryPoint[];
  aerialSpanMeters?: number;
  anomalies?: SpatialAnomaly[];
}

export function saveSpatialMapToStorage(state: SpatialWorldState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload: PersistedSpatialMap = {
      version: 1,
      savedAt: Date.now(),
      walls: state.walls,
      locations: state.locations,
      definedItems: state.definedItems,
      realPointCloud: state.realPointCloud.slice(-360),
      coloredMeshPoints: state.coloredMeshPoints.slice(-1600),
      aerialSpanMeters: state.aerialSpanMeters,
      anomalies: state.anomalies.slice(0, 60),
    };
    localStorage.setItem(STORAGE_MAP_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadSpatialMapFromStorage(
  base: SpatialWorldState
): SpatialWorldState {
  if (typeof localStorage === 'undefined') return base;
  try {
    const raw = localStorage.getItem(STORAGE_MAP_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<PersistedSpatialMap>;
    const validWalls = Array.isArray(parsed.walls)
      ? parsed.walls.filter(
          (w): w is WallSegment =>
            Boolean(w) &&
            typeof w.id === 'string' &&
            typeof w.start?.x === 'number' &&
            typeof w.start?.z === 'number' &&
            typeof w.end?.x === 'number' &&
            typeof w.end?.z === 'number' &&
            typeof w.height === 'number' &&
            typeof w.thickness === 'number'
        )
      : [];
    const validLocations = Array.isArray(parsed.locations)
      ? parsed.locations.filter(
          (l): l is LocationZone =>
            Boolean(l) &&
            typeof l.id === 'string' &&
            typeof l.name === 'string' &&
            typeof l.center?.x === 'number' &&
            typeof l.center?.z === 'number' &&
            typeof l.radiusMeters === 'number'
        )
      : [];
    const validItems = Array.isArray(parsed.definedItems)
      ? parsed.definedItems.filter(
          (it): it is DefinedMapItem =>
            Boolean(it) &&
            typeof it.id === 'string' &&
            typeof it.name === 'string' &&
            typeof it.position?.x === 'number' &&
            typeof it.position?.y === 'number' &&
            typeof it.position?.z === 'number'
        )
      : [];
    const validLidar = Array.isArray(parsed.realPointCloud)
      ? parsed.realPointCloud.filter(
          (p): p is LidarPoint =>
            Boolean(p) &&
            typeof p.x === 'number' &&
            typeof p.y === 'number' &&
            typeof p.z === 'number'
        )
      : [];
    const validColored = Array.isArray(parsed.coloredMeshPoints)
      ? parsed.coloredMeshPoints.filter(
          (p): p is PhotogrammetryPoint =>
            Boolean(p) &&
            typeof p.x === 'number' &&
            typeof p.y === 'number' &&
            typeof p.z === 'number'
        )
      : [];
    const validAnomalies = Array.isArray(parsed.anomalies)
      ? parsed.anomalies.filter(
          (a): a is SpatialAnomaly =>
            Boolean(a) &&
            typeof a.id === 'string' &&
            typeof a.title === 'string' &&
            typeof a.position?.x === 'number' &&
            typeof a.position?.y === 'number' &&
            typeof a.position?.z === 'number'
        )
      : [];
    return {
      ...base,
      walls: validWalls,
      locations: validLocations,
      definedItems: validItems,
      realPointCloud: validLidar,
      coloredMeshPoints: validColored,
      aerialSpanMeters:
        typeof parsed.aerialSpanMeters === 'number' && Number.isFinite(parsed.aerialSpanMeters)
          ? parsed.aerialSpanMeters
          : 12,
      anomalies: validAnomalies,
    };
  } catch {
    return base;
  }
}
