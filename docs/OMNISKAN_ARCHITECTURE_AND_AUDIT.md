# OMNISKAN — Auditoría Técnica, Arquitectura y Guía de Despliegue

## 1. Auditoría Honesta del Repositorio Existente

Clasificación según estado real verificado en código:

1. **Funciona realmente**
   - `src/components/SpatialTwinCanvas.tsx`: visor Three.js WebGL2 con recuperación ante `webglcontextlost`, muros 3D, locaciones, anomalías y nube de puntos.
   - `src/engine/sceneStore.ts` + `src/components/ArchitecturalRoomTracer.tsx`: gestión multi-escena persistente, reset/creación limpia, trazo arquitectónico por esquinas con Orto 90°/grid/cinta láser y 7 formas de cuarto.
   - `src/components/OpticalCameraView.tsx` + `src/engine/opticalFilters.ts`: captura `getUserMedia`, histograma 256 bins, detección de movimiento inter-frame, NIR heurístico y comparación A/B.
   - `src/engine/trilateration.ts`: mínimos cuadrados XYZ con ≥ 3 anclas y modelo RSSI log-distance con incertidumbre ±Δd.
   - `src/engine/deviceManager.ts` + `OmniskanDeviceManagerView.tsx`: registro único permanente, asistentes YI CONNECT / V360 CONNECT, matriz de compatibilidad y política BLE (solo control/telemetría).
   - `src/engine/audioIntelligence.ts`: estimación de retardo por correlación cruzada, VAD, clasificación por bandas FFT, etiquetas honestas (sin falso 5.1) y generador `mediamtx.omniskan.yml`.
   - `src/engine/omniskanIntelligence.ts`: deduplicación espacial de personas cámara/radar y buscador natural offline sobre registros reales.
   - `src/utils/zeroTrustVault.ts`: cifrado AES-256-GCM PBKDF2 (210k iteraciones) local con fallback seguro para orígenes HTTP LAN.
   - `src/engine/experimentDb.ts`, `src/components/RecordingsView.tsx`, `src/engine/reportExporter.ts`.
   - `src/utils/apkBinaryBuilder.ts` + `src/utils/androidApkPackager.ts`: compilador APK firmado v1+v2 con `assets/www/` completo + proyecto Kotlin/Gradle.
   - `server.ts`: servidor LAN offline-first con WebSocket `/ws/lan`, rutas de seguridad Zero Trust y compilación APK.

2. **Funciona parcialmente / experimental**
   - `src/engine/photogrammetryLidar.ts`: proyección RGB sobre muros/formas medidas etiquetada honestamente como `monocular_estimated` (no es LiDAR ToF real).
   - `src/engine/cameraAiEngine.ts`: Edge AI local heurístico; Gemini Vision es opcional y requiere conectividad/API en servidor.
   - `src/engine/sonarSimulation.ts`: ingiere señales reales de micrófono/cámara/mesh; no inventa personas ni emisores ficticios al iniciar.

3. **Requiere hardware o bridge nativo**
   - `SpectrumRfPanel.tsx` / `rfSpectrumEngine.ts`: Wi-Fi RSSI directo, SDR (RTL-SDR/HackRF), FMCW mmWave, UWB y cámara térmica radiométrica requieren hardware externo o bridge nativo Android/macOS.
   - Cámaras RTSP/ONVIF en navegador requieren pasarela local MediaMTX/FFmpeg hacia WebRTC.

4. **Generadores de proyecto (no binarios macOS/iPadOS precompilados)**
   - `src/utils/ipadAppPackager.ts`: genera proyecto fuente Xcode (SwiftUI/ARKit/RoomPlan). Requiere compilación en macOS con Xcode.
   - `src/platform/macosPackager.ts`: genera contenedor fuente Electron + bridge macOS (`:47890`). Requiere empaquetado en Mac.

5. **Pendiente de hardware / SDK oficial externo**
   - Integración directa con sesiones privadas YI IoT (requiere SDK/API oficial autorizado; invitaciones compartidas no proporcionan URL RTSP).
   - Modelos locales Whisper / DeepFilterNet / RNNoise en nativo (interfaz lista en `AudioIntelligenceView`).

## 2. Arquitectura Offline-First y Transporte

- **Almacenamiento local**: `localStorage` + `IndexedDB` (`omniscan_scenes_v1`, `omniscan_devices_v1`, `omniscan_event_queue_v1`, `experimentDb`). Sin dependencia obligatoria de Firebase ni la nube.
- **Política Bluetooth**: BLE/Bluetooth Classic se reserva exclusivamente para emparejamiento, configuración, control y telemetría. El vídeo HD debe circular por Wi-Fi local, Wi-Fi Direct, Ethernet o USB.
- **NVR Local Independiente (MediaMTX + FFmpeg)**: descarga `mediamtx.omniskan.yml` desde *Audio inteligente* y ejecútalo junto a `mediamtx` para grabar RTSP 24/7 en SSD interno, disco externo USB o NAS local.

## 3. Seguridad (OMNISKAN Zero Trust)

- Cifrado **AES-256-GCM** local en navegador/app sin Internet.
- Identidad criptográfica por dispositivo (`cryptoFingerprint`).
- Revocación y reautorización inmediata desde *Seguridad y privacidad* o *Dispositivos*.
- Ninguna contraseña de cámara se almacena en texto plano ni dentro del código fuente.
- Nota: el almacenamiento seguro de sistema operativo (`Android Keystore`, `Apple Keychain`) aplica al compilar los proyectos nativos Kotlin/Swift.

## 4. Instalaciones por Plataforma

- **Web / PWA**: abre la URL de la aplicación e instala como PWA para uso offline.
- **Android**: usa el empaquetador APK desde *Configuración* o compila el proyecto Kotlin/Gradle en Android Studio para ARCore Depth API, Wi-Fi Direct y Camera2.
- **iPadOS (ARKit/LiDAR)**: descarga el proyecto Xcode generado, ábrelo en Mac y firma con tu equipo de desarrollador.
- **macOS**: descarga el paquete Companion Desktop (`Electron + helpers CoreWLAN/USB/PLY`), ejecuta `npm install && npm start` en macOS y habilita el bridge local en `http://127.0.0.1:47890`.
