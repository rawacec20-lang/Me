import { useEffect, useState, type ChangeEvent } from 'react';
import {
  Activity,
  Bluetooth,
  Compass,
  GitCompare,
  Mic,
  MicOff,
  Radio,
  Save,
  Sliders,
  Smartphone,
  Upload,
  Usb,
  Waves,
  Wifi,
} from 'lucide-react';
import type { RfLocationSnapshot } from '../engine/experimentDb';
import {
  compareRfLocations,
  DEFAULT_PATH_LOSS_CALIBRATION,
  estimateDistanceWithUncertainty,
  parseSdrSpectrumPayload,
  probeWebUsbSdrDevices,
  requestWebUsbSdrDevice,
  SUPPORTED_SDR_HARDWARE,
  type DetectedUsbSdr,
  type PathLossCalibration,
  type SdrSpectrumFrame,
} from '../engine/rfSpectrumEngine';
import type {
  EmitterKind,
  HumanTarget,
  MeshAnchorNode,
  RealDeviceTelemetry,
  RfEmitter,
} from '../engine/types';
import type { MacosBridgeStatus } from '../platform/macosPackager';
import type { SonarAcousticMode } from '../utils/webAudioSonar';

interface SpectrumRfPanelProps {
  humans: HumanTarget[];
  emitters: RfEmitter[];
  anchors: MeshAnchorNode[];
  wifiBounceEnabled: boolean;
  onToggleWifiBounce: () => void;
  onToggleAnchor: (anchorId: string) => void;
  spectrumBins: number[];
  peakHz: number;
  echoDb: number;
  isLiveMic: boolean;
  onToggleMic: () => void;
  acousticMode: SonarAcousticMode;
  onChangeAcousticMode: (mode: SonarAcousticMode) => void;
  onTriggerChirp: () => void;
  onInspectTarget: (kind: 'human' | 'emitter', id: string) => void;
  onAddBleDevice: (device: { id: string; name: string; rssiDbm: number | null }) => void;
  telemetry: RealDeviceTelemetry;
  meshRoomId: string;
  onChangeMeshRoomId: (roomId: string) => void;
  onSyncMeshNow: () => void;
  rfSnapshots?: RfLocationSnapshot[];
  onSaveRfSnapshot?: (locationLabel: string, sdrModelUsed: string | null) => void;
  onExternalSdrModelChange?: (model: string | null) => void;
  macosBridge?: MacosBridgeStatus;
}

type SignalFilter = 'all' | 'hidden_risk' | 'wireless' | 'emf_ir' | 'humans';

const TRACE_COLORS = ['#22D3EE', '#F59E0B', '#34D399', '#A78BFA', '#FB7185'];

function kindLabel(kind: EmitterKind): string {
  switch (kind) {
    case 'wifi_video_tx':
      return 'Video WiFi';
    case 'infrared_led':
      return 'Infrarrojo';
    case 'wifi_router':
      return 'Nodo Mesh / WiFi';
    case 'cellular_5g':
      return 'Celular 5G';
    case 'bluetooth':
      return 'Bluetooth BLE';
    case 'emf_source':
      return 'Campo EMF';
  }
}

export function SpectrumRfPanel({
  humans,
  emitters,
  anchors,
  wifiBounceEnabled,
  onToggleWifiBounce,
  onToggleAnchor,
  spectrumBins,
  peakHz,
  echoDb,
  isLiveMic,
  onToggleMic,
  acousticMode,
  onChangeAcousticMode,
  onTriggerChirp,
  onInspectTarget,
  onAddBleDevice,
  telemetry,
  meshRoomId,
  onChangeMeshRoomId,
  onSyncMeshNow,
  rfSnapshots = [],
  onSaveRfSnapshot,
  onExternalSdrModelChange,
  macosBridge,
}: SpectrumRfPanelProps) {
  const [filter, setFilter] = useState<SignalFilter>('all');
  const [roomInput, setRoomInput] = useState<string>(meshRoomId);
  const [sensorFeedback, setSensorFeedback] = useState<string | null>(null);
  const [imuStatus, setImuStatus] = useState<'idle' | 'active' | 'unsupported'>('idle');

  // Phase 5: Log-Distance path-loss calibration with uncertainty bounds
  const [pathLossCal, setPathLossCal] = useState<PathLossCalibration>(
    DEFAULT_PATH_LOSS_CALIBRATION
  );

  // Phase 5: Multi-location RF snapshot & comparison
  const [locationSnapshotLabel, setLocationSnapshotLabel] = useState<string>('Punto A');
  const [compareSnapAId, setCompareSnapAId] = useState<string>('');
  const [compareSnapBId, setCompareSnapBId] = useState<string>('');

  // Phase 5: Modular external SDR hardware & FFT capture
  const [usbSdrs, setUsbSdrs] = useState<DetectedUsbSdr[]>([]);
  const [sdrFrame, setSdrFrame] = useState<SdrSpectrumFrame | null>(null);
  const [sdrMessage, setSdrMessage] = useState<string | null>(null);

  useEffect(() => {
    void probeWebUsbSdrDevices().then((found) => {
      setUsbSdrs(found);
      if (found.length > 0) {
        onExternalSdrModelChange?.(found[0].spec.model);
      } else if (macosBridge?.sdrDetectedModels?.length) {
        onExternalSdrModelChange?.(macosBridge.sdrDetectedModels[0]);
      }
    });
  }, [macosBridge?.sdrDetectedModels, onExternalSdrModelChange]);

  const activeSdrModel =
    usbSdrs[0]?.spec.model ||
    macosBridge?.sdrDetectedModels?.[0] ||
    sdrFrame?.sourceModel ||
    null;

  const handleRequestImu = async () => {
    try {
      const devOrient = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof devOrient?.requestPermission === 'function') {
        const res = await devOrient.requestPermission();
        if (res === 'granted') {
          setImuStatus('active');
          setSensorFeedback('Giroscopio iPadOS/iOS calibrado para fusión AR.');
        } else {
          setSensorFeedback('Permiso de giroscopio denegado por el usuario.');
        }
      } else if ('DeviceOrientationEvent' in window) {
        setImuStatus('active');
        setSensorFeedback('Sensor de orientación IMU vinculado en tiempo real.');
      } else {
        setImuStatus('unsupported');
        setSensorFeedback('Sensor IMU no disponible en este equipo.');
      }
    } catch (err) {
      setSensorFeedback(
        err instanceof Error ? err.message : 'Error al inicializar IMU.'
      );
    }
  };

  const handleScanBluetooth = async () => {
    const nav = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{
          name?: string;
          id: string;
          watchAdvertisements?: () => Promise<void>;
          addEventListener?: (
            ev: string,
            cb: (e: { rssi?: number }) => void
          ) => void;
        }>;
      };
    };
    if (!nav.bluetooth) {
      setSensorFeedback(
        'WebBluetooth no disponible en este navegador (soportado en Chrome Android / Escritorio).'
      );
      return;
    }
    try {
      const device = await nav.bluetooth.requestDevice({ acceptAllDevices: true });
      const label = device.name || `Dispositivo BLE ${device.id.slice(0, 6)}`;
      onAddBleDevice({ id: device.id, name: label, rssiDbm: null });

      if (typeof device.watchAdvertisements === 'function' && device.addEventListener) {
        device.addEventListener('advertisementreceived', (event) => {
          if (typeof event.rssi === 'number') {
            onAddBleDevice({ id: device.id, name: label, rssiDbm: event.rssi });
          }
        });
        await device.watchAdvertisements().catch(() => undefined);
      }

      setSensorFeedback(`Dispositivo BLE real vinculado al gemelo 3D: ${label}`);
    } catch (err) {
      setSensorFeedback(
        err instanceof Error
          ? `Escaneo BLE: ${err.message}`
          : 'Escaneo Bluetooth cancelado.'
      );
    }
  };

  const handlePairUsbSdr = async () => {
    setSdrMessage(null);
    try {
      const dev = await requestWebUsbSdrDevice();
      if (dev) {
        setUsbSdrs([dev]);
        onExternalSdrModelChange?.(dev.spec.model);
        setSdrMessage(
          `Receptor SDR verificado vinculado por WebUSB: ${dev.spec.model} (${dev.spec.driverSdk}).`
        );
      }
    } catch (err) {
      setSdrMessage(
        err instanceof Error ? err.message : 'No se pudo emparejar receptor SDR WebUSB.'
      );
    }
  };

  const handleUploadSdrCapture = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseSdrSpectrumPayload(text, file.name);
    if (!parsed) {
      setSdrMessage(
        'Formato no válido. Usa CSV de rtl_power / hackrf_sweep o JSON { centerFreqMhz, bandwidthMhz, binsDb }.'
      );
    } else {
      setSdrFrame(parsed);
      onExternalSdrModelChange?.(parsed.sourceModel);
      setSdrMessage(
        `Espectro real cargado (${parsed.binsDb.length} bins, pico ${parsed.peakFreqMhz} MHz @ ${parsed.peakPowerDb} dBFS).`
      );
    }
    e.target.value = '';
  };

  const filteredEmitters = emitters.filter((em) => {
    if (filter === 'humans') return false;
    if (filter === 'hidden_risk') return em.isHiddenRisk;
    if (filter === 'wireless')
      return (
        em.kind === 'wifi_router' ||
        em.kind === 'wifi_video_tx' ||
        em.kind === 'bluetooth' ||
        em.kind === 'cellular_5g'
      );
    if (filter === 'emf_ir')
      return em.kind === 'emf_source' || em.kind === 'infrared_led' || em.irIntensity > 15;
    return true;
  });

  const hasVisibleRows =
    ((filter === 'all' || filter === 'humans') && humans.length > 0) ||
    filteredEmitters.length > 0;

  const measuredRssiEmitters = emitters.filter(
    (e) => e.rawRssiMeasured && e.rssiHistory.length > 0
  );

  const snapA = rfSnapshots.find((s) => s.id === compareSnapAId) || rfSnapshots[1] || null;
  const snapB = rfSnapshots.find((s) => s.id === compareSnapBId) || rfSnapshots[0] || null;
  const rfDiff =
    snapA && snapB && snapA.id !== snapB.id ? compareRfLocations(snapA, snapB) : null;

  return (
    <div
      data-testid="spectrum-rf-view"
      className="w-full h-full overflow-y-auto bg-[#06090F] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto flex flex-col gap-6">
        {/* Top Row: Real Acoustic Sonar FFT + Live Mesh Room + Real Device Sensors */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Card 1: Real Microphone Acoustic & Ultrasonic Sonar Analyzer */}
          <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Waves className="w-4 h-4 text-cyan-400" />
                Sonar Acústico Real (FFT Mic)
              </h2>
              <span className="text-xs font-mono-tabular text-cyan-300">
                {isLiveMic ? `${peakHz} Hz · ${echoDb} dB` : 'Mic Inactivo'}
              </span>
            </div>

            <div className="h-28 bg-[#06090F] border border-[#1B2538] rounded-md p-2 flex items-end gap-1">
              {spectrumBins.map((val, idx) => (
                <div
                  key={idx}
                  className={`flex-1 rounded-t-xs transition-all duration-75 ${
                    isLiveMic ? 'bg-cyan-400/85' : 'bg-slate-800/70'
                  }`}
                  style={{ height: `${Math.max(4, Math.round(val * 100))}%` }}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-[#06090F] p-1 rounded-md border border-[#1B2538]">
                <button
                  type="button"
                  onClick={() => onChangeAcousticMode('audible')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                    acousticMode === 'audible'
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Ping 2.4 kHz
                </button>
                <button
                  type="button"
                  onClick={() => onChangeAcousticMode('ultrasonic')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                    acousticMode === 'ultrasonic'
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Ultrasónico 19 kHz
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleMic}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    isLiveMic
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-[#06090F] border-[#1B2538] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {isLiveMic ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                  {isLiveMic ? 'Mic Real ON' : 'Escuchar Mic'}
                </button>
                <button
                  type="button"
                  onClick={onTriggerChirp}
                  className="px-2.5 py-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  Emitir Chirp
                </button>
              </div>
            </div>
          </section>

          {/* Card 2: Real Multi-Device WiFi Mesh Room */}
          <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Wifi className="w-4 h-4 text-emerald-400" />
                Nodos Mesh Reales en Sala
              </h2>
              <button
                type="button"
                onClick={onToggleWifiBounce}
                className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  wifiBounceEnabled
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                }`}
              >
                Mesh {wifiBounceEnabled ? 'ACTIVO' : 'PAUSA'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                aria-label="Código de sala Mesh"
                placeholder="SALA-01"
                className="flex-1 min-w-0 bg-[#06090F] border border-[#1B2538] rounded-md px-2.5 py-1.5 text-xs font-mono-tabular text-cyan-200"
              />
              <button
                type="button"
                onClick={() => {
                  onChangeMeshRoomId(roomInput.trim() || 'SALA-01');
                  onSyncMeshNow();
                }}
                className="px-3 py-1.5 rounded-md bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-xs font-medium text-cyan-200 whitespace-nowrap shrink-0"
              >
                Conectar Sala
              </button>
            </div>

            <div className="flex flex-col gap-2 max-h-36 overflow-y-auto">
              {anchors.map((node) => (
                <div
                  key={node.id}
                  className="flex items-center justify-between gap-2 bg-[#06090F] border border-[#1B2538] rounded-md px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-200 truncate">
                      {node.label}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-slate-400">
                      ({node.position.x.toFixed(1)}, {node.position.y.toFixed(2)}m,{' '}
                      {node.position.z.toFixed(1)})
                      {typeof node.rttMs === 'number' ? ` · RTT ${node.rttMs}ms` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleAnchor(node.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-mono-tabular border transition-colors whitespace-nowrap shrink-0 ${
                      node.online
                        ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200'
                        : 'bg-slate-900 border-slate-700 text-slate-500'
                    }`}
                  >
                    {node.online ? 'EN LÍNEA' : 'OFFLINE'}
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Card 3: Real Hardware Sensor Bridge */}
          <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-amber-400" />
                Sensores Físicos ({telemetry.platform})
              </h2>
              <span className="text-xs font-mono-tabular text-emerald-300">
                {telemetry.nativeBridgeActive
                  ? 'APK Nativo'
                  : macosBridge?.connected
                  ? 'Bridge macOS'
                  : 'API Web'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs font-mono-tabular">
              <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                <div className="text-[10px] text-slate-400">ENLACE / PING RTT</div>
                <div className="text-cyan-300 font-semibold truncate">
                  {telemetry.rttMs !== null ? `${telemetry.rttMs} ms` : 'Midendo...'}
                  {telemetry.jitterMs !== null ? ` (±${telemetry.jitterMs})` : ''}
                </div>
              </div>
              <div className="bg-[#06090F] border border-[#1B2538] rounded p-2">
                <div className="text-[10px] text-slate-400">MAGNETÓMETRO EMF</div>
                <div className="text-amber-300 font-semibold truncate">
                  {telemetry.magnetometerUt !== null
                    ? `${telemetry.magnetometerUt.toFixed(1)} μT`
                    : telemetry.magnetometerSupported
                    ? 'Calibrando...'
                    : 'No expuesto Web'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleRequestImu()}
                className={`px-3 py-2 rounded-md text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  imuStatus === 'active' || telemetry.imuActive
                    ? 'bg-emerald-500/15 border-emerald-400 text-emerald-200'
                    : 'bg-[#06090F] border-[#1B2538] text-slate-200 hover:border-cyan-400'
                }`}
              >
                <Compass className="w-3.5 h-3.5 text-cyan-400" />
                Giroscopio IMU
              </button>

              <button
                type="button"
                onClick={() => void handleScanBluetooth()}
                className="px-3 py-2 rounded-md text-xs font-medium border bg-[#06090F] border-[#1B2538] text-slate-200 hover:border-cyan-400 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Bluetooth className="w-3.5 h-3.5 text-violet-400" />
                Escanear BLE Real
              </button>
            </div>

            <div className="text-[11px] text-slate-400 leading-relaxed bg-[#06090F] border border-[#1B2538] rounded-md px-2.5 py-2">
              Abre esta URL en otro nodo con sala{' '}
              <span className="font-mono-tabular text-cyan-300">{meshRoomId}</span> para triangular Wi-Fi/BLE real.
            </div>

            {sensorFeedback && (
              <div className="text-xs text-cyan-200 bg-cyan-950/50 border border-cyan-500/40 rounded-md px-3 py-2">
                {sensorFeedback}
              </div>
            )}
          </section>
        </div>

        {/* Phase 5 Row: Temporal RSSI Chart + Log-Distance Calibration + Multi-Location Diff */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Temporal RSSI Graph & Log-Distance Model Calibration */}
          <section className="lg:col-span-7 bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2538] pb-2.5">
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cyan-400" />
                Historial Temporal RSSI y Modelo de Distancia con Incertidumbre
              </h2>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                {pathLossCal.calibrated ? 'Calibración local' : 'Parámetros nominales'}
              </span>
            </div>

            {/* Temporal RSSI Graph SVG */}
            <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3">
              {measuredRssiEmitters.length === 0 ? (
                <div className="h-28 flex items-center justify-center text-xs text-slate-500 text-center">
                  Sin emisores con RSSI dBm crudo medido todavía (conecta el APK nativo Android, puente CoreWLAN macOS o WebBluetooth BLE).
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <svg viewBox="0 0 320 92" className="w-full h-28 overflow-visible">
                    {[-40, -60, -80, -100].map((db) => {
                      const y = ((db - -30) / (-105 - -30)) * 84 + 4;
                      return (
                        <g key={db}>
                          <line
                            x1={28}
                            y1={y}
                            x2={316}
                            y2={y}
                            stroke="#1B2538"
                            strokeWidth="0.6"
                            strokeDasharray="2 2"
                          />
                          <text x={0} y={y + 3} fill="#64748B" fontSize="7" fontFamily="monospace">
                            {db}
                          </text>
                        </g>
                      );
                    })}
                    {measuredRssiEmitters.slice(0, 5).map((em, idx) => {
                      const hist = em.rssiHistory;
                      const pts = hist
                        .map((val, i) => {
                          const x =
                            hist.length <= 1
                              ? 170
                              : 30 + (i / (hist.length - 1)) * 282;
                          const clamped = Math.max(-105, Math.min(-30, val));
                          const y = ((clamped - -30) / (-105 - -30)) * 84 + 4;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ');
                      return (
                        <polyline
                          key={em.id}
                          fill="none"
                          stroke={TRACE_COLORS[idx % TRACE_COLORS.length]}
                          strokeWidth="1.6"
                          points={pts}
                        />
                      );
                    })}
                  </svg>
                  <div className="flex flex-wrap gap-3 text-[11px] font-mono-tabular">
                    {measuredRssiEmitters.slice(0, 5).map((em, idx) => (
                      <span key={em.id} className="flex items-center gap-1.5 text-slate-300">
                        <span
                          className="w-2.5 h-2.5 rounded-full inline-block"
                          style={{ backgroundColor: TRACE_COLORS[idx % TRACE_COLORS.length] }}
                        />
                        {em.name.slice(0, 18)} ({em.rssiDbm.toFixed(0)} dBm)
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Calibration controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="bg-[#06090F] border border-[#1B2538] rounded p-2 flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">
                  P₀ @ 1m: <strong className="font-mono-tabular text-cyan-300">{pathLossCal.txPowerAt1mDbm} dBm</strong>
                </span>
                <input
                  type="range"
                  min={-65}
                  max={-25}
                  step={1}
                  value={pathLossCal.txPowerAt1mDbm}
                  onChange={(e) =>
                    setPathLossCal((p) => ({
                      ...p,
                      txPowerAt1mDbm: Number(e.target.value),
                      calibrated: true,
                    }))
                  }
                  className="accent-cyan-400"
                />
              </label>

              <label className="bg-[#06090F] border border-[#1B2538] rounded p-2 flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">
                  Exponente n: <strong className="font-mono-tabular text-cyan-300">{pathLossCal.pathLossExponent.toFixed(1)}</strong>
                </span>
                <input
                  type="range"
                  min={1.6}
                  max={4.0}
                  step={0.1}
                  value={pathLossCal.pathLossExponent}
                  onChange={(e) =>
                    setPathLossCal((p) => ({
                      ...p,
                      pathLossExponent: Number(e.target.value),
                      calibrated: true,
                    }))
                  }
                  className="accent-cyan-400"
                />
              </label>

              <label className="bg-[#06090F] border border-[#1B2538] rounded p-2 flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">
                  Desv. σ: <strong className="font-mono-tabular text-amber-300">±{pathLossCal.shadowingSigmaDb.toFixed(1)} dB</strong>
                </span>
                <input
                  type="range"
                  min={1.0}
                  max={10.0}
                  step={0.5}
                  value={pathLossCal.shadowingSigmaDb}
                  onChange={(e) =>
                    setPathLossCal((p) => ({
                      ...p,
                      shadowingSigmaDb: Number(e.target.value),
                      calibrated: true,
                    }))
                  }
                  className="accent-amber-400"
                />
              </label>
            </div>

            <div className="text-[11px] font-mono-tabular text-slate-400 bg-[#06090F] border border-[#1B2538] rounded px-3 py-2">
              Modelo matemático: d = 10^((P₀ − RSSI) / (10·n)) con margen de incertidumbre por desvanecimiento ±σ. El RSSI nunca representa distancia exacta debido a multitrayectoria y atenuación por muros.
            </div>
          </section>

          {/* Location RF Snapshot & Comparison */}
          <section className="lg:col-span-5 bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#1B2538] pb-2.5">
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <GitCompare className="w-4 h-4 text-emerald-400" />
                Comparación RF entre Ubicaciones
              </h2>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                {rfSnapshots.length} snapshots
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={locationSnapshotLabel}
                onChange={(e) => setLocationSnapshotLabel(e.target.value)}
                aria-label="Nombre de ubicación RF"
                placeholder="Ej. Pasillo Norte"
                className="flex-1 min-w-0 bg-[#06090F] border border-[#1B2538] rounded px-2.5 py-1.5 text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={() =>
                  onSaveRfSnapshot?.(
                    locationSnapshotLabel.trim() || `Ubicación ${rfSnapshots.length + 1}`,
                    activeSdrModel
                  )
                }
                disabled={!onSaveRfSnapshot}
                className="px-3 py-1.5 rounded bg-emerald-500/20 border border-emerald-400/60 hover:bg-emerald-500/30 disabled:opacity-50 text-emerald-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                Guardar Punto
              </button>
            </div>

            {rfSnapshots.length >= 2 ? (
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <select
                    value={snapA?.id || ''}
                    onChange={(e) => setCompareSnapAId(e.target.value)}
                    aria-label="Ubicación RF A"
                    className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-xs text-slate-200"
                  >
                    {rfSnapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        A: {s.locationLabel} ({s.emitterCount})
                      </option>
                    ))}
                  </select>
                  <select
                    value={snapB?.id || ''}
                    onChange={(e) => setCompareSnapBId(e.target.value)}
                    aria-label="Ubicación RF B"
                    className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1.5 text-xs text-slate-200"
                  >
                    {rfSnapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        B: {s.locationLabel} ({s.emitterCount})
                      </option>
                    ))}
                  </select>
                </div>

                {rfDiff && (
                  <div className="bg-[#06090F] border border-[#1B2538] rounded p-2.5 text-[11px] flex flex-col gap-1.5 max-h-40 overflow-y-auto">
                    <div className="text-cyan-300 font-medium">{rfDiff.variationSummary}</div>
                    {rfDiff.commonEmitters.slice(0, 6).map((c) => (
                      <div key={c.name} className="flex items-center justify-between font-mono-tabular text-slate-300">
                        <span className="truncate">{c.name}</span>
                        <span>
                          {c.rssiA} → {c.rssiB} dBm (
                          <span className={c.deltaDb >= 0 ? 'text-emerald-300' : 'text-amber-300'}>
                            {c.deltaDb >= 0 ? '+' : ''}
                            {c.deltaDb} dB
                          </span>
                          )
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-400 bg-[#06090F] border border-[#1B2538] rounded p-3">
                Guarda al menos 2 ubicaciones RF distintas para comparar atenuación (Δ dBm) y aparición/desaparición de emisores.
              </div>
            )}
          </section>
        </div>

        {/* Phase 5 External Modular SDR Section */}
        <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2538] pb-2.5">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Usb className="w-4 h-4 text-violet-400" />
                Adaptador Modular SDR Externo (Espectro Amplio Hardware)
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Compatible con hardware SDR verificado vía WebUSB, puente macOS USB o capturas reales rtl_power/hackrf_sweep. Sin SDR conectado, nunca se genera espectro sintético.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePairUsbSdr()}
                className="px-3 py-1.5 rounded bg-violet-500/20 border border-violet-400/60 hover:bg-violet-500/30 text-violet-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Usb className="w-3.5 h-3.5" />
                Detectar SDR WebUSB
              </button>
              <label className="px-3 py-1.5 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-slate-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5 text-cyan-400" />
                Cargar FFT (.csv / .json)
                <input
                  type="file"
                  accept=".csv,.json,.txt"
                  onChange={(e) => void handleUploadSdrCapture(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            {SUPPORTED_SDR_HARDWARE.map((hw) => {
              const detected =
                usbSdrs.some((d) => d.spec.id === hw.id) ||
                macosBridge?.sdrDetectedModels?.some((m) =>
                  m.toLowerCase().includes(hw.model.split(' ')[0].toLowerCase())
                );
              return (
                <div
                  key={hw.id}
                  className={`rounded border p-2.5 ${
                    detected
                      ? 'bg-emerald-950/30 border-emerald-500/60 text-emerald-100'
                      : 'bg-[#06090F] border-[#1B2538] text-slate-300'
                  }`}
                >
                  <div className="font-semibold flex items-center justify-between gap-1">
                    <span className="truncate">{hw.model}</span>
                    <span className="font-mono-tabular text-[10px]">
                      {detected ? 'ACTIVO' : 'LISTO'}
                    </span>
                  </div>
                  <div className="font-mono-tabular text-[10px] text-slate-400 mt-1">
                    {hw.freqRangeMhz} · {hw.driverSdk}
                  </div>
                </div>
              );
            })}
          </div>

          {sdrMessage && (
            <div className="text-xs text-cyan-200 bg-cyan-950/40 border border-cyan-500/40 rounded px-3 py-2">
              {sdrMessage}
            </div>
          )}

          {sdrFrame ? (
            <div className="bg-[#06090F] border border-[#1B2538] rounded p-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular">
                <span className="text-violet-300 font-semibold">{sdrFrame.sourceModel}</span>
                <span className="text-slate-300">
                  Centro {sdrFrame.centerFreqMhz} MHz · BW {sdrFrame.bandwidthMhz} MHz · Pico{' '}
                  <strong className="text-cyan-300">
                    {sdrFrame.peakFreqMhz} MHz ({sdrFrame.peakPowerDb} dBFS)
                  </strong>{' '}
                  · Piso ruido {sdrFrame.noiseFloorDb} dBFS
                </span>
              </div>
              <div className="h-24 flex items-end gap-0.5">
                {sdrFrame.binsDb.slice(0, 96).map((db, idx) => {
                  const norm = Math.max(0.05, Math.min(1, (db + 110) / 90));
                  return (
                    <div
                      key={idx}
                      className="flex-1 bg-violet-400/80 rounded-t-xs"
                      style={{ height: `${Math.round(norm * 100)}%` }}
                    />
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400 bg-[#06090F] border border-[#1B2538] rounded px-3 py-2.5">
              Sin receptor SDR conectado ni captura FFT cargada — el analizador RF no fabrica espectro falso. Conecta RTL-SDR/HackRF por USB o carga una captura real.
            </div>
          )}
        </section>

        {/* Bottom Section: Live Real Target & Emitter Telemetry Table */}
        <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              Matriz Real de Señales, Nodos Mesh y Estimación con Incertidumbre
            </h2>

            <div className="flex flex-wrap items-center gap-1 bg-[#06090F] p-1 rounded-md border border-[#1B2538]">
              {(
                [
                  ['all', 'Todos'],
                  ['hidden_risk', 'Riesgo / IR'],
                  ['wireless', 'WiFi / BLE / Mesh'],
                  ['emf_ir', 'EMF e Infrarrojos'],
                  ['humans', 'Eco Sonar / Óptico'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === key
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {!hasVisibleRows ? (
            <div className="py-10 px-4 text-center text-xs text-slate-400 bg-[#06090F] border border-[#1B2538] rounded-md">
              Aún no hay dispositivos, ecos acústicos ni detecciones ópticas registradas. Todos los datos mostrados aquí provienen exclusivamente de sensores reales, escaneos BLE/Wi-Fi o nodos Mesh conectados.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1B2538] text-xs font-medium text-slate-400">
                    <th className="py-2.5 pr-4">Objetivo / Emisor Real</th>
                    <th className="py-2.5 px-3">Origen / Banda</th>
                    <th className="py-2.5 px-3">Posición 3D (X, Altura Y, Z)</th>
                    <th className="py-2.5 px-3">RSSI / Distancia ±σ</th>
                    <th className="py-2.5 px-3">EMF / IR</th>
                    <th className="py-2.5 px-3">Estado</th>
                    <th className="py-2.5 pl-3 text-right">Ubicar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B2538]/70 text-xs">
                  {(filter === 'all' || filter === 'humans') &&
                    humans.map((h) => (
                      <tr key={h.id} className="hover:bg-slate-800/30">
                        <td className="py-3 pr-4 font-medium text-emerald-300">
                          {h.label}
                          <div className="text-[11px] font-normal text-slate-400">
                            {h.roomName}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-slate-300">
                          {h.source === 'optical_motion'
                            ? 'Movimiento Óptico'
                            : h.source === 'sonar_acoustic'
                            ? 'Eco Sonar Mic'
                            : 'Sensor Mesh'}
                        </td>
                        <td className="py-3 px-3 font-mono-tabular text-slate-200">
                          X {h.position.x.toFixed(2)}m · Alt {h.heightMeters.toFixed(2)}m · Z{' '}
                          {h.position.z.toFixed(2)}m
                        </td>
                        <td className="py-3 px-3 font-mono-tabular text-emerald-300">
                          {h.speedMps.toFixed(2)} m/s
                        </td>
                        <td className="py-3 px-3 font-mono-tabular text-slate-400">
                          {h.confidence}% conf.
                        </td>
                        <td className="py-3 px-3 text-emerald-300">Activo en vivo</td>
                        <td className="py-3 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectTarget('human', h.id)}
                            className="px-2.5 py-1 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-cyan-300 text-xs whitespace-nowrap"
                          >
                            Ver en 3D
                          </button>
                        </td>
                      </tr>
                    ))}

                  {filteredEmitters.map((em) => {
                    const distEst = em.rawRssiMeasured
                      ? estimateDistanceWithUncertainty(em.rssiDbm, pathLossCal)
                      : null;
                    return (
                      <tr key={em.id} className="hover:bg-slate-800/30">
                        <td className="py-3 pr-4 font-medium text-slate-100">
                          <div className="flex items-center gap-2">
                            <Radio
                              className={`w-3.5 h-3.5 shrink-0 ${
                                em.isHiddenRisk ? 'text-rose-400' : 'text-cyan-400'
                              }`}
                            />
                            <span>{em.name}</span>
                          </div>
                          <div className="text-[11px] font-normal text-slate-400 pl-5">
                            {em.sourceDetail || em.roomName}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-slate-300">
                          <div>{kindLabel(em.kind)}</div>
                          <div className="text-[11px] font-mono-tabular text-slate-400">
                            {em.frequencyLabel}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono-tabular text-slate-200">
                          X {em.estimatedPosition.x.toFixed(2)}m · Alt{' '}
                          {em.estimatedPosition.y.toFixed(2)}m · Z{' '}
                          {em.estimatedPosition.z.toFixed(2)}m
                        </td>
                        <td className="py-3 px-3 font-mono-tabular">
                          {distEst ? (
                            <>
                              <span className="text-amber-300">{em.rssiDbm.toFixed(1)} dBm</span>
                              <div className="text-[11px] text-cyan-300">
                                ≈ {distEst.distanceMeters.toFixed(1)} m ± {distEst.uncertaintyMeters.toFixed(1)} m
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-400">RSSI N/D</span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono-tabular text-slate-300">
                          {em.emfMicroTesla > 0 ? `${em.emfMicroTesla.toFixed(1)} μT` : '—'}
                          {em.irIntensity > 0 && (
                            <div className="text-[11px] text-rose-400">
                              IR {em.irIntensity}%
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`font-medium ${
                              em.status === 'lost'
                                ? 'text-slate-400'
                                : em.status === 'fading'
                                ? 'text-amber-400'
                                : em.status === 'moving'
                                ? 'text-cyan-300'
                                : 'text-emerald-300'
                            }`}
                          >
                            {em.status === 'lost'
                              ? '✖ Sin señal'
                              : em.status === 'fading'
                              ? '▲ Atenuando'
                              : em.status === 'moving'
                              ? '● Variación'
                              : '● Activo'}
                          </span>
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectTarget('emitter', em.id)}
                            className="px-2.5 py-1 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-cyan-300 text-xs whitespace-nowrap"
                          >
                            Ver en 3D
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
