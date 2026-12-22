import type { RfLocationSnapshot } from './experimentDb';
import type { RfEmitter } from './types';

export interface PathLossCalibration {
  txPowerAt1mDbm: number;
  pathLossExponent: number;
  shadowingSigmaDb: number;
  calibrated: boolean;
}

export const DEFAULT_PATH_LOSS_CALIBRATION: PathLossCalibration = {
  txPowerAt1mDbm: -45,
  pathLossExponent: 2.4,
  shadowingSigmaDb: 4.5,
  calibrated: false,
};

export interface DistanceUncertaintyEstimate {
  distanceMeters: number;
  minMeters: number;
  maxMeters: number;
  uncertaintyMeters: number;
  modelEquation: string;
  calibrationStatus: string;
}

/**
 * Estimates distance from RSSI (dBm) using the Log-Distance Path Loss model
 * with explicit shadowing sigma (dB) uncertainty bounds.
 * Strictly never claims exact distance from raw RSSI alone.
 */
export function estimateDistanceWithUncertainty(
  rssiDbm: number,
  calibration: PathLossCalibration = DEFAULT_PATH_LOSS_CALIBRATION
): DistanceUncertaintyEstimate {
  const n = Math.max(1.2, Math.min(5.0, calibration.pathLossExponent));
  const p0 = calibration.txPowerAt1mDbm;
  const sigma = Math.max(0.5, Math.min(14.0, calibration.shadowingSigmaDb));

  const rawDist = Math.pow(10, (p0 - rssiDbm) / (10 * n));
  const rawMin = Math.pow(10, (p0 - (rssiDbm + sigma)) / (10 * n));
  const rawMax = Math.pow(10, (p0 - (rssiDbm - sigma)) / (10 * n));

  const clampD = (v: number) => Number(Math.max(0.15, Math.min(85, v)).toFixed(2));
  const d = clampD(rawDist);
  const dMin = clampD(rawMin);
  const dMax = clampD(rawMax);
  const delta = Number(Math.max(Math.abs(d - dMin), Math.abs(dMax - d)).toFixed(2));

  return {
    distanceMeters: d,
    minMeters: dMin,
    maxMeters: dMax,
    uncertaintyMeters: delta,
    modelEquation: `Log-Distance d = 10^((${p0} - RSSI) / (10·${n.toFixed(2)})) · σ=±${sigma.toFixed(1)} dB`,
    calibrationStatus: calibration.calibrated
      ? 'Calibrado en sitio'
      : 'Sin calibración in-situ (parámetros nominales interiores)',
  };
}

export interface SdrHardwareSpec {
  id: string;
  model: string;
  manufacturer: string;
  vendorId: number;
  productId: number;
  driverSdk: string;
  freqRangeMhz: string;
  maxSampleRateMhz: number;
  verifiedCompatibility: boolean;
}

export const SUPPORTED_SDR_HARDWARE: SdrHardwareSpec[] = [
  {
    id: 'rtlsdr-rtl2832u',
    model: 'RTL-SDR Blog V3 / V4 (RTL2832U)',
    manufacturer: 'Realtek / RTL-SDR',
    vendorId: 0x0bda,
    productId: 0x2838,
    driverSdk: 'librtlsdr / WebUSB RTL2832U',
    freqRangeMhz: '24 – 1766 MHz',
    maxSampleRateMhz: 2.4,
    verifiedCompatibility: true,
  },
  {
    id: 'hackrf-one',
    model: 'HackRF One',
    manufacturer: 'Great Scott Gadgets',
    vendorId: 0x1d50,
    productId: 0x6089,
    driverSdk: 'libhackrf / hackrf_sweep',
    freqRangeMhz: '1 – 6000 MHz',
    maxSampleRateMhz: 20.0,
    verifiedCompatibility: true,
  },
  {
    id: 'airspy-r2',
    model: 'Airspy R2 / Mini',
    manufacturer: 'Airspy',
    vendorId: 0x1d50,
    productId: 0x60a1,
    driverSdk: 'libairspy / SoapyAirspy',
    freqRangeMhz: '24 – 1800 MHz',
    maxSampleRateMhz: 10.0,
    verifiedCompatibility: true,
  },
  {
    id: 'sdrplay-rsp1a',
    model: 'SDRplay RSP1A',
    manufacturer: 'SDRplay',
    vendorId: 0x1df7,
    productId: 0x3000,
    driverSdk: 'SDRplay API v3 / SoapySDRPlay3',
    freqRangeMhz: '0.001 – 2000 MHz',
    maxSampleRateMhz: 10.0,
    verifiedCompatibility: true,
  },
];

export interface DetectedUsbSdr {
  spec: SdrHardwareSpec;
  productName: string;
  serialNumber?: string;
}

export interface SdrSpectrumFrame {
  sourceModel: string;
  centerFreqMhz: number;
  bandwidthMhz: number;
  binsDb: number[];
  noiseFloorDb: number;
  peakFreqMhz: number;
  peakPowerDb: number;
  timestamp: number;
  acquisitionMethod: 'webusb_sdr' | 'bridge_sdr' | 'captured_fft_file';
}

interface NavigatorUsbMinimal {
  usb?: {
    getDevices: () => Promise<Array<{ vendorId: number; productId: number; productName?: string; serialNumber?: string }>>;
    requestDevice: (opts: { filters: Array<{ vendorId: number; productId?: number }> }) => Promise<{
      vendorId: number;
      productId: number;
      productName?: string;
      serialNumber?: string;
    }>;
  };
}

export async function probeWebUsbSdrDevices(): Promise<DetectedUsbSdr[]> {
  if (typeof navigator === 'undefined') return [];
  const usb = (navigator as Navigator & NavigatorUsbMinimal).usb;
  if (!usb) return [];
  try {
    const devs = await usb.getDevices();
    const matched: DetectedUsbSdr[] = [];
    for (const d of devs) {
      const spec = SUPPORTED_SDR_HARDWARE.find(
        (s) => s.vendorId === d.vendorId && s.productId === d.productId
      );
      if (spec) {
        matched.push({
          spec,
          productName: d.productName || spec.model,
          serialNumber: d.serialNumber,
        });
      }
    }
    return matched;
  } catch {
    return [];
  }
}

export async function requestWebUsbSdrDevice(): Promise<DetectedUsbSdr | null> {
  if (typeof navigator === 'undefined') return null;
  const usb = (navigator as Navigator & NavigatorUsbMinimal).usb;
  if (!usb) {
    throw new Error(
      'WebUSB no está disponible en este navegador (compatible en Chrome/Edge de escritorio o Android con OTG).'
    );
  }
  const device = await usb.requestDevice({
    filters: SUPPORTED_SDR_HARDWARE.map((s) => ({
      vendorId: s.vendorId,
      productId: s.productId,
    })),
  });
  const spec = SUPPORTED_SDR_HARDWARE.find(
    (s) => s.vendorId === device.vendorId && s.productId === device.productId
  );
  if (!spec) {
    throw new Error(
      `Dispositivo USB (${device.vendorId.toString(16)}:${device.productId.toString(16)}) no está en la lista de SDKs SDR verificados.`
    );
  }
  return {
    spec,
    productName: device.productName || spec.model,
    serialNumber: device.serialNumber,
  };
}

/**
 * Parses authentic SDR FFT spectrum files (`rtl_power` / `hackrf_sweep` CSV rows or JSON captures).
 * Returns null instead of fabricating synthetic spectra on invalid input.
 */
export function parseSdrSpectrumPayload(
  rawText: string,
  fileName = 'capture'
): SdrSpectrumFrame | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as {
        sourceModel?: string;
        centerFreqMhz?: number;
        bandwidthMhz?: number;
        binsDb?: number[];
      };
      if (!Array.isArray(obj.binsDb) || obj.binsDb.length < 4) return null;
      const bins = obj.binsDb
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n));
      if (bins.length < 4) return null;

      const center = Number.isFinite(obj.centerFreqMhz) ? Number(obj.centerFreqMhz) : 433.92;
      const bw = Number.isFinite(obj.bandwidthMhz) && Number(obj.bandwidthMhz) > 0
        ? Number(obj.bandwidthMhz)
        : 2.048;

      const sorted = [...bins].sort((a, b) => a - b);
      const noiseFloorDb = Number(sorted[Math.floor(sorted.length * 0.25)].toFixed(1));
      let peakIdx = 0;
      let peakPowerDb = bins[0];
      for (let i = 1; i < bins.length; i++) {
        if (bins[i] > peakPowerDb) {
          peakPowerDb = bins[i];
          peakIdx = i;
        }
      }
      const startFreq = center - bw / 2;
      const peakFreqMhz = Number(
        (startFreq + ((peakIdx + 0.5) / bins.length) * bw).toFixed(3)
      );

      return {
        sourceModel: obj.sourceModel || `Captura FFT (${fileName})`,
        centerFreqMhz: center,
        bandwidthMhz: bw,
        binsDb: bins,
        noiseFloorDb,
        peakFreqMhz,
        peakPowerDb: Number(peakPowerDb.toFixed(1)),
        timestamp: Date.now(),
        acquisitionMethod: 'captured_fft_file',
      };
    } catch {
      return null;
    }
  }

  // Try rtl_power / hackrf_sweep style CSV: date, time, hz_low, hz_high, bin_hz, samples, dB...
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
  for (const line of lines) {
    const cols = line.split(',').map((c) => c.trim());
    if (cols.length >= 8) {
      const hzLow = Number(cols[2]);
      const hzHigh = Number(cols[3]);
      const dbBins = cols
        .slice(6)
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v));
      if (Number.isFinite(hzLow) && Number.isFinite(hzHigh) && hzHigh > hzLow && dbBins.length >= 4) {
        const bwMhz = (hzHigh - hzLow) / 1_000_000;
        const centerMhz = (hzLow + hzHigh) / 2_000_000;
        const sorted = [...dbBins].sort((a, b) => a - b);
        const noiseFloorDb = Number(sorted[Math.floor(sorted.length * 0.25)].toFixed(1));
        let peakIdx = 0;
        let peakPowerDb = dbBins[0];
        for (let i = 1; i < dbBins.length; i++) {
          if (dbBins[i] > peakPowerDb) {
            peakPowerDb = dbBins[i];
            peakIdx = i;
          }
        }
        const peakFreqMhz = Number(
          (hzLow / 1_000_000 + ((peakIdx + 0.5) / dbBins.length) * bwMhz).toFixed(3)
        );
        return {
          sourceModel: `rtl_power / sweep (${fileName})`,
          centerFreqMhz: Number(centerMhz.toFixed(3)),
          bandwidthMhz: Number(bwMhz.toFixed(3)),
          binsDb: dbBins,
          noiseFloorDb,
          peakFreqMhz,
          peakPowerDb: Number(peakPowerDb.toFixed(1)),
          timestamp: Date.now(),
          acquisitionMethod: 'captured_fft_file',
        };
      }
    }
  }

  return null;
}

export interface RfLocationComparison {
  locationA: string;
  locationB: string;
  commonEmitters: Array<{
    name: string;
    kind: RfEmitter['kind'];
    rssiA: number;
    rssiB: number;
    deltaDb: number;
  }>;
  onlyInA: string[];
  onlyInB: string[];
  meanDeltaDb: number;
  variationSummary: string;
}

export function compareRfLocations(
  snapshotA: RfLocationSnapshot,
  snapshotB: RfLocationSnapshot
): RfLocationComparison {
  const byKeyB = new Map(
    snapshotB.emitters.map((e) => [`${e.kind}:${e.name.toLowerCase()}`, e])
  );
  const byKeyA = new Map(
    snapshotA.emitters.map((e) => [`${e.kind}:${e.name.toLowerCase()}`, e])
  );

  const commonEmitters: RfLocationComparison['commonEmitters'] = [];
  const onlyInA: string[] = [];
  const onlyInB: string[] = [];

  for (const [key, emA] of byKeyA.entries()) {
    const emB = byKeyB.get(key);
    if (emB) {
      commonEmitters.push({
        name: emA.name,
        kind: emA.kind,
        rssiA: Number(emA.rssiDbm.toFixed(1)),
        rssiB: Number(emB.rssiDbm.toFixed(1)),
        deltaDb: Number((emB.rssiDbm - emA.rssiDbm).toFixed(1)),
      });
    } else {
      onlyInA.push(`${emA.name} (${emA.frequencyLabel})`);
    }
  }

  for (const [key, emB] of byKeyB.entries()) {
    if (!byKeyA.has(key)) {
      onlyInB.push(`${emB.name} (${emB.frequencyLabel})`);
    }
  }

  const meanDeltaDb =
    commonEmitters.length > 0
      ? Number(
          (
            commonEmitters.reduce((acc, item) => acc + item.deltaDb, 0) /
            commonEmitters.length
          ).toFixed(2)
        )
      : 0;

  return {
    locationA: snapshotA.locationLabel,
    locationB: snapshotB.locationLabel,
    commonEmitters,
    onlyInA,
    onlyInB,
    meanDeltaDb,
    variationSummary:
      commonEmitters.length > 0
        ? `${commonEmitters.length} emisores comunes (Δ medio ${meanDeltaDb >= 0 ? '+' : ''}${meanDeltaDb} dB), ${onlyInA.length} exclusivos de A y ${onlyInB.length} exclusivos de B.`
        : `Sin emisores comunes; ${onlyInA.length} en ${snapshotA.locationLabel} vs ${onlyInB.length} en ${snapshotB.locationLabel}.`,
  };
}
