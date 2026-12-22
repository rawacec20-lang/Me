import type { PlatformCapabilitySummary, SensorDescriptor } from '../engine/sensorTypes';
import type { RealDeviceTelemetry } from '../engine/types';

export function probeWebPlatformCapabilities(): PlatformCapabilitySummary {
  const hasNav = typeof navigator !== 'undefined';
  const hasWin = typeof window !== 'undefined';

  const cameraApiAvailable = hasNav && Boolean(navigator.mediaDevices?.getUserMedia);
  const webAudioAvailable =
    hasWin &&
    Boolean(
      (window as unknown as { AudioContext?: unknown; webkitAudioContext?: unknown }).AudioContext ||
        (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext
    );
  const webBluetoothAvailable = hasNav && 'bluetooth' in navigator;
  const webUsbAvailable = hasNav && 'usb' in navigator;
  const webSerialAvailable = hasNav && 'serial' in navigator;
  const magnetometerApiAvailable = hasWin && 'Magnetometer' in window;

  const limitations: string[] = [
    'El sandbox del navegador no permite escaneo directo Wi-Fi BSSID/RSSI del sistema operativo.',
    'Cámaras RGB web incluyen filtro IR-cut físico (no son sensores térmicos radiométricos).',
    'Streams RTSP TCP puros requieren pasarela LAN/macOS local hacia WebRTC o MJPEG.',
  ];
  if (!webBluetoothAvailable) {
    limitations.push('WebBluetooth no está disponible en este navegador (usa Android Chrome o app nativa).');
  }
  if (!webUsbAvailable) {
    limitations.push('WebUSB no está disponible aquí; SDR USB requiere Chrome/Edge escritorio o puente macOS.');
  }

  return {
    platform: 'web',
    runtimeKind: 'browser_pwa',
    nativeSensorsAvailable: false,
    cameraApiAvailable,
    webAudioAvailable,
    webBluetoothAvailable,
    webUsbAvailable,
    webSerialAvailable,
    magnetometerApiAvailable,
    lidarOrDepthAvailable: false,
    sdrBridgeConnected: false,
    thermalBridgeConnected: false,
    macosCompanionConnected: false,
    limitations,
  };
}

export function buildWebSensorDescriptors(params: {
  telemetry: RealDeviceTelemetry;
  isLiveMic: boolean;
  cameraActive: boolean;
  bleDeviceCount: number;
  now?: number;
}): SensorDescriptor[] {
  const now = params.now ?? Date.now();
  const caps = probeWebPlatformCapabilities();

  return [
    {
      id: 'web-optical-rgb',
      name: 'Cámara Óptica Web (getUserMedia)',
      manufacturer: 'Hardware del dispositivo (vía navegador)',
      model: 'WebRTC MediaStream VideoTrack',
      type: 'optical_rgb',
      platform: 'web',
      connectionState: params.cameraActive ? 'connected' : caps.cameraApiAvailable ? 'standby' : 'unavailable',
      sampleRateHz: params.cameraActive ? 30 : null,
      unit: 'RGB 8-bit/canal',
      resolution: 'Hasta 1280×720 / nativo',
      manufacturerAccuracy: 'Colorimetría RGB estándar (no métrica, no térmica)',
      calibrationState: 'not_applicable',
      acquisitionMethod: 'navigator.mediaDevices.getUserMedia',
      limitations: 'Con filtro IR-cut interno; profundidad derivada de RGB es solo estimación monocular.',
      lastReadingAt: params.cameraActive ? now : null,
      availability: caps.cameraApiAvailable ? 'browser_api' : 'unavailable',
      lastValueSummary: params.cameraActive ? 'Video en vivo 30 fps' : 'En espera',
    },
    {
      id: 'web-acoustic-mic',
      name: 'Micrófono Acústico FFT',
      manufacturer: 'Codec de audio local',
      model: 'WebAudio AnalyserNode',
      type: 'acoustic_microphone',
      platform: 'web',
      connectionState: params.isLiveMic ? 'connected' : caps.webAudioAvailable ? 'standby' : 'unavailable',
      sampleRateHz: params.isLiveMic ? 48000 : null,
      unit: 'Hz / dBFS',
      resolution: 'FFT 2048 muestras (~23.4 Hz/bin)',
      manufacturerAccuracy: 'Dependiente de AGC y curva del micrófono integrado',
      calibrationState: params.isLiveMic ? 'uncalibrated' : 'not_applicable',
      acquisitionMethod: 'AudioContext + AnalyserNode',
      limitations: 'Los filtros de cancelación de eco del SO pueden atenuar frecuencias > 16 kHz.',
      lastReadingAt: params.isLiveMic ? now : null,
      availability: caps.webAudioAvailable ? 'browser_api' : 'unavailable',
      lastValueSummary: params.isLiveMic ? 'Captura FFT activa' : 'En espera',
    },
    {
      id: 'web-magnetometer',
      name: 'Magnetómetro / EMF 3 Ejes',
      manufacturer: 'Sensor IMU del dispositivo',
      model: params.telemetry.magnetometerSupported ? 'Magnetometer / Bridge' : 'No expuesto por navegador',
      type: 'magnetometer_emf',
      platform: 'web',
      connectionState: params.telemetry.magnetometerUt !== null ? 'connected' : caps.magnetometerApiAvailable ? 'permission_required' : 'unavailable',
      sampleRateHz: params.telemetry.magnetometerUt !== null ? 10 : null,
      unit: 'μT (microtesla)',
      resolution: '0.1 μT',
      manufacturerAccuracy: '±1.5–3 μT típico MEMS (sensible a hierro cercano)',
      calibrationState: params.telemetry.magnetometerBaselineUt !== null ? 'user_calibrated' : 'uncalibrated',
      acquisitionMethod: caps.magnetometerApiAvailable ? 'Generic Sensor API (Magnetometer)' : 'Requiere APK Android o bridge',
      limitations: 'Safari/Firefox e iOS bloquean Generic Magnetometer API en navegador.',
      lastReadingAt: params.telemetry.magnetometerUt !== null ? now : null,
      availability: caps.magnetometerApiAvailable || params.telemetry.magnetometerUt !== null ? 'browser_api' : 'unavailable',
      lastValueSummary:
        params.telemetry.magnetometerUt !== null
          ? `${params.telemetry.magnetometerUt.toFixed(1)} μT (base ${params.telemetry.magnetometerBaselineUt ?? '--'} μT)`
          : 'Sin lectura',
    },
    {
      id: 'web-imu-orientation',
      name: 'Orientación IMU (Giroscopio / Brújula)',
      manufacturer: 'MEMS IMU',
      model: 'DeviceOrientationEvent',
      type: 'imu_orientation',
      platform: 'web',
      connectionState: params.telemetry.imuActive ? 'connected' : 'standby',
      sampleRateHz: params.telemetry.imuActive ? 30 : null,
      unit: 'grados (°)',
      resolution: '0.1°',
      manufacturerAccuracy: '±2–5° sujeto a deriva magnética',
      calibrationState: params.telemetry.imuActive ? 'uncalibrated' : 'not_applicable',
      acquisitionMethod: 'window.addEventListener("deviceorientation")',
      limitations: 'En iOS/iPadOS requiere HTTPS y permiso de movimiento si el SO lo solicita.',
      lastReadingAt: params.telemetry.imuActive ? now : null,
      availability: 'browser_api',
      lastValueSummary: params.telemetry.imuActive ? 'Yaw/Orientación activa' : 'Sin eventos IMU',
    },
    {
      id: 'web-ble-scanner',
      name: 'Escáner Bluetooth LE (WebBluetooth)',
      manufacturer: 'Controlador Bluetooth del equipo',
      model: 'navigator.bluetooth',
      type: 'ble_scanner',
      platform: 'web',
      connectionState: caps.webBluetoothAvailable ? (params.bleDeviceCount > 0 ? 'connected' : 'standby') : 'unavailable',
      sampleRateHz: null,
      unit: 'dBm / Dispositivo GATT',
      resolution: '1 dBm (cuando watchAdvertisements está permitido)',
      manufacturerAccuracy: 'RSSI indoor con varianza típica ±4 a ±8 dB por multitrayectoria',
      calibrationState: 'uncalibrated',
      acquisitionMethod: 'WebBluetooth requestDevice / watchAdvertisements',
      limitations: 'Requiere interacción manual del usuario por dispositivo; sin escaneo pasivo masivo en Chrome estándar.',
      lastReadingAt: params.bleDeviceCount > 0 ? now : null,
      availability: caps.webBluetoothAvailable ? 'browser_api' : 'unavailable',
      lastValueSummary: `${params.bleDeviceCount} dispositivos BLE`,
    },
    {
      id: 'web-network-rtt',
      name: 'Telemetría Enlace & Latencia HTTP Mesh',
      manufacturer: 'Pila de Red Local',
      model: 'Fetch /api/ping + NetworkInformation',
      type: 'network_rtt',
      platform: 'web',
      connectionState: params.telemetry.rttMs !== null ? 'connected' : 'standby',
      sampleRateHz: 0.33,
      unit: 'ms / Mbps',
      resolution: '1 ms',
      manufacturerAccuracy: 'Medición directa de ida y vuelta HTTP local',
      calibrationState: 'not_applicable',
      acquisitionMethod: 'performance.now() delta sobre /api/ping',
      limitations: 'RTT incluye pila HTTP; no equivale a distancia ToF RF de nanosegundos.',
      lastReadingAt: params.telemetry.rttMs !== null ? now : null,
      availability: 'browser_api',
      lastValueSummary: params.telemetry.rttMs !== null ? `RTT ${params.telemetry.rttMs} ms` : 'Midiendo...',
    },
  ];
}
