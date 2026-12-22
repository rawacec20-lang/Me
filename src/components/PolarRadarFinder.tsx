import { useEffect, useRef } from 'react';
import { distance3D } from '../engine/trilateration';
import type { HumanTarget, RfEmitter, SpatialWorldState } from '../engine/types';
import type { SpatialSelection } from './SpatialTwinCanvas';

interface PolarRadarFinderProps {
  worldRef: React.MutableRefObject<SpatialWorldState>;
  selected: SpatialSelection | null;
  onSelect: (sel: SpatialSelection | null) => void;
  rangeMeters: number;
  onChangeRange: (r: number) => void;
}

export function PolarRadarFinder({
  worldRef,
  selected,
  onSelect,
  rangeMeters,
  onChangeRange,
}: PolarRadarFinderProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const selectedRef = useRef(selected);
  const rangeRef = useRef(rangeMeters);
  selectedRef.current = selected;
  rangeRef.current = rangeMeters;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let active = true;

    const draw = () => {
      if (!active) return;
      const parent = canvas.parentElement;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rawW = parent?.clientWidth ?? 440;
      const rawH = parent?.clientHeight ?? 440;
      const size = Math.max(280, Math.min(rawW, rawH, 480));
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
        canvas.style.width = `${size}px`;
        canvas.style.height = `${size}px`;
      }

      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const maxR = Math.min(cx, cy) - 22 * dpr;
      const world = worldRef.current;
      const maxMeters = rangeRef.current;

      ctx.clearRect(0, 0, w, h);

      // Background disc
      ctx.fillStyle = '#070C16';
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();

      // Concentric range rings
      ctx.strokeStyle = 'rgba(30, 58, 95, 0.75)';
      ctx.lineWidth = 1 * dpr;
      const rings = 4;
      for (let i = 1; i <= rings; i++) {
        const rr = (maxR * i) / rings;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
        ctx.font = `${10 * dpr}px "JetBrains Mono", monospace`;
        const metersLabel = `${((maxMeters * i) / rings).toFixed(1)}m`;
        ctx.fillText(metersLabel, cx + 4 * dpr, cy - rr + 12 * dpr);
      }

      // Crosshairs & cardinal azimuth ticks
      ctx.strokeStyle = 'rgba(30, 58, 95, 0.55)';
      ctx.beginPath();
      ctx.moveTo(cx - maxR, cy);
      ctx.lineTo(cx + maxR, cy);
      ctx.moveTo(cx, cy - maxR);
      ctx.lineTo(cx, cy + maxR);
      ctx.stroke();

      // Rotating sonar sweep wedge
      const sweepAngle = ((world.elapsed * 1.35) % (Math.PI * 2)) - Math.PI / 2;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, maxR, sweepAngle - 0.45, sweepAngle);
      ctx.closePath();
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR);
      grad.addColorStop(0, 'rgba(6, 182, 212, 0.25)');
      grad.addColorStop(1, 'rgba(6, 182, 212, 0.04)');
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.85)';
      ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(
        cx + Math.cos(sweepAngle) * maxR,
        cy + Math.sin(sweepAngle) * maxR
      );
      ctx.stroke();
      ctx.restore();

      const rig = world.sensorRigPos;
      const yawRad = (world.sensorRigYawDeg * Math.PI) / 180;

      const projectPolar = (tx: number, tz: number) => {
        const dx = tx - rig.x;
        const dz = tz - rig.z;
        // Rotate relative to rig forward yaw
        const rx = dx * Math.cos(-yawRad) - dz * Math.sin(-yawRad);
        const rz = dx * Math.sin(-yawRad) + dz * Math.cos(-yawRad);
        const dist = Math.hypot(rx, rz);
        const norm = Math.min(0.95, dist / maxMeters);
        const angle = Math.atan2(rz, rx);
        return {
          px: cx + Math.cos(angle) * norm * maxR,
          py: cy + Math.sin(angle) * norm * maxR,
          dist,
        };
      };

      const placedLabels: Array<{ x: number; y: number }> = [];
      const resolveLabelOffset = (px: number, py: number, baseDy: number) => {
        let lx = px + 8 * dpr;
        let ly = py + baseDy * dpr;
        for (let attempt = 0; attempt < 5; attempt++) {
          const overlaps = placedLabels.some(
            (p) => Math.abs(p.x - lx) < 76 * dpr && Math.abs(p.y - ly) < 13 * dpr
          );
          if (!overlaps) break;
          ly += 13 * dpr;
        }
        lx = Math.min(w - 92 * dpr, Math.max(8 * dpr, lx));
        ly = Math.min(h - 12 * dpr, Math.max(14 * dpr, ly));
        placedLabels.push({ x: lx, y: ly });
        return { lx, ly };
      };

      // Draw Humans (emerald circles)
      for (const hum of world.humans) {
        const { px, py } = projectPolar(hum.position.x, hum.position.z);
        const isSel =
          selectedRef.current?.kind === 'human' &&
          selectedRef.current.id === hum.id;

        ctx.fillStyle = hum.behindWall ? '#10B981' : '#22D3EE';
        ctx.beginPath();
        ctx.arc(px, py, 5.5 * dpr, 0, Math.PI * 2);
        ctx.fill();

        if (isSel) {
          ctx.strokeStyle = '#FBBF24';
          ctx.lineWidth = 2 * dpr;
          ctx.beginPath();
          ctx.arc(px, py, 10 * dpr, 0, Math.PI * 2);
          ctx.stroke();
        }

        const { lx, ly } = resolveLabelOffset(px, py, 4);
        ctx.fillStyle = '#E2E8F0';
        ctx.font = `${10 * dpr}px "JetBrains Mono", monospace`;
        ctx.fillText(hum.label, lx, ly);
      }

      // Draw Emitters
      for (const em of world.emitters) {
        const { px, py } = projectPolar(
          em.estimatedPosition.x,
          em.estimatedPosition.z
        );
        const isSel =
          selectedRef.current?.kind === 'emitter' &&
          selectedRef.current.id === em.id;
        const color =
          em.status === 'lost'
            ? '#64748B'
            : em.kind === 'wifi_video_tx' || em.kind === 'infrared_led'
            ? '#EF4444'
            : em.kind === 'emf_source'
            ? '#F59E0B'
            : '#38BDF8';

        ctx.strokeStyle = color;
        ctx.lineWidth = 2 * dpr;
        ctx.strokeRect(px - 4.5 * dpr, py - 4.5 * dpr, 9 * dpr, 9 * dpr);

        if (isSel) {
          ctx.strokeStyle = '#FBBF24';
          ctx.beginPath();
          ctx.arc(px, py, 11 * dpr, 0, Math.PI * 2);
          ctx.stroke();
        }

        const { lx, ly } = resolveLabelOffset(px, py, -4);
        ctx.fillStyle = color;
        ctx.font = `${9.5 * dpr}px "JetBrains Mono", monospace`;
        ctx.fillText(
          `${em.name.split(' ')[0]} · ${em.estimatedPosition.y.toFixed(1)}m`,
          lx,
          ly
        );
      }

      // Rig Center Dot
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(cx, cy, 4 * dpr, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [worldRef]);

  const world = worldRef.current;
  const targets: Array<
    | { kind: 'human'; item: HumanTarget; dist: number }
    | { kind: 'emitter'; item: RfEmitter; dist: number }
  > = [
    ...world.humans.map((h) => ({
      kind: 'human' as const,
      item: h,
      dist: distance3D(world.sensorRigPos, h.position),
    })),
    ...world.emitters.map((e) => ({
      kind: 'emitter' as const,
      item: e,
      dist: distance3D(world.sensorRigPos, e.estimatedPosition),
    })),
  ].sort((a, b) => a.dist - b.dist);

  return (
    <div
      data-testid="polar-radar-view"
      className="w-full h-full flex flex-col lg:flex-row items-center justify-center gap-6 p-4 sm:p-6 bg-[#06090F] overflow-y-auto"
    >
      <div className="flex flex-col items-center justify-center shrink-0">
        <div className="relative w-[300px] h-[300px] sm:w-[440px] sm:h-[440px] flex items-center justify-center">
          <canvas
            ref={canvasRef}
            className="rounded-full border border-cyan-500/30"
            aria-label="Radar polar direccional sin mapa 3D"
          />
        </div>
        <div className="mt-4 flex items-center gap-2">
          <span className="text-xs text-slate-400">Alcance Radar:</span>
          {[8, 14, 20].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => onChangeRange(r)}
              className={`px-3 py-1.5 text-xs font-mono-tabular rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                rangeMeters === r
                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                  : 'bg-[#0D131F] border-[#1B2538] text-slate-300 hover:border-slate-500'
              }`}
            >
              {r} m
            </button>
          ))}
        </div>
      </div>

      <div className="w-full max-w-md bg-[#0D131F] border border-[#1B2538] rounded-lg p-4 flex flex-col gap-3 max-h-[460px]">
        <div className="flex items-center justify-between border-b border-[#1B2538] pb-2">
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Localizador Vectorial por Proximidad
          </h3>
          <span className="text-xs font-mono-tabular text-cyan-300">
            Sin Mapa 3D
          </span>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-[#1B2538]">
          {targets.length === 0 ? (
            <div className="py-10 px-3 text-center text-xs text-slate-400 leading-relaxed">
              Sin señales ni objetivos reales detectados aún. Activa el Micrófono Sonar, la Cámara Física, escanea BLE o conecta otro dispositivo a la misma Sala Mesh.
            </div>
          ) : (
            targets.map((entry) => {
              const isSel =
                selected?.kind === entry.kind && selected.id === entry.item.id;
              if (entry.kind === 'human') {
                const h = entry.item;
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => onSelect({ kind: 'human', id: h.id })}
                    className={`w-full text-left py-2.5 px-2 flex items-center justify-between gap-3 transition-colors ${
                      isSel ? 'bg-cyan-500/10' : 'hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-emerald-300 truncate">
                        {h.label}
                      </div>
                      <div className="text-xs text-slate-400">
                        {h.roomName} · Alt.{' '}
                        <span className="font-mono-tabular">{h.heightMeters.toFixed(2)}m</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono-tabular text-slate-100">
                        {entry.dist.toFixed(2)} m
                      </div>
                      <div className="text-xs font-mono-tabular text-emerald-400">
                        {h.confidence}% conf.
                      </div>
                    </div>
                  </button>
                );
              }
              const em = entry.item;
              const strengthPct = em.rawRssiMeasured
                ? Math.max(5, Math.min(100, Math.round(((em.rssiDbm + 98) / 70) * 100)))
                : em.irIntensity > 0
                ? Math.min(100, em.irIntensity)
                : Math.min(100, Math.round(em.emfMicroTesla));
              const secondaryMetric = em.rawRssiMeasured
                ? `${em.rssiDbm.toFixed(0)} dBm`
                : em.kind === 'infrared_led'
                ? `IR ${em.irIntensity}%`
                : em.emfMicroTesla > 0
                ? `${em.emfMicroTesla.toFixed(1)} μT`
                : 'RSSI N/D';
              return (
                <button
                  key={em.id}
                  type="button"
                  onClick={() => onSelect({ kind: 'emitter', id: em.id })}
                  className={`w-full text-left py-2.5 px-2 flex items-center justify-between gap-3 transition-colors ${
                    isSel ? 'bg-cyan-500/10' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-100 truncate">
                      {em.name}
                    </div>
                    <div className="text-xs text-slate-400">
                      {em.frequencyLabel} · Y:{' '}
                      <span className="font-mono-tabular">
                        {em.estimatedPosition.y.toFixed(2)}m
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${
                          em.isHiddenRisk ? 'bg-rose-500' : 'bg-cyan-400'
                        }`}
                        style={{ width: `${strengthPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-mono-tabular text-slate-100">
                      {entry.dist.toFixed(2)} m
                    </div>
                    <div className="text-xs font-mono-tabular text-amber-300">
                      {secondaryMetric}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
