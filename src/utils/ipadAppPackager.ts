import JSZip from 'jszip';

export interface IpadAppBundleConfig {
  appName: string;
  bundleId: string;
  versionName: string;
  appUrl: string;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeBundleId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '');
  return cleaned.includes('.') ? cleaned : 'com.echomesh.spatial3d';
}

async function fetchAppleIconBase64(): Promise<string | null> {
  try {
    const res = await fetch('/apple-touch-icon.png');
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  } catch {
    return null;
  }
}

/**
 * Generates an Apple iPadOS/iOS Configuration Profile (.mobileconfig) WebClip
 * so iPad users can download & install EchoMesh 3D directly to the iPad Home Screen
 * in full-screen standalone mode with its custom PNG icon.
 */
export async function generateIpadMobileConfigProfile(
  config: IpadAppBundleConfig
): Promise<{ blob: Blob; fileName: string }> {
  const iconB64 = await fetchAppleIconBase64();
  const bundleId = sanitizeBundleId(config.bundleId);
  const cleanName = escapeXml(config.appName || 'EchoMesh 3D');
  const cleanUrl = escapeXml(config.appUrl);

  const iconSection = iconB64
    ? `\t\t\t<key>Icon</key>\n\t\t\t<data>${iconB64}</data>\n`
    : '';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>PayloadContent</key>
\t<array>
\t\t<dict>
\t\t\t<key>FullScreen</key>
\t\t\t<true/>
${iconSection}\t\t\t<key>IgnoreManifestScope</key>
\t\t\t<false/>
\t\t\t<key>IsRemovable</key>
\t\t\t<true/>
\t\t\t<key>Label</key>
\t\t\t<string>${cleanName}</string>
\t\t\t<key>PayloadDescription</key>
\t\t\t<string>Acceso directo a pantalla completa para ${cleanName} en iPadOS</string>
\t\t\t<key>PayloadDisplayName</key>
\t\t\t<string>${cleanName} (WebClip iPad)</string>
\t\t\t<key>PayloadIdentifier</key>
\t\t\t<string>${bundleId}.webclip</string>
\t\t\t<key>PayloadType</key>
\t\t\t<string>com.apple.webClip.managed</string>
\t\t\t<key>PayloadUUID</key>
\t\t\t<string>9B3D11A0-5F31-4B8E-9C88-30D5E4110002</string>
\t\t\t<key>PayloadVersion</key>
\t\t\t<integer>1</integer>
\t\t\t<key>Precomposed</key>
\t\t\t<true/>
\t\t\t<key>URL</key>
\t\t\t<string>${cleanUrl}</string>
\t\t</dict>
\t</array>
\t<key>PayloadDescription</key>
\t<string>Instala ${cleanName} en la pantalla de inicio de tu iPad con soporte de Cámara, Micrófono, LiDAR/IMU y modo offline.</string>
\t<key>PayloadDisplayName</key>
\t<string>${cleanName} para iPad</string>
\t<key>PayloadIdentifier</key>
\t<string>${bundleId}.profile</string>
\t<key>PayloadOrganization</key>
\t<string>EchoMesh 3D Spatial Systems</string>
\t<key>PayloadRemovalDisallowed</key>
\t<false/>
\t<key>PayloadType</key>
\t<string>Configuration</string>
\t<key>PayloadUUID</key>
\t<string>9B3D11A0-5F31-4B8E-9C88-30D5E4110001</string>
\t<key>PayloadVersion</key>
\t<integer>1</integer>
</dict>
</plist>
`;

  const blob = new Blob([xml], { type: 'application/x-apple-aspen-config' });
  return {
    blob,
    fileName: `EchoMesh3D-iPadOS-v${config.versionName}.mobileconfig`,
  };
}

/**
 * Generates an Xcode SwiftUI + ARKit LiDAR + CoreBluetooth + CoreMotion companion project (.zip)
 * for iPad / iPad Pro devices.
 */
export async function generateIpadXcodeProjectZip(
  config: IpadAppBundleConfig
): Promise<{ blob: Blob; fileName: string; fileCount: number }> {
  const zip = new JSZip();
  const bundleId = sanitizeBundleId(config.bundleId);
  const escapedUrl = config.appUrl.replace(/"/g, '\\"');

  zip.file(
    'EchoMesh3D/Info.plist',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleDisplayName</key>
\t<string>${escapeXml(config.appName)}</string>
\t<key>CFBundleIdentifier</key>
\t<string>${bundleId}</string>
\t<key>CFBundleShortVersionString</key>
\t<string>${escapeXml(config.versionName)}</string>
\t<key>NSCameraUsageDescription</key>
\t<string>Requerido para visor óptico de baja luz, IR y escaneo espacial LiDAR/ARKit.</string>
\t<key>NSMicrophoneUsageDescription</key>
\t<string>Requerido para sonar acústico FFT y grabación de eventos.</string>
\t<key>NSBluetoothAlwaysUsageDescription</key>
\t<string>Requerido para detección de dispositivos Bluetooth BLE cercanos y RSSI en el mapa 3D.</string>
\t<key>NSLocalNetworkUsageDescription</key>
\t<string>Requerido para sincronización Mesh multi-dispositivo en sala local.</string>
\t<key>NSMotionUsageDescription</key>
\t<string>Requerido para orientación giroscópica y magnetómetro EMF en iPad.</string>
</dict>
</plist>
`
  );

  zip.file(
    'EchoMesh3D/EchoMeshApp.swift',
    `import SwiftUI

@main
struct EchoMeshApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .ignoresSafeArea(.container, edges: .bottom)
        }
    }
}
`
  );

  zip.file(
    'EchoMesh3D/ContentView.swift',
    `import SwiftUI
import WebKit
import ARKit
import CoreMotion
import CoreBluetooth

struct ContentView: View {
    @StateObject private var bridge = IpadNativeSensorBridge()

    var body: some View {
        EchoMeshWebView(url: URL(string: "${escapedUrl}")!, bridge: bridge)
            .background(Color(red: 0.024, green: 0.035, blue: 0.059))
            .onAppear { bridge.startSensors() }
            .onDisappear { bridge.stopSensors() }
    }
}

final class IpadNativeSensorBridge: NSObject, ObservableObject, ARSessionDelegate, CBCentralManagerDelegate {
    weak var webView: WKWebView?
    private let motionManager = CMMotionManager()
    private var centralManager: CBCentralManager?
    private var arSession: ARSession?
    private var latestMagUt: Double?
    private var bleCache: [String: [String: Any]] = [:]
    private var timer: Timer?

    func startSensors() {
        if motionManager.isMagnetometerAvailable {
            motionManager.magnetometerUpdateInterval = 0.25
            motionManager.startMagnetometerUpdates(to: .main) { [weak self] data, _ in
                guard let f = data?.magneticField else { return }
                let mag = sqrt(f.x * f.x + f.y * f.y + f.z * f.z)
                self?.latestMagUt = (mag * 10.0).rounded() / 10.0
            }
        }
        centralManager = CBCentralManager(delegate: self, queue: .main)

        if ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) {
            let config = ARWorldTrackingConfiguration()
            config.sceneReconstruction = .mesh
            let session = ARSession()
            session.delegate = self
            session.run(config)
            arSession = session
        }

        timer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            self?.pushToWeb()
        }
    }

    func stopSensors() {
        motionManager.stopMagnetometerUpdates()
        arSession?.pause()
        timer?.invalidate()
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn {
            central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true])
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String : Any], rssi RSSI: NSNumber) {
        let id = peripheral.identifier.uuidString
        bleCache[id] = [
            "address": id,
            "name": peripheral.name ?? "BLE iPad \(id.prefix(5))",
            "rssiDbm": RSSI.intValue
        ]
    }

    private func pushToWeb() {
        var payload: [String: Any] = [
            "ble": Array(bleCache.values.prefix(16))
        ]
        if let mag = latestMagUt {
            payload["magnetometerUt"] = mag
        }
        guard let jsonData = try? JSONSerialization.data(withJSONObject: payload),
              let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript("window.__ECHOMESH_NATIVE_UPDATE__ && window.__ECHOMESH_NATIVE_UPDATE__(\\(jsonStr));")
        }
    }
}

struct EchoMeshWebView: UIViewRepresentable {
    let url: URL
    let bridge: IpadNativeSensorBridge

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        let webView = WKWebView(frame: .zero, configuration: config)
        bridge.webView = webView
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
`
  );

  zip.file(
    'README_IPAD_XCODE.md',
    `# ${config.appName} — App Nativa iPadOS + LiDAR (Xcode / SwiftUI)

## Instalación Directa Rápida en iPad (sin Mac)
1. Descarga e instala el archivo **${config.appName}.mobileconfig** desde **Ajustes** de EchoMesh 3D (o abre ${config.appUrl} en Safari y pulsa **Compartir -> Añadir a pantalla de inicio**).
2. La aplicación quedará instalada en la pantalla de inicio de tu iPad con soporte offline, cámara trasera/frontal, micrófono y giroscopio.

## Compilar App Nativa con LiDAR ARKit + CoreBluetooth (Xcode)
1. Crea un proyecto iOS/iPadOS App en **Xcode 15+**.
2. Copia \`EchoMeshApp.swift\`, \`ContentView.swift\` e \`Info.plist\`.
3. Selecciona tu iPad conectado por USB-C o exporta el archivo **.ipa** para instalación Ad-Hoc / TestFlight.
`
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    fileName: `EchoMesh3D-iPadOS-v${config.versionName}-LiDAR-Xcode.zip`,
    fileCount: Object.keys(zip.files).length,
  };
}
