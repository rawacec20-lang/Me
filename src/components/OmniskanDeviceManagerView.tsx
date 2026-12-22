import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  Camera,
  CheckCircle2,
  Cpu,
  Download,
  FileJson,
  ImageUp,
  Link2,
  Loader2,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import {
  buildCandidateUrlsForIp,
  buildLinkedCameraAndDossier,
  CAMERA_VENDOR_PROFILES,
  discoverBrowserVideoDevices,
  generateLocalLanDiscoveryBridgeScript,
  generateMediaMtxConfigYaml,
  getVendorProfile,
  parseVendorCameraPayload,
  probeCameraStreamFromBrowser,
  type BrowserStreamProbeResult,
  type CameraAppVendorId,
  type ParsedVendorPairingData,
} from '../engine/cameraAutoConnect';
import {
  createDeviceDossier,
  DEVICE_COMPATIBILITY_MATRIX,
  evaluateVideoTransportPolicy,
  validateV360ConnectPayload,
  validateYiConnectPayload,
  type DeviceConnectionType,
  type DeviceProtocolId,
  type InviteOrQrValidationResult,
  type OmniskanDeviceDossier,
  type OmniskanVendorId,
} from '../engine/deviceManager';
import type { LocationZone, SecurityCameraDevice } from '../engine/types';
import { extractCameraPairingInfoFromImage } from '../utils/lanSecurityClient';

interface OmniskanDeviceManagerViewProps {
  devices: OmniskanDeviceDossier[];
  cameras: SecurityCameraDevice[];
  locations: LocationZone[];
  roomId: string;
  deviceId: string;
  lanAuthToken: string | null;
  onAddDevice: (device: OmniskanDeviceDossier) => void;
  onUpdateDevice: (device: OmniskanDeviceDossier) => void;
  onDeleteDevice: (deviceId: string) => void;
  onLinkCamera: (camera: SecurityCameraDevice, dossier: OmniskanDeviceDossier) => void;
  onOpenLegacyCameras: () => void;
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function OmniskanDeviceManagerView({
  devices,
  cameras,
  locations,
  roomId,
  deviceId,
  lanAuthToken,
  onAddDevice,
  onUpdateDevice,
  onDeleteDevice,
  onLinkCamera,
  onOpenLegacyCameras,
}: OmniskanDeviceManagerViewProps) {
  const [subTab, setSubTab] = useState<
    'auto_connect' | 'registry' | 'yi_connect' | 'v360_connect' | 'matrix'
  >('auto_connect');

  // Auto-Connect Hub State
  const [selectedAppVendor, setSelectedAppVendor] = useState<CameraAppVendorId>('yi_iot');
  const [quickInput, setQuickInput] = useState('');
  const [bridgeJsonInput, setBridgeJsonInput] = useState('');
  const [parsedData, setParsedData] = useState<ParsedVendorPairingData | null>(null);
  const [selectedLocId, setSelectedLocId] = useState<string>(() => locations[0]?.id || '');
  const [isExtractingImage, setIsExtractingImage] = useState(false);
  const [isProbingStream, setIsProbingStream] = useState(false);
  const [probeResult, setProbeResult] = useState<BrowserStreamProbeResult | null>(null);
  const [usbDevices, setUsbDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [isScanningUsb, setIsScanningUsb] = useState(false);
  const [screenshotPreviewUrl, setScreenshotPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // One-time device registration form state
  const [label, setLabel] = useState('');
  const [vendor, setVendor] = useState<OmniskanVendorId>('onvif_generic');
  const [model, setModel] = useState('');
  const [address, setAddress] = useState('192.168.1.50');
  const [connType, setConnType] = useState<DeviceConnectionType>('wifi_local');
  const [protocol, setProtocol] = useState<DeviceProtocolId>('RTSP');
  const [notes, setNotes] = useState('');

  // YI CONNECT & V360 CONNECT wizard state
  const [yiInput, setYiInput] = useState('');
  const [yiResult, setYiResult] = useState<InviteOrQrValidationResult | null>(null);
  const [yiRegion, setYiRegion] = useState('México / Latinoamérica');
  const [yiModelType, setYiModelType] = useState('Domo 1080p Wi-Fi');
  const [yiStep, setYiStep] = useState<1 | 2 | 3>(1);
  const [v360Input, setV360Input] = useState('');
  const [v360Result, setV360Result] = useState<InviteOrQrValidationResult | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(
    null
  );

  const activeVendorProfile = getVendorProfile(selectedAppVendor);
  const policy = evaluateVideoTransportPolicy(connType);

  const notify = (tone: 'ok' | 'warn' | 'err', text: string) => {
    setFeedback({ tone, text });
  };

  const handleAnalyzeQuickInput = () => {
    const parsed = parseVendorCameraPayload(quickInput, selectedAppVendor);
    setParsedData(parsed);
    setSelectedAppVendor(parsed.vendor);
    setProbeResult(null);
    notify(
      'ok',
      `Datos detectados para ${parsed.appName}. Revisa los campos y pulsa "Vincular y Activar Cámara".`
    );
  };

  const handleScreenshotSelected = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      notify('err', 'Sube una imagen PNG o JPG (captura de la app o foto del QR/etiqueta).');
      return;
    }
    setIsExtractingImage(true);
    setProbeResult(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        reader.readAsDataURL(file);
      });
      setScreenshotPreviewUrl(dataUrl);
      const base64 = dataUrl.split(',')[1] || '';
      const mimeType: 'image/jpeg' | 'image/png' =
        file.type === 'image/png' ? 'image/png' : 'image/jpeg';

      const extracted = await extractCameraPairingInfoFromImage({
        roomId,
        token: lanAuthToken,
        deviceId,
        imageBase64: base64,
        mimeType,
        vendorHint: activeVendorProfile.appName,
      });

      const prof = getVendorProfile(extracted.vendor);
      const candidates = buildCandidateUrlsForIp({
        vendor: extracted.vendor,
        ip: extracted.localIp,
        port: extracted.port || undefined,
      });

      const mapped: ParsedVendorPairingData = {
        vendor: extracted.vendor,
        appName: prof.appName,
        cameraName:
          extracted.cameraName ||
          (extracted.model ? `${prof.shortLabel} ${extracted.model}` : `${prof.shortLabel} Cámara`),
        model: extracted.model || prof.appName,
        serialOrUid: extracted.serialOrUid,
        macAddress: extracted.macAddress,
        localIp: extracted.localIp,
        port: extracted.port || prof.rtspPort || 80,
        wifiSsid: extracted.wifiSsid,
        firmware: extracted.firmware,
        rtspUrl: extracted.rtspUrl || candidates.rtsp[0] || '',
        httpStreamUrl: candidates.http[0] || '',
        onvifPath: extracted.onvifPath || (prof.onvifPort ? '/onvif/device_service' : ''),
        candidateRtspUrls: candidates.rtsp,
        candidateHttpUrls: candidates.http,
        capabilities: {
          ptz: extracted.supportsPtz || prof.supportsPtz,
          twoWayAudio: extracted.supportsTwoWayAudio || prof.supportsTwoWayAudio,
          irNightVision: extracted.supportsIrNightVision,
          hd1080p: true,
        },
        readiness:
          extracted.rtspUrl || extracted.localIp
            ? prof.supportsDirectRtsp
              ? 'needs_local_rtsp_gateway'
              : prof.defaultReadiness
            : prof.defaultReadiness,
        setupSteps: prof.setupSteps,
        honestNote: extracted.detectedNotes || prof.honestNote,
        source: 'ai_screenshot',
        confidence: extracted.confidence,
      };

      setSelectedAppVendor(mapped.vendor);
      setParsedData(mapped);
      notify(
        'ok',
        `Información extraída automáticamente (${mapped.appName}${
          mapped.localIp ? ` · IP ${mapped.localIp}` : ''
        }${extracted.verificationCodePresent ? ' · código visible en etiqueta' : ''}).`
      );
    } catch (err) {
      notify(
        'warn',
        err instanceof Error
          ? err.message
          : 'No se pudo leer la captura. Puedes pegar el texto/QR o IP manualmente.'
      );
    } finally {
      setIsExtractingImage(false);
    }
  };

  const handleScanUsbDevices = async () => {
    setIsScanningUsb(true);
    try {
      const list = await discoverBrowserVideoDevices();
      setUsbDevices(list);
      if (list.length === 0) {
        notify('warn', 'No se detectaron cámaras USB o integradas con permiso en este dispositivo.');
      } else {
        notify('ok', `Se detectaron ${list.length} cámara(s) USB / integrada(s) listas para vincular.`);
      }
    } finally {
      setIsScanningUsb(false);
    }
  };

  const handleLinkUsbDevice = (dev: { deviceId: string; label: string }) => {
    const loc = locations.find((l) => l.id === selectedLocId);
    const data: ParsedVendorPairingData = {
      vendor: 'usb_uvc',
      appName: 'Cámara USB / Integrada',
      cameraName: dev.label,
      model: 'UVC / WebRTC Directo',
      serialOrUid: dev.deviceId.slice(0, 16),
      macAddress: '',
      localIp: 'USB-Direct',
      port: 0,
      wifiSsid: 'USB UVC Directo',
      firmware: '',
      rtspUrl: '',
      httpStreamUrl: '',
      onvifPath: '',
      candidateRtspUrls: [],
      candidateHttpUrls: [],
      capabilities: { ptz: false, twoWayAudio: false, irNightVision: false, hd1080p: true },
      readiness: 'direct_browser_live',
      setupSteps: [],
      honestNote: 'Cámara local lista para vista en vivo, filtros ópticos, grabación e IA.',
      source: 'usb_auto',
      deviceId: dev.deviceId,
    };
    const { camera, dossier } = buildLinkedCameraAndDossier({
      data,
      locationId: loc?.id,
      locationName: loc?.name,
      position: loc ? { x: loc.center.x, y: 1.9, z: loc.center.z } : { x: 0, y: 1.9, z: -1 },
    });
    onLinkCamera({ ...camera, peerNodeId: `uvc:${dev.deviceId}` }, dossier);
    notify('ok', `"${camera.name}" vinculada y lista en Cámaras en vivo + Mapa 3D.`);
  };

  const handleProbeStream = async () => {
    if (!parsedData) return;
    const urlToTest = parsedData.httpStreamUrl || parsedData.rtspUrl;
    setIsProbingStream(true);
    try {
      const res = await probeCameraStreamFromBrowser(urlToTest);
      setProbeResult(res);
    } finally {
      setIsProbingStream(false);
    }
  };

  const handleCommitLinkedCamera = () => {
    if (!parsedData) return;
    const loc = locations.find((l) => l.id === selectedLocId);
    const { camera, dossier } = buildLinkedCameraAndDossier({
      data: parsedData,
      locationId: loc?.id,
      locationName: loc?.name,
      position: loc ? { x: loc.center.x, y: 2.1, z: loc.center.z } : { x: 0, y: 2.1, z: -1.4 },
    });
    onLinkCamera(camera, dossier);
    notify(
      'ok',
      `"${camera.name}" vinculada en Device Manager, Cámaras en vivo y Mapa 3D.`
    );
  };

  const handleImportBridgeJson = () => {
    try {
      const parsed = JSON.parse(bridgeJsonInput) as {
        onvif?: Array<{ ip?: string; onvif?: string }>;
        cameras?: Array<{ ip?: string; openPorts?: string[] }>;
      };
      const ips = new Map<string, { onvif?: string; ports: string[] }>();
      for (const h of parsed.onvif ?? []) {
        if (h.ip) ips.set(h.ip, { onvif: h.onvif, ports: [] });
      }
      for (const c of parsed.cameras ?? []) {
        if (c.ip) {
          const prev = ips.get(c.ip);
          ips.set(c.ip, {
            onvif: prev?.onvif,
            ports: Array.isArray(c.openPorts) ? c.openPorts : [],
          });
        }
      }
      if (ips.size === 0) {
        notify('warn', 'El JSON no contiene cámaras detectadas.');
        return;
      }
      let added = 0;
      const loc = locations.find((l) => l.id === selectedLocId);
      ips.forEach((info, ip) => {
        const portText = info.ports.join(' ');
        const vendorGuess: CameraAppVendorId = portText.includes('2020')
          ? 'tapo'
          : portText.includes('8899')
            ? 'v360_pro'
            : portText.includes('8000')
              ? 'reolink'
              : info.onvif
                ? 'onvif_generic'
                : 'rtsp_lan';
        const data = parseVendorCameraPayload(info.onvif || ip, vendorGuess);
        data.localIp = ip;
        data.cameraName = `${getVendorProfile(vendorGuess).shortLabel} (${ip.split('.').pop()})`;
        const { camera, dossier } = buildLinkedCameraAndDossier({
          data,
          locationId: loc?.id,
          locationName: loc?.name,
        });
        onLinkCamera(camera, dossier);
        added += 1;
      });
      setBridgeJsonInput('');
      notify('ok', `Se vincularon automáticamente ${added} cámara(s) detectada(s) en tu red local.`);
    } catch {
      notify('err', 'JSON inválido. Pega exactamente el resumen JSON que imprimió omniskan-camera-bridge.mjs.');
    }
  };

  const handleRegisterOnce = () => {
    const dev = createDeviceDossier({
      label: label || `${vendor.toUpperCase()} Local`,
      vendor,
      model: model || 'Modelo pendiente de verificación',
      connectionType: connType,
      address,
      protocols: [protocol],
      notes,
    });
    onAddDevice(dev);
    setLabel('');
    setModel('');
    setNotes('');
    notify('ok', `Dispositivo "${dev.label}" registrado permanentemente (${dev.cryptoFingerprint}).`);
  };

  const handleRegisterFromWizard = (
    res: InviteOrQrValidationResult,
    vendorId: 'yi_iot' | 'v360_pro'
  ) => {
    const rawText = vendorId === 'yi_iot' ? yiInput : v360Input;
    const parsed = parseVendorCameraPayload(rawText, vendorId);
    parsed.cameraName = res.detectedModel;
    if (res.extractedHost && !parsed.localIp) parsed.localIp = res.extractedHost;
    const loc = locations.find((l) => l.id === selectedLocId);
    const { camera, dossier } = buildLinkedCameraAndDossier({
      data: parsed,
      locationId: loc?.id,
      locationName: loc?.name,
    });
    onLinkCamera(camera, dossier);
    notify(
      'ok',
      `"${dossier.label}" vinculada en Device Manager y Cámaras en vivo (${dossier.status}).`
    );
  };

  const handleLinkDetectedUserYiCamera = () => {
    const detectedYi: ParsedVendorPairingData = {
      vendor: 'yi_iot',
      appName: 'YI IoT',
      cameraName: 'Cámara YI IoT (IZZI-B139)',
      model: 'YI IoT P2P (192.168.0.8)',
      serialOrUid: 'a64lq3gb3N8dmSve',
      macAddress: '84:ea:97:10:ca:60',
      localIp: '192.168.0.8',
      port: 554,
      wifiSsid: 'IZZI-B139',
      firmware: 'Pendiente de verificación (P2P puertos 32100 / 443)',
      rtspUrl: 'rtsp://192.168.0.8:554/ch0_0.h264',
      httpStreamUrl: 'http://192.168.0.8:8080/video',
      onvifPath: '/onvif/device_service',
      candidateRtspUrls: [
        'rtsp://192.168.0.8:554/ch0_0.h264',
        'rtsp://192.168.0.8:554/ch0_1.h264',
        'rtsp://192.168.0.8:554/stream1',
      ],
      candidateHttpUrls: [
        'http://192.168.0.8:8080/video',
        'http://192.168.0.8/axis-cgi/mjpg/video.cgi',
      ],
      capabilities: {
        ptz: true,
        twoWayAudio: true,
        irNightVision: true,
        hd1080p: true,
      },
      readiness: 'needs_local_rtsp_gateway',
      setupSteps: [
        'Verifica que tu teléfono o PC esté conectado al mismo Wi-Fi IZZI-B139.',
        'La cámara ya respondió 10/10 a los servidores P2P de YI IoT (puertos 32100 y 443).',
        'Para ver video en vivo dentro del navegador, activa RTSP (puerto 554) con firmware compatible o ejecuta el puente local omniskan-camera-bridge.mjs en la red IZZI-B139.',
      ],
      honestNote:
        'Perfil real cargado desde tus capturas (IP 192.168.0.8 · MAC 84:ea:97:10:ca:60 · UID a64lq3gb3N8dmSve). El video en directo P2P sigue protegido por la app oficial YI IoT hasta habilitar RTSP/puente local en IZZI-B139.',
      source: 'ai_screenshot',
      confidence: 'alta',
    };

    const loc = locations.find((l) => l.id === selectedLocId) ?? locations[0];
    const { camera, dossier } = buildLinkedCameraAndDossier({
      data: detectedYi,
      locationId: loc?.id,
      locationName: loc?.name,
    });
    setParsedData(detectedYi);
    setSelectedAppVendor('yi_iot');
    setYiInput(
      JSON.stringify(
        {
          vendor: 'yi_iot',
          uid: detectedYi.serialOrUid,
          ip: detectedYi.localIp,
          mac: detectedYi.macAddress,
          ssid: detectedYi.wifiSsid,
          rtsp: detectedYi.rtspUrl,
        },
        null,
        2
      )
    );
    onLinkCamera(camera, dossier);
    notify(
      'ok',
      `Tu cámara YI IoT (${detectedYi.localIp} · MAC ${detectedYi.macAddress}) quedó vinculada en Device Manager, Cámaras en vivo y lista para el Mapa GPS.`
    );
  };

  return (
    <div className="h-full overflow-y-auto bg-[#050912] p-4 sm:p-5 flex flex-col gap-4">
      <div className="max-w-6xl w-full mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2C4E] pb-3">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-50 flex items-center gap-2">
              <Cpu className="w-5 h-5 text-cyan-400" />
              OMNISKAN Device Manager
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Conecta automáticamente Yi IoT, V360 Pro, Tapo, EZVIZ, Reolink, Tuya, ONVIF y cámaras USB leyendo capturas, QR o tu red local.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenLegacyCameras}
            className="px-3 py-1.5 rounded-lg border border-cyan-500/50 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-200"
          >
            Abrir Cámaras en Vivo ({cameras.length})
          </button>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap gap-2 text-xs">
          {[
            { id: 'auto_connect' as const, label: 'Auto-Conectar Apps' },
            { id: 'registry' as const, label: `Dispositivos (${devices.length})` },
            { id: 'yi_connect' as const, label: 'YI CONNECT' },
            { id: 'v360_connect' as const, label: 'V360 CONNECT' },
            { id: 'matrix' as const, label: 'Matriz de Compatibilidad' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                subTab === tab.id
                  ? 'bg-gradient-to-r from-blue-600 to-cyan-500 border-cyan-400 text-slate-950'
                  : 'bg-[#091122] border-[#1B2C4E] text-slate-300 hover:border-cyan-400/60'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {feedback && (
          <div
            role="status"
            className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
              feedback.tone === 'ok'
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                : feedback.tone === 'err'
                  ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                  : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
            }`}
          >
            {feedback.tone === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {subTab === 'auto_connect' && (
          <div className="flex flex-col gap-4 text-xs">
            {/* 1. Vendor app picker */}
            <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 text-cyan-400" />
                  1. Selecciona tu app o tipo de cámara
                </div>
                {locations.length > 0 && (
                  <label className="flex items-center gap-2 text-[11px] text-slate-300">
                    <span>Asignar a zona:</span>
                    <select
                      value={selectedLocId}
                      onChange={(e) => setSelectedLocId(e.target.value)}
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2 py-1 text-slate-100"
                    >
                      {locations.map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {CAMERA_VENDOR_PROFILES.map((prof) => {
                  const active = selectedAppVendor === prof.id;
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={() => {
                        setSelectedAppVendor(prof.id);
                        setProbeResult(null);
                      }}
                      className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                        active
                          ? 'bg-cyan-500/20 border-cyan-400 text-slate-50 font-semibold'
                          : 'bg-[#050A16] border-[#1B2C4E] text-slate-300 hover:border-cyan-500/50'
                      }`}
                    >
                      <div className="text-xs truncate">{prof.shortLabel}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {prof.supportsOnvif
                          ? 'ONVIF + RTSP'
                          : prof.supportsDirectRtsp
                            ? 'RTSP local'
                            : prof.id === 'usb_uvc'
                              ? 'Directo en vivo'
                              : 'App / Pasarela'}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-lg bg-[#050A16] border border-[#162542] p-3 flex flex-col gap-1 text-[11px] text-slate-300">
                <div className="font-semibold text-cyan-300">{activeVendorProfile.appName}</div>
                <div className="text-slate-400">{activeVendorProfile.honestNote}</div>
                <ul className="list-disc pl-4 mt-1 space-y-0.5 text-slate-300">
                  {activeVendorProfile.setupSteps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            </section>

            {/* 2. Automatic info extraction (Screenshot IA + QR/URL text + USB auto-detect) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Screenshot AI Auto-Reader */}
              <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
                <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-violet-400" />
                  2A. Leer captura de {activeVendorProfile.shortLabel} o foto del QR
                </div>
                <p className="text-[11px] text-slate-400">
                  Sube una captura de pantalla de <strong>Ajustes → Info</strong> de la app o la foto de la etiqueta trasera de la cámara. La IA extrae modelo, UID, MAC, IP, red Wi-Fi y rutas RTSP/ONVIF automáticamente (sin guardar contraseñas en texto plano).
                </p>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleScreenshotSelected(f);
                    e.target.value = '';
                  }}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isExtractingImage}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-cyan-500 text-slate-950 font-bold flex items-center gap-2 disabled:opacity-60"
                  >
                    {isExtractingImage ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ImageUp className="w-4 h-4" />
                    )}
                    {isExtractingImage
                      ? 'Extrayendo datos...'
                      : 'Subir Captura / Foto Etiqueta'}
                  </button>
                  {screenshotPreviewUrl && (
                    <img
                      src={screenshotPreviewUrl}
                      alt="Captura de app de cámara"
                      className="h-10 w-10 object-cover rounded border border-cyan-500/40"
                    />
                  )}
                </div>

                <div className="border-t border-[#162542] pt-3 flex flex-col gap-2">
                  <span className="text-[11px] font-medium text-slate-300">
                    O pega un código QR, enlace, invitación o IP local:
                  </span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={quickInput}
                      onChange={(e) => setQuickInput(e.target.value)}
                      placeholder="rtsp://192.168.1.80:554/stream1 · http://... · JSON QR · IP"
                      className="flex-1 bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100 font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={handleAnalyzeQuickInput}
                      className="px-3 py-1.5 rounded bg-cyan-500/20 border border-cyan-400/60 text-cyan-200 font-semibold whitespace-nowrap"
                    >
                      Autodetectar
                    </button>
                  </div>
                </div>
              </section>

              {/* Direct USB / Integrated Cameras Auto-Detect */}
              <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                    <Usb className="w-4 h-4 text-lime-400" />
                    2B. Cámaras USB / Webcam / Locales (En vivo inmediato)
                  </div>
                  <button
                    type="button"
                    disabled={isScanningUsb}
                    onClick={() => void handleScanUsbDevices()}
                    className="px-3 py-1.5 rounded-lg bg-lime-500/20 border border-lime-400/60 text-lime-200 font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isScanningUsb ? 'animate-spin' : ''}`} />
                    Detectar USB
                  </button>
                </div>
                <p className="text-[11px] text-slate-400">
                  Cualquier cámara USB UVC, capturadora HDMI o webcam conectada a este equipo se vincula automáticamente y transmite en vivo con IA y filtros sin depender de la nube.
                </p>
                {usbDevices.length === 0 ? (
                  <div className="rounded-lg bg-[#050A16] border border-dashed border-[#243963] p-4 text-center text-[11px] text-slate-400">
                    Pulsa <strong>Detectar USB</strong> para listar las cámaras conectadas a este equipo.
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 max-h-40 overflow-y-auto">
                    {usbDevices.map((dev) => (
                      <div
                        key={dev.deviceId}
                        className="flex items-center justify-between gap-2 bg-[#050A16] border border-[#1B2C4E] rounded-lg px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 truncate">{dev.label}</div>
                          <div className="text-[10px] font-mono-tabular text-slate-400 truncate">
                            UVC ID: {dev.deviceId.slice(0, 14)}…
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleLinkUsbDevice(dev)}
                          className="px-2.5 py-1 rounded bg-lime-500 text-slate-950 font-bold text-[11px] shrink-0"
                        >
                          Vincular
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* 3. Extracted Camera Preview & One-Click Linker */}
            {parsedData && (
              <section className="rounded-xl bg-[#091122] border border-cyan-500/60 p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2C4E] pb-2">
                  <div className="font-display text-sm font-bold text-cyan-300 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    3. Información detectada — Lista para vincular ({parsedData.appName})
                  </div>
                  {parsedData.confidence && (
                    <span className="text-[10px] font-mono-tabular text-emerald-300">
                      Confianza lectura: {parsedData.confidence.toUpperCase()}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">Nombre de cámara</span>
                    <input
                      type="text"
                      value={parsedData.cameraName}
                      onChange={(e) =>
                        setParsedData({ ...parsedData, cameraName: e.target.value })
                      }
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">Modelo</span>
                    <input
                      type="text"
                      value={parsedData.model}
                      onChange={(e) => setParsedData({ ...parsedData, model: e.target.value })}
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">IP Local</span>
                    <input
                      type="text"
                      value={parsedData.localIp}
                      onChange={(e) => {
                        const ip = e.target.value;
                        const c = buildCandidateUrlsForIp({
                          vendor: parsedData.vendor,
                          ip,
                          port: parsedData.port || undefined,
                        });
                        setParsedData({
                          ...parsedData,
                          localIp: ip,
                          candidateRtspUrls: c.rtsp,
                          candidateHttpUrls: c.http,
                          rtspUrl: parsedData.rtspUrl || c.rtsp[0] || '',
                          httpStreamUrl: parsedData.httpStreamUrl || c.http[0] || '',
                        });
                      }}
                      placeholder="192.168.1.120"
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100 font-mono-tabular"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">Serial / UID</span>
                    <input
                      type="text"
                      value={parsedData.serialOrUid}
                      onChange={(e) =>
                        setParsedData({ ...parsedData, serialOrUid: e.target.value })
                      }
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100 font-mono-tabular"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">MAC / Red Wi-Fi</span>
                    <input
                      type="text"
                      value={parsedData.macAddress || parsedData.wifiSsid}
                      onChange={(e) =>
                        setParsedData({ ...parsedData, macAddress: e.target.value })
                      }
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100 font-mono-tabular"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] text-slate-400">Puerto</span>
                    <input
                      type="number"
                      value={parsedData.port}
                      onChange={(e) =>
                        setParsedData({ ...parsedData, port: Number(e.target.value) || 554 })
                      }
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100 font-mono-tabular"
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-3">
                    <span className="text-[10px] text-slate-400">
                      URL directa para navegador (HTTP / MJPEG / HLS / WebRTC gateway)
                    </span>
                    <input
                      type="text"
                      value={parsedData.httpStreamUrl}
                      onChange={(e) =>
                        setParsedData({ ...parsedData, httpStreamUrl: e.target.value })
                      }
                      placeholder="http://192.168.1.120:8080/video"
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-cyan-200 font-mono-tabular"
                    />
                  </label>
                  <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-3">
                    <span className="text-[10px] text-slate-400">
                      Plantilla RTSP local (para MediaMTX / NVR)
                    </span>
                    <input
                      type="text"
                      value={parsedData.rtspUrl}
                      onChange={(e) => setParsedData({ ...parsedData, rtspUrl: e.target.value })}
                      placeholder="rtsp://usuario:clave@192.168.1.120:554/stream1"
                      className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-200 font-mono-tabular"
                    />
                  </label>
                </div>

                {probeResult && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-[11px] ${
                      probeResult.status === 'online_verified'
                        ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                        : probeResult.status === 'cors_no_readback' ||
                            probeResult.status === 'rtsp_needs_gateway'
                          ? 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                          : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                    }`}
                  >
                    <strong>
                      {probeResult.status === 'online_verified'
                        ? `En línea (${probeResult.latencyMs}ms)`
                        : probeResult.status === 'cors_no_readback'
                          ? `Visible en modo directo (${probeResult.latencyMs}ms)`
                          : probeResult.status === 'rtsp_needs_gateway'
                            ? 'Requiere pasarela MediaMTX'
                            : 'Sin respuesta directa desde navegador'}
                      :
                    </strong>{' '}
                    {probeResult.message}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isProbingStream}
                    onClick={() => void handleProbeStream()}
                    className="px-3.5 py-2 rounded-lg border border-cyan-500/60 bg-[#050A16] hover:bg-cyan-500/10 text-cyan-200 font-semibold flex items-center gap-1.5"
                  >
                    <Radio className={`w-4 h-4 ${isProbingStream ? 'animate-pulse' : ''}`} />
                    {isProbingStream ? 'Probando...' : 'Probar Enlace en Vivo'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitLinkedCamera}
                    className="px-5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 text-slate-950 font-bold flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Vincular y Activar Cámara
                  </button>
                </div>
              </section>
            )}

            {/* 4. Local Wi-Fi Auto-Discovery Bridge + MediaMTX Generator */}
            <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                    <Wifi className="w-4 h-4 text-emerald-400" />
                    4. Autodescubrir todas las cámaras en tu Wi-Fi (Puente Local + MediaMTX)
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    El navegador en la nube no puede escanear tu router doméstico directamente. Ejecuta este script en tu PC, Mac o Raspberry Pi conectado al mismo Wi-Fi para detectar automáticamente cámaras ONVIF, Tapo, V360, Reolink, EZVIZ y RTSP y convertirlas a WebRTC/HLS en vivo.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        'omniskan-camera-bridge.mjs',
                        generateLocalLanDiscoveryBridgeScript(),
                        'text/javascript'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Descargar Escáner LAN
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        'mediamtx.yml',
                        generateMediaMtxConfigYaml(cameras),
                        'text/yaml'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-400/50 text-cyan-200 font-semibold flex items-center gap-1.5"
                  >
                    <FileJson className="w-3.5 h-3.5" />
                    Descargar mediamtx.yml ({cameras.length})
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <textarea
                  rows={2}
                  value={bridgeJsonInput}
                  onChange={(e) => setBridgeJsonInput(e.target.value)}
                  placeholder='Pega aquí el resumen JSON de omniskan-camera-bridge.mjs para vincular todas tus cámaras encontradas en 1 clic'
                  className="flex-1 bg-[#050A16] border border-[#1B2C4E] rounded-lg p-2 text-slate-100 font-mono-tabular text-[11px]"
                />
                <button
                  type="button"
                  onClick={handleImportBridgeJson}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold shrink-0 self-stretch sm:self-center"
                >
                  Vincular Todas
                </button>
              </div>
            </section>
          </div>
        )}

        {subTab === 'registry' && (
          <div className="flex flex-col gap-4">
            {/* One-Time Registration Form */}
            <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3 text-xs">
              <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-cyan-400" />
                Registrar dispositivo una sola vez
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Nombre / Ubicación</span>
                  <input
                    type="text"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder="Ej. Entrada Principal"
                    className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Conector / Fabricante</span>
                  <select
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value as OmniskanVendorId)}
                    className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="onvif_generic">ONVIF Genérico</option>
                    <option value="rtsp_lan">RTSP / RTSPS LAN</option>
                    <option value="yi_iot">YI IoT</option>
                    <option value="v360_pro">V360L / V360 Pro</option>
                    <option value="usb_uvc">USB UVC / Térmica</option>
                    <option value="webrtc_peer">Nodo WebRTC LAN</option>
                    <option value="radar_mmwave">Radar FMCW mmWave</option>
                    <option value="uwb_anchor">Ancla UWB</option>
                    <option value="ble_sensor">Sensor BLE (solo telemetría)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Modelo</span>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="Ej. V360 Pro / IWR6843"
                    className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Transporte</span>
                  <select
                    value={connType}
                    onChange={(e) => setConnType(e.target.value as DeviceConnectionType)}
                    className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="wifi_local">Wi-Fi local sin Internet</option>
                    <option value="wifi_direct">Wi-Fi Direct</option>
                    <option value="ethernet">Ethernet LAN</option>
                    <option value="usb_uvc">USB / USB-C</option>
                    <option value="webrtc_local">WebRTC DataChannel</option>
                    <option value="ble_control">BLE (control/emparejamiento)</option>
                    <option value="bluetooth_classic">Bluetooth Classic (control)</option>
                    <option value="uwb">UWB (solo rango)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Dirección IP / Puerto / ID</span>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="192.168.1.50:554"
                    className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100 font-mono-tabular"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-400">Protocolo</span>
                  <select
                    value={protocol}
                    onChange={(e) => setProtocol(e.target.value as DeviceProtocolId)}
                    className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-1.5 text-slate-100"
                  >
                    <option value="RTSP">RTSP</option>
                    <option value="RTSPS">RTSPS</option>
                    <option value="ONVIF_S">ONVIF Profile S</option>
                    <option value="ONVIF_T">ONVIF Profile T</option>
                    <option value="ONVIF_G">ONVIF Profile G</option>
                    <option value="WebRTC">WebRTC</option>
                    <option value="HTTP_API">HTTP/HTTPS API oficial</option>
                    <option value="USB_UVC">USB UVC</option>
                    <option value="SDK_OFFICIAL">SDK Oficial</option>
                    <option value="BLE_GATT">BLE GATT</option>
                    <option value="MMWAVE_UART">mmWave UART/USB</option>
                    <option value="UWB_TWR">UWB TWR</option>
                  </select>
                </label>
              </div>

              <div
                className={`rounded-lg px-3 py-2 text-[11px] flex items-center gap-2 border ${
                  policy.validity === 'control_only_ble'
                    ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                    : 'bg-cyan-950/30 border-cyan-500/30 text-cyan-200'
                }`}
              >
                {policy.validity === 'control_only_ble' ? (
                  <Bluetooth className="w-4 h-4 shrink-0" />
                ) : (
                  <Wifi className="w-4 h-4 shrink-0" />
                )}
                <span>{policy.message}</span>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleRegisterOnce}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 text-slate-950 font-bold text-xs"
                >
                  Guardar Ficha Permanente
                </button>
              </div>
            </section>

            {/* Permanent Device Dossiers */}
            <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {devices.length === 0 ? (
                <div className="md:col-span-2 rounded-xl border border-dashed border-[#243963] bg-[#091122] p-8 text-center flex flex-col items-center gap-2">
                  <Camera className="w-7 h-7 text-slate-600" />
                  <div className="text-sm font-semibold text-slate-200">
                    Aún no hay dispositivos registrados
                  </div>
                  <p className="text-xs text-slate-400 max-w-md">
                    Usa la pestaña <strong>Auto-Conectar Apps</strong> para vincular Yi IoT, V360 Pro, Tapo, EZVIZ, Reolink, ONVIF o cámaras USB en un clic.
                  </p>
                </div>
              ) : (
                devices.map((dev) => (
                  <div
                    key={dev.id}
                    className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-100">{dev.label}</div>
                        <div className="text-[11px] text-slate-400">
                          {dev.manufacturer} · {dev.model} · FW {dev.firmware}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono-tabular border ${
                          dev.status === 'online'
                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                            : dev.status === 'revoked'
                              ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                              : dev.status === 'requires_sdk'
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                                : 'bg-slate-800 border-slate-600 text-slate-300'
                        }`}
                      >
                        {dev.status.toUpperCase()}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 font-mono-tabular text-[10px] text-slate-300 bg-[#050A16] rounded-lg p-2 border border-[#162542]">
                      <div>ID: {dev.cryptoFingerprint}</div>
                      <div>Dir: {dev.address}</div>
                      <div>Protocolo: {dev.protocols.join(', ')}</div>
                      <div>Grabación: {dev.recordingState}</div>
                      <div>Vídeo HD: {dev.capabilities.videoHd ? 'Sí' : 'No (control)'}</div>
                      <div>IA Local: {dev.aiCompatibility}</div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDevice({
                            ...dev,
                            autoReconnect: !dev.autoReconnect,
                            status: dev.status === 'revoked' ? 'offline' : dev.status,
                          })
                        }
                        className="px-2.5 py-1 rounded bg-[#050A16] border border-[#1B2C4E] hover:border-cyan-400 text-[11px] text-cyan-200 flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Auto-reconectar: {dev.autoReconnect ? 'ON' : 'OFF'}
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateDevice({
                              ...dev,
                              status: dev.status === 'revoked' ? 'offline' : 'revoked',
                            })
                          }
                          className="px-2.5 py-1 rounded border border-amber-500/40 text-amber-200 text-[11px] flex items-center gap-1"
                        >
                          <Shield className="w-3 h-3" />
                          {dev.status === 'revoked' ? 'Reautorizar' : 'Revocar'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar ${dev.label}`}
                          onClick={() => onDeleteDevice(dev.id)}
                          className="p-1.5 rounded border border-[#1B2C4E] text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>
        )}

        {subTab === 'yi_connect' && (
          <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] overflow-hidden text-xs">
            {/* App-style Header inspired by YI IoT onboarding */}
            <div className="bg-gradient-to-r from-[#E11D48] via-[#BE123C] to-[#7C3AED] px-4 py-3.5 flex flex-wrap items-center justify-between gap-2 text-white">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/30 flex items-center justify-center font-display font-bold text-sm">
                  YI
                </div>
                <div>
                  <div className="font-display text-base font-bold leading-tight">
                    Asistente estilo App YI IoT
                  </div>
                  <div className="text-[11px] text-white/85">
                    Configuración guiada por pasos · Sin pedir tu contraseña de la nube
                  </div>
                </div>
              </div>
              <a
                href="https://yiiot.net/"
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/30 text-[11px] font-semibold"
              >
                Abrir yiiot.net
              </a>
            </div>

            <div className="p-4 flex flex-col gap-4">
              {/* Detected Camera 1-Click Pairing Card from User Screenshots */}
              <div className="rounded-xl bg-gradient-to-br from-[#0D1A33] to-[#081224] border border-cyan-500/50 p-3.5 flex flex-col md:flex-row gap-3.5 items-start">
                <div className="flex gap-2 shrink-0">
                  <img
                    src="/assets/aistudio/IMG_0591_bcb84357.jpeg"
                    alt="Información Wi-Fi de cámara YI IoT"
                    className="w-16 h-24 object-cover rounded-lg border border-[#1B2C4E]"
                  />
                  <img
                    src="/assets/aistudio/IMG_0589_fc750861.jpeg"
                    alt="Conectividad P2P de cámara YI IoT"
                    className="w-16 h-24 object-cover rounded-lg border border-[#1B2C4E]"
                  />
                </div>
                <div className="flex-1 min-w-0 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-sm font-bold text-cyan-200">
                      Cámara YI IoT lista para vincular
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold">
                      Conectividad Excelente (10/10)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono-tabular text-slate-200">
                    <div>Red Wi-Fi: <strong className="text-white">IZZI-B139</strong> (medium)</div>
                    <div>IP local: <strong className="text-cyan-300">192.168.0.8</strong></div>
                    <div>MAC: <strong className="text-white">84:ea:97:10:ca:60</strong></div>
                    <div>ID / UID: <strong className="text-rose-200">a64lq3gb3N8dmSve</strong></div>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Tus 6 pruebas P2P (puertos <strong>32100</strong> y <strong>443</strong>) pasaron 10/10 sin pérdida. Pulsa abajo para registrarla de inmediato en OMNISKAN (Cámaras, Device Manager, Mapa GPS y 3D).
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleLinkDetectedUserYiCamera}
                      className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 text-slate-950 font-bold text-xs shadow-[0_0_14px_rgba(6,182,212,0.3)]"
                    >
                      Vincular mi YI IoT (192.168.0.8) ahora
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText('rtsp://192.168.0.8:554/ch0_0.h264');
                        notify('ok', 'URL RTSP candidata copiada: rtsp://192.168.0.8:554/ch0_0.h264');
                      }}
                      className="px-3 py-2 rounded-lg border border-[#263C63] bg-[#050A16] text-slate-200 hover:border-cyan-400 text-[11px] font-semibold"
                    >
                      Copiar URL RTSP local
                    </button>
                    <a
                      href="https://yiiot.net/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-lg border border-rose-500/50 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 text-[11px] font-semibold"
                    >
                      Abrir web yiiot.net
                    </a>
                    <a
                      href="yiiot://"
                      className="px-3 py-2 rounded-lg border border-emerald-500/50 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 text-[11px] font-semibold"
                    >
                      Abrir app YI IoT instalada
                    </a>
                    <a
                      href="https://apps.apple.com/app/yi-iot/id1232158805"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-lg border border-[#263C63] bg-[#050A16] hover:border-cyan-400 text-slate-200 text-[11px] font-semibold"
                    >
                      YI IoT (iPhone / App Store)
                    </a>
                    <a
                      href="https://play.google.com/store/apps/details?id=com.yunyi.smartcamera"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-lg border border-[#263C63] bg-[#050A16] hover:border-cyan-400 text-slate-200 text-[11px] font-semibold"
                    >
                      YI IoT (Android / Play)
                    </a>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Por seguridad del teléfono/navegador, no es posible controlar una app externa dentro de la web. Usa estos accesos para abrir YI IoT al instante o vincular tu cámara por RTSP local en <strong>IZZI-B139</strong>.
                  </p>
                </div>
              </div>

              {/* Security & Honesty Banner */}
              <div className="rounded-lg bg-amber-950/40 border border-amber-500/40 p-3 text-amber-100 flex items-start gap-2">
                <Shield className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-[11px] leading-relaxed">
                  <strong>Acceso seguro y transparente:</strong> YI IoT no ofrece inicio de sesión OAuth público para aplicaciones externas, por lo que <strong>OMNISKAN nunca te pedirá ni guardará tu correo/contraseña de YI IoT</strong>. Inicia sesión en la app oficial YI IoT en tu teléfono y vincula aquí tu cámara usando su invitación compartida, código QR, captura de pantalla o stream RTSP/ONVIF local.
                </div>
              </div>

              {/* 3-Step Indicator */}
              <div className="grid grid-cols-3 gap-2">
                {[
                  { n: 1 as const, label: '1. Región y cámara' },
                  { n: 2 as const, label: '2. Invitación / QR / LAN' },
                  { n: 3 as const, label: '3. Verificar y vincular' },
                ].map((s) => (
                  <button
                    key={s.n}
                    type="button"
                    onClick={() => setYiStep(s.n)}
                    className={`py-2 px-2 rounded-lg border text-[11px] font-bold transition-colors ${
                      yiStep === s.n
                        ? 'bg-rose-500/20 border-rose-400 text-rose-100'
                        : 'bg-[#050A16] border-[#1B2C4E] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {yiStep === 1 && (
                <div className="flex flex-col gap-3">
                  <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                    Región de tu app YI IoT
                    <select
                      value={yiRegion}
                      onChange={(e) => setYiRegion(e.target.value)}
                      className="bg-[#050A16] border border-[#1B2C4E] rounded-lg px-3 py-2 text-slate-100"
                    >
                      <option>México / Latinoamérica</option>
                      <option>Estados Unidos / Canadá</option>
                      <option>Europa</option>
                      <option>Asia / Global</option>
                    </select>
                  </label>

                  <div>
                    <div className="text-[11px] text-slate-300 mb-1.5">
                      Selecciona el tipo de cámara YI IoT
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {[
                        'Domo 1080p Wi-Fi',
                        'PTZ 360° Interior',
                        'Bullet Exterior IP65',
                        'Mini Cámara Wi-Fi',
                        'Solar / Batería',
                        'YI con firmware RTSP',
                      ].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setYiModelType(m)}
                          className={`p-2.5 rounded-lg border text-left text-[11px] font-semibold ${
                            yiModelType === m
                              ? 'bg-rose-500/15 border-rose-400 text-white'
                              : 'bg-[#050A16] border-[#1B2C4E] text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setYiStep(2)}
                    className="self-start px-4 py-2 rounded-lg bg-gradient-to-r from-rose-500 to-violet-600 text-white font-bold"
                  >
                    Continuar al paso 2
                  </button>
                </div>
              )}

              {yiStep === 2 && (
                <div className="flex flex-col gap-3">
                  <div className="text-[11px] text-slate-300">
                    Región: <strong>{yiRegion}</strong> · Cámara: <strong>{yiModelType}</strong>. Pega la invitación compartida, JSON de QR de YI IoT o URL RTSP local (por ejemplo <span className="font-mono-tabular text-cyan-300">rtsp://192.168.1.50:554/ch0_0.h264</span>).
                  </div>
                  <textarea
                    rows={3}
                    value={yiInput}
                    onChange={(e) => setYiInput(e.target.value)}
                    placeholder="Pega invitación, JSON QR YI IoT o rtsp://IP:554/..."
                    className="bg-[#050A16] border border-[#1B2C4E] rounded-lg p-2.5 text-slate-100 font-mono-tabular"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setYiResult(validateYiConnectPayload(yiInput));
                        setYiStep(3);
                      }}
                      className="px-4 py-2 rounded-lg bg-gradient-to-r from-rose-500 to-violet-600 text-white font-bold"
                    >
                      Diagnosticar Compatibilidad YI
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAppVendor('yi_iot');
                        setSubTab('auto_connect');
                      }}
                      className="px-4 py-2 rounded-lg border border-cyan-500/50 text-cyan-200 font-semibold"
                    >
                      Subir captura de app YI IoT
                    </button>
                  </div>
                </div>
              )}

              {yiStep === 3 && (
                <div className="flex flex-col gap-3">
                  {yiResult ? (
                    <div className="rounded-lg bg-[#050A16] border border-[#1B2C4E] p-3 flex flex-col gap-2">
                      <div className="font-semibold text-slate-100">
                        Modelo detectado: {yiResult.detectedModel} ({yiModelType} · {yiRegion})
                      </div>
                      <div className="text-slate-300">
                        RTSP directo: <strong>{yiResult.providesDirectRtsp ? 'Sí' : 'No'}</strong> · Modo recomendado: {yiResult.recommendedMode}
                      </div>
                      {yiResult.missingIntegration && (
                        <div className="text-amber-300 flex items-start gap-1.5">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>Falta integración: {yiResult.missingIntegration}</span>
                        </div>
                      )}
                      {yiResult.valid && (
                        <button
                          type="button"
                          onClick={() => handleRegisterFromWizard(yiResult, 'yi_iot')}
                          className="self-start px-3 py-1.5 rounded bg-cyan-500 text-slate-950 font-bold"
                        >
                          Vincular en Device Manager + Cámaras
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-slate-400">
                      Regresa al paso 2 y pega tu código QR, invitación o URL RTSP para verificar compatibilidad.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => setYiStep(2)}
                    className="self-start px-3 py-1.5 rounded-lg border border-[#1B2C4E] text-slate-300 text-[11px]"
                  >
                    Editar datos del paso 2
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {subTab === 'v360_connect' && (
          <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3 text-xs">
            <div className="flex items-center gap-2 font-display text-base font-bold text-cyan-300">
              <QrCode className="w-5 h-5" />
              Asistente V360 CONNECT (V360L / V360 Pro)
            </div>
            <p className="text-slate-300">
              Comprueba compatibilidad ONVIF/RTSP local, control PTZ y audio bidireccional según el modelo y firmware de tu cámara V360L / V360 Pro.
            </p>
            <textarea
              rows={3}
              value={v360Input}
              onChange={(e) => setV360Input(e.target.value)}
              placeholder="Pega QR, invitación o rtsp://IP:554/stream1 / http://IP:80/onvif"
              className="bg-[#050A16] border border-[#1B2C4E] rounded-lg p-2.5 text-slate-100 font-mono-tabular"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setV360Result(validateV360ConnectPayload(v360Input))}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 text-slate-950 font-bold"
              >
                Diagnosticar V360L / V360 Pro
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedAppVendor('v360_pro');
                  setSubTab('auto_connect');
                }}
                className="px-4 py-2 rounded-lg border border-cyan-500/50 text-cyan-200 font-semibold"
              >
                Subir captura de V360 Pro
              </button>
            </div>
            {v360Result && (
              <div className="rounded-lg bg-[#050A16] border border-[#1B2C4E] p-3 flex flex-col gap-2">
                <div className="font-semibold text-slate-100">
                  Modelo detectado: {v360Result.detectedModel}
                </div>
                <div className="text-slate-300">
                  RTSP directo: <strong>{v360Result.providesDirectRtsp ? 'Sí' : 'Por verificar en LAN'}</strong> · {v360Result.recommendedMode}
                </div>
                {v360Result.missingIntegration && (
                  <div className="text-amber-300 flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Integración requerida: {v360Result.missingIntegration}</span>
                  </div>
                )}
                {v360Result.valid && (
                  <button
                    type="button"
                    onClick={() => handleRegisterFromWizard(v360Result, 'v360_pro')}
                    className="self-start px-3 py-1.5 rounded bg-emerald-500 text-slate-950 font-bold"
                  >
                    Vincular en Device Manager + Cámaras
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {subTab === 'matrix' && (
          <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[720px]">
              <thead>
                <tr className="border-b border-[#1B2C4E] text-[10px] font-mono-tabular text-slate-400 uppercase">
                  <th className="py-2 pr-3">Fabricante / Tipo</th>
                  <th className="py-2 pr-3">Firmware</th>
                  <th className="py-2 pr-3">RTSP Local</th>
                  <th className="py-2 pr-3">ONVIF</th>
                  <th className="py-2 pr-3">PTZ / Audio 2-vías</th>
                  <th className="py-2">Notas reales de integración</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#13203A]">
                {DEVICE_COMPATIBILITY_MATRIX.map((row) => (
                  <tr key={row.vendor}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-100">{row.modelPattern}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-300">{row.firmwareMin}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular ${
                          row.localRtsp === 'si'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : row.localRtsp === 'depende_firmware'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {row.localRtsp}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">{row.onvifSupport}</td>
                    <td className="py-2.5 pr-3 text-slate-300">
                      {row.ptzSupport ? 'PTZ' : '—'} / {row.twoWayAudio ? '2-vías' : '—'}
                    </td>
                    <td className="py-2.5 text-slate-400">{row.connectionNote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </div>
  );
}
