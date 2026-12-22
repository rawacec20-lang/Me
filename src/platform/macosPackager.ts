import JSZip from 'jszip';
import type { PlatformCapabilitySummary, SensorDescriptor } from '../engine/sensorTypes';

export interface MacosDesktopBundleConfig {
  appName: string;
  bundleId: string;
  version: string;
  appUrl: string;
  bridgePort?: number;
}

export interface MacosBridgeStatus {
  connected: boolean;
  bridgeUrl: string;
  macosVersion?: string;
  appleSilicon?: boolean;
  wifiScanSupported: boolean;
  bleScanSupported: boolean;
  sdrDetectedModels: string[];
  thermalCameraDetected: string | null;
  lastHeartbeatAt: number | null;
}

export const DEFAULT_MACOS_BRIDGE_URL = 'http://127.0.0.1:47890';

export function detectMacosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Macintosh|Mac OS X/i.test(navigator.userAgent || '');
}

export async function probeMacosCompanionBridge(
  bridgeUrl = DEFAULT_MACOS_BRIDGE_URL
): Promise<MacosBridgeStatus> {
  const cleanUrl = bridgeUrl.replace(/\/+$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    const res = await fetch(`${cleanUrl}/status`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = (await res.json()) as Partial<MacosBridgeStatus>;
    return {
      connected: true,
      bridgeUrl: cleanUrl,
      macosVersion: data.macosVersion || 'macOS',
      appleSilicon: Boolean(data.appleSilicon),
      wifiScanSupported: Boolean(data.wifiScanSupported),
      bleScanSupported: Boolean(data.bleScanSupported),
      sdrDetectedModels: Array.isArray(data.sdrDetectedModels) ? data.sdrDetectedModels : [],
      thermalCameraDetected: data.thermalCameraDetected ?? null,
      lastHeartbeatAt: Date.now(),
    };
  } catch {
    return {
      connected: false,
      bridgeUrl: cleanUrl,
      wifiScanSupported: false,
      bleScanSupported: false,
      sdrDetectedModels: [],
      thermalCameraDetected: null,
      lastHeartbeatAt: null,
    };
  }
}

export function probeMacosCapabilities(status: MacosBridgeStatus): PlatformCapabilitySummary {
  return {
    platform: 'macos',
    runtimeKind: status.connected ? 'desktop_companion_bridge' : 'browser_pwa',
    nativeSensorsAvailable: status.connected,
    cameraApiAvailable: typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia),
    webAudioAvailable: typeof window !== 'undefined' && Boolean(window.AudioContext),
    webBluetoothAvailable: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
    webUsbAvailable: typeof navigator !== 'undefined' && 'usb' in navigator,
    webSerialAvailable: typeof navigator !== 'undefined' && 'serial' in navigator,
    magnetometerApiAvailable: false,
    lidarOrDepthAvailable: false,
    sdrBridgeConnected: status.sdrDetectedModels.length > 0,
    thermalBridgeConnected: Boolean(status.thermalCameraDetected),
    macosCompanionConnected: status.connected,
    limitations: [
      status.connected
        ? `Compañero nativo macOS activo en ${status.bridgeUrl}.`
        : 'Compañero nativo macOS no iniciado en este equipo. Descarga EchoMesh-macOS-Desktop.zip para compilar/ejecutar el contenedor Electron + Swift en Mac.',
      'Los MacBook/iMac no incluyen LiDAR integrado: soporta importación y análisis 3D de nubes .ply/.xyz/.pcd capturadas con iPhone/iPad Pro o escáner externo.',
      'El paquete descargable es un proyecto fuente listo para construir en macOS (no es un binario .app/.dmg precompilado).',
    ],
  };
}

export function buildMacosSensorDescriptors(status: MacosBridgeStatus): SensorDescriptor[] {
  return [
    {
      id: 'macos-corewlan',
      name: 'Escáner Wi-Fi macOS (CoreWLAN / wdutil)',
      manufacturer: 'Apple AirPort / Broadcom',
      model: 'CoreWLAN.CWInterface',
      type: 'wifi_scanner',
      platform: 'macos',
      connectionState: status.connected
        ? status.wifiScanSupported
          ? 'connected'
          : 'permission_required'
        : 'disconnected',
      sampleRateHz: status.connected && status.wifiScanSupported ? 0.5 : null,
      unit: 'dBm / Canal / MHz',
      resolution: '1 dBm',
      manufacturerAccuracy: '±3 dBm en RSSI reportado por driver AirPort',
      calibrationState: 'uncalibrated',
      acquisitionMethod: 'Contenedor Electron / Helper Swift macOS -> CoreWLAN',
      limitations: 'Desde macOS Sonoma/Sequoia requiere permiso de Ubicación para leer SSID/BSSID reales.',
      lastReadingAt: status.connected ? status.lastHeartbeatAt : null,
      availability: status.connected ? 'real_hardware' : 'bridge_required',
      lastValueSummary: status.connected ? 'CoreWLAN disponible vía bridge' : 'Requiere compañero macOS activo',
    },
    {
      id: 'macos-usb-sdr',
      name: 'Receptor SDR USB macOS (RTL-SDR / HackRF / Airspy)',
      manufacturer: 'Externo vía USB / libusb',
      model: status.sdrDetectedModels[0] || 'No detectado',
      type: 'sdr_rf',
      platform: 'macos',
      connectionState: status.sdrDetectedModels.length > 0 ? 'connected' : 'disconnected',
      sampleRateHz: status.sdrDetectedModels.length > 0 ? 2400000 : null,
      unit: 'dBFS / MHz FFT',
      resolution: '8–12 bit ADC según modelo SDR',
      manufacturerAccuracy: 'Especificada por fabricante SDR (ej. RTL-SDR ±1 ppm TCXO)',
      calibrationState: status.sdrDetectedModels.length > 0 ? 'factory_calibrated' : 'uncalibrated',
      acquisitionMethod: 'WebUSB o puente macOS rtl_power / hackrf_sweep / SoapySDR',
      limitations: 'Requiere hardware SDR conectado por USB; sin SDR real el analizador no genera espectro sintético.',
      lastReadingAt: status.sdrDetectedModels.length > 0 ? status.lastHeartbeatAt : null,
      availability: status.sdrDetectedModels.length > 0 ? 'real_hardware' : 'external_sdk',
      lastValueSummary: status.sdrDetectedModels[0] || 'Sin hardware SDR detectado',
    },
    {
      id: 'macos-uvc-thermal',
      name: 'Cámara Térmica USB / Radiométrica Externa',
      manufacturer: 'FLIR / Seek / Hikmicro / UVC Radiométrico',
      model: status.thermalCameraDetected || 'Sin cámara térmica conectada',
      type: 'thermal_radiometric',
      platform: 'macos',
      connectionState: status.thermalCameraDetected ? 'connected' : 'disconnected',
      sampleRateHz: status.thermalCameraDetected ? 9 : null,
      unit: '°C (grados Celsius radiométricos)',
      resolution: 'Dependiente de módulo externo (ej. 160×120 a 640×512)',
      manufacturerAccuracy: '±2 °C o ±2% típico según hoja técnica del sensor bolométrico',
      calibrationState: status.thermalCameraDetected ? 'factory_calibrated' : 'uncalibrated',
      acquisitionMethod: 'Puente macOS UVC/SDK térmico o importación de matriz °C JSON/CSV',
      limitations: 'Prohibido derivar °C desde cámaras RGB estándar; requiere sensor microbolómetro real.',
      lastReadingAt: status.thermalCameraDetected ? status.lastHeartbeatAt : null,
      availability: status.thermalCameraDetected ? 'real_hardware' : 'external_sdk',
      lastValueSummary: status.thermalCameraDetected || 'Esperando módulo térmico externo',
    },
  ];
}

/**
 * Generates an honest, runnable macOS Electron + Swift companion project ZIP.
 * Explicitly documented as a source project to build/run on macOS — NOT a precompiled .app/.dmg.
 */
export async function generateMacosDesktopProjectZip(
  config: MacosDesktopBundleConfig
): Promise<{ blob: Blob; fileName: string; fileCount: number }> {
  const zip = new JSZip();
  const bridgePort = config.bridgePort ?? 47890;
  const appId = config.bundleId.replace(/[^a-zA-Z0-9.-]/g, '') || 'com.omniscan.desktop';

  zip.file(
    'package.json',
    JSON.stringify(
      {
        name: 'omniscan-ar-macos-desktop',
        version: config.version || '2.0.0',
        description: `${config.appName} — Contenedor Nativo macOS + Bridge Hardware (Electron + Swift Helpers)`,
        main: 'main.cjs',
        scripts: {
          start: 'electron .',
          'build:mac': 'electron-builder --mac dmg zip',
          'bridge:only': 'node bridge-server.cjs',
        },
        dependencies: {
          electron: '^33.2.0',
        },
        devDependencies: {
          'electron-builder': '^25.1.8',
        },
        build: {
          appId,
          productName: config.appName,
          mac: {
            category: 'public.app-category.utilities',
            target: ['dmg', 'zip'],
            entitlements: 'entitlements.mac.plist',
            extendInfo: {
              NSCameraUsageDescription: 'Captura óptica, NIR y escaneo QR en OMNISCAN AR.',
              NSMicrophoneUsageDescription: 'Análisis acústico sonar FFT en OMNISCAN AR.',
              NSLocationWhenInUseUsageDescription: 'Lectura real de redes Wi-Fi BSSID/RSSI mediante CoreWLAN en macOS.',
              NSBluetoothAlwaysUsageDescription: 'Detección de periféricos BLE cercanos.',
            },
          },
        },
      },
      null,
      2
    )
  );

  zip.file(
    'entitlements.mac.plist',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.device.camera</key><true/>
  <key>com.apple.security.device.audio-input</key><true/>
  <key>com.apple.security.device.bluetooth</key><true/>
  <key>com.apple.security.device.usb</key><true/>
  <key>com.apple.security.personal-information.location</key><true/>
  <key>com.apple.security.network.client</key><true/>
  <key>com.apple.security.network.server</key><true/>
</dict>
</plist>
`
  );

  zip.file(
    'bridge-server.cjs',
    `const http = require('node:http');
const { execFile } = require('node:child_process');
const os = require('node:os');

const PORT = ${bridgePort};

function runCmd(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 2500 }, (err, stdout) => {
      if (err) resolve('');
      else resolve(stdout || '');
    });
  });
}

async function detectUsbHardware() {
  const raw = await runCmd('system_profiler', ['SPUSBDataType', '-json']);
  const sdrs = [];
  if (/RTL2832|RTL2838|DVB-T/i.test(raw)) sdrs.push('RTL-SDR RTL2832U');
  if (/HackRF/i.test(raw)) sdrs.push('Great Scott Gadgets HackRF One');
  if (/Airspy/i.test(raw)) sdrs.push('Airspy R2 / Mini');
  if (/SDRplay/i.test(raw)) sdrs.push('SDRplay RSP');
  let thermal = null;
  if (/FLIR/i.test(raw)) thermal = 'FLIR USB Thermal Camera';
  else if (/Seek/i.test(raw)) thermal = 'Seek Thermal USB';
  else if (/Hikmicro|IRAY|Topdon/i.test(raw)) thermal = 'USB Radiometric Thermal Camera';
  return { sdrs, thermal };
}

function startBridgeServer() {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/status') {
      const usb = await detectUsbHardware();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          connected: true,
          macosVersion: 'macOS ' + os.release(),
          appleSilicon: process.arch === 'arm64',
          wifiScanSupported: true,
          bleScanSupported: true,
          sdrDetectedModels: usb.sdrs,
          thermalCameraDetected: usb.thermal,
        })
      );
      return;
    }

    if (req.url === '/wifi/scan') {
      const airportOut = await runCmd(
        '/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport',
        ['-s']
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ raw: airportOut, note: 'Use CoreWLAN helper if airport CLI is deprecated on macOS 15+' }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log('[OMNISCAN macOS Bridge] Escuchando en http://127.0.0.1:' + PORT);
  });
  return server;
}

if (require.main === module) {
  startBridgeServer();
}

module.exports = { startBridgeServer };
`
  );

  zip.file(
    'main.cjs',
    `const { app, BrowserWindow, session } = require('electron');
const { startBridgeServer } = require('./bridge-server.cjs');

let bridgeServer = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    backgroundColor: '#06090F',
    title: '${config.appName.replace(/'/g, '')} (macOS Desktop)',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = ['media', 'audioCapture', 'videoCapture', 'usb', 'serial', 'bluetooth'];
    callback(allowed.includes(permission));
  });

  win.loadURL('${config.appUrl}');
}

app.whenReady().then(() => {
  bridgeServer = startBridgeServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (bridgeServer) bridgeServer.close();
  if (process.platform !== 'darwin') app.quit();
});
`
  );

  zip.file(
    'native/CoreWlanScanner.swift',
    `import Foundation
import CoreWLAN

// Compilar en macOS: swiftc native/CoreWlanScanner.swift -framework CoreWLAN -o CoreWlanScanner
let client = CWWiFiClient.shared()
if let iface = client.interface() {
    do {
        let networks = try iface.scanForNetworks(withSSID: nil)
        let list = networks.map { net -> [String: Any] in
            [
                "ssid": net.ssid ?? "(Oculta)",
                "bssid": net.bssid ?? "00:00:00:00:00:00",
                "rssiDbm": net.rssiValue,
                "noiseDbm": net.noiseMeasurement,
                "channel": net.wlanChannel?.channelNumber ?? 0
            ]
        }
        let data = try JSONSerialization.data(withJSONObject: list, options: .prettyPrinted)
        if let str = String(data: data, encoding: .utf8) {
            print(str)
        }
    } catch {
        fputs("Error escaneo CoreWLAN (verifica permiso Ubicacion): \\(error)\\n", stderr)
    }
}
`
  );

  zip.file(
    'README_MACOS_DESKTOP.md',
    `# ${config.appName} — Proyecto Desktop macOS

**IMPORTANTE**: Este archivo ZIP contiene el código fuente del contenedor Electron y utilidades nativas para macOS. **No es un ejecutable .app/.dmg precompilado**; debe construirse o ejecutarse en una Mac.

## Requisitos en macOS
- Node.js 20+
- macOS 13+ (Apple Silicon o Intel)
- Xcode Command Line Tools (opcional para compilar \`native/CoreWlanScanner.swift\`)

## Ejecutar en modo escritorio macOS
\`\`\`bash
npm install
npm start
\`\`\`

Esto abre la ventana nativa de escritorio cargando \`${config.appUrl}\` e inicia el puente local en \`http://127.0.0.1:${bridgePort}\` para detectar dispositivos USB (RTL-SDR, HackRF, cámaras térmicas) y habilitar permisos de cámara/micrófono/WebUSB.

## Empaquetar instalador .dmg / .app en macOS
\`\`\`bash
npm run build:mac
\`\`\`
El paquete resultante se generará en \`dist/\`.
`
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const fileName = `OMNISCAN-AR-macOS-Desktop-v${config.version || '2.0.0'}-Source.zip`;
  return {
    blob,
    fileName,
    fileCount: Object.keys(zip.files).length,
  };
}
