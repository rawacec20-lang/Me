import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySceneToWorld,
  buildRoomFromCameraCorners,
  clearLegacyMapKey,
  computePolygonMetrics,
  createEmptySceneRecord,
  deleteSceneRecord,
  generateShapedRoomModel,
  LEGACY_MAP_STORAGE_KEY,
  loadActiveSceneId,
  loadSceneLibrary,
  resetSceneRecord,
  ROOM_SHAPES,
  saveActiveSceneId,
  saveSceneLibrary,
  upsertSceneRecord,
} from './sceneStore';
import { generateLocationModelFromScan } from './photogrammetryLidar';
import { createInitialSpatialState } from './sonarSimulation';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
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

test('all 7 room shapes generate valid walls, named location zone, area, volume, and clouds', () => {
  for (const meta of ROOM_SHAPES) {
    const model = generateShapedRoomModel({
      name: `Prueba ${meta.shortLabel}`,
      shape: meta.id,
      widthM: 6,
      depthM: 5,
      heightM: 3,
      wingWidthM: 2.5,
      wingDepthM: 2.2,
      material: 'concrete',
      leaveDoorGap: false,
    });
    assert.ok(model.walls.length >= 4, `${meta.id} should have >= 4 walls`);
    assert.ok(model.areaM2 > 0, `${meta.id} area should be > 0`);
    assert.ok(model.volumeM3 > 0, `${meta.id} volume should be > 0`);
    assert.equal(model.location.name, `Prueba ${meta.shortLabel}`);
    assert.ok(model.lidarPoints.length > 10);
    assert.ok(model.coloredPoints.length > 10);
  }
});

test('architectural traced L-shape polygon calculates exact shoelace area and doorway split', () => {
  // 6x4 rectangle (24 m²) minus 3x2 corner cutout (6 m²) = 18 m²
  const corners = [
    { x: 0, z: 0 },
    { x: 6, z: 0 },
    { x: 6, z: 2 },
    { x: 3, z: 2 },
    { x: 3, z: 4 },
    { x: 0, z: 4 },
  ];
  const m = computePolygonMetrics(corners, 2.5);
  assert.equal(m.areaM2, 18);
  assert.equal(m.volumeM3, 45);
  assert.equal(m.perimeterM, 20);

  const model = generateShapedRoomModel({
    name: 'Sala L Arquitectónica',
    shape: 'polygon',
    widthM: 6,
    depthM: 4,
    heightM: 2.5,
    material: 'drywall',
    polygonPoints: corners,
    leaveDoorGap: true,
  });
  // 6 edges, last edge split into 2 segments for doorway = 7 walls
  assert.equal(model.walls.length, 7);
  assert.equal(model.areaM2, 18);
});

test('camera compass corners generate valid closed polygon room model', () => {
  const room = buildRoomFromCameraCorners({
    name: 'Estudio Cámara',
    samples: [
      { headingDeg: 0, distanceMeters: 4 },
      { headingDeg: 90, distanceMeters: 5 },
      { headingDeg: 180, distanceMeters: 4 },
      { headingDeg: 270, distanceMeters: 5 },
    ],
    heightM: 2.8,
    material: 'glass',
  });
  assert.equal(room.walls.length, 4);
  assert.equal(room.location.name, 'Estudio Cámara');
  assert.equal(room.areaM2, 40);
});

test('generateLocationModelFromScan projects directional pixels and flags monocular_estimated', () => {
  const w = 16;
  const h = 12;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 40;
    rgba[i + 1] = 180;
    rgba[i + 2] = 220;
    rgba[i + 3] = 255;
  }

  const res = generateLocationModelFromScan({
    roomShape: {
      name: 'Oficina Escaneada',
      shape: 'rectangular',
      widthM: 5,
      depthM: 4,
      heightM: 2.7,
      material: 'concrete',
    },
    directionalSamples: [{ slot: 'north', rgba, width: w, height: h }],
  });

  assert.equal(res.depthSource, 'monocular_estimated');
  assert.ok(res.coloredPoints.length > 50);
  assert.equal(res.location.name, 'Oficina Escaneada');
  assert.equal(res.walls.length, 4);
});

test('scene store creates, switches, resets, deletes scenes and clears legacy storage key', () => {
  const storage = makeMemoryStorage();
  storage.setItem(LEGACY_MAP_STORAGE_KEY, JSON.stringify({ walls: [{ id: 'old' }] }));

  const empty = createEmptySceneRecord('Escena Nueva', 'SALA-01');
  assert.equal(empty.walls.length, 0);
  assert.equal(empty.locations.length, 0);
  assert.equal(empty.coloredMeshPoints.length, 0);

  const built = generateShapedRoomModel({
    name: 'Cocina',
    shape: 'rectangular',
    widthM: 4,
    depthM: 3,
    heightM: 2.6,
    material: 'concrete',
  });
  const populated = {
    ...empty,
    id: 'scene-cocina',
    name: 'Cocina',
    walls: built.walls,
    locations: [built.location],
    coloredMeshPoints: built.coloredPoints,
  };

  let lib = upsertSceneRecord([], empty);
  lib = upsertSceneRecord(lib, populated);
  saveSceneLibrary(lib, storage);
  saveActiveSceneId(populated.id, storage);

  const loaded = loadSceneLibrary(storage);
  assert.equal(loaded.length, 2);
  assert.equal(loadActiveSceneId(storage), 'scene-cocina');

  const wiped = resetSceneRecord(populated);
  assert.equal(wiped.walls.length, 0);
  assert.equal(wiped.locations.length, 0);
  assert.equal(wiped.coloredMeshPoints.length, 0);
  assert.equal(wiped.depthSource, 'empty');

  clearLegacyMapKey(storage);
  assert.equal(storage.getItem(LEGACY_MAP_STORAGE_KEY), null);

  const world = createInitialSpatialState('node-1', 'web');
  applySceneToWorld(world, wiped);
  assert.equal(world.walls.length, 0);
  assert.equal(world.locations.length, 0);
  assert.equal(world.aerialFloorDataUrl, undefined);

  const remaining = deleteSceneRecord(loaded, 'scene-cocina');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].name, 'Escena Nueva');
});
