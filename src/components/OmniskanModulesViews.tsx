import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import QRCode from 'qrcode';
import {
  Bluetooth,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  Globe,
  Lock,
  Mic,
  MicOff,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Users,
  Volume2,
  Wifi,
} from 'lucide-react';
import {
  analyzeAcousticSpectrum,
  buildRecordingIntegrityManifest,
  DEFAULT_NVR_CONFIG,
  generateMediaMtxYamlConfig,
  getHonestAudioModeLabel,
  type AudioFusionConfig,
  type AudioOutputMode,
  type NvrConfiguration,
  type NvrStorageTarget,
} from '../engine/audioIntelligence';
import {
  consolidatePeopleTargets,
  queryOmniskanEvents,
  SPATIAL_RADAR_TECHNOLOGIES,
} from '../engine/omniskanIntelligence';
import type { OmniskanDeviceDossier } from '../engine/deviceManager';
import type {
  LanRoomSecurityStatus,
  RecordedClip,
  SecurityCameraDevice,
  SpatialWorldState,
  TelemetryEvent,
} from '../engine/types';
import {
  claimLanRoomShield,
  fetchLanRoomState,
  fetchLanSecurityStatus,
  issueLanQrPairingTicket,
  revokeLanDevice,
  toggleLanBunkerLock,
  toggleLanRemoteAccess,
  unlockLanRoomShield,
} from '../utils/lanSecurityClient';
import { buildLanPeerPairingQrPayload } from '../utils/zeroTrustVault';

/* 1. DETECCIÓN DE PERSONAS CONSOLIDADA + MATRIZ RADAR */
export function PeopleDetectionView({ world }: { world: SpatialWorldState }) {
  const summary = useMemo(() => consolidatePeopleTargets(world.humans), [world.humans]);

  return (
    <div className="h-full overflow-y-auto bg-[#050912] p-4 sm:p-5 flex flex-col gap-4">
      <div className="max-w-6xl w-full mx-auto flex flex-col gap-4">
        <div className="border-b border-[#1B2C4E] pb-3">
          <h1 className="font-display text-lg font-bold text-slate-50 flex items-center gap-2">
            <Users className="w-5 h-5 text-cyan-400" />
            Detección Consolidada de Personas y Radar Espacial
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Deduplicación espacial entre cámaras y radar/sonar. Nunca se crean personas ficticias ni se afirma que Wi-Fi o BLE vean cuerpos detrás de paredes.
          </p>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono-tabular text-center text-xs">
          <div className="rounded-xl bg-[#091122] border border-emerald-500/40 p-3">
            <div className="text-[10px] text-emerald-300">VISUAL (CÁMARA)</div>
            <div className="text-2xl font-bold text-emerald-200">{summary.cameraVisibleCount}</div>
          </div>
          <div className="rounded-xl bg-[#091122] border border-blue-500/40 p-3">
            <div className="text-[10px] text-blue-300">RADAR / SONAR</div>
            <div className="text-2xl font-bold text-blue-200">{summary.radarEstimatedCount}</div>
          </div>
          <div className="rounded-xl bg-[#091122] border border-violet-500/40 p-3">
            <div className="text-[10px] text-violet-300">ÚNICOS ACTIVOS</div>
            <div className="text-2xl font-bold text-violet-200">
              {summary.consolidatedUniqueCount}
            </div>
          </div>
          <div className="rounded-xl bg-[#091122] border border-slate-600 p-3">
            <div className="text-[10px] text-slate-400">INCIERTOS</div>
            <div className="text-2xl font-bold text-slate-200">{summary.uncertainCount}</div>
          </div>
          <div className="rounded-xl bg-[#091122] border border-rose-500/40 p-3">
            <div className="text-[10px] text-rose-300">PERDIDOS</div>
            <div className="text-2xl font-bold text-rose-200">{summary.lostCount}</div>
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap gap-3 text-[11px] bg-[#091122] border border-[#1B2C4E] rounded-lg px-3 py-2">
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Confirmado visual
          </span>
          <span className="flex items-center gap-1.5 text-blue-300">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Radar validado
          </span>
          <span className="flex items-center gap-1.5 text-amber-300">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Estimación
          </span>
          <span className="flex items-center gap-1.5 text-slate-400">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-500" /> Incierto
          </span>
          <span className="flex items-center gap-1.5 text-rose-300">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> Evento crítico
          </span>
        </div>

        {/* Real Targets Table */}
        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4">
          {summary.targets.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Cero personas detectadas actualmente. Inicia una cámara con detección de movimiento o conecta hardware de radar/sonar real.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {summary.targets.map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg bg-[#050A16] border border-[#1B2C4E] p-3 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-100 flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: t.colorHex }}
                      />
                      {t.label}
                      {t.lost && <span className="text-[10px] text-rose-400">(Perdido)</span>}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                      Fuentes: {t.sources.join(' + ')} · ({t.position.x.toFixed(1)}, {t.position.z.toFixed(1)})m
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular">
                    <div className="text-cyan-300 font-bold">{t.confidence}%</div>
                    <div className="text-[10px] text-slate-500">{t.speedMps.toFixed(1)} m/s</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 6-Technology Honest Radar Capability Matrix */}
        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
          <div className="font-display text-sm font-bold text-slate-100 flex items-center gap-2">
            <Radio className="w-4 h-4 text-violet-400" />
            Matriz Científica de Tecnologías de Radar Espacial
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {SPATIAL_RADAR_TECHNOLOGIES.map((tech) => (
              <div
                key={tech.id}
                className="rounded-lg bg-[#050A16] border border-[#1B2C4E] p-3 flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-100">{tech.name}</span>
                  <span
                    className={`text-[10px] font-mono-tabular px-2 py-0.5 rounded ${
                      tech.throughWallCapable === 'experimental_con_hardware'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    Tras muro: {tech.throughWallCapable === 'no' ? 'NO' : 'Solo exp. c/HW'}
                  </span>
                </div>
                <div className="text-[11px] text-cyan-300 font-mono-tabular">
                  HW: {tech.hardwareExample}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {tech.scientificLimitation}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

/* 2. AUDIO INTELLIGENCE + AUDIO FUSION + NVR CENTRAL CONFIG */
export function AudioIntelligenceView({
  spectrumBins,
  peakHz,
  echoDb,
  isLiveMic,
  onToggleMic,
  config,
  onChangeConfig,
  cameras,
  clips,
}: {
  spectrumBins: number[];
  peakHz: number;
  echoDb: number;
  isLiveMic: boolean;
  onToggleMic: () => void;
  config: AudioFusionConfig;
  onChangeConfig: (next: AudioFusionConfig) => void;
  cameras: SecurityCameraDevice[];
  clips: RecordedClip[];
}) {
  const [nvr, setNvr] = useState<NvrConfiguration>(DEFAULT_NVR_CONFIG);
  const analysis = useMemo(
    () =>
      analyzeAcousticSpectrum({
        bins: spectrumBins,
        echoDb,
        peakHz,
        vadThresholdDb: config.vadThresholdDb,
      }),
    [spectrumBins, echoDb, peakHz, config.vadThresholdDb]
  );

  const manifest = useMemo(() => buildRecordingIntegrityManifest(clips), [clips]);

  const handleDownloadMediaMtx = () => {
    const specs = cameras
      .filter((c) => c.streamUrl.startsWith('rtsp://') || c.streamUrl.startsWith('rtsps://'))
      .map((c) => ({ id: c.id, name: c.name, rtspUrl: c.streamUrl }));
    const yaml = generateMediaMtxYamlConfig(nvr, specs);
    const blob = new Blob([yaml], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mediamtx.omniskan.yml';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#050912] p-4 sm:p-5 flex flex-col gap-4">
      <div className="max-w-6xl w-full mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2C4E] pb-3">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-50 flex items-center gap-2">
              <Volume2 className="w-5 h-5 text-violet-400" />
              OMNISKAN Audio Intelligence & NVR Local
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              FFT real de micrófono, Audio Fusion (correlación/retardo/VAD), preservación de pista original y generador MediaMTX/FFmpeg offline.
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleMic}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 border ${
              isLiveMic
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                : 'bg-gradient-to-r from-blue-600 to-violet-600 border-violet-400 text-white'
            }`}
          >
            {isLiveMic ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            {isLiveMic ? 'Micrófono Activo' : 'Activar Micrófono Local'}
          </button>
        </div>

        {/* Live FFT & Classification */}
        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-100">
              Espectro FFT en tiempo real · {getHonestAudioModeLabel(config.outputMode)}
            </span>
            <span className="font-mono-tabular text-cyan-300">
              {echoDb} dBFS · Pico {peakHz} Hz · {analysis.suggestedTag || 'En silencio / espera'}
            </span>
          </div>
          <div className="h-36 rounded-xl bg-[#040914] border border-[#182744] p-3 flex items-end gap-1">
            {spectrumBins.map((val, idx) => {
              const pct = isLiveMic ? Math.max(6, Math.min(100, val * 100)) : 6;
              const hue = 188 + (idx / Math.max(1, spectrumBins.length)) * 92;
              return (
                <div
                  key={idx}
                  className="flex-1 rounded-t-sm transition-all duration-100"
                  style={{
                    height: `${pct}%`,
                    backgroundColor: `hsl(${hue}, 92%, ${isLiveMic ? 58 : 26}%)`,
                  }}
                />
              );
            })}
          </div>
        </section>

        {/* Audio Fusion Controls */}
        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="flex flex-col gap-2.5">
            <h2 className="font-display text-sm font-bold text-slate-100">Audio Fusion y Procesamiento</h2>
            {[
              { key: 'noiseSuppression' as const, label: 'Reducción de ruido (WebRTC NS)' },
              { key: 'echoCancellation' as const, label: 'Cancelación de eco (AEC)' },
              { key: 'voiceEnhancement' as const, label: 'Realce de inteligibilidad de voz' },
              { key: 'preserveOriginalTrack' as const, label: 'Conservar pista original intacta' },
            ].map((item) => (
              <label key={item.key} className="flex items-center justify-between bg-[#050A16] border border-[#1B2C4E] rounded px-3 py-2 cursor-pointer">
                <span className="text-slate-200">{item.label}</span>
                <input
                  type="checkbox"
                  checked={config[item.key]}
                  onChange={(e) => onChangeConfig({ ...config, [item.key]: e.target.checked })}
                  className="accent-violet-400"
                />
              </label>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <h2 className="font-display text-sm font-bold text-slate-100">Salida y Umbral VAD</h2>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-slate-400">Modo de salida honesto</span>
              <select
                value={config.outputMode}
                onChange={(e) =>
                  onChangeConfig({ ...config, outputMode: e.target.value as AudioOutputMode })
                }
                className="bg-[#050A16] border border-[#1B2C4E] rounded px-2.5 py-2 text-slate-100"
              >
                <option value="mono">Mono (1 canal real)</option>
                <option value="stereo">Estéreo (2 canales reales)</option>
                <option value="binaural_experimental">Binaural experimental (no es 5.1)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-slate-400">
                Umbral VAD: <strong className="text-cyan-300">{config.vadThresholdDb} dB</strong>
              </span>
              <input
                type="range"
                min={-70}
                max={-15}
                value={config.vadThresholdDb}
                onChange={(e) =>
                  onChangeConfig({ ...config, vadThresholdDb: Number(e.target.value) })
                }
                className="accent-cyan-400"
              />
            </label>
            <div className="rounded-lg bg-[#050A16] border border-[#1B2C4E] p-2.5 text-[11px] font-mono-tabular text-slate-300">
              Manifiesto de integridad de grabaciones: <strong>{manifest.manifestHash}</strong> ({manifest.totalClips} clips)
            </div>
          </div>
        </section>

        {/* Independent Local NVR Service Configuration (MediaMTX / FFmpeg) */}
        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-slate-100">
                NVR Central Local (MediaMTX + FFmpeg independiente del navegador)
              </h2>
              <p className="text-[11px] text-slate-400">
                Genera el archivo de configuración local para grabación continua 24/7 sin Internet en SSD, disco externo o NAS.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadMediaMtx}
              className="px-3.5 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-500 text-slate-950 font-bold flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              Descargar mediamtx.omniskan.yml
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-slate-400">Destino</span>
              <select
                value={nvr.storageTarget}
                onChange={(e) =>
                  setNvr({ ...nvr, storageTarget: e.target.value as NvrStorageTarget })
                }
                className="bg-[#050A16] border border-[#1B2C4E] rounded px-2 py-1.5 text-slate-100"
              >
                <option value="ssd_local">SSD interno</option>
                <option value="disco_externo">Disco externo USB</option>
                <option value="nas_local">NAS local</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-slate-400">Retención (días)</span>
              <input
                type="number"
                min={1}
                max={365}
                value={nvr.retentionDays}
                onChange={(e) => setNvr({ ...nvr, retentionDays: Number(e.target.value) || 7 })}
                className="bg-[#050A16] border border-[#1B2C4E] rounded px-2 py-1.5 text-slate-100 font-mono-tabular"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-slate-400">Cuota (GB)</span>
              <input
                type="number"
                min={10}
                max={10000}
                value={nvr.quotaGb}
                onChange={(e) => setNvr({ ...nvr, quotaGb: Number(e.target.value) || 100 })}
                className="bg-[#050A16] border border-[#1B2C4E] rounded px-2 py-1.5 text-slate-100 font-mono-tabular"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-slate-400">Resolución / FPS</span>
              <select
                value={nvr.resolution}
                onChange={(e) =>
                  setNvr({ ...nvr, resolution: e.target.value as NvrConfiguration['resolution'] })
                }
                className="bg-[#050A16] border border-[#1B2C4E] rounded px-2 py-1.5 text-slate-100 font-mono-tabular"
              >
                <option value="1920x1080">1080p @ 15fps</option>
                <option value="1280x720">720p @ 15fps</option>
                <option value="2560x1440">1440p @ 15fps</option>
              </select>
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}

/* 3. OMNISKAN INTELLIGENCE NATURAL-LANGUAGE EVENT SEARCH */
export function AiEventsSearchView({
  events,
  clips,
  world,
  onOpenResearchConsole,
}: {
  events: TelemetryEvent[];
  clips: RecordedClip[];
  world: SpatialWorldState;
  onOpenResearchConsole: () => void;
}) {
  const [queryText, setQueryText] = useState('');
  const result = useMemo(
    () =>
      queryOmniskanEvents({
        query: queryText,
        events,
        clips,
        anomalies: world.anomalies,
        humans: world.humans,
        locations: world.locations,
      }),
    [queryText, events, clips, world.anomalies, world.humans, world.locations]
  );

  const suggestions = [
    'Muéstrame los momentos en los que hubo movimiento en el pasillo',
    'Busca sonidos de alarma durante la noche',
    '¿Cuántas personas fueron detectadas en la sala?',
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#050912] p-4 sm:p-5 flex flex-col gap-4">
      <div className="max-w-6xl w-full mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2C4E] pb-3">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-50">
              OMNISKAN Intelligence · Eventos y Búsqueda Natural
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Consulta local 100% offline vinculada estrictamente a eventos, grabaciones y anomalías reales.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenResearchConsole}
            className="px-3 py-1.5 rounded-lg border border-violet-500/50 bg-violet-500/15 text-xs font-semibold text-violet-200"
          >
            Consola Técnica y Auditoría
          </button>
        </div>

        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-cyan-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder='Pregunta: "¿Cuántas personas fueron detectadas en la sala?"'
              className="w-full bg-[#050A16] border border-[#1B2C4E] focus:border-cyan-400 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setQueryText(s)}
                className="px-2.5 py-1 rounded-full bg-[#050A16] border border-[#1B2C4E] hover:border-cyan-400/60 text-[11px] text-slate-300"
              >
                {s}
              </button>
            ))}
          </div>

          <div className="rounded-lg bg-[#050A16] border border-cyan-500/30 p-3 text-xs flex flex-col gap-1">
            <div className="font-semibold text-cyan-200">{result.answer}</div>
            <div className="text-[10px] text-slate-500 font-mono-tabular">
              {result.confidenceNote}
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-2">
            <div className="font-semibold text-slate-100">
              Eventos coincidentes ({queryText.trim() ? result.matchedEvents.length : events.length})
            </div>
            {(queryText.trim() ? result.matchedEvents : events).length === 0 ? (
              <div className="text-slate-500 py-4 text-center">Sin eventos reales coincidentes.</div>
            ) : (
              (queryText.trim() ? result.matchedEvents : events).slice(0, 20).map((ev) => (
                <div key={ev.id} className="rounded bg-[#050A16] border border-[#1B2C4E] p-2.5">
                  <div className="font-semibold text-slate-100">{ev.title}</div>
                  <div className="text-[11px] text-slate-400">{ev.detail}</div>
                  <div className="text-[10px] font-mono-tabular text-slate-500 mt-0.5">
                    {new Date(ev.timestamp).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-2">
            <div className="font-semibold text-slate-100">
              Anomalías 3D ({queryText.trim() ? result.matchedAnomalies.length : world.anomalies.length})
            </div>
            {(queryText.trim() ? result.matchedAnomalies : world.anomalies).length === 0 ? (
              <div className="text-slate-500 py-4 text-center">Sin anomalías 3D coincidentes.</div>
            ) : (
              (queryText.trim() ? result.matchedAnomalies : world.anomalies).map((an) => (
                <div key={an.id} className="rounded bg-[#050A16] border border-[#1B2C4E] p-2.5">
                  <div className="font-semibold text-amber-300">{an.title}</div>
                  <div className="text-[11px] text-slate-400">{an.detail}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* 4. OMNISKAN ZERO TRUST SECURITY, BLUETOOTH-FIRST MESH, REMOTE WIFI & DRIVE CLOUD */
export function ZeroTrustSecurityView({
  deviceFingerprint,
  devices,
  roomId,
  deviceId,
  platform,
  lanAuthToken,
  onChangeLanAuthToken,
  bluetoothFirstEnabled,
  onToggleBluetoothFirst,
  driveUser,
  driveLastEmail,
  driveNeedsAuth,
  isLoggingInDrive,
  driveAutoSyncEnabled,
  driveSyncStatusText,
  onGoogleSignIn,
  onToggleDriveAutoSync,
  onSyncAllToDriveNow,
  onRestoreFromDriveNow,
  onRevokeDevice,
  onOpenCameraVault,
}: {
  deviceFingerprint: string;
  devices: OmniskanDeviceDossier[];
  roomId: string;
  deviceId: string;
  platform: string;
  lanAuthToken: string | null;
  onChangeLanAuthToken: (token: string | null) => void;
  bluetoothFirstEnabled: boolean;
  onToggleBluetoothFirst: () => void;
  driveUser: User | null;
  driveLastEmail: string | null;
  driveNeedsAuth: boolean;
  isLoggingInDrive: boolean;
  driveAutoSyncEnabled: boolean;
  driveSyncStatusText: string | null;
  onGoogleSignIn: () => Promise<void>;
  onToggleDriveAutoSync: (enabled: boolean) => void;
  onSyncAllToDriveNow: () => Promise<void>;
  onRestoreFromDriveNow: () => Promise<void>;
  onRevokeDevice: (deviceId: string) => void;
  onOpenCameraVault: () => void;
}) {
  const activeCount = devices.filter((d) => d.status !== 'revoked').length;
  const revokedCount = devices.filter((d) => d.status === 'revoked').length;

  const [roomClaimed, setRoomClaimed] = useState(false);
  const [shieldPasscode, setShieldPasscode] = useState('');
  const [secStatus, setSecStatus] = useState<LanRoomSecurityStatus | null>(null);
  const [remoteQrUrl, setRemoteQrUrl] = useState('');
  const [remoteQrExp, setRemoteQrExp] = useState(0);
  const [remoteTicketText, setRemoteTicketText] = useState('');
  const [confirmAutoSync, setConfirmAutoSync] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const refreshLanStatus = async () => {
    const st = await fetchLanRoomState(roomId);
    setRoomClaimed(st.claimed);
    if (lanAuthToken) {
      const full = await fetchLanSecurityStatus(lanAuthToken, deviceId);
      if (full) setSecStatus(full);
    } else {
      setSecStatus(null);
    }
  };

  useEffect(() => {
    void refreshLanStatus();
  }, [roomId, lanAuthToken]);

  const handleClaimOrUnlock = async () => {
    try {
      const cleanPass = shieldPasscode.trim();
      if (cleanPass.length < 6) {
        setNotice({ tone: 'warn', text: 'Usa una clave maestra de al menos 6 caracteres.' });
        return;
      }
      const res = roomClaimed
        ? await unlockLanRoomShield({
            roomId,
            passcode: cleanPass,
            deviceId,
            label: `OMNISKAN (${platform})`,
            platform,
            fingerprint: deviceFingerprint,
          })
        : await claimLanRoomShield({
            roomId,
            passcode: cleanPass,
            deviceId,
            label: `Anfitrión (${platform})`,
            platform,
            fingerprint: deviceFingerprint,
          });
      onChangeLanAuthToken(res.token);
      setShieldPasscode('');
      setNotice({
        tone: 'ok',
        text: roomClaimed
          ? 'Sesión de red local desbloqueada y verificada.'
          : 'Escudo de red local activado. Ningún equipo desconocido puede conectarse.',
      });
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Error activando el escudo local.',
      });
    }
  };

  const handleGenerateQr = async (purpose: 'local_peer' | 'remote_verified') => {
    if (!lanAuthToken) return;
    try {
      const ticketRes = await issueLanQrPairingTicket(lanAuthToken, deviceId, purpose);
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const payload = buildLanPeerPairingQrPayload({
        origin,
        roomId: ticketRes.roomId,
        ticket: ticketRes.ticket,
        hostFingerprint: ticketRes.hostFingerprint,
      });
      const qr = await QRCode.toDataURL(payload, { width: 196, margin: 1 });
      setRemoteQrUrl(qr);
      setRemoteQrExp(ticketRes.expiresAt);
      setRemoteTicketText(ticketRes.ticket);
      setNotice({
        tone: 'ok',
        text:
          purpose === 'remote_verified'
            ? 'Código QR de un solo uso listo para vincular 1 dispositivo remoto verificado (expira en 5 min).'
            : 'Código QR local de un solo uso listo (expira en 2 min).',
      });
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'No se pudo generar el QR.',
      });
    }
  };

  const handleToggleRemote = async () => {
    if (!lanAuthToken) return;
    try {
      const next = !secStatus?.remoteAccessEnabled;
      await toggleLanRemoteAccess(lanAuthToken, deviceId, next);
      await refreshLanStatus();
      if (!next) {
        setRemoteQrUrl('');
        setRemoteTicketText('');
      }
      setNotice({
        tone: 'ok',
        text: next
          ? 'Acceso remoto verificado HABILITADO. Ahora puedes emitir un código para tu teléfono fuera de casa.'
          : 'Acceso remoto cortado: todos los dispositivos remotos fueron desconectados inmediatamente.',
      });
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Solo el anfitrión puede cambiar esto.',
      });
    }
  };

  const handleToggleBunker = async () => {
    if (!lanAuthToken) return;
    try {
      const locked = await toggleLanBunkerLock(lanAuthToken, deviceId, !secStatus?.bunkerLocked);
      await refreshLanStatus();
      setNotice({
        tone: 'ok',
        text: locked
          ? 'Modo Búnker ACTIVADO: se bloquea cualquier nuevo dispositivo local o remoto.'
          : 'Modo Búnker desactivado.',
      });
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Solo el anfitrión puede cambiar Modo Búnker.',
      });
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#050912] p-4 sm:p-5 flex flex-col gap-4">
      <div className="max-w-6xl w-full mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2C4E] pb-3">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-50 flex items-center gap-2">
              <Shield className="w-5 h-5 text-emerald-400" />
              Red Local Bluetooth, Seguridad y Nube Google Drive
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Prioridad Bluetooth BLE sin router, red local cifrada anti-hackeo, ampliación opcional a 1 dispositivo remoto verificado por Wi-Fi y respaldo total en Google Drive.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenCameraVault}
            className="px-3 py-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 text-xs font-semibold text-emerald-200"
          >
            Abrir Bóveda de Cámaras
          </button>
        </div>

        {notice && (
          <div
            role="status"
            className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
              notice.tone === 'ok'
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                : notice.tone === 'err'
                  ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                  : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice.text}</span>
          </div>
        )}

        {/* Row 1: Google Drive Cloud Login + Bluetooth-First Policy */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          {/* Google Drive Cloud Account & Persistent Storage */}
          <section className="rounded-xl bg-[#091122] border border-cyan-500/40 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-slate-100 flex items-center gap-2 text-sm">
                <Cloud className="w-4 h-4 text-cyan-400" />
                Nube Principal: Google Drive
              </div>
              <span
                className={`text-[10px] font-mono-tabular ${
                  !driveNeedsAuth && driveUser ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {!driveNeedsAuth && driveUser ? 'SESIÓN ACTIVA' : 'SIN SESIÓN'}
              </span>
            </div>

            {driveNeedsAuth || !driveUser ? (
              <div className="flex flex-col gap-2.5">
                <p className="text-[11px] text-slate-400">
                  {driveLastEmail
                    ? `Cuenta anterior detectada (${driveLastEmail}). Inicia sesión para reconectar Google Drive y cargar todos tus datos sin volver a capturarlos.`
                    : 'Inicia sesión con tu cuenta de Google una vez para almacenar automáticamente tus modelos 3D, escenas, cámaras registradas, dispositivos y configuración en Google Drive.'}
                </p>
                <button
                  type="button"
                  disabled={isLoggingInDrive}
                  onClick={() => void onGoogleSignIn()}
                  className="self-start px-4 py-2 rounded-lg bg-white text-slate-900 hover:bg-slate-100 font-semibold text-xs flex items-center gap-2.5 border border-slate-300 disabled:opacity-60"
                >
                  <svg viewBox="0 0 48 48" className="w-4 h-4 shrink-0" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  {isLoggingInDrive ? 'Conectando...' : 'Sign in with Google'}
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                <div className="text-[11px] text-slate-300">
                  Conectado como <strong>{driveUser.email || driveUser.displayName}</strong>.
                  {driveSyncStatusText && (
                    <span className="block text-emerald-300 font-mono-tabular mt-0.5">
                      {driveSyncStatusText}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={async () => {
                      setIsSyncing(true);
                      try {
                        await onSyncAllToDriveNow();
                      } finally {
                        setIsSyncing(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold flex items-center gap-1.5"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    {isSyncing ? 'Guardando...' : 'Guardar Todo en Drive'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRestoreFromDriveNow()}
                    className="px-3 py-1.5 rounded-lg bg-[#050A16] border border-cyan-500/50 text-cyan-200 font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Cargar de Drive
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!driveAutoSyncEnabled) {
                        setConfirmAutoSync(true);
                      } else {
                        onToggleDriveAutoSync(false);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg border font-semibold ${
                      driveAutoSyncEnabled
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'bg-[#050A16] border-[#1B2C4E] text-slate-300'
                    }`}
                  >
                    Auto-guardado: {driveAutoSyncEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Bluetooth-First Local Network Policy */}
          <section className="rounded-xl bg-[#091122] border border-violet-500/40 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-slate-100 flex items-center gap-2 text-sm">
                <Bluetooth className="w-4 h-4 text-violet-400" />
                Red Local Bluetooth-First
              </div>
              <button
                type="button"
                onClick={onToggleBluetoothFirst}
                className={`px-2.5 py-1 rounded text-[11px] font-bold border ${
                  bluetoothFirstEnabled
                    ? 'bg-violet-500/25 border-violet-400 text-violet-200'
                    : 'bg-[#050A16] border-[#1B2C4E] text-slate-400'
                }`}
              >
                {bluetoothFirstEnabled ? 'BLUETOOTH PRIORITARIO' : 'MIXTO WIFI / BLE'}
              </button>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Todos los <strong>controles, emparejamientos, presencia y telemetría de sensores</strong> se priorizan por <strong>Bluetooth BLE local</strong> (menor superficie de ataque y sin depender del router).
            </p>
            <div className="rounded-lg bg-[#050A16] border border-[#162542] p-2.5 text-[11px] text-slate-400">
              <strong className="text-slate-200">Límite físico real:</strong> Bluetooth no tiene ancho de banda para varios vídeos HD (1080p) simultáneos. Solo cuando abres vídeo en vivo se usa Wi-Fi Direct / LAN cifrada de forma temporal.
            </div>
          </section>
        </div>

        {/* Row 2: Anti-Hack Local Shield + Verified Remote Wi-Fi Extension */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          {/* Local Shield */}
          <section className="rounded-xl bg-[#091122] border border-emerald-500/40 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-emerald-300 flex items-center gap-2 text-sm">
                <ShieldCheck className="w-4 h-4" />
                Red Local Blindada ({roomId})
              </div>
              {lanAuthToken && (
                <button
                  type="button"
                  onClick={() => void refreshLanStatus()}
                  aria-label="Actualizar estado"
                  className="p-1 text-slate-400 hover:text-cyan-300"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!lanAuthToken ? (
              <div className="flex flex-col gap-2">
                <p className="text-[11px] text-slate-300">
                  {roomClaimed
                    ? 'Sala protegida. Ingresa tu clave maestra para administrar dispositivos locales y remotos.'
                    : 'Crea una clave maestra para blindar esta red local con tokens firmados (HMAC) y bloqueo automático de intrusos.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="password"
                    value={shieldPasscode}
                    onChange={(e) => setShieldPasscode(e.target.value)}
                    placeholder="Clave maestra (mín. 6 caracteres)"
                    className="flex-1 min-w-[160px] bg-[#050A16] border border-[#1B2C4E] rounded px-3 py-1.5 text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleClaimOrUnlock()}
                    className="px-3.5 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
                  >
                    {roomClaimed ? 'Desbloquear' : 'Blindar Red'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleBunker()}
                    className={`px-3 py-1.5 rounded-lg border font-semibold flex items-center gap-1.5 ${
                      secStatus?.bunkerLocked
                        ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                        : 'bg-[#050A16] border-[#1B2C4E] text-slate-200'
                    }`}
                  >
                    {secStatus?.bunkerLocked ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                    {secStatus?.bunkerLocked ? 'Modo Búnker: BLOQUEADO' : 'Activar Modo Búnker'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleGenerateQr('local_peer')}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-400/60 text-cyan-200 font-semibold flex items-center gap-1.5"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    QR Equipo Local (2m)
                  </button>
                </div>
                <div className="text-[11px] font-mono-tabular text-slate-400">
                  Intentos bloqueados: <strong className="text-rose-300">{secStatus?.blockedAttempts.length ?? 0}</strong> · Equipos autorizados en sala: <strong className="text-emerald-300">{secStatus?.authorizedDevices.length ?? 1}</strong>
                </div>
              </div>
            )}
          </section>

          {/* Verified Remote Wi-Fi Extension (Outside Home) */}
          <section className="rounded-xl bg-[#091122] border border-blue-500/40 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-blue-300 flex items-center gap-2 text-sm">
                <Globe className="w-4 h-4" />
                Ampliación Remota Verificada (Fuera de Casa)
              </div>
              <span
                className={`text-[10px] font-mono-tabular ${
                  secStatus?.remoteAccessEnabled ? 'text-emerald-300' : 'text-slate-400'
                }`}
              >
                {secStatus?.remoteAccessEnabled ? 'ACTIVO' : 'APAGADO'}
              </span>
            </div>

            <p className="text-[11px] text-slate-300">
              Por seguridad, tu red inicia <strong>solo local/Bluetooth</strong>. Si sales de casa y quieres ver la red desde tu celular por Wi-Fi o datos, habilita acceso remoto y vincula <strong>solo ese dispositivo verificado</strong> con código de un solo uso.
            </p>

            {lanAuthToken ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleRemote()}
                  className={`px-3 py-1.5 rounded-lg border font-semibold flex items-center gap-1.5 ${
                    secStatus?.remoteAccessEnabled
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-[#050A16] border-blue-500/50 text-blue-200'
                  }`}
                >
                  <Wifi className="w-3.5 h-3.5" />
                  {secStatus?.remoteAccessEnabled
                    ? 'Cortar Acceso Remoto'
                    : 'Permitir Dispositivo Remoto'}
                </button>
                {secStatus?.remoteAccessEnabled && (
                  <button
                    type="button"
                    onClick={() => void handleGenerateQr('remote_verified')}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold flex items-center gap-1.5"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Generar QR Remoto (5m)
                  </button>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-amber-300">
                Activa primero la clave maestra en <strong>Red Local Blindada</strong> para habilitar acceso remoto verificado.
              </div>
            )}

            {remoteQrUrl && (
              <div className="bg-white rounded-lg p-3 flex items-center gap-3 text-slate-900">
                <img src={remoteQrUrl} alt="QR de dispositivo verificado" className="w-24 h-24 shrink-0" />
                <div className="text-[11px] min-w-0">
                  <div className="font-bold">Código de 1 Solo Uso</div>
                  <div className="text-slate-600">
                    Expira en {Math.max(0, Math.round((remoteQrExp - Date.now()) / 1000))}s. Nunca expone puertos crudos de cámara a Internet.
                  </div>
                  {remoteTicketText && (
                    <div className="font-mono-tabular text-[10px] bg-slate-100 px-1.5 py-0.5 rounded mt-1 truncate">
                      {remoteTicketText}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-[#091122] border border-emerald-500/35 p-3.5 flex flex-col gap-1">
            <div className="flex items-center gap-2 font-semibold text-emerald-300">
              <Lock className="w-4 h-4" />
              Cifrado AES-256-GCM
            </div>
            <div className="text-[11px] text-slate-400">
              PBKDF2 210k iteraciones local para bóveda de contraseñas.
            </div>
          </div>
          <div className="rounded-xl bg-[#091122] border border-cyan-500/35 p-3.5 flex flex-col gap-1">
            <div className="flex items-center gap-2 font-semibold text-cyan-300">
              <ShieldCheck className="w-4 h-4" />
              Huella de Este Equipo
            </div>
            <div className="font-mono-tabular text-[11px] text-slate-200 break-all">
              {deviceFingerprint}
            </div>
          </div>
          <div className="rounded-xl bg-[#091122] border border-violet-500/35 p-3.5 flex flex-col gap-1">
            <div className="flex items-center gap-2 font-semibold text-violet-300">
              <ShieldAlert className="w-4 h-4" />
              Inventario Registrado
            </div>
            <div className="font-mono-tabular text-sm font-bold text-slate-100">
              {activeCount} activos · {revokedCount} revocados
            </div>
          </div>
        </div>

        {/* Authorized LAN & Remote Verified Devices */}
        {secStatus && secStatus.authorizedDevices.length > 0 && (
          <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-2 text-xs">
            <div className="font-semibold text-slate-100">
              Sesiones Autorizadas en Vivo (Local / Remoto Verificado)
            </div>
            {secStatus.authorizedDevices.map((ad) => (
              <div
                key={ad.deviceId}
                className="flex flex-wrap items-center justify-between gap-2 bg-[#050A16] border border-[#1B2C4E] rounded-lg px-3 py-2"
              >
                <div>
                  <div className="font-semibold text-slate-100 flex items-center gap-2">
                    <span>{ad.label}</span>
                    <span
                      className={`text-[10px] font-mono-tabular ${
                        ad.accessMode === 'verified_remote_wifi'
                          ? 'text-blue-300'
                          : 'text-violet-300'
                      }`}
                    >
                      {ad.accessMode === 'verified_remote_wifi'
                        ? 'Remoto Wi-Fi Verificado'
                        : 'Local / Bluetooth'}
                    </span>
                  </div>
                  <div className="font-mono-tabular text-[10px] text-slate-400">
                    {ad.platform} · FP {ad.fingerprint.slice(0, 12)} · {ad.role}
                  </div>
                </div>
                {ad.deviceId !== deviceId && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!lanAuthToken) return;
                      await revokeLanDevice(lanAuthToken, deviceId, ad.deviceId);
                      await refreshLanStatus();
                    }}
                    className="px-3 py-1 rounded border border-rose-500/50 text-rose-300 text-[11px] font-semibold"
                  >
                    Revocar
                  </button>
                )}
              </div>
            ))}
          </section>
        )}

        {/* Permanent Device Manager Revocation List */}
        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-2 text-xs">
          <div className="font-semibold text-slate-100 mb-1">
            Panel de Autorización y Revocación de Dispositivos
          </div>
          {devices.length === 0 ? (
            <div className="text-slate-500 py-6 text-center">
              Sin dispositivos emparejados todavía.
            </div>
          ) : (
            devices.map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 bg-[#050A16] border border-[#1B2C4E] rounded-lg px-3 py-2"
              >
                <div>
                  <div className="font-semibold text-slate-100">{d.label}</div>
                  <div className="font-mono-tabular text-[10px] text-slate-400">
                    {d.cryptoFingerprint} · {d.address} · Estado: {d.status}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRevokeDevice(d.id)}
                  className={`px-3 py-1 rounded text-[11px] font-semibold border ${
                    d.status === 'revoked'
                      ? 'border-emerald-500/50 text-emerald-300'
                      : 'border-rose-500/50 text-rose-300'
                  }`}
                >
                  {d.status === 'revoked' ? 'Reautorizar' : 'Revocar Acceso'}
                </button>
              </div>
            ))
          )}
        </section>
      </div>

      {/* Confirmation modal before enabling automatic Drive updates */}
      {confirmAutoSync && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-[#091122] border border-cyan-500/50 rounded-xl max-w-md w-full p-5 flex flex-col gap-3 text-xs">
            <div className="font-display text-sm font-bold text-slate-100">
              ¿Activar auto-guardado en Google Drive?
            </div>
            <p className="text-slate-300 leading-relaxed">
              OMNISKAN actualizará automáticamente el archivo <strong>OMNISKAN-Cloud-State.json</strong> en tu carpeta de Google Drive cada vez que modifiques escenas, modelos 3D, dispositivos o preferencias. No se guardarán contraseñas en texto plano.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAutoSync(false)}
                className="px-3 py-1.5 rounded-lg border border-[#1B2C4E] text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmAutoSync(false);
                  onToggleDriveAutoSync(true);
                  void onSyncAllToDriveNow();
                }}
                className="px-4 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-bold"
              >
                Confirmar y Sincronizar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
