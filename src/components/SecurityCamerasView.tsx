import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bluetooth,
  Camera,
  CheckCircle2,
  CircleDot,
  Clock,
  CloudUpload,
  Cpu,
  Download,
  Eye,
  FlipHorizontal2,
  Lock,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  RotateCcw,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
  Video,
  X,
  ZoomIn,
} from 'lucide-react';
import QRCode from 'qrcode';
import {
  analyzeCameraFrameOfflineAi,
  isCameraArmedBySchedule,
} from '../engine/cameraAiEngine';
import {
  applyOpticalFilterToImageData,
  detectIrHotspots,
  detectOpticalMotion,
  measureMeanLuminance,
  OPTICAL_LENS_SPECS,
  selectAutoFilter,
} from '../engine/opticalFilters';
import type {
  CameraAiDetection,
  CameraScheduleMode,
  CameraSecretCredentials,
  LanRoomSecurityStatus,
  LocationZone,
  OpticalLensMode,
  RecordedClip,
  SecurityCameraDevice,
  SecurityCameraProtocol,
  TelemetryEvent,
} from '../engine/types';
import {
  analyzeCameraFrameWithGemini,
  claimLanRoomShield,
  clearLanBlockedLogs,
  deleteCameraFromLanRoom,
  fetchLanRoomCameras,
  fetchLanRoomState,
  fetchLanSecurityStatus,
  issueLanQrPairingTicket,
  publishCameraToLanRoom,
  redeemLanQrPairingTicket,
  revokeLanDevice,
  toggleLanBunkerLock,
  unlockLanRoomShield,
} from '../utils/lanSecurityClient';
import {
  probeCameraStreamFromBrowser,
} from '../engine/cameraAutoConnect';
import { sonarAudioEngine } from '../utils/webAudioSonar';
import {
  buildLanPeerPairingQrPayload,
  buildYiIotQuickQrPayload,
  decryptCameraVault,
  encryptAndSaveCameraVault,
  loadEncryptedCameraVaultMeta,
  parseScannedCameraOrPeerQr,
  sanitizeCameraStreamUrl,
  type EncryptedCameraVaultBlob,
} from '../utils/zeroTrustVault';

interface SecurityCamerasViewProps {
  roomId: string;
  deviceId: string;
  deviceFingerprint: string;
  platform: string;
  locations: LocationZone[];
  cameras: SecurityCameraDevice[];
  cameraSecrets: Record<string, CameraSecretCredentials>;
  onChangeCameras: (
    cameras: SecurityCameraDevice[],
    secrets: Record<string, CameraSecretCredentials>
  ) => void;
  lanAuthToken: string | null;
  onChangeLanAuthToken: (token: string | null) => void;
  onClipSaved: (clip: RecordedClip) => void;
  onTelemetryEvent: (event: TelemetryEvent) => void;
  onLocateCameraIn3D: (cameraId: string) => void;
  driveConnected: boolean;
  onUploadVaultToDrive: (blob: Blob, fileName: string) => Promise<void>;
  onOpenAutoConnect?: () => void;
}

const PROTOCOL_LABELS: Record<SecurityCameraProtocol, string> = {
  yi_iot_lan: 'Yi IoT Red Local (LAN)',
  mjpeg_http: 'HTTP / MJPEG Local',
  rtsp_lan_gateway: 'RTSP / Gateway LAN',
  webrtc_peer: 'WebRTC Equipo Local',
  ble_bridge: 'Bluetooth BLE',
};

const SCHEDULE_LABELS: Record<CameraScheduleMode, string> = {
  '24_7': '24/7 Continuo',
  nocturno: 'Nocturno (20:00–07:00)',
  solo_movimiento: 'Solo Movimiento / IR',
  horario_personalizado: 'Horario Personalizado',
};

export function SecurityCamerasView({
  roomId,
  deviceId,
  deviceFingerprint,
  platform,
  locations,
  cameras,
  cameraSecrets,
  onChangeCameras,
  lanAuthToken,
  onChangeLanAuthToken,
  onClipSaved,
  onTelemetryEvent,
  onLocateCameraIn3D,
  driveConnected,
  onUploadVaultToDrive,
  onOpenAutoConnect,
}: SecurityCamerasViewProps) {
  const [selectedCameraId, setSelectedCameraId] = useState<string>(
    () => cameras[0]?.id || ''
  );
  const selectedCamera =
    cameras.find((c) => c.id === selectedCameraId) ?? cameras[0] ?? null;

  // Vault encryption PIN & status
  const [vaultPin, setVaultPin] = useState<string>('');
  const [vaultUnlocked, setVaultUnlocked] = useState<boolean>(false);
  const [hasSavedVault, setHasSavedVault] = useState<boolean>(
    () => !!loadEncryptedCameraVaultMeta()
  );
  const [vaultBusy, setVaultBusy] = useState<boolean>(false);

  // Zero-Trust LAN Shield State
  const [roomClaimed, setRoomClaimed] = useState<boolean>(false);
  const [shieldPasscode, setShieldPasscode] = useState<string>('');
  const [securityStatus, setSecurityStatus] =
    useState<LanRoomSecurityStatus | null>(null);
  const [showSecurityDrawer, setShowSecurityDrawer] = useState<boolean>(false);
  const [peerQrDataUrl, setPeerQrDataUrl] = useState<string>('');
  const [peerQrExpiresAt, setPeerQrExpiresAt] = useState<number>(0);

  // Yi IoT Reset & QR Pairing Wizard State
  const [showAddWizard, setShowAddWizard] = useState<boolean>(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [wizResetDone, setWizResetDone] = useState<boolean>(false);
  const [wizName, setWizName] = useState<string>('Yi Cámara Entrada');
  const [wizProtocol, setWizProtocol] =
    useState<SecurityCameraProtocol>('yi_iot_lan');
  const [wizSsid, setWizSsid] = useState<string>('');
  const [wizWifiPass, setWizWifiPass] = useState<string>('');
  const [wizLocalIp, setWizLocalIp] = useState<string>('192.168.1.120');
  const [wizPort, setWizPort] = useState<number>(8080);
  const [wizStreamUrl, setWizStreamUrl] = useState<string>('');
  const [wizCamUser, setWizCamUser] = useState<string>('admin');
  const [wizCamPass, setWizCamPass] = useState<string>('');
  const [wizLocationId, setWizLocationId] = useState<string>(
    () => locations[0]?.id || ''
  );
  const [wizPosX, setWizPosX] = useState<number>(1.5);
  const [wizPosY, setWizPosY] = useState<number>(2.1);
  const [wizPosZ, setWizPosZ] = useState<number>(-1.5);
  const [wizSchedule, setWizSchedule] = useState<CameraScheduleMode>('24_7');
  const [wizStartHour, setWizStartHour] = useState<number>(20);
  const [wizEndHour, setWizEndHour] = useState<number>(7);
  const [wizAiEnabled, setWizAiEnabled] = useState<boolean>(true);
  const [wizAutoRec, setWizAutoRec] = useState<boolean>(true);
  const [wizQrDataUrl, setWizQrDataUrl] = useState<string>('');
  const [wizBindToken, setWizBindToken] = useState<string>('');

  // QR Scanner / Ticket Redeem Modal
  const [showQrScanner, setShowQrScanner] = useState<boolean>(false);
  const [manualQrInput, setManualQrInput] = useState<string>('');
  const [qrScanStatus, setQrScanStatus] = useState<string | null>(null);
  const qrVideoRef = useRef<HTMLVideoElement | null>(null);
  const qrStreamRef = useRef<MediaStream | null>(null);

  // Live Camera Optical + AI + Recording Stage
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const lanImageRef = useRef<HTMLImageElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const peerConnsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);

  const [isStreamingLocalNode, setIsStreamingLocalNode] =
    useState<boolean>(false);
  const [previewActive, setPreviewActive] = useState<boolean>(false);
  const [lensMode, setLensMode] = useState<OpticalLensMode>('normal');
  const [autoFilter, setAutoFilter] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1.0);
  const [lowLightGain, setLowLightGain] = useState<number>(1.6);
  const [mirrorFeed, setMirrorFeed] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordSec, setRecordSec] = useState<number>(0);
  const [sourceAspect, setSourceAspect] = useState<number>(16 / 9);
  const [fittedSize, setFittedSize] = useState<{ w: number; h: number }>({
    w: 720,
    h: 405,
  });

  const [aiDetections, setAiDetections] = useState<CameraAiDetection[]>([]);
  const [isAnalyzingGemini, setIsAnalyzingGemini] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  const [imgCorsMode, setImgCorsMode] = useState<'anonymous' | 'direct_fallback'>('anonymous');
  const [directImgFailed, setDirectImgFailed] = useState<boolean>(false);
  const [editingStreamUrl, setEditingStreamUrl] = useState<string>('');
  const [showStreamEditor, setShowStreamEditor] = useState<boolean>(false);
  const [isProbingSelected, setIsProbingSelected] = useState<boolean>(false);

  const vaultImportInputRef = useRef<HTMLInputElement | null>(null);

  // Keep refs synced for rAF loop
  const lensRef = useRef(lensMode);
  const autoFilterRef = useRef(autoFilter);
  const zoomRef = useRef(zoom);
  const gainRef = useRef(lowLightGain);
  const mirrorRef = useRef(mirrorFeed);
  const selectedCamRef = useRef(selectedCamera);
  const isRecRef = useRef(isRecording);
  lensRef.current = lensMode;
  autoFilterRef.current = autoFilter;
  zoomRef.current = zoom;
  gainRef.current = lowLightGain;
  mirrorRef.current = mirrorFeed;
  selectedCamRef.current = selectedCamera;
  isRecRef.current = isRecording;

  const notify = useCallback((tone: 'ok' | 'warn' | 'err', text: string) => {
    setFeedback({ tone, text });
  }, []);

  // Sync camera lensMode, CORS retry state, and auto-bind linked USB/UVC cameras
  useEffect(() => {
    setImgCorsMode('anonymous');
    setDirectImgFailed(false);
    setEditingStreamUrl(selectedCamera?.streamUrl || '');
    setShowStreamEditor(false);
    if (selectedCamera) {
      setLensMode(selectedCamera.lensMode);
    }

    const uvcId = selectedCamera?.peerNodeId?.startsWith('uvc:')
      ? selectedCamera.peerNodeId.slice(4)
      : null;
    if (!uvcId || !navigator.mediaDevices?.getUserMedia) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      .getUserMedia({ video: { deviceId: { exact: uvcId } }, audio: false })
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = s;
          await localVideoRef.current.play().catch(() => undefined);
        }
        setPreviewActive(true);
        notify('ok', `Cámara USB "${selectedCamera?.name}" conectada en vivo.`);
      })
      .catch(() => {
        if (!cancelled) {
          notify('warn', 'No se pudo abrir esa cámara USB. Verifica que esté conectada y autorizada.');
        }
      });

    return () => {
      cancelled = true;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      if (localVideoRef.current && localVideoRef.current.srcObject === stream) {
        localVideoRef.current.srcObject = null;
      }
    };
  }, [selectedCamera?.id, selectedCamera?.streamUrl, selectedCamera?.peerNodeId]);

  // Fit 1:1 aspect-locked canvas inside stage container
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const updateSize = () => {
      const sw = stage.clientWidth;
      const sh = stage.clientHeight;
      if (sw <= 0 || sh <= 0) return;
      if (sw / sh > sourceAspect) {
        const h = sh;
        setFittedSize({ w: Math.max(1, Math.round(h * sourceAspect)), h });
      } else {
        const w = sw;
        setFittedSize({ w, h: Math.max(1, Math.round(w / sourceAspect)) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [sourceAspect]);

  // Refresh LAN room shield status & cameras
  const refreshSecurityAndCameras = useCallback(async () => {
    const st = await fetchLanRoomState(roomId);
    setRoomClaimed(st.claimed);
    if (!lanAuthToken) {
      setSecurityStatus(null);
      return;
    }
    const sec = await fetchLanSecurityStatus(lanAuthToken, deviceId);
    if (sec) {
      setSecurityStatus(sec);
    } else {
      // Token expired or revoked by host
      onChangeLanAuthToken(null);
      setSecurityStatus(null);
    }
    const shared = await fetchLanRoomCameras(lanAuthToken, deviceId);
    if (shared.length > 0) {
      const merged = [...cameras];
      for (const remoteCam of shared) {
        if (!merged.some((c) => c.id === remoteCam.id)) {
          merged.push(remoteCam);
        }
      }
      if (merged.length !== cameras.length) {
        onChangeCameras(merged, cameraSecrets);
      }
    }
  }, [
    roomId,
    lanAuthToken,
    deviceId,
    onChangeLanAuthToken,
    cameras,
    cameraSecrets,
    onChangeCameras,
  ]);

  useEffect(() => {
    void refreshSecurityAndCameras();
  }, [roomId, lanAuthToken]);

  // Authenticated LAN WebSocket + WebRTC P2P Signaling
  useEffect(() => {
    if (!lanAuthToken) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(
      `${proto}//${window.location.host}/ws/lan?roomId=${encodeURIComponent(
        roomId
      )}&deviceId=${encodeURIComponent(deviceId)}`
    );
    wsRef.current = ws;

    ws.onopen = () => {
      // First-frame Bearer auth (never sent in URL)
      ws.send(JSON.stringify({ type: 'auth', token: lanAuthToken }));
    };

    ws.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'security:revoked' || msg.type === 'security:blocked') {
          onChangeLanAuthToken(null);
          notify('err', String(msg.reason || 'Sesión LAN revocada.'));
          return;
        }
        if (msg.type === 'cameras:updated' && Array.isArray(msg.cameras)) {
          const incoming = msg.cameras as SecurityCameraDevice[];
          const mergedMap = new Map<string, SecurityCameraDevice>();
          cameras.forEach((c) => mergedMap.set(c.id, c));
          incoming.forEach((c) => mergedMap.set(c.id, c));
          onChangeCameras(Array.from(mergedMap.values()), cameraSecrets);
          return;
        }
        if (msg.type === 'security:alert' && msg.alert) {
          const alertDet = msg.alert as CameraAiDetection;
          setAiDetections((prev) => [alertDet, ...prev].slice(0, 40));
          return;
        }
        if (msg.type === 'webrtc:offer' && msg.fromDeviceId && msg.sdp) {
          const fromId = String(msg.fromDeviceId);
          const pc = new RTCPeerConnection({ iceServers: [] });
          peerConnsRef.current.set(fromId, pc);
          pc.ontrack = (trackEv) => {
            if (trackEv.streams[0]) {
              remoteStreamsRef.current.set(fromId, trackEv.streams[0]);
              if (localVideoRef.current && selectedCamRef.current?.peerNodeId === fromId) {
                localVideoRef.current.srcObject = trackEv.streams[0];
                void localVideoRef.current.play();
                setPreviewActive(true);
              }
            }
          };
          pc.onicecandidate = (iceEv) => {
            if (iceEv.candidate && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'webrtc:ice',
                  targetDeviceId: fromId,
                  candidate: iceEv.candidate,
                })
              );
            }
          };
          await pc.setRemoteDescription(msg.sdp as RTCSessionDescriptionInit);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(
            JSON.stringify({
              type: 'webrtc:answer',
              targetDeviceId: fromId,
              sdp: answer,
            })
          );
        } else if (msg.type === 'webrtc:answer' && msg.fromDeviceId && msg.sdp) {
          const pc = peerConnsRef.current.get(String(msg.fromDeviceId));
          if (pc) {
            await pc.setRemoteDescription(msg.sdp as RTCSessionDescriptionInit);
          }
        } else if (msg.type === 'webrtc:ice' && msg.fromDeviceId && msg.candidate) {
          const pc = peerConnsRef.current.get(String(msg.fromDeviceId));
          if (pc) {
            await pc.addIceCandidate(msg.candidate as RTCIceCandidateInit).catch(() => undefined);
          }
        }
      } catch {
        // Ignore malformed messages
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
      peerConnsRef.current.forEach((pc) => pc.close());
      peerConnsRef.current.clear();
    };
  }, [lanAuthToken, roomId, deviceId]);

  // Generate Yi IoT QR Image whenever entering step 3
  useEffect(() => {
    if (!showAddWizard || wizardStep !== 3) return;
    const token =
      wizBindToken ||
      `yi-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    if (!wizBindToken) setWizBindToken(token);

    const payload = buildYiIotQuickQrPayload({
      ssid: wizSsid || 'RedLocal-LAN',
      wifiPassword: wizWifiPass,
      bindToken: token,
      roomId,
      lanHostOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    });

    void QRCode.toDataURL(payload, {
      width: 260,
      margin: 2,
      color: { dark: '#06090F', light: '#FFFFFF' },
    }).then(setWizQrDataUrl);
  }, [showAddWizard, wizardStep, wizSsid, wizWifiPass, wizBindToken, roomId]);

  // Vault Encrypt & Save helper
  const persistVaultWithPin = async (
    nextCams: SecurityCameraDevice[],
    nextSecrets: Record<string, CameraSecretCredentials>,
    pinOverride?: string
  ) => {
    const activePin = (pinOverride ?? vaultPin).trim();
    if (activePin.length < 4) return;
    const blob = await encryptAndSaveCameraVault(
      { cameras: nextCams, secrets: nextSecrets, updatedAt: Date.now() },
      activePin
    );
    setHasSavedVault(true);
    setVaultUnlocked(true);
    return blob;
  };

  const handleUnlockVault = async () => {
    if (vaultPin.trim().length < 4) {
      notify('warn', 'Ingresa un PIN maestro de al menos 4 caracteres.');
      return;
    }
    setVaultBusy(true);
    try {
      const data = await decryptCameraVault(vaultPin);
      onChangeCameras(data.cameras, data.secrets);
      setVaultUnlocked(true);
      if (data.cameras[0] && !selectedCameraId) {
        setSelectedCameraId(data.cameras[0].id);
      }
      notify(
        'ok',
        `Bóveda AES-256 desbloqueada: ${data.cameras.length} cámara(s) cargadas localmente.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'PIN incorrecto.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSaveVaultLocally = async () => {
    if (vaultPin.trim().length < 4) {
      notify('warn', 'Define un PIN maestro (4+ caracteres) para cifrar todas tus cámaras en este dispositivo.');
      return;
    }
    setVaultBusy(true);
    try {
      await persistVaultWithPin(cameras, cameraSecrets);
      notify(
        'ok',
        `Todas las cámaras (${cameras.length}) guardadas y cifradas con AES-256-GCM en este dispositivo.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error cifrando bóveda.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleExportEncryptedVault = async () => {
    try {
      let blobMeta = loadEncryptedCameraVaultMeta();
      if (!blobMeta || vaultPin.trim().length >= 4) {
        if (vaultPin.trim().length < 4) {
          notify('warn', 'Ingresa tu PIN maestro para exportar la bóveda cifrada.');
          return;
        }
        blobMeta = await encryptAndSaveCameraVault(
          { cameras, secrets: cameraSecrets, updatedAt: Date.now() },
          vaultPin
        );
      }
      const fileBlob = new Blob([JSON.stringify(blobMeta, null, 2)], {
        type: 'application/json',
      });
      const stamp = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(fileBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `EchoMesh-Boveda-Camaras-${stamp}.echovault.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('ok', 'Archivo cifrado .echovault.json descargado en este dispositivo.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'No se pudo exportar.');
    }
  };

  const handleSaveVaultToDrive = async () => {
    if (!driveConnected) {
      notify('warn', 'Conecta tu cuenta de Google Drive en Ajustes primero.');
      return;
    }
    if (vaultPin.trim().length < 4) {
      notify('warn', 'Ingresa tu PIN maestro para cifrar antes de subir a Drive.');
      return;
    }
    const blobMeta = await encryptAndSaveCameraVault(
      { cameras, secrets: cameraSecrets, updatedAt: Date.now() },
      vaultPin
    );
    const fileBlob = new Blob([JSON.stringify(blobMeta, null, 2)], {
      type: 'application/json',
    });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    await onUploadVaultToDrive(fileBlob, `EchoMesh-Boveda-Camaras-${stamp}.echovault.json`);
    notify('ok', 'Bóveda cifrada guardada en Google Drive.');
  };

  const handleImportEncryptedVaultFile = async (file: File) => {
    if (vaultPin.trim().length < 4) {
      notify('warn', 'Escribe primero el PIN maestro de la bóveda para descifrar el archivo.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as EncryptedCameraVaultBlob;
      const decrypted = await decryptCameraVault(vaultPin, parsed);
      onChangeCameras(decrypted.cameras, decrypted.secrets);
      await persistVaultWithPin(decrypted.cameras, decrypted.secrets);
      notify(
        'ok',
        `Bóveda importada: ${decrypted.cameras.length} cámara(s) restauradas sin internet.`
      );
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : 'No se pudo descifrar la bóveda importada.'
      );
    }
  };

  // Zero-Trust LAN Shield handlers
  const handleClaimOrUnlockShield = async () => {
    if (shieldPasscode.trim().length < 6) {
      notify('warn', 'La clave del Escudo LAN debe tener al menos 6 caracteres.');
      return;
    }
    try {
      const res = roomClaimed
        ? await unlockLanRoomShield({
            roomId,
            deviceId,
            passcode: shieldPasscode,
            label: `Rig ${platform}`,
            platform,
            fingerprint: deviceFingerprint,
          })
        : await claimLanRoomShield({
            roomId,
            deviceId,
            passcode: shieldPasscode,
            label: `Anfitrión ${platform}`,
            platform,
            fingerprint: deviceFingerprint,
          });
      onChangeLanAuthToken(res.token);
      setRoomClaimed(true);
      setShieldPasscode('');
      notify(
        'ok',
        roomClaimed
          ? 'Dispositivo autenticado en la red local protegida.'
          : 'Escudo Cero-Confianza activado. Conexiones desconocidas serán bloqueadas.'
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Error de autenticación LAN.');
    }
  };

  const handleGeneratePeerQrTicket = async () => {
    if (!lanAuthToken) {
      notify('warn', 'Activa o desbloquea el Escudo LAN primero.');
      return;
    }
    try {
      const ticketRes = await issueLanQrPairingTicket(lanAuthToken, deviceId);
      const qrStr = buildLanPeerPairingQrPayload({
        origin: window.location.origin,
        roomId: ticketRes.roomId,
        ticket: ticketRes.ticket,
        hostFingerprint: ticketRes.hostFingerprint,
      });
      const url = await QRCode.toDataURL(qrStr, {
        width: 240,
        margin: 2,
        color: { dark: '#06090F', light: '#FFFFFF' },
      });
      setPeerQrDataUrl(url);
      setPeerQrExpiresAt(ticketRes.expiresAt);
      setShowSecurityDrawer(true);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'No se pudo emitir QR de equipo.');
    }
  };

  const handleRedeemScannedQrText = async (raw: string) => {
    const parsed = parseScannedCameraOrPeerQr(raw);
    if (parsed.kind === 'lan_peer' && parsed.ticket) {
      try {
        const res = await redeemLanQrPairingTicket({
          ticket: parsed.ticket,
          roomId: parsed.roomId,
          deviceId,
          label: `iPad/Equipo ${platform}`,
          platform,
          fingerprint: deviceFingerprint,
        });
        onChangeLanAuthToken(res.token);
        setRoomClaimed(true);
        setShowQrScanner(false);
        setManualQrInput('');
        notify('ok', `Equipo vinculado de forma segura a la sala ${res.roomId}.`);
      } catch (err) {
        setQrScanStatus(
          err instanceof Error ? err.message : 'Ticket QR rechazado.'
        );
      }
      return;
    }

    if (parsed.kind === 'yi_camera' || parsed.kind === 'camera_id_label') {
      if (parsed.ssid) setWizSsid(parsed.ssid);
      if (parsed.localIp) {
        setWizLocalIp(parsed.localIp);
        if (parsed.rawText.startsWith('http')) {
          setWizStreamUrl(parsed.rawText);
          setWizProtocol('mjpeg_http');
        }
      }
      if (parsed.cameraId) {
        setWizName(`Yi Cam ${parsed.cameraId.slice(-5)}`);
      }
      setShowQrScanner(false);
      setShowAddWizard(true);
      setWizardStep(2);
      setWizResetDone(true);
      notify('ok', 'Datos del código QR cargados en el registro de cámara.');
      return;
    }

    setQrScanStatus('Código QR no reconocido. Pega un JSON de vinculación o URL http:// local.');
  };

  // Camera QR Scanner using native camera + BarcodeDetector when available
  useEffect(() => {
    if (!showQrScanner) {
      if (qrStreamRef.current) {
        qrStreamRef.current.getTracks().forEach((t) => t.stop());
        qrStreamRef.current = null;
      }
      return;
    }
    let active = true;
    let raf = 0;

    const startScanner = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        qrStreamRef.current = stream;
        if (qrVideoRef.current) {
          qrVideoRef.current.srcObject = stream;
          await qrVideoRef.current.play();
        }
        const BarcodeDetCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
            };
          }
        ).BarcodeDetector;
        if (BarcodeDetCtor && qrVideoRef.current) {
          const detector = new BarcodeDetCtor({ formats: ['qr_code'] });
          const scanTick = async () => {
            if (!active || !qrVideoRef.current) return;
            try {
              const hits = await detector.detect(qrVideoRef.current);
              if (hits.length > 0 && hits[0].rawValue) {
                await handleRedeemScannedQrText(hits[0].rawValue);
                return;
              }
            } catch {
              // Ignore detection hiccup
            }
            raf = requestAnimationFrame(() => void scanTick());
          };
          raf = requestAnimationFrame(() => void scanTick());
        } else {
          setQrScanStatus(
            'Cámara lista. Si tu navegador no soporta BarcodeDetector nativo, pega abajo el texto/token del QR.'
          );
        }
      } catch {
        setQrScanStatus('Sin acceso a cámara. Puedes pegar el contenido del QR manualmente.');
      }
    };

    void startScanner();
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      if (qrStreamRef.current) {
        qrStreamRef.current.getTracks().forEach((t) => t.stop());
        qrStreamRef.current = null;
      }
    };
  }, [showQrScanner]);

  // Register Yi / LAN Camera from Wizard
  const handleCompleteAddCamera = async () => {
    const loc = locations.find((l) => l.id === wizLocationId);
    const safeUrl = sanitizeCameraStreamUrl(
      wizStreamUrl ||
        (wizProtocol === 'mjpeg_http' || wizProtocol === 'yi_iot_lan'
          ? `http://${wizLocalIp}:${wizPort}/video`
          : '')
    );

    const newCam: SecurityCameraDevice = {
      id: `cam-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: wizName.trim() || `Yi Cámara ${cameras.length + 1}`,
      protocol: wizProtocol,
      localIp: wizLocalIp.trim() || '192.168.1.120',
      port: wizPort,
      streamUrl: safeUrl,
      wifiSsid: wizSsid.trim() || 'RedLocal-LAN',
      locationId: loc?.id,
      locationName: loc?.name || 'Zona General',
      position: {
        x: loc ? loc.center.x : wizPosX,
        y: wizPosY,
        z: loc ? loc.center.z : wizPosZ,
      },
      scheduleMode: wizSchedule,
      scheduleStartHour: wizStartHour,
      scheduleEndHour: wizEndHour,
      aiEnabled: wizAiEnabled,
      autoRecordOnAlert: wizAutoRec,
      lensMode: 'low_light',
      resetConfirmed: wizResetDone,
      pairedVia: 'qr_yi',
      pairedAt: Date.now(),
      lastSeenAt: Date.now(),
      status: 'online',
      cameraFingerprint: wizBindToken || `FP-${Date.now().toString(36).toUpperCase()}`,
    };

    const nextSecrets: Record<string, CameraSecretCredentials> = {
      ...cameraSecrets,
      [newCam.id]: {
        wifiPassword: wizWifiPass,
        cameraUsername: wizCamUser,
        cameraPassword: wizCamPass,
        pairingToken: wizBindToken,
      },
    };
    const nextCams = [newCam, ...cameras];
    onChangeCameras(nextCams, nextSecrets);
    setSelectedCameraId(newCam.id);
    setShowAddWizard(false);
    setWizardStep(1);
    setWizBindToken('');
    setWizWifiPass('');
    setWizCamPass('');

    if (vaultPin.trim().length >= 4) {
      await persistVaultWithPin(nextCams, nextSecrets);
    }
    if (lanAuthToken) {
      await publishCameraToLanRoom(lanAuthToken, deviceId, newCam).catch(() => undefined);
    }
    notify('ok', `Cámara "${newCam.name}" vinculada por QR y agregada al Mapa 3D.`);
  };

  // Pair Bluetooth BLE Camera / Sensor
  const handleAddBluetoothCamera = async () => {
    const nav = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{
          id: string;
          name?: string;
        }>;
      };
    };
    if (!nav.bluetooth) {
      notify(
        'warn',
        'Bluetooth Web disponible en Chrome Android/PC o App nativa iPad. Usa QR o Red Local en Safari.'
      );
      return;
    }
    try {
      const bleDev = await nav.bluetooth.requestDevice({ acceptAllDevices: true });
      const loc = locations[0];
      const cam: SecurityCameraDevice = {
        id: `cam-ble-${bleDev.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)}`,
        name: bleDev.name || `Cámara BLE ${bleDev.id.slice(0, 5)}`,
        protocol: 'ble_bridge',
        localIp: 'BLE-Direct',
        port: 0,
        streamUrl: '',
        wifiSsid: 'Bluetooth BLE',
        bluetoothDeviceId: bleDev.id,
        bluetoothName: bleDev.name || 'Dispositivo BLE',
        locationId: loc?.id,
        locationName: loc?.name || 'Proximidad BLE',
        position: loc ? { x: loc.center.x, y: 1.8, z: loc.center.z } : { x: 0, y: 1.8, z: -1 },
        scheduleMode: '24_7',
        scheduleStartHour: 0,
        scheduleEndHour: 23,
        aiEnabled: true,
        autoRecordOnAlert: true,
        lensMode: 'normal',
        resetConfirmed: true,
        pairedVia: 'ble',
        pairedAt: Date.now(),
        lastSeenAt: Date.now(),
        status: 'online',
        cameraFingerprint: `BLE-${bleDev.id.slice(0, 10)}`,
      };
      const nextCams = [cam, ...cameras.filter((c) => c.id !== cam.id)];
      onChangeCameras(nextCams, cameraSecrets);
      setSelectedCameraId(cam.id);
      if (lanAuthToken) {
        await publishCameraToLanRoom(lanAuthToken, deviceId, cam).catch(() => undefined);
      }
      notify('ok', `Cámara/Sensor Bluetooth "${cam.name}" vinculada localmente.`);
    } catch (err) {
      notify(
        'warn',
        err instanceof Error ? `Bluetooth: ${err.message}` : 'Emparejamiento BLE cancelado.'
      );
    }
  };

  // Turn this device into a live WebRTC Local Network Camera Node
  const handleStartLocalWebRtcCameraNode = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      notify('err', 'Navegador sin acceso a cámara WebRTC.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: true,
      }).catch(() =>
        navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      );
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        await localVideoRef.current.play();
      }
      setIsStreamingLocalNode(true);
      setPreviewActive(true);

      const camId = `cam-node-${deviceId.slice(-8)}`;
      const loc = locations[0];
      const nodeCam: SecurityCameraDevice = {
        id: camId,
        name: `Cámara Nodo (${platform})`,
        protocol: 'webrtc_peer',
        localIp: typeof window !== 'undefined' ? window.location.hostname : 'LAN',
        port: 3000,
        streamUrl: '',
        wifiSsid: 'Red Local Mesh',
        locationId: loc?.id,
        locationName: loc?.name || 'Nodo Móvil',
        position: loc ? { x: loc.center.x, y: 1.6, z: loc.center.z } : { x: 0, y: 1.6, z: 0 },
        scheduleMode: '24_7',
        scheduleStartHour: 0,
        scheduleEndHour: 23,
        aiEnabled: true,
        autoRecordOnAlert: true,
        lensMode: lensMode,
        resetConfirmed: true,
        pairedVia: 'webrtc_node',
        pairedAt: Date.now(),
        lastSeenAt: Date.now(),
        status: 'online',
        cameraFingerprint: deviceFingerprint,
        peerNodeId: deviceId,
      };
      const nextCams = [nodeCam, ...cameras.filter((c) => c.id !== camId)];
      onChangeCameras(nextCams, cameraSecrets);
      setSelectedCameraId(camId);

      // Broadcast WebRTC offer over authenticated /ws/lan if shield active
      if (lanAuthToken) {
        await publishCameraToLanRoom(lanAuthToken, deviceId, nodeCam).catch(() => undefined);
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN && securityStatus) {
          for (const peer of securityStatus.authorizedDevices) {
            if (peer.deviceId === deviceId) continue;
            const pc = new RTCPeerConnection({ iceServers: [] });
            peerConnsRef.current.set(peer.deviceId, pc);
            stream.getTracks().forEach((tr) => pc.addTrack(tr, stream));
            pc.onicecandidate = (iceEv) => {
              if (iceEv.candidate && ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: 'webrtc:ice',
                    targetDeviceId: peer.deviceId,
                    candidate: iceEv.candidate,
                  })
                );
              }
            };
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            ws.send(
              JSON.stringify({
                type: 'webrtc:offer',
                targetDeviceId: peer.deviceId,
                sdp: offer,
              })
            );
          }
        }
      }
      notify('ok', 'Este dispositivo está transmitiendo como cámara vigilada LAN con IA.');
    } catch (err) {
      notify(
        'err',
        err instanceof Error ? err.message : 'No se pudo activar la cámara local.'
      );
    }
  };

  const stopLocalWebRtcNode = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    setIsStreamingLocalNode(false);
    setPreviewActive(false);
  }, []);

  // Cleanup camera streams on unmount
  useEffect(() => {
    return () => {
      stopLocalWebRtcNode();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, [stopLocalWebRtcNode]);

  // Recording helpers (MP4 iPadOS Safari + WebM Chrome/Android)
  const startCameraRecording = useCallback(
    (reason: string = 'manual') => {
      const canvas = canvasRef.current;
      if (!canvas || isRecRef.current || typeof MediaRecorder === 'undefined') return;
      try {
        const stream = canvas.captureStream(24);
        if (localStreamRef.current) {
          localStreamRef.current.getAudioTracks().forEach((t) => stream.addTrack(t));
        }
        const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9'
          : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : MediaRecorder.isTypeSupported('video/mp4;codecs=avc1')
          ? 'video/mp4;codecs=avc1'
          : MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : '';
        const recorder = mime
          ? new MediaRecorder(stream, { mimeType: mime })
          : new MediaRecorder(stream);

        recordedChunksRef.current = [];
        recordStartRef.current = Date.now();
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        recorder.onstop = () => {
          const finalMime = recorder.mimeType || 'video/webm';
          const blob = new Blob(recordedChunksRef.current, { type: finalMime });
          const cam = selectedCamRef.current;
          onClipSaved({
            id: `cctv-${Date.now()}`,
            title: `${cam?.name || 'Cámara Seguridad'} (${reason})`,
            triggerKind: reason === 'manual' ? 'manual' : 'ir_hotspot_detected',
            lensMode: lensRef.current,
            createdAt: Date.now(),
            durationSec: Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000)),
            sizeBytes: blob.size,
            url: URL.createObjectURL(blob),
            mimeType: finalMime,
            summary: `Vigilancia IA · ${cam?.locationName || 'LAN'} · Filtro ${lensRef.current}`,
          });
          setIsRecording(false);
        };
        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setIsRecording(true);
      } catch {
        // Ignore recorder startup error
      }
    },
    [onClipSaved]
  );

  const stopCameraRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  useEffect(() => {
    if (!isRecording) {
      setRecordSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setRecordSec(Math.round((Date.now() - recordStartRef.current) / 1000));
    }, 500);
    return () => clearInterval(id);
  }, [isRecording]);

  // Main Camera Canvas Processing + Real-Time Offline Edge AI Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const offscreen = document.createElement('canvas');
    offscreen.width = 480;
    offscreen.height = 270;
    const offCtx = offscreen.getContext('2d', { willReadFrequently: true })!;

    let active = true;
    let rafId = 0;
    let frame = 0;
    let prevLuma: Uint8Array | null = null;
    let lastAiRunMs = 0;
    let lastAspect = 16 / 9;

    const loop = () => {
      if (!active) return;
      frame += 1;
      const cam = selectedCamRef.current;
      const video = localVideoRef.current;
      const lanImg = lanImageRef.current;

      const hasVideo =
        !!video &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0;
      const hasLanImg =
        !hasVideo &&
        !!lanImg &&
        lanImg.complete &&
        lanImg.naturalWidth > 0 &&
        !!cam?.streamUrl;

      if (hasVideo || hasLanImg) {
        const vw = hasVideo ? video!.videoWidth : lanImg!.naturalWidth;
        const vh = hasVideo ? video!.videoHeight : lanImg!.naturalHeight;
        const aspect = vw / vh;
        if (Math.abs(aspect - lastAspect) > 0.01) {
          lastAspect = aspect;
          setSourceAspect(aspect);
        }

        const procW = vw >= vh ? 480 : Math.round(480 * aspect);
        const procH = vw >= vh ? Math.round(480 / aspect) : 480;
        if (offscreen.width !== procW || offscreen.height !== procH) {
          offscreen.width = procW;
          offscreen.height = procH;
        }
        const dispW = vw >= vh ? 960 : Math.round(960 * aspect);
        const dispH = vw >= vh ? Math.round(960 / aspect) : 960;
        if (canvas.width !== dispW || canvas.height !== dispH) {
          canvas.width = dispW;
          canvas.height = dispH;
        }

        const z = zoomRef.current;
        const sw = vw / z;
        const sh = vh / z;
        const sx = (vw - sw) * 0.5;
        const sy = (vh - sh) * 0.5;

        try {
          offCtx.save();
          offCtx.clearRect(0, 0, procW, procH);
          if (mirrorRef.current) {
            offCtx.translate(procW, 0);
            offCtx.scale(-1, 1);
          }
          offCtx.drawImage(
            hasVideo ? video! : lanImg!,
            sx,
            sy,
            sw,
            sh,
            0,
            0,
            procW,
            procH
          );
          offCtx.restore();

          const imgData = offCtx.getImageData(0, 0, procW, procH);
          const lum = measureMeanLuminance(imgData.data, 20);
          const hotspots = detectIrHotspots(imgData.data, procW, procH);
          let motionClusters = [] as ReturnType<typeof detectOpticalMotion>['clusters'];
          if (frame % 4 === 0) {
            const m = detectOpticalMotion(prevLuma, imgData.data, procW, procH);
            prevLuma = m.lumaBuffer;
            motionClusters = m.clusters;
          }

          let mode = lensRef.current;
          if (autoFilterRef.current && frame % 16 === 0) {
            const suggested = selectAutoFilter(lum, hotspots.length, 'normal');
            if (suggested !== mode) {
              mode = suggested;
              setLensMode(suggested);
            }
          }

          applyOpticalFilterToImageData(
            imgData.data,
            procW,
            procH,
            mode,
            gainRef.current
          );
          offCtx.putImageData(imgData, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(offscreen, 0, 0, canvas.width, canvas.height);

          // Overlay IR & Motion boxes
          for (const hs of hotspots) {
            ctx.strokeStyle = '#EF4444';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(
              hs.x * canvas.width,
              hs.y * canvas.height,
              hs.radius * canvas.width,
              0,
              Math.PI * 2
            );
            ctx.stroke();
          }

          // Run Offline Edge AI every 2.5s
          const nowMs = Date.now();
          if (cam && cam.aiEnabled && nowMs - lastAiRunMs >= 2500) {
            lastAiRunMs = nowMs;
            const det = analyzeCameraFrameOfflineAi({
              camera: cam,
              meanLuminance: lum,
              irHotspots: hotspots,
              motionClusters,
            });
            if (det.threatLevel !== 'normal') {
              setAiDetections((prev) => [det, ...prev].slice(0, 40));
              onTelemetryEvent({
                id: det.id,
                timestamp: det.timestamp,
                kind: det.irDetected ? 'ir_hotspot_detected' : 'behind_wall_motion',
                severity: det.threatLevel === 'alerta' ? 'critical' : 'warning',
                title: `${cam.name}: ${det.entities.join(', ') || 'Evento IA'}`,
                detail: det.summary,
                position: cam.position,
                autoRecorded: cam.autoRecordOnAlert,
              });
              if (det.threatLevel === 'alerta' && cam.autoRecordOnAlert && !isRecRef.current) {
                startCameraRecording('Alerta IA');
                window.setTimeout(() => stopCameraRecording(), 5000);
              }
            }
          }
        } catch {
          // Cross-origin LAN stream fallback: draw raw video/img without pixel readback
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(
            hasVideo ? video! : lanImg!,
            sx,
            sy,
            sw,
            sh,
            0,
            0,
            canvas.width,
            canvas.height
          );
        }
      } else {
        if (canvas.width !== 960 || canvas.height !== 540) {
          canvas.width = 960;
          canvas.height = 540;
        }
        ctx.fillStyle = '#070B13';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = 'rgba(27, 37, 56, 0.7)';
        ctx.lineWidth = 1;
        for (let x = 40; x < canvas.width; x += 60) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, canvas.height);
          ctx.stroke();
        }
        for (let y = 40; y < canvas.height; y += 60) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(canvas.width, y);
          ctx.stroke();
        }
        ctx.fillStyle = '#94A3B8';
        ctx.font = '600 15px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          cam
            ? `${cam.name} · ${PROTOCOL_LABELS[cam.protocol]} (${cam.localIp})`
            : 'Sin cámara seleccionada',
          canvas.width / 2,
          canvas.height / 2 - 10
        );
        ctx.fillStyle = '#22D3EE';
        ctx.font = '500 12px "JetBrains Mono", monospace';
        ctx.fillText(
          cam?.streamUrl
            ? 'Esperando stream LAN local o activa Cámara WebRTC Local para pruebas en vivo'
            : 'Activa "Transmitir Este Equipo (WebRTC)" o configura el stream LAN de tu cámara Yi IoT',
          canvas.width / 2,
          canvas.height / 2 + 18
        );
        ctx.textAlign = 'left';
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [onTelemetryEvent, startCameraRecording, stopCameraRecording]);

  // Trigger Gemini Vision Server-Side Analysis on current frame
  const handleRunGeminiAiAnalysis = async () => {
    if (!selectedCamera || !canvasRef.current) return;
    setIsAnalyzingGemini(true);
    try {
      const dataUrl = canvasRef.current.toDataURL('image/jpeg', 0.82);
      const base64 = dataUrl.split(',')[1] || '';
      const result = await analyzeCameraFrameWithGemini({
        roomId,
        token: lanAuthToken,
        deviceId,
        imageBase64: base64,
        mimeType: 'image/jpeg',
        cameraName: selectedCamera.name,
        locationName: selectedCamera.locationName || 'Zona General',
      });
      const det: CameraAiDetection = {
        id: `ai-gem-${Date.now()}`,
        cameraId: selectedCamera.id,
        timestamp: Date.now(),
        source: 'gemini_vision',
        threatLevel: result.threatLevel,
        summary: result.summary,
        entities: result.entities,
        irDetected: result.irDetected,
        motionScore: result.threatLevel === 'alerta' ? 90 : 30,
        recommendedAction: result.recommendedAction,
      };
      setAiDetections((prev) => [det, ...prev].slice(0, 40));
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'security:alert', alert: det }));
      }
      notify('ok', `IA Visión completada (${result.threatLevel.toUpperCase()}).`);
    } catch (err) {
      notify(
        'warn',
        err instanceof Error
          ? err.message
          : 'Sin conexión para IA nube; IA local sin conexión sigue activa.'
      );
    } finally {
      setIsAnalyzingGemini(false);
    }
  };

  const handleDeleteCamera = async (camId: string) => {
    const nextCams = cameras.filter((c) => c.id !== camId);
    const nextSecrets = { ...cameraSecrets };
    delete nextSecrets[camId];
    onChangeCameras(nextCams, nextSecrets);
    if (selectedCameraId === camId) {
      setSelectedCameraId(nextCams[0]?.id || '');
    }
    if (vaultPin.trim().length >= 4) {
      await persistVaultWithPin(nextCams, nextSecrets);
    }
    if (lanAuthToken) {
      await deleteCameraFromLanRoom(lanAuthToken, deviceId, camId).catch(() => undefined);
    }
  };

  const blockedCount = securityStatus?.blockedAttempts.length ?? 0;

  return (
    <div
      data-testid="security-cameras-view"
      className="w-full h-full overflow-y-auto bg-[#06090F] p-3 sm:p-5 flex flex-col gap-4"
    >
      {/* Hidden backing video & LAN stream img for Canvas optical pipeline */}
      <video
        ref={localVideoRef}
        playsInline
        muted
        src={
          selectedCamera?.streamUrl &&
          /\.(mp4|webm|m3u8)(\?|$)/i.test(selectedCamera.streamUrl)
            ? selectedCamera.streamUrl
            : undefined
        }
        autoPlay
        onCanPlay={() => setPreviewActive(true)}
        className="hidden"
      />
      {selectedCamera?.streamUrl &&
        !/\.(mp4|webm|m3u8)(\?|$)/i.test(selectedCamera.streamUrl) &&
        imgCorsMode === 'anonymous' &&
        !directImgFailed && (
          <img
            key={`${selectedCamera.id}-anon-${selectedCamera.streamUrl}`}
            ref={lanImageRef}
            src={selectedCamera.streamUrl}
            alt={selectedCamera.name}
            crossOrigin="anonymous"
            onLoad={() => {
              setDirectImgFailed(false);
              setPreviewActive(true);
            }}
            onError={() => {
              setImgCorsMode('direct_fallback');
            }}
            className="hidden"
          />
        )}
      <input
        ref={vaultImportInputRef}
        type="file"
        accept=".json,.echovault.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportEncryptedVaultFile(f);
          e.target.value = '';
        }}
      />

      {/* Top Zero-Trust Shield & Camera Action Header */}
      <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            {lanAuthToken ? (
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-amber-400" />
            )}
            <div>
              <h2 className="font-display text-sm sm:text-base font-semibold text-slate-100">
                Cámaras Yi IoT / LAN + Escudo Cero-Confianza
              </h2>
              <p className="text-[11px] text-slate-400 font-mono-tabular">
                Sala {roomId} · {cameras.length} cámaras ·{' '}
                {lanAuthToken
                  ? `Escudo ACTIVO (${securityStatus?.authorizedDevices.length ?? 1} equipos · ${
                      securityStatus?.bunkerLocked ? 'MODO BÚNKER' : 'Abierto con QR'
                    })`
                  : roomClaimed
                  ? 'Sala protegida (requiere desbloqueo o QR)'
                  : 'Red local lista para activar escudo'}
              </p>
            </div>
          </div>

          {blockedCount > 0 && (
            <span className="px-2.5 py-1 rounded bg-rose-950/70 border border-rose-500/60 text-[11px] font-mono-tabular text-rose-200">
              {blockedCount} intento(s) bloqueado(s)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenAutoConnect && (
            <button
              type="button"
              onClick={onOpenAutoConnect}
              className="px-3 py-2 rounded-md bg-gradient-to-r from-violet-600 to-cyan-500 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Conectar Apps
            </button>
          )}
          <a
            href="https://yiiot.net/"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-2 rounded-md border border-rose-500/50 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
          >
            Abrir yiiot.net
          </a>
          <a
            href="yiiot://"
            className="px-3 py-2 rounded-md border border-emerald-500/50 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
          >
            Abrir App YI IoT
          </a>
          <button
            type="button"
            onClick={() => {
              setShowAddWizard(true);
              setWizardStep(1);
              setWizResetDone(false);
            }}
            className="px-3 py-2 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Agregar Cámara Yi / QR
          </button>

          <button
            type="button"
            onClick={() => setShowQrScanner(true)}
            className="px-3 py-2 rounded-md bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-cyan-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <ScanLine className="w-3.5 h-3.5" />
            Escanear QR / Unirse
          </button>

          <button
            type="button"
            onClick={() => void handleAddBluetoothCamera()}
            className="px-3 py-2 rounded-md bg-[#06090F] border border-[#1B2538] hover:border-violet-400 text-violet-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <Bluetooth className="w-3.5 h-3.5 text-violet-400" />
            Bluetooth BLE
          </button>

          <button
            type="button"
            onClick={() => setShowSecurityDrawer((v) => !v)}
            className={`px-3 py-2 rounded-md border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
              showSecurityDrawer || lanAuthToken
                ? 'bg-emerald-500/15 border-emerald-400/70 text-emerald-200'
                : 'bg-amber-500/15 border-amber-400/70 text-amber-200'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            Escudo Anti-Hackeo
          </button>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className={`rounded-md border px-3.5 py-2 text-xs flex items-center justify-between gap-2 ${
            feedback.tone === 'ok'
              ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
              : feedback.tone === 'err'
              ? 'bg-rose-950/60 border-rose-500/50 text-rose-200'
              : 'bg-amber-950/60 border-amber-500/50 text-amber-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-300 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Zero-Trust LAN Shield & Local AES-256 Vault Panel */}
      {showSecurityDrawer && (
        <section
          data-testid="zero-trust-shield-panel"
          className="grid grid-cols-1 lg:grid-cols-2 gap-4 bg-[#0D131F] border border-emerald-500/40 rounded-lg p-4"
        >
          {/* Left: Zero-Trust Room Auth, Bunker Mode, QR Peer Ticket & Blocked Connections */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-[#1B2538] pb-2">
              <h3 className="text-sm font-semibold text-emerald-300 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4" />
                Escudo Cero-Confianza Red Local ({roomId})
              </h3>
              {lanAuthToken && (
                <button
                  type="button"
                  onClick={() => void refreshSecurityAndCameras()}
                  className="p-1 text-slate-400 hover:text-cyan-300"
                  aria-label="Actualizar estado de seguridad"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!lanAuthToken ? (
              <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col gap-2.5">
                <p className="text-xs text-slate-300">
                  {roomClaimed
                    ? 'Esta sala está protegida. Ingresa la clave maestra o escanea un QR de un equipo anfitrión.'
                    : 'Crea una clave maestra para blindar esta red local: ningún equipo o conexión desconocida podrá ver cámaras ni el mapa 3D.'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={shieldPasscode}
                    onChange={(e) => setShieldPasscode(e.target.value)}
                    placeholder="Clave de escudo (mín. 6 caracteres)"
                    className="flex-1 min-w-[180px] bg-[#0D131F] border border-[#1B2538] focus:border-emerald-400 rounded px-3 py-2 text-xs text-slate-100 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleClaimOrUnlockShield()}
                    className="px-3.5 py-2 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold whitespace-nowrap"
                  >
                    {roomClaimed ? 'Desbloquear Sala' : 'Activar Escudo Cero-Confianza'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleGeneratePeerQrTicket()}
                    className="px-3 py-1.5 rounded bg-cyan-500/20 border border-cyan-400 text-cyan-200 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Generar QR para Otro Equipo (120s)
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const locked = await toggleLanBunkerLock(
                          lanAuthToken,
                          deviceId,
                          !securityStatus?.bunkerLocked
                        );
                        await refreshSecurityAndCameras();
                        notify(
                          'ok',
                          locked
                            ? 'Modo Búnker ACTIVADO: ningún equipo nuevo puede unirse.'
                            : 'Modo Búnker desactivado.'
                        );
                      } catch (err) {
                        notify(
                          'err',
                          err instanceof Error ? err.message : 'Solo el anfitrión.'
                        );
                      }
                    }}
                    className={`px-3 py-1.5 rounded border text-xs font-semibold flex items-center gap-1.5 ${
                      securityStatus?.bunkerLocked
                        ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                        : 'bg-[#06090F] border-[#1B2538] text-slate-200'
                    }`}
                  >
                    {securityStatus?.bunkerLocked ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                    {securityStatus?.bunkerLocked
                      ? 'Modo Búnker: BLOQUEO TOTAL'
                      : 'Activar Modo Búnker'}
                  </button>
                </div>

                {peerQrDataUrl && (
                  <div className="bg-white rounded-md p-3 flex items-center gap-3 text-slate-900">
                    <img
                      src={peerQrDataUrl}
                      alt="QR de vinculación segura LAN"
                      className="w-28 h-28 shrink-0"
                    />
                    <div className="text-xs">
                      <div className="font-bold">Ticket QR de Un Solo Uso</div>
                      <div className="text-slate-600 mt-1">
                        Escanea desde otro iPad/Android en la misma red Wi-Fi sin escribir la clave. Expira en{' '}
                        {Math.max(0, Math.round((peerQrExpiresAt - Date.now()) / 1000))}s.
                      </div>
                    </div>
                  </div>
                )}

                {/* Authorized devices */}
                <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-2.5">
                  <div className="text-[11px] font-semibold text-slate-300 mb-1.5">
                    Equipos Autorizados ({securityStatus?.authorizedDevices.length ?? 0})
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-28 overflow-y-auto">
                    {(securityStatus?.authorizedDevices ?? []).map((dev) => (
                      <div
                        key={dev.deviceId}
                        className="flex items-center justify-between gap-2 text-xs bg-[#0D131F] px-2.5 py-1.5 rounded"
                      >
                        <div className="min-w-0">
                          <span className="text-slate-100 font-medium">{dev.label}</span>{' '}
                          <span className="text-[10px] font-mono-tabular text-cyan-300">
                            ({dev.role} · FP {dev.fingerprint.slice(0, 8)})
                          </span>
                        </div>
                        {dev.deviceId !== deviceId && (
                          <button
                            type="button"
                            onClick={async () => {
                              await revokeLanDevice(lanAuthToken, deviceId, dev.deviceId);
                              await refreshSecurityAndCameras();
                              notify('ok', `Acceso revocado para ${dev.label}`);
                            }}
                            className="text-rose-300 hover:text-rose-200 text-[11px] underline shrink-0"
                          >
                            Revocar
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* IDS Blocked Attempts Log */}
                <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-2.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-semibold text-rose-300">
                      Conexiones Desconocidas Bloqueadas ({blockedCount})
                    </span>
                    {blockedCount > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await clearLanBlockedLogs(lanAuthToken, deviceId);
                          await refreshSecurityAndCameras();
                        }}
                        className="text-[10px] text-slate-400 hover:text-slate-200"
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                  {blockedCount === 0 ? (
                    <div className="text-[11px] text-slate-500">
                      0 intrusiones detectadas. Toda petición sin firma HMAC es rechazada.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1 max-h-24 overflow-y-auto text-[11px] font-mono-tabular">
                      {(securityStatus?.blockedAttempts ?? []).map((b) => (
                        <div key={b.id} className="text-rose-200">
                          {new Date(b.timestamp).toLocaleTimeString()} · {b.remoteAddr} ·{' '}
                          {b.reason}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right: Encrypted Local Device Vault (Keep all cameras on 1 device offline) */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-[#1B2538] pb-2">
              <h3 className="text-sm font-semibold text-cyan-300 flex items-center gap-2">
                <Cpu className="w-4 h-4" />
                Bóveda Cifrada en Dispositivo (AES-256-GCM Offline)
              </h3>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                {hasSavedVault
                  ? vaultUnlocked
                    ? 'Desbloqueada'
                    : 'Cifrada en disco'
                  : 'Sin bóveda aún'}
              </span>
            </div>

            <p className="text-xs text-slate-400">
              Guarda todas tus cámaras Yi IoT, contraseñas Wi-Fi locales, horarios e IP dentro de este dispositivo sin depender de internet ni servidores externos.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                value={vaultPin}
                onChange={(e) => setVaultPin(e.target.value)}
                placeholder="PIN Maestro de Bóveda (mín. 4 caracteres)"
                className="flex-1 min-w-[180px] bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded px-3 py-2 text-xs text-slate-100 outline-none"
              />
              {hasSavedVault && (
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => void handleUnlockVault()}
                  className="px-3 py-2 rounded bg-[#06090F] border border-cyan-500/60 text-cyan-200 text-xs font-semibold whitespace-nowrap"
                >
                  Cargar / Descifrar
                </button>
              )}
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => void handleSaveVaultLocally()}
                className="px-3 py-2 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold whitespace-nowrap"
              >
                Guardar Todas Aquí
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleExportEncryptedVault()}
                className="px-3 py-1.5 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-xs text-slate-200 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                Exportar Archivo Bóveda
              </button>
              <button
                type="button"
                onClick={() => vaultImportInputRef.current?.click()}
                className="px-3 py-1.5 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-xs text-slate-200 flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-400" />
                Importar Bóveda
              </button>
              <button
                type="button"
                onClick={() => void handleSaveVaultToDrive()}
                className="px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-400/60 text-xs text-emerald-200 flex items-center gap-1.5"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                Respaldar en Drive
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Main Surveillance Grid: Camera List (3 cols) + Live Optical/AI Stage (6 cols) + AI Alert Feed (3 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-0">
        {/* Left: Registered Cameras & Local WebRTC Node Controls */}
        <aside className="lg:col-span-3 bg-[#0D131F] border border-[#1B2538] rounded-lg p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-[#1B2538] pb-2">
            <span className="text-xs font-semibold text-slate-100">
              Cámaras Registradas ({cameras.length})
            </span>
            {isStreamingLocalNode ? (
              <button
                type="button"
                onClick={stopLocalWebRtcNode}
                className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
              >
                Detener Nodo
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartLocalWebRtcCameraNode()}
                className="px-2 py-1 rounded bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 text-[11px] font-semibold flex items-center gap-1"
              >
                <Camera className="w-3 h-3" />
                Transmitir Aquí
              </button>
            )}
          </div>

          {cameras.length === 0 ? (
            <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-4 text-center flex flex-col gap-2">
              <QrCode className="w-7 h-7 text-cyan-400 mx-auto" />
              <div className="text-xs font-medium text-slate-200">
                Sin cámaras registradas aún
              </div>
              <p className="text-[11px] text-slate-400">
                Resetea tu cámara Yi IoT y regístrala con QR rápido sin internet, conéctala por Bluetooth o activa este equipo como cámara LAN.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto">
              {cameras.map((cam) => {
                const isSel = selectedCamera?.id === cam.id;
                const sched = isCameraArmedBySchedule(cam);
                return (
                  <div
                    key={cam.id}
                    className={`rounded-md border p-2.5 flex flex-col gap-1.5 transition-colors ${
                      isSel
                        ? 'bg-cyan-500/10 border-cyan-400'
                        : 'bg-[#06090F] border-[#1B2538]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedCameraId(cam.id)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="text-xs font-semibold text-slate-100 truncate">
                          {cam.name}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-cyan-300 truncate">
                          {PROTOCOL_LABELS[cam.protocol]} · {cam.localIp}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCamera(cam.id)}
                        aria-label={`Eliminar ${cam.name}`}
                        className="p-1 text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-400">
                      <span className={sched.armed ? 'text-emerald-300' : 'text-amber-300'}>
                        <Clock className="w-3 h-3 inline mr-1" />
                        {SCHEDULE_LABELS[cam.scheduleMode]}
                      </span>
                      <button
                        type="button"
                        onClick={() => onLocateCameraIn3D(cam.id)}
                        className="text-cyan-300 hover:underline"
                      >
                        Ver en 3D
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Center: Live Camera Optical/AI Stage + Full Controls */}
        <section className="lg:col-span-6 bg-[#0D131F] border border-[#1B2538] rounded-lg flex flex-col overflow-hidden min-h-[380px]">
          <div className="px-3.5 py-2.5 border-b border-[#1B2538] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-100">
                {selectedCamera?.name || 'Monitor de Vigilancia LAN'}
              </span>
              <span
                className={`px-2 py-0.5 rounded font-mono-tabular text-[10px] ${
                  previewActive
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {previewActive ? 'EN VIVO' : 'EN ESPERA'}
              </span>
              {selectedCamera && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono-tabular text-[10px]">
                  {selectedCamera.aiEnabled ? 'IA ACTIVA' : 'IA PAUSA'}
                </span>
              )}
              {isRecording && (
                <span className="px-2 py-0.5 rounded bg-rose-950 border border-rose-500 text-rose-200 font-mono-tabular text-[10px] flex items-center gap-1">
                  <CircleDot className="w-3 h-3 text-rose-400" />
                  REC {recordSec}s
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!selectedCamera || isAnalyzingGemini}
                onClick={() => void handleRunGeminiAiAnalysis()}
                className="px-2.5 py-1.5 rounded bg-cyan-500/20 border border-cyan-400/70 hover:bg-cyan-500/30 disabled:opacity-50 text-cyan-200 text-xs font-semibold flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {isAnalyzingGemini ? 'Analizando...' : 'Analizar Escena con IA'}
              </button>
              {isRecording ? (
                <button
                  type="button"
                  onClick={stopCameraRecording}
                  className="px-2.5 py-1.5 rounded bg-rose-600 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <Square className="w-3 h-3" />
                  Detener
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startCameraRecording('manual')}
                  className="px-2.5 py-1.5 rounded bg-rose-500/20 border border-rose-500/60 text-rose-200 text-xs font-semibold flex items-center gap-1"
                >
                  <Video className="w-3.5 h-3.5" />
                  Grabar
                </button>
              )}
            </div>
          </div>

          <div
            ref={stageRef}
            className="relative flex-1 min-h-[240px] flex items-center justify-center bg-black overflow-hidden"
          >
            {selectedCamera?.streamUrl &&
            imgCorsMode === 'direct_fallback' &&
            !directImgFailed &&
            !/\.(mp4|webm|m3u8)(\?|$)/i.test(selectedCamera.streamUrl) ? (
              <img
                key={`${selectedCamera.id}-direct-${selectedCamera.streamUrl}`}
                src={selectedCamera.streamUrl}
                alt={selectedCamera.name}
                onLoad={() => setPreviewActive(true)}
                onError={() => {
                  setDirectImgFailed(true);
                  setPreviewActive(false);
                }}
                style={{ width: `${fittedSize.w}px`, height: `${fittedSize.h}px` }}
                className="object-contain block"
              />
            ) : (
              <canvas
                ref={canvasRef}
                style={{ width: `${fittedSize.w}px`, height: `${fittedSize.h}px` }}
                className="block"
                aria-label="Monitor de cámara de seguridad con filtros e IA"
              />
            )}
          </div>

          {selectedCamera && (
            <div className="border-t border-[#1B2538] px-3 py-2 bg-[#070B13] flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-slate-400 font-mono-tabular truncate">
                  {selectedCamera.streamUrl
                    ? selectedCamera.streamUrl
                    : `Sin stream HTTP directo (${selectedCamera.localIp})`}
                </span>
                {imgCorsMode === 'direct_fallback' && !directImgFailed && (
                  <span className="text-amber-300 font-mono-tabular shrink-0">
                    Modo directo sin CORS
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isProbingSelected || !selectedCamera.streamUrl}
                  onClick={async () => {
                    setIsProbingSelected(true);
                    const res = await probeCameraStreamFromBrowser(selectedCamera.streamUrl);
                    setIsProbingSelected(false);
                    notify(
                      res.status === 'online_verified'
                        ? 'ok'
                        : res.status === 'unreachable'
                          ? 'err'
                          : 'warn',
                      res.message
                    );
                  }}
                  className="px-2 py-1 rounded border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/10 disabled:opacity-40"
                >
                  {isProbingSelected ? 'Probando...' : 'Probar Conexión'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowStreamEditor((v) => !v)}
                  className="px-2 py-1 rounded border border-[#1B2538] text-slate-200 hover:border-cyan-400"
                >
                  {showStreamEditor ? 'Cerrar URL' : 'Editar URL'}
                </button>
              </div>
              {showStreamEditor && (
                <div className="w-full flex gap-2 pt-1">
                  <input
                    type="text"
                    value={editingStreamUrl}
                    onChange={(e) => setEditingStreamUrl(e.target.value)}
                    placeholder="http://192.168.1.100:8080/video o http://localhost:8888/cam/index.m3u8"
                    className="flex-1 bg-[#0D131F] border border-[#1B2538] rounded px-2.5 py-1 text-slate-100 font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = sanitizeCameraStreamUrl(editingStreamUrl);
                      const nextCams = cameras.map((c) =>
                        c.id === selectedCamera.id
                          ? { ...c, streamUrl: clean, status: clean ? ('online' as const) : c.status }
                          : c
                      );
                      onChangeCameras(nextCams, cameraSecrets);
                      setImgCorsMode('anonymous');
                      setDirectImgFailed(false);
                      setShowStreamEditor(false);
                      notify(
                        clean ? 'ok' : 'warn',
                        clean ? 'URL de cámara actualizada y reconectando...' : 'URL limpiada o inválida (usa http:// o https://).'
                      );
                    }}
                    className="px-3 py-1 rounded bg-cyan-500 text-slate-950 font-semibold"
                  >
                    Guardar
                  </button>
                </div>
              )}
            </div>
          )}

          {/* All current Optical Filters + Zoom + Low-light Gain */}
          <div className="border-t border-[#1B2538] p-3 flex flex-col gap-2.5 bg-[#0A0F1A]">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {OPTICAL_LENS_SPECS.map((spec) => (
                <button
                  key={spec.id}
                  type="button"
                  onClick={() => setLensMode(spec.id)}
                  className={`px-2.5 py-1.5 rounded text-xs font-medium border whitespace-nowrap shrink-0 ${
                    lensMode === spec.id
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                      : 'bg-[#0D131F] border-[#1B2538] text-slate-300'
                  }`}
                >
                  {spec.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <ZoomIn className="w-3.5 h-3.5 text-cyan-400" />
                  <input
                    type="range"
                    min={1}
                    max={6}
                    step={0.5}
                    value={zoom}
                    onChange={(e) => setZoom(Number(e.target.value))}
                    className="w-16 accent-cyan-400"
                  />
                  <span className="font-mono-tabular text-cyan-300">{zoom.toFixed(1)}x</span>
                </label>

                <label className="flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-amber-400" />
                  <input
                    type="range"
                    min={1}
                    max={4}
                    step={0.2}
                    value={lowLightGain}
                    onChange={(e) => setLowLightGain(Number(e.target.value))}
                    className="w-16 accent-amber-400"
                  />
                  <span className="font-mono-tabular text-amber-300">
                    {lowLightGain.toFixed(1)}x
                  </span>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAutoFilter((v) => !v)}
                  className={`px-2.5 py-1 rounded border text-xs ${
                    autoFilter
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-[#0D131F] border-[#1B2538] text-slate-300'
                  }`}
                >
                  Auto-Filtro {autoFilter ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => setMirrorFeed((v) => !v)}
                  className={`px-2.5 py-1 rounded border text-xs flex items-center gap-1 ${
                    mirrorFeed
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                      : 'bg-[#0D131F] border-[#1B2538] text-slate-300'
                  }`}
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                  Espejo
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Real-Time Camera AI Surveillance Feed (Offline Edge + Gemini Vision) */}
        <aside className="lg:col-span-3 bg-[#0D131F] border border-[#1B2538] rounded-lg p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-[#1B2538] pb-2">
            <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-emerald-400" />
              IA de Vigilancia (Local + Visión)
            </h3>
            {aiDetections.length > 0 && (
              <button
                type="button"
                onClick={() => setAiDetections([])}
                className="text-[11px] text-slate-400 hover:text-slate-200"
              >
                Limpiar
              </button>
            )}
          </div>

          {aiDetections.length === 0 ? (
            <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-4 text-center text-xs text-slate-400">
              IA local monitoreando sin necesidad de internet. Las alertas de personas, movimiento o infrarrojos aparecerán aquí en tiempo real.
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto">
              {aiDetections.map((det) => (
                <div
                  key={det.id}
                  className={`rounded-md border p-2.5 text-xs flex flex-col gap-1 ${
                    det.threatLevel === 'alerta'
                      ? 'bg-rose-950/40 border-rose-500/50'
                      : det.threatLevel === 'atencion'
                      ? 'bg-amber-950/40 border-amber-500/50'
                      : 'bg-[#06090F] border-[#1B2538]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`font-semibold text-[11px] ${
                        det.threatLevel === 'alerta'
                          ? 'text-rose-300'
                          : det.threatLevel === 'atencion'
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      {det.source === 'gemini_vision' ? 'IA Visión' : 'IA Local'} ·{' '}
                      {det.threatLevel.toUpperCase()}
                    </span>
                    <span className="text-[10px] font-mono-tabular text-slate-400">
                      {new Date(det.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-slate-200 text-[11px]">{det.summary}</p>
                  {det.entities.length > 0 && (
                    <div className="text-[10px] font-mono-tabular text-cyan-300">
                      {det.entities.join(' · ')}
                    </div>
                  )}
                  <div className="text-[10px] text-slate-400">{det.recommendedAction}</div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Yi IoT Reset & QR Quick Pairing Wizard Modal */}
      {showAddWizard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Registrar y programar cámara Yi IoT con QR rápido"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-[#0D131F] border border-cyan-500/50 rounded-lg p-5 flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#1B2538] pb-2.5">
              <div>
                <h3 className="text-sm font-semibold text-cyan-200 flex items-center gap-2">
                  <QrCode className="w-4 h-4" />
                  Registro de Cámara Yi IoT / Red Local (Paso {wizardStep}/3)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Mismo proceso que al resetear la cámara física — funciona sin internet.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddWizard(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {wizardStep === 1 && (
              <div className="flex flex-col gap-3 text-xs text-slate-200">
                <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3.5 flex flex-col gap-2">
                  <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                    <RotateCcw className="w-4 h-4" />
                    Paso 1: Resetear la Cámara Física
                  </div>
                  <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
                    <li>Conecta la cámara Yi IoT a la corriente (en tu red local LAN).</li>
                    <li>
                      Mantén presionado el botón físico <strong>RESET</strong> durante 5 segundos hasta oír el tono de reinicio.
                    </li>
                    <li>
                      Espera a que la luz parpadee en amarillo/naranja y diga{' '}
                      <span className="text-cyan-300">&ldquo;Waiting to connect&rdquo;</span>.
                    </li>
                  </ol>
                </div>

                <label className="flex items-center gap-2.5 bg-[#06090F] border border-[#1B2538] rounded p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wizResetDone}
                    onChange={(e) => setWizResetDone(e.target.checked)}
                    className="accent-cyan-400 w-4 h-4"
                  />
                  <span>Escuché el tono / la luz amarilla está parpadeando</span>
                </label>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={!wizResetDone}
                    onClick={() => setWizardStep(2)}
                    className="px-4 py-2 rounded bg-cyan-500 hover:bg-cyan-400 disabled:opacity-45 text-slate-950 font-semibold"
                  >
                    Siguiente: Red y Programación
                  </button>
                </div>
              </div>
            )}

            {wizardStep === 2 && (
              <div className="flex flex-col gap-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1 text-slate-300">
                    <span>Nombre de la cámara</span>
                    <input
                      type="text"
                      value={wizName}
                      onChange={(e) => setWizName(e.target.value)}
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-slate-300">
                    <span>Protocolo / Conexión</span>
                    <select
                      value={wizProtocol}
                      onChange={(e) =>
                        setWizProtocol(e.target.value as SecurityCameraProtocol)
                      }
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-slate-100"
                    >
                      <option value="yi_iot_lan">Yi IoT Red Local (LAN)</option>
                      <option value="mjpeg_http">HTTP / MJPEG Local</option>
                      <option value="rtsp_lan_gateway">RTSP / Gateway LAN</option>
                      <option value="webrtc_peer">Nodo WebRTC Local</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1 text-slate-300">
                    <span>Red Wi-Fi Local (SSID sin internet)</span>
                    <input
                      type="text"
                      value={wizSsid}
                      onChange={(e) => setWizSsid(e.target.value)}
                      placeholder="MiRouterLocal_2.4G"
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-slate-300">
                    <span>Contraseña Wi-Fi (cifrada en bóveda)</span>
                    <input
                      type="password"
                      value={wizWifiPass}
                      onChange={(e) => setWizWifiPass(e.target.value)}
                      placeholder="••••••••"
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-slate-100"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <label className="flex flex-col gap-1 text-slate-300">
                    <span>IP Local Cámara</span>
                    <input
                      type="text"
                      value={wizLocalIp}
                      onChange={(e) => setWizLocalIp(e.target.value)}
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 font-mono-tabular text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-slate-300">
                    <span>Puerto</span>
                    <input
                      type="number"
                      value={wizPort}
                      onChange={(e) => setWizPort(Number(e.target.value))}
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 font-mono-tabular text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-slate-300 col-span-2 sm:col-span-1">
                    <span>Locación 3D</span>
                    <select
                      value={wizLocationId}
                      onChange={(e) => setWizLocationId(e.target.value)}
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-slate-100"
                    >
                      <option value="">Área General</option>
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="flex flex-col gap-1 text-slate-300">
                  <span>URL de Stream LAN opcional (http://...)</span>
                  <input
                    type="url"
                    value={wizStreamUrl}
                    onChange={(e) => setWizStreamUrl(e.target.value)}
                    placeholder="http://192.168.1.120:8080/video"
                    className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 font-mono-tabular text-slate-100"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1 text-slate-300">
                    <span>Programación de Vigilancia</span>
                    <select
                      value={wizSchedule}
                      onChange={(e) =>
                        setWizSchedule(e.target.value as CameraScheduleMode)
                      }
                      className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-slate-100"
                    >
                      <option value="24_7">24/7 Continuo</option>
                      <option value="nocturno">Nocturno (20:00–07:00)</option>
                      <option value="solo_movimiento">Solo Movimiento / IR</option>
                      <option value="horario_personalizado">Horario Personalizado</option>
                    </select>
                  </label>
                  {wizSchedule === 'horario_personalizado' ? (
                    <div className="flex items-end gap-2">
                      <label className="flex flex-col gap-1 text-slate-300 flex-1">
                        <span>Inicio (h)</span>
                        <input
                          type="number"
                          min={0}
                          max={23}
                          value={wizStartHour}
                          onChange={(e) => setWizStartHour(Number(e.target.value))}
                          className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-slate-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-slate-300 flex-1">
                        <span>Fin (h)</span>
                        <input
                          type="number"
                          min={0}
                          max={23}
                          value={wizEndHour}
                          onChange={(e) => setWizEndHour(Number(e.target.value))}
                          className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-slate-100"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5">
                      <label className="flex flex-col gap-1 text-slate-300">
                        <span>X (m)</span>
                        <input
                          type="number"
                          step={0.5}
                          value={wizPosX}
                          onChange={(e) => setWizPosX(Number(e.target.value))}
                          className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-slate-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-slate-300">
                        <span>Alt Y</span>
                        <input
                          type="number"
                          step={0.2}
                          value={wizPosY}
                          onChange={(e) => setWizPosY(Number(e.target.value))}
                          className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-slate-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-slate-300">
                        <span>Z (m)</span>
                        <input
                          type="number"
                          step={0.5}
                          value={wizPosZ}
                          onChange={(e) => setWizPosZ(Number(e.target.value))}
                          className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-slate-100"
                        />
                      </label>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-slate-200">
                  <label className="flex items-center gap-2 bg-[#06090F] border border-[#1B2538] rounded p-2">
                    <input
                      type="checkbox"
                      checked={wizAiEnabled}
                      onChange={(e) => setWizAiEnabled(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>IA en cámara activa</span>
                  </label>
                  <label className="flex items-center gap-2 bg-[#06090F] border border-[#1B2538] rounded p-2">
                    <input
                      type="checkbox"
                      checked={wizAutoRec}
                      onChange={(e) => setWizAutoRec(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>Auto-grabar alerta</span>
                  </label>
                </div>

                <div className="flex justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setWizardStep(1)}
                    className="px-3 py-2 rounded border border-[#1B2538] text-slate-300"
                  >
                    Atrás
                  </button>
                  <button
                    type="button"
                    onClick={() => setWizardStep(3)}
                    className="px-4 py-2 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold"
                  >
                    Generar QR de Vinculación
                  </button>
                </div>
              </div>
            )}

            {wizardStep === 3 && (
              <div className="flex flex-col items-center gap-3 text-xs text-center">
                <p className="text-slate-300">
                  Coloca este código QR frente al lente de la cámara resetada a 15–25 cm hasta escuchar{' '}
                  <strong className="text-emerald-300">&ldquo;QR code scan successful&rdquo;</strong>.
                </p>

                {wizQrDataUrl && (
                  <div className="bg-white p-3 rounded-lg">
                    <img
                      src={wizQrDataUrl}
                      alt="Código QR rápido de vinculación para cámara Yi IoT"
                      className="w-56 h-56"
                    />
                  </div>
                )}

                <div className="text-[11px] font-mono-tabular text-cyan-300">
                  Token de vinculación LAN: {wizBindToken} · SSID: {wizSsid || 'RedLocal-LAN'}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2 w-full pt-1">
                  <button
                    type="button"
                    onClick={() => setWizardStep(2)}
                    className="px-3 py-2 rounded border border-[#1B2538] text-slate-300"
                  >
                    Editar Datos
                  </button>
                  <button
                    type="button"
                    onClick={() => sonarAudioEngine.triggerChirp('audible')}
                    className="px-3 py-2 rounded bg-[#06090F] border border-[#1B2538] text-cyan-200 flex items-center gap-1"
                  >
                    <Radio className="w-3.5 h-3.5" />
                    Tono Acústico
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCompleteAddCamera()}
                    className="px-4 py-2 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Confirmar Vinculación
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Live QR Scanner / Ticket Join Modal */}
      {showQrScanner && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Escanear código QR de cámara o equipo autorizado"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#0D131F] border border-cyan-500/50 rounded-lg p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-[#1B2538] pb-2">
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <ScanLine className="w-4 h-4 text-cyan-400" />
                Escanear QR (Cámara o Equipo LAN)
              </h3>
              <button
                type="button"
                onClick={() => setShowQrScanner(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <video
              ref={qrVideoRef}
              playsInline
              muted
              className="w-full h-48 object-cover rounded bg-black border border-[#1B2538]"
            />

            {qrScanStatus && (
              <div className="text-[11px] text-amber-200 bg-amber-950/50 border border-amber-500/40 rounded px-2.5 py-1.5">
                {qrScanStatus}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <textarea
                rows={2}
                value={manualQrInput}
                onChange={(e) => setManualQrInput(e.target.value)}
                placeholder="Pega aquí el contenido del QR o enlace de cámara LAN..."
                className="bg-[#06090F] border border-[#1B2538] rounded p-2 text-xs font-mono-tabular text-slate-100 outline-none"
              />
              <button
                type="button"
                onClick={() => void handleRedeemScannedQrText(manualQrInput)}
                className="px-4 py-2 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold"
              >
                Procesar Código QR
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
