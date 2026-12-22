import type {
  CameraAiDetection,
  CameraScheduleMode,
  IrHotspot,
  OpticalMotionCluster,
  SecurityCameraDevice,
} from '../engine/types';

/**
 * Evaluates whether a surveillance camera is currently armed according to its
 * programmed schedule (works 100% offline on local time).
 */
export function isCameraArmedBySchedule(
  camera: Pick<
    SecurityCameraDevice,
    'scheduleMode' | 'scheduleStartHour' | 'scheduleEndHour'
  >,
  now: Date = new Date()
): { armed: boolean; reason: string } {
  const hour = now.getHours();
  const mode: CameraScheduleMode = camera.scheduleMode;

  if (mode === '24_7') {
    return { armed: true, reason: 'Vigilancia continua 24/7' };
  }
  if (mode === 'solo_movimiento') {
    return { armed: true, reason: 'Armada ante movimiento o IR' };
  }
  if (mode === 'nocturno') {
    const nightActive = hour >= 20 || hour < 7;
    return {
      armed: nightActive,
      reason: nightActive
        ? 'Horario nocturno activo (20:00–07:00)'
        : 'En espera hasta las 20:00',
    };
  }

  // horario_personalizado
  const start = Math.max(0, Math.min(23, camera.scheduleStartHour));
  const end = Math.max(0, Math.min(23, camera.scheduleEndHour));
  const active =
    start <= end
      ? hour >= start && hour <= end
      : hour >= start || hour <= end;
  return {
    armed: active,
    reason: active
      ? `Horario activo (${String(start).padStart(2, '0')}:00–${String(end).padStart(2, '0')}:59)`
      : `Fuera de horario (${String(start).padStart(2, '0')}:00–${String(end).padStart(2, '0')}:59)`,
  };
}

/**
 * Offline Edge AI analyzer running locally on device frames without internet access.
 * Combines real IR hotspots, optical motion cluster intensity, and illumination state.
 */
export function analyzeCameraFrameOfflineAi(params: {
  camera: SecurityCameraDevice;
  meanLuminance: number;
  irHotspots: IrHotspot[];
  motionClusters: OpticalMotionCluster[];
  now?: Date;
}): CameraAiDetection {
  const { camera, meanLuminance, irHotspots, motionClusters } = params;
  const nowDate = params.now ?? new Date();
  const schedule = isCameraArmedBySchedule(camera, nowDate);
  const maxMotion = motionClusters.reduce(
    (max, c) => Math.max(max, c.intensity),
    0
  );
  const maxArea = motionClusters.reduce(
    (max, c) => Math.max(max, c.areaRatio),
    0
  );

  const entities: string[] = [];
  if (irHotspots.length > 0) {
    entities.push(`${irHotspots.length} foco(s) IR`);
  }
  if (motionClusters.length > 0) {
    if (maxArea >= 0.04) {
      entities.push(`Sujeto / Persona probable (${motionClusters.length})`);
    } else {
      entities.push(`Movimiento menor (${motionClusters.length})`);
    }
  }
  if (meanLuminance < 26) {
    entities.push('Baja iluminación nocturna');
  }

  let threatLevel: CameraAiDetection['threatLevel'] = 'normal';
  let summary = 'Escena estable sin intrusiones.';
  let recommendedAction = schedule.armed
    ? 'Monitoreo continuo activo.'
    : schedule.reason;

  if (irHotspots.length > 0) {
    threatLevel = 'alerta';
    summary = `IA Local detectó ${irHotspots.length} emisor(es) infrarrojo activo(s) en el campo de ${camera.name}.`;
    recommendedAction = schedule.armed
      ? 'Grabar clip de evidencia y verificar posible cámara oculta o visión nocturna externa.'
      : 'Verificar emisor IR detectado.';
  } else if (motionClusters.length > 0 && maxMotion >= 42) {
    threatLevel = schedule.armed ? 'alerta' : 'atencion';
    summary = `IA Local detectó movimiento (${maxMotion}% intensidad) en ${camera.locationName || camera.name}.`;
    recommendedAction =
      schedule.armed && camera.autoRecordOnAlert
        ? 'Grabación automática activada por evento.'
        : 'Revisar área en vivo o en el Mapa 3D.';
  } else if (meanLuminance < 20) {
    threatLevel = 'atencion';
    summary = `Escena muy oscura (${Math.round(meanLuminance)}/255): activando realce baja luz.`;
    recommendedAction = 'Cambiar lente a Visión Nocturna o Baja Luz.';
  }

  return {
    id: `ai-edge-${Date.now()}`,
    cameraId: camera.id,
    timestamp: nowDate.getTime(),
    source: 'edge_offline',
    threatLevel,
    summary,
    entities,
    irDetected: irHotspots.length > 0,
    motionScore: maxMotion,
    recommendedAction,
  };
}
