import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Compass,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  buildLocationZoneFromVideoScan,
  buildWallsFromAngleBins,
  createVideoLidarScanState,
  processVideoLidarFrame,
  type VideoLidarScanState,
  type VideoScanGeometryMode,
  type VideoSurfaceColorsHex,
  type VideoWallChecklist,
} from '../engine/photogrammetryLidar';
import type {
  LidarPoint,
  LocationZone,
  PhotogrammetryPoint,
  WallSegment,
} from '../engine/types';
import type { ReplicaRenderStyle } from './SpatialTwinCanvas';

export interface VideoLidarReconstructionPayload {
  coloredMeshPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  walls: WallSegment[];
  location: LocationZone;
  locations: LocationZone[];
  areaM2: number;
  volumeM3: number;
  frameCount: number;
  coveragePct: number;
  mergeMode: 'new_scene' | 'append' | 'refine_active';
  geometryMode: VideoScanGeometryMode;
  createAsNewSceneName?: string;
}

type CardinalDirection = 'north' | 'east' | 'south' | 'west';

interface CompletedRoomEntry {
  id: string;
  name: string;
  walls: WallSegment[];
  coloredPoints: PhotogrammetryPoint[];
  lidarPoints: LidarPoint[];
  location: LocationZone;
  areaM2: number;
  volumeM3: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

interface LiveVideoLidarScannerProps {
  open: boolean;
  onClose: () => void;
  initialPlaceName?: string;
  hasExistingScene?: boolean;
  startInRefineMode?: boolean;
  replicaStyle: ReplicaRenderStyle;
  onChangeReplicaStyle: (style: ReplicaRenderStyle) => void;
  onProgressiveUpdate?: (payload: VideoLidarReconstructionPayload) => void;
  onCompleteScan: (payload: VideoLidarReconstructionPayload) => void;
  onFallbackToPhotos?: () => void;
}

const DEFAULT_SURFACE_COLORS: VideoSurfaceColorsHex = {
  floorHex: '#334155',
  ceilingHex: '#cbd5e1',
  northHex: '#94a3b8',
  eastHex: '#94a3b8',
  southHex: '#94a3b8',
  westHex: '#94a3b8',
};

const EMPTY_CHECKLIST: VideoWallChecklist = {
  north: 0,
  east: 0,
  south: 0,
  west: 0,
};

function depthToColor(depthMeters: number, alpha = 0.9): string {
  if (depthMeters < 2.3) return `rgba(251, 191, 36, ${alpha})`; // near: amber
  if (depthMeters < 3.6) return `rgba(52, 211, 153, ${alpha})`; // mid-near: emerald
  if (depthMeters < 5.0) return `rgba(34, 211, 238, ${alpha})`; // mid-far: cyan
  return `rgba(96, 165, 250, ${alpha})`; // far: electric blue
}

function getScanGuidanceText(
  checklist: VideoWallChecklist,
  mode: VideoScanGeometryMode,
  frames: number
): string {
  if (frames === 0) return 'Apunta lentamente hacia la primera pared para iniciar la malla';
  if (mode === 'partial') {
    const done = [
      checklist.north >= 22 ? 'N' : null,
      checklist.east >= 22 ? 'E' : null,
      checklist.south >= 22 ? 'S' : null,
      checklist.west >= 22 ? 'O' : null,
    ].filter(Boolean);
    return done.length > 0
      ? `Muro(s) capturado(s): ${done.join(', ')} · Pulsa "Agregar Parcial"`
      : 'Mantén el enfoque horizontal sobre el muro a registrar';
  }
  const missing: string[] = [];
  if (checklist.north < 60) missing.push('Norte');
  if (checklist.east < 60) missing.push('Este');
  if (checklist.south < 60) missing.push('Sur');
  if (checklist.west < 60) missing.push('Oeste');
  if (missing.length === 0) {
    return 'Cuarto completo · Finaliza o pulsa "+ Siguiente Cuarto"';
  }
  return `Falta escanear: ${missing.slice(0, 2).join(', ')}`;
}

function computeNextRoomOrigin(
  prevBounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  dir: CardinalDirection
): { x: number; z: number } {
  const gap = 2.4;
  const cx = (prevBounds.minX + prevBounds.maxX) * 0.5;
  const cz = (prevBounds.minZ + prevBounds.maxZ) * 0.5;
  switch (dir) {
    case 'east':
      return { x: Number((prevBounds.maxX + gap).toFixed(2)), z: Number(cz.toFixed(2)) };
    case 'west':
      return { x: Number((prevBounds.minX - gap).toFixed(2)), z: Number(cz.toFixed(2)) };
    case 'south':
      return { x: Number(cx.toFixed(2)), z: Number((prevBounds.maxZ + gap).toFixed(2)) };
    case 'north':
    default:
      return { x: Number(cx.toFixed(2)), z: Number((prevBounds.minZ - gap).toFixed(2)) };
  }
}

export function LiveVideoLidarScanner({
  open,
  onClose,
  initialPlaceName = 'Cuarto 1',
  hasExistingScene = false,
  startInRefineMode = false,
  replicaStyle,
  onChangeReplicaStyle,
  onProgressiveUpdate,
  onCompleteScan,
  onFallbackToPhotos,
}: LiveVideoLidarScannerProps) {
  const [buildingName, setBuildingName] = useState<string>(initialPlaceName);
  const [activeRoomName, setActiveRoomName] = useState<string>('Cuarto 1');
  const [geometryMode, setGeometryMode] = useState<VideoScanGeometryMode>('rect_auto');
  const [nextRoomDir, setNextRoomDir] = useState<CardinalDirection>('east');
  const [completedRooms, setCompletedRooms] = useState<CompletedRoomEntry[]>([]);
  const [isScanning, setIsScanning] = useState<boolean>(true);
  const [cameraReady, setCameraReady] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [imuConnected, setImuConnected] = useState<boolean>(false);
  const [autoSweep, setAutoSweep] = useState<boolean>(true);
  const [headingDeg, setHeadingDeg] = useState<number>(0);
  const [baseRangeMeters, setBaseRangeMeters] = useState<number>(3.6);
  const [stats, setStats] = useState<{
    frames: number;
    coloredPts: number;
    lidarPts: number;
    walls: number;
    coveragePct: number;
    meshTris: number;
    wallChecklist: VideoWallChecklist;
    surfaceColorsHex: VideoSurfaceColorsHex;
  }>({
    frames: 0,
    coloredPts: 0,
    lidarPts: 0,
    walls: 0,
    coveragePct: 0,
    meshTris: 0,
    wallChecklist: EMPTY_CHECKLIST,
    surfaceColorsHex: DEFAULT_SURFACE_COLORS,
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanStateRef = useRef<VideoLidarScanState>(createVideoLidarScanState('rect_auto'));
  const completedRoomsRef = useRef<CompletedRoomEntry[]>([]);
  const activeOriginRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const geometryModeRef = useRef<VideoScanGeometryMode>(geometryMode);
  const isScanningRef = useRef<boolean>(isScanning);
  const headingRef = useRef<number>(headingDeg);
  const pitchRef = useRef<number>(0);
  const imuConnectedRef = useRef<boolean>(imuConnected);
  const autoSweepRef = useRef<boolean>(autoSweep);
  const baseRangeRef = useRef<number>(baseRangeMeters);
  const activeRoomNameRef = useRef<string>(activeRoomName);
  const lastLivePushRef = useRef<number>(0);
  const sweepDirRef = useRef<number>(0);

  geometryModeRef.current = geometryMode;
  isScanningRef.current = isScanning;
  headingRef.current = headingDeg;
  imuConnectedRef.current = imuConnected;
  autoSweepRef.current = autoSweep;
  baseRangeRef.current = baseRangeMeters;
  activeRoomNameRef.current = activeRoomName;
  completedRoomsRef.current = completedRooms;

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  };

  const startCamera = async () => {
    setCameraError(null);
    stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'La cámara en vivo no está disponible en este navegador o conexión sin HTTPS.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      const vid = videoRef.current;
      if (vid) {
        vid.srcObject = stream;
        await vid.play();
        setCameraReady(true);
      }
    } catch {
      setCameraError(
        'Permiso de cámara denegado o cámara ocupada. Autoriza el acceso o usa el modo de fotos.'
      );
    }
  };

  const enableCompassOrientation = async () => {
    const devOri = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri?.requestPermission === 'function') {
      try {
        const res = await devOri.requestPermission();
        if (res !== 'granted') return;
      } catch {
        return;
      }
    }
    setAutoSweep(false);
    setImuConnected(true);
  };

  const buildCombinedPayload = (
    mergeMode: 'new_scene' | 'append' | 'refine_active'
  ): VideoLidarReconstructionPayload => {
    const st = scanStateRef.current;
    const prevRooms = mergeMode === 'new_scene' ? completedRoomsRef.current : [];
    const safeRoomName = activeRoomNameRef.current.trim() || `Cuarto ${prevRooms.length + 1}`;
    const hasActiveData = st.frameCount > 0 && st.walls.length > 0;
    const activeBuilt = hasActiveData
      ? buildLocationZoneFromVideoScan(st, safeRoomName, 2.8)
      : null;

    const allWalls = [
      ...prevRooms.flatMap((r) => r.walls),
      ...(activeBuilt ? st.walls : []),
    ];
    const allLocations = [
      ...prevRooms.map((r) => r.location),
      ...(activeBuilt ? [activeBuilt.location] : []),
    ];
    const allColored = [
      ...prevRooms.flatMap((r) => r.coloredPoints),
      ...(activeBuilt ? st.coloredPoints : []),
    ].slice(-5500);
    const allLidar = [
      ...prevRooms.flatMap((r) => r.lidarPoints),
      ...(activeBuilt ? st.lidarPoints : []),
    ].slice(-4200);
    const totalArea = Number(
      (
        prevRooms.reduce((sum, r) => sum + r.areaM2, 0) + (activeBuilt ? activeBuilt.areaM2 : 0)
      ).toFixed(2)
    );
    const totalVolume = Number(
      (
        prevRooms.reduce((sum, r) => sum + r.volumeM3, 0) +
        (activeBuilt ? activeBuilt.volumeM3 : 0)
      ).toFixed(2)
    );

    const fallbackLoc: LocationZone = activeBuilt?.location ??
      prevRooms[0]?.location ?? {
        id: `loc-video-empty-${Date.now()}`,
        name: safeRoomName,
        center: { x: 0, z: 0 },
        radiusMeters: 2.5,
        colorHex: '#06B6D4',
        createdAt: Date.now(),
      };

    return {
      coloredMeshPoints: allColored,
      lidarPoints: allLidar,
      walls: allWalls,
      location: fallbackLoc,
      locations: allLocations.length > 0 ? allLocations : [fallbackLoc],
      areaM2: totalArea,
      volumeM3: totalVolume,
      frameCount: st.frameCount,
      coveragePct: st.coveragePct,
      mergeMode,
      geometryMode: geometryModeRef.current,
      createAsNewSceneName: buildingName.trim() || safeRoomName,
    };
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }
    scanStateRef.current = createVideoLidarScanState('rect_auto');
    activeOriginRef.current = { x: 0, z: 0 };
    setGeometryMode('rect_auto');
    setCompletedRooms([]);
    setBuildingName(initialPlaceName);
    setActiveRoomName('Cuarto 1');
    setIsScanning(true);
    setStats({
      frames: 0,
      coloredPts: 0,
      lidarPts: 0,
      walls: 0,
      coveragePct: 0,
      meshTris: 0,
      wallChecklist: EMPTY_CHECKLIST,
      surfaceColorsHex: DEFAULT_SURFACE_COLORS,
    });
    void startCamera();

    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
        const h = (360 - ev.alpha) % 360;
        headingRef.current = h;
        setHeadingDeg(Math.round(h));
        if (!imuConnectedRef.current) {
          setImuConnected(true);
          setAutoSweep(false);
        }
      }
      if (typeof ev.beta === 'number' && Number.isFinite(ev.beta)) {
        pitchRef.current = Math.max(-40, Math.min(40, ev.beta - 90));
      }
    };
    window.addEventListener('deviceorientation', onOrientation, true);

    return () => {
      window.removeEventListener('deviceorientation', onOrientation, true);
      stopCamera();
    };
  }, [open]);

  // Continuous live video sampling + Polycam-style real-time wireframe mesh overlay loop
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let lastSampleMs = 0;

    if (!samplerCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 192;
      c.height = 144;
      samplerCanvasRef.current = c;
    }

    const renderLoop = (nowMs: number) => {
      const vid = videoRef.current;
      const overlay = overlayCanvasRef.current;
      const sampler = samplerCanvasRef.current;

      if (vid && overlay && sampler && vid.readyState >= 2 && vid.videoWidth > 0) {
        const rect = overlay.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const targetW = Math.max(1, Math.round(rect.width * dpr));
        const targetH = Math.max(1, Math.round(rect.height * dpr));
        if (overlay.width !== targetW || overlay.height !== targetH) {
          overlay.width = targetW;
          overlay.height = targetH;
        }

        const vw = vid.videoWidth;
        const vh = vid.videoHeight;
        const videoAspect = vw / Math.max(1, vh);
        const boxAspect = targetW / Math.max(1, targetH);

        let drawX = 0;
        let drawY = 0;
        let drawW = targetW;
        let drawH = targetH;
        if (fitMode === 'contain') {
          if (videoAspect > boxAspect) {
            drawH = targetW / videoAspect;
            drawY = (targetH - drawH) * 0.5;
          } else {
            drawW = targetH * videoAspect;
            drawX = (targetW - drawW) * 0.5;
          }
        }

        if (isScanningRef.current && nowMs - lastSampleMs >= 210) {
          lastSampleMs = nowMs;
          const sCtx = sampler.getContext('2d', { willReadFrequently: true });
          if (sCtx) {
            if (!imuConnectedRef.current && autoSweepRef.current) {
              const nextH = (headingRef.current + 12) % 360;
              headingRef.current = nextH;
              setHeadingDeg(Math.round(nextH));
            }

            sCtx.drawImage(vid, 0, 0, sampler.width, sampler.height);
            const imgData = sCtx.getImageData(0, 0, sampler.width, sampler.height);
            processVideoLidarFrame(scanStateRef.current, {
              rgba: imgData.data,
              width: sampler.width,
              height: sampler.height,
              headingDeg: headingRef.current,
              pitchDeg: pitchRef.current,
              baseRangeMeters: baseRangeRef.current,
              origin: activeOriginRef.current,
              roomName: activeRoomNameRef.current.trim() || 'Cuarto',
              wallHeight: 2.8,
              geometryMode: geometryModeRef.current,
              idPrefix: `wall-r${completedRoomsRef.current.length}`,
            });

            const st = scanStateRef.current;
            setStats({
              frames: st.frameCount,
              coloredPts: st.coloredPoints.length,
              lidarPts: st.lidarPoints.length,
              walls: st.walls.length,
              coveragePct: st.coveragePct,
              meshTris: st.meshTriangleCount,
              wallChecklist: { ...st.wallChecklist },
              surfaceColorsHex: { ...st.surfaceColorsHex },
            });

            if (
              onProgressiveUpdate &&
              nowMs - lastLivePushRef.current >= 900 &&
              st.walls.length >= 1
            ) {
              lastLivePushRef.current = nowMs;
              onProgressiveUpdate(buildCombinedPayload('new_scene'));
            }
          }
        }

        // POLYCAM-STYLE REAL-TIME TRIANGULATED MESH OVERLAY ON FULL VIDEO
        const oCtx = overlay.getContext('2d');
        if (oCtx) {
          oCtx.clearRect(0, 0, targetW, targetH);

          // Full-frame FOV brackets
          const br = Math.max(18, Math.min(36, Math.round(Math.min(drawW, drawH) * 0.06)));
          oCtx.strokeStyle = isScanningRef.current
            ? 'rgba(34, 211, 238, 0.85)'
            : 'rgba(148, 163, 184, 0.55)';
          oCtx.lineWidth = Math.max(2, dpr * 1.8);
          oCtx.beginPath();
          oCtx.moveTo(drawX + 6, drawY + br);
          oCtx.lineTo(drawX + 6, drawY + 6);
          oCtx.lineTo(drawX + br, drawY + 6);
          oCtx.moveTo(drawX + drawW - br, drawY + 6);
          oCtx.lineTo(drawX + drawW - 6, drawY + 6);
          oCtx.lineTo(drawX + drawW - 6, drawY + br);
          oCtx.moveTo(drawX + 6, drawY + drawH - br);
          oCtx.lineTo(drawX + 6, drawY + drawH - 6);
          oCtx.lineTo(drawX + br, drawY + drawH - 6);
          oCtx.moveTo(drawX + drawW - br, drawY + drawH - 6);
          oCtx.lineTo(drawX + drawW - 6, drawY + drawH - 6);
          oCtx.lineTo(drawX + drawW - 6, drawY + drawH - br);
          oCtx.stroke();

          // Triangulated wireframe mesh connecting real detected feature points (capped for smooth 60fps)
          const feats = scanStateRef.current.lastOverlayFeatures;
          const meshSubset = feats.slice(0, 72);
          oCtx.lineWidth = Math.max(0.7, dpr * 0.75);
          for (let i = 0; i < meshSubset.length; i++) {
            const a = meshSubset[i];
            const ax = drawX + a.nx * drawW;
            const ay = drawY + a.ny * drawH;
            let links = 0;
            for (let j = i + 1; j < meshSubset.length && links < 3; j++) {
              const b = meshSubset[j];
              const d = Math.hypot(a.nx - b.nx, a.ny - b.ny);
              if (d > 0.025 && d < 0.145) {
                const bx = drawX + b.nx * drawW;
                const by = drawY + b.ny * drawH;
                oCtx.strokeStyle =
                  a.strength > 0.3 ? 'rgba(52, 211, 153, 0.34)' : 'rgba(34, 211, 238, 0.25)';
                oCtx.beginPath();
                oCtx.moveTo(ax, ay);
                oCtx.lineTo(bx, by);
                oCtx.stroke();
                links++;

                // Fill subtle translucent surface triangle with the next neighbor when close
                if (links === 2 && j + 1 < meshSubset.length) {
                  const c = meshSubset[j + 1];
                  if (Math.hypot(b.nx - c.nx, b.ny - c.ny) < 0.145) {
                    oCtx.fillStyle =
                      a.strength > 0.32
                        ? 'rgba(16, 185, 129, 0.075)'
                        : 'rgba(6, 182, 212, 0.055)';
                    oCtx.beginPath();
                    oCtx.moveTo(ax, ay);
                    oCtx.lineTo(bx, by);
                    oCtx.lineTo(drawX + c.nx * drawW, drawY + c.ny * drawH);
                    oCtx.closePath();
                    oCtx.fill();
                  }
                }
              }
            }
          }

          // Feature nodes tinted by estimated depth
          for (let i = 0; i < feats.length; i++) {
            const f = feats[i];
            const fx = drawX + f.nx * drawW;
            const fy = drawY + f.ny * drawH;
            const radius = Math.max(1.8, (1.8 + f.strength * 3.1) * dpr);
            oCtx.fillStyle = depthToColor(f.depthMeters, 0.9);
            oCtx.beginPath();
            oCtx.arc(fx, fy, radius, 0, Math.PI * 2);
            oCtx.fill();
          }

          // Animated horizontal sweep beam
          if (isScanningRef.current) {
            sweepDirRef.current = (sweepDirRef.current + 0.008) % 1;
            const sx = drawX + sweepDirRef.current * drawW;
            const grad = oCtx.createLinearGradient(sx - 28 * dpr, 0, sx + 4 * dpr, 0);
            grad.addColorStop(0, 'rgba(6, 182, 212, 0)');
            grad.addColorStop(1, 'rgba(34, 211, 238, 0.32)');
            oCtx.fillStyle = grad;
            oCtx.fillRect(Math.max(drawX, sx - 28 * dpr), drawY, Math.min(32 * dpr, drawW), drawH);
            oCtx.strokeStyle = 'rgba(103, 232, 249, 0.85)';
            oCtx.lineWidth = Math.max(1.4, dpr * 1.2);
            oCtx.beginPath();
            oCtx.moveTo(sx, drawY);
            oCtx.lineTo(sx, drawY + drawH);
            oCtx.stroke();
          }
        }
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [open, fitMode, onProgressiveUpdate]);

  if (!open) return null;

  const handleChangeGeometryMode = (nextMode: VideoScanGeometryMode) => {
    setGeometryMode(nextMode);
    geometryModeRef.current = nextMode;
    const st = scanStateRef.current;
    st.geometryMode = nextMode;
    st.walls = buildWallsFromAngleBins(st.sectors, {
      roomName: activeRoomNameRef.current.trim() || 'Cuarto',
      wallHeight: 2.8,
      origin: activeOriginRef.current,
      geometryMode: nextMode,
      idPrefix: `wall-r${completedRoomsRef.current.length}`,
      surfaceColorsHex: st.surfaceColorsHex,
    });
    setStats((prev) => ({ ...prev, walls: st.walls.length }));
  };

  const handleResetActiveRoom = () => {
    scanStateRef.current = createVideoLidarScanState(geometryModeRef.current);
    setStats({
      frames: 0,
      coloredPts: 0,
      lidarPts: 0,
      walls: 0,
      coveragePct: 0,
      meshTris: 0,
      wallChecklist: EMPTY_CHECKLIST,
      surfaceColorsHex: DEFAULT_SURFACE_COLORS,
    });
    if (!imuConnected) setHeadingDeg(0);
  };

  const handleSnapshotAndNextRoom = () => {
    const st = scanStateRef.current;
    if (st.frameCount === 0 || st.walls.length === 0) return;

    const safeName = activeRoomName.trim() || `Cuarto ${completedRooms.length + 1}`;
    const built = buildLocationZoneFromVideoScan(st, safeName, 2.8);
    const snapshot: CompletedRoomEntry = {
      id: built.location.id,
      name: safeName,
      walls: [...st.walls],
      coloredPoints: [...st.coloredPoints],
      lidarPoints: [...st.lidarPoints],
      location: built.location,
      areaM2: built.areaM2,
      volumeM3: built.volumeM3,
      bounds: built.bounds,
    };

    const nextList = [...completedRooms, snapshot];
    setCompletedRooms(nextList);
    completedRoomsRef.current = nextList;

    // Position the next room cleanly adjacent to the previous room (no overlap!)
    const nextOrigin = computeNextRoomOrigin(built.bounds, nextRoomDir);
    activeOriginRef.current = nextOrigin;
    const nextLabel = `Cuarto ${nextList.length + 1}`;
    setActiveRoomName(nextLabel);
    activeRoomNameRef.current = nextLabel;

    scanStateRef.current = createVideoLidarScanState(geometryModeRef.current);
    setStats({
      frames: 0,
      coloredPts: 0,
      lidarPts: 0,
      walls: 0,
      coveragePct: 0,
      meshTris: 0,
      wallChecklist: EMPTY_CHECKLIST,
      surfaceColorsHex: DEFAULT_SURFACE_COLORS,
    });
    if (!imuConnected) setHeadingDeg(0);
    setIsScanning(true);
  };

  const handleFinalizeAll = () => {
    const payload = buildCombinedPayload('new_scene');
    stopCamera();
    onCompleteScan(payload);
    onClose();
  };

  const handleAppendPartial = () => {
    const payload = buildCombinedPayload('append');
    stopCamera();
    onCompleteScan(payload);
    onClose();
  };

  const handleRefineActive = () => {
    const payload = buildCombinedPayload('refine_active');
    stopCamera();
    onCompleteScan(payload);
    onClose();
  };

  // Auto-scaling multi-room building SVG mini-map bounds
  const stNow = scanStateRef.current;
  const allMiniWalls = [...completedRooms.flatMap((r) => r.walls), ...stNow.walls];
  let mMinX = activeOriginRef.current.x - 4.5;
  let mMaxX = activeOriginRef.current.x + 4.5;
  let mMinZ = activeOriginRef.current.z - 4.5;
  let mMaxZ = activeOriginRef.current.z + 4.5;
  for (const w of allMiniWalls) {
    mMinX = Math.min(mMinX, w.start.x - 1, w.end.x - 1);
    mMaxX = Math.max(mMaxX, w.start.x + 1, w.end.x + 1);
    mMinZ = Math.min(mMinZ, w.start.z - 1, w.end.z - 1);
    mMaxZ = Math.max(mMaxZ, w.start.z + 1, w.end.z + 1);
  }
  const mSpan = Math.max(8, mMaxX - mMinX, mMaxZ - mMinZ);
  const mCenterX = (mMinX + mMaxX) * 0.5;
  const mCenterZ = (mMinZ + mMaxZ) * 0.5;
  const mapSvgSize = 116;
  const mapHalf = mapSvgSize * 0.5;
  const toSvgX = (wx: number) => mapHalf + ((wx - mCenterX) / mSpan) * (mapSvgSize - 16);
  const toSvgY = (wz: number) => mapHalf + ((wz - mCenterZ) / mSpan) * (mapSvgSize - 16);

  const densityLabel =
    stats.meshTris >= 1800 ? 'Alta' : stats.meshTris >= 700 ? 'Media' : 'Baja';
  const guidanceText = getScanGuidanceText(stats.wallChecklist, geometryMode, stats.frames);
  const canFinalize = stats.frames > 0 || completedRooms.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cámara LiDAR de video en tiempo real"
      className="fixed inset-0 z-[60] bg-[#020611] flex flex-col overflow-hidden select-none"
    >
      {/* FULL-SCREEN COMPLETE VIDEO VIEWPORT (Uncropped by default!) */}
      <div className="relative flex-1 min-h-0 w-full bg-black flex items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`w-full h-full ${fitMode === 'contain' ? 'object-contain' : 'object-cover'}`}
        />
        <canvas
          ref={overlayCanvasRef}
          className="pointer-events-none absolute inset-0 w-full h-full"
        />

        {cameraError && (
          <div className="absolute inset-0 bg-[#040914]/95 flex flex-col items-center justify-center gap-3 p-6 text-center z-20">
            <div className="w-12 h-12 rounded-full bg-rose-500/20 border border-rose-400/50 flex items-center justify-center">
              <Camera className="w-6 h-6 text-rose-300" />
            </div>
            <p className="text-sm font-semibold text-slate-100 max-w-md">{cameraError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void startCamera()}
                className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold"
              >
                Reintentar Cámara
              </button>
              {onFallbackToPhotos && (
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    onClose();
                    onFallbackToPhotos();
                  }}
                  className="px-4 py-2 rounded-lg border border-[#1B2C4E] bg-[#0B1426] text-slate-200 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 text-cyan-300" />
                  Usar Fotos / Planos
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                }}
                className="px-4 py-2 rounded-lg border border-slate-600 text-slate-300 text-xs"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}

        {/* TOP HUD BAR: Name + Polycam-Style Progress & Geometry Selector */}
        <div className="absolute top-2.5 inset-x-2.5 flex flex-col gap-1.5 z-10 pointer-events-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 bg-[#040A18]/86 border border-cyan-500/35 rounded-xl px-2.5 py-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-300">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isScanning && cameraReady ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                {startInRefineMode ? 'REFINAR IA + LiDAR' : 'VIDEO LiDAR'}
              </span>
              <input
                type="text"
                value={buildingName}
                onChange={(e) => setBuildingName(e.target.value)}
                aria-label="Nombre de casa o edificio"
                placeholder="Casa / Edificio"
                className="bg-[#091326] border border-[#1E335A] rounded px-2 py-0.5 text-xs text-white w-28 sm:w-36 focus:border-cyan-400 focus:outline-none"
              />
              <span className="text-slate-500 text-xs">/</span>
              <input
                type="text"
                value={activeRoomName}
                onChange={(e) => setActiveRoomName(e.target.value)}
                aria-label="Nombre del cuarto actual"
                placeholder="Cuarto actual"
                className="bg-[#091326] border border-cyan-500/40 rounded px-2 py-0.5 text-xs text-cyan-100 w-24 sm:w-28 focus:border-cyan-400 focus:outline-none"
              />
              {completedRooms.length > 0 && (
                <span className="text-[10px] font-mono-tabular px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 flex items-center gap-1">
                  <Layers className="w-3 h-3" />
                  {completedRooms.length} listo{completedRooms.length === 1 ? '' : 's'}
                </span>
              )}
            </div>

            <div className="pointer-events-auto flex items-center gap-1.5">
              {/* Geometry Mode Selector: Square / 90° L / Partial */}
              <div className="hidden sm:flex items-center bg-[#040A18]/88 border border-[#1B2C4E] rounded-xl p-0.5 text-[10px]">
                {(
                  [
                    { id: 'rect_auto' as VideoScanGeometryMode, label: 'Cuadrado' },
                    { id: 'manhattan' as VideoScanGeometryMode, label: '90° / L' },
                    { id: 'partial' as VideoScanGeometryMode, label: 'Parcial' },
                  ]
                ).map((gm) => (
                  <button
                    key={gm.id}
                    type="button"
                    onClick={() => handleChangeGeometryMode(gm.id)}
                    className={`px-2 py-1 rounded-lg font-semibold transition-colors ${
                      geometryMode === gm.id
                        ? 'bg-cyan-500/30 text-cyan-100 border border-cyan-400/50'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {gm.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
                title={
                  fitMode === 'contain'
                    ? 'Visor completo sin recorte (cambiar a Llenar)'
                    : 'Llenando pantalla (cambiar a Completo sin recorte)'
                }
                className="px-2.5 py-1.5 rounded-xl bg-[#040A18]/86 border border-[#1B2C4E] hover:border-cyan-400 text-[11px] font-semibold text-slate-200 flex items-center gap-1"
              >
                {fitMode === 'contain' ? (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-cyan-300" />
                    <span className="hidden md:inline">Completo</span>
                  </>
                ) : (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 text-cyan-300" />
                    <span className="hidden md:inline">Llenar</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                }}
                aria-label="Cerrar cámara LiDAR"
                className="p-2 rounded-xl bg-[#040A18]/88 border border-[#1B2C4E] hover:border-rose-400 text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* POLYCAM-STYLE LIVE PROGRESS & 4-WALL CHECKLIST BAR */}
          <div className="pointer-events-auto self-center w-full max-w-2xl bg-[#040A18]/86 border border-cyan-500/35 rounded-xl px-3 py-1.5 flex flex-col gap-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-tabular">
              <div className="flex items-center gap-2 text-slate-200">
                <span className="text-cyan-300 font-bold">{stats.coveragePct}%</span>
                <span className="text-emerald-300">△ {stats.meshTris} tris</span>
                <span className="px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-200 border border-blue-400/30">
                  Densidad: {densityLabel}
                </span>
                <span className="hidden sm:inline text-slate-400">
                  {stats.walls} muros · RGB Est.
                </span>
              </div>
              <div className="flex items-center gap-1">
                {(
                  [
                    { label: 'N', val: stats.wallChecklist.north, hex: stats.surfaceColorsHex.northHex },
                    { label: 'E', val: stats.wallChecklist.east, hex: stats.surfaceColorsHex.eastHex },
                    { label: 'S', val: stats.wallChecklist.south, hex: stats.surfaceColorsHex.southHex },
                    { label: 'O', val: stats.wallChecklist.west, hex: stats.surfaceColorsHex.westHex },
                  ]
                ).map((face) => {
                  const ok = face.val >= 60;
                  return (
                    <span
                      key={face.label}
                      className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9px] font-bold ${
                        ok
                          ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                          : 'bg-[#081224] border-[#1B2C4E] text-slate-300'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-sm border border-white/30"
                        style={{ backgroundColor: face.hex }}
                      />
                      {face.label} {ok ? <Check className="w-2.5 h-2.5" /> : `${face.val}%`}
                    </span>
                  );
                })}
              </div>
            </div>
            <div className="w-full h-1.5 bg-[#0A162E] rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-blue-500 transition-all duration-300"
                style={{ width: `${Math.max(2, stats.coveragePct)}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
              <span className="text-cyan-100/90 truncate">{guidanceText}</span>
              <div className="flex items-center gap-1.5 text-[9px] text-slate-300">
                <span className="flex items-center gap-1">
                  <span
                    className="w-2.5 h-2.5 rounded-sm border border-white/40"
                    style={{ backgroundColor: stats.surfaceColorsHex.ceilingHex }}
                  />
                  Techo
                </span>
                <span className="flex items-center gap-1">
                  <span
                    className="w-2.5 h-2.5 rounded-sm border border-white/40"
                    style={{ backgroundColor: stats.surfaceColorsHex.floorHex }}
                  />
                  Piso
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* BOTTOM-LEFT: MULTI-ROOM BUILDING FLOOR PLAN MINI-MAP */}
        <div className="absolute bottom-24 sm:bottom-20 left-2.5 z-10 bg-[#040A18]/88 border border-cyan-500/40 rounded-xl p-2 flex flex-col items-center gap-1">
          <div className="w-full flex items-center justify-between gap-2 text-[9px] font-mono-tabular text-cyan-200">
            <span>PLANTA {completedRooms.length + 1} CTA</span>
            <span>{Math.round(headingDeg)}°</span>
          </div>
          <svg
            width={mapSvgSize}
            height={mapSvgSize}
            viewBox={`0 0 ${mapSvgSize} ${mapSvgSize}`}
            className="rounded bg-[#020611]"
          >
            {/* Completed rooms rendered with real sampled floorHex + straight colored walls */}
            {completedRooms.map((room) => {
              const bx = toSvgX(room.bounds.minX);
              const by = toSvgY(room.bounds.minZ);
              const bw = Math.max(4, toSvgX(room.bounds.maxX) - bx);
              const bh = Math.max(4, toSvgY(room.bounds.maxZ) - by);
              return (
                <g key={room.id}>
                  <rect
                    x={bx}
                    y={by}
                    width={bw}
                    height={bh}
                    fill={room.location.surfaceColors?.floorHex ?? '#1e293b'}
                    fillOpacity={0.55}
                    stroke="#38BDF8"
                    strokeWidth={0.6}
                  />
                  {room.walls.map((w) => (
                    <line
                      key={w.id}
                      x1={toSvgX(w.start.x)}
                      y1={toSvgY(w.start.z)}
                      x2={toSvgX(w.end.x)}
                      y2={toSvgY(w.end.z)}
                      stroke={w.colorHex ?? '#38BDF8'}
                      strokeWidth={2}
                      strokeLinecap="square"
                    />
                  ))}
                  <text
                    x={bx + bw * 0.5}
                    y={by + bh * 0.5 + 2.5}
                    fill="#E2E8F0"
                    fontSize="6.5"
                    textAnchor="middle"
                    fontFamily="monospace"
                  >
                    {room.name.slice(0, 7)}
                  </text>
                </g>
              );
            })}

            {/* Active room live RGB points + crisp straight walls */}
            {stNow.coloredPoints
              .filter((_, i) => i % 14 === 0)
              .slice(-110)
              .map((p, i) => (
                <circle
                  key={i}
                  cx={toSvgX(p.x)}
                  cy={toSvgY(p.z)}
                  r={1.0}
                  fill={`rgb(${Math.round(p.r * 255)},${Math.round(p.g * 255)},${Math.round(p.b * 255)})`}
                />
              ))}
            {stNow.walls.map((w) => (
              <line
                key={w.id}
                x1={toSvgX(w.start.x)}
                y1={toSvgY(w.start.z)}
                x2={toSvgX(w.end.x)}
                y2={toSvgY(w.end.z)}
                stroke={w.colorHex ?? '#22D3EE'}
                strokeWidth={2.4}
                strokeLinecap="square"
              />
            ))}

            {/* Camera position & heading cone */}
            {(() => {
              const cx = toSvgX(activeOriginRef.current.x);
              const cy = toSvgY(activeOriginRef.current.z);
              const rad = (headingDeg * Math.PI) / 180;
              const x1 = cx + Math.sin(rad - 0.45) * 12;
              const y1 = cy - Math.cos(rad - 0.45) * 12;
              const x2 = cx + Math.sin(rad + 0.45) * 12;
              const y2 = cy - Math.cos(rad + 0.45) * 12;
              return (
                <>
                  <polygon points={`${cx},${cy} ${x1},${y1} ${x2},${y2}`} fill="rgba(34,211,238,0.5)" />
                  <circle cx={cx} cy={cy} r={2.4} fill="#FFFFFF" />
                </>
              );
            })()}
          </svg>
          <span className="text-[9px] text-slate-400">
            {imuConnected ? 'Brújula/IMU activa' : autoSweep ? 'Auto-barrido 360°' : 'Ángulo manual'}
          </span>
        </div>

        {/* BOTTOM-RIGHT: ORIENTATION, SCALE & NEXT-ROOM DIRECTION */}
        <div className="hidden sm:flex absolute bottom-20 right-2.5 z-10 bg-[#040A18]/88 border border-[#1B2C4E] rounded-xl p-2.5 flex-col gap-1.5 text-[10px] w-48">
          <div className="flex items-center justify-between text-slate-300">
            <span className="flex items-center gap-1 font-semibold">
              <Compass className="w-3 h-3 text-cyan-300" />
              Orientación
            </span>
            <span className="font-mono-tabular text-cyan-200">{Math.round(headingDeg)}°</span>
          </div>
          {!imuConnected ? (
            <>
              <input
                type="range"
                min={0}
                max={359}
                value={Math.round(headingDeg)}
                onChange={(e) => {
                  setAutoSweep(false);
                  const v = Number(e.target.value);
                  headingRef.current = v;
                  setHeadingDeg(v);
                }}
                aria-label="Ángulo de escaneo"
                className="accent-cyan-400"
              />
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAutoSweep((v) => !v)}
                  className={`flex-1 py-0.5 rounded border text-[10px] font-semibold ${
                    autoSweep
                      ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                      : 'bg-[#091122] border-[#1B2C4E] text-slate-400'
                  }`}
                >
                  {autoSweep ? 'Auto ON' : 'Auto OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => void enableCompassOrientation()}
                  className="px-2 py-0.5 rounded border border-[#1B2C4E] bg-[#091122] text-slate-300 hover:border-cyan-400"
                >
                  IMU
                </button>
              </div>
            </>
          ) : (
            <span className="text-emerald-300 font-medium">Sensor IMU conectado en vivo</span>
          )}
          <div className="flex items-center justify-between text-slate-300 pt-1 border-t border-[#1B2C4E]">
            <span>Escala pared</span>
            <span className="font-mono-tabular text-cyan-200">{baseRangeMeters.toFixed(1)} m</span>
          </div>
          <input
            type="range"
            min={2.2}
            max={7.5}
            step={0.1}
            value={baseRangeMeters}
            onChange={(e) => setBaseRangeMeters(Number(e.target.value))}
            aria-label="Escala de distancia estimada"
            className="accent-emerald-400"
          />
          <div className="flex items-center justify-between text-slate-300 pt-1 border-t border-[#1B2C4E]">
            <span>Siguiente cuarto al</span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                { id: 'north' as CardinalDirection, label: 'N' },
                { id: 'east' as CardinalDirection, label: 'E' },
                { id: 'south' as CardinalDirection, label: 'S' },
                { id: 'west' as CardinalDirection, label: 'O' },
              ]
            ).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setNextRoomDir(d.id)}
                className={`py-0.5 rounded border text-[10px] font-bold ${
                  nextRoomDir === d.id
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100'
                    : 'bg-[#091122] border-[#1B2C4E] text-slate-400'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        {/* BOTTOM FLOATING CONTROL DOCK */}
        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 w-[min(960px,97vw)] bg-[#040A18]/92 border border-cyan-500/40 rounded-2xl px-2.5 py-2 flex flex-wrap items-center justify-center gap-1.5 z-10 shadow-[0_0_24px_rgba(6,182,212,0.22)]">
          {/* 3 Replica Styles */}
          <div className="flex items-center bg-[#081224] border border-[#1B2C4E] rounded-lg p-0.5 text-[10px]">
            {(
              [
                { id: 'simple' as ReplicaRenderStyle, label: 'Paredes' },
                { id: 'detailed' as ReplicaRenderStyle, label: 'Detallado' },
                { id: 'blueprint' as ReplicaRenderStyle, label: 'Blueprint' },
              ]
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => onChangeReplicaStyle(st.id)}
                className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                  replicaStyle === st.id
                    ? st.id === 'blueprint'
                      ? 'bg-cyan-500/30 text-cyan-100'
                      : st.id === 'detailed'
                        ? 'bg-emerald-500/25 text-emerald-100'
                        : 'bg-slate-200/25 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setIsScanning((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 ${
              isScanning
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                : 'bg-cyan-400 hover:bg-cyan-300 text-slate-950'
            }`}
          >
            {isScanning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isScanning ? 'Pausar' : 'Reanudar'}
          </button>

          <button
            type="button"
            onClick={handleResetActiveRoom}
            title="Reiniciar solo el cuarto actual"
            className="px-2 py-1.5 rounded-lg bg-[#091326] border border-[#1B2C4E] hover:border-rose-400 text-slate-200 text-xs font-medium flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleSnapshotAndNextRoom}
            disabled={stats.frames === 0 || stats.walls === 0}
            className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            Siguiente Cuarto
          </button>

          <button
            type="button"
            onClick={handleAppendPartial}
            disabled={stats.frames === 0 || stats.walls === 0}
            title="Agregar solo lo escaneado (uno o más muros) a la escena actual sin borrar nada"
            className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] border border-cyan-400/60 hover:bg-cyan-500/20 disabled:opacity-40 text-cyan-200 text-xs font-semibold"
          >
            Agregar Parcial
          </button>

          {hasExistingScene && (
            <button
              type="button"
              onClick={handleRefineActive}
              disabled={stats.frames === 0 || stats.walls === 0}
              title="Combina los puntos LiDAR y colores RGB reales con el modelo 3D actual sin borrar muebles, cuadros ni ventanas"
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 disabled:opacity-40 ${
                startInRefineMode
                  ? 'bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 shadow-[0_0_14px_rgba(52,211,153,0.4)]'
                  : 'bg-emerald-950/90 border border-emerald-400/70 hover:bg-emerald-900/90 text-emerald-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Refinar IA + LiDAR
            </button>
          )}

          <button
            type="button"
            onClick={handleFinalizeAll}
            disabled={!canFinalize}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 ${
              startInRefineMode
                ? 'bg-[#0B1426] border border-[#1B2C4E] text-slate-200 hover:border-cyan-400'
                : 'bg-gradient-to-r from-emerald-500 to-cyan-400 hover:brightness-110 text-slate-950'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {startInRefineMode
              ? `Crear Nueva Escena (${completedRooms.length + (stats.frames > 0 ? 1 : 0)})`
              : `Finalizar (${completedRooms.length + (stats.frames > 0 ? 1 : 0)}) → 3D`}
          </button>
        </div>
      </div>
    </div>
  );
}
