import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOpticalFilterToImageData,
  detectIrHotspots,
  detectOpticalMotion,
  extractCameraStructureRays,
  measureMeanLuminance,
  selectAutoFilter,
} from './opticalFilters';
import { evaluateTelemetryEvents } from './eventRecorder';
import { ingestNativeWifiAndBle, createInitialSpatialState } from './sonarSimulation';

test('selectAutoFilter chooses night_vision in dark scene and ir_detector when IR hotspot exists', () => {
  assert.equal(selectAutoFilter(15, 0, 'normal'), 'night_vision');
  assert.equal(selectAutoFilter(45, 0, 'normal'), 'low_light');
  assert.equal(selectAutoFilter(120, 0, 'normal'), 'normal');
  assert.equal(selectAutoFilter(120, 2, 'normal'), 'ir_detector');
});

test('detectIrHotspots identifies near-IR purple/white LED cluster', () => {
  const width = 64;
  const height = 48;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 12;
    data[i + 1] = 15;
    data[i + 2] = 20;
    data[i + 3] = 255;
  }
  for (let y = 20; y <= 28; y++) {
    for (let x = 28; x <= 36; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 240;
      data[idx + 1] = 140;
      data[idx + 2] = 250;
    }
  }

  const lum = measureMeanLuminance(data, 1);
  assert.ok(lum < 35);
  const hotspots = detectIrHotspots(data, width, height);
  assert.ok(hotspots.length >= 1, 'should detect at least one IR hotspot');

  applyOpticalFilterToImageData(data, width, height, 'night_vision', 2.0);
  assert.ok(data[1] > data[0]);
});

test('detectOpticalMotion detects real luminance delta cluster between consecutive frames', () => {
  const width = 64;
  const height = 48;
  const frame1 = new Uint8ClampedArray(width * height * 4).fill(20);
  const frame2 = new Uint8ClampedArray(frame1);
  // Paint moving subject in top-right quadrant
  for (let y = 2; y < 14; y++) {
    for (let x = 36; x < 54; x++) {
      const idx = (y * width + x) * 4;
      frame2[idx] = 210;
      frame2[idx + 1] = 210;
      frame2[idx + 2] = 210;
    }
  }

  const pass1 = detectOpticalMotion(null, frame1, width, height);
  assert.equal(pass1.clusters.length, 0);
  const pass2 = detectOpticalMotion(pass1.lumaBuffer, frame2, width, height);
  assert.ok(pass2.clusters.length >= 1);
});

test('evaluateTelemetryEvents fires critical event on IR hotspot and lost emitter', () => {
  let world = createInitialSpatialState();
  world = ingestNativeWifiAndBle(
    world,
    [{ bssid: '00:11:22:33:44:55', ssid: 'HiddenCam', rssiDbm: -45, frequencyMhz: 5200 }],
    []
  );
  world.emitters[0].status = 'lost';

  const res = evaluateTelemetryEvents({
    humans: world.humans,
    emitters: world.emitters,
    irHotspots: [
      { id: 'ir-1', x: 0.5, y: 0.5, radius: 0.06, intensity: 92, wavelengthEst: '850 nm' },
    ],
    previousLostIds: new Set<string>(),
    lastTriggerByKind: {},
    nowMs: 50000,
  });

  assert.equal(res.recommendedRecordTrigger, 'ir_hotspot_detected');
  assert.ok(res.events.some((e) => e.kind === 'ir_hotspot_detected'));
  assert.ok(res.events.some((e) => e.kind === 'target_disappeared'));
});

test('extractCameraStructureRays detects vertical architectural edge columns', () => {
  const width = 96;
  const height = 72;
  const data = new Uint8ClampedArray(width * height * 4).fill(30);
  // Create sharp vertical brightness jump around x = 48 (left dark, right bright)
  for (let y = 0; y < height; y++) {
    for (let x = 48; x < width; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = 220;
      data[idx + 1] = 220;
      data[idx + 2] = 220;
      data[idx + 3] = 255;
    }
  }
  const rays = extractCameraStructureRays(data, width, height);
  assert.ok(rays.length >= 1);
  assert.ok(rays.every((r) => r.estDistanceMeters >= 1.4 && r.estDistanceMeters <= 6.8));
});
