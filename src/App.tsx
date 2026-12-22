import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Box,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Compass,
  Cpu,
  Eye,
  Home,
  Layers,
  List,
  MapPin,
  Menu,
  MousePointer,
  PenTool,
  Radar,
  Radio,
  Ruler,
  ScanLine,
  Search,
  Settings,
  Share2,
  Shield,
  Sparkles,
  Trash2,
  Users,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { LocationScannerModal } from './components/LocationScannerModal';
import { GeoMapLocationsView } from './components/GeoMapLocationsView';
import {
  LiveVideoLidarScanner,
  type VideoLidarReconstructionPayload,
} from './components/LiveVideoLidarScanner';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OpticalCameraView } from './components/OpticalCameraView';
import { PolarRadarFinder } from './components/PolarRadarFinder';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ResearchConsoleView } from './components/ResearchConsoleView';
import { SecurityCamerasView } from './components/SecurityCamerasView';
import {
  type CameraPreset,
  type MapToolMode,
  type ReplicaRenderStyle,
  type SpatialSelection,
  SpatialTwinCanvas,
} from './components/SpatialTwinCanvas';
import { RecordingsView } from './components/RecordingsView';
import { SettingsView } from './components/SettingsView';
import { SpectrumRfPanel } from './components/SpectrumRfPanel';
import { OmniskanControlCenter } from './components/OmniskanControlCenter';
import { OmniskanDeviceManagerView } from './components/OmniskanDeviceManagerView';
import {
  AiEventsSearchView,
  AudioIntelligenceView,
  PeopleDetectionView,
  ZeroTrustSecurityView,
} from './components/OmniskanModulesViews';
import {
  loadRegisteredDevices,
  saveRegisteredDevices,
  syncCamerasIntoDeviceManager,
  type OmniskanDeviceDossier,
} from './engine/deviceManager';
import {
  DEFAULT_AUDIO_FUSION_CONFIG,
  type AudioFusionConfig,
} from './engine/audioIntelligence';
import { evaluateTelemetryEvents } from './engine/eventRecorder';
import {
  appendOpticalCaptureRecord,
  appendRfLocationSnapshot,
  appendSpatialScanSnapshot,
  deleteSpatialScanSnapshot,
  loadExperimentDbAsync,
  loadExperimentDbSync,
  type DepthAcquisitionSource,
  type ExperimentDatabaseState,
  type OpticalCaptureRecord,
  type SpatialScanSnapshot,
} from './engine/experimentDb';
import { collectUnifiedSensorRegistry, getActivePlatformCapabilities } from './engine/sensorRegistry';
import { computeSpatialMetrics, exportPointCloudToPly, measurePointDistance } from './engine/spatialAnalysis3D';
import {
  mergeLidarRefinementIntoAiScene,
  snapPointToWallCorner,
} from './engine/aiRoomModel';
import {
  addDefinedMapItem,
  addLocationZone,
  addScannedWallSegment,
  createInitialSpatialState,
  ingestAcousticEchoHits,
  ingestNativeWifiAndBle,
  ingestOpticalDetections,
  ingestOpticalStructureScan,
  ingestRealEmfReading,
  loadSpatialMapFromStorage,
  removeDefinedMapItem,
  removeLocationZone,
  removeWallSegment,
  saveSpatialMapToStorage,
  stepSpatialSimulation,
  syncMeshPeersToWorld,
  updateDefinedMapItem,
} from './engine/sonarSimulation';
import { computeSignalVariation, distance3D, rssiToDistanceMeters } from './engine/trilateration';
import type {
  CameraSecretCredentials,
  DefinedMapItem,
  IrHotspot,
  LocationZone,
  OpticalLensMode,
  OpticalMotionCluster,
  OpticalStructureRay,
  PhotogrammetryPoint,
  PhotoScanSlot,
  RealDeviceTelemetry,
  RecordedClip,
  SecurityCameraDevice,
  SpatialItemCategory,
  SpatialWorldState,
  TelemetryEvent,
  Vec3 as Vector3,
  WallMaterial,
  WallSegment,
} from './engine/types';
import {
  applySceneToWorld,
  buildRoomFromCameraCorners,
  clearLegacyMapKey,
  createEmptySceneRecord,
  deleteSceneRecord,
  generateShapedRoomModel,
  loadActiveSceneId,
  loadSceneLibrary,
  resetSceneRecord,
  saveActiveSceneId,
  saveSceneLibrary,
  sceneRecordFromWorld,
  upsertSceneRecord,
  type RoomShapeKind,
  type SpatialSceneRecord,
} from './engine/sceneStore';
import { analyze3DSpatialAnomaliesOffline } from './engine/photogrammetryLidar';
import {
  DEFAULT_MACOS_BRIDGE_URL,
  probeMacosCompanionBridge,
  type MacosBridgeStatus,
} from './platform/macosPackager';
import {
  deleteDriveFile,
  downloadDriveFileText,
  type DriveFileItem,
  findLatestCloudStateFile,
  getDriveAccessToken,
  initGoogleDriveAuth,
  listEchoMeshDriveFiles,
  loadDriveCloudPrefs,
  saveDriveAutoSyncPref,
  saveDriveLastEmailHint,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadBlobToGoogleDrive,
  upsertCloudStateJsonToDrive,
} from './utils/googleDriveAuth';
import {
  detectDevicePlatform,
  getOrCreateNodeId,
  measureRealHttpPingMs,
  publishRoomSpatialMap,
  readNavigatorLinkInfo,
  registerAndroidNativeBridge,
  startRealMagnetometer,
  syncWithMeshRoom,
} from './utils/realSensors';
import {
  type SonarAcousticMode,
  sonarAudioEngine,
} from './utils/webAudioSonar';
import { getOrCreateDeviceFingerprint } from './utils/zeroTrustVault';

type AppTab =
  | 'overview'
  | 'devices'
  | 'people'
  | 'spatial'
  | 'geo_map'
  | 'cameras'
  | 'optical'
  | 'audio'
  | 'spectrum'
  | 'ai_events'
  | 'security'
  | 'research'
  | 'recordings'
  | 'settings';

class Canvas3DErrorBoundary extends Component<
  { children: ReactNode; onFallbackToRadar: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-full bg-[#06090F] flex flex-col items-center justify-center p-6 text-center gap-3">
          <p className="text-sm font-semibold text-slate-100">
            El motor 3D no pudo iniciarse en este navegador.
          </p>
          <button
            type="button"
            onClick={this.props.onFallbackToRadar}
            className="px-4 py-2 rounded-md bg-cyan-500 text-slate-950 text-xs font-bold"
          >
            Usar Radar Polar 2D
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { errorMessage: string | null }
> {
  state = { errorMessage: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { errorMessage: error?.message || 'Error inesperado al abrir EchoMesh 3D.' };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('EchoMesh runtime boundary:', error, info);
  }
  render() {
    if (this.state.errorMessage) {
      return (
        <div className="w-full h-[100dvh] bg-[#06090F] text-slate-100 flex flex-col items-center justify-center p-6 text-center gap-3">
          <h1 className="font-display text-xl font-bold text-cyan-300">EchoMesh 3D</h1>
          <p className="text-xs text-slate-300 max-w-md">{this.state.errorMessage}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-md bg-cyan-500 text-slate-950 text-xs font-bold"
          >
            Reabrir Aplicación
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AppInner />
    </AppErrorBoundary>
  );
}

function AppInner() {
  const localNodeIdRef = useRef<string>(getOrCreateNodeId());
  const localPlatformRef = useRef<string>(detectDevicePlatform());
  const initialSceneBootRef = useRef<{
    scenes: SpatialSceneRecord[];
    activeId: string;
    world: SpatialWorldState;
  } | null>(null);
  if (!initialSceneBootRef.current) {
    const baseWorld = createInitialSpatialState(localNodeIdRef.current, localPlatformRef.current);
    const savedLibrary = loadSceneLibrary();
    if (savedLibrary.length > 0) {
      const savedActiveId = loadActiveSceneId();
      const chosen =
        savedLibrary.find((s) => s.id === savedActiveId) ?? savedLibrary[0];
      applySceneToWorld(baseWorld, chosen);
      initialSceneBootRef.current = {
        scenes: savedLibrary,
        activeId: chosen.id,
        world: baseWorld,
      };
    } else {
      const migratedWorld = loadSpatialMapFromStorage(baseWorld);
      const hasLegacyContent =
        migratedWorld.walls.length > 0 ||
        migratedWorld.locations.length > 0 ||
        migratedWorld.coloredMeshPoints.length > 0 ||
        Boolean(migratedWorld.aerialFloorDataUrl);
      const seed = sceneRecordFromWorld(
        createEmptySceneRecord(hasLegacyContent ? 'Escena Principal' : 'Escena 1', 'SALA-01'),
        migratedWorld
      );
      if (hasLegacyContent) {
        seed.shapeLabel = 'Importada';
      }
      saveSceneLibrary([seed]);
      saveActiveSceneId(seed.id);
      initialSceneBootRef.current = {
        scenes: [seed],
        activeId: seed.id,
        world: migratedWorld,
      };
    }
  }
  const worldRef = useRef<SpatialWorldState>(initialSceneBootRef.current.world);
  const [scenes, setScenes] = useState<SpatialSceneRecord[]>(
    () => initialSceneBootRef.current!.scenes
  );
  const [activeSceneId, setActiveSceneId] = useState<string>(
    () => initialSceneBootRef.current!.activeId
  );
  const scenesRef = useRef<SpatialSceneRecord[]>(scenes);
  scenesRef.current = scenes;
  const activeSceneIdRef = useRef<string>(activeSceneId);
  activeSceneIdRef.current = activeSceneId;
  const [confirmResetSceneHud, setConfirmResetSceneHud] = useState<boolean>(false);
  const [pendingExternalPhoto, setPendingExternalPhoto] = useState<{
    slot: PhotoScanSlot;
    dataUrl: string;
    width: number;
    height: number;
    nonce: number;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);
  const [omniskanDevices, setOmniskanDevices] = useState<OmniskanDeviceDossier[]>(() =>
    loadRegisteredDevices()
  );
  const [audioFusionConfig, setAudioFusionConfig] = useState<AudioFusionConfig>(
    DEFAULT_AUDIO_FUSION_CONFIG
  );
  const [spatialSubMode, setSpatialSubMode] = useState<'3d' | 'polar_nomap'>('3d');
  const [polarRangeMeters, setPolarRangeMeters] = useState<number>(14);
  const [meshRoomId, setMeshRoomId] = useState<string>('SALA-01');

  const [selected, setSelected] = useState<SpatialSelection | null>(null);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('isometric');
  const [cameraTriggerVersion, setCameraTriggerVersion] = useState<number>(0);

  const [showLidarCloud, setShowLidarCloud] = useState<boolean>(true);
  const [showPolygonalMesh, setShowPolygonalMesh] = useState<boolean>(false);
  const [showWalls, setShowWalls] = useState<boolean>(true);
  const [showTrails, setShowTrails] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  // Interactive 3D Map Scanning, Location & Item Definition State
  const [mapToolMode, setMapToolMode] = useState<MapToolMode>('navigate');
  const [wallMaterial, setWallMaterial] = useState<WallMaterial>('concrete');
  const [pendingWallStart, setPendingWallStart] = useState<{ x: number; z: number } | null>(null);
  const [measurePoints, setMeasurePoints] = useState<[Vector3 | null, Vector3 | null]>([null, null]);
  const [measureCornerLabels, setMeasureCornerLabels] = useState<[string | null, string | null]>([null, null]);
  const [comparisonOverlay, setComparisonOverlay] = useState<{
    addedPoints: PhotogrammetryPoint[];
    removedPoints: PhotogrammetryPoint[];
  } | null>(null);
  const [depthSource, setDepthSource] = useState<DepthAcquisitionSource>('monocular_estimated');
  const [showMapDirectory, setShowMapDirectory] = useState<boolean>(false);
  const [showLocationScanner, setShowLocationScanner] = useState<boolean>(false);
  const [showLiveVideoScanner, setShowLiveVideoScanner] = useState<boolean>(false);
  const [videoScannerRefineMode, setVideoScannerRefineMode] = useState<boolean>(false);
  const [autoStartScannerCamera, setAutoStartScannerCamera] = useState<boolean>(false);
  const [replicaStyle, setReplicaStyle] = useState<ReplicaRenderStyle>(() => {
    try {
      const saved = localStorage.getItem('omniscan_replica_style_v1');
      if (saved === 'simple' || saved === 'detailed' || saved === 'blueprint') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'detailed';
  });
  const handleChangeReplicaStyle = useCallback((next: ReplicaRenderStyle) => {
    setReplicaStyle(next);
    try {
      localStorage.setItem('omniscan_replica_style_v1', next);
    } catch {
      // Ignore storage access errors
    }
  }, []);
  const [mapSyncBanner, setMapSyncBanner] = useState<string | null>(null);

  // Persistent Research Experiment Database (IndexedDB + localStorage fallback)
  const [experimentDb, setExperimentDb] = useState<ExperimentDatabaseState>(() =>
    loadExperimentDbSync()
  );
  useEffect(() => {
    void loadExperimentDbAsync().then(setExperimentDb);
  }, []);

  // Multi-platform Adapter States (macOS companion bridge, external USB SDR, external thermal)
  const [externalSdrModel, setExternalSdrModel] = useState<string | null>(null);
  const [externalThermalModel, setExternalThermalModel] = useState<string | null>(null);
  const [macosBridge, setMacosBridge] = useState<MacosBridgeStatus>({
    connected: false,
    bridgeUrl: DEFAULT_MACOS_BRIDGE_URL,
    wifiScanSupported: false,
    bleScanSupported: false,
    sdrDetectedModels: [],
    thermalCameraDetected: null,
    lastHeartbeatAt: null,
  });

  const handleProbeMacosBridge = useCallback(async () => {
    const status = await probeMacosCompanionBridge();
    setMacosBridge(status);
  }, []);

  const [draftLocationPos, setDraftLocationPos] = useState<{ x: number; z: number } | null>(null);
  const [draftLocName, setDraftLocName] = useState<string>('');
  const [draftLocRadius, setDraftLocRadius] = useState<number>(2.5);
  const [draftLocColor, setDraftLocColor] = useState<string>('#06B6D4');

  const [draftItemPos, setDraftItemPos] = useState<{ x: number; z: number } | null>(null);
  const [draftItemName, setDraftItemName] = useState<string>('');
  const [draftItemCategory, setDraftItemCategory] = useState<SpatialItemCategory>('equipo_rf');
  const [draftItemHeight, setDraftItemHeight] = useState<number>(1.0);
  const [draftItemNotes, setDraftItemNotes] = useState<string>('');
  const lastLocalMapEditRef = useRef<number>(0);
  const lastAppliedSharedMapAtRef = useRef<number>(0);

  const persistActiveSceneRecord = useCallback(
    (override?: Partial<SpatialSceneRecord>) => {
      const currentList = scenesRef.current;
      const curId = activeSceneIdRef.current;
      const base =
        currentList.find((s) => s.id === curId) ??
        createEmptySceneRecord('Escena 1', meshRoomId);
      const updated = {
        ...sceneRecordFromWorld(base, worldRef.current),
        ...override,
      };
      const nextList = upsertSceneRecord(currentList, updated);
      scenesRef.current = nextList;
      setScenes(nextList);
      saveSceneLibrary(nextList);
      saveActiveSceneId(updated.id);
    },
    [meshRoomId]
  );

  const handleCreateNewScene = useCallback(
    (name?: string, shapeLabel?: string) => {
      // Save current scene state first before switching to a brand new blank scene
      persistActiveSceneRecord();
      const fresh = createEmptySceneRecord(
        name?.trim() || `Escena ${scenesRef.current.length + 1}`,
        meshRoomId
      );
      if (shapeLabel) fresh.shapeLabel = shapeLabel;
      const nextList = [fresh, ...scenesRef.current];
      scenesRef.current = nextList;
      activeSceneIdRef.current = fresh.id;
      setScenes(nextList);
      setActiveSceneId(fresh.id);
      saveSceneLibrary(nextList);
      saveActiveSceneId(fresh.id);
      clearLegacyMapKey();

      const nextWorld = { ...worldRef.current };
      applySceneToWorld(nextWorld, fresh);
      worldRef.current = nextWorld;
      setSelected(null);
      setPendingWallStart(null);
      setMeasurePoints([null, null]);
      setComparisonOverlay(null);
      setConfirmResetSceneHud(false);
      lastLocalMapEditRef.current = Date.now();
      setWorldSnapshot({ ...nextWorld });
      setMapSyncBanner(`Nueva escena vacía creada: "${fresh.name}".`);
      window.setTimeout(() => setMapSyncBanner(null), 3200);
    },
    [meshRoomId, persistActiveSceneRecord]
  );

  const handleResetCurrentScene = useCallback(() => {
    const curId = activeSceneIdRef.current;
    const base =
      scenesRef.current.find((s) => s.id === curId) ??
      createEmptySceneRecord('Escena 1', meshRoomId);
    const wiped = resetSceneRecord(base);
    const nextList = upsertSceneRecord(scenesRef.current, wiped);
    scenesRef.current = nextList;
    setScenes(nextList);
    saveSceneLibrary(nextList);
    saveActiveSceneId(wiped.id);
    clearLegacyMapKey();

    const nextWorld = { ...worldRef.current };
    applySceneToWorld(nextWorld, wiped);
    worldRef.current = nextWorld;
    setSelected(null);
    setPendingWallStart(null);
    setMeasurePoints([null, null]);
    setComparisonOverlay(null);
    setConfirmResetSceneHud(false);
    lastLocalMapEditRef.current = Date.now();
    setWorldSnapshot({ ...nextWorld });
    setMapSyncBanner(`Escena "${wiped.name}" reseteada completamente.`);
    window.setTimeout(() => setMapSyncBanner(null), 3200);
  }, [meshRoomId]);

  const handleSelectScene = useCallback(
    (targetId: string) => {
      if (targetId === activeSceneIdRef.current) return;
      persistActiveSceneRecord();
      const target = scenesRef.current.find((s) => s.id === targetId);
      if (!target) return;
      activeSceneIdRef.current = target.id;
      setActiveSceneId(target.id);
      saveActiveSceneId(target.id);
      if (target.walls.length === 0 && target.coloredMeshPoints.length === 0) {
        clearLegacyMapKey();
      }
      const nextWorld = { ...worldRef.current };
      applySceneToWorld(nextWorld, target);
      worldRef.current = nextWorld;
      setSelected(null);
      setPendingWallStart(null);
      setMeasurePoints([null, null]);
      setComparisonOverlay(null);
      setConfirmResetSceneHud(false);
      lastLocalMapEditRef.current = Date.now();
      setWorldSnapshot({ ...nextWorld });
    },
    [persistActiveSceneRecord]
  );

  const handleDeleteScene = useCallback(
    (targetId: string) => {
      const remaining = deleteSceneRecord(scenesRef.current, targetId);
      if (remaining.length === 0) {
        const fresh = createEmptySceneRecord('Escena 1', meshRoomId);
        scenesRef.current = [fresh];
        activeSceneIdRef.current = fresh.id;
        setScenes([fresh]);
        setActiveSceneId(fresh.id);
        saveSceneLibrary([fresh]);
        saveActiveSceneId(fresh.id);
        clearLegacyMapKey();
        const nextWorld = { ...worldRef.current };
        applySceneToWorld(nextWorld, fresh);
        worldRef.current = nextWorld;
        setWorldSnapshot({ ...nextWorld });
        return;
      }
      scenesRef.current = remaining;
      setScenes(remaining);
      saveSceneLibrary(remaining);
      if (activeSceneIdRef.current === targetId) {
        const fallback = remaining[0];
        activeSceneIdRef.current = fallback.id;
        setActiveSceneId(fallback.id);
        saveActiveSceneId(fallback.id);
        const nextWorld = { ...worldRef.current };
        applySceneToWorld(nextWorld, fallback);
        worldRef.current = nextWorld;
        setWorldSnapshot({ ...nextWorld });
      }
    },
    [meshRoomId]
  );

  const handleRenameScene = useCallback((targetId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const nextList = scenesRef.current.map((s) =>
      s.id === targetId ? { ...s, name: trimmed, updatedAt: Date.now() } : s
    );
    scenesRef.current = nextList;
    setScenes(nextList);
    saveSceneLibrary(nextList);
  }, []);

  const handleGenerateRoomFromCamera = useCallback(
    (payload: {
      name: string;
      shape: RoomShapeKind;
      samples: Array<{ headingDeg: number; distanceMeters: number }>;
      createNewScene: boolean;
      capturedDataUrl?: string;
      slot: PhotoScanSlot;
    }) => {
      const room =
        payload.shape === 'polygon' && payload.samples.length >= 3
          ? buildRoomFromCameraCorners({
              name: payload.name,
              samples: payload.samples,
              heightM: 2.8,
              material: 'concrete',
              leaveDoorGap: true,
            })
          : generateShapedRoomModel({
              name: payload.name,
              shape: payload.shape,
              widthM: 6,
              depthM: 5,
              heightM: 2.8,
              material: 'concrete',
              leaveDoorGap: true,
            });

      if (payload.createNewScene) {
        const fresh = createEmptySceneRecord(payload.name, meshRoomId);
        fresh.shapeLabel = room.shapeLabel;
        fresh.walls = room.walls;
        fresh.locations = [room.location];
        fresh.realPointCloud = room.lidarPoints;
        fresh.coloredMeshPoints = room.coloredPoints;
        fresh.depthSource = 'measured_geometry';
        const nextList = [fresh, ...scenesRef.current];
        scenesRef.current = nextList;
        activeSceneIdRef.current = fresh.id;
        setScenes(nextList);
        setActiveSceneId(fresh.id);
        saveSceneLibrary(nextList);
        saveActiveSceneId(fresh.id);
        clearLegacyMapKey();
        const nextWorld = { ...worldRef.current };
        applySceneToWorld(nextWorld, fresh);
        nextWorld.anomalies = analyze3DSpatialAnomaliesOffline(nextWorld);
        worldRef.current = nextWorld;
      } else {
        worldRef.current = {
          ...worldRef.current,
          walls: [...worldRef.current.walls, ...room.walls],
          locations: [...worldRef.current.locations, room.location],
          realPointCloud: [...worldRef.current.realPointCloud, ...room.lidarPoints].slice(-2800),
          coloredMeshPoints: [...worldRef.current.coloredMeshPoints, ...room.coloredPoints].slice(-3500),
          lidarOverlayEnabled: true,
        };
        worldRef.current.anomalies = analyze3DSpatialAnomaliesOffline(worldRef.current);
        persistActiveSceneRecord({ shapeLabel: room.shapeLabel });
      }
      if (payload.capturedDataUrl) {
        setPendingExternalPhoto({
          slot: payload.slot,
          dataUrl: payload.capturedDataUrl,
          width: 640,
          height: 480,
          nonce: Date.now(),
        });
      }
      lastLocalMapEditRef.current = Date.now();
      saveSpatialMapToStorage(worldRef.current);
      setWorldSnapshot({ ...worldRef.current });
      setShowLidarCloud(true);
      setMapSyncBanner(
        `Modelo 3D "${room.location.name}" creado (${room.areaM2} m² · ${room.walls.length} muros).`
      );
      window.setTimeout(() => setMapSyncBanner(null), 3500);
    },
    [meshRoomId, persistActiveSceneRecord]
  );

  // Optical & Recording State
  const [lensMode, setLensMode] = useState<OpticalLensMode>('low_light');
  const [autoFilterEnabled, setAutoFilterEnabled] = useState<boolean>(false);
  const [autoRecordOnEvents, setAutoRecordOnEvents] = useState<boolean>(false);
  const [pendingAutoRecordTrigger, setPendingAutoRecordTrigger] = useState<string | null>(null);
  const [clips, setClips] = useState<RecordedClip[]>([]);
  const [events, setEvents] = useState<TelemetryEvent[]>([]);

  // Zero-Trust LAN Security & Yi IoT / LAN Cameras State (token kept strictly in React memory)
  const [deviceFingerprint, setDeviceFingerprint] = useState<string>(() => localNodeIdRef.current);
  const [lanAuthToken, setLanAuthToken] = useState<string | null>(null);
  const lanAuthTokenRef = useRef<string | null>(null);
  lanAuthTokenRef.current = lanAuthToken;
  const [securityCameras, setSecurityCameras] = useState<SecurityCameraDevice[]>([]);
  const [cameraSecrets, setCameraSecrets] = useState<Record<string, CameraSecretCredentials>>({});

  useEffect(() => {
    void getOrCreateDeviceFingerprint().then(setDeviceFingerprint);
  }, []);

  // Automatically sync paired LAN security cameras into permanent OMNISKAN Device Manager
  useEffect(() => {
    if (securityCameras.length === 0) return;
    setOmniskanDevices((prev) => {
      const merged = syncCamerasIntoDeviceManager(prev, securityCameras);
      saveRegisteredDevices(merged);
      return merged;
    });
  }, [securityCameras]);

  // Acoustic & RF snapshot state
  const [acousticMode, setAcousticMode] = useState<SonarAcousticMode>('audible');
  const [isLiveMic, setIsLiveMic] = useState<boolean>(false);
  const [spectrumState, setSpectrumState] = useState<{
    bins: number[];
    peakHz: number;
    echoDb: number;
  }>({
    bins: Array.from({ length: 32 }, () => 0),
    peakHz: 0,
    echoDb: -90,
  });

  // Real Device Sensor Telemetry
  const [realTelemetry, setRealTelemetry] = useState<RealDeviceTelemetry>(() => {
    const link = readNavigatorLinkInfo();
    return {
      nodeId: localNodeIdRef.current,
      roomId: 'SALA-01',
      platform: localPlatformRef.current,
      linkType: link.linkType,
      effectiveType: link.effectiveType,
      downlinkMbps: link.downlinkMbps,
      rttMs: link.rttMs,
      jitterMs: null,
      magnetometerUt: null,
      magnetometerBaselineUt: null,
      magnetometerSupported: false,
      imuActive: false,
      nativeBridgeActive: false,
      meshPeersOnline: 1,
    };
  });
  const telemetryRef = useRef(realTelemetry);
  telemetryRef.current = realTelemetry;

  const [worldSnapshot, setWorldSnapshot] = useState<SpatialWorldState>(
    () => worldRef.current
  );

  // Persist manual wall/location/item edits automatically into the active scene record
  useEffect(() => {
    if (!activeSceneIdRef.current) return;
    const current = scenesRef.current.find((s) => s.id === activeSceneIdRef.current);
    if (!current) return;
    const changed =
      current.walls.length !== worldSnapshot.walls.length ||
      current.locations.length !== worldSnapshot.locations.length ||
      current.definedItems.length !== worldSnapshot.definedItems.length ||
      current.coloredMeshPoints.length !== worldSnapshot.coloredMeshPoints.length ||
      current.anomalies.length !== worldSnapshot.anomalies.length ||
      current.aerialFloorDataUrl !== worldSnapshot.aerialFloorDataUrl;
    if (!changed) return;
    persistActiveSceneRecord();
  }, [
    worldSnapshot.walls.length,
    worldSnapshot.locations.length,
    worldSnapshot.definedItems.length,
    worldSnapshot.coloredMeshPoints.length,
    worldSnapshot.anomalies.length,
    worldSnapshot.aerialFloorDataUrl,
    persistActiveSceneRecord,
  ]);

  const irHotspotsRef = useRef<IrHotspot[]>([]);
  const previousLostIdsRef = useRef<Set<string>>(new Set());
  const lastTriggerByKindRef = useRef<Record<string, number>>({});
  const pingHistoryRef = useRef<number[]>([]);
  const magSamplesRef = useRef<number[]>([]);

  // Google Drive Auth, Cloud State Sync & Bluetooth-First Policy
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveNeedsAuth, setDriveNeedsAuth] = useState<boolean>(true);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [isLoadingDriveFiles, setIsLoadingDriveFiles] = useState<boolean>(false);
  const [driveAutoSyncEnabled, setDriveAutoSyncEnabled] = useState<boolean>(
    () => loadDriveCloudPrefs().autoSyncEnabled
  );
  const [driveLastEmail, setDriveLastEmail] = useState<string | null>(
    () => loadDriveCloudPrefs().lastEmail
  );
  const [driveSyncStatusText, setDriveSyncStatusText] = useState<string | null>(null);
  const [pendingCloudRestore, setPendingCloudRestore] = useState<{
    file: DriveFileItem;
    jsonText: string;
  } | null>(null);
  const driveCloudFileIdRef = useRef<string | null>(null);

  const [bluetoothFirstEnabled, setBluetoothFirstEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('omniskan_bluetooth_first_v1');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });

  const handleToggleBluetoothFirst = useCallback(() => {
    setBluetoothFirstEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('omniskan_bluetooth_first_v1', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleToggleDriveAutoSync = useCallback((enabled: boolean) => {
    setDriveAutoSyncEnabled(enabled);
    saveDriveAutoSyncPref(enabled);
  }, []);

  const refreshDriveFilesWithToken = useCallback(async (token: string) => {
    setIsLoadingDriveFiles(true);
    try {
      const files = await listEchoMeshDriveFiles(token);
      setDriveFiles(files);
    } catch {
      // Keep existing UI state cleanly
    } finally {
      setIsLoadingDriveFiles(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initGoogleDriveAuth(
      (user, token) => {
        setDriveUser(user);
        setDriveNeedsAuth(false);
        if (user.email) {
          setDriveLastEmail(user.email);
          saveDriveLastEmailHint(user.email);
        }
        void refreshDriveFilesWithToken(token);
      },
      () => {
        setDriveUser(null);
        setDriveNeedsAuth(true);
        setDriveFiles([]);
      }
    );
    return () => unsubscribe();
  }, [refreshDriveFilesWithToken]);

  const checkCloudStatePrompt = useCallback(async (token: string) => {
    try {
      const latest = await findLatestCloudStateFile(token);
      if (!latest) return;
      driveCloudFileIdRef.current = latest.id;
      const jsonText = await downloadDriveFileText(token, latest.id);
      if (jsonText && jsonText.includes('scenes')) {
        setPendingCloudRestore({ file: latest, jsonText });
      }
    } catch {
      // Optional prompt; ignore if Drive check fails transiently
    }
  }, []);

  const handleGoogleSignIn = useCallback(async () => {
    setIsLoggingIn(true);
    try {
      const res = await signInWithGoogleDrive();
      if (res) {
        setDriveUser(res.user);
        setDriveNeedsAuth(false);
        if (res.user.email) {
          setDriveLastEmail(res.user.email);
          saveDriveLastEmailHint(res.user.email);
        }
        await refreshDriveFilesWithToken(res.accessToken);
        await checkCloudStatePrompt(res.accessToken);
      }
    } finally {
      setIsLoggingIn(false);
    }
  }, [refreshDriveFilesWithToken, checkCloudStatePrompt]);

  const handleGoogleSignOut = useCallback(async () => {
    await signOutGoogleDrive();
    setDriveUser(null);
    setDriveNeedsAuth(true);
    setDriveFiles([]);
    driveCloudFileIdRef.current = null;
    setDriveSyncStatusText(null);
  }, []);

  const handleRefreshDriveFiles = useCallback(async () => {
    const token = getDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      return;
    }
    await refreshDriveFilesWithToken(token);
  }, [refreshDriveFilesWithToken]);

  const handleUploadBlobToDrive = useCallback(
    async (params: {
      blob: Blob;
      fileName: string;
      mimeType: string;
      description: string;
    }) => {
      const token = getDriveAccessToken();
      if (!token) {
        setDriveNeedsAuth(true);
        throw new Error('Sesión de Google Drive expirada. Conéctate de nuevo.');
      }
      const item = await uploadBlobToGoogleDrive({
        accessToken: token,
        blob: params.blob,
        fileName: params.fileName,
        mimeType: params.mimeType,
        description: params.description,
      });
      await refreshDriveFilesWithToken(token);
      return item;
    },
    [refreshDriveFilesWithToken]
  );

  const handleDeleteDriveFile = useCallback(async (fileId: string) => {
    const token = getDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      throw new Error('Sesión de Google Drive no activa.');
    }
    await deleteDriveFile(token, fileId);
    setDriveFiles((prev) => prev.filter((f) => f.id !== fileId));
  }, []);

  const handleDownloadDriveFileText = useCallback(async (fileId: string) => {
    const token = getDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      throw new Error('Sesión de Google Drive expirada. Conéctate de nuevo.');
    }
    return downloadDriveFileText(token, fileId);
  }, []);

  const handleCreateFullBackupPayload = useCallback(() => {
    const curScenes = scenesRef.current;
    const curWorld = worldRef.current;
    const payload = {
      schemaVersion: 2,
      app: 'OMNISKAN',
      exportedAt: new Date().toISOString(),
      activeSceneId: activeSceneIdRef.current,
      scenes: curScenes,
      devices: omniskanDevices,
      cameras: securityCameras,
      activeWorld: {
        walls: curWorld.walls,
        locations: curWorld.locations,
        definedItems: curWorld.definedItems,
        coloredMeshPoints: curWorld.coloredMeshPoints,
        realPointCloud: curWorld.realPointCloud,
        aerialSpanMeters: curWorld.aerialSpanMeters,
        anomalies: curWorld.anomalies,
      },
      preferences: {
        lensMode,
        acousticMode,
        autoFilterEnabled,
        autoRecordOnEvents,
        replicaStyle,
        bluetoothFirstEnabled,
      },
      events: events.slice(0, 250),
      experimentDb,
    };
    const ply =
      curWorld.coloredMeshPoints.length > 0
        ? exportPointCloudToPly(curWorld.coloredMeshPoints)
        : null;
    const summary = `${curScenes.length} escenas · ${omniskanDevices.length} dispositivos · ${securityCameras.length} cámaras · ${curWorld.walls.length} muros · ${curWorld.coloredMeshPoints.length} pts`;
    return {
      json: JSON.stringify(payload, null, 2),
      ply,
      summary,
    };
  }, [
    lensMode,
    acousticMode,
    autoFilterEnabled,
    autoRecordOnEvents,
    replicaStyle,
    bluetoothFirstEnabled,
    omniskanDevices,
    securityCameras,
    events,
    experimentDb,
  ]);

  const handleRestoreFullBackupJson = useCallback((rawJson: string) => {
    const parsed = JSON.parse(rawJson) as {
      scenes?: SpatialSceneRecord[];
      activeSceneId?: string;
      devices?: OmniskanDeviceDossier[];
      cameras?: SecurityCameraDevice[];
      preferences?: {
        bluetoothFirstEnabled?: boolean;
      };
      activeWorld?: Partial<SpatialWorldState>;
    };
    if (Array.isArray(parsed.devices)) {
      setOmniskanDevices(parsed.devices);
      saveRegisteredDevices(parsed.devices);
    }
    if (Array.isArray(parsed.cameras)) {
      setSecurityCameras(parsed.cameras);
    }
    if (typeof parsed.preferences?.bluetoothFirstEnabled === 'boolean') {
      setBluetoothFirstEnabled(parsed.preferences.bluetoothFirstEnabled);
      try {
        localStorage.setItem(
          'omniskan_bluetooth_first_v1',
          parsed.preferences.bluetoothFirstEnabled ? '1' : '0'
        );
      } catch {
        // ignore
      }
    }
    if (Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
      scenesRef.current = parsed.scenes;
      setScenes(parsed.scenes);
      saveSceneLibrary(parsed.scenes);
      const targetId =
        parsed.activeSceneId && parsed.scenes.some((s) => s.id === parsed.activeSceneId)
          ? parsed.activeSceneId
          : parsed.scenes[0].id;
      const targetScene = parsed.scenes.find((s) => s.id === targetId) ?? parsed.scenes[0];
      activeSceneIdRef.current = targetScene.id;
      setActiveSceneId(targetScene.id);
      saveActiveSceneId(targetScene.id);
      const nextWorld = { ...worldRef.current };
      applySceneToWorld(nextWorld, targetScene);
      worldRef.current = nextWorld;
      saveSpatialMapToStorage(worldRef.current);
      setWorldSnapshot({ ...worldRef.current });
      return;
    }
    if (parsed.activeWorld && Array.isArray(parsed.activeWorld.walls)) {
      worldRef.current = {
        ...worldRef.current,
        walls: parsed.activeWorld.walls,
        locations: Array.isArray(parsed.activeWorld.locations)
          ? parsed.activeWorld.locations
          : worldRef.current.locations,
        definedItems: Array.isArray(parsed.activeWorld.definedItems)
          ? parsed.activeWorld.definedItems
          : worldRef.current.definedItems,
        coloredMeshPoints: Array.isArray(parsed.activeWorld.coloredMeshPoints)
          ? parsed.activeWorld.coloredMeshPoints
          : worldRef.current.coloredMeshPoints,
        realPointCloud: Array.isArray(parsed.activeWorld.realPointCloud)
          ? parsed.activeWorld.realPointCloud
          : worldRef.current.realPointCloud,
      };
      saveSpatialMapToStorage(worldRef.current);
      setWorldSnapshot({ ...worldRef.current });
      return;
    }
    if (Array.isArray(parsed.devices) || Array.isArray(parsed.cameras)) {
      return;
    }
    throw new Error('El archivo no contiene un respaldo OMNISKAN válido.');
  }, []);

  const handleSyncAllToDriveNow = useCallback(async () => {
    const token = getDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      setDriveSyncStatusText('Conecta tu cuenta de Google Drive para sincronizar.');
      return;
    }
    const backup = handleCreateFullBackupPayload();
    const updated = await upsertCloudStateJsonToDrive({
      accessToken: token,
      jsonContent: backup.json,
      existingFileId: driveCloudFileIdRef.current,
    });
    driveCloudFileIdRef.current = updated.id;
    setDriveSyncStatusText(
      `Sincronizado en Drive (${new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })})`
    );
    await refreshDriveFilesWithToken(token);
  }, [handleCreateFullBackupPayload, refreshDriveFilesWithToken]);

  const handleRestoreFromDriveNow = useCallback(async () => {
    const token = getDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      return;
    }
    const latest = await findLatestCloudStateFile(token);
    if (!latest) {
      setDriveSyncStatusText('No se encontró respaldo previo en Google Drive.');
      return;
    }
    driveCloudFileIdRef.current = latest.id;
    const text = await downloadDriveFileText(token, latest.id);
    setPendingCloudRestore({ file: latest, jsonText: text });
  }, []);

  // Debounced auto-save to Google Drive when the user explicitly opted in
  useEffect(() => {
    if (!driveAutoSyncEnabled || driveNeedsAuth || !driveUser) return;
    const token = getDriveAccessToken();
    if (!token) return;
    const timer = window.setTimeout(() => {
      void handleSyncAllToDriveNow().catch(() => {
        setDriveSyncStatusText('No se pudo auto-guardar en Drive.');
      });
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [
    driveAutoSyncEnabled,
    driveNeedsAuth,
    driveUser,
    scenes,
    omniskanDevices,
    securityCameras,
    bluetoothFirstEnabled,
    handleSyncAllToDriveNow,
  ]);

  const handleUploadClipToDrive = useCallback(
    async (clip: RecordedClip) => {
      const res = await fetch(clip.url);
      const blob = await res.blob();
      const ext = clip.mimeType?.includes('mp4') ? 'mp4' : 'webm';
      return handleUploadBlobToDrive({
        blob,
        fileName: `${clip.id}.${ext}`,
        mimeType: clip.mimeType || 'video/webm',
        description: `${clip.title} — ${clip.summary}`,
      });
    },
    [handleUploadBlobToDrive]
  );

  useEffect(() => {
    document.body.dataset.view = activeTab;
  }, [activeTab]);

  // Keyboard shortcut 'H' to toggle bottom dock in 3D view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === 'h' || e.key === 'H') &&
        document.activeElement?.tagName !== 'INPUT'
      ) {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Real Magnetometer EMF sensor + IMU orientation + Android Native Bridge
  useEffect(() => {
    const handleMagValue = (uT: number) => {
      const samples = magSamplesRef.current;
      samples.push(uT);
      if (samples.length > 30) samples.shift();
      const sorted = [...samples].sort((a, b) => a - b);
      const baseline = sorted[Math.floor(sorted.length / 2)] ?? 48;

      setRealTelemetry((prev) => ({
        ...prev,
        magnetometerUt: uT,
        magnetometerBaselineUt: Number(baseline.toFixed(1)),
        magnetometerSupported: true,
      }));
      worldRef.current = ingestRealEmfReading(worldRef.current, uT, baseline);
    };

    const stopMag = startRealMagnetometer(
      handleMagValue,
      () => {
        setRealTelemetry((prev) => ({ ...prev, magnetometerSupported: false }));
      }
    );

    const stopNative = registerAndroidNativeBridge((payload) => {
      setRealTelemetry((prev) => ({ ...prev, nativeBridgeActive: true }));
      if (typeof payload.magnetometerUt === 'number') {
        handleMagValue(payload.magnetometerUt);
      }
      if (payload.wifi || payload.ble) {
        worldRef.current = ingestNativeWifiAndBle(
          worldRef.current,
          payload.wifi ?? [],
          payload.ble ?? []
        );
      }
    });

    const onOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.alpha === 'number') {
        setRealTelemetry((prev) =>
          prev.imuActive ? prev : { ...prev, imuActive: true }
        );
        const yaw = Number((360 - (e.alpha % 360)).toFixed(1));
        worldRef.current = {
          ...worldRef.current,
          sensorRigYawDeg: yaw,
        };
      }
    };
    window.addEventListener('deviceorientation', onOrientation);

    return () => {
      stopMag();
      stopNative();
      window.removeEventListener('deviceorientation', onOrientation);
    };
  }, []);

  // Real HTTP RTT Ping + Multi-Device Mesh Sync Loop
  const runMeshSyncCycle = useCallback(async (roomOverride?: string) => {
    const activeRoom = roomOverride ?? telemetryRef.current.roomId;
    const pingMs = await measureRealHttpPingMs();
    const link = readNavigatorLinkInfo();
    let rttMs = link.rttMs;
    let jitterMs: number | null = null;

    if (pingMs !== null) {
      rttMs = pingMs;
      if (pingMs < 500 || pingHistoryRef.current.length === 0) {
        const hist = pingHistoryRef.current;
        if (pingMs < 500) {
          hist.push(pingMs);
          if (hist.length > 10) hist.shift();
        }
        if (hist.length >= 2) {
          const mean = hist.reduce((a, b) => a + b, 0) / hist.length;
          const variance = hist.reduce((a, b) => a + (b - mean) ** 2, 0) / hist.length;
          jitterMs = Number(Math.sqrt(variance).toFixed(1));
        }
      }
    }

    const updatedTelemetry: RealDeviceTelemetry = {
      ...telemetryRef.current,
      roomId: activeRoom,
      linkType: link.linkType,
      effectiveType: link.effectiveType,
      downlinkMbps: link.downlinkMbps,
      rttMs,
      jitterMs,
    };

    const { peers, sharedMap } = await syncWithMeshRoom({
      roomId: activeRoom,
      nodeId: localNodeIdRef.current,
      label: `Rig ${localPlatformRef.current}`,
      platform: localPlatformRef.current,
      position: worldRef.current.sensorRigPos,
      yawDeg: worldRef.current.sensorRigYawDeg,
      telemetry: updatedTelemetry,
      lanAuthToken: lanAuthTokenRef.current,
    });

    const localAnchor = worldRef.current.anchors[0];
    if (localAnchor) {
      localAnchor.rttMs = rttMs;
    }

    if (peers.length > 0) {
      worldRef.current = syncMeshPeersToWorld(
        worldRef.current,
        peers,
        localNodeIdRef.current
      );
      updatedTelemetry.meshPeersOnline = peers.length;
    }

    if (
      sharedMap &&
      sharedMap.updatedByNodeId !== localNodeIdRef.current &&
      sharedMap.updatedAt > lastAppliedSharedMapAtRef.current &&
      sharedMap.updatedAt > lastLocalMapEditRef.current
    ) {
      lastAppliedSharedMapAtRef.current = sharedMap.updatedAt;
      worldRef.current = {
        ...worldRef.current,
        walls: Array.isArray(sharedMap.walls)
          ? (sharedMap.walls as WallSegment[])
          : worldRef.current.walls,
        locations: Array.isArray(sharedMap.locations)
          ? (sharedMap.locations as LocationZone[])
          : worldRef.current.locations,
        definedItems: Array.isArray(sharedMap.definedItems)
          ? (sharedMap.definedItems as DefinedMapItem[])
          : worldRef.current.definedItems,
      };
      saveSpatialMapToStorage(worldRef.current);
      setWorldSnapshot(worldRef.current);
    }

    setRealTelemetry(updatedTelemetry);
  }, []);

  useEffect(() => {
    void runMeshSyncCycle(meshRoomId);
    const id = window.setInterval(() => {
      void runMeshSyncCycle(meshRoomId);
    }, 3000);
    return () => clearInterval(id);
  }, [meshRoomId, runMeshSyncCycle]);

  // Main 8Hz physics, real acoustic spectrum, event evaluation & HUD sync loop
  useEffect(() => {
    let lastMs = Date.now();
    const interval = window.setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.25, (now - lastMs) / 1000);
      lastMs = now;

      let nextWorld = stepSpatialSimulation(worldRef.current, dt);

      const spec = sonarAudioEngine.getSpectrumSample();
      setSpectrumState({
        bins: spec.bins,
        peakHz: spec.peakHz,
        echoDb: spec.echoDb,
      });

      if (spec.isLiveMic && spec.echoHits.length > 0) {
        nextWorld = ingestAcousticEchoHits(nextWorld, spec.echoHits);
      }

      worldRef.current = nextWorld;
      setWorldSnapshot(nextWorld);

      const evalRes = evaluateTelemetryEvents({
        humans: nextWorld.humans,
        emitters: nextWorld.emitters,
        irHotspots: irHotspotsRef.current,
        previousLostIds: previousLostIdsRef.current,
        lastTriggerByKind: lastTriggerByKindRef.current,
        nowMs: now,
      });
      previousLostIdsRef.current = evalRes.nextLostIds;

      if (evalRes.events.length > 0) {
        for (const ev of evalRes.events) {
          lastTriggerByKindRef.current[ev.kind] = now;
        }
        setEvents((prev) => [...evalRes.events, ...prev].slice(0, 60));
      }

      if (evalRes.recommendedRecordTrigger) {
        setPendingAutoRecordTrigger(evalRes.recommendedRecordTrigger);
      }
    }, 125);

    return () => window.clearInterval(interval);
  }, []);

  const handleTriggerSonarPulse = useCallback(() => {
    sonarAudioEngine.triggerChirp(acousticMode);
    worldRef.current = {
      ...worldRef.current,
      sonarPulseActive: true,
      sonarPulseRadius: 0.3,
      sonarPulseOrigin: { ...worldRef.current.sensorRigPos },
    };
    setWorldSnapshot(worldRef.current);
    setEvents((prev) => [
      {
        id: `evt-pulse-${Date.now()}`,
        timestamp: Date.now(),
        kind: 'sonar_pulse',
        severity: 'info',
        title: `Pulso Sonar (${acousticMode === 'ultrasonic' ? '19 kHz' : '2.4 kHz'})`,
        detail: isLiveMic
          ? 'Chirp emitido con captura real de eco por micrófono.'
          : 'Chirp acústico emitido (activa el micrófono en Espectro RF para capturar ecos reales).',
      },
      ...prev.slice(0, 59),
    ]);
  }, [acousticMode, isLiveMic]);

  const handleToggleWifiBounce = useCallback(() => {
    worldRef.current = {
      ...worldRef.current,
      wifiBounceEnabled: !worldRef.current.wifiBounceEnabled,
    };
    setWorldSnapshot(worldRef.current);
  }, []);

  const handleToggleAnchor = useCallback((anchorId: string) => {
    worldRef.current = {
      ...worldRef.current,
      anchors: worldRef.current.anchors.map((a) =>
        a.id === anchorId ? { ...a, online: !a.online } : a
      ),
    };
    setWorldSnapshot(worldRef.current);
  }, []);

  const handleRotateRigYaw = useCallback((deltaDeg: number) => {
    worldRef.current = {
      ...worldRef.current,
      sensorRigYawDeg: (worldRef.current.sensorRigYawDeg + deltaDeg + 360) % 360,
    };
    setWorldSnapshot(worldRef.current);
  }, []);

  const handleToggleMic = useCallback(async () => {
    if (sonarAudioEngine.isMicActive()) {
      sonarAudioEngine.stopMicrophone();
      setIsLiveMic(false);
    } else {
      const res = await sonarAudioEngine.startMicrophone();
      setIsLiveMic(res.ok);
    }
  }, []);

  const handleAddBleDevice = useCallback(
    (device: { id: string; name: string; rssiDbm: number | null }) => {
      const rig = worldRef.current.sensorRigPos;
      const yawRad = (worldRef.current.sensorRigYawDeg * Math.PI) / 180;
      const dist =
        device.rssiDbm !== null
          ? rssiToDistanceMeters(device.rssiDbm, -55, 2.2)
          : 1.8;
      const pos = {
        x: Number((rig.x + Math.sin(yawRad) * dist).toFixed(2)),
        y: 1.15,
        z: Number((rig.z - Math.cos(yawRad) * dist).toFixed(2)),
      };
      const emId = `em-ble-${device.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
      const existing = worldRef.current.emitters.find((e) => e.id === emId);
      const rssiVal = device.rssiDbm ?? -58;
      const history = existing
        ? [...existing.rssiHistory.slice(-15), rssiVal]
        : [rssiVal];
      const variation = computeSignalVariation(existing?.rssiHistory ?? [], rssiVal);

      worldRef.current = {
        ...worldRef.current,
        emitters: [
          {
            id: emId,
            name: device.name,
            kind: 'bluetooth',
            frequencyLabel:
              device.rssiDbm !== null
                ? '2.4 GHz · BLE RSSI Real'
                : '2.4 GHz · BLE Vinculado',
            position: pos,
            estimatedPosition: pos,
            velocity: { x: 0, y: 0, z: 0 },
            rssiDbm: rssiVal,
            emfMicroTesla: 0,
            irIntensity: 0,
            status: variation.isMoving ? 'moving' : 'active',
            confidence: device.rssiDbm !== null ? 86 : 70,
            rssiHistory: history,
            deltaDbm: variation.deltaDbm,
            isHiddenRisk: false,
            roomName: 'Escaneo WebBluetooth',
            lastSeenAt: Date.now(),
            rawRssiMeasured: device.rssiDbm !== null,
            sourceDetail: 'WebBluetooth Real',
            isReal: true,
          },
          ...worldRef.current.emitters.filter((e) => e.id !== emId),
        ],
      };
      setWorldSnapshot(worldRef.current);
    },
    []
  );

  const handleOpticalDetections = useCallback(
    (
      hotspots: IrHotspot[],
      motionClusters: OpticalMotionCluster[],
      fovDeg: number,
      pitchDeg: number
    ) => {
      irHotspotsRef.current = hotspots;
      worldRef.current = ingestOpticalDetections(
        worldRef.current,
        hotspots,
        motionClusters,
        fovDeg,
        pitchDeg
      );
    },
    []
  );

  const handleScanStructureToMap = useCallback(
    (rays: OpticalStructureRay[], fovDeg: number, createWall: boolean) => {
      worldRef.current = ingestOpticalStructureScan(
        worldRef.current,
        rays,
        fovDeg,
        createWall
      );
      lastLocalMapEditRef.current = Date.now();
      saveSpatialMapToStorage(worldRef.current);
      setWorldSnapshot(worldRef.current);
    },
    []
  );

  const handleFloorAction = useCallback(
    (pos: { x: number; z: number }) => {
      if (mapToolMode === 'draw_wall') {
        if (!pendingWallStart) {
          setPendingWallStart(pos);
        } else {
          worldRef.current = addScannedWallSegment(
            worldRef.current,
            pendingWallStart,
            pos,
            wallMaterial
          );
          lastLocalMapEditRef.current = Date.now();
          saveSpatialMapToStorage(worldRef.current);
          setWorldSnapshot(worldRef.current);
          setPendingWallStart(null);
        }
      } else if (mapToolMode === 'define_location') {
        setDraftLocationPos(pos);
        setDraftLocName('');
      } else if (mapToolMode === 'define_item') {
        setDraftItemPos(pos);
        setDraftItemName('');
        setDraftItemNotes('');
      } else if (mapToolMode === 'measure_distance') {
        const snapped = snapPointToWallCorner(pos, worldRef.current.walls, 0.9);
        const pt: Vector3 = { x: snapped.x, y: 0.05, z: snapped.z };
        const tag = snapped.snapped ? snapped.cornerLabel ?? 'Esquina' : null;
        setMeasurePoints((prev) => {
          const reset = !prev[0] || (prev[0] && prev[1]);
          setMeasureCornerLabels((prevL) => (reset ? [tag, null] : [prevL[0], tag]));
          return reset ? [pt, null] : [prev[0], pt];
        });
      }
    },
    [mapToolMode, pendingWallStart, wallMaterial]
  );

  const handleSaveScanSnapshot = useCallback(
    (label: string, source: DepthAcquisitionSource) => {
      const w = worldRef.current;
      const metrics = computeSpatialMetrics({
        points: w.coloredMeshPoints,
        lidarPoints: w.realPointCloud,
        walls: w.walls,
        depthSource: source,
      });
      const snap: SpatialScanSnapshot = {
        id: `scan-${Date.now()}`,
        label,
        roomId: meshRoomId,
        createdAt: Date.now(),
        depthSource: source,
        pointCount: metrics.pointCount,
        wallCount: w.walls.length,
        estimatedFloorAreaM2: metrics.estimatedFloorAreaM2,
        estimatedVolumeM3: metrics.estimatedVolumeM3,
        points: w.coloredMeshPoints.slice(0, 2200),
        walls: w.walls,
        anomalies: w.anomalies,
      };
      setExperimentDb((prev) => appendSpatialScanSnapshot(prev, snap));
    },
    [meshRoomId]
  );

  const handleLoadScanSnapshot = useCallback((scan: SpatialScanSnapshot) => {
    worldRef.current = {
      ...worldRef.current,
      coloredMeshPoints: scan.points,
      walls: scan.walls,
      anomalies: scan.anomalies,
      lidarOverlayEnabled: true,
    };
    setDepthSource(scan.depthSource);
    lastLocalMapEditRef.current = Date.now();
    saveSpatialMapToStorage(worldRef.current);
    setWorldSnapshot(worldRef.current);
    setShowLidarCloud(true);
  }, []);

  const handleDeleteScanSnapshot = useCallback((scanId: string) => {
    setExperimentDb((prev) => deleteSpatialScanSnapshot(prev, scanId));
  }, []);

  const handleSaveOpticalCapture = useCallback((cap: OpticalCaptureRecord) => {
    setExperimentDb((prev) => appendOpticalCaptureRecord(prev, cap));
  }, []);

  const handleSaveRfSnapshot = useCallback(
    (locationLabel: string, sdrModelUsed: string | null) => {
      const emList = worldRef.current.emitters.map((e) => ({
        id: e.id,
        name: e.name,
        kind: e.kind,
        frequencyLabel: e.frequencyLabel,
        rssiDbm: e.rssiDbm,
        rawRssiMeasured: Boolean(e.rawRssiMeasured),
      }));
      const measured = emList.filter((e) => e.rawRssiMeasured);
      const meanRssi =
        measured.length > 0
          ? Number(
              (measured.reduce((acc, e) => acc + e.rssiDbm, 0) / measured.length).toFixed(1)
            )
          : null;
      setExperimentDb((prev) =>
        appendRfLocationSnapshot(prev, {
          id: `rf-${Date.now()}`,
          locationLabel,
          roomId: meshRoomId,
          createdAt: Date.now(),
          emitterCount: emList.length,
          meanRssiDbm: meanRssi,
          sdrHardwareUsed: sdrModelUsed,
          emitters: emList,
        })
      );
    },
    [meshRoomId]
  );

  const handleSaveDraftLocation = () => {
    if (!draftLocationPos) return;
    const name = draftLocName.trim() || `Locación ${worldRef.current.locations.length + 1}`;
    worldRef.current = addLocationZone(worldRef.current, {
      name,
      center: draftLocationPos,
      radiusMeters: draftLocRadius,
      colorHex: draftLocColor,
    });
    lastLocalMapEditRef.current = Date.now();
    saveSpatialMapToStorage(worldRef.current);
    setWorldSnapshot(worldRef.current);
    setDraftLocationPos(null);
    setMapToolMode('navigate');
  };

  const handleSaveDraftItem = () => {
    if (!draftItemPos) return;
    const containingLoc = worldRef.current.locations.find(
      (loc) =>
        Math.hypot(draftItemPos.x - loc.center.x, draftItemPos.z - loc.center.z) <=
        loc.radiusMeters
    );
    const name = draftItemName.trim() || `Objeto ${worldRef.current.definedItems.length + 1}`;
    worldRef.current = addDefinedMapItem(worldRef.current, {
      name,
      category: draftItemCategory,
      position: { x: draftItemPos.x, y: draftItemHeight, z: draftItemPos.z },
      locationId: containingLoc?.id,
      locationName: containingLoc?.name || 'Área General',
      notes: draftItemNotes.trim(),
    });
    lastLocalMapEditRef.current = Date.now();
    saveSpatialMapToStorage(worldRef.current);
    setWorldSnapshot(worldRef.current);
    setDraftItemPos(null);
    setMapToolMode('navigate');
  };

  const handlePublishMapToRoom = async () => {
    const res = await publishRoomSpatialMap({
      roomId: meshRoomId,
      nodeId: localNodeIdRef.current,
      walls: worldRef.current.walls,
      locations: worldRef.current.locations,
      definedItems: worldRef.current.definedItems,
      lanAuthToken: lanAuthTokenRef.current,
    });
    if (res) {
      setMapSyncBanner(`Mapa 3D compartido en sala ${meshRoomId}`);
    } else {
      setMapSyncBanner('Mapa guardado localmente (sin conexión o requiere desbloqueo de Escudo LAN).');
    }
    window.setTimeout(() => setMapSyncBanner(null), 2600);
  };

  const handleCamerasChanged = useCallback(
    (
      nextCameras: SecurityCameraDevice[],
      nextSecrets: Record<string, CameraSecretCredentials>
    ) => {
      setSecurityCameras(nextCameras);
      setCameraSecrets(nextSecrets);
      const nonCameraItems = worldRef.current.definedItems.filter(
        (it) => !it.id.startsWith('camitem-')
      );
      const cameraItems: DefinedMapItem[] = nextCameras.map((cam) => ({
        id: `camitem-${cam.id}`,
        name: cam.name,
        category: 'camara_sensor',
        position: cam.position,
        locationId: cam.locationId,
        locationName: cam.locationName || 'Vigilancia LAN',
        notes: `${cam.protocol} · ${cam.localIp} · Horario ${cam.scheduleMode}`,
        createdAt: cam.pairedAt,
      }));
      worldRef.current = {
        ...worldRef.current,
        definedItems: [...nonCameraItems, ...cameraItems],
      };
      lastLocalMapEditRef.current = Date.now();
      saveSpatialMapToStorage(worldRef.current);
      setWorldSnapshot(worldRef.current);
    },
    []
  );

  const handleExportMapJson = useCallback(() => {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        roomId: meshRoomId,
        walls: worldRef.current.walls,
        locations: worldRef.current.locations,
        definedItems: worldRef.current.definedItems,
        realPointCloud: worldRef.current.realPointCloud.slice(-360),
        anomalies: worldRef.current.anomalies,
        aerialSpanMeters: worldRef.current.aerialSpanMeters,
      },
      null,
      2
    );
  }, [meshRoomId]);

  const handleClipSaved = useCallback((clip: RecordedClip) => {
    setClips((prev) => [clip, ...prev]);
  }, []);

  const handleDeleteClip = useCallback((id: string) => {
    setClips((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((c) => c.id !== id);
    });
  }, []);

  const selectedHuman =
    selected?.kind === 'human'
      ? worldSnapshot.humans.find((h) => h.id === selected.id) ?? null
      : null;
  const selectedEmitter =
    selected?.kind === 'emitter'
      ? worldSnapshot.emitters.find((e) => e.id === selected.id) ?? null
      : null;
  const selectedLocation =
    selected?.kind === 'location'
      ? worldSnapshot.locations.find((l) => l.id === selected.id) ?? null
      : null;
  const selectedItem =
    selected?.kind === 'item'
      ? worldSnapshot.definedItems.find((it) => it.id === selected.id) ?? null
      : null;
  const selectedWall =
    selected?.kind === 'wall'
      ? worldSnapshot.walls.find((w) => w.id === selected.id) ?? null
      : null;
  const selectedAnomaly =
    selected?.kind === 'anomaly'
      ? worldSnapshot.anomalies.find((an) => an.id === selected.id) ?? null
      : null;

  const activeEmittersCount = worldSnapshot.emitters.filter(
    (e) => e.status !== 'lost'
  ).length;
  const onlineAnchorsCount = worldSnapshot.anchors.filter((a) => a.online).length;
  const mapStatsLabel = `${worldSnapshot.walls.length} muros · ${worldSnapshot.locations.length} locaciones · ${worldSnapshot.definedItems.length} cosas`;

  const activeSceneMeta = scenes.find((s) => s.id === activeSceneId);
  const totalConnectedDevices =
    omniskanDevices.filter((d) => d.status === 'online').length ||
    securityCameras.filter((c) => c.status === 'online').length;
  const unreadAlertsCount = events.filter((e) => e.severity !== 'info').length;

  const sidebarItems: Array<{
    id: string;
    label: string;
    icon: typeof Home;
    badge?: number | string;
    isActive: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'overview',
      label: 'Centro de control',
      icon: Home,
      isActive: activeTab === 'overview',
      onClick: () => {
        setActiveTab('overview');
        setSidebarOpen(false);
      },
    },
    {
      id: 'devices',
      label: 'Dispositivos',
      icon: Cpu,
      badge: omniskanDevices.length || undefined,
      isActive: activeTab === 'devices',
      onClick: () => {
        setActiveTab('devices');
        setSidebarOpen(false);
      },
    },
    {
      id: 'radar',
      label: 'Radar espacial',
      icon: Radar,
      isActive: activeTab === 'spatial' && spatialSubMode === 'polar_nomap',
      onClick: () => {
        setActiveTab('spatial');
        setSpatialSubMode('polar_nomap');
        setSidebarOpen(false);
      },
    },
    {
      id: 'people',
      label: 'Detección de personas',
      icon: Users,
      badge: worldSnapshot.humans.length || undefined,
      isActive: activeTab === 'people',
      onClick: () => {
        setActiveTab('people');
        setSidebarOpen(false);
      },
    },
    {
      id: 'cameras',
      label: 'Cámaras en vivo',
      icon: Camera,
      badge: securityCameras.length || undefined,
      isActive: activeTab === 'cameras',
      onClick: () => {
        setActiveTab('cameras');
        setSidebarOpen(false);
      },
    },
    {
      id: 'recordings',
      label: 'Grabaciones',
      icon: Video,
      badge: clips.length || undefined,
      isActive: activeTab === 'recordings',
      onClick: () => {
        setActiveTab('recordings');
        setSidebarOpen(false);
      },
    },
    {
      id: 'audio',
      label: 'Audio inteligente',
      icon: Volume2,
      isActive: activeTab === 'audio',
      onClick: () => {
        setActiveTab('audio');
        setSidebarOpen(false);
      },
    },
    {
      id: 'spatial',
      label: 'Gemelo digital 3D',
      icon: Box,
      isActive: activeTab === 'spatial' && spatialSubMode === '3d',
      onClick: () => {
        setActiveTab('spatial');
        setSpatialSubMode('3d');
        setSidebarOpen(false);
      },
    },
    {
      id: 'scan',
      label: 'Escaneo de espacios',
      icon: ScanLine,
      isActive: showLocationScanner,
      onClick: () => {
        setShowLocationScanner(true);
        setSidebarOpen(false);
      },
    },
    {
      id: 'geo_map',
      label: 'Mapa GPS y Brújula',
      icon: MapPin,
      badge: worldSnapshot.locations.filter((l) => l.gps).length || undefined,
      isActive: activeTab === 'geo_map',
      onClick: () => {
        setActiveTab('geo_map');
        setSidebarOpen(false);
      },
    },
    {
      id: 'optical',
      label: 'Visor Óptico / IR',
      icon: Eye,
      isActive: activeTab === 'optical',
      onClick: () => {
        setActiveTab('optical');
        setSidebarOpen(false);
      },
    },
    {
      id: 'spectrum',
      label: 'Sensores y señales',
      icon: Activity,
      isActive: activeTab === 'spectrum',
      onClick: () => {
        setActiveTab('spectrum');
        setSidebarOpen(false);
      },
    },
    {
      id: 'ai_events',
      label: 'Eventos e IA',
      icon: Sparkles,
      badge: unreadAlertsCount || undefined,
      isActive: activeTab === 'ai_events' || activeTab === 'research',
      onClick: () => {
        setActiveTab('ai_events');
        setSidebarOpen(false);
      },
    },
    {
      id: 'security',
      label: 'Seguridad y privacidad',
      icon: Shield,
      isActive: activeTab === 'security',
      onClick: () => {
        setActiveTab('security');
        setSidebarOpen(false);
      },
    },
    {
      id: 'settings',
      label: 'Configuración',
      icon: Settings,
      isActive: activeTab === 'settings',
      onClick: () => {
        setActiveTab('settings');
        setSidebarOpen(false);
      },
    },
  ];

  const handleControlCenterNavigate = (
    section:
      | 'devices'
      | 'radar'
      | 'people'
      | 'cameras'
      | 'recordings'
      | 'audio'
      | 'digital_twin'
      | 'scan'
      | 'sensors'
      | 'ai_events'
      | 'security'
      | 'settings'
  ) => {
    switch (section) {
      case 'devices':
        setActiveTab('devices');
        break;
      case 'radar':
        setActiveTab('spatial');
        setSpatialSubMode('polar_nomap');
        break;
      case 'people':
        setActiveTab('people');
        break;
      case 'cameras':
        setActiveTab('cameras');
        break;
      case 'recordings':
        setActiveTab('recordings');
        break;
      case 'audio':
        setActiveTab('audio');
        break;
      case 'digital_twin':
        setActiveTab('spatial');
        setSpatialSubMode('3d');
        break;
      case 'scan':
        setShowLocationScanner(true);
        break;
      case 'sensors':
        setActiveTab('spectrum');
        break;
      case 'ai_events':
        setActiveTab('ai_events');
        break;
      case 'security':
        setActiveTab('security');
        break;
      case 'settings':
        setActiveTab('settings');
        break;
    }
  };

  return (
    <div className="w-full h-[100dvh] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] flex flex-col bg-[#050912] text-slate-100 overflow-hidden">
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm shrink-0">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {/* OMNISKAN Top Header Bar */}
      <header className="h-14 px-3 sm:px-4 border-b border-[#192846] bg-[#070D1A]/95 flex items-center justify-between gap-2 sm:gap-3 shrink-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            aria-label="Abrir menú lateral"
            onClick={() => setSidebarOpen((v) => !v)}
            className="lg:hidden p-1.5 rounded-lg border border-[#1B2C4E] text-slate-200 hover:border-cyan-400"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="flex items-center gap-2 text-left shrink-0 group"
          >
            <span className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-600 via-cyan-400 to-violet-500 p-[2px] shadow-[0_0_16px_rgba(6,182,212,0.35)]">
              <span className="w-full h-full rounded-full bg-[#050912] flex items-center justify-center">
                <span className="w-2.5 h-2.5 rounded-full bg-cyan-300 group-hover:scale-110 transition-transform" />
              </span>
            </span>
            <span className="flex flex-col leading-none">
              <span className="font-display text-base font-bold tracking-wider bg-gradient-to-r from-cyan-200 via-white to-violet-300 bg-clip-text text-transparent">
                OMNISKAN
              </span>
              <span className="hidden sm:block text-[9px] text-slate-400 tracking-wide">
                See · Record · Understand · Map
              </span>
            </span>
          </button>

          {/* Active Location / Scene Pill */}
          <div className="hidden md:flex items-center gap-1.5 bg-[#0B1426] border border-[#1C2E52] rounded-xl px-2.5 py-1 text-xs ml-2">
            <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <select
              value={activeSceneId}
              onChange={(e) => handleSelectScene(e.target.value)}
              aria-label="Ubicación o escena activa"
              className="bg-transparent text-slate-100 font-medium focus:outline-none max-w-[165px]"
            >
              {scenes.map((sc) => (
                <option key={sc.id} value={sc.id} className="bg-[#091122] text-slate-100">
                  {sc.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Center Status Chips (Real Counts Only!) */}
        <div className="hidden xl:flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('devices')}
            className="flex items-center gap-2 px-3 py-1 rounded-full bg-[#0B1426] border border-[#1C2E52] hover:border-cyan-400/60"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                totalConnectedDevices > 0 ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
            />
            <span className="text-slate-200 font-mono-tabular">
              {totalConnectedDevices} conectado(s) · {omniskanDevices.length} reg.
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('devices')}
            className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-300 font-bold text-[10px]"
          >
            YI
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('devices')}
            className="px-2 py-0.5 rounded bg-blue-500/20 border border-cyan-400/40 text-cyan-200 font-bold text-[10px]"
          >
            V360L
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            aria-label="Buscar eventos IA"
            onClick={() => setActiveTab('ai_events')}
            className="p-2 rounded-lg bg-[#0B1426] border border-[#1C2E52] hover:border-cyan-400 text-slate-300"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Alertas y eventos"
            onClick={() => setActiveTab('ai_events')}
            className="relative p-2 rounded-lg bg-[#0B1426] border border-[#1C2E52] hover:border-cyan-400 text-slate-300"
          >
            <Bell className="w-3.5 h-3.5" />
            {unreadAlertsCount > 0 && (
              <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                {unreadAlertsCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              if (driveNeedsAuth || !driveUser) {
                void handleGoogleSignIn();
              } else {
                setActiveTab('security');
              }
            }}
            disabled={isLoggingIn}
            title={
              driveUser && !driveNeedsAuth
                ? `Nube Google Drive conectada (${driveUser.email || ''})`
                : driveLastEmail
                  ? `Reconectar ${driveLastEmail} (Google Drive)`
                  : 'Iniciar sesión con Google Drive'
            }
            className={`flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              driveUser && !driveNeedsAuth
                ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25'
                : 'bg-[#0B1426] border-cyan-500/40 text-cyan-200 hover:border-cyan-400'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span className="hidden sm:inline max-w-[120px] truncate">
              {isLoggingIn
                ? 'Conectando...'
                : driveUser && !driveNeedsAuth
                  ? driveUser.displayName?.split(' ')[0] || 'Drive Activo'
                  : 'Iniciar sesión'}
            </span>
          </button>
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={handleTriggerSonarPulse}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 hover:brightness-110 text-slate-950 text-xs font-bold transition-all whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Radar className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Pulso Sonar</span>
          </button>
        </div>
      </header>

      {/* Main Body: Left Sidebar + Active Workspace */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Mobile Backdrop */}
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden fixed inset-0 bg-black/70 z-30"
          />
        )}

        {/* OMNISKAN Persistent Left Sidebar */}
        <aside
          aria-label="Menú principal OMNISKAN"
          className={`${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          } fixed lg:static inset-y-0 left-0 z-40 w-60 shrink-0 bg-[#070D1A] border-r border-[#182744] flex flex-col justify-between transition-transform duration-200 overflow-y-auto`}
        >
          <nav className="p-2.5 flex flex-col gap-0.5">
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-all ${
                    item.isActive
                      ? 'bg-gradient-to-r from-blue-600/35 to-cyan-500/20 border border-cyan-400/50 text-white shadow-[0_0_20px_rgba(37,99,235,0.2)]'
                      : 'border border-transparent text-slate-400 hover:text-slate-100 hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        item.isActive ? 'text-cyan-300' : 'text-slate-500'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-full bg-violet-500/25 text-violet-200 font-mono-tabular text-[10px]">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Bottom-left Active Technologies Status Card (Strictly Honest!) */}
          <div className="p-2.5">
            <div className="rounded-xl bg-[#050A16] border border-[#192846] p-3 flex flex-col gap-1.5 text-[10px]">
              <div className="font-semibold text-slate-200 mb-0.5">Estado del Sistema</div>
              {[
                { label: 'Offline-First / IndexedDB', ok: true },
                { label: 'Zero Trust AES-256-GCM', ok: true },
                { label: 'Gemelo 3D WebGL', ok: true },
                { label: 'Micrófono / FFT real', ok: isLiveMic },
                { label: 'Bridge macOS / Hardware', ok: macosBridge.connected },
              ].map((st) => (
                <div key={st.label} className="flex items-center gap-1.5 text-slate-300">
                  <CheckCircle2
                    className={`w-3 h-3 shrink-0 ${
                      st.ok ? 'text-emerald-400' : 'text-slate-600'
                    }`}
                  />
                  <span className={st.ok ? 'text-slate-300' : 'text-slate-500'}>
                    {st.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-[#050912]">
          {activeTab === 'overview' && (
            <OmniskanControlCenter
              sceneName={activeSceneMeta?.name ?? 'Escena 1'}
              sceneShapeLabel={activeSceneMeta?.shapeLabel ?? 'Vacía'}
              world={worldSnapshot}
              cameras={securityCameras}
              devices={omniskanDevices}
              events={events}
              clips={clips}
              spectrumBins={spectrumState.bins}
              peakHz={spectrumState.peakHz}
              echoDb={spectrumState.echoDb}
              isLiveMic={isLiveMic}
              voiceEnhanced={audioFusionConfig.voiceEnhancement}
              audioOutputMode={audioFusionConfig.outputMode}
              onToggleMic={() => void handleToggleMic()}
              onToggleVoiceEnhanced={() =>
                setAudioFusionConfig((prev) => ({
                  ...prev,
                  voiceEnhancement: !prev.voiceEnhancement,
                }))
              }
              onNavigate={handleControlCenterNavigate}
              onOpenScanner={() => {
                setAutoStartScannerCamera(false);
                setShowLocationScanner(true);
              }}
              onOpenCameraScanner={() => {
                setShowLiveVideoScanner(true);
              }}
            />
          )}

          {activeTab === 'devices' && (
            <OmniskanDeviceManagerView
              devices={omniskanDevices}
              cameras={securityCameras}
              locations={worldSnapshot.locations}
              roomId={meshRoomId}
              deviceId={localNodeIdRef.current}
              lanAuthToken={lanAuthToken}
              onAddDevice={(dev) => {
                setOmniskanDevices((prev) => {
                  const next = [dev, ...prev];
                  saveRegisteredDevices(next);
                  return next;
                });
              }}
              onUpdateDevice={(dev) => {
                setOmniskanDevices((prev) => {
                  const next = prev.map((d) => (d.id === dev.id ? dev : d));
                  saveRegisteredDevices(next);
                  return next;
                });
              }}
              onDeleteDevice={(devId) => {
                setOmniskanDevices((prev) => {
                  const next = prev.filter((d) => d.id !== devId);
                  saveRegisteredDevices(next);
                  return next;
                });
              }}
              onLinkCamera={(cam, dossier) => {
                setOmniskanDevices((prev) => {
                  const next = [dossier, ...prev.filter((d) => d.id !== dossier.id)];
                  saveRegisteredDevices(next);
                  return next;
                });
                const nextCams = [cam, ...securityCameras.filter((c) => c.id !== cam.id)];
                handleCamerasChanged(nextCams, cameraSecrets);
              }}
              onOpenLegacyCameras={() => setActiveTab('cameras')}
            />
          )}

          {activeTab === 'people' && <PeopleDetectionView world={worldSnapshot} />}

          {activeTab === 'audio' && (
            <AudioIntelligenceView
              spectrumBins={spectrumState.bins}
              peakHz={spectrumState.peakHz}
              echoDb={spectrumState.echoDb}
              isLiveMic={isLiveMic}
              onToggleMic={() => void handleToggleMic()}
              config={audioFusionConfig}
              onChangeConfig={setAudioFusionConfig}
              cameras={securityCameras}
              clips={clips}
            />
          )}

          {activeTab === 'ai_events' && (
            <AiEventsSearchView
              events={events}
              clips={clips}
              world={worldSnapshot}
              onOpenResearchConsole={() => setActiveTab('research')}
            />
          )}

          {activeTab === 'security' && (
            <ZeroTrustSecurityView
              deviceFingerprint={deviceFingerprint}
              devices={omniskanDevices}
              roomId={meshRoomId}
              deviceId={localNodeIdRef.current}
              platform={localPlatformRef.current}
              lanAuthToken={lanAuthToken}
              onChangeLanAuthToken={setLanAuthToken}
              bluetoothFirstEnabled={bluetoothFirstEnabled}
              onToggleBluetoothFirst={handleToggleBluetoothFirst}
              driveUser={driveUser}
              driveLastEmail={driveLastEmail}
              driveNeedsAuth={driveNeedsAuth}
              isLoggingInDrive={isLoggingIn}
              driveAutoSyncEnabled={driveAutoSyncEnabled}
              driveSyncStatusText={driveSyncStatusText}
              onGoogleSignIn={handleGoogleSignIn}
              onToggleDriveAutoSync={handleToggleDriveAutoSync}
              onSyncAllToDriveNow={handleSyncAllToDriveNow}
              onRestoreFromDriveNow={handleRestoreFromDriveNow}
              onRevokeDevice={(devId) => {
                setOmniskanDevices((prev) => {
                  const next = prev.map((d) =>
                    d.id === devId
                      ? {
                          ...d,
                          status:
                            d.status === 'revoked' ? ('offline' as const) : ('revoked' as const),
                        }
                      : d
                  );
                  saveRegisteredDevices(next);
                  return next;
                });
              }}
              onOpenCameraVault={() => setActiveTab('cameras')}
            />
          )}
        {activeTab === 'geo_map' && (
          <GeoMapLocationsView
            locations={worldSnapshot.locations}
            cameras={securityCameras}
            emitters={worldSnapshot.emitters}
            humans={worldSnapshot.humans}
            onCreateLocation={(zone) => {
              const nextState = addLocationZone(worldRef.current, zone);
              const created = nextState.locations[nextState.locations.length - 1];
              worldRef.current = nextState;
              lastLocalMapEditRef.current = Date.now();
              saveSpatialMapToStorage(worldRef.current);
              setWorldSnapshot(worldRef.current);
              return created;
            }}
            onUpdateLocation={(updated) => {
              worldRef.current = {
                ...worldRef.current,
                locations: worldRef.current.locations.map((l) =>
                  l.id === updated.id ? updated : l
                ),
              };
              lastLocalMapEditRef.current = Date.now();
              saveSpatialMapToStorage(worldRef.current);
              setWorldSnapshot(worldRef.current);
            }}
            onDeleteLocation={(locId) => {
              worldRef.current = removeLocationZone(worldRef.current, locId);
              lastLocalMapEditRef.current = Date.now();
              saveSpatialMapToStorage(worldRef.current);
              setWorldSnapshot(worldRef.current);
            }}
            onUpdateCameras={(nextCameras) => {
              handleCamerasChanged(nextCameras, cameraSecrets);
            }}
            onOpenCameraView={() => setActiveTab('cameras')}
            onOpen3DForLocation={(locId) => {
              setSelected({ kind: 'location', id: locId });
              setActiveTab('spatial');
              setSpatialSubMode('3d');
            }}
            onOpenScannerForLocation={() => {
              setAutoStartScannerCamera(false);
              setShowLocationScanner(true);
            }}
          />
        )}
        {activeTab === 'spatial' && (
          <div className="relative w-full h-full">
            {spatialSubMode === '3d' ? (
              <Canvas3DErrorBoundary
                onFallbackToRadar={() => setSpatialSubMode('polar_nomap')}
              >
                <SpatialTwinCanvas
                  worldRef={worldRef}
                  selected={selected}
                  onSelect={setSelected}
                  cameraPreset={cameraPreset}
                  cameraTriggerVersion={cameraTriggerVersion}
                  replicaStyle={replicaStyle}
                  showLidarCloud={showLidarCloud}
                  showPolygonalMesh={showPolygonalMesh}
                  showWalls={showWalls}
                  showTrails={showTrails}
                  mapToolMode={mapToolMode}
                  pendingWallStart={pendingWallStart}
                  measurePoints={measurePoints}
                  comparisonOverlay={comparisonOverlay}
                  onFloorAction={handleFloorAction}
                  onFallbackToRadar={() => setSpatialSubMode('polar_nomap')}
                />
              </Canvas3DErrorBoundary>
            ) : (
              <PolarRadarFinder
                worldRef={worldRef}
                selected={selected}
                onSelect={setSelected}
                rangeMeters={polarRangeMeters}
                onChangeRange={setPolarRangeMeters}
              />
            )}

            {/* Top-Left Real-Data HUD Readout + 3D / Sin-Mapa Mode Switch + Map Directory Toggle */}
            <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2 z-10 max-w-[94vw]">
              <div className="bg-[#0A0F1A]/92 border border-[#1B2538] rounded-md px-3 py-1.5 text-xs flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1.5 text-cyan-300 font-mono-tabular whitespace-nowrap">
                  <Radar className="w-3.5 h-3.5" />
                  {onlineAnchorsCount} {onlineAnchorsCount === 1 ? 'Nodo Mesh' : 'Nodos Mesh'}
                </span>
                <span className="text-slate-600">·</span>
                <span className="flex items-center gap-1.5 text-emerald-300 font-mono-tabular whitespace-nowrap">
                  <Users className="w-3.5 h-3.5" />
                  {worldSnapshot.humans.length} Detecciones
                </span>
                <span className="text-slate-600">·</span>
                <span className="flex items-center gap-1.5 text-amber-300 font-mono-tabular whitespace-nowrap">
                  <Radio className="w-3.5 h-3.5" />
                  {activeEmittersCount} Emisores
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-sky-300 font-mono-tabular whitespace-nowrap">
                  {worldSnapshot.locations.length} Locaciones · {worldSnapshot.definedItems.length} Cosas
                </span>
                {realTelemetry.rttMs !== null && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="text-slate-300 font-mono-tabular whitespace-nowrap">
                      RTT {realTelemetry.rttMs}ms
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center bg-[#0A0F1A]/92 border border-[#1B2538] rounded-md p-0.5">
                <button
                  type="button"
                  onClick={() => setSpatialSubMode('3d')}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    spatialSubMode === '3d'
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Gemelo 3D
                </button>
                <button
                  type="button"
                  onClick={() => setSpatialSubMode('polar_nomap')}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    spatialSubMode === 'polar_nomap'
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Sin Mapa 3D (Radar)
                </button>
              </div>

              {spatialSubMode === '3d' && (
                <>
                  {/* Compact Scene Switcher + New + Reset Controls */}
                  <div className="flex items-center gap-1 bg-[#0A0F1A]/92 border border-[#1B2538] rounded-md px-1.5 py-0.5">
                    <select
                      value={activeSceneId}
                      onChange={(e) => handleSelectScene(e.target.value)}
                      aria-label="Cambiar escena 3D"
                      className="bg-transparent text-xs text-cyan-200 font-medium max-w-[140px] focus:outline-none"
                    >
                      {scenes.map((sc) => (
                        <option key={sc.id} value={sc.id} className="bg-[#0B101B] text-slate-100">
                          {sc.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleCreateNewScene()}
                      className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-[11px] font-semibold text-emerald-200 whitespace-nowrap"
                    >
                      + Nueva
                    </button>
                    {confirmResetSceneHud ? (
                      <div className="flex items-center gap-1 px-1">
                        <span className="text-[10px] text-rose-200">¿Reset?</span>
                        <button
                          type="button"
                          onClick={handleResetCurrentScene}
                          className="px-1.5 py-0.5 rounded bg-rose-500 text-white font-bold text-[10px]"
                        >
                          Sí
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmResetSceneHud(false)}
                          className="px-1 py-0.5 rounded text-slate-300 text-[10px]"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmResetSceneHud(true)}
                        className="px-2 py-1 rounded bg-rose-950/50 hover:bg-rose-900/60 text-[11px] font-semibold text-rose-200 whitespace-nowrap"
                      >
                        Resetear
                      </button>
                    )}
                  </div>

                  {/* 3D Replica Render Style Switcher: Paredes / Detallado / Blueprint */}
                  <div
                    role="group"
                    aria-label="Estilo visual de la réplica 3D"
                    className="flex items-center bg-[#0A0F1A]/95 border border-[#1B2C4E] rounded-md p-0.5 text-[11px]"
                  >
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
                        onClick={() => handleChangeReplicaStyle(st.id)}
                        className={`px-2 py-1 rounded font-semibold transition-colors whitespace-nowrap ${
                          replicaStyle === st.id
                            ? st.id === 'blueprint'
                              ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/60'
                              : st.id === 'detailed'
                                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/50'
                                : 'bg-slate-200/20 text-white border border-slate-300/60'
                            : 'text-slate-400 hover:text-slate-100 border border-transparent'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setVideoScannerRefineMode(false);
                      setShowLiveVideoScanner(true);
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 text-xs font-bold text-slate-950 flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 shadow-[0_0_14px_rgba(34,211,238,0.28)]"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Activar Cámara 3D
                  </button>

                  {(worldSnapshot.walls.length > 0 || worldSnapshot.definedItems.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setVideoScannerRefineMode(true);
                        setShowLiveVideoScanner(true);
                      }}
                      title="Perfecciona colores reales y profundidad de esta réplica 3D con la cámara LiDAR sin borrar muebles, ventanas ni cuadros"
                      className="px-2.5 py-1.5 rounded-md border border-emerald-400/70 bg-emerald-500/20 hover:bg-emerald-500/30 text-xs font-semibold text-emerald-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                      Refinar con LiDAR
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setAutoStartScannerCamera(false);
                      setShowLocationScanner(true);
                    }}
                    className="px-2.5 py-1.5 rounded-md border border-amber-400/60 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-semibold text-amber-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Layers className="w-3.5 h-3.5 text-amber-300" />
                    Trazar / LiDAR
                    {worldSnapshot.anomalies.length > 0 && (
                      <span className="ml-0.5 px-1.5 py-0.2 rounded bg-rose-500/30 text-rose-200 font-mono-tabular text-[10px]">
                        {worldSnapshot.anomalies.length}!
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMapDirectory((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                      showMapDirectory
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                        : 'bg-[#0A0F1A]/92 border-[#1B2538] text-slate-200 hover:border-cyan-400'
                    }`}
                  >
                    <List className="w-3.5 h-3.5 text-cyan-300" />
                    Locaciones y Cosas ({worldSnapshot.locations.length + worldSnapshot.definedItems.length + worldSnapshot.walls.length})
                  </button>
                </>
              )}
            </div>

            {/* Tool Instruction Toast when placing walls/locations/items */}
            {spatialSubMode === '3d' && mapToolMode !== 'navigate' && (
              <div className="absolute top-14 left-3 z-10 bg-cyan-950/92 border border-cyan-400/60 rounded-md px-3 py-1.5 text-xs text-cyan-100 flex flex-wrap items-center gap-2 max-w-[92vw]">
                {mapToolMode === 'draw_wall' && (
                  <>
                    <span>
                      {pendingWallStart
                        ? `Inicio muro (${pendingWallStart.x}, ${pendingWallStart.z}). Toca el punto final en el piso 3D.`
                        : 'Toca en el piso 3D el inicio del muro escaneado.'}
                    </span>
                    <select
                      value={wallMaterial}
                      onChange={(e) => setWallMaterial(e.target.value as WallMaterial)}
                      aria-label="Material de muro"
                      className="bg-[#06090F] border border-cyan-500/50 rounded px-2 py-0.5 text-xs text-cyan-100"
                    >
                      <option value="concrete">Concreto</option>
                      <option value="drywall">Tablaroca</option>
                      <option value="glass">Cristal</option>
                    </select>
                    {pendingWallStart && (
                      <button
                        type="button"
                        onClick={() => setPendingWallStart(null)}
                        className="text-amber-300 underline"
                      >
                        Reiniciar trazo
                      </button>
                    )}
                  </>
                )}
                {mapToolMode === 'define_location' && (
                  <span>Toca una zona del piso 3D para definir y nombrar una Locación.</span>
                )}
                {mapToolMode === 'define_item' && (
                  <span>Toca cualquier punto del mapa 3D para definir una Cosa, equipo o referencia.</span>
                )}
                {mapToolMode === 'measure_distance' && (
                  <span className="font-mono-tabular">
                    {measurePoints[0] && measurePoints[1]
                      ? `Distancia ${measureCornerLabels[0] ?? 'P1'} → ${measureCornerLabels[1] ?? 'P2'}: ${measurePointDistance(measurePoints[0], measurePoints[1]).distanceM.toFixed(2)} m · (${measurePoints[0].x}, ${measurePoints[0].z}) → (${measurePoints[1].x}, ${measurePoints[1].z})`
                      : measurePoints[0]
                      ? `${measureCornerLabels[0] ?? 'Punto A'} (${measurePoints[0].x}, ${measurePoints[0].z}) fijado. Toca otra esquina del modelo 3D.`
                      : 'Toca dos esquinas iluminadas (E1, E2...) o puntos del piso para medir en metros.'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMapToolMode('navigate');
                    setPendingWallStart(null);
                  }}
                  className="ml-1 px-2 py-0.5 rounded bg-black/40 text-slate-200 hover:text-white"
                >
                  Salir
                </button>
              </div>
            )}

            {mapSyncBanner && (
              <div className="absolute top-14 right-3 z-20 bg-emerald-950/95 border border-emerald-400/60 rounded-md px-3 py-1.5 text-xs text-emerald-200">
                {mapSyncBanner}
              </div>
            )}

            {/* Locations & Defined Things Directory Panel */}
            {spatialSubMode === '3d' && showMapDirectory && (
              <aside
                data-testid="map-directory-drawer"
                className="absolute top-24 left-3 w-80 max-w-[92vw] max-h-[60vh] overflow-y-auto bg-[#0A0F1A]/95 border border-[#1B2538] rounded-lg p-3.5 z-20 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between border-b border-[#1B2538] pb-2">
                  <div className="text-xs font-semibold text-slate-100">
                    Mapa del Lugar ({worldSnapshot.walls.length}M · {worldSnapshot.locations.length}L · {worldSnapshot.definedItems.length}C)
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handlePublishMapToRoom()}
                      className="px-2 py-1 rounded bg-cyan-500/20 border border-cyan-500/50 text-[11px] text-cyan-200 flex items-center gap-1"
                    >
                      <Share2 className="w-3 h-3" />
                      Compartir Sala
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMapDirectory(false)}
                      aria-label="Cerrar directorio de mapa"
                      className="p-1 text-slate-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {worldSnapshot.locations.length === 0 &&
                worldSnapshot.definedItems.length === 0 &&
                worldSnapshot.walls.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">
                    Escanea con cámara, traza muros o define locaciones y cosas usando los botones de abajo.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2 text-xs">
                    {worldSnapshot.locations.map((loc) => (
                      <div
                        key={loc.id}
                        className="flex items-center justify-between gap-2 bg-[#06090F] border border-[#1B2538] rounded p-2"
                      >
                        <button
                          type="button"
                          onClick={() => setSelected({ kind: 'location', id: loc.id })}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="font-semibold text-cyan-300 truncate">{loc.name}</div>
                          <div className="text-[10px] font-mono-tabular text-slate-400">
                            Locación · R {loc.radiusMeters.toFixed(1)}m · ({loc.center.x}, {loc.center.z})
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar ${loc.name}`}
                          onClick={() => {
                            worldRef.current = removeLocationZone(worldRef.current, loc.id);
                            lastLocalMapEditRef.current = Date.now();
                            saveSpatialMapToStorage(worldRef.current);
                            setWorldSnapshot(worldRef.current);
                          }}
                          className="p-1 text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}

                    {worldSnapshot.definedItems.map((it) => (
                      <div
                        key={it.id}
                        className="flex items-center justify-between gap-2 bg-[#06090F] border border-[#1B2538] rounded p-2"
                      >
                        <button
                          type="button"
                          onClick={() => setSelected({ kind: 'item', id: it.id })}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="font-semibold text-amber-300 truncate">{it.name}</div>
                          <div className="text-[10px] font-mono-tabular text-slate-400 truncate">
                            {it.locationName || 'General'} · Alt {it.position.y.toFixed(1)}m
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar ${it.name}`}
                          onClick={() => {
                            worldRef.current = removeDefinedMapItem(worldRef.current, it.id);
                            lastLocalMapEditRef.current = Date.now();
                            saveSpatialMapToStorage(worldRef.current);
                            setWorldSnapshot(worldRef.current);
                          }}
                          className="p-1 text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}

                    {worldSnapshot.walls.map((w) => (
                      <div
                        key={w.id}
                        className="flex items-center justify-between gap-2 bg-[#06090F] border border-[#1B2538] rounded p-2"
                      >
                        <button
                          type="button"
                          onClick={() => setSelected({ kind: 'wall', id: w.id })}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="font-medium text-slate-200 truncate">{w.label}</div>
                          <div className="text-[10px] font-mono-tabular text-slate-400">
                            Muro ({w.material})
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar ${w.label}`}
                          onClick={() => {
                            worldRef.current = removeWallSegment(worldRef.current, w.id);
                            lastLocalMapEditRef.current = Date.now();
                            saveSpatialMapToStorage(worldRef.current);
                            setWorldSnapshot(worldRef.current);
                          }}
                          className="p-1 text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    {worldSnapshot.anomalies.map((an) => (
                      <div
                        key={an.id}
                        className="flex items-center justify-between gap-2 bg-[#06090F] border border-amber-500/40 rounded p-2"
                      >
                        <button
                          type="button"
                          onClick={() => setSelected({ kind: 'anomaly', id: an.id })}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="font-semibold text-amber-300 truncate flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            {an.title}
                          </div>
                          <div className="text-[10px] font-mono-tabular text-slate-400 truncate">
                            {an.severity.toUpperCase()} · ({an.position.x}, {an.position.z})
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`Eliminar ${an.title}`}
                          onClick={() => {
                            worldRef.current = {
                              ...worldRef.current,
                              anomalies: worldRef.current.anomalies.filter((a) => a.id !== an.id),
                            };
                            saveSpatialMapToStorage(worldRef.current);
                            setWorldSnapshot(worldRef.current);
                          }}
                          className="p-1 text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </aside>
            )}

            {/* Selected Target Precision Inspector Card */}
            {(selectedHuman || selectedEmitter || selectedLocation || selectedItem || selectedWall || selectedAnomaly) && (
              <aside
                data-testid="target-inspector"
                className="absolute top-14 sm:top-3 right-3 w-72 bg-[#0A0F1A]/95 border border-[#1B2538] rounded-lg p-3.5 z-20 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2 border-b border-[#1B2538] pb-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-100">
                      {selectedHuman
                        ? selectedHuman.label
                        : selectedEmitter
                        ? selectedEmitter.name
                        : selectedLocation
                        ? selectedLocation.name
                        : selectedItem
                        ? selectedItem.name
                        : selectedAnomaly
                        ? selectedAnomaly.title
                        : selectedWall?.label}
                    </div>
                    <div className="text-xs text-slate-400">
                      {selectedHuman
                        ? selectedHuman.roomName
                        : selectedEmitter
                        ? `${selectedEmitter.sourceDetail || selectedEmitter.roomName} · ${selectedEmitter.frequencyLabel}`
                        : selectedLocation
                        ? 'Locación Definida en Mapa 3D'
                        : selectedItem
                        ? `${selectedItem.locationName || 'Mapa 3D'} · ${selectedItem.category}`
                        : selectedAnomaly
                        ? `Anomalía 3D (${selectedAnomaly.severity.toUpperCase()})`
                        : `Muro Escaneado (${selectedWall?.material})`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    aria-label="Cerrar inspector"
                    className="p-1 text-slate-400 hover:text-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {selectedHuman && (
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono-tabular">
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">ESTATURA</div>
                      <div className="text-emerald-300 font-semibold">
                        {selectedHuman.heightMeters.toFixed(2)} m
                      </div>
                    </div>
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">DISTANCIA</div>
                      <div className="text-cyan-300 font-semibold">
                        {distance3D(
                          worldSnapshot.sensorRigPos,
                          selectedHuman.position
                        ).toFixed(2)}{' '}
                        m
                      </div>
                    </div>
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">VELOCIDAD</div>
                      <div className="text-slate-100">
                        {selectedHuman.speedMps.toFixed(2)} m/s
                      </div>
                    </div>
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">CONFIANZA</div>
                      <div className="text-emerald-300">
                        {selectedHuman.confidence}%
                      </div>
                    </div>
                  </div>
                )}

                {selectedEmitter && (
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono-tabular">
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">ALTURA (Y)</div>
                      <div className="text-cyan-300 font-semibold">
                        {selectedEmitter.estimatedPosition.y.toFixed(2)} m
                      </div>
                    </div>
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">DISTANCIA</div>
                      <div className="text-slate-100 font-semibold">
                        {distance3D(
                          worldSnapshot.sensorRigPos,
                          selectedEmitter.estimatedPosition
                        ).toFixed(2)}{' '}
                        m
                      </div>
                    </div>
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">SEÑAL RF</div>
                      <div className="text-amber-300">
                        {selectedEmitter.rawRssiMeasured
                          ? `${selectedEmitter.rssiDbm.toFixed(1)} dBm`
                          : 'RSSI N/D'}
                      </div>
                    </div>
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                      <div className="text-[10px] text-slate-400">CAMPO EMF</div>
                      <div className="text-rose-300">
                        {selectedEmitter.emfMicroTesla > 0
                          ? `${selectedEmitter.emfMicroTesla.toFixed(1)} μT`
                          : '—'}
                      </div>
                    </div>
                  </div>
                )}

                {selectedLocation && (
                  <div className="flex flex-col gap-2 text-xs">
                    <div className="grid grid-cols-2 gap-2 font-mono-tabular">
                      <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                        <div className="text-[10px] text-slate-400">CENTRO (X, Z)</div>
                        <div className="text-cyan-300">
                          {selectedLocation.center.x}, {selectedLocation.center.z}
                        </div>
                      </div>
                      <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                        <div className="text-[10px] text-slate-400">RADIO</div>
                        <div className="text-slate-100">
                          {selectedLocation.radiusMeters.toFixed(1)} m
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        worldRef.current = removeLocationZone(worldRef.current, selectedLocation.id);
                        lastLocalMapEditRef.current = Date.now();
                        saveSpatialMapToStorage(worldRef.current);
                        setWorldSnapshot(worldRef.current);
                        setSelected(null);
                      }}
                      className="py-1.5 rounded bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs font-medium"
                    >
                      Eliminar Locación
                    </button>
                  </div>
                )}

                {selectedItem && (
                  <div className="flex flex-col gap-2 text-xs">
                    <div className="grid grid-cols-2 gap-2 font-mono-tabular">
                      <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                        <div className="text-[10px] text-slate-400">ALTURA (Y)</div>
                        <div className="text-cyan-300">{selectedItem.position.y.toFixed(2)} m</div>
                      </div>
                      <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                        <div className="text-[10px] text-slate-400">COORDS (X, Z)</div>
                        <div className="text-slate-100">
                          {selectedItem.position.x}, {selectedItem.position.z}
                        </div>
                      </div>
                    </div>
                    {selectedItem.notes && (
                      <div className="bg-[#06090F] border border-[#1B2538] rounded p-2 text-slate-300">
                        {selectedItem.notes}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          worldRef.current = updateDefinedMapItem(worldRef.current, selectedItem.id, {
                            position: {
                              ...selectedItem.position,
                              y: Number((selectedItem.position.y + 0.3).toFixed(2)),
                            },
                          });
                          lastLocalMapEditRef.current = Date.now();
                          saveSpatialMapToStorage(worldRef.current);
                          setWorldSnapshot(worldRef.current);
                        }}
                        className="flex-1 py-1.5 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-cyan-200 text-xs"
                      >
                        +0.3m Altura
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          worldRef.current = removeDefinedMapItem(worldRef.current, selectedItem.id);
                          lastLocalMapEditRef.current = Date.now();
                          saveSpatialMapToStorage(worldRef.current);
                          setWorldSnapshot(worldRef.current);
                          setSelected(null);
                        }}
                        className="flex-1 py-1.5 rounded bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs"
                      >
                        Eliminar
                      </button>
                    </div>
                  </div>
                )}

                {selectedWall && (
                  <div className="flex flex-col gap-2 text-xs">
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2 font-mono-tabular text-slate-300">
                      Inicio ({selectedWall.start.x}, {selectedWall.start.z}) → Fin ({selectedWall.end.x}, {selectedWall.end.z})
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        worldRef.current = removeWallSegment(worldRef.current, selectedWall.id);
                        lastLocalMapEditRef.current = Date.now();
                        saveSpatialMapToStorage(worldRef.current);
                        setWorldSnapshot(worldRef.current);
                        setSelected(null);
                      }}
                      className="py-1.5 rounded bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs font-medium"
                    >
                      Eliminar Muro
                    </button>
                  </div>
                )}

                {selectedAnomaly && (
                  <div className="flex flex-col gap-2 text-xs">
                    <div className="bg-[#06090F] border border-amber-500/40 rounded p-2 text-slate-200">
                      {selectedAnomaly.detail}
                    </div>
                    <div className="bg-[#06090F] border border-[#1B2538] rounded p-2 text-[11px] text-cyan-200">
                      <strong>Acción:</strong> {selectedAnomaly.recommendation}
                    </div>
                    <div className="grid grid-cols-2 gap-2 font-mono-tabular">
                      <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                        <div className="text-[10px] text-slate-400">COORDS (X,Y,Z)</div>
                        <div className="text-amber-300">
                          {selectedAnomaly.position.x}, {selectedAnomaly.position.y}, {selectedAnomaly.position.z}
                        </div>
                      </div>
                      <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                        <div className="text-[10px] text-slate-400">FUENTE</div>
                        <div className="text-slate-200">
                          {selectedAnomaly.source === 'gemini_3d_ai' ? 'Gemini 3D + LiDAR' : 'LiDAR/Foto Offline'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        worldRef.current = {
                          ...worldRef.current,
                          anomalies: worldRef.current.anomalies.filter((a) => a.id !== selectedAnomaly.id),
                        };
                        saveSpatialMapToStorage(worldRef.current);
                        setWorldSnapshot(worldRef.current);
                        setSelected(null);
                      }}
                      className="py-1.5 rounded bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs font-medium"
                    >
                      Descartar Anomalía
                    </button>
                  </div>
                )}

                {(selectedHuman || selectedEmitter || selectedItem || selectedAnomaly) && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('optical')}
                    className="mt-1 w-full py-1.5 rounded bg-cyan-500/20 border border-cyan-500/50 hover:bg-cyan-500/30 text-cyan-200 text-xs font-medium transition-colors"
                  >
                    Localizar en Visor Óptico AR
                  </button>
                )}
              </aside>
            )}

            {/* Inline Modal: Define Location Zone */}
            {draftLocationPos && (
              <div
                role="dialog"
                aria-modal="true"
                className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
              >
                <div className="w-full max-w-sm bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
                  <h3 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-cyan-400" />
                    Definir Locación en Mapa 3D ({draftLocationPos.x}, {draftLocationPos.z})
                  </h3>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    <span>Nombre de la Locación / Zona</span>
                    <input
                      type="text"
                      value={draftLocName}
                      onChange={(e) => setDraftLocName(e.target.value)}
                      placeholder="Ej. Recepción, Pasillo, Bodega..."
                      autoFocus
                      className="bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded px-3 py-2 text-xs text-slate-100 outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    <span>Radio de Zona: {draftLocRadius.toFixed(1)} m</span>
                    <input
                      type="range"
                      min={1.2}
                      max={6}
                      step={0.3}
                      value={draftLocRadius}
                      onChange={(e) => setDraftLocRadius(Number(e.target.value))}
                      className="accent-cyan-400"
                    />
                  </label>
                  <div className="flex items-center gap-2 text-xs text-slate-300">
                    <span>Color:</span>
                    {['#06B6D4', '#10B981', '#F59E0B', '#A78BFA', '#F43F5E'].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setDraftLocColor(hex)}
                        aria-label={`Color ${hex}`}
                        className={`w-6 h-6 rounded border-2 ${
                          draftLocColor === hex ? 'border-white scale-110' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDraftLocationPos(null)}
                      className="px-3 py-1.5 rounded border border-[#1B2538] text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDraftLocation}
                      className="px-3.5 py-1.5 rounded bg-cyan-500 text-slate-950 text-xs font-semibold"
                    >
                      Guardar Locación
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Inline Modal: Define Thing / Object inside 3D Map */}
            {draftItemPos && (
              <div
                role="dialog"
                aria-modal="true"
                className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
              >
                <div className="w-full max-w-sm bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
                  <h3 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                    <Box className="w-4 h-4 text-amber-400" />
                    Definir Cosa en Mapa 3D ({draftItemPos.x}, {draftItemPos.z})
                  </h3>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    <span>Nombre / Qué es</span>
                    <input
                      type="text"
                      value={draftItemName}
                      onChange={(e) => setDraftItemName(e.target.value)}
                      placeholder="Ej. Router Principal, Puerta Sur, Cámara..."
                      autoFocus
                      className="bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded px-3 py-2 text-xs text-slate-100 outline-none"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1 text-xs text-slate-300">
                      <span>Categoría</span>
                      <select
                        value={draftItemCategory}
                        onChange={(e) => setDraftItemCategory(e.target.value as SpatialItemCategory)}
                        className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-2 text-xs text-slate-100"
                      >
                        <option value="equipo_rf">Equipo RF / WiFi</option>
                        <option value="camara_sensor">Cámara / Sensor IR</option>
                        <option value="puerta_acceso">Puerta / Acceso</option>
                        <option value="mobiliario">Mobiliario / Obstáculo</option>
                        <option value="persona_puesto">Puesto / Persona</option>
                        <option value="referencia">Punto de Referencia</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-slate-300">
                      <span>Altura (Y): {draftItemHeight.toFixed(1)} m</span>
                      <input
                        type="range"
                        min={0.2}
                        max={3.0}
                        step={0.1}
                        value={draftItemHeight}
                        onChange={(e) => setDraftItemHeight(Number(e.target.value))}
                        className="mt-2 accent-amber-400"
                      />
                    </label>
                  </div>
                  <label className="flex flex-col gap-1 text-xs text-slate-300">
                    <span>Notas</span>
                    <input
                      type="text"
                      value={draftItemNotes}
                      onChange={(e) => setDraftItemNotes(e.target.value)}
                      placeholder="Detalle adicional opcional"
                      className="bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded px-3 py-2 text-xs text-slate-100 outline-none"
                    />
                  </label>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDraftItemPos(null)}
                      className="px-3 py-1.5 rounded border border-[#1B2538] text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDraftItem}
                      className="px-3.5 py-1.5 rounded bg-amber-400 text-slate-950 text-xs font-semibold"
                    >
                      Colocar en Mapa 3D
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Collapsible Bottom Control Dock */}
            {spatialSubMode === '3d' && (
              <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[94vw]">
                <button
                  type="button"
                  onClick={() => setDockCollapsed((v) => !v)}
                  className="mb-1.5 px-3 py-1 rounded-t-md bg-[#0A0F1A]/95 border border-[#1B2538] text-[11px] font-medium text-slate-300 hover:text-cyan-300 flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  {dockCollapsed ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      Mostrar Controles (H)
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      Ocultar Controles (H)
                    </>
                  )}
                </button>

                {!dockCollapsed && (
                  <div className="bg-[#0A0F1A]/94 border border-[#1B2538] rounded-lg px-3 py-2.5 flex flex-col gap-2">
                    {/* Row A: Place 3D Scanning, Location & Item Definition Tools */}
                    <div className="flex flex-wrap items-center justify-center gap-1.5 border-b border-[#1B2538] pb-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMapToolMode('navigate');
                          setPendingWallStart(null);
                        }}
                        className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          mapToolMode === 'navigate'
                            ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50'
                            : 'bg-[#06090F] border border-[#1B2538] text-slate-300'
                        }`}
                      >
                        <MousePointer className="w-3.5 h-3.5" />
                        Navegar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMapToolMode('draw_wall');
                          setPendingWallStart(null);
                        }}
                        className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          mapToolMode === 'draw_wall'
                            ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50'
                            : 'bg-[#06090F] border border-[#1B2538] text-slate-300'
                        }`}
                      >
                        <PenTool className="w-3.5 h-3.5" />
                        Trazar Muro
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMapToolMode('define_location');
                          setPendingWallStart(null);
                        }}
                        className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          mapToolMode === 'define_location'
                            ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/50'
                            : 'bg-[#06090F] border border-[#1B2538] text-slate-300'
                        }`}
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        Definir Locación
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMapToolMode('define_item');
                          setPendingWallStart(null);
                        }}
                        className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          mapToolMode === 'define_item'
                            ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50'
                            : 'bg-[#06090F] border border-[#1B2538] text-slate-300'
                        }`}
                      >
                        <Box className="w-3.5 h-3.5" />
                        Definir Cosa
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMapToolMode('measure_distance');
                          setPendingWallStart(null);
                        }}
                        className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          mapToolMode === 'measure_distance'
                            ? 'bg-amber-400/25 text-amber-200 border border-amber-400/60'
                            : 'bg-[#06090F] border border-[#1B2538] text-slate-300'
                        }`}
                      >
                        <Ruler className="w-3.5 h-3.5" />
                        Medir XYZ
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('optical')}
                        className="px-2.5 py-1.5 rounded text-xs font-semibold bg-emerald-500/15 border border-emerald-400/60 hover:bg-emerald-500/25 text-emerald-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Escanear Lugar con Cámara
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLocationScanner(true)}
                        className="px-2.5 py-1.5 rounded text-xs font-semibold bg-amber-500/15 border border-amber-400/60 hover:bg-amber-500/25 text-amber-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        Modelo 3D LiDAR + Aérea
                      </button>
                    </div>

                    {/* Row B: Camera Presets, Layers & Rig Heading */}
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <div className="flex items-center gap-1 bg-[#06090F] p-1 rounded-md border border-[#1B2538]">
                        {(
                          [
                            ['isometric', 'Isométrica'],
                            ['top', 'Planta'],
                            ['rig_pov', 'Rig AR'],
                            ['side', 'Lateral'],
                          ] as const
                        ).map(([preset, label]) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              setCameraPreset(preset);
                              setCameraTriggerVersion((v) => v + 1);
                            }}
                            className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              cameraPreset === preset
                                ? 'bg-cyan-500/20 text-cyan-200'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <button
                          type="button"
                          onClick={() => setShowLidarCloud((v) => !v)}
                          className={`px-2.5 py-1 rounded text-xs border transition-colors whitespace-nowrap shrink-0 ${
                            showLidarCloud
                              ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200'
                              : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                          }`}
                        >
                          Nube Puntos
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowPolygonalMesh((v) => !v)}
                          className={`px-2.5 py-1 rounded text-xs border transition-colors whitespace-nowrap shrink-0 ${
                            showPolygonalMesh
                              ? 'bg-violet-500/20 border-violet-400/60 text-violet-200'
                              : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                          }`}
                        >
                          Malla 3D
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowWalls((v) => !v)}
                          className={`px-2.5 py-1 rounded text-xs border transition-colors whitespace-nowrap shrink-0 ${
                            showWalls
                              ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200'
                              : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                          }`}
                        >
                          Muros
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowTrails((v) => !v)}
                          className={`px-2.5 py-1 rounded text-xs border transition-colors whitespace-nowrap shrink-0 ${
                            showTrails
                              ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-200'
                              : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                          }`}
                        >
                          Rutas
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleWifiBounce}
                          className={`px-2.5 py-1 rounded text-xs border transition-colors whitespace-nowrap shrink-0 ${
                            worldSnapshot.wifiBounceEnabled
                              ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-200'
                              : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                          }`}
                        >
                          Mesh Vivo
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 border-l border-[#1B2538] pl-3">
                        <Compass className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        <button
                          type="button"
                          onClick={() => handleRotateRigYaw(-15)}
                          aria-label="Girar rig izquierda"
                          className="px-2 py-1 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-xs font-mono-tabular text-slate-200"
                        >
                          -15°
                        </button>
                        <span className="text-xs font-mono-tabular text-cyan-300 w-10 text-center">
                          {Math.round(worldSnapshot.sensorRigYawDeg)}°
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRotateRigYaw(15)}
                          aria-label="Girar rig derecha"
                          className="px-2 py-1 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-xs font-mono-tabular text-slate-200"
                        >
                          +15°
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'cameras' && (
          <SecurityCamerasView
            roomId={meshRoomId}
            deviceId={localNodeIdRef.current}
            deviceFingerprint={deviceFingerprint}
            platform={localPlatformRef.current}
            locations={worldSnapshot.locations}
            cameras={securityCameras}
            cameraSecrets={cameraSecrets}
            onChangeCameras={handleCamerasChanged}
            lanAuthToken={lanAuthToken}
            onChangeLanAuthToken={setLanAuthToken}
            onClipSaved={handleClipSaved}
            onTelemetryEvent={(ev) =>
              setEvents((prev) => [ev, ...prev].slice(0, 60))
            }
            onLocateCameraIn3D={(camId) => {
              setSelected({ kind: 'item', id: `camitem-${camId}` });
              setActiveTab('spatial');
              setSpatialSubMode('3d');
            }}
            driveConnected={!driveNeedsAuth && !!driveUser}
            onUploadVaultToDrive={async (blob, fileName) => {
              await handleUploadBlobToDrive({
                blob,
                fileName,
                mimeType: 'application/json',
                description: 'Bóveda cifrada AES-256-GCM de cámaras Yi IoT y red local',
              });
            }}
            onOpenAutoConnect={() => setActiveTab('devices')}
          />
        )}

        {activeTab === 'optical' && (
          <OpticalCameraView
            worldRef={worldRef}
            lensMode={lensMode}
            onChangeLensMode={setLensMode}
            autoFilterEnabled={autoFilterEnabled}
            onToggleAutoFilter={() => setAutoFilterEnabled((v) => !v)}
            autoRecordOnEvents={autoRecordOnEvents}
            onToggleAutoRecordOnEvents={() => setAutoRecordOnEvents((v) => !v)}
            onClipSaved={handleClipSaved}
            onSaveOpticalCapture={handleSaveOpticalCapture}
            onExternalThermalModelChange={setExternalThermalModel}
            onOpticalDetections={handleOpticalDetections}
            onScanStructureToMap={handleScanStructureToMap}
            pendingAutoRecordTrigger={pendingAutoRecordTrigger}
            onClearPendingAutoRecord={() => setPendingAutoRecordTrigger(null)}
            activeSceneName={scenes.find((s) => s.id === activeSceneId)?.name}
            onCapturePlacePhoto={(payload) => {
              setPendingExternalPhoto({ ...payload, nonce: Date.now() });
              setShowLocationScanner(true);
            }}
            onGenerateRoomFromCamera={handleGenerateRoomFromCamera}
            onResetScene={handleResetCurrentScene}
          />
        )}

        {activeTab === 'spectrum' && (
          <SpectrumRfPanel
            humans={worldSnapshot.humans}
            emitters={worldSnapshot.emitters}
            anchors={worldSnapshot.anchors}
            wifiBounceEnabled={worldSnapshot.wifiBounceEnabled}
            onToggleWifiBounce={handleToggleWifiBounce}
            onToggleAnchor={handleToggleAnchor}
            spectrumBins={spectrumState.bins}
            peakHz={spectrumState.peakHz}
            echoDb={spectrumState.echoDb}
            isLiveMic={isLiveMic}
            onToggleMic={() => void handleToggleMic()}
            acousticMode={acousticMode}
            onChangeAcousticMode={setAcousticMode}
            onTriggerChirp={handleTriggerSonarPulse}
            onInspectTarget={(kind, id) => {
              setSelected({ kind, id });
              setActiveTab('spatial');
              setSpatialSubMode('3d');
            }}
            onAddBleDevice={handleAddBleDevice}
            telemetry={realTelemetry}
            meshRoomId={meshRoomId}
            onChangeMeshRoomId={setMeshRoomId}
            onSyncMeshNow={() => void runMeshSyncCycle(meshRoomId)}
            rfSnapshots={experimentDb.rfSnapshots}
            onSaveRfSnapshot={handleSaveRfSnapshot}
            onExternalSdrModelChange={setExternalSdrModel}
            macosBridge={macosBridge}
          />
        )}

        {activeTab === 'research' && (
          <ResearchConsoleView
            roomId={meshRoomId}
            world={worldSnapshot}
            capabilities={getActivePlatformCapabilities(realTelemetry, macosBridge)}
            sensors={collectUnifiedSensorRegistry({
              telemetry: realTelemetry,
              emitters: worldSnapshot.emitters,
              isLiveMic,
              cameraActive: true,
              macosBridge,
              externalSdrModel,
              externalThermalModel,
            })}
            experiments={experimentDb}
            events={events}
            macosBridge={macosBridge}
            onProbeMacosBridge={handleProbeMacosBridge}
            driveConnected={!driveNeedsAuth && !!driveUser}
            onUploadReportToDrive={async (blob, fileName, mimeType) => {
              await handleUploadBlobToDrive({
                blob,
                fileName,
                mimeType,
                description: 'Reporte científico OMNISCAN AR / EchoMesh 3D',
              });
            }}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'recordings' && (
          <RecordingsView
            clips={clips}
            events={events}
            onDeleteClip={handleDeleteClip}
            onClearEvents={() => setEvents([])}
            driveConnected={!driveNeedsAuth && !!driveUser}
            onOpenSettingsForDrive={() => setActiveTab('settings')}
            onUploadClipToDrive={handleUploadClipToDrive}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            driveUser={driveUser}
            driveNeedsAuth={driveNeedsAuth}
            isLoggingIn={isLoggingIn}
            driveFiles={driveFiles}
            isLoadingDriveFiles={isLoadingDriveFiles}
            onGoogleSignIn={handleGoogleSignIn}
            onGoogleSignOut={handleGoogleSignOut}
            onRefreshDriveFiles={handleRefreshDriveFiles}
            onUploadBlobToDrive={handleUploadBlobToDrive}
            onDeleteDriveFile={handleDeleteDriveFile}
            lensMode={lensMode}
            onChangeLensMode={setLensMode}
            acousticMode={acousticMode}
            onChangeAcousticMode={setAcousticMode}
            autoFilterEnabled={autoFilterEnabled}
            onToggleAutoFilter={() => setAutoFilterEnabled((v) => !v)}
            autoRecordOnEvents={autoRecordOnEvents}
            onToggleAutoRecordOnEvents={() => setAutoRecordOnEvents((v) => !v)}
            wifiBounceEnabled={worldSnapshot.wifiBounceEnabled}
            onToggleWifiBounce={handleToggleWifiBounce}
            events={events}
            onExportMapJson={handleExportMapJson}
            mapStatsLabel={mapStatsLabel}
            onCreateFullBackupPayload={handleCreateFullBackupPayload}
            onRestoreFullBackupJson={handleRestoreFullBackupJson}
            onDownloadDriveFileText={handleDownloadDriveFileText}
          />
        )}
      </main>
      </div>
      <LocationScannerModal
        open={showLocationScanner}
        onClose={() => {
          setShowLocationScanner(false);
          setAutoStartScannerCamera(false);
        }}
        roomId={meshRoomId}
        deviceId={localNodeIdRef.current}
        lanAuthToken={lanAuthToken}
        world={worldSnapshot}
        savedScans={experimentDb.spatialScans}
        depthSource={depthSource}
        sceneId={activeSceneId}
        sceneName={scenes.find((s) => s.id === activeSceneId)?.name ?? 'Escena 1'}
        savedScenes={scenes.map((s) => ({
          id: s.id,
          name: s.name,
          shapeLabel: s.shapeLabel,
          wallCount: s.walls.length,
          locationCount: s.locations.length,
        }))}
        replicaStyle={replicaStyle}
        onChangeReplicaStyle={handleChangeReplicaStyle}
        autoStartCamera={autoStartScannerCamera}
        onOpenLiveVideoScanner={() => setShowLiveVideoScanner(true)}
        onOpen3DReplica={() => {
          setActiveTab('spatial');
          setSpatialSubMode('3d');
          const styleLbl =
            replicaStyle === 'simple'
              ? 'Solo Paredes'
              : replicaStyle === 'blueprint'
                ? 'Blueprint Transparente'
                : 'Detallado (Muebles y Texturas)';
          setMapSyncBanner(`Réplica 3D lista · Estilo: ${styleLbl}`);
          window.setTimeout(() => setMapSyncBanner(null), 4000);
        }}
        onQuickAddItem={(item) => {
          const newItem: DefinedMapItem = {
            id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            name: item.name,
            category: item.category,
            position: { x: item.x, y: item.y, z: item.z },
            notes: item.notes,
            createdAt: Date.now(),
          };
          worldRef.current = {
            ...worldRef.current,
            definedItems: [...worldRef.current.definedItems, newItem],
          };
          lastLocalMapEditRef.current = Date.now();
          persistActiveSceneRecord();
          saveSpatialMapToStorage(worldRef.current);
          setWorldSnapshot({ ...worldRef.current });
        }}
        pendingExternalPhoto={pendingExternalPhoto}
        onCreateNewScene={handleCreateNewScene}
        onResetCurrentScene={handleResetCurrentScene}
        onSelectScene={handleSelectScene}
        onDeleteScene={handleDeleteScene}
        onRenameScene={handleRenameScene}
        onSaveScanSnapshot={handleSaveScanSnapshot}
        onLoadScanSnapshot={handleLoadScanSnapshot}
        onDeleteScanSnapshot={handleDeleteScanSnapshot}
        onApplyComparisonOverlay={setComparisonOverlay}
        onApplyReconstruction={(patch) => {
          if (patch.createAsNewSceneName) {
            const fresh = createEmptySceneRecord(patch.createAsNewSceneName, meshRoomId);
            fresh.shapeLabel = patch.sceneShapeLabel ?? 'Personalizada';
            fresh.walls = patch.walls;
            fresh.locations = patch.locations ?? [];
            fresh.definedItems = patch.definedItems ?? [];
            fresh.realPointCloud = patch.lidarPoints;
            fresh.coloredMeshPoints = patch.coloredMeshPoints;
            fresh.aerialFloorDataUrl = patch.aerialFloorDataUrl;
            fresh.aerialSpanMeters = patch.aerialSpanMeters;
            fresh.anomalies = patch.anomalies;
            fresh.depthSource =
              patch.depthSource === 'imported_point_cloud'
                ? 'real_lidar_import'
                : 'monocular_estimated';
            const nextList = [fresh, ...scenesRef.current];
            scenesRef.current = nextList;
            activeSceneIdRef.current = fresh.id;
            setScenes(nextList);
            setActiveSceneId(fresh.id);
            saveSceneLibrary(nextList);
            saveActiveSceneId(fresh.id);
            clearLegacyMapKey();
            const nextWorld = { ...worldRef.current };
            applySceneToWorld(nextWorld, fresh);
            nextWorld.lidarOverlayEnabled = true;
            worldRef.current = nextWorld;
          } else {
            worldRef.current = {
              ...worldRef.current,
              coloredMeshPoints: patch.coloredMeshPoints,
              realPointCloud: patch.lidarPoints,
              walls: patch.walls,
              locations: patch.locations ?? worldRef.current.locations,
              definedItems: patch.definedItems ?? worldRef.current.definedItems,
              aerialFloorDataUrl: patch.aerialFloorDataUrl,
              aerialSpanMeters: patch.aerialSpanMeters,
              anomalies: patch.anomalies,
              lidarOverlayEnabled: true,
            };
            persistActiveSceneRecord({
              shapeLabel: patch.sceneShapeLabel,
            });
          }
          if (patch.depthSource) {
            setDepthSource(patch.depthSource);
          }
          lastLocalMapEditRef.current = Date.now();
          saveSpatialMapToStorage(worldRef.current);
          setWorldSnapshot({ ...worldRef.current });
          setShowLidarCloud(true);
        }}
        onInspectAnomaly={(anomalyId) => {
          setSelected({ kind: 'anomaly', id: anomalyId });
          setActiveTab('spatial');
          setSpatialSubMode('3d');
        }}
      />
      <LiveVideoLidarScanner
        open={showLiveVideoScanner}
        onClose={() => {
          setShowLiveVideoScanner(false);
          setVideoScannerRefineMode(false);
        }}
        initialPlaceName={scenes.find((s) => s.id === activeSceneId)?.name ?? 'Escaneo Video 3D'}
        hasExistingScene={worldSnapshot.walls.length > 0 || worldSnapshot.definedItems.length > 0}
        startInRefineMode={videoScannerRefineMode}
        replicaStyle={replicaStyle}
        onChangeReplicaStyle={handleChangeReplicaStyle}
        onFallbackToPhotos={() => {
          setAutoStartScannerCamera(false);
          setShowLocationScanner(true);
        }}
        onProgressiveUpdate={(payload: VideoLidarReconstructionPayload) => {
          // Real-time progressive update directly inside the 3D scene (skip overwriting when refining/appending)
          if (payload.mergeMode === 'append' || videoScannerRefineMode) {
            return;
          }
          worldRef.current = {
            ...worldRef.current,
            walls: payload.walls,
            locations: payload.locations,
            coloredMeshPoints: payload.coloredMeshPoints,
            realPointCloud: payload.lidarPoints,
            lidarOverlayEnabled: true,
          };
          setWorldSnapshot({ ...worldRef.current });
        }}
        onCompleteScan={(payload: VideoLidarReconstructionPayload) => {
          const roomCount = Math.max(1, payload.locations.length);
          const curScene = scenesRef.current.find((s) => s.id === activeSceneIdRef.current);

          if (payload.mergeMode === 'refine_active' && curScene) {
            const refined = mergeLidarRefinementIntoAiScene({
              baseWalls: curScene.walls,
              baseLocations: curScene.locations,
              baseItems: curScene.definedItems,
              baseColoredPoints: curScene.coloredMeshPoints,
              baseLidarPoints: curScene.realPointCloud,
              lidarWalls: payload.walls,
              lidarLocation: payload.location,
              lidarColoredPoints: payload.coloredMeshPoints,
              lidarPoints: payload.lidarPoints,
            });
            const updatedScene = {
              ...curScene,
              walls: refined.walls,
              locations: refined.locations,
              definedItems: refined.definedItems,
              coloredMeshPoints: refined.coloredMeshPoints,
              realPointCloud: refined.realPointCloud,
              shapeLabel: curScene.shapeLabel.includes('IA + LiDAR')
                ? curScene.shapeLabel
                : `${curScene.shapeLabel} · IA + LiDAR`,
              depthSource: 'monocular_estimated' as const,
            };
            const nextList = scenesRef.current.map((s) =>
              s.id === updatedScene.id ? updatedScene : s
            );
            scenesRef.current = nextList;
            setScenes(nextList);
            saveSceneLibrary(nextList);
            saveActiveSceneId(updatedScene.id);
            const nextWorld = { ...worldRef.current };
            applySceneToWorld(nextWorld, updatedScene);
            nextWorld.lidarOverlayEnabled = true;
            nextWorld.anomalies = analyze3DSpatialAnomaliesOffline(nextWorld);
            worldRef.current = nextWorld;
            setDepthSource('monocular_estimated');
            handleChangeReplicaStyle('detailed');
            lastLocalMapEditRef.current = Date.now();
            saveSpatialMapToStorage(worldRef.current);
            setWorldSnapshot({ ...worldRef.current });
            setShowLidarCloud(true);
            setActiveTab('spatial');
            setSpatialSubMode('3d');
            setMapSyncBanner(
              `Réplica 3D refinada (IA + LiDAR): +${refined.addedDepthPoints} puntos reales y ${refined.calibratedWallCount} muros calibrados en color.`
            );
            window.setTimeout(() => setMapSyncBanner(null), 5000);
            return;
          }

          if (payload.mergeMode === 'append' && curScene) {
            const stamp = Date.now();
            const mergedWalls = [
              ...curScene.walls,
              ...payload.walls.map((w, idx) => ({ ...w, id: `${w.id}-add-${stamp}-${idx}` })),
            ];
            const mergedLocations = [
              ...curScene.locations,
              ...payload.locations.map((l, idx) => ({ ...l, id: `${l.id}-add-${stamp}-${idx}` })),
            ];
            const mergedColored = [
              ...curScene.coloredMeshPoints,
              ...payload.coloredMeshPoints,
            ].slice(-6000);
            const mergedLidar = [
              ...curScene.realPointCloud,
              ...payload.lidarPoints,
            ].slice(-4500);
            const updatedScene = {
              ...curScene,
              walls: mergedWalls,
              locations: mergedLocations,
              coloredMeshPoints: mergedColored,
              realPointCloud: mergedLidar,
              depthSource: 'monocular_estimated' as const,
            };
            const nextList = scenesRef.current.map((s) =>
              s.id === updatedScene.id ? updatedScene : s
            );
            scenesRef.current = nextList;
            setScenes(nextList);
            saveSceneLibrary(nextList);
            saveActiveSceneId(updatedScene.id);
            const nextWorld = { ...worldRef.current };
            applySceneToWorld(nextWorld, updatedScene);
            nextWorld.lidarOverlayEnabled = true;
            nextWorld.anomalies = analyze3DSpatialAnomaliesOffline(nextWorld);
            worldRef.current = nextWorld;
            setDepthSource('monocular_estimated');
            lastLocalMapEditRef.current = Date.now();
            saveSpatialMapToStorage(worldRef.current);
            setWorldSnapshot({ ...worldRef.current });
            setShowLidarCloud(true);
            setActiveTab('spatial');
            setSpatialSubMode('3d');
            setMapSyncBanner(
              `Escaneo parcial agregado: +${payload.walls.length} muros y colores reales (${payload.coveragePct}%).`
            );
            window.setTimeout(() => setMapSyncBanner(null), 4500);
            return;
          }

          const fresh = createEmptySceneRecord(
            payload.createAsNewSceneName || payload.location.name,
            meshRoomId
          );
          fresh.shapeLabel =
            roomCount > 1
              ? `Casa/Edificio (${roomCount} cuartos)`
              : `Video LiDAR (${payload.coveragePct}%)`;
          fresh.walls = payload.walls;
          fresh.locations = payload.locations;
          fresh.realPointCloud = payload.lidarPoints;
          fresh.coloredMeshPoints = payload.coloredMeshPoints;
          fresh.depthSource = 'monocular_estimated';
          const nextList = [fresh, ...scenesRef.current];
          scenesRef.current = nextList;
          activeSceneIdRef.current = fresh.id;
          setScenes(nextList);
          setActiveSceneId(fresh.id);
          saveSceneLibrary(nextList);
          saveActiveSceneId(fresh.id);
          clearLegacyMapKey();
          const nextWorld = { ...worldRef.current };
          applySceneToWorld(nextWorld, fresh);
          nextWorld.lidarOverlayEnabled = true;
          nextWorld.anomalies = analyze3DSpatialAnomaliesOffline(nextWorld);
          worldRef.current = nextWorld;
          setDepthSource('monocular_estimated');
          lastLocalMapEditRef.current = Date.now();
          saveSpatialMapToStorage(worldRef.current);
          setWorldSnapshot({ ...worldRef.current });
          setShowLidarCloud(true);
          setActiveTab('spatial');
          setSpatialSubMode('3d');
          setMapSyncBanner(
            roomCount > 1
              ? `Edificio reconstruido: ${roomCount} cuartos · ${payload.walls.length} muros con color real.`
              : `Escaneo completado: ${payload.walls.length} muros · ${payload.coloredMeshPoints.length} pts (${payload.coveragePct}%).`
          );
          window.setTimeout(() => setMapSyncBanner(null), 4500);
        }}
      />
      {pendingCloudRestore && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-[#091122] border border-cyan-500/50 rounded-xl max-w-md w-full p-5 flex flex-col gap-3 text-xs">
            <div className="font-display text-sm font-bold text-slate-100 flex items-center gap-2">
              <Cloud className="w-4 h-4 text-cyan-400" />
              Respaldo encontrado en Google Drive
            </div>
            <p className="text-slate-300 leading-relaxed">
              Se encontró <strong>{pendingCloudRestore.file.name}</strong> en tu Google Drive. ¿Deseas cargar todas tus escenas, modelos 3D, dispositivos y cámaras guardadas en este equipo?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingCloudRestore(null)}
                className="px-3 py-1.5 rounded-lg border border-[#1B2C4E] text-slate-300"
              >
                Mantener Local
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    handleRestoreFullBackupJson(pendingCloudRestore.jsonText);
                    setDriveSyncStatusText('Datos cargados desde Google Drive.');
                  } catch {
                    setDriveSyncStatusText('No se pudo leer el respaldo de Drive.');
                  } finally {
                    setPendingCloudRestore(null);
                  }
                }}
                className="px-4 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-bold"
              >
                Cargar Todo
              </button>
            </div>
          </div>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
