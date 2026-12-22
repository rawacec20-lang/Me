import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSignalVariation,
  projectWorldToCamera2D,
  rssiToDistanceMeters,
  trilaterate3D,
} from './trilateration';

test('rssiToDistanceMeters increases monotonically as signal weakens', () => {
  const close = rssiToDistanceMeters(-40, -38, 2.4);
  const medium = rssiToDistanceMeters(-58, -38, 2.4);
  const far = rssiToDistanceMeters(-76, -38, 2.4);

  assert.ok(close < medium, 'closer RSSI must yield smaller distance');
  assert.ok(medium < far, 'weaker RSSI must yield larger distance');
});

test('trilaterate3D recovers exact 3D point including height (Y) from 4 anchors', () => {
  const target = { x: 2.5, y: 1.85, z: -3.2 };
  const anchors = [
    { x: -5, y: 0.5, z: -5 },
    { x: 6, y: 2.8, z: -5 },
    { x: -5, y: 2.5, z: 5 },
    { x: 6, y: 0.4, z: 5 },
  ];

  const measurements = anchors.map((pos) => {
    const d = Math.hypot(
      pos.x - target.x,
      pos.y - target.y,
      pos.z - target.z
    );
    return { position: pos, distanceMeters: d };
  });

  const result = trilaterate3D(measurements, { x: 0, y: 1, z: 0 }, 24);
  assert.ok(Math.abs(result.position.x - target.x) < 0.08);
  assert.ok(Math.abs(result.position.y - target.y) < 0.08);
  assert.ok(Math.abs(result.position.z - target.z) < 0.08);
  assert.ok(result.confidence >= 95);
});

test('computeSignalVariation detects movement on sudden RSSI delta', () => {
  const stable = computeSignalVariation([-50, -50.2, -49.9], -50.1);
  assert.equal(stable.isMoving, false);

  const moving = computeSignalVariation([-50, -50.2, -50.1], -53.2);
  assert.equal(moving.isMoving, true);
  assert.ok(moving.deltaDbm < -2);
});

test('projectWorldToCamera2D places forward target near screen center', () => {
  const proj = projectWorldToCamera2D(
    { x: 0, y: 1.5, z: -5 },
    { x: 0, y: 1.5, z: 0 },
    0,
    0,
    60,
    1280,
    720
  );
  assert.equal(proj.inView, true);
  assert.ok(Math.abs(proj.screenX - 640) < 1);
  assert.ok(Math.abs(proj.screenY - 360) < 1);
  assert.equal(proj.distanceMeters, 5);
});
