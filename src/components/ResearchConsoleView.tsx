import { useState } from 'react';
import {
  Activity,
  CloudUpload,
  Cpu,
  Database,
  Download,
  FileCode2,
  Layers,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  ARCHITECTURE_LAYERS,
  computeAuditStatusCounts,
  TECHNICAL_AUDIT_INVENTORY,
  type AuditImplementationStatus,
} from '../engine/auditInventory';
import type { ExperimentDatabaseState } from '../engine/experimentDb';
import {
  buildMarkdownAuditAndExperimentReport,
  buildRfAndSensorsCsv,
  buildScientificReportJson,
  triggerTextFileDownload,
} from '../engine/reportExporter';
import type { PlatformCapabilitySummary, SensorDescriptor } from '../engine/sensorTypes';
import type { SpatialWorldState, TelemetryEvent } from '../engine/types';
import type { MacosBridgeStatus } from '../platform/macosPackager';

interface ResearchConsoleViewProps {
  roomId: string;
  world: SpatialWorldState;
  capabilities: PlatformCapabilitySummary;
  sensors: SensorDescriptor[];
  experiments: ExperimentDatabaseState;
  events: TelemetryEvent[];
  macosBridge: MacosBridgeStatus;
  onProbeMacosBridge: () => Promise<void>;
  driveConnected: boolean;
  onUploadReportToDrive?: (blob: Blob, fileName: string, mimeType: string) => Promise<void>;
  onOpenSettings: () => void;
}

type ResearchSubTab = 'sensors' | 'experiments' | 'audit';

function statusBadgeLabel(status: AuditImplementationStatus): string {
  switch (status) {
    case 'funcional':
      return 'Funcional Real';
    case 'experimental':
      return 'Experimental / Parcial';
    case 'simulado_parcial':
      return 'Estimación Parcial';
    case 'requiere_hardware':
      return 'Requiere Hardware / SDK';
    case 'generador_proyecto':
      return 'Generador Código Fuente';
  }
}

function statusBadgeClass(status: AuditImplementationStatus): string {
  switch (status) {
    case 'funcional':
      return 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200';
    case 'experimental':
    case 'simulado_parcial':
      return 'bg-amber-500/15 border-amber-400/50 text-amber-200';
    case 'requiere_hardware':
      return 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200';
    case 'generador_proyecto':
      return 'bg-violet-500/15 border-violet-400/50 text-violet-200';
  }
}

export function ResearchConsoleView({
  roomId,
  world,
  capabilities,
  sensors,
  experiments,
  events,
  macosBridge,
  onProbeMacosBridge,
  driveConnected,
  onUploadReportToDrive,
  onOpenSettings,
}: ResearchConsoleViewProps) {
  const [subTab, setSubTab] = useState<ResearchSubTab>('sensors');
  const [isProbingBridge, setIsProbingBridge] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<AuditImplementationStatus | 'all'>('all');

  const auditCounts = computeAuditStatusCounts();

  const handleProbeMac = async () => {
    setIsProbingBridge(true);
    try {
      await onProbeMacosBridge();
      setStatusFeedback('Sondeo al compañero nativo macOS (:47890) completado.');
    } finally {
      setIsProbingBridge(false);
    }
  };

  const handleExportReport = async (format: 'json' | 'csv' | 'md', uploadToDrive = false) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const input = { roomId, world, capabilities, sensors, experiments, events };
    const content =
      format === 'json'
        ? buildScientificReportJson(input)
        : format === 'csv'
        ? buildRfAndSensorsCsv(input)
        : buildMarkdownAuditAndExperimentReport(input);
    const mimeType =
      format === 'json'
        ? 'application/json'
        : format === 'csv'
        ? 'text/csv;charset=utf-8'
        : 'text/markdown;charset=utf-8';
    const fileName = `OMNISCAN-Report-${stamp}.${format}`;

    if (uploadToDrive && onUploadReportToDrive) {
      await onUploadReportToDrive(new Blob([content], { type: mimeType }), fileName, mimeType);
      setStatusFeedback(`Reporte científico respaldado en Google Drive: ${fileName}`);
    } else {
      triggerTextFileDownload(content, fileName, mimeType);
      setStatusFeedback(`Reporte exportado localmente: ${fileName}`);
    }
  };

  const filteredAudit =
    auditFilter === 'all'
      ? TECHNICAL_AUDIT_INVENTORY
      : TECHNICAL_AUDIT_INVENTORY.filter((item) => item.status === auditFilter);

  return (
    <div
      data-testid="research-console-view"
      className="w-full h-full overflow-y-auto bg-[#06090F] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto flex flex-col gap-5">
        {/* Top Platform Summary & Sub-Tab Controls */}
        <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2538] pb-3">
            <div>
              <h1 className="font-display text-base sm:text-lg font-semibold text-slate-100 flex items-center gap-2">
                <Cpu className="w-4 h-4 text-cyan-400" />
                Plataforma Multisensorial — Adaptadores, Auditoría y Experimentos
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Entorno activo:{' '}
                <span className="font-mono-tabular text-cyan-300 uppercase">
                  {capabilities.platform}
                </span>{' '}
                · Runtime:{' '}
                <span className="font-mono-tabular text-slate-200">
                  {capabilities.runtimeKind}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 bg-[#06090F] p-1 rounded-md border border-[#1B2538]">
              {(
                [
                  ['sensors', `Sensores (${sensors.length})`],
                  ['experiments', 'Base de Datos y Reportes'],
                  ['audit', `Auditoría Técnica (${TECHNICAL_AUDIT_INVENTORY.length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSubTab(key)}
                  className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    subTab === key
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Platform Capabilities & Limitations */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-8 bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col gap-2">
              <div className="text-xs font-semibold text-slate-200 flex items-center justify-between">
                <span>Capacidades Verificadas del Entorno Actual</span>
                <span className="font-mono-tabular text-[11px] text-cyan-300">
                  {sensors.filter((s) => s.connectionState === 'connected').length} conectados / {sensors.length}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono-tabular">
                <div className="border border-[#1B2538] rounded px-2 py-1.5">
                  <div className="text-slate-400">CÁMARA RGB</div>
                  <div className={capabilities.cameraApiAvailable ? 'text-emerald-300' : 'text-slate-400'}>
                    {capabilities.cameraApiAvailable ? 'Disponible' : 'No disp.'}
                  </div>
                </div>
                <div className="border border-[#1B2538] rounded px-2 py-1.5">
                  <div className="text-slate-400">AUDIO FFT</div>
                  <div className={capabilities.webAudioAvailable ? 'text-emerald-300' : 'text-slate-400'}>
                    {capabilities.webAudioAvailable ? 'Disponible' : 'No disp.'}
                  </div>
                </div>
                <div className="border border-[#1B2538] rounded px-2 py-1.5">
                  <div className="text-slate-400">BLE / WEBUSB</div>
                  <div className="text-cyan-300">
                    {capabilities.webBluetoothAvailable ? 'BLE OK' : 'BLE N/D'} ·{' '}
                    {capabilities.webUsbAvailable ? 'USB OK' : 'USB N/D'}
                  </div>
                </div>
                <div className="border border-[#1B2538] rounded px-2 py-1.5">
                  <div className="text-slate-400">PROFUNDIDAD REAL</div>
                  <div className={capabilities.lidarOrDepthAvailable ? 'text-emerald-300' : 'text-amber-300'}>
                    {capabilities.lidarOrDepthAvailable ? 'Sensor Nativo' : 'Solo Monocular / Archivo'}
                  </div>
                </div>
              </div>
              {capabilities.limitations.length > 0 && (
                <ul className="text-[11px] text-slate-400 space-y-0.5 list-disc list-inside">
                  {capabilities.limitations.map((lim, i) => (
                    <li key={i}>{lim}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="lg:col-span-4 bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col justify-between gap-2.5">
              <div>
                <div className="text-xs font-semibold text-slate-200 flex items-center justify-between">
                  <span>Compañero Nativo macOS</span>
                  <span
                    className={`font-mono-tabular text-[11px] ${
                      macosBridge.connected ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {macosBridge.connected ? 'ACTIVO :47890' : 'INACTIVO'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Conecta el contenedor Electron + CoreWLAN + USB SDR local en Mac sin simular sensores nativos.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleProbeMac()}
                  disabled={isProbingBridge}
                  className="px-2.5 py-1.5 rounded bg-cyan-500/20 border border-cyan-400/50 hover:bg-cyan-500/30 text-cyan-200 text-xs font-medium flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isProbingBridge ? 'animate-spin' : ''}`} />
                  Probar Bridge Mac
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="px-2.5 py-1.5 rounded border border-[#1B2538] hover:border-cyan-400 text-xs text-slate-200"
                >
                  Instaladores APK / Mac / iPad
                </button>
              </div>
            </div>
          </div>

          {statusFeedback && (
            <div className="text-xs text-emerald-200 bg-emerald-950/40 border border-emerald-500/40 rounded px-3 py-2">
              {statusFeedback}
            </div>
          )}
        </section>

        {/* Sub-Tab 1: 15-Field Unified Sensor Registry */}
        {subTab === 'sensors' && (
          <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
            <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              Registro Unificado de Sensores (Contrato de 15 Metadatos Obligatorios)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {sensors.map((s) => (
                <article
                  key={s.id}
                  className="bg-[#06090F] border border-[#1B2538] rounded-md p-3.5 flex flex-col gap-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-[#1B2538] pb-2">
                    <div>
                      <div className="font-semibold text-slate-100">{s.name}</div>
                      <div className="text-[11px] font-mono-tabular text-slate-400">
                        ID: {s.id} · {s.manufacturer} · {s.model}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular shrink-0 ${
                        s.connectionState === 'connected'
                          ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                          : s.connectionState === 'permission_required'
                          ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                          : 'bg-slate-800/60 border-slate-700 text-slate-300'
                      }`}
                    >
                      {s.connectionState}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                    <div>
                      <dt className="text-slate-400">Tipo / Plataforma</dt>
                      <dd className="font-mono-tabular text-slate-200">
                        {s.type} · {s.platform}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Muestreo / Unidad</dt>
                      <dd className="font-mono-tabular text-cyan-300">
                        {s.sampleRateHz !== null ? `${s.sampleRateHz} Hz` : 'Bajo demanda'} · {s.unit}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Resolución conocida</dt>
                      <dd className="text-slate-200">{s.resolution}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Precisión fabricante</dt>
                      <dd className="text-slate-200">{s.manufacturerAccuracy}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Calibración / Disp.</dt>
                      <dd className="font-mono-tabular text-slate-300">
                        {s.calibrationState} · {s.availability}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Última lectura</dt>
                      <dd className="font-mono-tabular text-slate-300">
                        {s.lastReadingAt
                          ? new Date(s.lastReadingAt).toLocaleTimeString()
                          : 'Sin lectura'}
                      </dd>
                    </div>
                  </dl>

                  <div className="text-[11px] text-slate-300 border-t border-[#1B2538]/70 pt-1.5">
                    <span className="text-slate-400">Adquisición:</span> {s.acquisitionMethod}
                  </div>
                  <div className="text-[11px] text-amber-200/85">
                    <span className="text-slate-400">Limitaciones:</span> {s.limitations}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Sub-Tab 2: Persistent Experiment Database & Export Engine */}
        {subTab === 'experiments' && (
          <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2538] pb-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <Database className="w-4 h-4 text-emerald-400" />
                  Base de Datos Local (IndexedDB) y Motor de Reportes Científicos
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Reconstrucciones 3D, capturas ópticas con histograma, snapshots RF y matriz de auditoría.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportReport('json')}
                  className="px-3 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Exportar JSON
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportReport('csv')}
                  className="px-3 py-1.5 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-slate-200 text-xs font-medium flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-cyan-400" />
                  CSV Sensores + RF
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportReport('md')}
                  className="px-3 py-1.5 rounded bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-slate-200 text-xs font-medium flex items-center gap-1.5"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
                  Informe Markdown
                </button>
                {driveConnected && onUploadReportToDrive && (
                  <button
                    type="button"
                    onClick={() => void handleExportReport('json', true)}
                    className="px-3 py-1.5 rounded bg-emerald-500/20 border border-emerald-400 text-emerald-200 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    Subir JSON a Drive
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col gap-2">
                <div className="text-xs font-semibold text-cyan-300">
                  Escaneos Espaciales ({experiments.spatialScans.length})
                </div>
                {experiments.spatialScans.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    Guarda un escaneo desde "LiDAR + Fotos + Aérea" en Gemelo 3D.
                  </p>
                ) : (
                  experiments.spatialScans.slice(0, 6).map((sc) => (
                    <div key={sc.id} className="border-t border-[#1B2538] pt-1.5 text-[11px]">
                      <div className="font-medium text-slate-200">{sc.label}</div>
                      <div className="font-mono-tabular text-slate-400">
                        {sc.pointCount} pts · {sc.estimatedFloorAreaM2.toFixed(1)} m² · {sc.depthSource}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col gap-2">
                <div className="text-xs font-semibold text-amber-300">
                  Capturas Ópticas / Térmicas ({experiments.opticalCaptures.length})
                </div>
                {experiments.opticalCaptures.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    Usa "Captura A" o "Captura B" en Visor Óptico para archivar fotogramas.
                  </p>
                ) : (
                  experiments.opticalCaptures.slice(0, 6).map((cap) => (
                    <div key={cap.id} className="border-t border-[#1B2538] pt-1.5 text-[11px]">
                      <div className="font-medium text-slate-200">{cap.label}</div>
                      <div className="font-mono-tabular text-slate-400">
                        {cap.lensMode} · {cap.width}×{cap.height} ·{' '}
                        {cap.isRadiometricThermal ? 'Radiométrica °C' : 'Filtro Digital'}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col gap-2">
                <div className="text-xs font-semibold text-emerald-300">
                  Snapshots RF por Ubicación ({experiments.rfSnapshots.length})
                </div>
                {experiments.rfSnapshots.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    Guarda puntos desde "Comparación RF entre Ubicaciones" en Espectro RF.
                  </p>
                ) : (
                  experiments.rfSnapshots.slice(0, 6).map((rf) => (
                    <div key={rf.id} className="border-t border-[#1B2538] pt-1.5 text-[11px]">
                      <div className="font-medium text-slate-200">{rf.locationLabel}</div>
                      <div className="font-mono-tabular text-slate-400">
                        {rf.emitterCount} emisores ·{' '}
                        {rf.meanRssiDbm !== null ? `Media ${rf.meanRssiDbm} dBm` : 'Sin RSSI'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        )}

        {/* Sub-Tab 3: Technical Audit Inventory & 9-Layer Modular Architecture */}
        {subTab === 'audit' && (
          <div className="flex flex-col gap-4">
            {/* Architecture Layers A–I */}
            <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
              <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Layers className="w-4 h-4 text-cyan-400" />
                Arquitectura Modular (Capas A–I)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {ARCHITECTURE_LAYERS.map((layer) => (
                  <div
                    key={layer.id}
                    className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col gap-1"
                  >
                    <div className="font-semibold text-cyan-300">
                      Capa {layer.code}: {layer.title}
                    </div>
                    <div className="text-[11px] text-slate-300">{layer.responsibility}</div>
                    <div className="text-[10px] font-mono-tabular text-slate-400 mt-1">
                      {layer.keyFiles.join(' · ')}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Technical Inventory Matrix */}
            <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  Inventario Técnico Honesto y Matriz de Capacidades (Fase 1)
                </h2>
                <div className="flex flex-wrap items-center gap-1 bg-[#06090F] p-1 rounded border border-[#1B2538] text-[11px]">
                  {(
                    [
                      ['all', `Todos (${TECHNICAL_AUDIT_INVENTORY.length})`],
                      ['funcional', `Funcional (${auditCounts.funcional})`],
                      ['experimental', `Experimental (${auditCounts.experimental})`],
                      ['requiere_hardware', `Requiere HW (${auditCounts.requiere_hardware})`],
                      ['generador_proyecto', `Generador (${auditCounts.generador_proyecto})`],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setAuditFilter(k)}
                      className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap ${
                        auditFilter === k
                          ? 'bg-cyan-500/20 text-cyan-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1B2538] text-slate-400 text-[11px]">
                      <th className="py-2 pr-3">Módulo / Ruta</th>
                      <th className="py-2 px-3">Estado Real</th>
                      <th className="py-2 px-3">Plataformas</th>
                      <th className="py-2 px-3">Entradas Reales / Sensores</th>
                      <th className="py-2 pl-3">Hallazgos y Limitaciones Documentadas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1B2538]/70">
                    {filteredAudit.map((row) => (
                      <tr key={row.id} className="align-top">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-100">{row.moduleName}</div>
                          <div className="text-[10px] font-mono-tabular text-slate-400">
                            {row.filePath} · {row.layer}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono-tabular whitespace-nowrap ${statusBadgeClass(
                              row.status
                            )}`}
                          >
                            {statusBadgeLabel(row.status)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-300">
                          <div>Android: {row.platformSupport.android}</div>
                          <div>macOS: {row.platformSupport.macos}</div>
                          <div>Web: {row.platformSupport.web}</div>
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-300">
                          {row.realInputs}
                        </td>
                        <td className="py-2.5 pl-3 text-[11px] text-slate-400">
                          {row.limitationsAndFindings}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
