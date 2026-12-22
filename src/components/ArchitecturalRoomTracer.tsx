import { useMemo, useRef, useState } from 'react';
import {
  Compass,
  Grid,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  buildRoomPolygonVertices,
  computePolygonMetrics,
  ROOM_SHAPES,
  type RoomShapeKind,
} from '../engine/sceneStore';

export interface ArchitecturalCorner {
  x: number;
  z: number;
}

interface ArchitecturalRoomTracerProps {
  corners: ArchitecturalCorner[];
  onChangeCorners: (next: ArchitecturalCorner[]) => void;
  heightM: number;
  spanMeters?: number;
  aerialUnderlayUrl?: string;
  closed: boolean;
  onChangeClosed: (closed: boolean) => void;
  onLoadPresetShape?: (shape: RoomShapeKind) => void;
  onAddCornerToCamera?: () => void;
}

const SNAP_OPTIONS = [
  { label: '0.25m', value: 0.25 },
  { label: '0.5m', value: 0.5 },
  { label: '1.0m', value: 1.0 },
  { label: 'Libre', value: 0 },
];

const VIEWBOX_SIZE = 560;
const PAD = 38;

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function snapValue(v: number, step: number): number {
  if (step <= 0) return round2(v);
  return round2(Math.round(v / step) * step);
}

function computeCornerAngleDeg(
  prev: ArchitecturalCorner,
  curr: ArchitecturalCorner,
  next: ArchitecturalCorner
): number {
  const ax = prev.x - curr.x;
  const az = prev.z - curr.z;
  const bx = next.x - curr.x;
  const bz = next.z - curr.z;
  const magA = Math.hypot(ax, az);
  const magB = Math.hypot(bx, bz);
  if (magA < 0.05 || magB < 0.05) return 0;
  const cos = Math.max(-1, Math.min(1, (ax * bx + az * bz) / (magA * magB)));
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}

export function ArchitecturalRoomTracer({
  corners,
  onChangeCorners,
  heightM,
  spanMeters = 14,
  aerialUnderlayUrl,
  closed,
  onChangeClosed,
  onLoadPresetShape,
}: ArchitecturalRoomTracerProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [snapStep, setSnapStep] = useState<number>(0.5);
  const [orthoLock, setOrthoLock] = useState<boolean>(true);
  const [showUnderlay, setShowUnderlay] = useState<boolean>(Boolean(aerialUnderlayUrl));
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [hoverWorld, setHoverWorld] = useState<ArchitecturalCorner | null>(null);

  // Laser/tape measurement side entry
  const [segLenInput, setSegLenInput] = useState<string>('4.0');
  const [segAngleDeg, setSegAngleDeg] = useState<number>(90);

  const halfSpan = Math.max(4, Math.min(24, spanMeters / 2));
  const innerSize = VIEWBOX_SIZE - PAD * 2;
  const scale = innerSize / (halfSpan * 2);

  const worldToSvg = (wx: number, wz: number) => ({
    sx: PAD + (wx + halfSpan) * scale,
    sy: PAD + (wz + halfSpan) * scale,
  });

  const svgToWorldRaw = (clientX: number, clientY: number): ArchitecturalCorner | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const sx = ((clientX - rect.left) / rect.width) * VIEWBOX_SIZE;
    const sy = ((clientY - rect.top) / rect.height) * VIEWBOX_SIZE;
    const wx = (sx - PAD) / scale - halfSpan;
    const wz = (sy - PAD) / scale - halfSpan;
    return {
      x: Math.max(-halfSpan, Math.min(halfSpan, wx)),
      z: Math.max(-halfSpan, Math.min(halfSpan, wz)),
    };
  };

  const applyDraftConstraints = (
    raw: ArchitecturalCorner,
    anchor: ArchitecturalCorner | undefined
  ): ArchitecturalCorner => {
    let x = snapValue(raw.x, snapStep);
    let z = snapValue(raw.z, snapStep);
    if (orthoLock && anchor) {
      const dx = Math.abs(x - anchor.x);
      const dz = Math.abs(z - anchor.z);
      if (dx >= dz) {
        z = anchor.z;
      } else {
        x = anchor.x;
      }
    }
    return { x: round2(x), z: round2(z) };
  };

  const metrics = useMemo(() => {
    if (corners.length < 3) {
      let openPerim = 0;
      for (let i = 1; i < corners.length; i++) {
        openPerim += Math.hypot(
          corners[i].x - corners[i - 1].x,
          corners[i].z - corners[i - 1].z
        );
      }
      return {
        areaM2: 0,
        volumeM3: 0,
        perimeterM: round2(openPerim),
        centroid: { x: 0, z: 0 },
      };
    }
    return computePolygonMetrics(corners, heightM);
  }, [corners, heightM]);

  const handlePointerDownSvg = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx !== null) return;
    const raw = svgToWorldRaw(e.clientX, e.clientY);
    if (!raw) return;

    // Check if user clicked on an existing vertex to drag it
    const hitIdx = corners.findIndex(
      (c) => Math.hypot(c.x - raw.x, c.z - raw.z) <= Math.max(0.45, halfSpan * 0.065)
    );
    if (hitIdx !== -1) {
      // Closing the loop by clicking E1 when >= 3 corners exist
      if (hitIdx === 0 && corners.length >= 3 && !closed) {
        onChangeClosed(true);
        return;
      }
      setDragIdx(hitIdx);
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      return;
    }

    if (closed) return;

    const anchor = corners.length > 0 ? corners[corners.length - 1] : undefined;
    const nextPt = applyDraftConstraints(raw, anchor);
    if (
      anchor &&
      Math.hypot(nextPt.x - anchor.x, nextPt.z - anchor.z) < 0.15
    ) {
      return;
    }
    onChangeCorners([...corners, nextPt]);
  };

  const handlePointerMoveSvg = (e: React.PointerEvent<SVGSVGElement>) => {
    const raw = svgToWorldRaw(e.clientX, e.clientY);
    if (!raw) return;
    if (dragIdx !== null) {
      const snapped = {
        x: snapValue(raw.x, snapStep),
        z: snapValue(raw.z, snapStep),
      };
      onChangeCorners(corners.map((c, idx) => (idx === dragIdx ? snapped : c)));
      setHoverWorld(snapped);
      return;
    }
    const anchor = !closed && corners.length > 0 ? corners[corners.length - 1] : undefined;
    setHoverWorld(applyDraftConstraints(raw, anchor));
  };

  const handlePointerUpSvg = () => {
    setDragIdx(null);
  };

  const handleAddMeasuredSegment = () => {
    const len = parseFloat(segLenInput);
    if (!Number.isFinite(len) || len < 0.3 || len > 40) return;
    const rad = (segAngleDeg * Math.PI) / 180;
    const base =
      corners.length > 0
        ? corners[corners.length - 1]
        : { x: round2(-len * 0.5), z: 0 };
    const nextPt: ArchitecturalCorner = {
      x: round2(base.x + Math.sin(rad) * len),
      z: round2(base.z - Math.cos(rad) * len),
    };
    const seed = corners.length === 0 ? [base, nextPt] : [...corners, nextPt];
    onChangeCorners(seed);
    if (closed) onChangeClosed(false);
  };

  const handleApplyPreset = (shape: RoomShapeKind) => {
    if (onLoadPresetShape) {
      onLoadPresetShape(shape);
      return;
    }
    const verts = buildRoomPolygonVertices({
      name: 'Cuarto',
      shape,
      widthM: 6,
      depthM: 5,
      heightM,
      wingWidthM: 3,
      wingDepthM: 2.6,
      material: 'concrete',
    });
    onChangeCorners(verts);
    onChangeClosed(true);
  };

  const gridStepM = halfSpan <= 8 ? 1 : 2;
  const gridLines: number[] = [];
  for (let g = -Math.ceil(halfSpan); g <= Math.ceil(halfSpan); g += gridStepM) {
    if (g >= -halfSpan && g <= halfSpan) gridLines.push(g);
  }

  const polygonPointsAttr = corners
    .map((c) => {
      const { sx, sy } = worldToSvg(c.x, c.z);
      return `${sx},${sy}`;
    })
    .join(' ');

  const edges: Array<{ a: ArchitecturalCorner; b: ArchitecturalCorner; isClosing: boolean }> = [];
  for (let i = 0; i < corners.length - 1; i++) {
    edges.push({ a: corners[i], b: corners[i + 1], isClosing: false });
  }
  if (closed && corners.length >= 3) {
    edges.push({ a: corners[corners.length - 1], b: corners[0], isClosing: true });
  }

  return (
    <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-3 flex flex-col gap-3">
      {/* Toolbar: Snap, Ortho 90°, Presets, Aerial Underlay */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-cyan-300 font-semibold flex items-center gap-1 mr-1">
            <Grid className="w-3.5 h-3.5" />
            Trazo Arquitectónico:
          </span>
          {SNAP_OPTIONS.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => setSnapStep(opt.value)}
              className={`px-2 py-0.5 rounded border font-mono-tabular ${
                snapStep === opt.value
                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                  : 'bg-[#0B101B] border-[#1B2538] text-slate-400 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setOrthoLock((v) => !v)}
            className={`px-2 py-0.5 rounded border font-semibold ${
              orthoLock
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                : 'bg-[#0B101B] border-[#1B2538] text-slate-400'
            }`}
          >
            {orthoLock ? 'Orto 90° ON' : 'Ángulo Libre'}
          </button>
          {aerialUnderlayUrl && (
            <button
              type="button"
              onClick={() => setShowUnderlay((v) => !v)}
              className={`px-2 py-0.5 rounded border ${
                showUnderlay
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'bg-[#0B101B] border-[#1B2538] text-slate-400'
              }`}
            >
              Calcar Toma Aérea
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={corners.length === 0}
            onClick={() => {
              if (closed) {
                onChangeClosed(false);
              } else {
                onChangeCorners(corners.slice(0, -1));
              }
            }}
            className="px-2 py-1 rounded bg-[#0B101B] border border-[#1B2538] hover:border-amber-400 disabled:opacity-40 text-slate-200 flex items-center gap-1"
          >
            <Undo2 className="w-3 h-3" />
            Deshacer
          </button>
          <button
            type="button"
            disabled={corners.length < 3 || closed}
            onClick={() => onChangeClosed(true)}
            className="px-2 py-1 rounded bg-emerald-500/20 border border-emerald-400/70 disabled:opacity-40 text-emerald-200 font-semibold"
          >
            Cerrar Cuarto
          </button>
          <button
            type="button"
            disabled={corners.length === 0}
            onClick={() => {
              onChangeCorners([]);
              onChangeClosed(false);
            }}
            className="px-2 py-1 rounded bg-[#0B101B] border border-[#1B2538] hover:border-rose-400 disabled:opacity-40 text-rose-300 flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            Limpiar
          </button>
        </div>
      </div>

      {/* Quick Shape Templates onto Blueprint */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-400 mr-1">Cargar plantilla editable:</span>
        {ROOM_SHAPES.filter((s) => s.id !== 'polygon').map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => handleApplyPreset(s.id)}
            className="px-2 py-0.5 rounded bg-[#0B101B] border border-[#1B2538] hover:border-cyan-400 text-slate-300 hover:text-cyan-200"
          >
            {s.shortLabel}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Interactive Architectural SVG Drafting Sheet */}
        <div className="lg:col-span-8 flex flex-col gap-1.5">
          <div className="relative rounded-lg border border-[#1B2538] bg-[#04070D] overflow-hidden select-none">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
              onPointerDown={handlePointerDownSvg}
              onPointerMove={handlePointerMoveSvg}
              onPointerUp={handlePointerUpSvg}
              onPointerLeave={() => {
                setDragIdx(null);
                setHoverWorld(null);
              }}
              className="w-full h-auto max-h-[380px] touch-none cursor-crosshair block"
            >
              {/* Optional aerial underlay so user can trace room corners directly over photo */}
              {aerialUnderlayUrl && showUnderlay && (
                <image
                  href={aerialUnderlayUrl}
                  x={PAD}
                  y={PAD}
                  width={innerSize}
                  height={innerSize}
                  preserveAspectRatio="xMidYMid slice"
                  opacity={0.34}
                />
              )}

              {/* Drafting grid */}
              {gridLines.map((m) => {
                const { sx } = worldToSvg(m, 0);
                const { sy } = worldToSvg(0, m);
                const isAxis = m === 0;
                return (
                  <g key={m}>
                    <line
                      x1={sx}
                      y1={PAD}
                      x2={sx}
                      y2={VIEWBOX_SIZE - PAD}
                      stroke={isAxis ? '#1E3A5F' : '#101828'}
                      strokeWidth={isAxis ? 1.5 : 1}
                    />
                    <line
                      x1={PAD}
                      y1={sy}
                      x2={VIEWBOX_SIZE - PAD}
                      y2={sy}
                      stroke={isAxis ? '#1E3A5F' : '#101828'}
                      strokeWidth={isAxis ? 1.5 : 1}
                    />
                    {m % 2 === 0 && (
                      <>
                        <text
                          x={sx}
                          y={VIEWBOX_SIZE - 14}
                          fill="#475569"
                          fontSize="10"
                          textAnchor="middle"
                          fontFamily="monospace"
                        >
                          {m}m
                        </text>
                        <text
                          x={14}
                          y={sy + 3}
                          fill="#475569"
                          fontSize="10"
                          textAnchor="middle"
                          fontFamily="monospace"
                        >
                          {m}m
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

              {/* Compass N marker */}
              <text
                x={VIEWBOX_SIZE / 2}
                y={20}
                fill="#38BDF8"
                fontSize="11"
                fontWeight="bold"
                textAnchor="middle"
                fontFamily="monospace"
              >
                N (0°)
              </text>

              {/* Filled room polygon preview */}
              {corners.length >= 3 && (
                <polygon
                  points={polygonPointsAttr}
                  fill={closed ? 'rgba(6, 182, 212, 0.16)' : 'rgba(6, 182, 212, 0.08)'}
                  stroke={closed ? '#22D3EE' : 'none'}
                  strokeWidth={2}
                />
              )}

              {/* Wall segments & exact architectural length annotations */}
              {edges.map((ed, idx) => {
                const p1 = worldToSvg(ed.a.x, ed.a.z);
                const p2 = worldToSvg(ed.b.x, ed.b.z);
                const len = Math.hypot(ed.b.x - ed.a.x, ed.b.z - ed.a.z);
                const mx = (p1.sx + p2.sx) * 0.5;
                const my = (p1.sy + p2.sy) * 0.5;
                const ang = Math.atan2(p2.sy - p1.sy, p2.sx - p1.sx);
                let deg = (ang * 180) / Math.PI;
                if (deg > 90 || deg < -90) deg += 180;
                const nx = -Math.sin(ang) * 14;
                const ny = Math.cos(ang) * 14;

                return (
                  <g key={`edge-${idx}`}>
                    <line
                      x1={p1.sx}
                      y1={p1.sy}
                      x2={p2.sx}
                      y2={p2.sy}
                      stroke={ed.isClosing ? '#10B981' : '#38BDF8'}
                      strokeWidth={3}
                    />
                    <g transform={`translate(${mx + nx}, ${my + ny}) rotate(${deg})`}>
                      <rect
                        x={-26}
                        y={-9}
                        width={52}
                        height={16}
                        rx={3}
                        fill="#06090F"
                        stroke={ed.isClosing ? '#10B981' : '#0EA5E9'}
                        strokeWidth={0.8}
                      />
                      <text
                        x={0}
                        y={3}
                        fill="#E0F2FE"
                        fontSize="10"
                        fontWeight="bold"
                        textAnchor="middle"
                        fontFamily="monospace"
                      >
                        {len.toFixed(2)}m
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* Rubber-band drafting line from last corner to cursor */}
              {!closed && corners.length > 0 && hoverWorld && (
                (() => {
                  const last = corners[corners.length - 1];
                  const p1 = worldToSvg(last.x, last.z);
                  const p2 = worldToSvg(hoverWorld.x, hoverWorld.z);
                  const dist = Math.hypot(hoverWorld.x - last.x, hoverWorld.z - last.z);
                  return (
                    <g>
                      <line
                        x1={p1.sx}
                        y1={p1.sy}
                        x2={p2.sx}
                        y2={p2.sy}
                        stroke="#F59E0B"
                        strokeWidth={1.6}
                        strokeDasharray="5 4"
                      />
                      <circle cx={p2.sx} cy={p2.sy} r={4} fill="#F59E0B" opacity={0.85} />
                      <text
                        x={(p1.sx + p2.sx) * 0.5}
                        y={(p1.sy + p2.sy) * 0.5 - 8}
                        fill="#FCD34D"
                        fontSize="10"
                        fontWeight="bold"
                        textAnchor="middle"
                        fontFamily="monospace"
                      >
                        {dist.toFixed(2)}m
                      </text>
                    </g>
                  );
                })()
              )}

              {/* Area label inside closed room */}
              {corners.length >= 3 && metrics.areaM2 > 0 && (
                (() => {
                  const c = worldToSvg(metrics.centroid.x, metrics.centroid.z);
                  return (
                    <g>
                      <text
                        x={c.sx}
                        y={c.sy - 4}
                        fill="#ECFEFF"
                        fontSize="13"
                        fontWeight="bold"
                        textAnchor="middle"
                        fontFamily="monospace"
                      >
                        {metrics.areaM2.toFixed(2)} m²
                      </text>
                      <text
                        x={c.sx}
                        y={c.sy + 12}
                        fill="#67E8F9"
                        fontSize="10"
                        textAnchor="middle"
                        fontFamily="monospace"
                      >
                        {metrics.volumeM3.toFixed(1)} m³
                      </text>
                    </g>
                  );
                })()
              )}

              {/* Draggable corner nodes E1, E2, ... */}
              {corners.map((c, idx) => {
                const { sx, sy } = worldToSvg(c.x, c.z);
                const isFirst = idx === 0;
                const prev = corners[(idx - 1 + corners.length) % corners.length];
                const next = corners[(idx + 1) % corners.length];
                const showAngle = closed && corners.length >= 3;
                const deg = showAngle ? computeCornerAngleDeg(prev, c, next) : 0;

                return (
                  <g key={`corner-${idx}`}>
                    <circle
                      cx={sx}
                      cy={sy}
                      r={isFirst && !closed && corners.length >= 3 ? 9 : 7}
                      fill={isFirst ? '#10B981' : '#0284C7'}
                      stroke="#E0F2FE"
                      strokeWidth={2}
                      style={{ cursor: 'grab' }}
                    />
                    <text
                      x={sx}
                      y={sy - 12}
                      fill={isFirst ? '#6EE7B7' : '#BAE6FD'}
                      fontSize="10"
                      fontWeight="bold"
                      textAnchor="middle"
                      fontFamily="monospace"
                    >
                      E{idx + 1}
                    </text>
                    {showAngle && (
                      <text
                        x={sx}
                        y={sy + 20}
                        fill="#FDE68A"
                        fontSize="9"
                        textAnchor="middle"
                        fontFamily="monospace"
                      >
                        {deg}°
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          <p className="text-[11px] text-slate-400">
            Haz clic o toca en el plano para marcar cada esquina (<strong>E1, E2, E3...</strong>).
            Arrastra cualquier esquina para ajustarla. Haz clic en <strong className="text-emerald-300">E1</strong> para cerrar el cuarto.
          </p>
        </div>

        {/* Right Side: Laser/Tape Measurement Entry & Corner Table */}
        <div className="lg:col-span-4 flex flex-col gap-2.5 text-xs">
          {/* Metrics summary */}
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular">
            <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2 text-center">
              <div className="text-[9px] text-slate-400">ÁREA</div>
              <div className="text-cyan-300 font-bold">{metrics.areaM2} m²</div>
            </div>
            <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2 text-center">
              <div className="text-[9px] text-slate-400">PERÍMETRO</div>
              <div className="text-emerald-300 font-bold">{metrics.perimeterM} m</div>
            </div>
            <div className="bg-[#0B101B] border border-[#1B2538] rounded p-2 text-center">
              <div className="text-[9px] text-slate-400">VOLUMEN</div>
              <div className="text-amber-300 font-bold">{metrics.volumeM3} m³</div>
            </div>
          </div>

          {/* Tape / Laser Distometer exact side builder */}
          <div className="bg-[#0B101B] border border-[#1B2538] rounded-lg p-2.5 flex flex-col gap-2">
            <div className="text-[11px] font-semibold text-slate-200 flex items-center gap-1.5">
              <Compass className="w-3.5 h-3.5 text-cyan-400" />
              Medición Exacta (Cinta / Láser)
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                Largo del muro (m)
                <input
                  type="number"
                  min={0.3}
                  max={40}
                  step={0.1}
                  value={segLenInput}
                  onChange={(e) => setSegLenInput(e.target.value)}
                  className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1 text-xs text-slate-100 font-mono-tabular"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-400">
                Rumbo / Ángulo (°)
                <input
                  type="number"
                  min={0}
                  max={359}
                  step={5}
                  value={segAngleDeg}
                  onChange={(e) => setSegAngleDeg(Number(e.target.value))}
                  className="bg-[#06090F] border border-[#1B2538] rounded px-2 py-1 text-xs text-slate-100 font-mono-tabular"
                />
              </label>
            </div>
            <div className="grid grid-cols-4 gap-1 text-[10px] font-mono-tabular">
              {[
                { label: 'N 0°', deg: 0 },
                { label: 'E 90°', deg: 90 },
                { label: 'S 180°', deg: 180 },
                { label: 'O 270°', deg: 270 },
              ].map((dir) => (
                <button
                  key={dir.deg}
                  type="button"
                  onClick={() => setSegAngleDeg(dir.deg)}
                  className={`py-1 rounded border ${
                    segAngleDeg === dir.deg
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-bold'
                      : 'bg-[#06090F] border-[#1B2538] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {dir.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleAddMeasuredSegment}
              className="py-1.5 rounded bg-cyan-500/20 border border-cyan-400/70 hover:bg-cyan-500/30 text-cyan-200 font-semibold flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar Lado ({segLenInput || '0'} m → {segAngleDeg}°)
            </button>
          </div>

          {/* List of marked corners */}
          <div className="bg-[#0B101B] border border-[#1B2538] rounded-lg p-2 flex flex-col gap-1 max-h-44 overflow-y-auto">
            <div className="text-[10px] font-mono-tabular text-slate-400 flex justify-between px-1">
              <span>ESQUINAS ({corners.length})</span>
              <span>{closed ? 'POLÍGONO CERRADO' : 'ABIERTO'}</span>
            </div>
            {corners.length === 0 ? (
              <div className="text-[11px] text-slate-500 text-center py-3">
                Sin esquinas marcadas. Toca el plano o agrega un lado medido.
              </div>
            ) : (
              corners.map((c, idx) => {
                const prev = idx > 0 ? corners[idx - 1] : null;
                const segLen = prev ? Math.hypot(c.x - prev.x, c.z - prev.z) : null;
                return (
                  <div
                    key={`row-${idx}`}
                    className="flex items-center justify-between gap-2 px-1.5 py-1 rounded bg-[#06090F] border border-[#1B2538] font-mono-tabular text-[11px]"
                  >
                    <span className={idx === 0 ? 'text-emerald-300 font-bold' : 'text-cyan-300 font-bold'}>
                      E{idx + 1}
                    </span>
                    <span className="text-slate-300">
                      ({c.x.toFixed(1)}, {c.z.toFixed(1)})m
                    </span>
                    <span className="text-amber-300 text-[10px]">
                      {segLen !== null ? `${segLen.toFixed(2)}m` : 'inicio'}
                    </span>
                    <button
                      type="button"
                      aria-label={`Quitar esquina E${idx + 1}`}
                      onClick={() => {
                        const next = corners.filter((_, i) => i !== idx);
                        onChangeCorners(next);
                        if (next.length < 3) onChangeClosed(false);
                      }}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
