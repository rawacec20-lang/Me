import type { PlatformCapabilitySummary, SensorDescriptor } from '../engine/sensorTypes';
import type { RealDeviceTelemetry } from '../engine/types';

export interface AndroidBridgeDiagnostics {
  bridgeDetected: boolean;
  arCoreDepthSupported: boolean;
  wifiScanCount: number;
  bleScanCount: number;
  lastPayloadAt: number | null;
}

function hasNativeBridgeGlobal(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as unknown as { EchoMeshNative?: unknown }).EchoMeshNative);
}

export function detectAndroidRuntime(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '') || hasNativeBridgeGlobal();
}

export function probeAndroidCapabilities(telemetry: RealDeviceTelemetry): PlatformCapabilitySummary {
  const bridgeActive = Boolean(telemetry.nativeBridgeActive || hasNativeBridgeGlobal());
  const hasUsb = typeof navigator !== 'undefined' && 'usb' in navigator;
  const hasBle = typeof navigator !== 'undefined' && 'bluetooth' in navigator;

  return {
    platform: 'android',
    runtimeKind: bridgeActive ? 'native_bridge' : 'browser_pwa',
    nativeSensorsAvailable: bridgeActive,
    cameraApiAvailable: typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia),
    webAudioAvailable: typeof window !== 'undefined' && Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext),
    webBluetoothAvailable: hasBle,
    webUsbAvailable: hasUsb,
    webSerialAvailable: typeof navigator !== 'undefined' && 'serial' in navigator,
    magnetometerApiAvailable: bridgeActive || (typeof window !== 'undefined' && 'Magnetometer' in window),
    lidarOrDepthAvailable: false, // ARCore Depth API requires native Kotlin ARCore SDK build (Gradle project)
    sdrBridgeConnected: false,
    thermalBridgeConnected: false,
    macosCompanionConnected: false,
    limitations: [
      bridgeActive
        ? 'Puente EchoMeshNative activo (SensorManager / WifiManager). Android limita scanResults Wi-Fi a ~4 escaneos cada 2 min por throttling del SO.'
        : 'Ejecutando fuera del puente APK nativo; instala el APK o compila el proyecto Gradle para WifiManager y BLE nativo.',
      'ARCore Depth API / ToF no está disponible en WebView estándar: requiere compilar el proyecto Gradle con dependencia Google ARCore.',
    ],
  };
}

export function buildAndroidSensorDescriptors(params: {
  telemetry: RealDeviceTelemetry;
  wifiEmitterCount: number;
  bleEmitterCount: number;
  lastNativePayloadAt?: number | null;
}): SensorDescriptor[] {
  const bridgeActive = Boolean(
    params.telemetry.nativeBridgeActive || hasNativeBridgeGlobal()
  );
  const now = params.lastNativePayloadAt ?? (bridgeActive ? Date.now() : null);

  return [
    {
      id: 'android-native-wifi',
      name: 'Escáner Wi-Fi BSSID / Frecuencia (WifiManager)',
      manufacturer: 'Android OS Telephony / WiFi Hal',
      model: 'android.net.wifi.WifiManager',
      type: 'wifi_scanner',
      platform: 'android',
      connectionState: bridgeActive
        ? params.wifiEmitterCount > 0
          ? 'connected'
          : 'standby'
        : 'disconnected',
      sampleRateHz: bridgeActive ? 0.4 : null,
      unit: 'dBm / MHz',
      resolution: '1 dBm · 1 MHz',
      manufacturerAccuracy: 'RSSI reportado por driver Wi-Fi (±3 a ±8 dBm según orientación corporal)',
      calibrationState: 'uncalibrated',
      acquisitionMethod: 'EchoMeshNative JS Bridge <- WifiManager.scanResults',
      limitations: 'Desde Android 9+ se exige permiso ACCESS_FINE_LOCATION/NEARBY_WIFI_DEVICES y throttling de 4 scans / 2 min en primer plano.',
      lastReadingAt: params.wifiEmitterCount > 0 ? now : null,
      availability: bridgeActive ? 'real_hardware' : 'bridge_required',
      lastValueSummary: bridgeActive ? `${params.wifiEmitterCount} BSSIDs visibles` : 'Requiere APK / Gradle nativo',
    },
    {
      id: 'android-native-mag',
      name: 'Magnetómetro Android (SensorManager)',
      manufacturer: 'Hardware MEMS Android',
      model: 'Sensor.TYPE_MAGNETIC_FIELD',
      type: 'magnetometer_emf',
      platform: 'android',
      connectionState: params.telemetry.magnetometerUt !== null ? 'connected' : bridgeActive ? 'standby' : 'disconnected',
      sampleRateHz: params.telemetry.magnetometerUt !== null ? 15 : null,
      unit: 'μT (microtesla)',
      resolution: '0.1 μT',
      manufacturerAccuracy: '±1–3 μT tras calibración en ocho',
      calibrationState: params.telemetry.magnetometerBaselineUt !== null ? 'user_calibrated' : 'uncalibrated',
      acquisitionMethod: 'SensorManager + EchoMeshNative',
      limitations: 'Sensible a interferencias ferromagnéticas de altavoces y chasis.',
      lastReadingAt: params.telemetry.magnetometerUt !== null ? now : null,
      availability: bridgeActive ? 'real_hardware' : 'bridge_required',
      lastValueSummary:
        params.telemetry.magnetometerUt !== null
          ? `${params.telemetry.magnetometerUt.toFixed(1)} μT`
          : 'Sin lectura nativa',
    },
    {
      id: 'android-arcore-depth',
      name: 'Profundidad 3D ARCore / ToF',
      manufacturer: 'Google ARCore / Sensor ToF',
      model: 'ARCore Depth API (Proyecto Gradle)',
      type: 'depth_lidar',
      platform: 'android',
      connectionState: 'unavailable',
      sampleRateHz: null,
      unit: 'metros (mapa de profundidad 16-bit)',
      resolution: 'Dependiente del dispositivo (típico 160×120–640×480)',
      manufacturerAccuracy: '±2–5% en 0.5–4.0 m con textura suficiente',
      calibrationState: 'not_applicable',
      acquisitionMethod: 'SDK ARCore nativo en proyecto Gradle',
      limitations:
        'El APK WebView compilado directamente no incluye ARCore C/Kotlin NDK; usa el proyecto Gradle completo o importa nubes .ply/.xyz.',
      lastReadingAt: null,
      availability: 'external_sdk',
      lastValueSummary: 'Requiere compilación Gradle + ARCore',
    },
    {
      id: 'android-native-ble',
      name: 'Escáner BLE Nativo / WebBluetooth',
      manufacturer: 'Android BluetoothAdapter',
      model: 'BluetoothLeScanner / navigator.bluetooth',
      type: 'ble_scanner',
      platform: 'android',
      connectionState: params.bleEmitterCount > 0 ? 'connected' : 'standby',
      sampleRateHz: params.bleEmitterCount > 0 ? 1 : null,
      unit: 'dBm',
      resolution: '1 dBm',
      manufacturerAccuracy: 'RSSI de anuncios BLE con desvanecimiento multipath',
      calibrationState: 'uncalibrated',
      acquisitionMethod: bridgeActive ? 'BluetoothLeScanner / WebBluetooth' : 'WebBluetooth',
      limitations: 'En Android 12+ requiere permisos BLUETOOTH_SCAN y BLUETOOTH_CONNECT en tiempo de ejecución.',
      lastReadingAt: params.bleEmitterCount > 0 ? now : null,
      availability: bridgeActive ? 'real_hardware' : 'browser_api',
      lastValueSummary: `${params.bleEmitterCount} dispositivos BLE`,
    },
  ];
}
