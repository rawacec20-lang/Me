import { buildAndroidSensorDescriptors, detectAndroidRuntime, probeAndroidCapabilities } from '../platform/androidAdapter';
import {
  buildMacosSensorDescriptors,
  detectMacosBrowser,
  probeMacosCapabilities,
  type MacosBridgeStatus,
} from '../platform/macosPackager';
import { buildWebSensorDescriptors, probeWebPlatformCapabilities } from '../platform/webAdapter';
import type { PlatformCapabilitySummary, PlatformTarget, SensorDescriptor } from './sensorTypes';
import type { RealDeviceTelemetry, RfEmitter } from './types';

export interface SensorSnapshotInput {
  telemetry: RealDeviceTelemetry;
  emitters: RfEmitter[];
  isLiveMic: boolean;
  cameraActive?: boolean;
  macosBridge: MacosBridgeStatus;
  externalSdrModel?: string | null;
  externalThermalModel?: string | null;
}

export function resolveActivePlatformTarget(macosBridge?: MacosBridgeStatus): PlatformTarget {
  if (macosBridge?.connected || detectMacosBrowser()) return 'macos';
  if (detectAndroidRuntime()) return 'android';
  if (
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  ) {
    return 'ipados';
  }
  return 'web';
}

export function getActivePlatformCapabilities(
  telemetry: RealDeviceTelemetry,
  macosBridge: MacosBridgeStatus
): PlatformCapabilitySummary {
  const target = resolveActivePlatformTarget(macosBridge);
  if (target === 'macos') return probeMacosCapabilities(macosBridge);
  if (target === 'android') return probeAndroidCapabilities(telemetry);
  const webCaps = probeWebPlatformCapabilities();
  if (target === 'ipados') {
    return {
      ...webCaps,
      platform: 'ipados',
      limitations: [
        ...webCaps.limitations,
        'Safari iPadOS bloquea WebBluetooth/WebUSB y acceso directo a LiDAR/RoomPlan; para LiDAR real compila el proyecto Xcode incluido.',
      ],
    };
  }
  return webCaps;
}

/**
 * Collects the unified SensorDescriptor inventory across Web, Android, and macOS adapters,
 * guaranteeing that every sensor exposes all 15 metadata & calibration fields honestly.
 */
export function collectUnifiedSensorRegistry(input: SensorSnapshotInput): SensorDescriptor[] {
  const bleCount = input.emitters.filter((e) => e.kind === 'bluetooth').length;
  const wifiCount = input.emitters.filter(
    (e) => e.kind === 'wifi_router' || e.kind === 'wifi_video_tx'
  ).length;

  const webSensors = buildWebSensorDescriptors({
    telemetry: input.telemetry,
    isLiveMic: input.isLiveMic,
    cameraActive: Boolean(input.cameraActive),
    bleDeviceCount: bleCount,
  });

  const target = resolveActivePlatformTarget(input.macosBridge);
  const descriptors: SensorDescriptor[] = [...webSensors];

  if (target === 'android') {
    descriptors.push(
      ...buildAndroidSensorDescriptors({
        telemetry: input.telemetry,
        wifiEmitterCount: wifiCount,
        bleEmitterCount: bleCount,
      })
    );
  } else if (target === 'macos') {
    descriptors.push(...buildMacosSensorDescriptors(input.macosBridge));
  } else if (target === 'ipados') {
    descriptors.push({
      id: 'ipados-arkit-lidar',
      name: 'Escáner LiDAR / RoomPlan (Proyecto Xcode)',
      manufacturer: 'Apple Inc.',
      model: 'ARKit SceneReconstruction / RoomPlan',
      type: 'depth_lidar',
      platform: 'ipados',
      connectionState: 'unavailable',
      sampleRateHz: null,
      unit: 'metros (malla 3D LiDAR)',
      resolution: 'Sub-centímetro (iPad Pro con LiDAR)',
      manufacturerAccuracy: '±1–2 cm en 0.3–5.0 m',
      calibrationState: 'not_applicable',
      acquisitionMethod: 'WKWebView + ARKit Native Bridge (requiere compilar proyecto Xcode)',
      limitations: 'Safari WebView no expone LiDAR sin el contenedor nativo Swift/Xcode.',
      lastReadingAt: null,
      availability: 'external_sdk',
      lastValueSummary: 'Importa archivos .ply/.xyz o compila Xcode',
    });
  }

  // External SDR / Thermal adapters if attached via WebUSB or explicit bridge
  if (input.externalSdrModel && !descriptors.some((s) => s.type === 'sdr_rf')) {
    descriptors.push({
      id: 'ext-usb-sdr',
      name: `SDR Externo (${input.externalSdrModel})`,
      manufacturer: 'Hardware USB SDR',
      model: input.externalSdrModel,
      type: 'sdr_rf',
      platform: target,
      connectionState: 'connected',
      sampleRateHz: 2048000,
      unit: 'dBFS / MHz FFT',
      resolution: '8-bit I/Q',
      manufacturerAccuracy: 'Dependiente de oscilador TCXO del receptor',
      calibrationState: 'factory_calibrated',
      acquisitionMethod: 'WebUSB / Puente SDR Local',
      limitations: 'Ancho de banda instantáneo limitado a frecuencia de muestreo USB.',
      lastReadingAt: Date.now(),
      availability: 'real_hardware',
      lastValueSummary: input.externalSdrModel,
    });
  }

  if (input.externalThermalModel && !descriptors.some((s) => s.type === 'thermal_radiometric')) {
    descriptors.push({
      id: 'ext-radiometric-thermal',
      name: `Cámara Térmica Externa (${input.externalThermalModel})`,
      manufacturer: 'Módulo Bolométrico Externo',
      model: input.externalThermalModel,
      type: 'thermal_radiometric',
      platform: target,
      connectionState: 'connected',
      sampleRateHz: 9,
      unit: '°C radiométricos',
      resolution: 'Matriz térmica externa',
      manufacturerAccuracy: '±2 °C / ±2% según hoja técnica del módulo',
      calibrationState: 'factory_calibrated',
      acquisitionMethod: 'Protocolo JSON/CSV / UVC Radiométrico',
      limitations: 'Precisión dependiente de emisividad configurada (ε) y distancia al objetivo.',
      lastReadingAt: Date.now(),
      availability: 'real_hardware',
      lastValueSummary: input.externalThermalModel,
    });
  }

  return descriptors;
}
