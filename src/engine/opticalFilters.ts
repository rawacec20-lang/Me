import type {
  IrHotspot,
  OpticalLensMode,
  OpticalMotionCluster,
  OpticalStructureRay,
} from './types';

export interface OpticalFilterSpec {
  id: OpticalLensMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const OPTICAL_LENS_SPECS: OpticalFilterSpec[] = [
  {
    id: 'normal',
    label: 'Óptico HD',
    shortLabel: 'Normal',
    description: 'Captura directa sin alteración cromática con telemetría AR superpuesta.',
  },
  {
    id: 'low_light',
    label: 'Baja Luz Boost',
    shortLabel: 'Baja Luz',
    description: 'Amplificación de ganancia ISO digital y realce gamma para entornos oscuros.',
  },
  {
    id: 'night_vision',
    label: 'Visión Nocturna',
    shortLabel: 'Nocturna',
    description: 'Fósforo P43 de alto contraste para reconocimiento de siluetas en penumbra.',
  },
  {
    id: 'ir_detector',
    label: 'Detector Infrarrojo',
    shortLabel: 'IR 850nm',
    description: 'Aísla picos espectrales blanco-violeta emitidos por LEDs infrarrojos ocultos.',
  },
  {
    id: 'thermal_emf',
    label: 'Falso Color Digital',
    shortLabel: 'Falso Color',
    description: 'Mapeo digital de falso color por luminancia RGB (NO mide temperatura °C real; requiere cámara térmica externa).',
  },
  {
    id: 'sonar_xray',
    label: 'Contorno Sonar X',
    shortLabel: 'Sonar X',
    description: 'Extracción de bordes Sobel estilo vector táctico para ver contornos estructurales.',
  },
];

/**
 * Estimates mean perceptual luminance (0..255) on a strided pixel sample.
 */
export function measureMeanLuminance(data: Uint8ClampedArray, stride = 16): number {
  if (data.length < 4) return 0;
  let sum = 0;
  let count = 0;
  const step = Math.max(4, stride * 4);
  for (let i = 0; i < data.length; i += step) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Auto-Filter state machine: switches lens mode automatically in extreme low-light
 * or when active near-IR emitters are detected.
 */
export function selectAutoFilter(
  meanLuminance: number,
  irHotspotCount: number,
  fallbackMode: OpticalLensMode
): OpticalLensMode {
  if (irHotspotCount > 0) {
    return 'ir_detector';
  }
  if (meanLuminance < 28) {
    return 'night_vision';
  }
  if (meanLuminance < 62) {
    return 'low_light';
  }
  return fallbackMode;
}

/**
 * Scans frame pixels for high-intensity near-IR LED glare signatures (bright core with
 * subtle violet/magenta/white spectral bleed characteristic of 850nm/940nm illuminators).
 */
export function detectIrHotspots(
  data: Uint8ClampedArray,
  width: number,
  height: number
): IrHotspot[] {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return [];

  // Divide into a 16x12 grid to cluster hotspots fast in real time
  const cols = 16;
  const rows = 12;
  const cellW = Math.max(1, Math.floor(width / cols));
  const cellH = Math.max(1, Math.floor(height / rows));
  const hotspots: IrHotspot[] = [];

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let irHits = 0;
      let sampleTotal = 0;
      let peakIntensity = 0;

      const startY = gy * cellH;
      const startX = gx * cellW;

      for (let y = startY; y < Math.min(height, startY + cellH); y += 2) {
        for (let x = startX; x < Math.min(width, startX + cellW); x += 2) {
          const idx = (y * width + x) * 4;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          sampleTotal += 1;

          // Near-IR CMOS sensors exhibit either bright white-purple saturation (R>220, B>215)
          // or distinct purple-magenta dominance (R>150, B>175, G < R*0.85)
          const isPurpleIrBleed = r > 145 && b > 170 && g < Math.min(r, b) * 0.88;
          const isIrCore = r > 235 && b > 235 && g > 205;
          if (isPurpleIrBleed || isIrCore) {
            irHits += 1;
            const lum = (r + b + g) / 3;
            if (lum > peakIntensity) peakIntensity = lum;
          }
        }
      }

      if (sampleTotal > 0 && irHits / sampleTotal >= 0.08) {
        const normX = (gx + 0.5) / cols;
        const normY = (gy + 0.5) / rows;
        // Merge with adjacent hotspot if close
        const nearby = hotspots.find(
          (h) => Math.hypot(h.x - normX, h.y - normY) < 0.14
        );
        const intensity = Math.round(Math.min(100, (peakIntensity / 255) * 100));
        if (nearby) {
          nearby.x = (nearby.x + normX) * 0.5;
          nearby.y = (nearby.y + normY) * 0.5;
          nearby.intensity = Math.max(nearby.intensity, intensity);
          nearby.radius = Math.min(0.11, nearby.radius + 0.015);
        } else {
          hotspots.push({
            id: `ir-${gx}-${gy}`,
            x: Number(normX.toFixed(3)),
            y: Number(normY.toFixed(3)),
            radius: 0.055,
            intensity,
            wavelengthEst: intensity > 88 ? '850 nm' : '940 nm',
          });
        }
      }
    }
  }

  return hotspots.slice(0, 6);
}

/**
 * Detects real frame-to-frame optical motion clusters on a downsampled luminance grid.
 */
export function detectOpticalMotion(
  prevLuma: Uint8Array | null,
  data: Uint8ClampedArray,
  width: number,
  height: number
): { lumaBuffer: Uint8Array; clusters: OpticalMotionCluster[] } {
  const sampleCols = 32;
  const sampleRows = 24;
  const lumaBuffer = new Uint8Array(sampleCols * sampleRows);
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return { lumaBuffer, clusters: [] };
  }

  const diffGrid = new Float32Array(sampleCols * sampleRows);
  for (let sy = 0; sy < sampleRows; sy++) {
    const py = Math.min(height - 1, Math.floor(((sy + 0.5) / sampleRows) * height));
    for (let sx = 0; sx < sampleCols; sx++) {
      const px = Math.min(width - 1, Math.floor(((sx + 0.5) / sampleCols) * width));
      const pIdx = (py * width + px) * 4;
      const lum = Math.round(
        0.2126 * data[pIdx] + 0.7152 * data[pIdx + 1] + 0.0722 * data[pIdx + 2]
      );
      const cellIdx = sy * sampleCols + sx;
      lumaBuffer[cellIdx] = lum;
      if (prevLuma && prevLuma.length === lumaBuffer.length) {
        diffGrid[cellIdx] = Math.abs(lum - prevLuma[cellIdx]);
      }
    }
  }

  if (!prevLuma || prevLuma.length !== lumaBuffer.length) {
    return { lumaBuffer, clusters: [] };
  }

  // Group into 4x3 coarse quadrants to locate real motion centroids
  const qCols = 4;
  const qRows = 3;
  const cellPerCol = sampleCols / qCols;
  const cellPerRow = sampleRows / qRows;
  const clusters: OpticalMotionCluster[] = [];

  for (let qy = 0; qy < qRows; qy++) {
    for (let qx = 0; qx < qCols; qx++) {
      let activeCount = 0;
      let totalCells = 0;
      let sumX = 0;
      let sumY = 0;
      let sumDiff = 0;

      for (let sy = qy * cellPerRow; sy < (qy + 1) * cellPerRow; sy++) {
        for (let sx = qx * cellPerCol; sx < (qx + 1) * cellPerCol; sx++) {
          const d = diffGrid[sy * sampleCols + sx];
          totalCells += 1;
          if (d >= 22) {
            activeCount += 1;
            sumX += (sx + 0.5) / sampleCols;
            sumY += (sy + 0.5) / sampleRows;
            sumDiff += d;
          }
        }
      }

      const ratio = activeCount / Math.max(1, totalCells);
      if (ratio >= 0.14 && ratio <= 0.92) {
        const cx = sumX / activeCount;
        const cy = sumY / activeCount;
        const intensity = Math.min(100, Math.round((sumDiff / activeCount) * 1.4));
        const nearby = clusters.find((c) => Math.hypot(c.x - cx, c.y - cy) < 0.28);
        if (nearby) {
          nearby.x = (nearby.x + cx) * 0.5;
          nearby.y = (nearby.y + cy) * 0.5;
          nearby.intensity = Math.max(nearby.intensity, intensity);
          nearby.areaRatio = Math.min(1, nearby.areaRatio + ratio * 0.25);
        } else {
          clusters.push({
            id: `opt-motion-${qx}-${qy}`,
            x: Number(cx.toFixed(3)),
            y: Number(cy.toFixed(3)),
            intensity,
            areaRatio: Number((ratio / (qCols * qRows)).toFixed(3)),
          });
        }
      }
    }
  }

  return { lumaBuffer, clusters: clusters.slice(0, 3) };
}

/**
 * Applies real-time pixel filtering on RGBA Canvas ImageData in-place.
 */
export function applyOpticalFilterToImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  mode: OpticalLensMode,
  gainBoost = 1.6
): void {
  if (mode === 'normal') return;

  const clampedGain = Math.max(1.0, Math.min(4.0, gainBoost));

  if (mode === 'sonar_xray') {
    // Fast Sobel-style edge wireframe pass using horizontal & vertical luminance gradients
    const copy = new Uint8ClampedArray(data);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = (y * width + x) * 4;
        const left = copy[(y * width + (x - 1)) * 4 + 1];
        const right = copy[(y * width + (x + 1)) * 4 + 1];
        const up = copy[((y - 1) * width + x) * 4 + 1];
        const down = copy[((y + 1) * width + x) * 4 + 1];
        const edge = Math.min(255, (Math.abs(right - left) + Math.abs(down - up)) * 2.4);
        const base = copy[idx + 1] * 0.12;
        data[idx] = Math.min(255, edge * 0.15 + base * 0.2);
        data[idx + 1] = Math.min(255, edge * 0.92 + base * 0.5);
        data[idx + 2] = Math.min(255, edge * 1.05 + base * 0.9);
      }
    }
    return;
  }

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    if (mode === 'low_light') {
      // Gamma lift + digital ISO amplification
      const boost = clampedGain;
      const lr = Math.pow(Math.min(1, (r * boost) / 255), 0.72) * 255;
      const lg = Math.pow(Math.min(1, (g * boost) / 255), 0.72) * 255;
      const lb = Math.pow(Math.min(1, (b * boost) / 255), 0.72) * 255;
      data[i] = lr;
      data[i + 1] = lg;
      data[i + 2] = lb;
    } else if (mode === 'night_vision') {
      // P43 green phosphor amplification
      const amp = Math.min(255, Math.pow(Math.min(1, (lum * clampedGain * 1.35) / 255), 0.65) * 255);
      data[i] = amp * 0.14;
      data[i + 1] = Math.min(255, amp * 1.08);
      data[i + 2] = amp * 0.28;
    } else if (mode === 'ir_detector') {
      // Suppress normal background, highlight near-IR violet/white spikes in crimson-amber
      const isIr =
        (r > 145 && b > 170 && g < Math.min(r, b) * 0.88) ||
        (r > 235 && b > 235 && g > 205);
      if (isIr) {
        data[i] = 255;
        data[i + 1] = 68;
        data[i + 2] = 68;
      } else {
        const muted = lum * 0.42;
        data[i] = muted * 0.55;
        data[i + 1] = muted * 0.72;
        data[i + 2] = muted * 0.95;
      }
    } else if (mode === 'thermal_emf') {
      // Ironbow-inspired false color thermal ramp
      const t = Math.min(1, (lum * (0.9 + clampedGain * 0.25)) / 255);
      if (t < 0.33) {
        const k = t / 0.33;
        data[i] = 18 + k * 75;
        data[i + 1] = 15 + k * 25;
        data[i + 2] = 65 + k * 145;
      } else if (t < 0.68) {
        const k = (t - 0.33) / 0.35;
        data[i] = 93 + k * 155;
        data[i + 1] = 40 + k * 85;
        data[i + 2] = 210 - k * 170;
      } else {
        const k = (t - 0.68) / 0.32;
        data[i] = 248;
        data[i + 1] = 125 + k * 125;
        data[i + 2] = 40 + k * 190;
      }
    }
  }
}

/**
 * Extracts real structural vertical/horizontal gradient rays across 12 azimuth columns
 * from a live camera frame to build 3D spatial contours & wall scans.
 */
export function extractCameraStructureRays(
  data: Uint8ClampedArray,
  width: number,
  height: number
): OpticalStructureRay[] {
  if (width < 24 || height < 24 || data.length < width * height * 4) return [];

  const columns = 12;
  const rays: OpticalStructureRay[] = [];
  const yStart = Math.floor(height * 0.2);
  const yEnd = Math.floor(height * 0.8);

  const colHalfSpan = Math.max(3, Math.floor(width / (columns * 2)));

  for (let c = 0; c < columns; c++) {
    const normX = (c + 0.5) / columns;
    const x = Math.max(colHalfSpan, Math.min(width - 1 - colHalfSpan, Math.floor(normX * width)));
    let edgeAccum = 0;
    let samples = 0;
    let lowerWeight = 0;

    for (let y = yStart; y < yEnd; y += 3) {
      const idxL = (y * width + (x - colHalfSpan)) * 4;
      const idxR = (y * width + (x + colHalfSpan)) * 4;
      const lumL = 0.2126 * data[idxL] + 0.7152 * data[idxL + 1] + 0.0722 * data[idxL + 2];
      const lumR = 0.2126 * data[idxR] + 0.7152 * data[idxR + 1] + 0.0722 * data[idxR + 2];
      const grad = Math.abs(lumR - lumL);
      edgeAccum += grad;
      if (y > height * 0.55) {
        lowerWeight += grad;
      }
      samples += 1;
    }

    const avgGrad = samples > 0 ? edgeAccum / samples : 0;
    const edgeStrength = Math.min(1, avgGrad / 45);
    if (edgeStrength >= 0.14) {
      const lowerRatio = edgeAccum > 1 ? lowerWeight / edgeAccum : 0.5;
      // Objects/walls closer fill more of lower frame; far walls concentrate near horizon
      const estDistanceMeters = Number(
        Math.max(1.4, Math.min(6.8, 5.4 - lowerRatio * 3.8 - edgeStrength * 0.9)).toFixed(2)
      );
      rays.push({
        normX: Number(normX.toFixed(3)),
        edgeStrength: Number(edgeStrength.toFixed(2)),
        estDistanceMeters,
      });
    }
  }

  return rays;
}

export interface OpticalAdjustments {
  exposureEv: number; // -2.0 .. +2.0 EV
  contrast: number; // 0.5 .. 2.0
  gain: number; // 0.6 .. 3.0
  sharpenAmount: number; // 0.0 .. 1.0 (digital focus / micro-contrast)
  denoiseAmount: number; // 0.0 .. 1.0 (spatial 3x3 smoothing blend)
}

export const DEFAULT_OPTICAL_ADJUSTMENTS: OpticalAdjustments = {
  exposureEv: 0,
  contrast: 1,
  gain: 1,
  sharpenAmount: 0,
  denoiseAmount: 0,
};

export interface ImageHistogramStats {
  lumaBins: number[]; // 256 bins normalized or raw counts
  rBins: number[];
  gBins: number[];
  bBins: number[];
  meanLuma: number;
  clippingLowPct: number;
  clippingHighPct: number;
  dynamicRangePct: number;
}

/**
 * Computes 256-bin RGB & Perceptual Luminance histogram plus shadow/highlight clipping stats.
 */
export function computeImageHistogram(
  data: Uint8ClampedArray,
  stride = 4
): ImageHistogramStats {
  const lumaBins = new Array<number>(256).fill(0);
  const rBins = new Array<number>(256).fill(0);
  const gBins = new Array<number>(256).fill(0);
  const bBins = new Array<number>(256).fill(0);
  if (data.length < 4) {
    return {
      lumaBins,
      rBins,
      gBins,
      bBins,
      meanLuma: 0,
      clippingLowPct: 0,
      clippingHighPct: 0,
      dynamicRangePct: 0,
    };
  }

  const step = Math.max(4, stride * 4);
  let samples = 0;
  let lumaSum = 0;
  let lowClip = 0;
  let highClip = 0;

  for (let i = 0; i < data.length; i += step) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = Math.max(0, Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    lumaBins[luma] += 1;
    rBins[r] += 1;
    gBins[g] += 1;
    bBins[b] += 1;
    lumaSum += luma;
    if (luma <= 4) lowClip += 1;
    if (luma >= 251) highClip += 1;
    samples += 1;
  }

  let nonZeroMin = 255;
  let nonZeroMax = 0;
  for (let b = 0; b < 256; b++) {
    if (lumaBins[b] > 0) {
      if (b < nonZeroMin) nonZeroMin = b;
      if (b > nonZeroMax) nonZeroMax = b;
    }
  }

  return {
    lumaBins,
    rBins,
    gBins,
    bBins,
    meanLuma: Number((lumaSum / Math.max(1, samples)).toFixed(1)),
    clippingLowPct: Number(((lowClip / Math.max(1, samples)) * 100).toFixed(1)),
    clippingHighPct: Number(((highClip / Math.max(1, samples)) * 100).toFixed(1)),
    dynamicRangePct:
      nonZeroMax >= nonZeroMin
        ? Number((((nonZeroMax - nonZeroMin) / 255) * 100).toFixed(1))
        : 0,
  };
}

/**
 * Applies physical/digital optical pre-processing: Exposure (2^EV), Contrast, Denoise, and Sharpen (focus).
 */
export function applyOpticalAdjustmentsToImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  adj: OpticalAdjustments
): void {
  const expScale = Math.pow(2, Math.max(-2.5, Math.min(2.5, adj.exposureEv)));
  const contrast = Math.max(0.4, Math.min(2.4, adj.contrast));
  const needsExposureContrast =
    Math.abs(adj.exposureEv) > 0.02 || Math.abs(contrast - 1) > 0.02;

  if (needsExposureContrast) {
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const scaled = data[i + c] * expScale;
        const contrasted = (scaled - 128) * contrast + 128;
        data[i + c] = Math.max(0, Math.min(255, Math.round(contrasted)));
      }
    }
  }

  // Optional 3x3 spatial denoise or unsharp focus pass
  const denoise = Math.max(0, Math.min(1, adj.denoiseAmount));
  const sharpen = Math.max(0, Math.min(1, adj.sharpenAmount));
  if ((denoise > 0.04 || sharpen > 0.04) && width >= 4 && height >= 4) {
    const src = new Uint8ClampedArray(data);
    const rowStride = width * 4;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * rowStride + x * 4;
        for (let c = 0; c < 3; c++) {
          const avg =
            (src[idx - rowStride + c] +
              src[idx + rowStride + c] +
              src[idx - 4 + c] +
              src[idx + 4 + c] +
              src[idx + c]) /
            5;
          let val = src[idx + c];
          if (denoise > 0.04) {
            val = val * (1 - denoise) + avg * denoise;
          }
          if (sharpen > 0.04) {
            val = val + (val - avg) * (sharpen * 1.8);
          }
          data[idx + c] = Math.max(0, Math.min(255, Math.round(val)));
        }
      }
    }
  }
}

export interface OpticalComparisonMetrics {
  meanAbsDiff: number;
  rmsDiff: number;
  changedPixelPct: number;
  diffRgba: Uint8ClampedArray;
}

/**
 * Compares two optical captures pixel-by-pixel of identical dimensions to quantify temporal change.
 */
export function compareOpticalFrames(
  frameA: Uint8ClampedArray,
  frameB: Uint8ClampedArray,
  width: number,
  height: number,
  changeThreshold = 24
): OpticalComparisonMetrics {
  const pixelCount = Math.min(width * height, Math.floor(frameA.length / 4), Math.floor(frameB.length / 4));
  const diffRgba = new Uint8ClampedArray(pixelCount * 4);
  if (pixelCount === 0) {
    return { meanAbsDiff: 0, rmsDiff: 0, changedPixelPct: 0, diffRgba };
  }

  let absSum = 0;
  let sqSum = 0;
  let changed = 0;

  for (let p = 0; p < pixelCount; p++) {
    const i = p * 4;
    const lumA = 0.2126 * frameA[i] + 0.7152 * frameA[i + 1] + 0.0722 * frameA[i + 2];
    const lumB = 0.2126 * frameB[i] + 0.7152 * frameB[i + 1] + 0.0722 * frameB[i + 2];
    const d = Math.abs(lumB - lumA);
    absSum += d;
    sqSum += d * d;
    if (d >= changeThreshold) {
      changed += 1;
      const heat = Math.min(255, Math.round((d / 160) * 255));
      diffRgba[i] = 255;
      diffRgba[i + 1] = Math.max(20, 210 - heat);
      diffRgba[i + 2] = 48;
      diffRgba[i + 3] = 255;
    } else {
      const base = Math.round(lumB * 0.45);
      diffRgba[i] = base * 0.6;
      diffRgba[i + 1] = base * 0.85;
      diffRgba[i + 2] = base;
      diffRgba[i + 3] = 255;
    }
  }

  return {
    meanAbsDiff: Number((absSum / pixelCount).toFixed(2)),
    rmsDiff: Number(Math.sqrt(sqSum / pixelCount).toFixed(2)),
    changedPixelPct: Number(((changed / pixelCount) * 100).toFixed(1)),
    diffRgba,
  };
}

