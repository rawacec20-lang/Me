import assert from 'node:assert/strict';
import test from 'node:test';
import { ARCHITECTURE_LAYERS, TECHNICAL_AUDIT_INVENTORY } from './auditInventory';
import {
  applyOpticalAdjustmentsToImageData,
  compareOpticalFrames,
  computeImageHistogram,
  OPTICAL_LENS_SPECS,
} from './opticalFilters';
import { buildPhotogrammetryFromDirectionalPixels } from './photogrammetryLidar';
import {
  compareRfLocations,
  estimateDistanceWithUncertainty,
  parseSdrSpectrumPayload,
} from './rfSpectrumEngine';
import { collectUnifiedSensorRegistry } from './sensorRegistry';
import {
  buildSurfaceTrianglesFromPointCloud,
  comparePointClouds,
  computeSpatialMetrics,
  detectSpatialPlanes,
  exportPointCloudToPly,
  measurePointDistance,
  parsePointCloudFile,
} from './spatialAnalysis3D';
import { parseExternalThermalMatrixPayload, renderRadiometricThermalRgba } from './thermalExternal';
import { createInitialSpatialState } from './sonarSimulation';
import { generateMacosDesktopProjectZip } from '../platform/macosPackager';

test('Phase 1-2 Audit Inventory & 9-Layer Modular Architecture completeness', () => {
  assert.equal(ARCHITECTURE_LAYERS.length, 9);
  assert.ok(TECHNICAL_AUDIT_INVENTORY.length >= 14);
  for (const mod of TECHNICAL_AUDIT_INVENTORY) {
    assert.ok(mod.id && mod.moduleName && mod.filePath);
    assert.ok(mod.realInputs.length > 5);
    assert.ok(mod.limitationsAndFindings.length > 5);
  }
});

test('Phase 2 Unified Sensor Registry exposes all 15 metadata fields honestly', () => {
  const world = createInitialSpatialState('test-node', 'web');
  const sensors = collectUnifiedSensorRegistry({
    telemetry: {
      nodeId: 'test-node',
      roomId: 'SALA-01',
      platform: 'MacDesktop',
      linkType: 'wifi',
      effectiveType: '4g',
      downlinkMbps: 25,
      rttMs: 14,
      jitterMs: 2,
      magnetometerUt: null,
      magnetometerBaselineUt: null,
      magnetometerSupported: false,
      imuActive: false,
      nativeBridgeActive: false,
      meshPeersOnline: 1,
    },
    emitters: world.emitters,
    isLiveMic: false,
    cameraActive: true,
    macosBridge: {
      connected: true,
      bridgeUrl: 'http://127.0.0.1:47890',
      wifiScanSupported: true,
      bleScanSupported: true,
      sdrDetectedModels: ['RTL-SDR RTL2832U'],
      thermalCameraDetected: null,
      lastHeartbeatAt: Date.now(),
    },
    externalSdrModel: 'RTL-SDR RTL2832U',
    externalThermalModel: null,
  });

  assert.ok(sensors.length >= 5);
  for (const s of sensors) {
    assert.ok(typeof s.id === 'string' && s.id.length > 0);
    assert.ok(typeof s.manufacturer === 'string');
    assert.ok(typeof s.model === 'string');
    assert.ok(typeof s.type === 'string');
    assert.ok(typeof s.platform === 'string');
    assert.ok(typeof s.connectionState === 'string');
    assert.ok(s.sampleRateHz === null || typeof s.sampleRateHz === 'number');
    assert.ok(typeof s.unit === 'string' && s.unit.length > 0);
    assert.ok(typeof s.resolution === 'string');
    assert.ok(typeof s.manufacturerAccuracy === 'string');
    assert.ok(typeof s.calibrationState === 'string');
    assert.ok(typeof s.acquisitionMethod === 'string');
    assert.ok(typeof s.limitations === 'string');
    assert.ok(s.lastReadingAt === null || typeof s.lastReadingAt === 'number');
    assert.ok(typeof s.availability === 'string');
  }
});

test('Phase 2 macOS Desktop Electron + Swift source ZIP generator produces valid project archive', async () => {
  const pkg = await generateMacosDesktopProjectZip({
    appName: 'EchoMesh 3D',
    bundleId: 'com.echomesh.spatial3d',
    version: '2.0.0',
    appUrl: 'https://echomesh.app',
  });
  assert.ok(pkg.blob.size > 1000);
  assert.ok(pkg.fileCount >= 5);
  assert.ok(pkg.fileName.endsWith('.zip'));
});

test('Phase 3 3D Spatial Analysis: PLY parse/export, metrics, planes, polygonal mesh, and scan diff', () => {
  const plyInput = [
    'ply',
    'format ascii 1.0',
    'element vertex 17',
    'property float x',
    'property float y',
    'property float z',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    'end_header',
    '-2.0 0.05 -2.0 100 200 240',
    '-1.5 0.05 -2.0 100 200 240',
    '-1.5 0.05 -1.5 100 200 240',
    '2.0 0.05 -2.0 100 200 240',
    '1.5 0.05 -2.0 100 200 240',
    '2.0 0.05 2.0 100 200 240',
    '1.5 0.05 2.0 100 200 240',
    '-2.0 0.05 2.0 100 200 240',
    '-1.5 0.05 2.0 100 200 240',
    '-2.0 2.6 -2.0 180 180 200',
    '-1.5 2.6 -2.0 180 180 200',
    '2.0 2.6 -2.0 180 180 200',
    '1.5 2.6 -2.0 180 180 200',
    '2.0 2.6 2.0 180 180 200',
    '1.5 2.6 2.0 180 180 200',
    '-2.0 2.6 2.0 180 180 200',
    '-1.5 2.6 2.0 180 180 200',
  ].join('\n');

  const parsed = parsePointCloudFile(plyInput, 'room.ply');
  assert.equal(parsed.points.length, 17);
  assert.equal(parsed.depthSource, 'imported_point_cloud');

  const metrics = computeSpatialMetrics({
    points: parsed.points,
    lidarPoints: [],
    walls: [],
    depthSource: parsed.depthSource,
  });
  assert.equal(metrics.widthM, 4);
  assert.equal(metrics.depthM, 4);
  assert.equal(metrics.estimatedFloorAreaM2, 16);
  assert.ok(metrics.estimatedVolumeM3 > 38);

  const planes = detectSpatialPlanes(parsed.points, []);
  assert.ok(planes.some((p) => p.kind === 'floor'));
  assert.ok(planes.some((p) => p.kind === 'ceiling'));

  const mesh = buildSurfaceTrianglesFromPointCloud(parsed.points, 2.2);
  assert.ok(mesh.positions.length > 0);
  assert.equal(mesh.positions.length, mesh.colors.length);

  assert.equal(measurePointDistance({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }).distanceM, 5);

  const scanB = [
    ...parsed.points,
    { x: 0.1, y: 1.1, z: 0.1, r: 1, g: 0, b: 0 },
  ];
  const diff = comparePointClouds({
    scanALabel: 'Scan A',
    scanAPoints: parsed.points,
    scanBLabel: 'Scan B',
    scanBPoints: scanB,
    thresholdMeters: 0.35,
  });
  assert.ok(diff.addedPoints.length >= 1);
  assert.ok(diff.rmsDeviationM >= 0);

  const exportedPly = exportPointCloudToPly(parsed.points);
  assert.ok(exportedPly.startsWith('ply\n'));
  assert.ok(exportedPly.includes('element vertex 17'));
});

test('Phase 3 Monocular Photogrammetry explicitly marks estimated RGB depth', () => {
  const width = 16;
  const height = 12;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = 120;
    rgba[i * 4 + 1] = 140;
    rgba[i * 4 + 2] = 160;
    rgba[i * 4 + 3] = 255;
  }
  const res = buildPhotogrammetryFromDirectionalPixels({
    rgba,
    width,
    height,
    slot: 'north',
  });
  assert.equal(res.depthSource, 'monocular_estimated');
  assert.ok(res.depthDisclaimer.toLowerCase().includes('monocular'));
});

test('Phase 4 Optical filters prohibit fake °C on RGB and compute histogram + A/B diff + radiometric parser', () => {
  const falseColorSpec = OPTICAL_LENS_SPECS.find((s) => s.id === 'thermal_emf');
  assert.ok(falseColorSpec);
  assert.ok(falseColorSpec.label.includes('Falso Color Digital'));

  const w = 8;
  const h = 8;
  const frameA = new Uint8ClampedArray(w * h * 4);
  const frameB = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h * 4; i += 4) {
    frameA[i] = 80;
    frameA[i + 1] = 100;
    frameA[i + 2] = 120;
    frameA[i + 3] = 255;

    frameB[i] = i < 64 ? 240 : 80;
    frameB[i + 1] = i < 64 ? 235 : 100;
    frameB[i + 2] = i < 64 ? 240 : 120;
    frameB[i + 3] = 255;
  }

  const hist = computeImageHistogram(frameA);
  assert.equal(hist.lumaBins.length, 256);
  assert.ok(hist.meanLuma > 50 && hist.meanLuma < 150);

  const adjusted = new Uint8ClampedArray(frameA);
  applyOpticalAdjustmentsToImageData(adjusted, w, h, {
    exposureEv: 1.0,
    contrast: 1.2,
    gain: 1.0,
    denoiseAmount: 0.2,
    sharpenAmount: 0.3,
  });
  const histAdj = computeImageHistogram(adjusted);
  assert.ok(histAdj.meanLuma > hist.meanLuma);

  const comp = compareOpticalFrames(frameA, frameB, w, h);
  assert.ok(comp.changedPixelPct > 15);
  assert.equal(comp.diffRgba.length, w * h * 4);

  const thermalJson = JSON.stringify({
    model: 'FLIR Lepton 3.5',
    emissivity: 0.95,
    matrix: [
      [21.4, 22.1, 24.5],
      [22.0, 36.8, 25.0],
    ],
  });
  const thermalFrame = parseExternalThermalMatrixPayload(thermalJson);
  assert.ok(thermalFrame);
  assert.equal(thermalFrame.maxCelsius, 36.8);
  assert.equal(thermalFrame.minCelsius, 21.4);
  const rgbaThermal = renderRadiometricThermalRgba(thermalFrame);
  assert.equal(rgbaThermal.length, 6 * 4);
});

test('Phase 5 RF Log-Distance uncertainty bounds, location diff, and strict SDR validation', () => {
  const est = estimateDistanceWithUncertainty(-69, {
    txPowerAt1mDbm: -45,
    pathLossExponent: 2.4,
    shadowingSigmaDb: 4.5,
    calibrated: true,
  });
  assert.equal(est.distanceMeters, 10);
  assert.ok(est.minMeters < est.distanceMeters);
  assert.ok(est.maxMeters > est.distanceMeters);
  assert.ok(est.uncertaintyMeters > 3);
  assert.ok(est.modelEquation.includes('Log-Distance'));

  const diff = compareRfLocations(
    {
      id: 'a',
      locationLabel: 'Sala',
      roomId: 'SALA-01',
      createdAt: 1,
      emitterCount: 2,
      meanRssiDbm: -55,
      sdrHardwareUsed: null,
      emitters: [
        { id: '1', name: 'Router', kind: 'wifi_router', frequencyLabel: '2.4GHz', rssiDbm: -50, rawRssiMeasured: true },
        { id: '2', name: 'TagA', kind: 'bluetooth', frequencyLabel: '2.4GHz', rssiDbm: -60, rawRssiMeasured: true },
      ],
    },
    {
      id: 'b',
      locationLabel: 'Pasillo',
      roomId: 'SALA-01',
      createdAt: 2,
      emitterCount: 2,
      meanRssiDbm: -64,
      sdrHardwareUsed: null,
      emitters: [
        { id: '1', name: 'Router', kind: 'wifi_router', frequencyLabel: '2.4GHz', rssiDbm: -68, rawRssiMeasured: true },
        { id: '3', name: 'CamB', kind: 'wifi_video_tx', frequencyLabel: '5.8GHz', rssiDbm: -60, rawRssiMeasured: true },
      ],
    }
  );
  assert.equal(diff.commonEmitters.length, 1);
  assert.equal(diff.commonEmitters[0].deltaDb, -18);
  assert.equal(diff.onlyInA.length, 1);
  assert.equal(diff.onlyInB.length, 1);

  const validRtlCsv = '2026-12-16, 23:00:00, 433000000, 435000000, 250000, 10, -82.1, -80.4, -41.2, -79.8, -81.5';
  const sdr = parseSdrSpectrumPayload(validRtlCsv, 'ism433.csv');
  assert.ok(sdr);
  assert.equal(sdr.peakPowerDb, -41.2);
  assert.equal(parseSdrSpectrumPayload('invalid garbage without bins'), null);
});
