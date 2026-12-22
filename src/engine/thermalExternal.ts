export type ThermalCameraProtocol =
  | 'uvc_radiometric_bridge'
  | 'flir_lepton_json'
  | 'seek_thermal_csv'
  | 'hikmicro_lan_json';

export interface ExternalThermalFrame {
  cameraModel: string;
  protocol: ThermalCameraProtocol;
  width: number;
  height: number;
  emissivity: number;
  /** Real radiometric temperatures in degrees Celsius, row-major width*height */
  temperaturesCelsius: Float32Array;
  minCelsius: number;
  maxCelsius: number;
  avgCelsius: number;
  hotspotNormalized: { x: number; y: number; celsius: number };
  capturedAt: number;
  isRadiometricReal: true;
}

export interface ExternalThermalBridgeStatus {
  connected: boolean;
  cameraModel: string | null;
  protocol: ThermalCameraProtocol | null;
  driverVerified: boolean;
  limitations: string;
}

/**
 * Parses real external radiometric thermal camera matrices from documented JSON or CSV payloads
 * (never from RGB pixel luminance).
 */
export function parseExternalThermalMatrixPayload(
  rawText: string,
  protocol: ThermalCameraProtocol = 'flir_lepton_json',
  emissivity = 0.95
): ExternalThermalFrame {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('La trama de cámara térmica externa está vacía.');
  }

  let width = 0;
  let height = 0;
  let values: number[] = [];
  let model = 'Módulo Térmico Externo';
  let parsedEmissivity = emissivity;

  if (trimmed.startsWith('{')) {
    const obj = JSON.parse(trimmed) as {
      cameraModel?: string;
      model?: string;
      width?: number;
      height?: number;
      emissivity?: number;
      temperaturesCelsius?: number[];
      matrix?: number[][];
      data?: number[];
    };
    model = obj.cameraModel || obj.model || model;
    if (typeof obj.emissivity === 'number' && obj.emissivity > 0.1 && obj.emissivity <= 1) {
      parsedEmissivity = obj.emissivity;
    }
    if (Array.isArray(obj.matrix) && obj.matrix.length > 0 && Array.isArray(obj.matrix[0])) {
      height = obj.matrix.length;
      width = obj.matrix[0].length;
      values = obj.matrix.flat().map(Number);
    } else {
      const flat = obj.temperaturesCelsius || obj.data || [];
      values = flat.map(Number);
      width = obj.width || Math.round(Math.sqrt(values.length)) || 1;
      height = obj.height || Math.ceil(values.length / Math.max(1, width));
    }
  } else {
    // CSV / TSV 2D temperature matrix in degrees Celsius
    const rows = trimmed
      .split(/\r?\n/)
      .map((r) => r.trim())
      .filter((r) => r && !r.startsWith('#'));
    const parsedRows = rows.map((r) =>
      r
        .split(/[\s,;]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n))
    ).filter((r) => r.length > 0);
    if (parsedRows.length === 0) {
      throw new Error('CSV térmico sin valores numéricos °C válidos.');
    }
    height = parsedRows.length;
    width = Math.max(...parsedRows.map((r) => r.length));
    for (const r of parsedRows) {
      for (let x = 0; x < width; x++) {
        values.push(r[x] ?? r[r.length - 1] ?? 22);
      }
    }
  }

  const valid = values.filter((v) => Number.isFinite(v) && v >= -60 && v <= 1200);
  if (valid.length < 4 || width < 2 || height < 2) {
    throw new Error('Se requiere una matriz térmica radiométrica mínima de 2×2 valores en °C.');
  }

  const len = width * height;
  const temps = new Float32Array(len);
  let minC = Infinity;
  let maxC = -Infinity;
  let sum = 0;
  let hotIdx = 0;

  for (let i = 0; i < len; i++) {
    const val = Number.isFinite(values[i]) ? values[i] : valid[0];
    temps[i] = val;
    sum += val;
    if (val < minC) minC = val;
    if (val > maxC) {
      maxC = val;
      hotIdx = i;
    }
  }

  const hotX = (hotIdx % width) / Math.max(1, width - 1);
  const hotY = Math.floor(hotIdx / width) / Math.max(1, height - 1);

  return {
    cameraModel: model,
    protocol,
    width,
    height,
    emissivity: parsedEmissivity,
    temperaturesCelsius: temps,
    minCelsius: Number(minC.toFixed(2)),
    maxCelsius: Number(maxC.toFixed(2)),
    avgCelsius: Number((sum / len).toFixed(2)),
    hotspotNormalized: {
      x: Number(hotX.toFixed(3)),
      y: Number(hotY.toFixed(3)),
      celsius: Number(maxC.toFixed(2)),
    },
    capturedAt: Date.now(),
    isRadiometricReal: true,
  };
}

/**
 * Renders an authentic radiometric Celsius frame using Ironbow false-color scale.
 */
export function renderRadiometricThermalRgba(frame: ExternalThermalFrame): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(frame.width * frame.height * 4);
  const span = Math.max(0.5, frame.maxCelsius - frame.minCelsius);
  for (let i = 0; i < frame.width * frame.height; i++) {
    const norm = Math.max(0, Math.min(1, (frame.temperaturesCelsius[i] - frame.minCelsius) / span));
    let r = 0;
    let g = 0;
    let b = 0;
    if (norm < 0.25) {
      const t = norm / 0.25;
      r = Math.round(t * 70);
      g = Math.round(t * 15);
      b = Math.round(45 + t * 140);
    } else if (norm < 0.55) {
      const t = (norm - 0.25) / 0.3;
      r = Math.round(70 + t * 165);
      g = Math.round(15 + t * 45);
      b = Math.round(185 - t * 115);
    } else if (norm < 0.85) {
      const t = (norm - 0.55) / 0.3;
      r = Math.round(235 + t * 20);
      g = Math.round(60 + t * 150);
      b = Math.round(70 - t * 50);
    } else {
      const t = (norm - 0.85) / 0.15;
      r = 255;
      g = Math.round(210 + t * 45);
      b = Math.round(20 + t * 225);
    }
    const p = i * 4;
    rgba[p] = r;
    rgba[p + 1] = g;
    rgba[p + 2] = b;
    rgba[p + 3] = 255;
  }
  return rgba;
}
