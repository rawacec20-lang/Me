import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Camera,
  CircleDot,
  Crosshair,
  Eye,
  FlipHorizontal2,
  GitCompare,
  Radio,
  Sliders,
  Square,
  SwitchCamera,
  Thermometer,
  Upload,
  Video,
  Volume2,
  ZoomIn,
} from 'lucide-react';
import {
  applyOpticalAdjustmentsToImageData,
  applyOpticalFilterToImageData,
  compareOpticalFrames,
  computeImageHistogram,
  DEFAULT_OPTICAL_ADJUSTMENTS,
  detectIrHotspots,
  detectOpticalMotion,
  extractCameraStructureRays,
  measureMeanLuminance,
  OPTICAL_LENS_SPECS,
  selectAutoFilter,
  type ImageHistogramStats,
  type OpticalAdjustments,
  type OpticalComparisonMetrics,
} from '../engine/opticalFilters';
import type { OpticalCaptureRecord } from '../engine/experimentDb';
import {
  parseExternalThermalMatrixPayload,
  renderRadiometricThermalRgba,
  type ExternalThermalFrame,
} from '../engine/thermalExternal';
import { projectWorldToCamera2D } from '../engine/trilateration';
import type {
  IrHotspot,
  OpticalLensMode,
  OpticalMotionCluster,
  OpticalStructureRay,
  PhotoScanSlot,
  RecordedClip,
  SpatialWorldState,
} from '../engine/types';
import type { RoomShapeKind } from '../engine/sceneStore';

export type OpticalSuiteModule =
  | 'rgb'
  | 'low_light'
  | 'nir'
  | 'thermal_external'
  | 'analysis'
  | 'comparison';

interface OpticalCameraViewProps {
  worldRef: React.MutableRefObject<SpatialWorldState>;
  lensMode: OpticalLensMode;
  onChangeLensMode: (mode: OpticalLensMode) => void;
  autoFilterEnabled: boolean;
  onToggleAutoFilter: () => void;
  autoRecordOnEvents: boolean;
  onToggleAutoRecordOnEvents: () => void;
  onClipSaved: (clip: RecordedClip) => void;
  onSaveOpticalCapture?: (capture: OpticalCaptureRecord) => void;
  onExternalThermalModelChange?: (model: string | null) => void;
  onOpticalDetections: (
    hotspots: IrHotspot[],
    motionClusters: OpticalMotionCluster[],
    fovDeg: number,
    pitchDeg: number
  ) => void;
  onScanStructureToMap?: (
    rays: OpticalStructureRay[],
    fovDeg: number,
    createWall: boolean
  ) => void;
  pendingAutoRecordTrigger: string | null;
  onClearPendingAutoRecord: () => void;
  activeSceneName?: string;
  onCapturePlacePhoto?: (payload: {
    slot: PhotoScanSlot;
    dataUrl: string;
    width: number;
    height: number;
  }) => void;
  onGenerateRoomFromCamera?: (payload: {
    name: string;
    shape: RoomShapeKind;
    samples: Array<{ headingDeg: number; distanceMeters: number }>;
    createNewScene: boolean;
    capturedDataUrl?: string;
    slot: PhotoScanSlot;
  }) => void;
  onResetScene?: () => void;
}

export function OpticalCameraView({
  worldRef,
  lensMode,
  onChangeLensMode,
  autoFilterEnabled,
  onToggleAutoFilter,
  autoRecordOnEvents,
  onToggleAutoRecordOnEvents,
  onClipSaved,
  onSaveOpticalCapture,
  onExternalThermalModelChange,
  onOpticalDetections,
  onScanStructureToMap,
  pendingAutoRecordTrigger,
  onClearPendingAutoRecord,
  activeSceneName,
  onCapturePlacePhoto,
  onGenerateRoomFromCamera,
  onResetScene,
}: OpticalCameraViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordStartTimeRef = useRef<number>(0);
  const recordTriggerRef = useRef<string>('manual');

  const [activeModule, setActiveModule] = useState<OpticalSuiteModule>('rgb');
  const [cameraSourceMode, setCameraSourceMode] = useState<'standby' | 'hardware'>('standby');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [availableCameras, setAvailableCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [mirrorFeed, setMirrorFeed] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1.0);
  const [lowLightGain, setLowLightGain] = useState<number>(1.8);
  const [exposureEv, setExposureEv] = useState<number>(0);
  const [scanPlaceName, setScanPlaceName] = useState<string>('Cuarto Escaneado');
  const [scanShape, setScanShape] = useState<RoomShapeKind>('polygon');
  const [scanPhotoSlot, setScanPhotoSlot] = useState<PhotoScanSlot>('north');
  const [scanCornerHeading, setScanCornerHeading] = useState<number>(0);
  const [scanCornerDist, setScanCornerDist] = useState<number>(4.0);
  const [scanCorners, setScanCorners] = useState<
    Array<{ headingDeg: number; distanceMeters: number }>
  >([]);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [scanCreateNewScene, setScanCreateNewScene] = useState<boolean>(true);
  const [contrast, setContrast] = useState<number>(1.0);
  const [sharpenAmount, setSharpenAmount] = useState<number>(0);
  const [denoiseAmount, setDenoiseAmount] = useState<number>(0);
  const [histogramStats, setHistogramStats] = useState<ImageHistogramStats | null>(null);
  const [externalThermalFrame, setExternalThermalFrame] = useState<ExternalThermalFrame | null>(null);
  const [thermalError, setThermalError] = useState<string | null>(null);
  const [snapshotA, setSnapshotA] = useState<{
    dataUrl: string;
    rgba: Uint8ClampedArray;
    w: number;
    h: number;
    capturedAt: number;
  } | null>(null);
  const [snapshotB, setSnapshotB] = useState<{
    dataUrl: string;
    rgba: Uint8ClampedArray;
    w: number;
    h: number;
    capturedAt: number;
  } | null>(null);
  const [comparisonResult, setComparisonResult] = useState<OpticalComparisonMetrics | null>(null);
  const [comparisonDiffUrl, setComparisonDiffUrl] = useState<string | null>(null);
  const thermalFileInputRef = useRef<HTMLInputElement | null>(null);
  const imageUploadRef = useRef<HTMLInputElement | null>(null);
  const [showArOverlay, setShowArOverlay] = useState<boolean>(true);
  const [rigYawOffset, setRigYawOffset] = useState<number>(0);
  const [rigPitchOffset, setRigPitchOffset] = useState<number>(0);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState<number>(0);
  const [meanLuxLabel, setMeanLuxLabel] = useState<number>(0);
  const [irCount, setIrCount] = useState<number>(0);
  const [motionCount, setMotionCount] = useState<number>(0);
  const [nativeResLabel, setNativeResLabel] = useState<string>('Standby');
  const [sourceAspect, setSourceAspect] = useState<number>(16 / 9);
  const [fittedCssSize, setFittedCssSize] = useState<{ w: number; h: number }>({
    w: 960,
    h: 540,
  });

  const [scanMapActive, setScanMapActive] = useState<boolean>(false);
  const [scanFlashMessage, setScanFlashMessage] = useState<string | null>(null);
  const [needsIosGyroPerm] = useState<boolean>(
    () =>
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> })
        .requestPermission === 'function'
  );

  const lensModeRef = useRef(lensMode);
  const autoFilterRef = useRef(autoFilterEnabled);
  const zoomRef = useRef(zoom);
  const gainRef = useRef(lowLightGain);
  const adjustmentsRef = useRef<OpticalAdjustments>(DEFAULT_OPTICAL_ADJUSTMENTS);
  const showArRef = useRef(showArOverlay);
  const yawOffsetRef = useRef(rigYawOffset);
  const pitchOffsetRef = useRef(rigPitchOffset);
  const cameraSourceRef = useRef(cameraSourceMode);
  const mirrorRef = useRef(mirrorFeed);
  const scanMapRef = useRef(scanMapActive);
  const latestRaysRef = useRef<OpticalStructureRay[]>([]);

  lensModeRef.current = lensMode;
  autoFilterRef.current = autoFilterEnabled;
  zoomRef.current = zoom;
  gainRef.current = lowLightGain;
  adjustmentsRef.current = {
    exposureEv,
    contrast,
    gain: lowLightGain,
    sharpenAmount,
    denoiseAmount,
  };
  showArRef.current = showArOverlay;
  yawOffsetRef.current = rigYawOffset;
  pitchOffsetRef.current = rigPitchOffset;
  cameraSourceRef.current = cameraSourceMode;
  mirrorRef.current = mirrorFeed;
  scanMapRef.current = scanMapActive;

  const onDetectionsRef = useRef(onOpticalDetections);
  const onChangeLensRef = useRef(onChangeLensMode);
  const onScanStructureRef = useRef(onScanStructureToMap);
  onDetectionsRef.current = onOpticalDetections;
  onChangeLensRef.current = onChangeLensMode;
  onScanStructureRef.current = onScanStructureToMap;

  // Keep CSS canvas dimensions locked to exact 1:1 source aspect ratio inside stageRef (0% stretch/squish)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const updateFittedSize = () => {
      const sw = stage.clientWidth;
      const sh = stage.clientHeight;
      if (sw <= 0 || sh <= 0) return;
      const stageAspect = sw / sh;
      if (stageAspect > sourceAspect) {
        const h = sh;
        const w = Math.max(1, Math.round(sh * sourceAspect));
        setFittedCssSize({ w, h });
      } else {
        const w = sw;
        const h = Math.max(1, Math.round(sw / sourceAspect));
        setFittedCssSize({ w, h });
      }
    };

    updateFittedSize();
    const ro = new ResizeObserver(updateFittedSize);
    ro.observe(stage);
    window.addEventListener('orientationchange', updateFittedSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', updateFittedSize);
    };
  }, [sourceAspect]);

  const stopHardwareCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraSourceMode('standby');
    setNativeResLabel('Standby');
  }, []);

  const startHardwareCamera = useCallback(
    async (deviceId?: string, facing: 'environment' | 'user' = 'environment') => {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Este navegador no expone navigator.mediaDevices.getUserMedia.');
        return;
      }
      try {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
        }
        const videoConstraints: MediaTrackConstraints = deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: true,
          });
        } catch {
          try {
            // Retry video-only if microphone permission was denied or unavailable
            stream = await navigator.mediaDevices.getUserMedia({
              video: videoConstraints,
              audio: false,
            });
          } catch {
            // Final fallback for iPadOS / iOS lenses rejecting 1080p ideal constraints
            stream = await navigator.mediaDevices.getUserMedia({
              video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: facing },
              audio: false,
            });
          }
        }

        streamRef.current = stream;
        const vTrack = stream.getVideoTracks()[0];
        if (vTrack) {
          const settings = vTrack.getSettings();
          if (settings.width && settings.height) {
            setSourceAspect(settings.width / settings.height);
            setNativeResLabel(`${settings.width}×${settings.height}`);
          }
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0) {
            setSourceAspect(videoRef.current.videoWidth / videoRef.current.videoHeight);
            setNativeResLabel(
              `${videoRef.current.videoWidth}×${videoRef.current.videoHeight}`
            );
          }
        }
        setCameraSourceMode('hardware');

        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        setAvailableCameras(videoInputs);
      } catch (err) {
        setCameraError(
          err instanceof Error
            ? `No se pudo abrir la cámara (${err.message}).`
            : 'Permiso de cámara no concedido.'
        );
        setCameraSourceMode('standby');
      }
    },
    []
  );

  // Clean up camera & recorder on unmount
  useEffect(() => {
    return () => {
      stopHardwareCamera();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, [stopHardwareCamera]);

  // Real-time Gyroscope / DeviceOrientation binding for AR on iPad/Android
  useEffect(() => {
    const handler = (e: DeviceOrientationEvent) => {
      if (typeof e.alpha === 'number' && typeof e.beta === 'number') {
        setRigYawOffset(Number(((e.alpha % 360) - 180).toFixed(1)));
        setRigPitchOffset(Number(Math.max(-45, Math.min(45, e.beta - 90)).toFixed(1)));
      }
    };
    window.addEventListener('deviceorientation', handler);
    return () => window.removeEventListener('deviceorientation', handler);
  }, []);

  // Recording timer
  useEffect(() => {
    if (!isRecording) {
      setRecordElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setRecordElapsedSec(Math.round((Date.now() - recordStartTimeRef.current) / 1000));
    }, 500);
    return () => clearInterval(id);
  }, [isRecording]);

  const startRecording = useCallback(
    (trigger: string = 'manual') => {
      const canvas = canvasRef.current;
      if (!canvas || isRecording) return;
      if (typeof MediaRecorder === 'undefined') {
        setCameraError('MediaRecorder no soportado en este navegador.');
        return;
      }

      try {
        const canvasStream = canvas.captureStream(24);
        if (streamRef.current) {
          streamRef.current.getAudioTracks().forEach((track) => {
            canvasStream.addTrack(track);
          });
        }

        const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9'
          : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : MediaRecorder.isTypeSupported('video/mp4;codecs=avc1')
          ? 'video/mp4;codecs=avc1'
          : MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : '';

        const recorder = preferredMime
          ? new MediaRecorder(canvasStream, { mimeType: preferredMime })
          : new MediaRecorder(canvasStream);

        recordedChunksRef.current = [];
        recordStartTimeRef.current = Date.now();
        recordTriggerRef.current = trigger;

        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          const mime = recorder.mimeType || 'video/webm';
          const blob = new Blob(recordedChunksRef.current, { type: mime });
          const url = URL.createObjectURL(blob);
          const durationSec = Math.max(
            1,
            Math.round((Date.now() - recordStartTimeRef.current) / 1000)
          );
          const trig = recordTriggerRef.current;
          onClipSaved({
            id: `clip-${Date.now()}`,
            title:
              trig === 'manual'
                ? `Captura Óptica (${lensModeRef.current})`
                : `Auto-Evento: ${trig}`,
            triggerKind: trig === 'manual' ? 'manual' : 'ir_hotspot_detected',
            lensMode: lensModeRef.current,
            createdAt: Date.now(),
            durationSec,
            sizeBytes: blob.size,
            url,
            mimeType: mime,
            summary: `Zoom ${zoomRef.current.toFixed(1)}x · Filtro ${lensModeRef.current}`,
          });
          setIsRecording(false);
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setIsRecording(true);
      } catch (err) {
        setCameraError(
          err instanceof Error ? err.message : 'No se pudo iniciar la grabación.'
        );
      }
    },
    [isRecording, onClipSaved]
  );

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  // Respond to automatic event-triggered recording requests
  useEffect(() => {
    if (!pendingAutoRecordTrigger || !autoRecordOnEvents || isRecording) return;
    startRecording(pendingAutoRecordTrigger);
    onClearPendingAutoRecord();
    const timer = window.setTimeout(() => {
      stopRecording();
    }, 6000);
    return () => clearTimeout(timer);
  }, [
    pendingAutoRecordTrigger,
    autoRecordOnEvents,
    isRecording,
    startRecording,
    stopRecording,
    onClearPendingAutoRecord,
  ]);

  // Main Optical Processing Loop (Distortion-free 1:1 Aspect Ratio + Real IR & Motion Detection)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const offscreen = document.createElement('canvas');
    offscreen.width = 480;
    offscreen.height = 270;
    const offCtx = offscreen.getContext('2d', { willReadFrequently: true })!;

    let rafId = 0;
    let frameCounter = 0;
    let active = true;
    let lastAspectReported = 16 / 9;
    let prevLumaBuffer: Uint8Array | null = null;
    let cachedHotspots: IrHotspot[] = [];
    let cachedMotion: OpticalMotionCluster[] = [];

    const drawStandbyReticle = (w: number, h: number) => {
      ctx.fillStyle = '#070B13';
      ctx.fillRect(0, 0, w, h);

      // Calibration metric grid (zero distortion squares)
      ctx.strokeStyle = 'rgba(27, 37, 56, 0.75)';
      ctx.lineWidth = 1;
      const step = 48;
      for (let x = (w % step) / 2; x < w; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = (h % step) / 2; y < h; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Center optical crosshair circle
      const cx = w / 2;
      const cy = h / 2;
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 76, cy);
      ctx.lineTo(cx - 18, cy);
      ctx.moveTo(cx + 18, cy);
      ctx.lineTo(cx + 76, cy);
      ctx.moveTo(cx, cy - 76);
      ctx.lineTo(cx, cy - 18);
      ctx.moveTo(cx, cy + 18);
      ctx.lineTo(cx, cy + 76);
      ctx.stroke();
    };

    const renderFrame = () => {
      if (!active) return;
      frameCounter += 1;
      const world = worldRef.current;
      const z = zoomRef.current;
      const video = videoRef.current;
      const hasLiveVideo =
        cameraSourceRef.current === 'hardware' &&
        !!video &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0;

      if (hasLiveVideo && video) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const aspect = vw / vh;

        if (Math.abs(aspect - lastAspectReported) > 0.01) {
          lastAspectReported = aspect;
          setSourceAspect(aspect);
          setNativeResLabel(`${vw}×${vh}`);
          prevLumaBuffer = null;
        }

        // Compute exact aspect-locked processing and display sizes (zero stretch!)
        const procLong = 480;
        const procW = vw >= vh ? procLong : Math.max(120, Math.round(procLong * aspect));
        const procH = vw >= vh ? Math.max(120, Math.round(procLong / aspect)) : procLong;
        if (offscreen.width !== procW || offscreen.height !== procH) {
          offscreen.width = procW;
          offscreen.height = procH;
        }

        const dispLong = Math.min(1280, Math.max(vw, vh, 960));
        const dispW = vw >= vh ? dispLong : Math.round(dispLong * aspect);
        const dispH = vw >= vh ? Math.round(dispLong / aspect) : dispLong;
        if (canvas.width !== dispW || canvas.height !== dispH) {
          canvas.width = dispW;
          canvas.height = dispH;
        }

        const srcW = vw / z;
        const srcH = vh / z;
        const sx = (vw - srcW) * 0.5;
        const sy = (vh - srcH) * 0.5;

        offCtx.save();
        offCtx.clearRect(0, 0, procW, procH);
        if (mirrorRef.current) {
          offCtx.translate(procW, 0);
          offCtx.scale(-1, 1);
        }
        offCtx.drawImage(video, sx, sy, srcW, srcH, 0, 0, procW, procH);
        offCtx.restore();

        const imgData = offCtx.getImageData(0, 0, procW, procH);
        const meanLum = measureMeanLuminance(imgData.data, 20);
        const hotspots = detectIrHotspots(imgData.data, procW, procH);
        cachedHotspots = hotspots;

        // Real frame-to-frame optical motion detection every 4 frames
        if (frameCounter % 4 === 0) {
          const motionRes = detectOpticalMotion(prevLumaBuffer, imgData.data, procW, procH);
          prevLumaBuffer = motionRes.lumaBuffer;
          cachedMotion = motionRes.clusters;
        }

        let activeMode = lensModeRef.current;
        if (autoFilterRef.current && frameCounter % 15 === 0) {
          const suggested = selectAutoFilter(meanLum, hotspots.length, 'normal');
          if (suggested !== activeMode) {
            activeMode = suggested;
            onChangeLensRef.current(suggested);
          }
        }

        applyOpticalAdjustmentsToImageData(
          imgData.data,
          procW,
          procH,
          adjustmentsRef.current
        );
        applyOpticalFilterToImageData(
          imgData.data,
          procW,
          procH,
          activeMode,
          gainRef.current
        );
        offCtx.putImageData(imgData, 0, 0);

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(offscreen, 0, 0, canvas.width, canvas.height);

        // Real IR Hotspot Reticles
        for (const hs of cachedHotspots) {
          const hx = hs.x * canvas.width;
          const hy = hs.y * canvas.height;
          const hr = hs.radius * canvas.width;

          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(hx, hy, hr, 0, Math.PI * 2);
          ctx.stroke();

          const lblX = Math.max(8, Math.min(canvas.width - 160, hx + hr + 6));
          const lblY = Math.max(16, Math.min(canvas.height - 28, hy - 14));
          ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
          ctx.fillRect(lblX, lblY, 152, 24);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
          ctx.strokeRect(lblX, lblY, 152, 24);
          ctx.fillStyle = '#FCA5A5';
          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.fillText(`IR ${hs.wavelengthEst} · ${hs.intensity}%`, lblX + 6, lblY + 16);
        }

        // Real Optical Motion Boxes
        for (const mc of cachedMotion) {
          const mx = mc.x * canvas.width;
          const my = mc.y * canvas.height;
          const mw = Math.max(48, Math.min(180, canvas.width * 0.16));
          const mh = mw * 1.15;
          ctx.strokeStyle = '#10B981';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 4]);
          ctx.strokeRect(mx - mw / 2, my - mh / 2, mw, mh);
          ctx.setLineDash([]);
        }

        const fov = Math.max(18, 60 / z);
        if (frameCounter % 6 === 0) {
          const rays = extractCameraStructureRays(imgData.data, procW, procH);
          latestRaysRef.current = rays;
          if (scanMapRef.current && rays.length > 0) {
            onScanStructureRef.current?.(rays, fov, frameCounter % 18 === 0);
          }
        }
        if (frameCounter % 8 === 0) {
          setMeanLuxLabel(Math.round(meanLum));
          setIrCount(cachedHotspots.length);
          setMotionCount(cachedMotion.length);
          setHistogramStats(computeImageHistogram(imgData.data, 6));
          onDetectionsRef.current(
            cachedHotspots,
            cachedMotion,
            fov,
            pitchOffsetRef.current
          );
        }
      } else {
        // Standby calibrated canvas matching 16:9 cleanly without distortion
        if (canvas.width !== 960 || canvas.height !== 540) {
          canvas.width = 960;
          canvas.height = 540;
        }
        drawStandbyReticle(canvas.width, canvas.height);
        if (frameCounter % 15 === 0) {
          setMeanLuxLabel(0);
          setIrCount(0);
          setMotionCount(0);
        }
      }

      // Draw AR 3D-to-2D Spatial Overlay from REAL world targets/emitters
      if (showArRef.current) {
        const fov = Math.max(18, 60 / z);
        const yaw = world.sensorRigYawDeg + yawOffsetRef.current;
        const pitch = pitchOffsetRef.current;

        for (const hum of world.humans) {
          const chestPos = {
            x: hum.position.x,
            y: hum.heightMeters * 0.62,
            z: hum.position.z,
          };
          const proj = projectWorldToCamera2D(
            chestPos,
            world.sensorRigPos,
            yaw,
            pitch,
            fov,
            canvas.width,
            canvas.height
          );
          if (!proj.inView) continue;

          const boxH = Math.max(42, Math.min(220, 260 / Math.max(1.2, proj.distanceMeters)));
          const boxW = boxH * 0.48;

          ctx.strokeStyle = hum.behindWall ? '#10B981' : '#22D3EE';
          ctx.lineWidth = 1.8;
          ctx.setLineDash(hum.behindWall ? [6, 4] : []);
          ctx.strokeRect(
            proj.screenX - boxW / 2,
            proj.screenY - boxH / 2,
            boxW,
            boxH
          );
          ctx.setLineDash([]);

          const labelX = Math.max(8, Math.min(canvas.width - 176, proj.screenX - boxW / 2));
          const labelY = Math.max(24, proj.screenY - boxH / 2 - 22);
          ctx.fillStyle = 'rgba(6, 9, 15, 0.88)';
          ctx.fillRect(labelX, labelY, 168, 20);
          ctx.fillStyle = '#6EE7B7';
          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.fillText(
            `${hum.label.slice(0, 14)} · ${proj.distanceMeters.toFixed(1)}m`,
            labelX + 5,
            labelY + 14
          );
        }

        for (const em of world.emitters) {
          if (em.status === 'lost') continue;
          const proj = projectWorldToCamera2D(
            em.estimatedPosition,
            world.sensorRigPos,
            yaw,
            pitch,
            fov,
            canvas.width,
            canvas.height
          );
          if (!proj.inView) continue;

          const col = em.isHiddenRisk
            ? '#EF4444'
            : em.kind === 'emf_source'
            ? '#F59E0B'
            : '#38BDF8';
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(proj.screenX, proj.screenY - 14);
          ctx.lineTo(proj.screenX + 14, proj.screenY);
          ctx.lineTo(proj.screenX, proj.screenY + 14);
          ctx.lineTo(proj.screenX - 14, proj.screenY);
          ctx.closePath();
          ctx.stroke();

          const emLabelX = Math.max(8, Math.min(canvas.width - 196, proj.screenX + 16));
          const emLabelY = Math.max(12, Math.min(canvas.height - 28, proj.screenY - 12));
          ctx.fillStyle = 'rgba(6, 9, 15, 0.88)';
          ctx.fillRect(emLabelX, emLabelY, 188, 24);
          ctx.fillStyle = '#F8FAFC';
          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.fillText(
            `${em.name.slice(0, 16)} · ${proj.distanceMeters.toFixed(1)}m`,
            emLabelX + 6,
            emLabelY + 16
          );
        }

        for (const item of world.definedItems) {
          const proj = projectWorldToCamera2D(
            item.position,
            world.sensorRigPos,
            yaw,
            pitch,
            fov,
            canvas.width,
            canvas.height
          );
          if (!proj.inView) continue;

          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 1.8;
          ctx.strokeRect(proj.screenX - 10, proj.screenY - 10, 20, 20);
          ctx.fillStyle = 'rgba(6, 9, 15, 0.90)';
          ctx.fillRect(proj.screenX + 14, proj.screenY - 12, 168, 22);
          ctx.fillStyle = '#BAE6FD';
          ctx.font = '600 11px "JetBrains Mono", monospace';
          ctx.fillText(
            `${item.name.slice(0, 15)} · ${proj.distanceMeters.toFixed(1)}m`,
            proj.screenX + 20,
            proj.screenY + 3
          );
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [worldRef]);

  return (
    <div
      data-testid="optical-camera-view"
      className="w-full h-full flex flex-col bg-[#06090F] overflow-hidden"
    >
      {/* Hidden video element backing WebRTC camera stream */}
      <video ref={videoRef} playsInline muted className="hidden" />

      {/* Optical Stage (Aspect-ratio locked container preventing camera stretching/squishing) */}
      <div
        ref={stageRef}
        className="relative flex-1 min-h-0 flex items-center justify-center bg-black overflow-hidden"
      >
        <canvas
          ref={canvasRef}
          style={{
            width: `${fittedCssSize.w}px`,
            height: `${fittedCssSize.h}px`,
          }}
          className="block"
          aria-label="Visor óptico sin distorsión con detección IR y movimiento real"
        />

        {cameraSourceMode === 'standby' && (
          <div className="pointer-events-none absolute inset-x-4 bottom-4 sm:bottom-6 flex flex-col items-center text-center gap-1">
            <div className="bg-[#0A0F1A]/92 border border-[#1B2538] rounded-md px-3.5 py-2 text-xs text-slate-200 max-w-md">
              Visor óptico en espera (sin señal simulada). Pulsa{' '}
              <span className="text-cyan-300 font-semibold">Activar Cámara Real</span>{' '}
              para capturar video 1:1 sin distorsión y detectar IR/movimiento.
            </div>
          </div>
        )}

        {/* Top telemetry strip */}
        <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="bg-[#0A0F1A]/90 border border-[#1B2538] rounded-md px-3 py-1.5 text-xs font-mono-tabular flex flex-wrap items-center gap-2.5 pointer-events-auto">
            <span className={cameraSourceMode === 'hardware' ? 'text-emerald-300' : 'text-slate-400'}>
              {cameraSourceMode === 'hardware' ? `CÁMARA ${nativeResLabel}` : 'STANDBY'}
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-200">LUM {meanLuxLabel}/255</span>
            <span className="text-slate-600">·</span>
            <span className={irCount > 0 ? 'text-rose-400 font-semibold' : 'text-slate-300'}>
              IR {irCount}
            </span>
            <span className="text-slate-600">·</span>
            <span className={motionCount > 0 ? 'text-emerald-400 font-semibold' : 'text-slate-300'}>
              MOV {motionCount}
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-200">{zoom.toFixed(1)}x</span>
          </div>

          <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
            {isRecording && (
              <div className="bg-rose-950/95 border border-rose-500/70 rounded-md px-3 py-1.5 text-xs font-mono-tabular text-rose-200 flex items-center gap-2">
                <CircleDot className="w-3.5 h-3.5 text-rose-400" />
                <span>REC 00:{String(recordElapsedSec).padStart(2, '0')}</span>
              </div>
            )}

            {needsIosGyroPerm && (
              <button
                type="button"
                onClick={async () => {
                  const devOrient = DeviceOrientationEvent as unknown as {
                    requestPermission?: () => Promise<'granted' | 'denied'>;
                  };
                  await devOrient.requestPermission?.();
                }}
                className="px-2.5 py-1.5 rounded-md bg-[#0D131F] border border-[#1B2538] hover:border-cyan-400 text-cyan-200 text-xs font-medium whitespace-nowrap shrink-0"
              >
                Giroscopio iPad
              </button>
            )}

            {cameraSourceMode === 'standby' ? (
              <button
                type="button"
                onClick={() => void startHardwareCamera(selectedDeviceId || undefined, facingMode)}
                className="px-3 py-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Camera className="w-3.5 h-3.5" />
                Activar Cámara Real
              </button>
            ) : (
              <>
                {onScanStructureToMap && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !scanMapActive;
                      setScanMapActive(next);
                      if (next && latestRaysRef.current.length > 0) {
                        onScanStructureToMap(
                          latestRaysRef.current,
                          Math.max(18, 60 / zoom),
                          true
                        );
                        setScanFlashMessage('Estructura capturada al Mapa 3D');
                        window.setTimeout(() => setScanFlashMessage(null), 2200);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-md border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      scanMapActive
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                        : 'bg-[#0D131F] border-[#1B2538] hover:border-emerald-400 text-emerald-300'
                    }`}
                  >
                    {scanMapActive ? 'Escaneando Lugar...' : 'Escanear al Mapa 3D'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMirrorFeed((v) => !v)}
                  title="Invertir horizontalmente (solo vista)"
                  className={`px-2.5 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                    mirrorFeed
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                      : 'bg-[#0D131F] border-[#1B2538] text-slate-300'
                  }`}
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                  Espejo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
                    setFacingMode(nextFacing);
                    setMirrorFeed(nextFacing === 'user');
                    void startHardwareCamera(undefined, nextFacing);
                  }}
                  className="px-3 py-1.5 rounded-md bg-[#0D131F] border border-[#1B2538] hover:border-cyan-400 text-slate-100 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <SwitchCamera className="w-3.5 h-3.5 text-cyan-300" />
                  Cambiar Lente
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScanMapActive(false);
                    stopHardwareCamera();
                  }}
                  className="px-2.5 py-1.5 rounded-md bg-[#0D131F] border border-[#1B2538] hover:border-rose-400 text-slate-300 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  Detener
                </button>
              </>
            )}
          </div>
          {scanFlashMessage && (
            <div className="bg-emerald-950/90 border border-emerald-500/60 text-emerald-200 text-xs px-3 py-1.5 rounded-md">
              {scanFlashMessage}
            </div>
          )}
        </div>

        {cameraError && (
          <div className="absolute top-14 left-3 bg-amber-950/95 border border-amber-500/50 text-amber-200 text-xs px-3 py-1.5 rounded-md max-w-md">
            {cameraError}
          </div>
        )}
      </div>

      {/* Bottom 6-Module Optical, NIR, External Thermal, Analysis & Comparison Control Deck */}
      <div className="border-t border-[#1B2538] bg-[#0A0F1A] p-3 sm:p-4 flex flex-col gap-3 shrink-0 max-h-[46vh] overflow-y-auto">
        {/* 6 Differentiated Modules Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2538] pb-2">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                ['rgb', '1. Cámara RGB', 'normal'],
                ['low_light', '2. Baja Luz', 'low_light'],
                ['nir', '3. Infrarrojo NIR', 'ir_detector'],
                ['thermal_external', '4. Cámara Térmica', null],
                ['analysis', '5. Análisis / Histograma', null],
                ['comparison', '6. Comparación A/B', null],
              ] as const
            ).map(([modId, label, suggestedLens]) => {
              const active = activeModule === modId;
              return (
                <button
                  key={modId}
                  type="button"
                  onClick={() => {
                    setActiveModule(modId);
                    if (suggestedLens) onChangeLensMode(suggestedLens);
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                      : 'bg-[#0D131F] border-[#1B2538] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] font-mono-tabular text-slate-400">
            {lensMode === 'thermal_emf'
              ? 'Procesamiento digital falso color (sin °C)'
              : lensMode === 'ir_detector'
              ? 'NIR ~850nm (sujeto a filtro IR-cut del sensor)'
              : 'Procesamiento óptico directo'}
          </span>
        </div>

        {/* Lens Filters Row */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {OPTICAL_LENS_SPECS.map((spec) => {
            const active = lensMode === spec.id;
            return (
              <button
                key={spec.id}
                type="button"
                onClick={() => onChangeLensMode(spec.id)}
                title={spec.description}
                className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                    : 'bg-[#0D131F] border-[#1B2538] text-slate-300 hover:border-slate-500'
                }`}
              >
                {spec.label}
              </button>
            );
          })}
        </div>

        {/* Module 4: External Radiometric Thermal Camera Adapter */}
        {activeModule === 'thermal_external' && (
          <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Thermometer className="w-4 h-4 text-amber-400" />
                <span className="font-semibold text-slate-100">
                  Adaptador de Cámara Térmica Externa (Radiométrica °C)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={thermalFileInputRef}
                  type="file"
                  accept=".json,.csv,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    try {
                      setThermalError(null);
                      const text = await file.text();
                      const frame = parseExternalThermalMatrixPayload(text);
                      setExternalThermalFrame(frame);
                      onExternalThermalModelChange?.(frame.cameraModel);
                    } catch (err) {
                      setThermalError(
                        err instanceof Error ? err.message : 'Formato térmico inválido.'
                      );
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => thermalFileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Cargar Matriz Térmica Real (JSON / CSV °C)
                </button>
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              Separación científica: las cámaras RGB no miden temperatura. Para lectura en °C se requiere un módulo bolométrico externo (FLIR Lepton, Seek Thermal, Hikmicro o UVC radiométrico).
            </p>
            {thermalError && (
              <div className="text-xs text-rose-300 bg-rose-950/50 border border-rose-500/40 rounded px-2.5 py-1.5">
                {thermalError}
              </div>
            )}
            {externalThermalFrame ? (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                <div className="md:col-span-5">
                  {(() => {
                    const rgba = renderRadiometricThermalRgba(externalThermalFrame);
                    const c = document.createElement('canvas');
                    c.width = externalThermalFrame.width;
                    c.height = externalThermalFrame.height;
                    const cx = c.getContext('2d');
                    if (cx) {
                      const img = new ImageData(new Uint8ClampedArray(rgba), c.width, c.height);
                      cx.putImageData(img, 0, 0);
                    }
                    return (
                      <img
                        src={c.toDataURL()}
                        alt="Termografía radiométrica real"
                        className="w-full h-32 object-contain bg-black rounded border border-[#1B2538]"
                        style={{ imageRendering: 'pixelated' }}
                      />
                    );
                  })()}
                </div>
                <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular">
                  <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                    <div className="text-[10px] text-slate-400">MÍNIMO</div>
                    <div className="text-sky-300 font-bold">{externalThermalFrame.minCelsius} °C</div>
                  </div>
                  <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                    <div className="text-[10px] text-slate-400">MÁXIMO</div>
                    <div className="text-rose-400 font-bold">{externalThermalFrame.maxCelsius} °C</div>
                  </div>
                  <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                    <div className="text-[10px] text-slate-400">PROMEDIO</div>
                    <div className="text-amber-300 font-bold">{externalThermalFrame.avgCelsius} °C</div>
                  </div>
                  <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                    <div className="text-[10px] text-slate-400">EMISIVIDAD ε</div>
                    <div className="text-emerald-300 font-bold">{externalThermalFrame.emissivity}</div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-[11px] font-mono-tabular text-slate-500">
                Estado sensor térmico: DESCONECTADO (sin matriz °C externa cargada).
              </div>
            )}
          </div>
        )}

        {/* Module 5: Image Analysis, Exposure/Contrast/Focus/Denoise + Live 256-bin Histogram */}
        {activeModule === 'analysis' && (
          <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3 items-center">
              <label className="flex flex-col gap-1">
                <span className="text-slate-300 flex items-center gap-1">
                  <Sliders className="w-3 h-3 text-cyan-400" />
                  Exposición: <strong className="font-mono-tabular text-cyan-300">{exposureEv >= 0 ? '+' : ''}{exposureEv.toFixed(1)} EV</strong>
                </span>
                <input
                  type="range"
                  min={-2}
                  max={2}
                  step={0.2}
                  value={exposureEv}
                  onChange={(e) => setExposureEv(Number(e.target.value))}
                  className="accent-cyan-400"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-slate-300">
                  Contraste: <strong className="font-mono-tabular text-amber-300">{contrast.toFixed(1)}x</strong>
                </span>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.1}
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                  className="accent-amber-400"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-slate-300">
                  Enfoque: <strong className="font-mono-tabular text-emerald-300">{Math.round(sharpenAmount * 100)}%</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.1}
                  value={sharpenAmount}
                  onChange={(e) => setSharpenAmount(Number(e.target.value))}
                  className="accent-emerald-400"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-slate-300">
                  Red. Ruido: <strong className="font-mono-tabular text-sky-300">{Math.round(denoiseAmount * 100)}%</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.1}
                  value={denoiseAmount}
                  onChange={(e) => setDenoiseAmount(Number(e.target.value))}
                  className="accent-sky-400"
                />
              </label>
            </div>
            <div className="lg:col-span-5 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                <span className="text-slate-300 flex items-center gap-1">
                  <BarChart3 className="w-3.5 h-3.5 text-cyan-400" />
                  Histograma Luminancia (256 bins)
                </span>
                <span className="text-slate-400">
                  {histogramStats
                    ? `Media ${histogramStats.meanLuma} · Rango ${histogramStats.dynamicRangePct}%`
                    : 'Activa cámara o sube captura'}
                </span>
              </div>
              <div className="h-14 bg-[#0B101B] border border-[#1B2538] rounded px-1 flex items-end gap-[1px] overflow-hidden">
                {(histogramStats
                  ? Array.from({ length: 48 }, (_, i) => {
                      const slice = histogramStats.lumaBins.slice(i * 5, i * 5 + 5);
                      return slice.reduce((a, b) => a + b, 0);
                    })
                  : Array.from({ length: 48 }, () => 0)
                ).map((val, idx, arr) => {
                  const maxVal = Math.max(1, ...arr);
                  const pct = Math.round((val / maxVal) * 100);
                  return (
                    <div
                      key={idx}
                      className="flex-1 bg-cyan-400/75 rounded-t-[1px]"
                      style={{ height: `${Math.max(2, pct)}%` }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Module 6: Temporal Image Comparison (Capture A vs Capture B) */}
        {activeModule === 'comparison' && (
          <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-100 flex items-center gap-1.5">
                <GitCompare className="w-4 h-4 text-cyan-400" />
                Comparación Temporal de Capturas (A vs B)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {(['A', 'B'] as const).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => {
                      const canvas = canvasRef.current;
                      if (!canvas) return;
                      const tmp = document.createElement('canvas');
                      tmp.width = 240;
                      tmp.height = 135;
                      const tctx = tmp.getContext('2d');
                      if (!tctx) return;
                      tctx.drawImage(canvas, 0, 0, tmp.width, tmp.height);
                      const img = tctx.getImageData(0, 0, tmp.width, tmp.height);
                      const dataUrl = tmp.toDataURL('image/jpeg', 0.85);
                      const rec = {
                        dataUrl,
                        rgba: img.data,
                        w: tmp.width,
                        h: tmp.height,
                        capturedAt: Date.now(),
                      };
                      if (slot === 'A') {
                        setSnapshotA(rec);
                      } else {
                        setSnapshotB(rec);
                      }
                      onSaveOpticalCapture?.({
                        id: `opt-${slot}-${Date.now()}`,
                        label: `Captura ${slot} (${lensMode})`,
                        lensMode,
                        createdAt: rec.capturedAt,
                        meanLuminance: meanLuxLabel,
                        isRadiometricThermal: false,
                        width: tmp.width,
                        height: tmp.height,
                        dataUrl,
                      });
                    }}
                    className="px-2.5 py-1 rounded bg-[#0D131F] border border-[#1B2538] hover:border-cyan-400 text-cyan-200 font-semibold whitespace-nowrap"
                  >
                    Capturar Frame {slot}
                  </button>
                ))}
                <input
                  ref={imageUploadRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const img = new Image();
                      img.onload = () => {
                        const tmp = document.createElement('canvas');
                        tmp.width = 240;
                        tmp.height = 135;
                        const tctx = tmp.getContext('2d');
                        if (!tctx) return;
                        tctx.drawImage(img, 0, 0, tmp.width, tmp.height);
                        const data = tctx.getImageData(0, 0, tmp.width, tmp.height);
                        const rec = {
                          dataUrl: tmp.toDataURL('image/jpeg', 0.85),
                          rgba: data.data,
                          w: tmp.width,
                          h: tmp.height,
                          capturedAt: Date.now(),
                        };
                        if (!snapshotA) setSnapshotA(rec);
                        else setSnapshotB(rec);
                      };
                      img.src = String(reader.result || '');
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => imageUploadRef.current?.click()}
                  className="px-2.5 py-1 rounded border border-[#1B2538] text-slate-300 hover:border-amber-400 whitespace-nowrap"
                >
                  Subir Imagen a A/B
                </button>
                <button
                  type="button"
                  disabled={!snapshotA || !snapshotB}
                  onClick={() => {
                    if (!snapshotA || !snapshotB) return;
                    const res = compareOpticalFrames(
                      snapshotA.rgba,
                      snapshotB.rgba,
                      snapshotA.w,
                      snapshotA.h
                    );
                    setComparisonResult(res);
                    const c = document.createElement('canvas');
                    c.width = snapshotA.w;
                    c.height = snapshotA.h;
                    const cx = c.getContext('2d');
                    if (cx) {
                      cx.putImageData(
                        new ImageData(new Uint8ClampedArray(res.diffRgba), c.width, c.height),
                        0,
                        0
                      );
                      setComparisonDiffUrl(c.toDataURL('image/png'));
                    }
                  }}
                  className="px-3 py-1 rounded bg-cyan-500 disabled:opacity-40 text-slate-950 font-bold whitespace-nowrap"
                >
                  Calcular Diferencia A vs B
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                <div className="text-[10px] text-slate-400 mb-1">CAPTURA BASE A</div>
                {snapshotA ? (
                  <img src={snapshotA.dataUrl} alt="Captura A" className="w-full h-24 object-cover rounded" />
                ) : (
                  <div className="h-24 flex items-center justify-center text-slate-500">Sin captura A</div>
                )}
              </div>
              <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                <div className="text-[10px] text-slate-400 mb-1">CAPTURA B</div>
                {snapshotB ? (
                  <img src={snapshotB.dataUrl} alt="Captura B" className="w-full h-24 object-cover rounded" />
                ) : (
                  <div className="h-24 flex items-center justify-center text-slate-500">Sin captura B</div>
                )}
              </div>
              <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                <div className="text-[10px] text-slate-400 mb-1">
                  MAPA DE CAMBIO {comparisonResult ? `(${comparisonResult.changedPixelPct}% alterado · RMS ${comparisonResult.rmsDiff})` : ''}
                </div>
                {comparisonDiffUrl ? (
                  <img src={comparisonDiffUrl} alt="Mapa diferencia A vs B" className="w-full h-24 object-cover rounded" />
                ) : (
                  <div className="h-24 flex items-center justify-center text-slate-500">Calcula A vs B</div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Row 2: Zoom, Low-Light Gain, Auto-Modes & Recording */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <ZoomIn className="w-3.5 h-3.5 text-cyan-400" />
              <span>Zoom</span>
              <input
                type="range"
                min={1}
                max={8}
                step={0.5}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-20 accent-cyan-400"
                aria-label="Zoom óptico digital"
              />
              <span className="font-mono-tabular text-cyan-300 w-9">
                {zoom.toFixed(1)}x
              </span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300">
              <Eye className="w-3.5 h-3.5 text-amber-400" />
              <span>Ganancia Luz</span>
              <input
                type="range"
                min={1}
                max={4}
                step={0.2}
                value={lowLightGain}
                onChange={(e) => setLowLightGain(Number(e.target.value))}
                className="w-20 accent-amber-400"
                aria-label="Ganancia de baja luz"
              />
              <span className="font-mono-tabular text-amber-300 w-8">
                {lowLightGain.toFixed(1)}x
              </span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300">
              <Crosshair className="w-3.5 h-3.5 text-emerald-400" />
              <span>Pan AR</span>
              <input
                type="range"
                min={-90}
                max={90}
                step={2}
                value={rigYawOffset}
                onChange={(e) => setRigYawOffset(Number(e.target.value))}
                className="w-20 accent-emerald-400"
                aria-label="Ángulo panorámico AR"
              />
            </label>

            {availableCameras.length > 1 && (
              <select
                value={selectedDeviceId}
                onChange={(e) => {
                  setSelectedDeviceId(e.target.value);
                  void startHardwareCamera(e.target.value, facingMode);
                }}
                aria-label="Seleccionar cámara del dispositivo"
                className="bg-[#0D131F] border border-[#1B2538] rounded-md px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="">Lente Automático</option>
                {availableCameras.map((cam, idx) => (
                  <option key={cam.deviceId} value={cam.deviceId}>
                    {cam.label || `Lente ${idx + 1}`}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleAutoFilter}
              className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                autoFilterEnabled
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                  : 'bg-[#0D131F] border-[#1B2538] text-slate-300'
              }`}
            >
              Auto-Filtro {autoFilterEnabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() => setShowArOverlay((v) => !v)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                showArOverlay
                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                  : 'bg-[#0D131F] border-[#1B2538] text-slate-300'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              Capa AR 3D
            </button>

            <button
              type="button"
              onClick={onToggleAutoRecordOnEvents}
              className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                autoRecordOnEvents
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'bg-[#0D131F] border-[#1B2538] text-slate-300'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              Auto-Grabar Eventos
            </button>

            {isRecording ? (
              <button
                type="button"
                onClick={stopRecording}
                className="px-3.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
                Detener Grabación
              </button>
            ) : (
              <button
                type="button"
                onClick={() => startRecording('manual')}
                className="px-3.5 py-1.5 rounded-md bg-rose-500/20 border border-rose-500/60 hover:bg-rose-500/30 text-rose-200 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Video className="w-3.5 h-3.5" />
                Grabar Video+Audio
              </button>
            )}
          </div>
        </div>

        {/* Architectural Camera Place-Scan & Corner-Marking Bar */}
        {(onCapturePlacePhoto || onGenerateRoomFromCamera) && (
          <div className="bg-[#06090F] border border-cyan-500/35 rounded-lg p-3 flex flex-col gap-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-cyan-200 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-cyan-400" />
                Escanear Lugar y Marcar Esquinas con Cámara
                {activeSceneName && (
                  <span className="text-[10px] font-mono-tabular text-slate-400">
                    ({activeSceneName})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={scanCreateNewScene}
                    onChange={(e) => setScanCreateNewScene(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Guardar como escena nueva
                </label>
                {onResetScene && (
                  <button
                    type="button"
                    onClick={() => {
                      setScanCorners([]);
                      setScanFeedback('Capturas limpiadas.');
                      onResetScene();
                    }}
                    className="px-2 py-0.5 rounded border border-rose-500/40 text-rose-300 hover:border-rose-400 text-[10px]"
                  >
                    Resetear Escena
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end text-[11px]">
              <label className="flex flex-col gap-0.5 col-span-2">
                <span className="text-[10px] text-slate-400">Nombre del Lugar / Cuarto</span>
                <input
                  type="text"
                  value={scanPlaceName}
                  onChange={(e) => setScanPlaceName(e.target.value)}
                  placeholder="Ej. Sala, Pasillo, Bodega..."
                  className="bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1 text-xs text-slate-100"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-400">Forma</span>
                <select
                  value={scanShape}
                  onChange={(e) => setScanShape(e.target.value as RoomShapeKind)}
                  className="bg-[#0B101B] border border-[#1B2538] rounded px-1.5 py-1 text-xs text-slate-100"
                >
                  <option value="polygon">Por Esquinas</option>
                  <option value="rectangular">Rectangular</option>
                  <option value="l_shape">En L</option>
                  <option value="u_shape">En U</option>
                  <option value="corridor">Pasillo</option>
                  <option value="octagonal">Octágono</option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-400">Vista Foto</span>
                <select
                  value={scanPhotoSlot}
                  onChange={(e) => setScanPhotoSlot(e.target.value as PhotoScanSlot)}
                  className="bg-[#0B101B] border border-[#1B2538] rounded px-1.5 py-1 text-xs text-slate-100"
                >
                  <option value="north">Norte (0°)</option>
                  <option value="east">Este (90°)</option>
                  <option value="south">Sur (180°)</option>
                  <option value="west">Oeste (270°)</option>
                  <option value="aerial">Aérea</option>
                  <option value="detail">Detalle</option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-400">Rumbo (°)</span>
                <input
                  type="number"
                  min={0}
                  max={359}
                  value={scanCornerHeading}
                  onChange={(e) => setScanCornerHeading(Number(e.target.value))}
                  className="bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1 text-xs text-slate-100 font-mono-tabular"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-400">Distancia (m)</span>
                <input
                  type="number"
                  min={0.8}
                  max={25}
                  step={0.2}
                  value={scanCornerDist}
                  onChange={(e) => setScanCornerDist(Number(e.target.value))}
                  className="bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1 text-xs text-slate-100 font-mono-tabular"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const heading = ((scanCornerHeading % 360) + 360) % 360;
                    const dist = Math.max(0.8, Math.min(25, scanCornerDist));
                    setScanCorners((prev) => [...prev, { headingDeg: heading, distanceMeters: dist }]);
                    setScanCornerHeading((h) => (h + 90) % 360);
                    setScanFeedback(`Esquina E${scanCorners.length + 1} marcada (${heading}°, ${dist}m).`);
                  }}
                  className="px-2.5 py-1.5 rounded bg-cyan-500/20 border border-cyan-400/70 hover:bg-cyan-500/30 text-cyan-200 font-semibold whitespace-nowrap"
                >
                  + Marcar Esquina ({scanCorners.length})
                </button>
                {scanCorners.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setScanCorners([])}
                    className="px-2 py-1.5 rounded border border-[#1B2538] text-slate-300 hover:text-rose-300"
                  >
                    Limpiar ({scanCorners.length})
                  </button>
                )}
                {onCapturePlacePhoto && (
                  <button
                    type="button"
                    onClick={() => {
                      const c = canvasRef.current;
                      if (!c) return;
                      const dataUrl = c.toDataURL('image/jpeg', 0.84);
                      onCapturePlacePhoto({
                        slot: scanPhotoSlot,
                        dataUrl,
                        width: c.width,
                        height: c.height,
                      });
                      setScanFeedback(`Foto "${scanPhotoSlot.toUpperCase()}" enviada al Escáner 3D.`);
                    }}
                    className="px-2.5 py-1.5 rounded bg-[#0B101B] border border-amber-400/60 hover:border-amber-300 text-amber-200 font-semibold whitespace-nowrap"
                  >
                    Enviar Foto al Escáner 3D
                  </button>
                )}
              </div>

              {onGenerateRoomFromCamera && (
                <button
                  type="button"
                  onClick={() => {
                    const c = canvasRef.current;
                    const dataUrl = c ? c.toDataURL('image/jpeg', 0.82) : undefined;
                    onGenerateRoomFromCamera({
                      name: scanPlaceName.trim() || 'Cuarto Escaneado',
                      shape: scanShape,
                      samples: scanCorners,
                      createNewScene: scanCreateNewScene,
                      capturedDataUrl: dataUrl,
                      slot: scanPhotoSlot,
                    });
                    setScanFeedback(
                      `Modelo 3D generado para "${scanPlaceName.trim() || 'Cuarto Escaneado'}".`
                    );
                    if (scanCreateNewScene) setScanCorners([]);
                  }}
                  className="px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold whitespace-nowrap"
                >
                  Generar Modelo 3D del Lugar
                </button>
              )}
            </div>

            {scanFeedback && (
              <div className="text-[11px] text-emerald-300 font-mono-tabular">
                {scanFeedback}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
