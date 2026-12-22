import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  Box,
  Camera,
  CheckCircle2,
  Maximize2,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  Shield,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { OmniskanDeviceDossier } from '../engine/deviceManager';
import {
  analyzeAcousticSpectrum,
  getHonestAudioModeLabel,
  type AudioOutputMode,
} from '../engine/audioIntelligence';
import { consolidatePeopleTargets } from '../engine/omniskanIntelligence';
import type {
  RecordedClip,
  SecurityCameraDevice,
  SpatialWorldState,
  TelemetryEvent,
} from '../engine/types';

interface OmniskanControlCenterProps {
  sceneName: string;
  sceneShapeLabel: string;
  world: SpatialWorldState;
  cameras: SecurityCameraDevice[];
  devices: OmniskanDeviceDossier[];
  events: TelemetryEvent[];
  clips: RecordedClip[];
  spectrumBins: number[];
  peakHz: number;
  echoDb: number;
  isLiveMic: boolean;
  voiceEnhanced: boolean;
  audioOutputMode: AudioOutputMode;
  onToggleMic: () => void;
  onToggleVoiceEnhanced: () => void;
  onNavigate: (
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
  ) => void;
  onOpenScanner: () => void;
  onOpenCameraScanner?: () => void;
}

export function OmniskanControlCenter({
  sceneName,
  sceneShapeLabel,
  world,
  cameras,
  devices,
  events,
  clips,
  spectrumBins,
  peakHz,
  echoDb,
  isLiveMic,
  voiceEnhanced,
  audioOutputMode,
  onToggleMic,
  onToggleVoiceEnhanced,
  onNavigate,
  onOpenScanner,
  onOpenCameraScanner,
}: OmniskanControlCenterProps) {
  const [gridMode, setGridMode] = useState<'2x2' | '1x1'>('2x2');
  const [expandedCamId, setExpandedCamId] = useState<string | null>(null);
  const [mutedIds, setMutedIds] = useState<Record<string, boolean>>({});
  const [timelinePlaying, setTimelinePlaying] = useState<boolean>(false);
  const [timelineProgress, setTimelineProgress] = useState<number>(100);
  const [quickQuery, setQuickQuery] = useState<string>('');

  const people = useMemo(() => consolidatePeopleTargets(world.humans), [world.humans]);
  const audioStats = useMemo(
    () => analyzeAcousticSpectrum({ bins: spectrumBins, echoDb, peakHz }),
    [spectrumBins, echoDb, peakHz]
  );

  const activeCamerasCount = cameras.filter((c) => c.status === 'online').length;
  const recordingCount = devices.filter((d) => d.recordingState === 'recording').length;

  const filteredEvents = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    if (!q) return events.slice(0, 6);
    return events
      .filter((e) => `${e.title} ${e.detail} ${e.kind}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [events, quickQuery]);

  // Build up to 4 real slots for ALL ANGLES grid (never fabricate fake cameras!)
  const displayedSlots = useMemo(() => {
    if (gridMode === '1x1' && expandedCamId) {
      const target = cameras.find((c) => c.id === expandedCamId);
      if (target) return [{ kind: 'camera' as const, camera: target }];
    }
    const items: Array<
      | { kind: 'camera'; camera: SecurityCameraDevice }
      | { kind: 'empty'; slotIndex: number; hint: string }
    > = cameras.slice(0, 4).map((camera) => ({ kind: 'camera', camera }));

    const hints = [
      'Conectar YI IoT (YI CONNECT)',
      'Conectar V360L / V360 Pro',
      'Vincular cámara RTSP / ONVIF',
      'Agregar cámara USB UVC / LAN',
    ];
    while (items.length < (gridMode === '1x1' ? 1 : 4)) {
      items.push({
        kind: 'empty',
        slotIndex: items.length,
        hint: hints[items.length % hints.length],
      });
    }
    return items;
  }, [cameras, gridMode, expandedCamId]);

  const wallPreviewBounds = useMemo(() => {
    if (world.walls.length === 0) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const w of world.walls) {
      minX = Math.min(minX, w.start.x, w.end.x);
      maxX = Math.max(maxX, w.start.x, w.end.x);
      minZ = Math.min(minZ, w.start.z, w.end.z);
      maxZ = Math.max(maxZ, w.start.z, w.end.z);
    }
    const span = Math.max(4, maxX - minX, maxZ - minZ);
    return {
      minX,
      maxX,
      minZ,
      maxZ,
      cx: (minX + maxX) * 0.5,
      cz: (minZ + maxZ) * 0.5,
      span,
    };
  }, [world.walls]);

  return (
    <div className="h-full overflow-y-auto bg-[#050912] p-3 sm:p-4 lg:p-5">
      <div className="max-w-[1600px] mx-auto grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* LEFT + CENTER MAIN DECK (8 cols) */}
        <div className="xl:col-span-8 flex flex-col gap-4">
          {/* ALL ANGLES Camera Mosaic */}
          <section className="rounded-2xl bg-[#091122]/95 border border-[#1B2C4E] p-3 flex flex-col gap-3 shadow-[0_0_40px_rgba(37,99,235,0.08)]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_10px_#22D3EE]" />
                <h2 className="font-display text-sm font-bold tracking-wide text-slate-100">
                  ALL ANGLES · Cámaras Locales
                </h2>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  {activeCamerasCount}/{cameras.length} en línea
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setGridMode('2x2');
                    setExpandedCamId(null);
                  }}
                  className={`px-2 py-1 rounded-md border ${
                    gridMode === '2x2'
                      ? 'bg-blue-600/25 border-blue-400/70 text-cyan-200'
                      : 'bg-[#060B16] border-[#1B2C4E] text-slate-400'
                  }`}
                >
                  2×2
                </button>
                <button
                  type="button"
                  onClick={() => setGridMode('1x1')}
                  className={`px-2 py-1 rounded-md border ${
                    gridMode === '1x1'
                      ? 'bg-blue-600/25 border-blue-400/70 text-cyan-200'
                      : 'bg-[#060B16] border-[#1B2C4E] text-slate-400'
                  }`}
                >
                  1×1
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('devices')}
                  className="px-2.5 py-1 rounded-md bg-gradient-to-r from-blue-600 to-cyan-500 text-slate-950 font-bold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Vincular
                </button>
              </div>
            </div>

            <div
              className={`grid gap-2.5 ${
                gridMode === '1x1' ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
              {displayedSlots.map((slot) => {
                if (slot.kind === 'empty') {
                  return (
                    <button
                      key={`empty-${slot.slotIndex}`}
                      type="button"
                      onClick={() => onNavigate('devices')}
                      className="group relative aspect-video rounded-xl border border-dashed border-[#243963] bg-gradient-to-br from-[#070E1D] to-[#0B142A] hover:border-cyan-400/70 transition-colors flex flex-col items-center justify-center p-4 text-center gap-2"
                    >
                      <div className="w-10 h-10 rounded-full bg-blue-600/15 border border-cyan-500/30 flex items-center justify-center group-hover:scale-105 transition-transform">
                        <Camera className="w-5 h-5 text-cyan-400" />
                      </div>
                      <div className="text-xs font-semibold text-slate-200">{slot.hint}</div>
                      <div className="text-[10px] font-mono-tabular text-slate-500">
                        Canal libre · sin señal ficticia
                      </div>
                    </button>
                  );
                }
                const cam = slot.camera;
                const isOnline = cam.status === 'online';
                const muted = mutedIds[cam.id] ?? true;
                return (
                  <div
                    key={cam.id}
                    className="relative aspect-video rounded-xl overflow-hidden border border-[#22365E] bg-[#040812] flex flex-col justify-between"
                  >
                    {cam.streamUrl && (cam.protocol === 'mjpeg_http' || cam.streamUrl.startsWith('http')) ? (
                      <img
                        src={cam.streamUrl}
                        alt={cam.name}
                        className="absolute inset-0 w-full h-full object-cover opacity-90"
                      />
                    ) : (
                      <div className="absolute inset-0 bg-gradient-to-br from-[#061024] via-[#070E1D] to-[#12102B] flex flex-col items-center justify-center p-3 text-center gap-1">
                        <Radio className="w-6 h-6 text-cyan-400/70" />
                        <span className="text-[11px] font-mono-tabular text-slate-300">
                          {cam.protocol === 'yi_iot_lan'
                            ? 'YI IoT · Requiere pasarela/SDK local'
                            : cam.protocol === 'rtsp_lan_gateway'
                              ? 'RTSP · Requiere MediaMTX/WebRTC local'
                              : 'Sin flujo HTTP directo en navegador'}
                        </span>
                      </div>
                    )}

                    <div className="relative z-10 flex items-center justify-between p-2.5 bg-gradient-to-b from-black/75 to-transparent">
                      <div className="flex items-center gap-2 text-xs font-semibold text-white">
                        <span>{cam.name}</span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono-tabular ${
                            isOnline
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-slate-800/80 text-slate-300'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isOnline ? 'bg-emerald-400' : 'bg-amber-400'
                            }`}
                          />
                          {isOnline ? 'ONLINE' : cam.status.toUpperCase()}
                        </span>
                      </div>
                    </div>

                    <div className="relative z-10 flex items-center justify-between p-2.5 bg-gradient-to-t from-black/80 to-transparent text-[10px] font-mono-tabular text-slate-200">
                      <span>{cam.locationName || sceneName}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={muted ? 'Activar audio' : 'Silenciar'}
                          onClick={() =>
                            setMutedIds((prev) => ({ ...prev, [cam.id]: !muted }))
                          }
                          className="p-1.5 rounded-md bg-black/50 hover:bg-cyan-500/30 text-slate-200"
                        >
                          {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          aria-label="Ampliar cámara"
                          onClick={() => {
                            setExpandedCamId(cam.id);
                            setGridMode('1x1');
                          }}
                          className="p-1.5 rounded-md bg-black/50 hover:bg-cyan-500/30 text-slate-200"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* REC ALL / NVR Event Timeline Bar */}
            <div className="rounded-xl bg-[#060C18] border border-[#192846] px-3 py-2 flex flex-wrap items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => onNavigate('recordings')}
                className={`px-3 py-1.5 rounded-lg font-bold text-[11px] flex items-center gap-1.5 border ${
                  recordingCount > 0
                    ? 'bg-rose-600 border-rose-400 text-white'
                    : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-rose-400" />
                {recordingCount > 0 ? `REC (${recordingCount})` : 'NVR LOCAL'}
              </button>
              <button
                type="button"
                aria-label={timelinePlaying ? 'Pausar línea de tiempo' : 'Reproducir línea de tiempo'}
                onClick={() => setTimelinePlaying((v) => !v)}
                className="p-1.5 rounded-md bg-[#0B1426] border border-[#1D2F52] text-slate-200 hover:border-cyan-400"
              >
                {timelinePlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <div className="flex-1 min-w-[160px] flex flex-col gap-1">
                <div className="relative h-2 rounded-full bg-[#0F1A30] overflow-visible">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-violet-500"
                    style={{ width: `${timelineProgress}%` }}
                  />
                  {events.slice(0, 8).map((ev, idx) => (
                    <span
                      key={ev.id}
                      title={ev.title}
                      className={`absolute -top-1 w-2.5 h-2.5 rounded-full border border-black ${
                        ev.severity === 'critical'
                          ? 'bg-rose-400'
                          : ev.severity === 'warning'
                            ? 'bg-amber-400'
                            : 'bg-cyan-400'
                      }`}
                      style={{ left: `${Math.min(96, 8 + idx * 12)}%` }}
                    />
                  ))}
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={timelineProgress}
                  onChange={(e) => setTimelineProgress(Number(e.target.value))}
                  aria-label="Posición línea de tiempo de eventos"
                  className="sr-only"
                />
                <div className="flex justify-between text-[10px] font-mono-tabular text-slate-400">
                  <span>{clips.length} clip(s) locales</span>
                  <span>{events.length} evento(s) marcados</span>
                </div>
              </div>
            </div>
          </section>

          {/* BOTTOM ROW: Digital Twin 3D Card + Audio Intelligence Card */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Gemelo Digital 3D Preview */}
            <section className="lg:col-span-7 rounded-2xl bg-[#091122]/95 border border-[#1B2C4E] p-4 flex flex-col justify-between gap-3 relative overflow-hidden">
              <div className="absolute -right-12 -top-12 w-48 h-48 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
              <div className="flex items-center justify-between gap-2 relative z-10">
                <div className="flex items-center gap-2">
                  <Box className="w-4 h-4 text-cyan-400" />
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    Gemelo Digital 3D · {sceneName}
                  </h3>
                </div>
                <span className="text-[10px] font-mono-tabular px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300">
                  {sceneShapeLabel}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center relative z-10">
                <div className="sm:col-span-7 rounded-xl bg-[#040914] border border-[#182744] h-44 flex items-center justify-center p-2">
                  {wallPreviewBounds ? (
                    <svg viewBox="0 0 220 150" className="w-full h-full">
                      {world.walls.map((w) => {
                        const sc = 112 / wallPreviewBounds.span;
                        const x1 = 110 + (w.start.x - wallPreviewBounds.cx) * sc;
                        const y1 = 75 + (w.start.z - wallPreviewBounds.cz) * sc;
                        const x2 = 110 + (w.end.x - wallPreviewBounds.cx) * sc;
                        const y2 = 75 + (w.end.z - wallPreviewBounds.cz) * sc;
                        return (
                          <line
                            key={w.id}
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke="#22D3EE"
                            strokeWidth={2.5}
                            strokeLinecap="round"
                          />
                        );
                      })}
                      {world.locations.map((loc) => {
                        const sc = 112 / wallPreviewBounds.span;
                        const lx = 110 + (loc.center.x - wallPreviewBounds.cx) * sc;
                        const ly = 75 + (loc.center.z - wallPreviewBounds.cz) * sc;
                        return (
                          <g key={loc.id}>
                            <circle cx={lx} cy={ly} r={4} fill={loc.colorHex || '#8B5CF6'} />
                            <text
                              x={lx}
                              y={ly - 7}
                              fill="#E0F2FE"
                              fontSize="8"
                              textAnchor="middle"
                              fontFamily="monospace"
                            >
                              {loc.name}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  ) : (
                    <div className="text-center flex flex-col items-center gap-2 px-4">
                      <Box className="w-7 h-7 text-slate-600" />
                      <span className="text-xs text-slate-400">
                        Escena vacía. Traza las esquinas o escanea un lugar.
                      </span>
                      <button
                        type="button"
                        onClick={onOpenScanner}
                        className="px-3 py-1 rounded-md bg-cyan-500/20 border border-cyan-400/60 text-cyan-200 text-[11px] font-semibold"
                      >
                        Trazar / Escanear Espacio
                      </button>
                    </div>
                  )}
                </div>

                <div className="sm:col-span-5 flex flex-col gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>{world.walls.length} muro(s) mapeado(s)</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span>{world.locations.length} locación(es) definidas</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                    <span>{world.coloredMeshPoints.length} pts en nube 3D</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-300">
                    <Activity className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>{world.anomalies.length} anomalía(s) detectada(s)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => (onOpenCameraScanner ?? onOpenScanner)()}
                    className="mt-1 px-3 py-2 rounded-lg bg-gradient-to-r from-cyan-400 to-blue-500 hover:brightness-110 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Activar Cámara 3D
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('digital_twin')}
                    className="px-3 py-1.5 rounded-lg bg-[#060C18] border border-cyan-500/45 hover:border-cyan-400 text-cyan-200 font-semibold text-xs flex items-center justify-center gap-1.5"
                  >
                    Explorar 3D
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </section>

            {/* Audio Inteligente Live Card (Honest Stereo/Mono — NEVER fake 5.1!) */}
            <section className="lg:col-span-5 rounded-2xl bg-[#091122]/95 border border-[#1B2C4E] p-4 flex flex-col justify-between gap-3 relative overflow-hidden">
              <div className="absolute -right-10 -bottom-10 w-44 h-44 rounded-full bg-violet-600/15 blur-3xl pointer-events-none" />
              <div className="flex items-center justify-between gap-2 relative z-10">
                <div className="flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-violet-400" />
                  <h3 className="font-display text-sm font-bold text-slate-100">
                    Audio Inteligente
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={onToggleVoiceEnhanced}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border transition-colors ${
                    voiceEnhanced
                      ? 'bg-violet-500/25 border-violet-400 text-violet-200'
                      : 'bg-[#060C18] border-[#1B2C4E] text-slate-400'
                  }`}
                >
                  Voz Mejorada: {voiceEnhanced ? 'ON' : 'OFF'}
                </button>
              </div>

              {/* Real FFT Spectrum bars (electric cyan -> violet gradient) */}
              <div className="h-24 rounded-xl bg-[#040914] border border-[#182744] px-3 py-2 flex items-end gap-1 relative z-10">
                {spectrumBins.slice(0, 28).map((val, idx) => {
                  const pct = isLiveMic ? Math.max(8, Math.min(100, val * 100)) : 8;
                  const hue = 190 + (idx / 28) * 85;
                  return (
                    <div
                      key={idx}
                      className="flex-1 rounded-t-sm transition-all duration-100"
                      style={{
                        height: `${pct}%`,
                        backgroundColor: `hsl(${hue}, 90%, ${isLiveMic ? 58 : 26}%)`,
                        opacity: isLiveMic ? 0.92 : 0.45,
                      }}
                    />
                  );
                })}
                {!isLiveMic && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-[11px] font-mono-tabular text-slate-400 bg-[#040914]/90 px-2 py-1 rounded">
                      Micrófono en espera (sin señal sintética)
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] relative z-10">
                <div className="flex flex-col font-mono-tabular">
                  <span className="text-slate-300">
                    {audioStats.voiceActivityDetected
                      ? 'VAD: Actividad de voz'
                      : `Pico: ${peakHz} Hz · ${echoDb} dB`}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {getHonestAudioModeLabel(audioOutputMode)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleMic}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 border ${
                      isLiveMic
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-[#060C18] border-[#1B2C4E] text-slate-200 hover:border-cyan-400'
                    }`}
                  >
                    {isLiveMic ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                    {isLiveMic ? 'Escuchando' : 'Activar Mic'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('audio')}
                    className="px-2.5 py-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 text-violet-200 text-xs font-semibold"
                  >
                    Audio Lab
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* RIGHT RAIL: IA en Tiempo Real + Consolidado de Personas (4 cols) */}
        <aside className="xl:col-span-4 flex flex-col gap-4">
          {/* Consolidated People Telemetry Card (Honest deduplication, ZERO fake people!) */}
          <section className="rounded-2xl bg-[#091122]/95 border border-[#1B2C4E] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-100">
                Detección Consolidada
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('people')}
                className="text-[11px] text-cyan-300 hover:underline"
              >
                Ver detalle →
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono-tabular text-center">
              <div className="rounded-lg bg-[#050A16] border border-emerald-500/30 p-2">
                <div className="text-[10px] text-emerald-300">CÁMARA</div>
                <div className="text-lg font-bold text-emerald-200">
                  {people.cameraVisibleCount}
                </div>
              </div>
              <div className="rounded-lg bg-[#050A16] border border-blue-500/30 p-2">
                <div className="text-[10px] text-blue-300">RADAR</div>
                <div className="text-lg font-bold text-blue-200">
                  {people.radarEstimatedCount}
                </div>
              </div>
              <div className="rounded-lg bg-[#050A16] border border-violet-500/30 p-2">
                <div className="text-[10px] text-violet-300">ÚNICOS</div>
                <div className="text-lg font-bold text-violet-200">
                  {people.consolidatedUniqueCount}
                </div>
              </div>
            </div>
            <p className="text-[10px] text-slate-500 leading-relaxed">
              Conteo real deduplicado espacialmente. No se muestran personas ficticias ni se afirma visión Wi-Fi/BLE tras paredes.
            </p>
          </section>

          {/* IA en Tiempo Real Rail */}
          <section className="rounded-2xl bg-[#091122]/95 border border-[#1B2C4E] p-4 flex flex-col gap-3 flex-1 min-h-[320px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-cyan-400" />
                <h3 className="font-display text-sm font-bold text-slate-100">
                  IA en Tiempo Real
                </h3>
              </div>
              <span className="text-[10px] font-mono-tabular px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300">
                Offline-First
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="Filtrar eventos reales..."
                className="w-full bg-[#050A16] border border-[#1B2C4E] rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex flex-col gap-2 flex-1 overflow-y-auto max-h-[380px]">
              {filteredEvents.length === 0 ? (
                <div className="flex-1 rounded-xl border border-dashed border-[#213358] bg-[#050A16] p-5 flex flex-col items-center justify-center text-center gap-2">
                  <Shield className="w-6 h-6 text-slate-600" />
                  <div className="text-xs font-semibold text-slate-300">
                    Sin eventos registrados todavía
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Los eventos de cámaras, sonar, EMF, IR y anomalías aparecerán aquí en tiempo real.
                  </div>
                </div>
              ) : (
                filteredEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className={`rounded-xl border p-3 flex flex-col gap-1 transition-colors ${
                      ev.severity === 'critical'
                        ? 'bg-rose-950/25 border-rose-500/40'
                        : ev.severity === 'warning'
                          ? 'bg-amber-950/20 border-amber-500/35'
                          : 'bg-[#050A16] border-[#1A2A48]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100">{ev.title}</span>
                      <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                        {new Date(ev.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 line-clamp-2">{ev.detail}</p>
                  </div>
                ))
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('ai_events')}
              className="w-full py-2 rounded-lg bg-[#0B1528] border border-[#1E3156] hover:border-cyan-400 text-xs font-semibold text-cyan-200 flex items-center justify-center gap-1.5"
            >
              Buscador de Eventos IA
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
