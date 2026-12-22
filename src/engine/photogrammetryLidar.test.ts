import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyze3DSpatialAnomaliesOffline,
  build3DStructureFromAerialPixels,
  buildLocationZoneFromVideoScan,
  buildPhotogrammetryFromDirectionalPixels,
  createVideoLidarScanState,
  processVideoLidarFrame,
} from './photogrammetryLidar';
import { createInitialSpatialState } from './sonarSimulation';
import {
  analyzeCameraFrameOfflineAi,
  isCameraArmedBySchedule,
} from './cameraAiEngine';
import type { SecurityCameraDevice } from './types';
import {
  buildLanPeerPairingQrPayload,
  buildYiIotQuickQrPayload,
  decryptCameraVault,
  encryptAndSaveCameraVault,
  parseScannedCameraOrPeerQr,
  sanitizeCameraStreamUrl,
} from '../utils/zeroTrustVault';

function createSampleRgba(width: number, height: number): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const isStripe = x > width * 0.45 && x < width * 0.55;
      arr[idx] = isStripe ? 245 : 30;
      arr[idx + 1] = isStripe ? 220 : 120;
      arr[idx + 2] = isStripe ? 40 : 190;
      arr[idx + 3] = 255;
    }
  }
  return arr;
}

test('buildPhotogrammetryFromDirectionalPixels extracts colored RGB mesh & wall segment', () => {
  const w = 80;
  const h = 60;
  const res = buildPhotogrammetryFromDirectionalPixels({
    rgba: createSampleRgba(w, h),
    width: w,
    height: h,
    slot: 'north',
    spanMeters: 12,
  });

  assert.ok(res.coloredPoints.length > 200, 'Expected dense RGB photogrammetry points');
  assert.ok(res.lidarPoints.length > 50, 'Expected LiDAR overlay points');
  assert.ok(res.inferredWalls.length >= 1, 'Expected at least 1 wall contour');
  for (const pt of res.coloredPoints) {
    assert.ok(pt.r >= 0 && pt.r <= 1);
    assert.ok(pt.g >= 0 && pt.g <= 1);
    assert.ok(pt.b >= 0 && pt.b <= 1);
  }
});

test('build3DStructureFromAerialPixels extracts overhead structure & colored cloud', () => {
  const w = 90;
  const h = 90;
  const res = build3DStructureFromAerialPixels({
    rgba: createSampleRgba(w, h),
    width: w,
    height: h,
    spanMeters: 16,
  });

  assert.equal(res.coloredPoints.length, 24 * 24);
  assert.ok(res.lidarPoints.length > 0, 'High contrast edge should generate aerial LiDAR points');
  assert.ok(res.inferredWalls.length >= 1, 'Aerial perimeter edges should yield structural walls');
});

test('analyze3DSpatialAnomaliesOffline flags high EMF, IR emitters & occluded behind-wall targets', () => {
  const base = createInitialSpatialState('node-test', 'iPad');
  const world = {
    ...base,
    walls: [
      {
        id: 'w-test',
        label: 'Muro Norte',
        start: { x: -4, z: -4 },
        end: { x: 4, z: -4 },
        height: 2.8,
        thickness: 0.2,
        material: 'concrete' as const,
        attenuationDb: 12,
      },
    ],
    emitters: [
      {
        id: 'em-emf',
        name: 'Pico Magnético Tablero',
        kind: 'emf_source' as const,
        frequencyLabel: '60 Hz EMF',
        position: { x: 2, y: 1.3, z: -2 },
        estimatedPosition: { x: 2, y: 1.3, z: -2 },
        velocity: { x: 0, y: 0, z: 0 },
        rssiDbm: -45,
        emfMicroTesla: 125,
        irIntensity: 0,
        status: 'active' as const,
        confidence: 92,
        rssiHistory: [-45],
        deltaDbm: 1.5,
        isHiddenRisk: true,
        roomName: 'Pasillo',
        lastSeenAt: Date.now(),
      },
      {
        id: 'em-ir',
        name: 'Emisor IR 850nm',
        kind: 'infrared_led' as const,
        frequencyLabel: '850 nm IR',
        position: { x: -1, y: 2.1, z: -1 },
        estimatedPosition: { x: -1, y: 2.1, z: -1 },
        velocity: { x: 0, y: 0, z: 0 },
        rssiDbm: -50,
        emfMicroTesla: 0,
        irIntensity: 85,
        status: 'active' as const,
        confidence: 90,
        rssiHistory: [-50],
        deltaDbm: 0.4,
        isHiddenRisk: true,
        roomName: 'Bodega',
        lastSeenAt: Date.now(),
      },
    ],
    humans: [
      {
        id: 'hum-wall',
        label: 'Eco tras muro',
        position: { x: 0, y: 0, z: -8 },
        heightMeters: 1.72,
        posture: 'standing' as const,
        velocity: { x: 0, y: 0, z: 0 },
        speedMps: 0.1,
        breathingHz: 0.25,
        confidence: 80,
        source: 'sonar_acoustic' as const,
        behindWall: true,
        roomName: 'Norte',
        lastSeenAt: Date.now(),
        trail: [],
      },
    ],
  };

  const anomalies = analyze3DSpatialAnomaliesOffline(world);
  assert.ok(anomalies.some((a) => a.kind === 'anomalia_emf' && a.severity === 'alta'));
  assert.ok(anomalies.some((a) => a.kind === 'emisor_ir_oculto'));
  assert.ok(anomalies.some((a) => a.kind === 'cavidad_estructural'));
});

test('cameraAiEngine schedule and offline edge AI work without network', () => {
  const cam: SecurityCameraDevice = {
    id: 'cam-1',
    name: 'Yi Entrada',
    protocol: 'yi_iot_lan',
    localIp: '192.168.1.44',
    port: 80,
    streamUrl: 'http://192.168.1.44:80/mjpeg',
    wifiSsid: 'RED-LOCAL',
    position: { x: 1, y: 2.1, z: -2 },
    scheduleMode: 'nocturno',
    scheduleStartHour: 20,
    scheduleEndHour: 7,
    aiEnabled: true,
    autoRecordOnAlert: true,
    lensMode: 'ir_detector',
    resetConfirmed: true,
    pairedVia: 'qr_yi',
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    status: 'online',
    cameraFingerprint: 'fp-cam-1',
  };

  assert.equal(isCameraArmedBySchedule(cam, new Date(2026, 0, 1, 22, 0)).armed, true);
  assert.equal(isCameraArmedBySchedule(cam, new Date(2026, 0, 1, 13, 0)).armed, false);

  const detection = analyzeCameraFrameOfflineAi({
    camera: cam,
    meanLuminance: 42,
    irHotspots: [{ id: 'ir-1', x: 0.5, y: 0.4, radius: 0.05, intensity: 91, wavelengthEst: '850 nm' }],
    motionClusters: [{ id: 'm-1', x: 0.5, y: 0.5, intensity: 72, areaRatio: 0.08 }],
    now: new Date(2026, 0, 1, 22, 15),
  });
  assert.equal(detection.threatLevel, 'alerta');
  assert.equal(detection.irDetected, true);
  assert.equal(detection.source, 'edge_offline');
});

test('zeroTrustVault QR builders/parsers, URL sanitizer, and AES-256-GCM encryption', async () => {
  const yiQr = buildYiIotQuickQrPayload({
    ssid: 'MiRedLAN',
    wifiPassword: 'clave-super-segura',
    bindToken: 'BIND1234',
    roomId: 'SALA-01',
    lanHostOrigin: 'http://192.168.1.10:3000',
  });
  const parsedYi = parseScannedCameraOrPeerQr(yiQr);
  assert.equal(parsedYi.kind, 'yi_camera');
  assert.equal(parsedYi.ssid, 'MiRedLAN');

  const peerQr = buildLanPeerPairingQrPayload({
    origin: 'http://192.168.1.10:3000',
    roomId: 'SALA-01',
    ticket: 'TKT9988',
    hostFingerprint: 'abc123',
  });
  const parsedPeer = parseScannedCameraOrPeerQr(peerQr);
  assert.equal(parsedPeer.kind, 'lan_peer');
  assert.equal(parsedPeer.ticket, 'TKT9988');

  assert.equal(sanitizeCameraStreamUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeCameraStreamUrl('data:text/html,<script>'), '');
  assert.equal(sanitizeCameraStreamUrl('http://192.168.1.50/live'), 'http://192.168.1.50/live');

  const blob = await encryptAndSaveCameraVault(
    {
      cameras: [],
      secrets: { cam1: { wifiPassword: 'secret-wifi-password' } },
      updatedAt: 123456,
    },
    'pin-maestro-99'
  );
  assert.equal(blob.version, 1);
  assert.ok(!blob.ciphertextB64.includes('secret-wifi-password'));

  const decrypted = await decryptCameraVault('pin-maestro-99', blob);
  assert.equal(decrypted.secrets.cam1?.wifiPassword, 'secret-wifi-password');
  await assert.rejects(() => decryptCameraVault('pin-incorrecto', blob));
});

test('real-time video LiDAR builds crisp 90° square walls, partial walls, and real surface colors', () => {
  const w = 96;
  const h = 72;
  // Build synthetic frame with distinct ceiling (bright blue-white), wall (warm beige), and floor (dark wood)
  const sample = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const stripe = x > w * 0.45 && x < w * 0.55;
      if (y < h * 0.22) {
        sample[idx] = 235; sample[idx + 1] = 240; sample[idx + 2] = 248; sample[idx + 3] = 255; // ceiling
      } else if (y > h * 0.78) {
        sample[idx] = 90; sample[idx + 1] = 60; sample[idx + 2] = 40; sample[idx + 3] = 255; // brown floor
      } else {
        sample[idx] = stripe ? 180 : 215;
        sample[idx + 1] = stripe ? 160 : 195;
        sample[idx + 2] = stripe ? 130 : 165;
        sample[idx + 3] = 255; // warm wall
      }
    }
  }

  // 1. Square/rectangular mode (rect_auto): MUST produce exactly 4 orthogonal 90° walls (never circular!)
  const rectState = createVideoLidarScanState('rect_auto');
  for (let angle = 0; angle < 360; angle += 30) {
    processVideoLidarFrame(rectState, {
      rgba: sample,
      width: w,
      height: h,
      headingDeg: angle,
      baseRangeMeters: 4.0,
      roomName: 'Sala Video',
      wallHeight: 2.8,
      geometryMode: 'rect_auto',
    });
  }

  assert.equal(rectState.frameCount, 12);
  assert.equal(rectState.depthSource, 'monocular_estimated');
  assert.equal(rectState.walls.length, 4, `Expected exactly 4 square walls, got ${rectState.walls.length}`);
  for (const wall of rectState.walls) {
    const isOrtho = wall.start.x === wall.end.x || wall.start.z === wall.end.z;
    assert.ok(isOrtho, `Expected orthogonal 90° wall, got (${wall.start.x},${wall.start.z})->(${wall.end.x},${wall.end.z})`);
    assert.ok(typeof wall.colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(wall.colorHex));
  }
  assert.ok(rectState.coveragePct >= 90, `Expected high 360 coverage, got ${rectState.coveragePct}%`);
  assert.ok(rectState.wallChecklist.north >= 70);
  assert.ok(rectState.wallChecklist.east >= 70);
  assert.ok(rectState.wallChecklist.south >= 70);
  assert.ok(rectState.wallChecklist.west >= 70);
  assert.ok(rectState.meshTriangleCount > 200);
  assert.ok(rectState.coloredPoints.length > 300);
  assert.ok(rectState.lidarPoints.length > 40);

  // Verify real sampled colors: ceiling brighter than floor, floor brownish (r > b)
  const built = buildLocationZoneFromVideoScan(rectState, 'Sala Video', 2.8);
  assert.equal(built.location.name, 'Sala Video');
  assert.ok(built.location.surfaceColors, 'Expected real surfaceColors attached to LocationZone');
  assert.equal(built.location.surfaceColors.ceilingHex.toLowerCase(), '#ebf0f8');
  assert.equal(built.location.surfaceColors.floorHex.toLowerCase(), '#5a3c28');
  assert.ok(built.areaM2 > 10);
  assert.ok(built.volumeM3 > 25);

  // 2. Partial mode: narrow sweep emits ONLY the scanned straight wall(s), NOT a closed 4-wall room
  const partialState = createVideoLidarScanState('partial');
  processVideoLidarFrame(partialState, {
    rgba: sample,
    width: w,
    height: h,
    headingDeg: 0,
    baseRangeMeters: 3.6,
    roomName: 'Muro Norte',
    geometryMode: 'partial',
  });
  assert.ok(partialState.walls.length >= 1 && partialState.walls.length <= 2, `Expected partial wall(s), got ${partialState.walls.length}`);
  for (const wall of partialState.walls) {
    assert.ok(wall.start.x === wall.end.x || wall.start.z === wall.end.z);
  }

  // 3. Manhattan 90° mode: all walls remain strictly axis-aligned
  const manhattanState = createVideoLidarScanState('manhattan');
  for (let angle = 0; angle < 360; angle += 30) {
    processVideoLidarFrame(manhattanState, {
      rgba: sample,
      width: w,
      height: h,
      headingDeg: angle,
      baseRangeMeters: angle >= 0 && angle <= 90 ? 2.2 : 5.0,
      roomName: 'Sala L',
      geometryMode: 'manhattan',
    });
  }
  assert.ok(manhattanState.walls.length >= 4);
  for (const wall of manhattanState.walls) {
    assert.ok(
      wall.start.x === wall.end.x || wall.start.z === wall.end.z,
      `Expected axis-aligned manhattan wall, got (${wall.start.x},${wall.start.z})->(${wall.end.x},${wall.end.z})`
    );
  }
});
