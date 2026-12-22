import type {
  OpticalLensMode,
  PhotogrammetryPoint,
  RfEmitter,
  SpatialAnomaly,
  WallSegment,
} from './types';

export type DepthAcquisitionSource =
  | 'monocular_estimated'
  | 'lidar_arkit'
  | 'arcore_depth'
  | 'external_depth'
  | 'imported_point_cloud'
  | 'acoustic_sonar_tof';

export interface SpatialScanSnapshot {
  id: string;
  label: string;
  roomId: string;
  createdAt: number;
  depthSource: DepthAcquisitionSource;
  pointCount: number;
  wallCount: number;
  estimatedFloorAreaM2: number;
  estimatedVolumeM3: number;
  points: PhotogrammetryPoint[];
  walls: WallSegment[];
  anomalies: SpatialAnomaly[];
  notes?: string;
}

export interface OpticalCaptureRecord {
  id: string;
  label: string;
  lensMode: OpticalLensMode;
  createdAt: number;
  meanLuminance: number;
  isRadiometricThermal: boolean;
  width: number;
  height: number;
  dataUrl: string;
  histogramMeanBins?: number[];
  notes?: string;
}

export interface RfLocationSnapshot {
  id: string;
  locationLabel: string;
  roomId: string;
  createdAt: number;
  emitterCount: number;
  meanRssiDbm: number | null;
  sdrHardwareUsed: string | null;
  emitters: Array<{
    id: string;
    name: string;
    kind: RfEmitter['kind'];
    frequencyLabel: string;
    rssiDbm: number;
    rawRssiMeasured: boolean;
  }>;
}

export interface ExperimentDatabaseState {
  version: 1;
  spatialScans: SpatialScanSnapshot[];
  opticalCaptures: OpticalCaptureRecord[];
  rfSnapshots: RfLocationSnapshot[];
}

const EXP_DB_LOCAL_KEY = 'omniscan_experiment_db_v1';
const IDB_NAME = 'omniscan_research_idb';
const IDB_STORE = 'experiments';
const IDB_RECORD_KEY = 'main_state_v1';

const EMPTY_DB: ExperimentDatabaseState = {
  version: 1,
  spatialScans: [],
  opticalCaptures: [],
  rfSnapshots: [],
};

function sanitizeDb(raw: Partial<ExperimentDatabaseState> | null | undefined): ExperimentDatabaseState {
  return {
    version: 1,
    spatialScans: Array.isArray(raw?.spatialScans) ? raw.spatialScans.slice(0, 20) : [],
    opticalCaptures: Array.isArray(raw?.opticalCaptures) ? raw.opticalCaptures.slice(0, 24) : [],
    rfSnapshots: Array.isArray(raw?.rfSnapshots) ? raw.rfSnapshots.slice(0, 30) : [],
  };
}

export function loadExperimentDbSync(): ExperimentDatabaseState {
  if (typeof localStorage === 'undefined') return { ...EMPTY_DB };
  try {
    const raw = localStorage.getItem(EXP_DB_LOCAL_KEY);
    if (!raw) return { ...EMPTY_DB };
    return sanitizeDb(JSON.parse(raw) as Partial<ExperimentDatabaseState>);
  } catch {
    return { ...EMPTY_DB };
  }
}

export function saveExperimentDbSync(db: ExperimentDatabaseState): void {
  const sanitized = sanitizeDb(db);
  if (typeof localStorage !== 'undefined') {
    try {
      // Keep localStorage under quota by limiting point arrays per archived scan if needed
      const compact: ExperimentDatabaseState = {
        ...sanitized,
        spatialScans: sanitized.spatialScans.map((s) => ({
          ...s,
          points: s.points.slice(0, 2200),
        })),
      };
      localStorage.setItem(EXP_DB_LOCAL_KEY, JSON.stringify(compact));
    } catch {
      // Ignore quota exceeded
    }
  }
  void writeExperimentDbToIndexedDb(sanitized);
}

export async function loadExperimentDbAsync(): Promise<ExperimentDatabaseState> {
  if (typeof indexedDB === 'undefined') {
    return loadExperimentDbSync();
  }
  try {
    const db = await openIdb();
    const record = await new Promise<ExperimentDatabaseState | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_RECORD_KEY);
      req.onsuccess = () => resolve(req.result ? sanitizeDb(req.result) : null);
      req.onerror = () => resolve(null);
    });
    db.close();
    if (record) return record;
  } catch {
    // Fallback cleanly
  }
  return loadExperimentDbSync();
}

async function writeExperimentDbToIndexedDb(state: ExperimentDatabaseState): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(state, IDB_RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore IDB errors
  }
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function appendSpatialScanSnapshot(
  db: ExperimentDatabaseState,
  scan: SpatialScanSnapshot
): ExperimentDatabaseState {
  const next: ExperimentDatabaseState = {
    ...db,
    spatialScans: [scan, ...db.spatialScans.filter((s) => s.id !== scan.id)].slice(0, 20),
  };
  saveExperimentDbSync(next);
  return next;
}

export function deleteSpatialScanSnapshot(
  db: ExperimentDatabaseState,
  scanId: string
): ExperimentDatabaseState {
  const next: ExperimentDatabaseState = {
    ...db,
    spatialScans: db.spatialScans.filter((s) => s.id !== scanId),
  };
  saveExperimentDbSync(next);
  return next;
}

export function appendOpticalCaptureRecord(
  db: ExperimentDatabaseState,
  cap: OpticalCaptureRecord
): ExperimentDatabaseState {
  const next: ExperimentDatabaseState = {
    ...db,
    opticalCaptures: [cap, ...db.opticalCaptures.filter((c) => c.id !== cap.id)].slice(0, 24),
  };
  saveExperimentDbSync(next);
  return next;
}

export function appendRfLocationSnapshot(
  db: ExperimentDatabaseState,
  snap: RfLocationSnapshot
): ExperimentDatabaseState {
  const next: ExperimentDatabaseState = {
    ...db,
    rfSnapshots: [snap, ...db.rfSnapshots.filter((r) => r.id !== snap.id)].slice(0, 30),
  };
  saveExperimentDbSync(next);
  return next;
}
