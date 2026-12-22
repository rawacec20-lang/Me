import type {
  HumanTarget,
  IrHotspot,
  RfEmitter,
  TelemetryEvent,
  TelemetryEventKind,
} from './types';

export interface EventDetectionContext {
  humans: HumanTarget[];
  emitters: RfEmitter[];
  irHotspots: IrHotspot[];
  previousLostIds: Set<string>;
  lastTriggerByKind: Record<string, number>;
  nowMs: number;
  cooldownMs?: number;
}

export interface EventEvaluationResult {
  events: TelemetryEvent[];
  recommendedRecordTrigger: TelemetryEventKind | null;
  nextLostIds: Set<string>;
}

/**
 * Evaluates current fused sensor state for critical anomalies that warrant
 * event logging and optional automatic video/audio recording.
 */
export function evaluateTelemetryEvents(
  ctx: EventDetectionContext
): EventEvaluationResult {
  const cooldown = ctx.cooldownMs ?? 12000;
  const events: TelemetryEvent[] = [];
  const nextLostIds = new Set<string>();
  let recommendedRecordTrigger: TelemetryEventKind | null = null;

  const canFire = (kind: TelemetryEventKind): boolean => {
    const last = ctx.lastTriggerByKind[kind] ?? 0;
    return ctx.nowMs - last >= cooldown;
  };

  // 1. IR Hotspot detection from Optical Camera
  if (ctx.irHotspots.length > 0 && canFire('ir_hotspot_detected')) {
    const top = ctx.irHotspots[0];
    events.push({
      id: `evt-ir-${ctx.nowMs}`,
      timestamp: ctx.nowMs,
      kind: 'ir_hotspot_detected',
      severity: 'critical',
      title: `Emisor Infrarrojo Detectado (${top.wavelengthEst})`,
      detail: `Foco IR al ${top.intensity}% de saturación en cuadrante (${Math.round(top.x * 100)}%, ${Math.round(top.y * 100)}%).`,
    });
    recommendedRecordTrigger = 'ir_hotspot_detected';
  }

  // 2. Hidden WiFi Video Transmitter active nearby
  const videoTx = ctx.emitters.find(
    (e) => e.kind === 'wifi_video_tx' && e.status !== 'lost' && e.rssiDbm > -54
  );
  if (videoTx && canFire('hidden_video_tx')) {
    events.push({
      id: `evt-vid-${ctx.nowMs}`,
      timestamp: ctx.nowMs,
      kind: 'hidden_video_tx',
      severity: 'critical',
      title: 'Punto de Transmisión Video WiFi',
      detail: `${videoTx.name} en ${videoTx.roomName} (${videoTx.rssiDbm} dBm, altura ${videoTx.estimatedPosition.y.toFixed(2)} m).`,
      position: videoTx.estimatedPosition,
    });
    if (!recommendedRecordTrigger) recommendedRecordTrigger = 'hidden_video_tx';
  }

  // 3. EMF Surge > 58 uT
  const emfSpike = ctx.emitters.find((e) => e.emfMicroTesla >= 58);
  if (emfSpike && canFire('emf_spike')) {
    events.push({
      id: `evt-emf-${ctx.nowMs}`,
      timestamp: ctx.nowMs,
      kind: 'emf_spike',
      severity: 'warning',
      title: 'Pico de Campo Electromagnético (EMF)',
      detail: `${emfSpike.emfMicroTesla.toFixed(1)} μT detectados en ${emfSpike.roomName}.`,
      position: emfSpike.estimatedPosition,
    });
    if (!recommendedRecordTrigger) recommendedRecordTrigger = 'emf_spike';
  }

  // 4. Target Disappeared transition
  for (const em of ctx.emitters) {
    if (em.status === 'lost') {
      nextLostIds.add(em.id);
      if (!ctx.previousLostIds.has(em.id) && canFire('target_disappeared')) {
        events.push({
          id: `evt-lost-${ctx.nowMs}-${em.id}`,
          timestamp: ctx.nowMs,
          kind: 'target_disappeared',
          severity: 'warning',
          title: 'Dispositivo Desaparecido del Mapa 3D',
          detail: `${em.name} perdió señal en ${em.roomName} (última cota Y=${em.estimatedPosition.y.toFixed(2)} m).`,
          position: em.estimatedPosition,
        });
        if (!recommendedRecordTrigger) recommendedRecordTrigger = 'target_disappeared';
      }
    }
  }

  // 5. Behind-wall rapid movement
  const fastBehindWall = ctx.humans.find((h) => h.behindWall && h.speedMps >= 0.65);
  if (fastBehindWall && canFire('behind_wall_motion')) {
    events.push({
      id: `evt-hum-${ctx.nowMs}`,
      timestamp: ctx.nowMs,
      kind: 'behind_wall_motion',
      severity: 'info',
      title: 'Movimiento Tras Muro Confirmado',
      detail: `${fastBehindWall.label} a ${fastBehindWall.speedMps.toFixed(2)} m/s en ${fastBehindWall.roomName}.`,
      position: fastBehindWall.position,
    });
  }

  return {
    events,
    recommendedRecordTrigger,
    nextLostIds,
  };
}
