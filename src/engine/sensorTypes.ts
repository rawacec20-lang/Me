export type PlatformTarget = 'android' | 'macos' | 'ipados' | 'web';

export type ArchitectureLayerId =
  | 'core_engine'
  | 'sensor_integration'
  | 'signal_processing'
  | 'spatial_reconstruction'
  | 'ai_research'
  | 'security_layer'
  | 'experiment_storage'
  | 'platform_adapters'
  | 'export_reporting';

export type SensorCategory =
  | 'optical_rgb'
  | 'optical_nir'
  | 'thermal_radiometric'
  | 'magnetometer_emf'
  | 'imu_orientation'
  | 'acoustic_microphone'
  | 'wifi_scanner'
  | 'ble_scanner'
  | 'depth_lidar'
  | 'sdr_rf'
  | 'network_rtt';

export type SensorConnectionState =
  | 'connected'
  | 'standby'
  | 'disconnected'
  | 'permission_required'
  | 'unavailable';

export type SensorCalibrationState =
  | 'factory_calibrated'
  | 'user_calibrated'
  | 'uncalibrated'
  | 'not_applicable';

export type SensorAvailabilityClass =
  | 'real_hardware'
  | 'bridge_required'
  | 'external_sdk'
  | 'browser_api'
  | 'unavailable';

/**
 * Unified 15-field cross-platform sensor contract (Phase 2).
 * Every physical, bridged, or external sensor must disclose honest metadata,
 * acquisition method, calibration status, and limitations.
 */
export interface SensorDescriptor {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  type: SensorCategory;
  platform: PlatformTarget;
  connectionState: SensorConnectionState;
  sampleRateHz: number | null;
  unit: string;
  resolution: string;
  manufacturerAccuracy: string;
  calibrationState: SensorCalibrationState;
  acquisitionMethod: string;
  limitations: string;
  lastReadingAt: number | null;
  availability: SensorAvailabilityClass;
  lastValueSummary?: string;
}

export interface PlatformCapabilitySummary {
  platform: PlatformTarget;
  runtimeKind: 'native_bridge' | 'browser_pwa' | 'desktop_companion_bridge';
  nativeSensorsAvailable: boolean;
  cameraApiAvailable: boolean;
  webAudioAvailable: boolean;
  webBluetoothAvailable: boolean;
  webUsbAvailable: boolean;
  webSerialAvailable: boolean;
  magnetometerApiAvailable: boolean;
  lidarOrDepthAvailable: boolean;
  sdrBridgeConnected: boolean;
  thermalBridgeConnected: boolean;
  macosCompanionConnected: boolean;
  limitations: string[];
}
