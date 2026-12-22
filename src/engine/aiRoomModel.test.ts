import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRealistic3DModelFromAi,
  computeRoomCornerVertices,
  computeWallInwardSide,
  computeWallSegmentLengths,
  mergeLidarRefinementIntoAiScene,
  snapPointToWallCorner,
} from './aiRoomModel';

test('buildRealistic3DModelFromAi builds colored textured walls, inward wall details, floor material, and rich furniture', () => {
  const res = buildRealistic3DModelFromAi({
    estimation: {
      roomName: 'Recámara Principal',
      shape: 'rectangle',
      widthMeters: 5.0,
      depthMeters: 4.0,
      heightMeters: 2.7,
      wallMaterial: 'drywall',
      wallTexture: 'brick',
      floorMaterial: 'wood',
      floorColorHex: '#8b6f4e',
      ceilingColorHex: '#f1f5f9',
      wallColors: {
        northHex: '#e2e8f0',
        eastHex: '#cbd5e1',
        southHex: '#dce3eb',
        westHex: '#b8c4d4',
      },
      wallDetails: [
        {
          kind: 'painting',
          wallSide: 'north',
          offsetFrac: 0.5,
          widthM: 1.1,
          heightM: 0.75,
          elevationM: 1.35,
          colorHex: '#0284c7',
          frameColorHex: '#3f2e21',
          styleHint: 'abstract',
        },
        {
          kind: 'window',
          wallSide: 'east',
          offsetFrac: 0.45,
          widthM: 1.4,
          heightM: 1.2,
          elevationM: 0.95,
        },
      ],
      furniture: [
        {
          name: 'Cama Queen',
          category: 'mobiliario',
          x: 0,
          z: -0.8,
          y: 0.5,
          widthM: 1.65,
          depthM: 2.05,
          heightM: 0.65,
          primaryColorHex: '#5c4033',
          secondaryColorHex: '#334155',
          materialHint: 'wood',
        },
        {
          name: 'Buró fuera de rango',
          category: 'mobiliario',
          x: 99,
          z: -99,
          y: 0.4,
        },
      ],
      measurementConfidence: 'media',
      architecturalSummary: 'Recámara rectangular con piso laminado café claro.',
      estimationNotes: 'Escala estimada por puerta estándar.',
    },
    directionalSamples: [],
  });

  assert.equal(res.walls.length, 4);
  let totalDetails = 0;
  for (const w of res.walls) {
    assert.ok(w.colorHex && /^#[0-9a-f]{6}$/i.test(w.colorHex));
    assert.equal(w.textureKind, 'brick');
    assert.ok(w.start.x === w.end.x || w.start.z === w.end.z);
    if (w.details) {
      totalDetails += w.details.length;
      for (const d of w.details) {
        assert.ok(d.inwardSide === 1 || d.inwardSide === -1);
      }
    }
  }
  assert.equal(totalDetails, 2);
  assert.equal(res.location.surfaceColors?.floorHex, '#8b6f4e');
  assert.equal(res.location.surfaceColors?.ceilingHex, '#f1f5f9');
  assert.equal(res.location.surfaceColors?.floorMaterial, 'wood');
  assert.equal(res.location.surfaceColors?.wallHeight, 2.7);
  assert.equal(res.definedItems.length, 2);
  assert.equal(res.definedItems[0].widthM, 1.65);
  assert.equal(res.definedItems[0].primaryColorHex, '#5c4033');
  assert.equal(res.definedItems[0].materialHint, 'wood');
  // Clamped safely inside bounds
  assert.ok(res.definedItems[1].position.x < 2.5);
  assert.ok(res.definedItems[1].position.z > -2.0);
  assert.equal(res.areaM2, 20);
  assert.equal(res.volumeM3, 54);
});

test('computeWallInwardSide points strictly inward regardless of wall segment winding', () => {
  const northLR = {
    id: 'n1',
    label: 'Norte',
    start: { x: -2, z: -2 },
    end: { x: 2, z: -2 },
    height: 2.7,
    thickness: 0.18,
    material: 'drywall' as const,
    attenuationDb: 4,
  };
  const southLR = {
    ...northLR,
    id: 's1',
    label: 'Sur',
    start: { x: -2, z: 2 },
    end: { x: 2, z: 2 },
  };
  assert.equal(computeWallInwardSide(northLR, { x: 0, z: 0 }), 1);
  assert.equal(computeWallInwardSide(southLR, { x: 0, z: 0 }), -1);
});

test('mergeLidarRefinementIntoAiScene preserves volumetric details and blends live RGB colors', () => {
  const base = buildRealistic3DModelFromAi({
    estimation: {
      roomName: 'Sala',
      shape: 'square',
      widthMeters: 4.5,
      depthMeters: 4.5,
      heightMeters: 2.7,
      wallMaterial: 'drywall',
      floorMaterial: 'marble',
      floorColorHex: '#cccccc',
      ceilingColorHex: '#ffffff',
      wallColors: {
        northHex: '#000000',
        eastHex: '#888888',
        southHex: '#888888',
        westHex: '#888888',
      },
      wallDetails: [
        {
          kind: 'painting',
          wallSide: 'north',
          offsetFrac: 0.5,
          widthM: 1.0,
          heightM: 0.7,
          elevationM: 1.3,
        },
      ],
      furniture: [
        { name: 'Sofá gris', category: 'mobiliario', x: 0, z: 0.5, y: 0.5 },
      ],
      measurementConfidence: 'media',
      architecturalSummary: 'Sala cuadrada.',
      estimationNotes: 'Escala visual.',
    },
    directionalSamples: [],
  });

  const merged = mergeLidarRefinementIntoAiScene({
    baseWalls: base.walls,
    baseLocations: [base.location],
    baseItems: base.definedItems,
    baseColoredPoints: base.coloredPoints,
    baseLidarPoints: base.lidarPoints,
    lidarWalls: [
      {
        id: 'lw-n',
        label: 'N',
        start: { x: -2, z: -2 },
        end: { x: 2, z: -2 },
        height: 2.7,
        thickness: 0.16,
        material: 'drywall',
        attenuationDb: 4,
        colorHex: '#ffffff',
      },
    ],
    lidarLocation: {
      id: 'll-1',
      name: 'Live',
      center: { x: 0, z: 0 },
      radiusMeters: 2.5,
      colorHex: '#06b6d4',
      surfaceColors: {
        floorHex: '#333333',
        ceilingHex: '#eeeeee',
        wallHeight: 2.7,
        minX: -2,
        maxX: 2,
        minZ: -2,
        maxZ: 2,
      },
      createdAt: 1,
    },
    lidarColoredPoints: [{ x: 0, y: 1, z: -2, r: 0.5, g: 0.5, b: 0.5 }],
    lidarPoints: [{ x: 0, y: 1, z: -2, intensity: 0.9 }],
    colorBlendWeight: 0.5,
  });

  assert.equal(merged.definedItems.length, 1);
  assert.equal(merged.definedItems[0].name, 'Sofá gris');
  assert.equal(merged.calibratedWallCount, 1);
  assert.equal(merged.addedDepthPoints, 2);
  // North wall preserved its painting AND blended #000000 -> #ffffff by 0.5 => ~#808080
  const northWall = merged.walls.find((w) => (w.details?.length ?? 0) > 0);
  assert.ok(northWall);
  assert.equal(northWall.details?.[0].kind, 'painting');
  assert.equal(northWall.colorHex, '#808080');
  assert.equal(merged.locations[0].surfaceColors?.floorMaterial, 'marble');
  assert.notEqual(merged.locations[0].surfaceColors?.floorHex, '#cccccc');
});

test('computeRoomCornerVertices and snapPointToWallCorner snap clicks to exact 3D corners', () => {
  const walls = [
    {
      id: 'w1',
      label: 'Norte',
      start: { x: -2.5, z: -2.0 },
      end: { x: 2.5, z: -2.0 },
      height: 2.7,
      thickness: 0.18,
      material: 'drywall' as const,
      attenuationDb: 4,
    },
    {
      id: 'w2',
      label: 'Este',
      start: { x: 2.5, z: -2.0 },
      end: { x: 2.5, z: 2.0 },
      height: 2.7,
      thickness: 0.18,
      material: 'drywall' as const,
      attenuationDb: 4,
    },
  ];
  const corners = computeRoomCornerVertices(walls);
  assert.equal(corners.length, 3);
  const snapped = snapPointToWallCorner({ x: 2.28, z: -1.82 }, walls, 0.85);
  assert.equal(snapped.snapped, true);
  assert.equal(snapped.x, 2.5);
  assert.equal(snapped.z, -2.0);

  const far = snapPointToWallCorner({ x: 0, z: 0 }, walls, 0.85);
  assert.equal(far.snapped, false);

  const lengths = computeWallSegmentLengths(walls);
  assert.equal(lengths[0].lengthM, 5);
  assert.equal(lengths[1].lengthM, 4);
});
