export type Vec3 = {
  x: number;
  y: number; // height (elevation in meters)
  z: number;
};

export type WallMaterial = 'concrete' | 'drywall' | 'glass';

export type WallTextureKind =
  | 'plaster'
  | 'paint_matte'
  | 'brick'
  | 'concrete'
  | 'wood_panel'
  | 'tile';

export type FloorMaterialKind =
  | 'wood'
  | 'tile'
  | 'carpet'
  | 'concrete'
  | 'marble';

export type WallOpeningDetailKind =
  | 'window'
  | 'door'
  | 'painting'
  | 'mirror'
  | 'shelf'
  | 'tv_mount'
  | 'curtain'
  | 'sconce'
  | 'outlet';

export interface WallOpeningDetail {
  id: string;
  kind: WallOpeningDetailKind;
  offsetFrac: number; // 0.08..0.92 position along wall start->end
  widthM: number;
  heightM: number;
  elevationM: number; // bottom height above floor in meters
  colorHex?: string; // primary art/door/curtain/glass tint color
  frameColorHex?: string; // frame/casing/mullion color
  label?: string;
  styleHint?: string; // e.g. 'abstract', 'landscape', 'botanical', 'wood', 'dark'
  inwardSide?: 1 | -1; // local Z normal pointing into room interior
}

export interface WallSegment {
  id: string;
  label: string;
  start: { x: number; z: number };
  end: { x: number; z: number };
  height: number;
  thickness: number;
  material: WallMaterial;
  attenuationDb: number; // RF / acoustic loss through wall
  colorHex?: string; // Real sampled RGB color from camera scan
  textureKind?: WallTextureKind; // Procedural PBR finish type
  details?: WallOpeningDetail[]; // Volumetric windows, doors, framed paintings, shelves, sconces
}

export type HumanPosture = 'standing' | 'walking' | 'seated' | 'crouching';

export type HumanDetectionSource =
  | 'sonar_acoustic'
  | 'wifi_csi'
  | 'lidar_fusion'
  | 'optical_motion'
  | 'mesh_peer';

export interface HumanTarget {
  id: string;
  label: string;
  position: Vec3; // x, y (ground=0), z
  heightMeters: number;
  posture: HumanPosture;
  velocity: Vec3;
  speedMps: number;
  breathingHz: number;
  confidence: number; // 0..100
  source: HumanDetectionSource;
  behindWall: boolean;
  roomName: string;
  lastSeenAt: number;
  trail: Vec3[];
  isReal?: boolean;
}

export type EmitterKind =
  | 'wifi_router'
  | 'wifi_video_tx'
  | 'bluetooth'
  | 'cellular_5g'
  | 'emf_source'
  | 'infrared_led';

export type EmitterStatus = 'active' | 'moving' | 'fading' | 'lost';

export interface RfEmitter {
  id: string;
  name: string;
  kind: EmitterKind;
  frequencyLabel: string; // e.g. "2.412 GHz", "5.8 GHz Video", "850 nm IR", "50 Hz EMF"
  position: Vec3; // true or trilaterated 3D location (y = elevation height)
  estimatedPosition: Vec3;
  velocity: Vec3;
  rssiDbm: number; // -20 to -99 dBm
  emfMicroTesla: number; // 0.1 to 200 uT
  irIntensity: number; // 0 to 100
  status: EmitterStatus;
  confidence: number; // 0..100
  rssiHistory: number[];
  deltaDbm: number;
  isHiddenRisk: boolean;
  roomName: string;
  lastSeenAt: number;
  rawRssiMeasured?: boolean;
  sourceDetail?: string;
  isReal?: boolean;
}

export interface MeshAnchorNode {
  id: string;
  label: string;
  position: Vec3;
  txPowerDbm: number;
  online: boolean;
  bounceActive: boolean;
  isReal?: boolean;
  platform?: string;
  rttMs?: number | null;
}

export type OpticalLensMode =
  | 'normal'
  | 'low_light'
  | 'night_vision'
  | 'ir_detector'
  | 'thermal_emf'
  | 'sonar_xray';

export interface IrHotspot {
  id: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  radius: number; // normalized
  intensity: number; // 0..100
  wavelengthEst: string; // e.g. "850 nm" | "940 nm"
}

export interface OpticalMotionCluster {
  id: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  intensity: number; // 0..100
  areaRatio: number; // 0..1
}

export type TelemetryEventSeverity = 'info' | 'warning' | 'critical';

export type TelemetryEventKind =
  | 'ir_hotspot_detected'
  | 'hidden_video_tx'
  | 'behind_wall_motion'
  | 'emf_spike'
  | 'target_disappeared'
  | 'sonar_pulse';

export interface TelemetryEvent {
  id: string;
  timestamp: number;
  kind: TelemetryEventKind;
  severity: TelemetryEventSeverity;
  title: string;
  detail: string;
  position?: Vec3;
  autoRecorded?: boolean;
}

export interface RecordedClip {
  id: string;
  title: string;
  triggerKind: 'manual' | TelemetryEventKind;
  lensMode: OpticalLensMode;
  createdAt: number;
  durationSec: number;
  sizeBytes: number;
  url: string;
  mimeType: string;
  summary: string;
}

export interface LidarPoint {
  x: number;
  y: number;
  z: number;
  intensity: number;
}

export interface RoomSurfaceAppearance {
  floorHex: string;
  ceilingHex: string;
  wallHeight: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorMaterial?: FloorMaterialKind;
}

export interface GeoPointCoordinate {
  lat: number;
  lng: number;
  accuracyM?: number;
  altitudeM?: number;
  headingDeg?: number;
  capturedAt: number;
}

export interface LocationReferencePhoto {
  id: string;
  dataUrl: string;
  label: string;
  headingDeg?: number;
  gps?: GeoPointCoordinate;
  capturedAt: number;
}

export interface LocationZone {
  id: string;
  name: string;
  center: { x: number; z: number };
  radiusMeters: number;
  colorHex: string;
  surfaceColors?: RoomSurfaceAppearance;
  notes?: string;
  gps?: GeoPointCoordinate;
  referencePhotos?: LocationReferencePhoto[];
  createdAt: number;
}

export type SpatialItemCategory =
  | 'equipo_rf'
  | 'puerta_acceso'
  | 'mobiliario'
  | 'camara_sensor'
  | 'persona_puesto'
  | 'referencia';

export type FurnitureMaterialHint =
  | 'wood'
  | 'fabric'
  | 'metal'
  | 'glass'
  | 'leather'
  | 'plastic'
  | 'ceramic';

export interface DefinedMapItem {
  id: string;
  name: string;
  category: SpatialItemCategory;
  position: Vec3;
  locationId?: string;
  locationName?: string;
  notes: string;
  createdAt: number;
  widthM?: number;
  depthM?: number;
  heightM?: number;
  rotationDeg?: number;
  primaryColorHex?: string;
  secondaryColorHex?: string;
  materialHint?: FurnitureMaterialHint;
}

export interface OpticalStructureRay {
  normX: number;
  edgeStrength: number;
  estDistanceMeters: number;
}

export interface RealDeviceTelemetry {
  nodeId: string;
  roomId: string;
  platform: string;
  linkType: string;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
  jitterMs: number | null;
  magnetometerUt: number | null;
  magnetometerBaselineUt: number | null;
  magnetometerSupported: boolean;
  imuActive: boolean;
  nativeBridgeActive: boolean;
  meshPeersOnline: number;
}

export interface PhotogrammetryPoint {
  x: number;
  y: number;
  z: number;
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
}

export type SpatialAnomalyKind =
  | 'cavidad_estructural'
  | 'anomalia_emf'
  | 'emisor_ir_oculto'
  | 'transmision_rf'
  | 'diferencia_aerea'
  | 'obstaculo_no_mapeado';

export interface SpatialAnomaly {
  id: string;
  title: string;
  kind: SpatialAnomalyKind;
  severity: 'baja' | 'media' | 'alta';
  position: Vec3;
  detail: string;
  recommendation: string;
  source: 'lidar_foto_offline' | 'gemini_3d_ai';
  detectedAt: number;
}

export type PhotoScanSlot =
  | 'aerial'
  | 'north'
  | 'east'
  | 'south'
  | 'west'
  | 'detail';

export interface SpatialWorldState {
  elapsed: number;
  walls: WallSegment[];
  locations: LocationZone[];
  definedItems: DefinedMapItem[];
  anchors: MeshAnchorNode[];
  humans: HumanTarget[];
  emitters: RfEmitter[];
  realPointCloud: LidarPoint[];
  coloredMeshPoints: PhotogrammetryPoint[];
  aerialFloorDataUrl?: string;
  aerialSpanMeters: number;
  anomalies: SpatialAnomaly[];
  sensorRigPos: Vec3;
  sensorRigYawDeg: number;
  sonarPulseRadius: number;
  sonarPulseActive: boolean;
  sonarPulseOrigin: Vec3;
  wifiBounceEnabled: boolean;
  lidarOverlayEnabled: boolean;
}

export type SecurityCameraProtocol =
  | 'yi_iot_lan'
  | 'rtsp_lan_gateway'
  | 'mjpeg_http'
  | 'webrtc_peer'
  | 'ble_bridge';

export type CameraScheduleMode =
  | '24_7'
  | 'nocturno'
  | 'solo_movimiento'
  | 'horario_personalizado';

export interface CameraAiDetection {
  id: string;
  cameraId: string;
  timestamp: number;
  source: 'edge_offline' | 'gemini_vision';
  threatLevel: 'normal' | 'atencion' | 'alerta';
  summary: string;
  entities: string[];
  irDetected: boolean;
  motionScore: number;
  recommendedAction: string;
}

export interface SecurityCameraDevice {
  id: string;
  name: string;
  protocol: SecurityCameraProtocol;
  localIp: string;
  port: number;
  streamUrl: string;
  wifiSsid: string;
  bluetoothDeviceId?: string;
  bluetoothName?: string;
  locationId?: string;
  locationName?: string;
  position: Vec3;
  scheduleMode: CameraScheduleMode;
  scheduleStartHour: number;
  scheduleEndHour: number;
  aiEnabled: boolean;
  autoRecordOnAlert: boolean;
  lensMode: OpticalLensMode;
  resetConfirmed: boolean;
  pairedVia: 'qr_yi' | 'ble' | 'lan_scan' | 'webrtc_node';
  pairedAt: number;
  lastSeenAt: number;
  status: 'online' | 'pairing' | 'offline' | 'blocked';
  cameraFingerprint: string;
  peerNodeId?: string;
  gps?: GeoPointCoordinate;
  headingDeg?: number;
}

export interface CameraSecretCredentials {
  wifiPassword?: string;
  cameraUsername?: string;
  cameraPassword?: string;
  pairingToken?: string;
}

export interface AuthorizedLanDevice {
  deviceId: string;
  label: string;
  platform: string;
  fingerprint: string;
  role: 'host' | 'peer' | 'camera_node' | 'remote_viewer';
  accessMode?: 'local_ble' | 'verified_remote_wifi';
  pairedAt: number;
  lastSeenAt: number;
}

export interface BlockedConnectionAttempt {
  id: string;
  timestamp: number;
  remoteAddr: string;
  deviceId: string;
  reason: string;
  path: string;
}

export interface LanRoomSecurityStatus {
  roomId: string;
  claimed: boolean;
  bunkerLocked: boolean;
  remoteAccessEnabled?: boolean;
  authorizedDevices: AuthorizedLanDevice[];
  blockedAttempts: BlockedConnectionAttempt[];
}

