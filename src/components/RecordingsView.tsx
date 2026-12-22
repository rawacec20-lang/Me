import { useState } from 'react';
import { CloudUpload, Download, ExternalLink, Film, ShieldAlert, Trash2 } from 'lucide-react';
import type { RecordedClip, TelemetryEvent } from '../engine/types';
import type { DriveFileItem } from '../utils/googleDriveAuth';

interface RecordingsViewProps {
  clips: RecordedClip[];
  events: TelemetryEvent[];
  onDeleteClip: (id: string) => void;
  onClearEvents: () => void;
  driveConnected: boolean;
  onOpenSettingsForDrive: () => void;
  onUploadClipToDrive: (clip: RecordedClip) => Promise<DriveFileItem | null>;
}

export function RecordingsView({
  clips,
  events,
  onDeleteClip,
  onClearEvents,
  driveConnected,
  onOpenSettingsForDrive,
  onUploadClipToDrive,
}: RecordingsViewProps) {
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [uploadedLinks, setUploadedLinks] = useState<Record<string, string>>({});
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleSaveClipToDrive = async (clip: RecordedClip) => {
    if (!driveConnected) {
      onOpenSettingsForDrive();
      return;
    }
    setUploadingId(clip.id);
    setUploadError(null);
    try {
      const res = await onUploadClipToDrive(clip);
      if (res?.webViewLink) {
        setUploadedLinks((prev) => ({ ...prev, [clip.id]: res.webViewLink! }));
      } else if (res) {
        setUploadedLinks((prev) => ({ ...prev, [clip.id]: '#saved' }));
      }
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Error al subir grabación a Drive.'
      );
    } finally {
      setUploadingId(null);
    }
  };

  return (
    <div
      data-testid="recordings-view"
      className="w-full h-full overflow-y-auto bg-[#06090F] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 cols: Recorded Clips */}
        <section className="lg:col-span-7 bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-[#1B2538] pb-3">
            <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
              <Film className="w-4 h-4 text-cyan-400" />
              Grabaciones Modales y por Eventos
            </h2>
            <span className="text-xs font-mono-tabular text-slate-400">
              {clips.length} clips
            </span>
          </div>

          {uploadError && (
            <div className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded px-3 py-2">
              {uploadError}
            </div>
          )}

          {clips.length === 0 ? (
            <div className="py-12 text-center flex flex-col items-center gap-2">
              <Film className="w-8 h-8 text-slate-600" />
              <p className="text-sm text-slate-300">
                Aún no hay grabaciones guardadas.
              </p>
              <p className="text-xs text-slate-400 max-w-sm">
                Abre el Visor Óptico para grabar manualmente en cualquier filtro (Baja Luz, Visión Nocturna, Detector IR) o activa Auto-Grabar Eventos.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {clips.map((clip) => {
                const driveLink = uploadedLinks[clip.id];
                return (
                  <div
                    key={clip.id}
                    className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-100">
                          {clip.title}
                        </div>
                        <div className="text-xs text-slate-400 font-mono-tabular mt-0.5">
                          {new Date(clip.createdAt).toLocaleTimeString()} ·{' '}
                          {clip.durationSec}s · {(clip.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                          {clip.summary}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {driveLink && driveLink !== '#saved' ? (
                          <a
                            href={driveLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1.5 rounded bg-emerald-500/20 border border-emerald-400 text-emerald-200 text-xs font-medium flex items-center gap-1 whitespace-nowrap"
                          >
                            En Drive
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled={uploadingId === clip.id}
                            onClick={() => void handleSaveClipToDrive(clip)}
                            className="px-2.5 py-1.5 rounded bg-[#0D131F] border border-[#1B2538] hover:border-emerald-400 text-emerald-300 text-xs font-medium flex items-center gap-1 whitespace-nowrap"
                          >
                            <CloudUpload className="w-3.5 h-3.5" />
                            {uploadingId === clip.id
                              ? 'Subiendo...'
                              : driveConnected
                              ? 'Guardar en Drive'
                              : 'Conectar Drive'}
                          </button>
                        )}
                        <a
                          href={clip.url}
                          download={`${clip.id}.${
                            clip.mimeType?.includes('mp4') ? 'mp4' : 'webm'
                          }`}
                          className="px-2.5 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-slate-950 text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Descargar
                        </a>
                        <button
                          type="button"
                          onClick={() => onDeleteClip(clip.id)}
                          aria-label={`Eliminar ${clip.title}`}
                          className="p-1.5 rounded border border-[#1B2538] hover:border-rose-500 text-slate-400 hover:text-rose-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <video
                      src={clip.url}
                      controls
                      playsInline
                      className="w-full max-h-60 rounded border border-[#1B2538] bg-black"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right 5 cols: Chronological Telemetry Event Log */}
        <section className="lg:col-span-5 bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-[#1B2538] pb-3">
            <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              Bitácora de Detecciones
            </h2>
            {events.length > 0 && (
              <button
                type="button"
                onClick={onClearEvents}
                className="text-xs text-slate-400 hover:text-slate-200 transition-colors"
              >
                Limpiar registro
              </button>
            )}
          </div>

          {events.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              Sin anomalías críticas registradas todavía.
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-[#1B2538] max-h-[540px] overflow-y-auto">
              {events.map((ev) => (
                <div key={ev.id} className="py-3 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-semibold ${
                        ev.severity === 'critical'
                          ? 'text-rose-400'
                          : ev.severity === 'warning'
                          ? 'text-amber-300'
                          : 'text-cyan-300'
                      }`}
                    >
                      {ev.title}
                    </span>
                    <span className="text-[11px] font-mono-tabular text-slate-500 shrink-0">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300">{ev.detail}</p>
                  {ev.position && (
                    <div className="text-[11px] font-mono-tabular text-slate-400">
                      Coordenadas: X {ev.position.x.toFixed(2)}m · Alt{' '}
                      {ev.position.y.toFixed(2)}m · Z {ev.position.z.toFixed(2)}m
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
