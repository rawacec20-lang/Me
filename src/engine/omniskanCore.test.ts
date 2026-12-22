import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDeviceDossier,
  evaluateVideoTransportPolicy,
  loadRegisteredDevices,
  saveRegisteredDevices,
  syncCamerasIntoDeviceManager,
  validateV360ConnectPayload,
  validateYiConnectPayload,
} from './deviceManager';
import {
  analyzeAcousticSpectrum,
  buildRecordingIntegrityManifest,
  DEFAULT_NVR_CONFIG,
  estimateMicDelayMs,
  generateMediaMtxYamlConfig,
  getHonestAudioModeLabel,
} from './audioIntelligence';
import {
  consolidatePeopleTargets,
  queryOmniskanEvents,
  SPATIAL_RADAR_TECHNOLOGIES,
} from './omniskanIntelligence';
import type { HumanTarget, SecurityCameraDevice, TelemetryEvent } from './types';

function makeMemStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

test('Bluetooth policy prohibits HD video transport over BLE/Classic/UWB', () => {
  assert.equal(evaluateVideoTransportPolicy('ble_control').validity, 'control_only_ble');
  assert.equal(evaluateVideoTransportPolicy('bluetooth_classic').validity, 'control_only_ble');
  assert.equal(evaluateVideoTransportPolicy('uwb').validity, 'control_only_ble');
  assert.equal(evaluateVideoTransportPolicy('wifi_local').validity, 'allowed_hd');
  assert.equal(evaluateVideoTransportPolicy('ethernet').validity, 'allowed_hd');
  assert.equal(evaluateVideoTransportPolicy('usb_uvc').validity, 'allowed_hd');
});

test('YI CONNECT and V360 CONNECT validate payloads honestly without claiming RTSP from shared invites', () => {
  const yiInvite = validateYiConnectPayload('invite@yihome.example.com');
  assert.equal(yiInvite.valid, true);
  assert.equal(yiInvite.providesDirectRtsp, false);
  assert.ok(yiInvite.missingIntegration && yiInvite.missingIntegration.length > 5);

  const v360Rtsp = validateV360ConnectPayload('rtsp://192.168.1.44:554/stream1');
  assert.equal(v360Rtsp.valid, true);
  assert.equal(v360Rtsp.providesDirectRtsp, true);
  assert.equal(v360Rtsp.extractedHost, '192.168.1.44');
});

test('Device Manager persists permanent dossiers and syncs LAN cameras without duplication', () => {
  const storage = makeMemStorage();
  const dev = createDeviceDossier({
    label: 'Entrada',
    vendor: 'onvif_generic',
    model: 'ONVIF Cam',
    connectionType: 'ethernet',
    address: '192.168.1.50',
    protocols: ['ONVIF_S', 'RTSP'],
  });
  saveRegisteredDevices([dev], storage);
  const loaded = loadRegisteredDevices(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].capabilities.videoHd, true);

  const cam: SecurityCameraDevice = {
    id: 'yi-1',
    name: 'Sala YI',
    protocol: 'yi_iot_lan',
    localIp: '192.168.1.60',
    port: 8080,
    streamUrl: '',
    wifiSsid: 'LAN',
    position: { x: 0, y: 2, z: 0 },
    scheduleMode: '24_7',
    scheduleStartHour: 0,
    scheduleEndHour: 24,
    aiEnabled: true,
    autoRecordOnAlert: false,
    lensMode: 'normal',
    resetConfirmed: true,
    pairedVia: 'qr_yi',
    pairedAt: 1000,
    lastSeenAt: 2000,
    status: 'online',
    cameraFingerprint: 'FP-YI-1',
  };
  const synced1 = syncCamerasIntoDeviceManager(loaded, [cam]);
  const synced2 = syncCamerasIntoDeviceManager(synced1, [cam]);
  assert.equal(synced1.length, 2);
  assert.equal(synced2.length, 2);
});

test('Audio Fusion delay estimator, VAD, honest labels, and NVR MediaMTX YAML work offline', () => {
  const rate = 16000;
  const ref = new Float32Array(256);
  const tgt = new Float32Array(256);
  for (let i = 40; i < 180; i++) {
    ref[i] = Math.sin(i * 0.25);
  }
  const shift = 16; // 1.0 ms @ 16kHz
  for (let i = shift; i < 256; i++) {
    tgt[i] = ref[i - shift];
  }
  const est = estimateMicDelayMs({ reference: ref, target: tgt, sampleRateHz: rate, maxLagMs: 5 });
  assert.equal(Math.abs(est.delayMs), 1);
  assert.ok(est.correlation > 0.9);

  assert.ok(!getHonestAudioModeLabel('stereo').includes('5.1'));
  assert.ok(getHonestAudioModeLabel('binaural_experimental').includes('no es 5.1'));

  const vad = analyzeAcousticSpectrum({
    bins: Array.from({ length: 32 }, (_, i) => (i >= 8 && i <= 18 ? 0.8 : 0.05)),
    echoDb: -24,
    peakHz: 900,
  });
  assert.equal(vad.voiceActivityDetected, true);

  const yaml = generateMediaMtxYamlConfig(DEFAULT_NVR_CONFIG, [
    { id: 'c1', name: 'Entrada', rtspUrl: 'rtsp://192.168.1.50:554/stream1' },
  ]);
  assert.ok(yaml.includes('recordFormat: fmp4'));
  assert.ok(yaml.includes('rtsp://192.168.1.50:554/stream1'));

  const manifest = buildRecordingIntegrityManifest([
    { id: 'clip1', title: 'Test', sizeBytes: 1024, createdAt: 1000 },
  ]);
  assert.ok(manifest.manifestHash.startsWith('FNV1A-'));
  assert.equal(manifest.totalBytes, 1024);
});

test('People consolidation deduplicates camera and radar targets without double counting', () => {
  const now = Date.now();
  const baseHuman: HumanTarget = {
    id: 'h1',
    label: 'Persona',
    position: { x: 2, y: 0, z: 3 },
    heightMeters: 1.75,
    posture: 'standing',
    velocity: { x: 0, y: 0, z: 0 },
    speedMps: 0.4,
    breathingHz: 0.25,
    confidence: 88,
    source: 'optical_motion',
    behindWall: false,
    roomName: 'Sala',
    lastSeenAt: now,
    trail: [],
  };
  const radarHuman: HumanTarget = {
    ...baseHuman,
    id: 'h2',
    position: { x: 2.3, y: 0, z: 3.2 },
    source: 'sonar_acoustic',
    confidence: 65,
  };
  const res = consolidatePeopleTargets([baseHuman, radarHuman], { nowMs: now });
  assert.equal(res.cameraVisibleCount, 1);
  assert.equal(res.radarEstimatedCount, 1);
  assert.equal(res.consolidatedUniqueCount, 1);
  assert.equal(res.targets[0].tier, 'camera_confirmed');
});

test('OMNISKAN Intelligence queries only real logged records and radar matrix stays honest', () => {
  const events: TelemetryEvent[] = [
    {
      id: 'e1',
      timestamp: Date.now(),
      kind: 'behind_wall_motion',
      severity: 'warning',
      title: 'Movimiento en el pasillo',
      detail: 'Eco detectado en pasillo norte',
    },
  ];
  const hit = queryOmniskanEvents({
    query: 'Muéstrame los momentos en los que hubo movimiento en el pasillo',
    events,
    clips: [],
    anomalies: [],
    humans: [],
    locations: [],
  });
  assert.equal(hit.matchedEvents.length, 1);

  const miss = queryOmniskanEvents({
    query: 'Busca sonidos de alarma durante la noche',
    events,
    clips: [],
    anomalies: [],
    humans: [],
    locations: [],
  });
  assert.equal(miss.matchedEvents.length, 0);

  const wifiCsi = SPATIAL_RADAR_TECHNOLOGIES.find((t) => t.id === 'wifi_csi');
  const ble = SPATIAL_RADAR_TECHNOLOGIES.find((t) => t.id === 'ble');
  assert.equal(wifiCsi?.throughWallCapable, 'no');
  assert.equal(ble?.throughWallCapable, 'no');
});
