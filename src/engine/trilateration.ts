import type { MeshAnchorNode, Vec3 } from './types';

/**
 * Log-distance path loss model:
 * RSSI = TxPower - 10 * n * log10(d)
 * Solving for d: d = 10 ^ ((TxPower - RSSI) / (10 * n))
 */
export function rssiToDistanceMeters(
  rssiDbm: number,
  txPowerDbm = -38,
  pathLossExponent = 2.4
): number {
  const clampedRssi = Math.max(-105, Math.min(-15, rssiDbm));
  const exponent = (txPowerDbm - clampedRssi) / (10 * Math.max(1.2, pathLossExponent));
  return Math.max(0.25, Math.min(60, Math.pow(10, exponent)));
}

export function distance3D(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export interface TrilaterationAnchorMeasurement {
  position: Vec3;
  distanceMeters: number;
  weight?: number;
}

export interface TrilaterationResult {
  position: Vec3;
  residualErrorMeters: number;
  confidence: number;
}

/**
 * 3D damped Gauss-Newton least-squares trilateration.
 * Resolves (x, y_elevation, z) from >= 3 anchor distance estimates.
 */
export function trilaterate3D(
  measurements: TrilaterationAnchorMeasurement[],
  initialGuess: Vec3 = { x: 0, y: 1.2, z: 0 },
  iterations = 18
): TrilaterationResult {
  if (measurements.length === 0) {
    return {
      position: { ...initialGuess },
      residualErrorMeters: 99,
      confidence: 0,
    };
  }

  let x = initialGuess.x;
  let y = initialGuess.y;
  let z = initialGuess.z;

  // If fewer than 3 anchors, return weighted centroid fallback
  if (measurements.length < 3) {
    let wSum = 0;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const m of measurements) {
      const w = (m.weight ?? 1) / Math.max(0.5, m.distanceMeters);
      wSum += w;
      sx += m.position.x * w;
      sy += m.position.y * w;
      sz += m.position.z * w;
    }
    return {
      position: { x: sx / wSum, y: sy / wSum, z: sz / wSum },
      residualErrorMeters: 2.5,
      confidence: 35,
    };
  }

  const stepDamping = 0.65;

  for (let iter = 0; iter < iterations; iter++) {
    // Accumulate J^T * W * J (3x3) and J^T * W * r (3x1)
    let h00 = 1e-4, h01 = 0, h02 = 0;
    let h11 = 1e-4, h12 = 0;
    let h22 = 1e-4;
    let g0 = 0, g1 = 0, g2 = 0;

    for (const m of measurements) {
      const dx = x - m.position.x;
      const dy = y - m.position.y;
      const dz = z - m.position.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-3;
      const w = m.weight ?? 1 / Math.max(0.75, m.distanceMeters);
      const residual = dist - m.distanceMeters;

      const jx = dx / dist;
      const jy = dy / dist;
      const jz = dz / dist;

      h00 += w * jx * jx;
      h01 += w * jx * jy;
      h02 += w * jx * jz;
      h11 += w * jy * jy;
      h12 += w * jy * jz;
      h22 += w * jz * jz;

      g0 += w * jx * residual;
      g1 += w * jy * residual;
      g2 += w * jz * residual;
    }

    // Solve 3x3 symmetric linear system H * delta = -g using Cramer's rule
    const det =
      h00 * (h11 * h22 - h12 * h12) -
      h01 * (h01 * h22 - h12 * h02) +
      h02 * (h01 * h12 - h11 * h02);

    if (Math.abs(det) < 1e-9) break;

    const inv00 = (h11 * h22 - h12 * h12) / det;
    const inv01 = (h02 * h12 - h01 * h22) / det;
    const inv02 = (h01 * h12 - h02 * h11) / det;
    const inv11 = (h00 * h22 - h02 * h02) / det;
    const inv12 = (h02 * h01 - h00 * h12) / det;
    const inv22 = (h00 * h11 - h01 * h01) / det;

    const dxStep = -(inv00 * g0 + inv01 * g1 + inv02 * g2) * stepDamping;
    const dyStep = -(inv01 * g0 + inv11 * g1 + inv12 * g2) * stepDamping;
    const dzStep = -(inv02 * g0 + inv12 * g1 + inv22 * g2) * stepDamping;

    x += Math.max(-2, Math.min(2, dxStep));
    y = Math.max(0.05, Math.min(4.2, y + Math.max(-1.5, Math.min(1.5, dyStep))));
    z += Math.max(-2, Math.min(2, dzStep));
  }

  let sqErr = 0;
  for (const m of measurements) {
    const d = distance3D({ x, y, z }, m.position);
    sqErr += (d - m.distanceMeters) ** 2;
  }
  const rmse = Math.sqrt(sqErr / measurements.length);
  const confidence = Math.round(Math.max(12, Math.min(99, 100 - rmse * 24)));

  return {
    position: {
      x: Number(x.toFixed(3)),
      y: Number(y.toFixed(3)),
      z: Number(z.toFixed(3)),
    },
    residualErrorMeters: Number(rmse.toFixed(3)),
    confidence,
  };
}

export function estimateRssiFromAnchors(
  target: Vec3,
  anchors: MeshAnchorNode[],
  wallLossDb = 0
): TrilaterationAnchorMeasurement[] {
  return anchors
    .filter((a) => a.online)
    .map((anchor, idx) => {
      const trueDist = Math.max(0.3, distance3D(target, anchor.position));
      // Compensate calibrated partition loss with subtle realistic multipath residual
      const multipathBiasDb = Math.sin(idx * 2.1 + target.x) * Math.min(0.8, wallLossDb * 0.08);
      const simulatedRssi =
        anchor.txPowerDbm - 10 * 2.35 * Math.log10(trueDist) - multipathBiasDb;
      const estimatedDist = rssiToDistanceMeters(simulatedRssi, anchor.txPowerDbm, 2.35);
      return {
        position: anchor.position,
        distanceMeters: estimatedDist,
        weight: 1 / Math.max(0.6, estimatedDist),
      };
    });
}

export function computeSignalVariation(history: number[], currentDbm: number): {
  deltaDbm: number;
  variance: number;
  isMoving: boolean;
} {
  if (history.length === 0) {
    return { deltaDbm: 0, variance: 0, isMoving: false };
  }
  const prev = history[history.length - 1];
  const deltaDbm = Number((currentDbm - prev).toFixed(2));
  const slice = history.slice(-8);
  const mean = slice.reduce((acc, v) => acc + v, 0) / slice.length;
  const variance =
    slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / slice.length;
  return {
    deltaDbm,
    variance: Number(variance.toFixed(2)),
    isMoving: Math.abs(deltaDbm) >= 1.4 || variance >= 2.2,
  };
}

export interface ProjectedArPoint {
  screenX: number; // pixels
  screenY: number; // pixels
  distanceMeters: number;
  bearingDeg: number;
  inView: boolean;
}

/**
 * Projects a 3D world target onto the optical camera 2D plane given rig position,
 * yaw/pitch orientation, and horizontal FOV.
 */
export function projectWorldToCamera2D(
  worldPos: Vec3,
  rigPos: Vec3,
  yawDeg: number,
  pitchDeg: number,
  fovDeg: number,
  viewportW: number,
  viewportH: number
): ProjectedArPoint {
  const dx = worldPos.x - rigPos.x;
  const dy = worldPos.y - rigPos.y;
  const dz = worldPos.z - rigPos.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

  // Bearing in XZ plane (0 deg = -Z forward)
  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;

  // Rotate world vector into camera space (Y-up, -Z forward)
  const cosY = Math.cos(-yawRad);
  const sinY = Math.sin(-yawRad);
  const rx = dx * cosY - dz * sinY;
  const rz = dx * sinY + dz * cosY;

  const cosP = Math.cos(-pitchRad);
  const sinP = Math.sin(-pitchRad);
  const ry = dy * cosP - rz * sinP;
  const cz = dy * sinP + rz * cosP;

  // Forward is -Z
  const forwardDepth = -cz;
  const bearingDeg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

  if (forwardDepth <= 0.25) {
    return {
      screenX: -999,
      screenY: -999,
      distanceMeters: Number(dist.toFixed(2)),
      bearingDeg: Number(bearingDeg.toFixed(1)),
      inView: false,
    };
  }

  const fovRad = (fovDeg * Math.PI) / 180;
  const focal = (viewportW * 0.5) / Math.tan(fovRad * 0.5);
  const screenX = viewportW * 0.5 + (rx / forwardDepth) * focal;
  const screenY = viewportH * 0.5 - (ry / forwardDepth) * focal;

  const inView =
    screenX >= -40 &&
    screenX <= viewportW + 40 &&
    screenY >= -40 &&
    screenY <= viewportH + 40;

  return {
    screenX,
    screenY,
    distanceMeters: Number(dist.toFixed(2)),
    bearingDeg: Number(bearingDeg.toFixed(1)),
    inView,
  };
}
