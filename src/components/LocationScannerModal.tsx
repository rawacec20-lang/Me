import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Layers,
  Map as MapIcon,
  Radar,
  Scan,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  analyze3DSpatialAnomaliesOffline,
  build3DStructureFromAerialPixels,
  generateLocationModelFromScan,
} from '../engine/photogrammetryLidar';
import {
  buildRoomFromCameraCorners,
  buildRoomPolygonVertices,
  computePolygonMetrics,
  ROOM_SHAPES,
  type RoomShapeKind,
  type RoomShapeParams,
} from '../engine/sceneStore';
import {
  ArchitecturalRoomTracer,
  type ArchitecturalCorner,
} from './ArchitecturalRoomTracer';
import type { DepthAcquisitionSource, SpatialScanSnapshot } from '../engine/experimentDb';
import {
  comparePointClouds,
  computeSpatialMetrics,
  detectSpatialPlanes,
  exportPointCloudToPly,
  getDepthSourceLabel,
  parsePointCloudFile,
  type PointCloudComparisonResult,
} from '../engine/spatialAnalysis3D';
import type {
  DefinedMapItem,
  LidarPoint,
  LocationZone,
  PhotogrammetryPoint,
  PhotoScanSlot,
  SpatialAnomaly,
  SpatialAnomalyKind,
  SpatialItemCategory,
  SpatialWorldState,
  WallMaterial,
  WallSegment,
} from '../engine/types';
import { buildRealistic3DModelFromAi } from '../engine/aiRoomModel';
import type { ReplicaRenderStyle } from './SpatialTwinCanvas';
import {
  analyzeSpatialReconstructWithGemini,
  generateAiRoomModelFromPhotos,
} from '../utils/lanSecurityClient';

export interface SavedSceneSummary {
  id: string;
  name: string;
  shapeLabel: string;
  wallCount: number;
  locationCount: number;
}

interface LocationScannerModalProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  deviceId: string;
  lanAuthToken: string | null;
  world: SpatialWorldState;
  savedScans: SpatialScanSnapshot[];
  depthSource: DepthAcquisitionSource;
  sceneId: string;
  sceneName: string;
  savedScenes: SavedSceneSummary[];
  replicaStyle: ReplicaRenderStyle;
  onChangeReplicaStyle: (style: ReplicaRenderStyle) => void;
  autoStartCamera?: boolean;
  onOpenLiveVideoScanner?: () => void;
  onOpen3DReplica?: () => void;
  onQuickAddItem?: (item: {
    name: string;
    category: SpatialItemCategory;
    x: number;
    y: number;
    z: number;
    notes: string;
  }) => void;
  pendingExternalPhoto?: {
    slot: PhotoScanSlot;
    dataUrl: string;
    width: number;
    height: number;
    nonce: number;
  } | null;
  onCreateNewScene: (name?: string, shapeLabel?: string) => void;
  onResetCurrentScene: () => void;
  onSelectScene: (sceneId: string) => void;
  onDeleteScene: (sceneId: string) => void;
  onRenameScene: (sceneId: string, name: string) => void;
  onSaveScanSnapshot: (label: string, depthSource: DepthAcquisitionSource) => void;
  onLoadScanSnapshot: (scan: SpatialScanSnapshot) => void;
  onDeleteScanSnapshot: (scanId: string) => void;
  onApplyComparisonOverlay: (overlay: {
    addedPoints: PhotogrammetryPoint[];
    removedPoints: PhotogrammetryPoint[];
  } | null) => void;
  onApplyReconstruction: (patch: {
    coloredMeshPoints: PhotogrammetryPoint[];
    lidarPoints: LidarPoint[];
    walls: WallSegment[];
    locations?: LocationZone[];
    definedItems?: DefinedMapItem[];
    aerialFloorDataUrl?: string;
    aerialSpanMeters: number;
    anomalies: SpatialAnomaly[];
    depthSource?: DepthAcquisitionSource;
    sceneShapeLabel?: string;
    createAsNewSceneName?: string;
  }) => void;
  onInspectAnomaly: (anomalyId: string) => void;
}

interface CapturedPhotoEntry {
  slot: PhotoScanSlot;
  dataUrl: string;
  width: number;
  height: number;
}

const PHOTO_SLOT_META: Array<{
  slot: PhotoScanSlot;
  title: string;
  subtitle: string;
  accent: string;
}> = [
  {
    slot: 'aerial',
    title: 'Toma Aérea (Superior)',
    subtitle: 'Vista desde arriba / dron / plano de la ubicación',
    accent: 'text-amber-300',
  },
  {
    slot: 'north',
    title: 'Vista Norte (0°)',
    subtitle: 'Pared o frente principal',
    accent: 'text-cyan-300',
  },
  {
    slot: 'east',
    title: 'Vista Este (90°)',
    subtitle: 'Flanco derecho y accesos',
    accent: 'text-emerald-300',
  },
  {
    slot: 'south',
    title: 'Vista Sur (180°)',
    subtitle: 'Zona posterior / pasillo',
    accent: 'text-sky-300',
  },
  {
    slot: 'west',
    title: 'Vista Oeste (270°)',
    subtitle: 'Flanco izquierdo y equipos',
    accent: 'text-violet-300',
  },
  {
    slot: 'detail',
    title: 'Detalle / Punto Crítico',
    subtitle: 'Tablero eléctrico, muro o zona sospechosa',
    accent: 'text-rose-300',
  },
];

function extractImagePixelsFromDataUrl(
  dataUrl: string,
  targetW = 240,
  targetH = 180
): Promise<{
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  jpegBase64: string;
}> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas 2D no disponible'));
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const imgData = ctx.getImageData(0, 0, targetW, targetH);
      const thumbDataUrl = canvas.toDataURL('image/jpeg', 0.82);
      const jpegBase64 = thumbDataUrl.split(',')[1] || '';
      resolve({
        rgba: imgData.data,
        width: targetW,
        height: targetH,
        jpegBase64,
      });
    };
    img.onerror = () => reject(new Error('No se pudo decodificar la imagen seleccionada.'));
    img.src = dataUrl;
  });
}

function fileToSafeDataUrl(file: File): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const maxSide = 960;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const w = Math.max(64, Math.round(img.width * scale));
        const h = Math.max(64, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo procesar la foto.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const safeUrl = canvas.toDataURL('image/jpeg', 0.86);
        resolve({ dataUrl: safeUrl, width: w, height: h });
      };
      img.onerror = () => reject(new Error('Formato de imagen inválido.'));
      img.src = rawUrl;
    };
    reader.onerror = () => reject(new Error('Error leyendo archivo.'));
    reader.readAsDataURL(file);
  });
}

function normalizeAnomalyKind(raw: string): SpatialAnomalyKind {
  switch (raw) {
    case 'cavidad_estructural':
    case 'anomalia_emf':
    case 'emisor_ir_oculto':
    case 'transmision_rf':
    case 'diferencia_aerea':
    case 'obstaculo_no_mapeado':
      return raw;
    default:
      return 'obstaculo_no_mapeado';
  }
}

export function LocationScannerModal({
  open,
  onClose,
  roomId,
  deviceId,
  lanAuthToken,
  world,
  savedScans,
  depthSource,
  sceneId,
  sceneName,
  savedScenes,
  replicaStyle,
  onChangeReplicaStyle,
  autoStartCamera = false,
  onOpenLiveVideoScanner,
  onOpen3DReplica,
  onQuickAddItem,
  pendingExternalPhoto,
  onCreateNewScene,
  onResetCurrentScene,
  onSelectScene,
  onDeleteScene,
  onRenameScene,
  onSaveScanSnapshot,
  onLoadScanSnapshot,
  onDeleteScanSnapshot,
  onApplyComparisonOverlay,
  onApplyReconstruction,
  onInspectAnomaly,
}: LocationScannerModalProps) {
  const [photos, setPhotos] = useState<Partial<Record<PhotoScanSlot, CapturedPhotoEntry>>>(
    () =>
      world.aerialFloorDataUrl
        ? {
            aerial: {
              slot: 'aerial',
              dataUrl: world.aerialFloorDataUrl,
              width: 640,
              height: 480,
            },
          }
        : {}
  );
  const [spanMeters, setSpanMeters] = useState<number>(world.aerialSpanMeters || 14);
  const [activeCameraSlot, setActiveCameraSlot] = useState<PhotoScanSlot | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isReconstructing, setIsReconstructing] = useState<boolean>(false);
  const [isGeneratingAiRoom, setIsGeneratingAiRoom] = useState<boolean>(false);
  const [isAnalyzingAnomalies, setIsAnalyzingAnomalies] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [lidarSampleCount, setLidarSampleCount] = useState<number>(
    world.coloredMeshPoints?.length ?? 0
  );
  const [scanLabelInput, setScanLabelInput] = useState<string>('');
  const [compareScanAId, setCompareScanAId] = useState<string>('');
  const [compareScanBId, setCompareScanBId] = useState<string>('');
  const [autoAlignScans, setAutoAlignScans] = useState<boolean>(true);
  const [comparisonResult, setComparisonResult] = useState<PointCloudComparisonResult | null>(null);

  // Multi-scene bar state
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const [newSceneNameInput, setNewSceneNameInput] = useState<string>('');
  const [editingSceneName, setEditingSceneName] = useState<boolean>(false);
  const [renameDraft, setRenameDraft] = useState<string>(sceneName);

  // Multi-shape room generator state
  const [placeName, setPlaceName] = useState<string>('Sala Principal');
  const [roomShape, setRoomShape] = useState<RoomShapeKind>('rectangular');
  const [widthM, setWidthM] = useState<number>(6);
  const [depthM, setDepthM] = useState<number>(5);
  const [heightM, setHeightM] = useState<number>(2.8);
  const [wingWidthM, setWingWidthM] = useState<number>(3);
  const [wingDepthM, setWingDepthM] = useState<number>(2.6);
  const [wallMaterial, setWallMaterial] = useState<WallMaterial>('concrete');
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetZ, setOffsetZ] = useState<number>(0);
  const [leaveDoorGap, setLeaveDoorGap] = useState<boolean>(true);
  const [cornerHeadingDeg, setCornerHeadingDeg] = useState<number>(0);
  const [cornerDistM, setCornerDistM] = useState<number>(4.2);
  const [cornerSamples, setCornerSamples] = useState<
    Array<{ id: string; headingDeg: number; distanceMeters: number }>
  >([]);
  const [roomBuilderTab, setRoomBuilderTab] = useState<'trace' | 'preset'>('trace');
  const [tracedCorners, setTracedCorners] = useState<ArchitecturalCorner[]>([
    { x: -3, z: -2.5 },
    { x: 3, z: -2.5 },
    { x: 3, z: 2.5 },
    { x: -3, z: 2.5 },
  ]);
  const [tracedClosed, setTracedClosed] = useState<boolean>(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRefs = useRef<Partial<Record<PhotoScanSlot, HTMLInputElement | null>>>({});
  const cloudImportInputRef = useRef<HTMLInputElement | null>(null);
  const lastSceneIdRef = useRef<string>(sceneId);
  const lastPhotoNonceRef = useRef<number>(0);

  const stopCameraStream = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    setRenameDraft(sceneName);
  }, [sceneName]);

  // Reset modal captures cleanly whenever switching to a different scene or after creating a new one
  useEffect(() => {
    if (lastSceneIdRef.current !== sceneId) {
      lastSceneIdRef.current = sceneId;
      setPhotos(
        world.aerialFloorDataUrl
          ? {
              aerial: {
                slot: 'aerial',
                dataUrl: world.aerialFloorDataUrl,
                width: 640,
                height: 480,
              },
            }
          : {}
      );
      setAiSummary(null);
      setComparisonResult(null);
      setStatusMessage(null);
      setCameraError(null);
      setConfirmReset(false);
      setCornerSamples([]);
      setSpanMeters(world.aerialSpanMeters || 14);
      setLidarSampleCount(world.coloredMeshPoints?.length ?? 0);
      setOffsetX(0);
      setOffsetZ(0);
    }
  }, [sceneId, world.aerialFloorDataUrl, world.aerialSpanMeters, world.coloredMeshPoints]);

  // Ingest live photo captured from OpticalCameraView directly into the matching slot
  useEffect(() => {
    if (!pendingExternalPhoto || pendingExternalPhoto.nonce === lastPhotoNonceRef.current) return;
    lastPhotoNonceRef.current = pendingExternalPhoto.nonce;
    setPhotos((prev) => ({
      ...prev,
      [pendingExternalPhoto.slot]: {
        slot: pendingExternalPhoto.slot,
        dataUrl: pendingExternalPhoto.dataUrl,
        width: pendingExternalPhoto.width,
        height: pendingExternalPhoto.height,
      },
    }));
    setStatusMessage(
      `Vista recibida desde la cámara en "${pendingExternalPhoto.slot.toUpperCase()}".`
    );
  }, [pendingExternalPhoto]);

  const autoStartedRef = useRef<boolean>(false);

  const getNextUncapturedSlot = (currentPhotos: Partial<Record<PhotoScanSlot, CapturedPhotoEntry>>): PhotoScanSlot => {
    const order: PhotoScanSlot[] = ['north', 'east', 'south', 'west', 'detail', 'aerial'];
    return order.find((s) => !currentPhotos[s]) ?? 'north';
  };

  useEffect(() => {
    if (!open) {
      autoStartedRef.current = false;
      stopCameraStream();
      setActiveCameraSlot(null);
      setConfirmReset(false);
    } else {
      setLidarSampleCount(world.coloredMeshPoints?.length ?? 0);
      if (autoStartCamera && !autoStartedRef.current) {
        autoStartedRef.current = true;
        const firstSlot = getNextUncapturedSlot(photos);
        window.setTimeout(() => {
          void startLiveCameraForSlot(firstSlot);
        }, 120);
      }
    }
    return () => {
      stopCameraStream();
    };
  }, [open, autoStartCamera, world.coloredMeshPoints?.length]);

  if (!open) return null;

  const startLiveCameraForSlot = async (slot: PhotoScanSlot) => {
    setCameraError(null);
    stopCameraStream();
    setActiveCameraSlot(slot);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Cámara en vivo no disponible en este navegador; usa Subir Foto desde galería o archivo.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      setCameraError('No se pudo abrir la cámara. Verifica permisos o usa "Subir Foto".');
    }
  };

  const captureFromLiveCamera = (autoAdvance = false) => {
    if (!activeCameraSlot || !videoRef.current) return;
    const video = videoRef.current;
    const w = video.videoWidth || 640;
    const h = video.videoHeight || 480;
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(960, w);
    canvas.height = Math.round((Math.min(960, w) * h) / Math.max(1, w));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const capturedSlot = activeCameraSlot;
    const nextPhotos: Partial<Record<PhotoScanSlot, CapturedPhotoEntry>> = {
      ...photos,
      [capturedSlot]: {
        slot: capturedSlot,
        dataUrl,
        width: canvas.width,
        height: canvas.height,
      },
    };
    setPhotos(nextPhotos);

    const wallOrder: PhotoScanSlot[] = ['north', 'east', 'south', 'west', 'detail'];
    const remaining = wallOrder.find((s) => !nextPhotos[s]);
    if (autoAdvance && remaining) {
      setActiveCameraSlot(remaining);
      setStatusMessage(
        `Vista "${capturedSlot.toUpperCase()}" capturada. Ahora apunta hacia "${remaining.toUpperCase()}" y vuelve a capturar.`
      );
    } else {
      stopCameraStream();
      setActiveCameraSlot(null);
      setStatusMessage(
        remaining
          ? `Foto capturada para "${capturedSlot.toUpperCase()}".`
          : `¡Listo! Vistas capturadas. Pulsa "Generar Réplica 3D Ahora" para ver el modelo.`
      );
    }
  };

  const handleUploadSlotFile = async (slot: PhotoScanSlot, file: File | undefined) => {
    if (!file) return;
    setCameraError(null);
    try {
      const parsed = await fileToSafeDataUrl(file);
      setPhotos((prev) => ({
        ...prev,
        [slot]: {
          slot,
          dataUrl: parsed.dataUrl,
          width: parsed.width,
          height: parsed.height,
        },
      }));
      setStatusMessage(`Imagen cargada en "${slot.toUpperCase()}" (${parsed.width}x${parsed.height}).`);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Error al procesar imagen.');
    }
  };

  const buildActiveRoomShapeParams = (): RoomShapeParams => {
    const safeName = placeName.trim() || `Cuarto ${world.locations.length + 1}`;
    if (roomBuilderTab === 'trace' && tracedCorners.length >= 3) {
      return {
        name: safeName,
        shape: 'polygon',
        widthM,
        depthM,
        heightM,
        material: wallMaterial,
        offsetX,
        offsetZ,
        polygonPoints: tracedCorners,
        leaveDoorGap,
        notes: `Trazo arquitectónico (${tracedCorners.length} esquinas marcadas)`,
      };
    }
    return {
      name: safeName,
      shape: roomShape,
      widthM,
      depthM,
      heightM,
      wingWidthM,
      wingDepthM,
      material: wallMaterial,
      offsetX,
      offsetZ,
      polygonPoints:
        roomShape === 'polygon' && cornerSamples.length >= 3
          ? cornerSamples.map((s) => {
              const rad = (s.headingDeg * Math.PI) / 180;
              return {
                x: Number((Math.sin(rad) * s.distanceMeters).toFixed(2)),
                z: Number((-Math.cos(rad) * s.distanceMeters).toFixed(2)),
              };
            })
          : roomShape === 'polygon' && tracedCorners.length >= 3
            ? tracedCorners
            : undefined,
      leaveDoorGap,
    };
  };

  const handleGenerateRoomModel = async (
    mode: 'append' | 'new_scene',
    jumpTo3DReplica = false
  ) => {
    setIsReconstructing(true);
    setCameraError(null);
    try {
      const entries = Object.values(photos).filter((p): p is CapturedPhotoEntry => Boolean(p));
      const directionalSamples: Array<{
        slot: Exclude<PhotoScanSlot, 'aerial'>;
        rgba: Uint8ClampedArray;
        width: number;
        height: number;
      }> = [];
      let aerialSample: { rgba: Uint8ClampedArray; width: number; height: number } | undefined;
      let nextAerialDataUrl = mode === 'new_scene' ? undefined : world.aerialFloorDataUrl;

      for (const entry of entries) {
        const px = await extractImagePixelsFromDataUrl(entry.dataUrl, 240, 180);
        if (entry.slot === 'aerial') {
          nextAerialDataUrl = entry.dataUrl;
          aerialSample = { rgba: px.rgba, width: px.width, height: px.height };
        } else {
          directionalSamples.push({
            slot: entry.slot,
            rgba: px.rgba,
            width: px.width,
            height: px.height,
          });
        }
      }

      const shapeParams = buildActiveRoomShapeParams();
      const rebuilt =
        roomBuilderTab === 'preset' && roomShape === 'polygon' && cornerSamples.length >= 3 && entries.length === 0
          ? {
              ...buildRoomFromCameraCorners({
                name: shapeParams.name,
                samples: cornerSamples,
                heightM,
                material: wallMaterial,
                offsetX,
                offsetZ,
                leaveDoorGap,
              }),
              depthSource: 'measured_geometry' as const,
              depthDisclaimer: 'Polígono generado desde lecturas de brújula/distancia.',
            }
          : generateLocationModelFromScan({
              roomShape: shapeParams,
              directionalSamples,
              aerialSample,
            });

      const nextWalls =
        mode === 'new_scene' ? rebuilt.walls : [...world.walls, ...rebuilt.walls];
      const nextLocations =
        mode === 'new_scene' ? [rebuilt.location] : [...world.locations, rebuilt.location];
      const nextColored =
        mode === 'new_scene'
          ? rebuilt.coloredPoints
          : [...world.coloredMeshPoints, ...rebuilt.coloredPoints].slice(-3600);
      const nextLidar =
        mode === 'new_scene'
          ? rebuilt.lidarPoints
          : [...world.realPointCloud, ...rebuilt.lidarPoints].slice(-2800);

      const previewWorld: SpatialWorldState = {
        ...world,
        walls: nextWalls,
        locations: nextLocations,
        coloredMeshPoints: nextColored,
        realPointCloud: nextLidar,
        aerialFloorDataUrl: nextAerialDataUrl,
        aerialSpanMeters: Math.max(spanMeters, Math.round(Math.max(widthM, depthM) * 1.4)),
        lidarOverlayEnabled: true,
      };
      const offlineAnomalies = analyze3DSpatialAnomaliesOffline(previewWorld);

      onApplyReconstruction({
        coloredMeshPoints: nextColored,
        lidarPoints: nextLidar,
        walls: nextWalls,
        locations: nextLocations,
        aerialFloorDataUrl: nextAerialDataUrl,
        aerialSpanMeters: previewWorld.aerialSpanMeters,
        anomalies: offlineAnomalies,
        depthSource: rebuilt.depthSource === 'measured_geometry' ? 'imported_point_cloud' : 'monocular_estimated',
        sceneShapeLabel: rebuilt.shapeLabel,
        createAsNewSceneName: mode === 'new_scene' ? shapeParams.name : undefined,
      });

      setLidarSampleCount(nextColored.length);
      if (mode === 'append') {
        setOffsetX((prev) => Number(Math.min(18, prev + Math.max(3, widthM * 0.65)).toFixed(1)));
      }
      setStatusMessage(
        `${mode === 'new_scene' ? 'Nuevo modelo creado' : 'Locación agregada'}: "${rebuilt.location.name}" (${rebuilt.shapeLabel} · ${rebuilt.areaM2} m² · ${rebuilt.volumeM3} m³ · ${rebuilt.walls.length} muros). ${rebuilt.depthDisclaimer}`
      );
      if (jumpTo3DReplica) {
        stopCameraStream();
        setActiveCameraSlot(null);
        onOpen3DReplica?.();
        onClose();
      }
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'No se pudo generar el cuarto 3D.');
    } finally {
      setIsReconstructing(false);
    }
  };

  const handleGenerateAiRealisticRoom = async (jumpTo3D = true) => {
    const entries = Object.values(photos).filter((p): p is CapturedPhotoEntry => Boolean(p));
    if (entries.length === 0) {
      setCameraError(
        'Sube o captura al menos 1 foto plana de referencia del espacio para que la IA estime las medidas y construya el modelo 3D realista.'
      );
      return;
    }

    setIsGeneratingAiRoom(true);
    setCameraError(null);
    setStatusMessage('Analizando tus fotos planas con IA para estimar medidas, colores y muebles...');
    try {
      const imagesPayload: Array<{
        slot: string;
        base64: string;
        mimeType: 'image/jpeg' | 'image/png';
      }> = [];
      const directionalSamples: Array<{
        slot: Exclude<PhotoScanSlot, 'aerial'>;
        rgba: Uint8ClampedArray;
        width: number;
        height: number;
      }> = [];
      let aerialSample: { rgba: Uint8ClampedArray; width: number; height: number } | undefined;
      let nextAerialDataUrl: string | undefined;

      for (const entry of entries.slice(0, 6)) {
        const aiPx = await extractImagePixelsFromDataUrl(entry.dataUrl, 640, 480);
        if (aiPx.jpegBase64) {
          imagesPayload.push({
            slot: entry.slot,
            base64: aiPx.jpegBase64,
            mimeType: 'image/jpeg',
          });
        }
        const texPx = await extractImagePixelsFromDataUrl(entry.dataUrl, 240, 180);
        if (entry.slot === 'aerial') {
          nextAerialDataUrl = entry.dataUrl;
          aerialSample = { rgba: texPx.rgba, width: texPx.width, height: texPx.height };
        } else {
          directionalSamples.push({
            slot: entry.slot,
            rgba: texPx.rgba,
            width: texPx.width,
            height: texPx.height,
          });
        }
      }

      const estimation = await generateAiRoomModelFromPhotos({
        roomId,
        token: lanAuthToken,
        deviceId,
        roomName: placeName.trim() || undefined,
        images: imagesPayload,
      });

      const built = buildRealistic3DModelFromAi({
        estimation,
        directionalSamples,
        aerialSample,
      });

      setPlaceName(estimation.roomName);
      setWidthM(estimation.widthMeters);
      setDepthM(estimation.depthMeters);
      setHeightM(estimation.heightMeters);
      setWallMaterial(estimation.wallMaterial);
      onChangeReplicaStyle('detailed');

      const previewWorld: SpatialWorldState = {
        ...world,
        walls: built.walls,
        locations: [built.location],
        definedItems: built.definedItems,
        coloredMeshPoints: built.coloredPoints,
        realPointCloud: built.lidarPoints,
        aerialFloorDataUrl: nextAerialDataUrl,
        aerialSpanMeters: Math.max(10, Math.ceil(Math.max(estimation.widthMeters, estimation.depthMeters) * 1.4)),
        lidarOverlayEnabled: true,
      };
      const offlineAnomalies = analyze3DSpatialAnomaliesOffline(previewWorld);

      onApplyReconstruction({
        coloredMeshPoints: built.coloredPoints,
        lidarPoints: built.lidarPoints,
        walls: built.walls,
        locations: [built.location],
        definedItems: built.definedItems,
        aerialFloorDataUrl: nextAerialDataUrl,
        aerialSpanMeters: previewWorld.aerialSpanMeters,
        anomalies: offlineAnomalies,
        depthSource: 'monocular_estimated',
        sceneShapeLabel: built.shapeLabel,
        createAsNewSceneName: estimation.roomName,
      });

      const detailCount = built.walls.reduce((sum, w) => sum + (w.details?.length ?? 0), 0);
      setLidarSampleCount(built.coloredPoints.length);
      setAiSummary(
        `${estimation.architecturalSummary} Medidas IA (${estimation.measurementConfidence}): ${estimation.widthMeters.toFixed(1)}×${estimation.depthMeters.toFixed(1)}×${estimation.heightMeters.toFixed(1)} m (${built.areaM2} m²). ${estimation.estimationNotes}`
      );
      setStatusMessage(
        `Réplica 3D realista generada: "${estimation.roomName}" · ${estimation.widthMeters.toFixed(1)}×${estimation.depthMeters.toFixed(1)}×${estimation.heightMeters.toFixed(1)} m · ${built.definedItems.length} mueble(s) con volumen y ${detailCount} detalle(s) de pared. Puedes refinar colores y puntos con "Refinar con LiDAR" o medir esquinas.`
      );
      if (jumpTo3D) {
        stopCameraStream();
        setActiveCameraSlot(null);
        onOpen3DReplica?.();
        onClose();
      }
    } catch (err) {
      setStatusMessage(null);
      setCameraError(
        err instanceof Error
          ? err.message
          : 'No se pudo generar el modelo 3D realista por IA.'
      );
    } finally {
      setIsGeneratingAiRoom(false);
    }
  };

  const handleBuildDetailed3DModel = async () => {
    const entries = Object.values(photos).filter((p): p is CapturedPhotoEntry => Boolean(p));
    if (entries.length === 0 && world.realPointCloud.length === 0) {
      setCameraError('Captura o sube al menos una foto/toma aérea, o usa "Agregar Cuarto a Escena".');
      return;
    }

    setIsReconstructing(true);
    setCameraError(null);
    try {
      const directionalSamples: Array<{
        slot: Exclude<PhotoScanSlot, 'aerial'>;
        rgba: Uint8ClampedArray;
        width: number;
        height: number;
      }> = [];
      let aerialSample: { rgba: Uint8ClampedArray; width: number; height: number } | undefined;
      let nextAerialDataUrl = world.aerialFloorDataUrl;
      let aerialWalls: WallSegment[] = [];

      for (const entry of entries) {
        const px = await extractImagePixelsFromDataUrl(entry.dataUrl, 240, 180);
        if (entry.slot === 'aerial') {
          nextAerialDataUrl = entry.dataUrl;
          aerialSample = { rgba: px.rgba, width: px.width, height: px.height };
          const aerialRes = build3DStructureFromAerialPixels({
            rgba: px.rgba,
            width: px.width,
            height: px.height,
            spanMeters,
          });
          aerialWalls = aerialRes.inferredWalls;
        } else {
          directionalSamples.push({
            slot: entry.slot,
            rgba: px.rgba,
            width: px.width,
            height: px.height,
          });
        }
      }

      const shapeParams = buildActiveRoomShapeParams();
      const rebuilt = generateLocationModelFromScan({
        roomShape: shapeParams,
        directionalSamples,
        aerialSample,
      });

      const mergedColored = [...rebuilt.coloredPoints];
      for (const lp of world.realPointCloud.slice(-300)) {
        mergedColored.push({ x: lp.x, y: lp.y, z: lp.z, r: 0.14, g: 0.83, b: 0.93 });
      }
      const cappedColored = mergedColored.slice(-3800);
      const existingNonAutoWalls = world.walls.filter(
        (w) => !w.id.startsWith('wall-photo-') && !w.id.startsWith('wall-aerial-')
      );
      const nextWalls =
        existingNonAutoWalls.length === 0
          ? [...rebuilt.walls, ...aerialWalls]
          : [...existingNonAutoWalls, ...rebuilt.walls, ...aerialWalls];
      const nextLocations = world.locations.some((l) => l.name === rebuilt.location.name)
        ? world.locations
        : [...world.locations, rebuilt.location];

      const nextWorldPreview: SpatialWorldState = {
        ...world,
        coloredMeshPoints: cappedColored,
        realPointCloud: [...world.realPointCloud.slice(-450), ...rebuilt.lidarPoints].slice(-1600),
        walls: nextWalls,
        locations: nextLocations,
        aerialFloorDataUrl: nextAerialDataUrl,
        aerialSpanMeters: spanMeters,
        lidarOverlayEnabled: true,
      };
      const offlineAnomalies = analyze3DSpatialAnomaliesOffline(nextWorldPreview);

      onApplyReconstruction({
        coloredMeshPoints: cappedColored,
        lidarPoints: nextWorldPreview.realPointCloud,
        walls: nextWalls,
        locations: nextLocations,
        aerialFloorDataUrl: nextAerialDataUrl,
        aerialSpanMeters: spanMeters,
        anomalies: offlineAnomalies,
        depthSource: 'monocular_estimated',
        sceneShapeLabel: rebuilt.shapeLabel,
      });

      setLidarSampleCount(cappedColored.length);
      setStatusMessage(
        `Modelo "${rebuilt.location.name}" (${rebuilt.shapeLabel} · ${rebuilt.areaM2} m²) reconstruido: ${cappedColored.length} pts, ${nextWalls.length} muros y ${offlineAnomalies.length} alertas. ${rebuilt.depthDisclaimer}`
      );
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Fallo reconstruyendo modelo 3D.');
    } finally {
      setIsReconstructing(false);
    }
  };

  const handleImportPointCloudFile = async (file: File | undefined) => {
    if (!file) return;
    setCameraError(null);
    try {
      const rawText = await file.text();
      const parsed = parsePointCloudFile(rawText, file.name);
      const nextLidar: LidarPoint[] = parsed.points.slice(0, 1200).map((p) => ({
        x: p.x,
        y: p.y,
        z: p.z,
        intensity: 0.85,
      }));
      const nextWorldPreview: SpatialWorldState = {
        ...world,
        coloredMeshPoints: parsed.points,
        realPointCloud: nextLidar,
        lidarOverlayEnabled: true,
      };
      const offlineAnomalies = analyze3DSpatialAnomaliesOffline(nextWorldPreview);
      onApplyReconstruction({
        coloredMeshPoints: parsed.points,
        lidarPoints: nextLidar,
        walls: world.walls,
        aerialFloorDataUrl: world.aerialFloorDataUrl,
        aerialSpanMeters: spanMeters,
        anomalies: offlineAnomalies,
        depthSource: 'imported_point_cloud',
      });
      setLidarSampleCount(parsed.points.length);
      setStatusMessage(
        `Nube .${parsed.format.toUpperCase()} importada (${parsed.points.length} puntos reales de escáner externo).`
      );
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'No se pudo leer la nube de puntos.');
    }
  };

  const handleExportCurrentPly = () => {
    const pts = world.coloredMeshPoints;
    if (pts.length === 0) {
      setCameraError('No hay puntos 3D generados o importados para exportar a .PLY.');
      return;
    }
    const ply = exportPointCloudToPly(pts);
    const blob = new Blob([ply], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `OMNISCAN-3D-${roomId}-${new Date().toISOString().slice(0, 10)}.ply`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatusMessage(`Nube exportada en formato ASCII PLY (${pts.length} vértices).`);
  };

  const handleRunTwoScanComparison = () => {
    const scanA = savedScans.find((s) => s.id === compareScanAId);
    const scanB =
      compareScanBId === '__CURRENT__'
        ? ({
            id: '__CURRENT__',
            label: 'Escaneo Actual',
            points: world.coloredMeshPoints,
          } as Pick<SpatialScanSnapshot, 'id' | 'label' | 'points'>)
        : savedScans.find((s) => s.id === compareScanBId);

    if (!scanA || !scanB) {
      setCameraError('Selecciona dos escaneos para alinear y comparar cambios 3D.');
      return;
    }
    setCameraError(null);
    const res = comparePointClouds({
      scanALabel: scanA.label,
      scanAPoints: scanA.points,
      scanBLabel: scanB.label,
      scanBPoints: scanB.points,
      thresholdMeters: 0.35,
      autoAlign: autoAlignScans,
    });
    setComparisonResult(res);
    onApplyComparisonOverlay({
      addedPoints: res.addedPoints,
      removedPoints: res.removedPoints,
    });
    setStatusMessage(
      `Comparación 3D: RMS ${res.rmsDeviationM}m · ${res.addedPoints.length} pts nuevos (verde) · ${res.removedPoints.length} pts ausentes (rojo).`
    );
  };

  const handleAnalyzeAnomalies = async () => {
    setIsAnalyzingAnomalies(true);
    setCameraError(null);
    const offlineAnomalies = analyze3DSpatialAnomaliesOffline(world);

    const entries = Object.values(photos).filter((p): p is CapturedPhotoEntry => Boolean(p));
    if (entries.length === 0) {
      onApplyReconstruction({
        coloredMeshPoints: world.coloredMeshPoints,
        lidarPoints: world.realPointCloud,
        walls: world.walls,
        aerialFloorDataUrl: world.aerialFloorDataUrl,
        aerialSpanMeters: spanMeters,
        anomalies: offlineAnomalies,
      });
      setStatusMessage(
        `Análisis local LiDAR/EMF/RF completado: ${offlineAnomalies.length} anormalidades detectadas.`
      );
      setIsAnalyzingAnomalies(false);
      return;
    }

    try {
      const imagesPayload: Array<{
        slot: string;
        base64: string;
        mimeType: 'image/jpeg' | 'image/png';
      }> = [];
      for (const entry of entries.slice(0, 6)) {
        const px = await extractImagePixelsFromDataUrl(entry.dataUrl, 480, 360);
        if (px.jpegBase64) {
          imagesPayload.push({
            slot: entry.slot,
            base64: px.jpegBase64,
            mimeType: 'image/jpeg',
          });
        }
      }

      const telemetrySummary = [
        `Muros: ${world.walls.length}`,
        `Emisores activos: ${world.emitters.length}`,
        `Personas/ecos tras muro: ${world.humans.filter((h) => h.behindWall).length}`,
        `Alertas offline previas: ${offlineAnomalies.map((a) => a.title).join('; ') || 'ninguna'}`,
      ].join(' | ');

      const aiRes = await analyzeSpatialReconstructWithGemini({
        roomId,
        token: lanAuthToken,
        deviceId,
        spanMeters,
        telemetrySummary,
        images: imagesPayload,
      });

      const now = Date.now();
      const aiAnomalies: SpatialAnomaly[] = aiRes.anomalies.map((a, idx) => ({
        id: `anom-ai-${now}-${idx}`,
        title: a.title,
        kind: normalizeAnomalyKind(a.kind),
        severity: a.severity,
        position: {
          x: Number(Math.max(-spanMeters / 2, Math.min(spanMeters / 2, a.x)).toFixed(2)),
          y: Number(Math.max(0.2, Math.min(4.0, a.y)).toFixed(2)),
          z: Number(Math.max(-spanMeters / 2, Math.min(spanMeters / 2, a.z)).toFixed(2)),
        },
        detail: a.detail,
        recommendation: a.recommendation,
        source: 'gemini_3d_ai',
        detectedAt: now,
      }));

      const newZones: LocationZone[] = aiRes.detectedZones.map((z, idx) => ({
        id: `loc-ai-${now}-${idx}`,
        name: z.name,
        center: {
          x: Number(Math.max(-8, Math.min(8, z.x)).toFixed(2)),
          z: Number(Math.max(-8, Math.min(8, z.z)).toFixed(2)),
        },
        radiusMeters: Math.max(1.2, Math.min(5, z.radiusMeters)),
        colorHex: idx % 2 === 0 ? '#06B6D4' : '#10B981',
        notes: 'Detectado desde toma aérea/fotos 3D',
        createdAt: now,
      }));

      const combinedAnomalies = [...aiAnomalies, ...offlineAnomalies].slice(0, 30);
      const mergedLocations =
        newZones.length > 0
          ? [...world.locations, ...newZones.filter((nz) => !world.locations.some((ol) => ol.name === nz.name))]
          : world.locations;

      onApplyReconstruction({
        coloredMeshPoints: world.coloredMeshPoints,
        lidarPoints: world.realPointCloud,
        walls: world.walls,
        locations: mergedLocations,
        aerialFloorDataUrl: world.aerialFloorDataUrl,
        aerialSpanMeters: spanMeters,
        anomalies: combinedAnomalies,
      });
      setAiSummary(aiRes.spatialSummary);
      setStatusMessage(
        `Análisis IA + LiDAR completo: ${combinedAnomalies.length} anormalidades y ${newZones.length} zonas sugeridas.`
      );
    } catch (err) {
      // Fall back cleanly to offline anomaly analysis and show exact reason
      onApplyReconstruction({
        coloredMeshPoints: world.coloredMeshPoints,
        lidarPoints: world.realPointCloud,
        walls: world.walls,
        aerialFloorDataUrl: world.aerialFloorDataUrl,
        aerialSpanMeters: spanMeters,
        anomalies: offlineAnomalies,
      });
      const reason = err instanceof Error ? err.message : 'Sin conexión a Gemini';
      setStatusMessage(
        `Análisis offline completado (${offlineAnomalies.length} anormalidades). IA en la nube: ${reason}`
      );
    } finally {
      setIsAnalyzingAnomalies(false);
    }
  };

  const photoCount = Object.values(photos).filter(Boolean).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Reconstrucción 3D LiDAR, Fotos y Toma Aérea"
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto bg-[#0B101B] border border-[#1B2538] rounded-xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3 border-b border-[#1B2538] pb-3">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-50 flex items-center gap-2">
              <Camera className="w-5 h-5 text-cyan-400" />
              Escáner de Cámara → Réplica 3D del Lugar
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Activa tu cámara, captura las vistas del cuarto, elige el estilo visual (Solo Paredes, Detallado o Blueprint transparente) y genera la réplica 3D al instante.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar escáner 3D"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* HERO: Quick Live Camera → 3D Replica Flow */}
        <section className="rounded-xl bg-gradient-to-br from-[#071426] via-[#091122] to-[#0B1429] border border-cyan-500/45 p-3.5 sm:p-4 flex flex-col gap-3 shadow-[0_0_24px_rgba(6,182,212,0.12)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-cyan-200 flex items-center gap-1.5">
                <Scan className="w-4 h-4 text-cyan-400" />
                Paso 1 · Elige el estilo de tu réplica 3D
              </h3>
              <p className="text-[11px] text-slate-400">
                Puedes cambiar entre estos 3 estilos en cualquier momento dentro del visor 3D.
              </p>
            </div>
            <span className="text-[10px] font-mono-tabular px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/40 text-cyan-200">
              {photoCount} vista(s) capturada(s)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                {
                  id: 'simple' as ReplicaRenderStyle,
                  title: 'Solo Paredes',
                  desc: 'Modelo limpio y sencillo: muros y piso sin ruido visual.',
                  accent: 'border-slate-300/70 bg-slate-800/60 text-slate-100',
                },
                {
                  id: 'detailed' as ReplicaRenderStyle,
                  title: 'Detallado (Muebles y Texturas)',
                  desc: 'Paredes texturizadas, malla/fotos a color y objetos 3D.',
                  accent: 'border-emerald-400/80 bg-emerald-500/15 text-emerald-100',
                },
                {
                  id: 'blueprint' as ReplicaRenderStyle,
                  title: 'Blueprint Transparente',
                  desc: 'Plano azul/cian translúcido estilo rayos X CAD.',
                  accent: 'border-cyan-400/85 bg-cyan-500/20 text-cyan-100',
                },
              ]
            ).map((opt) => {
              const active = replicaStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeReplicaStyle(opt.id)}
                  className={`text-left rounded-lg border p-2.5 transition-all ${
                    active
                      ? `${opt.accent} ring-1 ring-white/25`
                      : 'border-[#1B2C4E] bg-[#060C18] text-slate-300 hover:border-cyan-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold">{opt.title}</span>
                    {active && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1">{opt.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-end gap-2 pt-1">
            <div className="flex-1 min-w-[160px]">
              <label className="text-[10px] font-mono-tabular uppercase text-slate-400 block mb-1">
                Nombre del lugar
              </label>
              <input
                type="text"
                value={placeName}
                onChange={(e) => setPlaceName(e.target.value)}
                placeholder="Ej: Sala Principal, Cuarto 1..."
                className="w-full bg-[#060B16] border border-[#1B2C4E] focus:border-cyan-400 rounded-lg px-2.5 py-2 text-xs text-slate-100 focus:outline-none"
              />
            </div>

            {onOpenLiveVideoScanner && (
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setActiveCameraSlot(null);
                  onClose();
                  onOpenLiveVideoScanner();
                }}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 text-slate-950 text-xs font-bold flex items-center gap-1.5 shadow-[0_0_16px_rgba(34,211,238,0.35)]"
              >
                <Camera className="w-4 h-4" />
                Video LiDAR en Vivo (Pantalla Completa)
              </button>
            )}

            {!activeCameraSlot ? (
              <button
                type="button"
                onClick={() => void startLiveCameraForSlot(getNextUncapturedSlot(photos))}
                className="px-3.5 py-2 rounded-lg border border-cyan-400/60 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-100 text-xs font-semibold flex items-center gap-1.5"
              >
                <Scan className="w-4 h-4 text-cyan-300" />
                Fotos por Ángulo
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setActiveCameraSlot(null);
                }}
                className="px-3 py-2 rounded-lg border border-rose-400/50 bg-rose-950/50 text-rose-200 text-xs font-semibold"
              >
                Apagar Cámara
              </button>
            )}

            <button
              type="button"
              onClick={() => fileInputRefs.current[activeCameraSlot ?? getNextUncapturedSlot(photos)]?.click()}
              className="px-3 py-2 rounded-lg border border-[#1B2C4E] bg-[#060C18] hover:border-cyan-400 text-slate-200 text-xs font-medium flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-300" />
              Subir Foto
            </button>

            <button
              type="button"
              disabled={isGeneratingAiRoom || photoCount === 0}
              onClick={() => void handleGenerateAiRealisticRoom(true)}
              title="Envía las fotos planas subidas a Gemini IA para calcular medidas automáticas, colores reales y muebles en 3D"
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-violet-500 via-fuchsia-500 to-cyan-400 hover:brightness-110 disabled:opacity-45 text-white text-xs font-bold flex items-center gap-1.5 shadow-[0_0_18px_rgba(168,85,247,0.35)]"
            >
              <Sparkles className="w-4 h-4" />
              {isGeneratingAiRoom
                ? 'Calculando medidas IA...'
                : `Modelo 3D Realista IA (${photoCount})`}
            </button>

            <button
              type="button"
              disabled={isReconstructing}
              onClick={() => void handleGenerateRoomModel('new_scene', true)}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-400 hover:brightness-110 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center gap-1.5 shadow-[0_0_16px_rgba(16,185,129,0.28)]"
            >
              <Sparkles className="w-4 h-4" />
              {isReconstructing ? 'Generando...' : 'Generar Réplica 3D Ahora'}
            </button>
          </div>

          {activeCameraSlot && (
            <div className="bg-[#050A14] border border-cyan-400/70 rounded-xl p-3 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-cyan-300 font-bold flex items-center gap-1.5">
                  <Camera className="w-4 h-4" />
                  Cámara activa · Capturando: {activeCameraSlot.toUpperCase()}
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {(['north', 'east', 'south', 'west', 'detail'] as PhotoScanSlot[]).map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => setActiveCameraSlot(slot)}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular border ${
                        activeCameraSlot === slot
                          ? 'bg-cyan-500 text-slate-950 border-cyan-300 font-bold'
                          : photos[slot]
                            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                            : 'bg-[#091122] text-slate-400 border-[#1B2C4E]'
                      }`}
                    >
                      {slot === 'north'
                        ? 'N'
                        : slot === 'east'
                          ? 'E'
                          : slot === 'south'
                            ? 'S'
                            : slot === 'west'
                              ? 'O'
                              : 'Det'}
                      {photos[slot] ? ' ✓' : ''}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative rounded-lg overflow-hidden border border-[#1B2C4E] bg-black flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className="w-full max-h-[65vh] object-contain"
                />
                <div className="pointer-events-none absolute inset-3 border border-dashed border-cyan-400/45 rounded-lg" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => captureFromLiveCamera(true)}
                  className="flex-1 min-w-[180px] py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <Scan className="w-4 h-4" />
                  Capturar Vista y Avanzar ({activeCameraSlot.toUpperCase()})
                </button>
                <button
                  type="button"
                  disabled={isReconstructing}
                  onClick={() => void handleGenerateRoomModel('new_scene', true)}
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold"
                >
                  Listo → Ver Réplica 3D
                </button>
              </div>
            </div>
          )}

          {cameraError && (
            <div className="bg-rose-950/70 border border-rose-500/60 rounded-md px-3 py-2 text-xs text-rose-200 flex items-center justify-between gap-2">
              <span>{cameraError}</span>
              <button
                type="button"
                onClick={() => fileInputRefs.current[activeCameraSlot ?? 'north']?.click()}
                className="px-2 py-1 rounded bg-rose-500/30 border border-rose-400/50 text-rose-100 text-[11px] font-semibold shrink-0"
              >
                Subir Foto
              </button>
            </div>
          )}
          {statusMessage && (
            <div className="bg-emerald-950/60 border border-emerald-500/50 rounded-md px-3 py-2 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {/* Optional explicit furniture/object quick-place for Detailed & Blueprint modes */}
          {onQuickAddItem && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#1B2C4E]/80 text-[11px]">
              <span className="text-slate-400 mr-1">Agregar mueble/objeto real (opcional):</span>
              {(
                [
                  { label: 'Mesa', name: 'Mesa', category: 'mobiliario' as SpatialItemCategory, y: 0.75 },
                  { label: 'Sofá', name: 'Sofá', category: 'mobiliario' as SpatialItemCategory, y: 0.45 },
                  { label: 'Cama', name: 'Cama', category: 'mobiliario' as SpatialItemCategory, y: 0.45 },
                  { label: 'Silla', name: 'Silla', category: 'persona_puesto' as SpatialItemCategory, y: 0.5 },
                  { label: 'Puerta', name: 'Puerta', category: 'puerta_acceso' as SpatialItemCategory, y: 1.0 },
                  { label: 'Cámara', name: 'Cámara', category: 'camara_sensor' as SpatialItemCategory, y: 1.8 },
                ]
              ).map((preset, idx) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    const spread = (world.definedItems.length % 5) - 2;
                    onQuickAddItem({
                      name: `${preset.name} ${world.definedItems.length + 1}`,
                      category: preset.category,
                      x: Number((spread * 1.1).toFixed(1)),
                      y: preset.y,
                      z: Number((((idx % 2 === 0 ? -1 : 1) * 1.0)).toFixed(1)),
                      notes: 'Agregado manualmente desde escáner 3D',
                    });
                    if (replicaStyle === 'simple') onChangeReplicaStyle('detailed');
                    setStatusMessage(
                      `"${preset.name}" añadido. Visible en los estilos Detallado y Blueprint.`
                    );
                  }}
                  className="px-2 py-1 rounded-md bg-[#060C18] border border-[#1B2C4E] hover:border-cyan-400 text-slate-200 font-medium"
                >
                  + {preset.label}
                </button>
              ))}
            </div>
          )}
          <p className="text-[10px] text-slate-500">
            Nota técnica: Las fotos RGB estiman textura y relieve aproximado (reconstrucción monocular estimada), no reemplazan profundidad LiDAR ToF de hardware.
          </p>
        </section>

        {/* Multi-Scene Manager Bar: Switch, Rename, New, Reset, Clear Photos */}
        <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-[10px] font-mono-tabular uppercase text-slate-400">
                Modelo / Escena:
              </span>
              <select
                value={sceneId}
                onChange={(e) => onSelectScene(e.target.value)}
                aria-label="Seleccionar escena guardada"
                className="bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1 text-xs text-cyan-200 max-w-[230px]"
              >
                {savedScenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name} ({sc.wallCount} muros · {sc.locationCount} loc.)
                  </option>
                ))}
              </select>

              {editingSceneName ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    className="bg-[#0B101B] border border-cyan-500 rounded px-2 py-1 text-xs text-slate-100 w-36"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (renameDraft.trim()) onRenameScene(sceneId, renameDraft.trim());
                      setEditingSceneName(false);
                    }}
                    className="px-2 py-1 rounded bg-cyan-500 text-slate-950 font-bold text-[11px]"
                  >
                    OK
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingSceneName(true)}
                  className="px-2 py-1 rounded border border-[#1B2538] text-slate-300 hover:border-cyan-400 text-[11px]"
                >
                  Renombrar
                </button>
              )}

              {savedScenes.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeleteScene(sceneId)}
                  aria-label="Eliminar escena actual"
                  className="p-1 rounded border border-[#1B2538] text-slate-400 hover:text-rose-400 hover:border-rose-500/60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                value={newSceneNameInput}
                onChange={(e) => setNewSceneNameInput(e.target.value)}
                placeholder="Nombre nueva escena..."
                className="bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1 text-xs text-slate-100 w-36"
              />
              <button
                type="button"
                onClick={() => {
                  const lbl = newSceneNameInput.trim() || `Lugar ${savedScenes.length + 1}`;
                  onCreateNewScene(lbl, 'Vacía');
                  setNewSceneNameInput('');
                  setPhotos({});
                  setAiSummary(null);
                  setComparisonResult(null);
                  setStatusMessage(`Nueva escena vacía "${lbl}" creada.`);
                }}
                className="px-2.5 py-1 rounded bg-emerald-500/20 border border-emerald-400/70 text-emerald-200 font-semibold text-[11px] whitespace-nowrap"
              >
                + Nueva Escena
              </button>

              {confirmReset ? (
                <div className="flex items-center gap-1 bg-rose-950/70 border border-rose-500/60 rounded px-2 py-0.5">
                  <span className="text-[10px] text-rose-200">¿Borrar todo?</span>
                  <button
                    type="button"
                    onClick={() => {
                      onResetCurrentScene();
                      setPhotos({});
                      setAiSummary(null);
                      setComparisonResult(null);
                      setCornerSamples([]);
                      setTracedCorners([]);
                      setTracedClosed(false);
                      setLidarSampleCount(0);
                      setConfirmReset(false);
                      setStatusMessage('Escena actual y capturas reseteadas a cero.');
                    }}
                    className="px-1.5 py-0.5 rounded bg-rose-500 text-white font-bold text-[10px]"
                  >
                    Sí
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="px-1.5 py-0.5 rounded text-slate-300 text-[10px]"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="px-2.5 py-1 rounded bg-rose-950/40 border border-rose-500/40 hover:border-rose-400 text-rose-200 font-semibold text-[11px] whitespace-nowrap"
                >
                  Resetear Escena
                </button>
              )}

              {photoCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotos({});
                    setStatusMessage('Fotos temporales limpiadas.');
                  }}
                  className="px-2 py-1 rounded border border-[#1B2538] text-slate-300 hover:border-amber-400 text-[11px] whitespace-nowrap"
                >
                  Limpiar Fotos
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Architectural Corner Tracer + Multi-Shape Room Generator */}
        <div className="bg-[#080E1A] border border-cyan-500/35 rounded-lg p-3 flex flex-col gap-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2538] pb-2">
            <div>
              <div className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                <Scan className="w-4 h-4 text-cyan-400" />
                Trazado Arquitectónico y Generador de Cuartos
              </div>
              <div className="text-[11px] text-slate-400">
                Marca las esquinas del lugar sobre el plano métrico (o calca tu toma aérea) o elige una forma medida para generar el modelo 3D.
              </div>
            </div>
            <div className="flex items-center gap-1 bg-[#06090F] border border-[#1B2538] rounded p-0.5">
              <button
                type="button"
                onClick={() => setRoomBuilderTab('trace')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                  roomBuilderTab === 'trace'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Trazar Esquinas
              </button>
              <button
                type="button"
                onClick={() => setRoomBuilderTab('preset')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                  roomBuilderTab === 'preset'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Formas Rápidas
              </button>
            </div>
          </div>

          {/* Shared room name, height, material, offset & doorway controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 items-end">
            <label className="flex flex-col gap-1 lg:col-span-2">
              <span className="text-[10px] uppercase font-mono-tabular text-slate-400">
                Nombre del Lugar / Cuarto
              </span>
              <input
                type="text"
                value={placeName}
                onChange={(e) => setPlaceName(e.target.value)}
                placeholder="Ej. Sala Principal, Cocina, Bodega..."
                className="bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-xs text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase font-mono-tabular text-slate-400">
                Altura Muros: <strong className="text-cyan-300">{heightM.toFixed(1)} m</strong>
              </span>
              <input
                type="range"
                min={2.0}
                max={6.5}
                step={0.1}
                value={heightM}
                onChange={(e) => setHeightM(Number(e.target.value))}
                className="accent-cyan-400"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase font-mono-tabular text-slate-400">
                Material
              </span>
              <select
                value={wallMaterial}
                onChange={(e) => setWallMaterial(e.target.value as WallMaterial)}
                className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-xs text-slate-100"
              >
                <option value="concrete">Concreto (10.5 dB)</option>
                <option value="drywall">Tablaroca (4.2 dB)</option>
                <option value="glass">Vidrio (1.9 dB)</option>
              </select>
            </label>
            <label className="flex items-center gap-2 py-1.5 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={leaveDoorGap}
                onChange={(e) => setLeaveDoorGap(e.target.checked)}
                className="accent-emerald-400"
              />
              Dejar puerta/acceso
            </label>
          </div>

          {roomBuilderTab === 'trace' ? (
            <ArchitecturalRoomTracer
              corners={tracedCorners}
              onChangeCorners={setTracedCorners}
              heightM={heightM}
              spanMeters={spanMeters}
              aerialUnderlayUrl={photos.aerial?.dataUrl ?? world.aerialFloorDataUrl}
              closed={tracedClosed}
              onChangeClosed={setTracedClosed}
              onLoadPresetShape={(shape) => {
                const verts = buildRoomPolygonVertices({
                  name: placeName,
                  shape,
                  widthM,
                  depthM,
                  heightM,
                  wingWidthM,
                  wingDepthM,
                  material: wallMaterial,
                });
                setTracedCorners(verts);
                setTracedClosed(true);
              }}
            />
          ) : (
            (() => {
              const activeMeta = ROOM_SHAPES.find((s) => s.id === roomShape);
              const previewVerts = buildRoomPolygonVertices({
                name: placeName,
                shape: roomShape,
                widthM,
                depthM,
                heightM,
                wingWidthM,
                wingDepthM,
                material: wallMaterial,
                polygonPoints:
                  roomShape === 'polygon' && cornerSamples.length >= 3
                    ? cornerSamples.map((s) => {
                        const rad = (s.headingDeg * Math.PI) / 180;
                        return {
                          x: Number((Math.sin(rad) * s.distanceMeters).toFixed(2)),
                          z: Number((-Math.cos(rad) * s.distanceMeters).toFixed(2)),
                        };
                      })
                    : undefined,
              });
              const m = computePolygonMetrics(previewVerts, heightM);
              const pad = 16;
              const size = 140;
              const span = Math.max(2, m.bounds.maxX - m.bounds.minX, m.bounds.maxZ - m.bounds.minZ);
              const sc = (size - pad * 2) / span;
              const cx = (m.bounds.minX + m.bounds.maxX) * 0.5;
              const cz = (m.bounds.minZ + m.bounds.maxZ) * 0.5;
              const polyStr = previewVerts
                .map((v) => `${size / 2 + (v.x - cx) * sc},${size / 2 + (v.z - cz) * sc}`)
                .join(' ');
              return (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-[#06090F] border border-[#1B2538] rounded-lg p-3">
                  <div className="md:col-span-8 flex flex-col gap-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {ROOM_SHAPES.map((sh) => (
                        <button
                          key={sh.id}
                          type="button"
                          onClick={() => setRoomShape(sh.id)}
                          className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${
                            roomShape === sh.id
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                              : 'bg-[#0B101B] border-[#1B2538] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {sh.shortLabel}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                      <label className="flex flex-col gap-1">
                        <span className="text-slate-400">
                          Ancho: <strong className="text-slate-100">{widthM.toFixed(1)}m</strong>
                        </span>
                        <input
                          type="range"
                          min={2}
                          max={24}
                          step={0.5}
                          value={widthM}
                          onChange={(e) => setWidthM(Number(e.target.value))}
                          className="accent-cyan-400"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-slate-400">
                          Fondo: <strong className="text-slate-100">{depthM.toFixed(1)}m</strong>
                        </span>
                        <input
                          type="range"
                          min={2}
                          max={24}
                          step={0.5}
                          value={depthM}
                          onChange={(e) => setDepthM(Number(e.target.value))}
                          className="accent-cyan-400"
                        />
                      </label>
                      {activeMeta?.hasWings && (
                        <>
                          <label className="flex flex-col gap-1">
                            <span className="text-slate-400">
                              Ala Ancho: <strong className="text-slate-100">{wingWidthM.toFixed(1)}m</strong>
                            </span>
                            <input
                              type="range"
                              min={1.2}
                              max={Math.max(2, widthM * 0.75)}
                              step={0.2}
                              value={wingWidthM}
                              onChange={(e) => setWingWidthM(Number(e.target.value))}
                              className="accent-emerald-400"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-slate-400">
                              Ala Fondo: <strong className="text-slate-100">{wingDepthM.toFixed(1)}m</strong>
                            </span>
                            <input
                              type="range"
                              min={1.2}
                              max={Math.max(2, depthM * 0.75)}
                              step={0.2}
                              value={wingDepthM}
                              onChange={(e) => setWingDepthM(Number(e.target.value))}
                              className="accent-emerald-400"
                            />
                          </label>
                        </>
                      )}
                    </div>
                    {roomShape === 'polygon' && (
                      <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2 flex flex-wrap items-end gap-2 text-[11px]">
                        <label className="flex flex-col gap-0.5">
                          <span className="text-slate-400">Rumbo (°)</span>
                          <input
                            type="number"
                            min={0}
                            max={359}
                            value={cornerHeadingDeg}
                            onChange={(e) => setCornerHeadingDeg(Number(e.target.value))}
                            className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1 w-20 font-mono-tabular text-slate-100"
                          />
                        </label>
                        <label className="flex flex-col gap-0.5">
                          <span className="text-slate-400">Distancia (m)</span>
                          <input
                            type="number"
                            min={0.8}
                            max={20}
                            step={0.2}
                            value={cornerDistM}
                            onChange={(e) => setCornerDistM(Number(e.target.value))}
                            className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1 w-20 font-mono-tabular text-slate-100"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setCornerSamples((prev) => [
                              ...prev,
                              {
                                id: `cs-${Date.now()}-${prev.length}`,
                                headingDeg: ((cornerHeadingDeg % 360) + 360) % 360,
                                distanceMeters: Math.max(0.8, Math.min(20, cornerDistM)),
                              },
                            ]);
                            setCornerHeadingDeg((d) => (d + 90) % 360);
                          }}
                          className="px-2.5 py-1 rounded bg-cyan-500/20 border border-cyan-400 text-cyan-200 font-semibold"
                        >
                          + Esquina ({cornerSamples.length})
                        </button>
                        {cornerSamples.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setCornerSamples([])}
                            className="px-2 py-1 rounded border border-[#1B2538] text-rose-300"
                          >
                            Limpiar
                          </button>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-tabular text-slate-300">
                      <span>Área: <strong className="text-cyan-300">{m.areaM2} m²</strong></span>
                      <span>Perímetro: <strong className="text-emerald-300">{m.perimeterM} m</strong></span>
                      <span>Volumen: <strong className="text-amber-300">{m.volumeM3} m³</strong></span>
                      <span className="text-slate-400">
                        Posición: X {offsetX}m, Z {offsetZ}m
                      </span>
                    </div>
                  </div>
                  <div className="md:col-span-4 flex flex-col items-center justify-center bg-[#04070D] border border-[#1B2538] rounded p-2">
                    <svg viewBox={`0 0 ${size} ${size}`} className="w-32 h-32">
                      <polygon
                        points={polyStr}
                        fill="rgba(6, 182, 212, 0.2)"
                        stroke="#22D3EE"
                        strokeWidth={2}
                      />
                      {previewVerts.map((v, i) => (
                        <circle
                          key={i}
                          cx={size / 2 + (v.x - cx) * sc}
                          cy={size / 2 + (v.z - cz) * sc}
                          r={3}
                          fill="#10B981"
                        />
                      ))}
                    </svg>
                    <button
                      type="button"
                      onClick={() => {
                        setTracedCorners(previewVerts);
                        setTracedClosed(true);
                        setRoomBuilderTab('trace');
                      }}
                      className="mt-1 text-[10px] text-cyan-300 hover:underline"
                    >
                      Editar esquinas en el plano →
                    </button>
                  </div>
                </div>
              );
            })()
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <label className="flex items-center gap-1 text-slate-400">
                Offset X (m):
                <input
                  type="number"
                  step={0.5}
                  value={offsetX}
                  onChange={(e) => setOffsetX(Number(e.target.value) || 0)}
                  className="bg-[#06090F] border border-[#1B2538] rounded px-1.5 py-0.5 w-16 text-slate-100 font-mono-tabular"
                />
              </label>
              <label className="flex items-center gap-1 text-slate-400">
                Z (m):
                <input
                  type="number"
                  step={0.5}
                  value={offsetZ}
                  onChange={(e) => setOffsetZ(Number(e.target.value) || 0)}
                  className="bg-[#06090F] border border-[#1B2538] rounded px-1.5 py-0.5 w-16 text-slate-100 font-mono-tabular"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isReconstructing}
                onClick={() => void handleGenerateRoomModel('append')}
                className="px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-xs whitespace-nowrap"
              >
                + Agregar Cuarto a Escena
              </button>
              <button
                type="button"
                disabled={isReconstructing}
                onClick={() => void handleGenerateRoomModel('new_scene')}
                className="px-3 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-bold text-xs whitespace-nowrap"
              >
                Crear Nuevo Modelo del Lugar
              </button>
            </div>
          </div>
        </div>

        {/* Area Scale & Status Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#06090F] border border-[#1B2538] rounded-lg p-3 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-slate-300 font-medium flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-cyan-400" />
              Escala del Plano / Toma Aérea: <strong className="text-cyan-300">{spanMeters} m × {spanMeters} m</strong>
            </span>
            <input
              type="range"
              min={8}
              max={40}
              step={2}
              value={spanMeters}
              onChange={(e) => setSpanMeters(Number(e.target.value))}
              className="accent-cyan-400"
            />
          </label>
          <div className="flex flex-col justify-center gap-0.5 font-mono-tabular">
            <span className="text-slate-400">CAPTURAS CARGADAS</span>
            <span className="text-emerald-300 font-semibold">
              {photoCount} / 6 vistas · {lidarSampleCount} pts RGB/LiDAR
            </span>
          </div>
          <div className="flex flex-col justify-center gap-0.5 font-mono-tabular">
            <span className="text-slate-400">ANORMALIDADES EN MAPA</span>
            <span className="text-amber-300 font-semibold">
              {world.anomalies.length} detectadas
            </span>
          </div>
        </div>

        {/* 6 Capture/Upload Photo Slots (live camera preview lives in top hero card) */}

        {/* 6 Capture/Upload Photo Slots */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {PHOTO_SLOT_META.map((meta) => {
            const entry = photos[meta.slot];
            return (
              <div
                key={meta.slot}
                className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className={`text-xs font-semibold ${meta.accent}`}>
                      {meta.title}
                    </div>
                    <div className="text-[11px] text-slate-400">{meta.subtitle}</div>
                  </div>
                  {entry && (
                    <button
                      type="button"
                      aria-label={`Quitar foto ${meta.title}`}
                      onClick={() =>
                        setPhotos((prev) => {
                          const next = { ...prev };
                          delete next[meta.slot];
                          return next;
                        })
                      }
                      className="p-1 text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {entry ? (
                  <img
                    src={entry.dataUrl}
                    alt={meta.title}
                    className="w-full h-28 object-cover rounded border border-[#1B2538]"
                  />
                ) : (
                  <div className="w-full h-28 rounded border border-dashed border-[#24324B] flex flex-col items-center justify-center text-[11px] text-slate-500 gap-1">
                    <MapIcon className="w-5 h-5 text-slate-600" />
                    <span>Sin captura aún</span>
                  </div>
                )}

                <input
                  ref={(el) => {
                    fileInputRefs.current[meta.slot] = el;
                  }}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadSlotFile(meta.slot, e.target.files?.[0]);
                    e.currentTarget.value = '';
                  }}
                />

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void startLiveCameraForSlot(meta.slot)}
                    className="py-1.5 rounded bg-[#0D1422] border border-[#1B2538] hover:border-cyan-400 text-[11px] text-slate-200 flex items-center justify-center gap-1"
                  >
                    <Camera className="w-3 h-3 text-cyan-400" />
                    Cámara
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRefs.current[meta.slot]?.click()}
                    className="py-1.5 rounded bg-[#0D1422] border border-[#1B2538] hover:border-amber-400 text-[11px] text-slate-200 flex items-center justify-center gap-1"
                  >
                    <Upload className="w-3 h-3 text-amber-400" />
                    Subir Foto
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Action Buttons + PLY/XYZ/PCD Import-Export */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1B2538] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isGeneratingAiRoom || photoCount === 0}
              onClick={() => void handleGenerateAiRealisticRoom(true)}
              className="px-4 py-2 rounded-md bg-gradient-to-r from-violet-500 to-cyan-400 hover:brightness-110 disabled:opacity-45 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              {isGeneratingAiRoom
                ? 'Estimando medidas IA...'
                : 'Generar Modelo 3D Realista con IA'}
            </button>
            <button
              type="button"
              disabled={isReconstructing}
              onClick={() => void handleBuildDetailed3DModel()}
              className="px-4 py-2 rounded-md bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Radar className="w-4 h-4" />
              {isReconstructing
                ? 'Generando Malla 3D...'
                : 'Reconstruir (Estimación Monocular)'}
            </button>
            <button
              type="button"
              disabled={isAnalyzingAnomalies}
              onClick={() => void handleAnalyzeAnomalies()}
              className="px-4 py-2 rounded-md bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" />
              {isAnalyzingAnomalies
                ? 'Analizando...'
                : 'Analizar Anormalidades 3D'}
            </button>
            <input
              ref={cloudImportInputRef}
              type="file"
              accept=".ply,.xyz,.pcd,.txt,.json"
              className="hidden"
              onChange={(e) => {
                void handleImportPointCloudFile(e.target.files?.[0]);
                e.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => cloudImportInputRef.current?.click()}
              className="px-3 py-2 rounded-md border border-[#1B2538] bg-[#06090F] hover:border-cyan-400 text-xs text-cyan-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Importar .PLY / .XYZ / .PCD
            </button>
            <button
              type="button"
              onClick={handleExportCurrentPly}
              className="px-3 py-2 rounded-md border border-[#1B2538] bg-[#06090F] hover:border-emerald-400 text-xs text-emerald-200 whitespace-nowrap"
            >
              Exportar .PLY
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-md border border-[#1B2538] text-xs text-slate-200 hover:border-cyan-400 whitespace-nowrap"
          >
            Ver en Gemelo 3D
          </button>
        </div>

        {/* Scientific Metrics, Planar Segmentation & Provenance */}
        {(() => {
          const metrics = computeSpatialMetrics({
            points: world.coloredMeshPoints,
            lidarPoints: world.realPointCloud,
            walls: world.walls,
            depthSource,
          });
          const planes = detectSpatialPlanes(world.coloredMeshPoints, world.walls);
          return (
            <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2538] pb-2">
                <span className="font-semibold text-slate-100">
                  Métricas Volumétricas y Detección de Planos
                </span>
                <span className="font-mono-tabular text-[11px] text-amber-300">
                  Fuente de profundidad: {getDepthSourceLabel(depthSource)}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular">
                <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                  <div className="text-[10px] text-slate-400">DIMENSIONES XYZ</div>
                  <div className="text-slate-100 font-semibold">
                    {metrics.widthM} × {metrics.depthM} × {metrics.heightM} m
                  </div>
                </div>
                <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                  <div className="text-[10px] text-slate-400">SUPERFICIE PISO</div>
                  <div className="text-cyan-300 font-semibold">{metrics.estimatedFloorAreaM2} m²</div>
                </div>
                <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                  <div className="text-[10px] text-slate-400">VOLUMEN ESTIMADO</div>
                  <div className="text-emerald-300 font-semibold">{metrics.estimatedVolumeM3} m³</div>
                </div>
                <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2">
                  <div className="text-[10px] text-slate-400">PLANOS DETECTADOS</div>
                  <div className="text-amber-300 font-semibold">
                    {planes.length} ({planes.filter((p) => p.kind === 'wall').length} muros)
                  </div>
                </div>
              </div>
              {planes.length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono-tabular text-slate-300">
                  {planes.slice(0, 6).map((pl) => (
                    <span
                      key={pl.id}
                      className="px-2 py-1 rounded bg-[#0B101B] border border-[#1B2538]"
                    >
                      {pl.label} · {pl.areaM2}m²
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Reconstruction History & Two-Scan Alignment / Change Detection */}
        <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-100">
              Historial de Reconstrucciones y Comparación Temporal (Scan A vs Scan B)
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={scanLabelInput}
                onChange={(e) => setScanLabelInput(e.target.value)}
                placeholder={`Escaneo ${savedScans.length + 1}`}
                className="bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1 text-xs text-slate-100 w-36"
              />
              <button
                type="button"
                onClick={() => {
                  const lbl = scanLabelInput.trim() || `Escaneo ${savedScans.length + 1}`;
                  onSaveScanSnapshot(lbl, depthSource);
                  setScanLabelInput('');
                  setStatusMessage(`Escaneo "${lbl}" guardado en historial.`);
                }}
                className="px-2.5 py-1 rounded bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 font-semibold whitespace-nowrap"
              >
                Guardar Escaneo Actual
              </button>
            </div>
          </div>

          {savedScans.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
              <select
                value={compareScanAId}
                onChange={(e) => setCompareScanAId(e.target.value)}
                aria-label="Escaneo base A"
                className="md:col-span-4 bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="">-- Escaneo Base A --</option>
                {savedScans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.pointCount} pts)
                  </option>
                ))}
              </select>
              <select
                value={compareScanBId}
                onChange={(e) => setCompareScanBId(e.target.value)}
                aria-label="Escaneo comparación B"
                className="md:col-span-4 bg-[#0B101B] border border-[#1B2538] rounded px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="">-- Escaneo B --</option>
                <option value="__CURRENT__">Escaneo Actual ({world.coloredMeshPoints.length} pts)</option>
                {savedScans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.pointCount} pts)
                  </option>
                ))}
              </select>
              <label className="md:col-span-2 flex items-center gap-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={autoAlignScans}
                  onChange={(e) => setAutoAlignScans(e.target.checked)}
                />
                Auto-alinear XYZ/Yaw
              </label>
              <button
                type="button"
                onClick={handleRunTwoScanComparison}
                className="md:col-span-2 px-2.5 py-1.5 rounded bg-cyan-500 text-slate-950 font-bold text-xs whitespace-nowrap"
              >
                Comparar Cambios
              </button>
            </div>
          )}

          {comparisonResult && (
            <div className="bg-[#0B101B] border border-cyan-500/40 rounded p-2.5 flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-[11px]">
              <div>
                <span className="text-slate-300">
                  RMS {comparisonResult.rmsDeviationM}m · P95 {comparisonResult.p95DistanceM}m · Similitud{' '}
                  {Math.round(comparisonResult.unchangedRatio * 100)}%
                </span>
                <div className="text-slate-400">
                  Alineación Δ({comparisonResult.alignedOffset.x}, {comparisonResult.alignedOffset.y},{' '}
                  {comparisonResult.alignedOffset.z})m · Yaw {comparisonResult.alignedYawDeg}° ·{' '}
                  <span className="text-emerald-300">+{comparisonResult.addedPoints.length} nuevos</span> /{' '}
                  <span className="text-rose-300">-{comparisonResult.removedPoints.length} ausentes</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setComparisonResult(null);
                  onApplyComparisonOverlay(null);
                }}
                className="px-2 py-1 rounded border border-[#1B2538] text-slate-300 hover:text-white"
              >
                Limpiar Overlay 3D
              </button>
            </div>
          )}

          {savedScans.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {savedScans.map((sc) => (
                <div
                  key={sc.id}
                  className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#0B101B] border border-[#1B2538] text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onLoadScanSnapshot(sc);
                      setLidarSampleCount(sc.pointCount);
                      setStatusMessage(`Escaneo "${sc.label}" cargado en Gemelo 3D.`);
                    }}
                    className="text-cyan-300 hover:underline font-medium"
                  >
                    {sc.label} ({sc.pointCount} pts)
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteScanSnapshot(sc.id)}
                    aria-label={`Borrar ${sc.label}`}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* AI Spatial Summary + Interactive Anomaly List */}
        {(aiSummary || world.anomalies.length > 0) && (
          <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-2">
            {aiSummary && (
              <div className="text-xs text-cyan-200 border-b border-[#1B2538] pb-2">
                <strong className="text-cyan-400">Resumen Espacial IA:</strong> {aiSummary}
              </div>
            )}
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              Anormalidades Detectadas ({world.anomalies.length})
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
              {world.anomalies.map((an) => (
                <button
                  key={an.id}
                  type="button"
                  onClick={() => {
                    onInspectAnomaly(an.id);
                    onClose();
                  }}
                  className="text-left bg-[#0B101B] border border-[#1B2538] hover:border-amber-400 rounded p-2.5 flex flex-col gap-1 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-semibold truncate ${
                        an.severity === 'alta'
                          ? 'text-rose-300'
                          : an.severity === 'media'
                          ? 'text-amber-300'
                          : 'text-cyan-300'
                      }`}
                    >
                      {an.title}
                    </span>
                    <span className="text-[10px] font-mono-tabular uppercase px-1.5 py-0.5 rounded bg-black/50 text-slate-300 shrink-0">
                      {an.severity}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 line-clamp-2">{an.detail}</p>
                  <div className="text-[10px] font-mono-tabular text-slate-400">
                    ({an.position.x}, {an.position.y}, {an.position.z}) · {an.source === 'gemini_3d_ai' ? 'Gemini 3D + LiDAR' : 'Análisis Offline'}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
