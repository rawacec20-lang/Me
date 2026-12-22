import type { ArchitectureLayerId } from './sensorTypes';

export type AuditImplementationStatus =
  | 'funcional'
  | 'experimental'
  | 'simulado_parcial'
  | 'requiere_hardware'
  | 'generador_proyecto';

export interface AuditedModuleEntry {
  id: string;
  moduleName: string;
  filePath: string;
  layer: ArchitectureLayerId;
  status: AuditImplementationStatus;
  realInputs: string;
  estimatedOrHeuristicOutputs: string;
  platformSupport: {
    android: string;
    macos: string;
    web: string;
  };
  limitationsAndFindings: string;
}

export const TECHNICAL_AUDIT_INVENTORY: AuditedModuleEntry[] = [
  {
    id: 'spatial-twin-canvas',
    moduleName: 'SpatialTwinCanvas',
    filePath: 'src/components/SpatialTwinCanvas.tsx',
    layer: 'spatial_reconstruction',
    status: 'funcional',
    realInputs: 'Nodos Mesh reales, muros escaneados, nubes .ply/.xyz/.json, rayos ópticos y toma aérea',
    estimatedOrHeuristicOutputs: 'Malla poligonal triangulada y proyección visual de nodos RTT',
    platformSupport: {
      android: 'WebGL2 GPU en WebView/Chrome',
      macos: 'WebGL2 / Metal ANGLE en navegador o Electron',
      web: 'Three.js WebGL2 con recuperación webglcontextlost',
    },
    limitationsAndFindings:
      'Requiere WebGL2 hardware/software; si falla se degrada automáticamente a PolarRadarFinder.',
  },
  {
    id: 'photogrammetry-lidar',
    moduleName: 'PhotogrammetryLidar & SpatialAnalysis3D',
    filePath: 'src/engine/photogrammetryLidar.ts / spatialAnalysis3D.ts',
    layer: 'spatial_reconstruction',
    status: 'experimental',
    realInputs: 'Nubes de puntos importadas (.ply/.xyz/.pcd), ecos acústicos y píxeles RGB reales',
    estimatedOrHeuristicOutputs:
      'Profundidad desde fotos RGB etiquetada explícitamente como Estimación Monocular RGB (no es LiDAR ToF real)',
    platformSupport: {
      android: 'ARCore Depth API solo vía compilación nativa Gradle; web usa estimación monocular',
      macos: 'Importación y análisis real de nubes LiDAR externas (.ply/.xyz/.pcd)',
      web: 'Importación .ply/.xyz/.pcd + detección de planos + comparación Scan A vs Scan B',
    },
    limitationsAndFindings:
      'Fotos RGB individuales no contienen geometría métrica ToF real; las distancias de cámara deben calibrarse con escala.',
  },
  {
    id: 'optical-camera-view',
    moduleName: 'OpticalCameraView & OpticalFilters',
    filePath: 'src/components/OpticalCameraView.tsx / src/engine/opticalFilters.ts',
    layer: 'signal_processing',
    status: 'funcional',
    realInputs: 'Frames reales getUserMedia, histograma 256 niveles, movimiento inter-frame, matrices térmicas externas',
    estimatedOrHeuristicOutputs:
      'Filtro thermal_emf etiquetado como falso color digital por luminancia (nunca °C); temperatura real solo desde cámara térmica externa',
    platformSupport: {
      android: 'Cámara trasera + controles WebRTC / UVC térmico externo',
      macos: 'Cámara FaceTime/USB + bridge UVC térmico/NIR',
      web: '6 módulos diferenciados (RGB, Baja luz, NIR, Térmica externa, Análisis, Comparación)',
    },
    limitationsAndFindings:
      'Los sensores RGB de consumo llevan filtro IR-cut; solo detectan LEDs NIR intensos (850nm) o requieren sensor externo sin filtro.',
  },
  {
    id: 'spectrum-rf-panel',
    moduleName: 'SpectrumRfPanel & RfSpectrumEngine',
    filePath: 'src/components/SpectrumRfPanel.tsx / src/engine/rfSpectrumEngine.ts',
    layer: 'signal_processing',
    status: 'requiere_hardware',
    realInputs: 'FFT acústico de micrófono real, WebBluetooth, escaneo Wi-Fi/BLE nativo Android, SDR USB/Bridge',
    estimatedOrHeuristicOutputs:
      'Distancia por RSSI usando modelo Log-Distance con intervalo ±Δd metros calibrable (P₀, n, σ)',
    platformSupport: {
      android: 'WifiManager + BLE en APK + WebBluetooth + USB OTG SDR',
      macos: 'CoreWLAN / CoreBluetooth / RTL-SDR / HackRF vía compañero macOS o WebUSB',
      web: 'FFT audio + WebBluetooth + WebUSB SDR (sin hardware SDR no genera espectro RF falso)',
    },
    limitationsAndFindings:
      'Los navegadores bloquean el acceso directo al chip Wi-Fi (SSID/BSSID/RSSI); requiere bridge nativo Android/macOS o SDR.',
  },
  {
    id: 'trilateration-engine',
    moduleName: 'Trilateration & Signal Variation',
    filePath: 'src/engine/trilateration.ts',
    layer: 'signal_processing',
    status: 'funcional',
    realInputs: 'Posiciones de nodos ancla reales y RSSI dBm medido',
    estimatedOrHeuristicOutputs: 'Coordenadas XYZ por mínimos cuadrados cuando existen ≥ 3 anclas online',
    platformSupport: {
      android: 'Completo',
      macos: 'Completo',
      web: 'Completo (determinista en TS puro)',
    },
    limitationsAndFindings:
      'Sin ≥ 3 anclas físicas con RSSI real medido, la posición es estimada por dirección/modelo log-distance.',
  },
  {
    id: 'sonar-simulation',
    moduleName: 'SonarSimulation Engine',
    filePath: 'src/engine/sonarSimulation.ts',
    layer: 'core_engine',
    status: 'funcional',
    realInputs: 'Ingesta real de micrófono sonar, cámara IR, magnetómetro, Wi-Fi/BLE y nodos Mesh',
    estimatedOrHeuristicOutputs: 'Proyección direccional desde sensorRigYawDeg cuando falta rango ToF',
    platformSupport: {
      android: 'Completo',
      macos: 'Completo',
      web: 'Completo (cero objetivos inventados al iniciar)',
    },
    limitationsAndFindings:
      'El nombre histórico es sonarSimulation.ts, pero inicia en cero entidades falsas y solo ingiere señales reales o muros trazados.',
  },
  {
    id: 'polar-radar-finder',
    moduleName: 'PolarRadarFinder',
    filePath: 'src/components/PolarRadarFinder.tsx',
    layer: 'spatial_reconstruction',
    status: 'funcional',
    realInputs: 'Objetivos activos en SpatialWorldState y distancia euclidiana al Rig',
    estimatedOrHeuristicOutputs: 'Vista polar 2D sin dependencia WebGL',
    platformSupport: {
      android: 'Canvas 2D',
      macos: 'Canvas 2D',
      web: 'Canvas 2D',
    },
    limitationsAndFindings: 'Barrido visual continuo en canvas cuando hay señales; no inventa contactos.',
  },
  {
    id: 'security-cameras-vault',
    moduleName: 'SecurityCamerasView, CameraAiEngine & ZeroTrustVault',
    filePath: 'src/components/SecurityCamerasView.tsx / src/utils/zeroTrustVault.ts',
    layer: 'security_layer',
    status: 'funcional',
    realInputs: 'Cifrado AES-256-GCM PBKDF2 210k iter, WebRTC P2P LAN, tokens efímeros QR, streams HTTP/MJPEG',
    estimatedOrHeuristicOutputs: 'Heurística Edge AI offline + Gemini Vision opcional en servidor',
    platformSupport: {
      android: 'WebRTC + QR Scanner + MJPEG LAN',
      macos: 'WebRTC + QR + RTSP gateway local',
      web: 'WebCrypto AES-256-GCM + WebRTC',
    },
    limitationsAndFindings:
      'Navegadores no decodifican RTSP TCP directo sin pasarela local (ffmpeg/WebRTC gateway en LAN/macOS).',
  },
  {
    id: 'real-sensors-mesh',
    moduleName: 'RealSensors & Mesh Synchronization',
    filePath: 'src/utils/realSensors.ts / server.ts',
    layer: 'sensor_integration',
    status: 'funcional',
    realInputs: 'Ping HTTP RTT, Magnetómetro GenericSensor/Bridge, DeviceOrientation, WebSocket /ws/lan',
    estimatedOrHeuristicOutputs: 'Jitter estadístico sobre histórico de ping',
    platformSupport: {
      android: 'Magnetómetro + WiFi nativo + IMU',
      macos: 'RTT + Bridge CoreWLAN/USB',
      web: 'DeviceOrientation + Generic Sensor (según permisos HTTPS)',
    },
    limitationsAndFindings:
      'Magnetometer API en Chrome requiere flag experimental o puente nativo Android.',
  },
  {
    id: 'android-apk-packager',
    moduleName: 'Android APK Packager & Binary APK Compiler',
    filePath: 'src/utils/androidApkPackager.ts / src/utils/apkBinaryBuilder.ts',
    layer: 'platform_adapters',
    status: 'funcional',
    realInputs: 'Compila APK binario firmado v1+v2 con assets/www/ completo + proyecto Kotlin/Gradle',
    estimatedOrHeuristicOutputs: 'DEX mínimo funcional con puente WebView; ARCore Depth API requiere compilación Gradle',
    platformSupport: {
      android: 'APK instalable directo generado por /api/android/build-apk',
      macos: 'Genera proyecto Gradle para Android Studio',
      web: 'Descarga directa .apk sin ZIP y subida a Google Drive',
    },
    limitationsAndFindings:
      'El APK binario directo incluye WebView completo offline + permisos; para sensores C++/ARCore nativos usar el proyecto Gradle incluido.',
  },
  {
    id: 'ipad-arkit-generator',
    moduleName: 'iPadOS ARKit Project Generator',
    filePath: 'src/utils/ipadAppPackager.ts',
    layer: 'platform_adapters',
    status: 'generador_proyecto',
    realInputs: 'Genera código SwiftUI/WKWebView + ARKit/RoomPlan + .mobileconfig WebClip',
    estimatedOrHeuristicOutputs: 'Proyecto fuente Xcode (requiere compilar en Mac con Xcode)',
    platformSupport: {
      android: 'No aplica',
      macos: 'Compilable con Xcode para iPadOS con LiDAR/RoomPlan',
      web: 'Descarga .zip del proyecto Xcode y .mobileconfig',
    },
    limitationsAndFindings:
      'No es un .ipa precompilado; Apple exige firma con certificado de desarrollador en macOS/Xcode.',
  },
  {
    id: 'macos-companion-generator',
    moduleName: 'macOS Desktop Container & Bridge Generator',
    filePath: 'src/platform/macosPackager.ts',
    layer: 'platform_adapters',
    status: 'generador_proyecto',
    realInputs: 'Genera contenedor Electron + helpers macOS (CoreWLAN/SDR USB/Térmica/PLY) + bridge localhost',
    estimatedOrHeuristicOutputs: 'Proyecto fuente de escritorio macOS (requiere npm/Xcode en Mac para empaquetar .app/.dmg)',
    platformSupport: {
      android: 'No aplica',
      macos: 'Conecta por bridge local ws/http :47890 o ejecuta app Electron en macOS',
      web: 'Descarga paquete fuente EchoMesh-macOS-Desktop.zip',
    },
    limitationsAndFindings:
      'Las aplicaciones firmadas de macOS (.app/.dmg) no se compilan dentro del navegador; se entrega el proyecto completo listo para construir en Mac.',
  },
  {
    id: 'recordings-and-experiment-db',
    moduleName: 'RecordingsView, ExperimentDb & ReportExporter',
    filePath: 'src/components/RecordingsView.tsx / src/engine/experimentDb.ts / reportExporter.ts',
    layer: 'experiment_storage',
    status: 'funcional',
    realInputs: 'Grabaciones WebM/MP4, bitácora de eventos, escaneos 3D, capturas ópticas y snapshots RF',
    estimatedOrHeuristicOutputs: 'Reportes JSON, CSV y Markdown reproducibles',
    platformSupport: {
      android: 'IndexedDB / LocalStorage + Google Drive',
      macos: 'IndexedDB / LocalStorage + exportación local',
      web: 'IndexedDB / LocalStorage + descarga directa',
    },
    limitationsAndFindings: 'MediaRecorder depende de codecs soportados por el navegador (VP9/WebM o H.264/MP4).',
  },
  {
    id: 'pwa-offline',
    moduleName: 'PWA & Service Worker Offline',
    filePath: 'public/sw.js / public/manifest.webmanifest / src/components/PWAInstallButton.tsx',
    layer: 'platform_adapters',
    status: 'funcional',
    realInputs: 'Manifest instalable y caché offline de assets locales',
    estimatedOrHeuristicOutputs: 'Experiencia web instalable (no sustituye drivers nativos ni compilación Desktop/APK)',
    platformSupport: {
      android: 'PWA instalable Chrome + APK nativo separado',
      macos: 'PWA Safari/Chrome + Proyecto Desktop macOS separado',
      web: 'Totalmente operativa offline tras primera carga',
    },
    limitationsAndFindings:
      'Una PWA está sujeta al sandbox del navegador (sin raw sockets TCP/RTSP ni acceso directo a Wi-Fi RSSI del SO).',
  },
];

export interface ArchitectureLayerSummary {
  id: ArchitectureLayerId;
  code: string;
  title: string;
  responsibility: string;
  keyFiles: string[];
}

export const ARCHITECTURE_LAYERS: ArchitectureLayerSummary[] = [
  {
    id: 'core_engine',
    code: 'A',
    title: 'Core Engine',
    responsibility: 'Estado espacial unificado, ciclo determinista, coordinación de sala Mesh y tipos centrales.',
    keyFiles: ['src/engine/types.ts', 'src/engine/sonarSimulation.ts', 'src/engine/eventRecorder.ts'],
  },
  {
    id: 'sensor_integration',
    code: 'B',
    title: 'Sensor Integration Layer',
    responsibility: 'Registro normalizado de 15 campos por sensor, validación de hardware y calibración.',
    keyFiles: ['src/engine/sensorTypes.ts', 'src/engine/sensorRegistry.ts', 'src/utils/realSensors.ts'],
  },
  {
    id: 'signal_processing',
    code: 'C',
    title: 'Signal Processing Engine',
    responsibility: 'Procesamiento óptico 256-bin, NIR, matrices térmicas externas, RF log-distance ±Δd, SDR FFT y trilateración.',
    keyFiles: ['src/engine/opticalFilters.ts', 'src/engine/thermalExternal.ts', 'src/engine/rfSpectrumEngine.ts', 'src/engine/trilateration.ts'],
  },
  {
    id: 'spatial_reconstruction',
    code: 'D',
    title: 'Spatial Reconstruction Engine',
    responsibility: 'Nubes .ply/.xyz/.pcd, malla poligonal, planos suelo/techo/muros, área/volumen y detección de cambios 3D.',
    keyFiles: ['src/engine/spatialAnalysis3D.ts', 'src/engine/photogrammetryLidar.ts', 'src/components/SpatialTwinCanvas.tsx'],
  },
  {
    id: 'ai_research',
    code: 'E',
    title: 'AI Research Engine',
    responsibility: 'Edge AI offline de vigilancia y análisis multimodal opcional Gemini Vision/Espacial.',
    keyFiles: ['src/engine/cameraAiEngine.ts', 'server.ts'],
  },
  {
    id: 'security_layer',
    code: 'F',
    title: 'Security Layer',
    responsibility: 'Bóveda AES-256-GCM PBKDF2, Escudo Cero-Confianza LAN, tokens efímeros QR y sanitización de rutas.',
    keyFiles: ['src/utils/zeroTrustVault.ts', 'src/utils/lanSecurityClient.ts'],
  },
  {
    id: 'experiment_storage',
    code: 'G',
    title: 'Storage & Experiment Database',
    responsibility: 'Historial persistente de reconstrucciones 3D, capturas ópticas A/B y snapshots RF por ubicación.',
    keyFiles: ['src/engine/experimentDb.ts', 'src/components/RecordingsView.tsx'],
  },
  {
    id: 'platform_adapters',
    code: 'H',
    title: 'Platform Adapters',
    responsibility: 'Adaptadores independientes para Android (APK/Bridge), macOS (Companion Desktop) y Web/iPadOS.',
    keyFiles: ['src/platform/webAdapter.ts', 'src/platform/androidAdapter.ts', 'src/platform/macosPackager.ts', 'src/utils/apkBinaryBuilder.ts'],
  },
  {
    id: 'export_reporting',
    code: 'I',
    title: 'Export & Reporting Engine',
    responsibility: 'Exportación reproducible en JSON, CSV, PLY/XYZ y reportes Markdown científicos + Google Drive.',
    keyFiles: ['src/engine/reportExporter.ts', 'src/utils/googleDriveAuth.ts'],
  },
];

export function computeAuditStatusCounts(
  entries: AuditedModuleEntry[] = TECHNICAL_AUDIT_INVENTORY
): Record<AuditImplementationStatus, number> {
  const counts: Record<AuditImplementationStatus, number> = {
    funcional: 0,
    experimental: 0,
    simulado_parcial: 0,
    requiere_hardware: 0,
    generador_proyecto: 0,
  };
  for (const e of entries) {
    counts[e.status] += 1;
  }
  return counts;
}
