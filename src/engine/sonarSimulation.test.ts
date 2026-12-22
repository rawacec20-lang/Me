import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDefinedMapItem,
  addLocationZone,
  addScannedWallSegment,
  computeWallOcclusionDb,
  createCalibrationScenarioState,
  createInitialSpatialState,
  generateLidarRoomPointCloud,
  ingestAcousticEchoHits,
  ingestNativeWifiAndBle,
  ingestOpticalDetections,
  ingestOpticalStructureScan,
  ingestRealEmfReading,
  removeDefinedMapItem,
  removeLocationZone,
  removeWallSegment,
  stepSpatialSimulation,
  syncMeshPeersToWorld,
  updateDefinedMapItem,
} from './sonarSimulation';

test('createInitialSpatialState starts cleanly with only local rig and zero fake targets', () => {
  const state = createInitialSpatialState('node-local', 'Desktop');
  assert.equal(state.humans.length, 0);
  assert.equal(state.emitters.length, 0);
  assert.equal(state.anchors.length, 1);
  assert.equal(state.anchors[0].id, 'node-local');
});

test('computeWallOcclusionDb detects wall intersection between rig and behind-wall target', () => {
  const state = createCalibrationScenarioState();
  const occlusion = computeWallOcclusionDb(
    { x: state.sensorRigPos.x, z: state.sensorRigPos.z },
    { x: -3.6, z: -3.4 },
    state.walls
  );
  assert.ok(occlusion.wallCount >= 1);
  assert.ok(occlusion.totalLossDb > 0);
});

test('generateLidarRoomPointCloud produces deterministic 3D point cloud', () => {
  const state = createCalibrationScenarioState();
  const pts = generateLidarRoomPointCloud(state.walls, 40);
  assert.ok(pts.length > 200);
  for (const pt of pts) {
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z));
    assert.ok(pt.y >= 0 && pt.y <= 3.1);
  }
});

test('real sensor ingestion populates real Mesh peers, acoustic echoes, EMF spikes, and WiFi APs', () => {
  let state = createInitialSpatialState('node-a', 'iPadOS');
  state = { ...state, sonarPulseActive: true };
  state = stepSpatialSimulation(state, 0.4);
  assert.ok(state.sonarPulseRadius > 0.4);

  state = syncMeshPeersToWorld(
    state,
    [
      {
        nodeId: 'node-b',
        roomId: 'SALA-01',
        label: 'Android Pixel',
        platform: 'Android',
        position: { x: 2.5, y: 1.25, z: -1.8 },
        yawDeg: 40,
        linkType: 'wifi',
        rttMs: 14,
        downlinkMbps: 120,
        magnetometerUt: 48.2,
        detections: [],
        updatedAt: Date.now(),
      },
    ],
    'node-a'
  );
  assert.equal(state.anchors.length, 2);
  assert.ok(state.emitters.some((e) => e.id === 'em-peer-node-b'));

  state = ingestAcousticEchoHits(state, [
    { distanceMeters: 3.4, strength: 0.78, peakHz: 2150, capturedAt: Date.now() },
  ]);
  assert.equal(state.humans.length, 1);
  assert.ok(state.realPointCloud.length >= 1);

  state = ingestRealEmfReading(state, 112.5, 48.0);
  assert.ok(state.emitters.some((e) => e.kind === 'emf_source' && e.emfMicroTesla === 112.5));

  state = ingestNativeWifiAndBle(
    state,
    [{ bssid: 'aa:bb:cc:dd:ee:ff', ssid: 'RouterReal', rssiDbm: -47, frequencyMhz: 5180 }],
    [{ address: '11:22:33:44:55:66', name: 'SensorTag', rssiDbm: -61 }]
  );
  assert.ok(state.emitters.some((e) => e.name === 'RouterReal' && e.rawRssiMeasured));
  assert.ok(state.emitters.some((e) => e.name === 'SensorTag' && e.rawRssiMeasured));

  state = ingestOpticalDetections(
    state,
    [{ id: 'ir-1', x: 0.5, y: 0.5, radius: 0.05, intensity: 90, wavelengthEst: '850 nm' }],
    [{ id: 'm-1', x: 0.6, y: 0.5, intensity: 65, areaRatio: 0.08 }],
    60,
    0
  );
  assert.ok(state.emitters.some((e) => e.kind === 'infrared_led'));
  assert.ok(state.humans.some((h) => h.source === 'optical_motion'));
});

test('3D place scanning builds walls, locations, and defined objects cleanly', () => {
  let state = createInitialSpatialState('node-ipad', 'iPadOS');
  assert.equal(state.locations.length, 0);
  assert.equal(state.definedItems.length, 0);

  state = ingestOpticalStructureScan(
    state,
    [
      { normX: 0.2, edgeStrength: 0.72, estDistanceMeters: 3.1 },
      { normX: 0.5, edgeStrength: 0.85, estDistanceMeters: 2.8 },
      { normX: 0.8, edgeStrength: 0.64, estDistanceMeters: 3.2 },
    ],
    64,
    true
  );
  assert.equal(state.walls.length, 1);
  assert.ok(state.realPointCloud.length >= 9);

  state = addScannedWallSegment(state, { x: -2, z: -2 }, { x: 2, z: -2 }, 'concrete', 'Muro Norte');
  assert.equal(state.walls.length, 2);
  const wallId = state.walls[1].id;
  state = removeWallSegment(state, wallId);
  assert.equal(state.walls.length, 1);

  state = addLocationZone(state, {
    name: 'Sala Principal',
    center: { x: 1.5, z: -1.5 },
    radiusMeters: 2.2,
    colorHex: '#06b6d4',
    notes: 'Zona principal',
  });
  assert.equal(state.locations.length, 1);
  const locId = state.locations[0].id;

  state = addDefinedMapItem(state, {
    name: 'Router Fibra',
    category: 'equipo_rf',
    position: { x: 1.2, y: 1.4, z: -1.1 },
    locationId: locId,
    notes: 'Punto de acceso',
  });
  assert.equal(state.definedItems.length, 1);
  const itemId = state.definedItems[0].id;

  state = updateDefinedMapItem(state, itemId, { name: 'Router Principal', category: 'camara_sensor' });
  assert.equal(state.definedItems[0].name, 'Router Principal');
  assert.equal(state.definedItems[0].category, 'camara_sensor');

  state = removeDefinedMapItem(state, itemId);
  state = removeLocationZone(state, locId);
  assert.equal(state.definedItems.length, 0);
  assert.equal(state.locations.length, 0);
});
