import type {
  HumanTarget,
  LocationZone,
  RecordedClip,
  SpatialAnomaly,
  TelemetryEvent,
} from './types';

export type PeopleDetectionTier =
  | 'camera_confirmed' // Verde
  | 'radar_validated' // Azul
  | 'estimated' // Amarillo
  | 'uncertain' // Gris
  | 'critical'; // Rojo

export interface ConsolidatedPersonTarget {
  id: string;
  label: string;
  tier: PeopleDetectionTier;
  colorHex: string;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  speedMps: number;
  confidence: number;
  sources: string[];
  roomName: string;
  lastSeenAt: number;
  lost: boolean;
}

export interface PeopleConsolidationSummary {
  targets: ConsolidatedPersonTarget[];
  cameraVisibleCount: number;
  radarEstimatedCount: number;
  consolidatedUniqueCount: number;
  uncertainCount: number;
  lostCount: number;
}

const TIER_COLORS: Record<PeopleDetectionTier, string> = {
  camera_confirmed: '#10B981',
  radar_validated: '#3B82F6',
  estimated: '#F59E0B',
  uncertain: '#64748B',
  critical: '#EF4444',
};

/**
 * Deduplicates camera-detected and radar-estimated people targets spatially so the dashboard
 * never double-counts the same person. Never fabricates fake targets.
 */
export function consolidatePeopleTargets(
  humans: HumanTarget[],
  opts?: {
    dedupeRadiusMeters?: number;
    staleMs?: number;
    nowMs?: number;
  }
): PeopleConsolidationSummary {
  const dedupeRadius = opts?.dedupeRadiusMeters ?? 1.25;
  const staleMs = opts?.staleMs ?? 18000;
  const now = opts?.nowMs ?? Date.now();

  let cameraVisibleCount = 0;
  let radarEstimatedCount = 0;
  let uncertainCount = 0;
  let lostCount = 0;

  const grouped: ConsolidatedPersonTarget[] = [];

  for (const h of humans) {
    const isCamera = h.source === 'optical_motion';
    const isRadar =
      h.source === 'sonar_acoustic' ||
      h.source === 'lidar_fusion' ||
      h.source === 'wifi_csi' ||
      h.source === 'mesh_peer';

    if (isCamera) cameraVisibleCount += 1;
    if (isRadar) radarEstimatedCount += 1;

    const lost = now - h.lastSeenAt > staleMs;
    if (lost) lostCount += 1;

    const tier: PeopleDetectionTier =
      h.confidence < 35
        ? 'uncertain'
        : isCamera
          ? 'camera_confirmed'
          : h.source === 'lidar_fusion' && h.confidence >= 65
            ? 'radar_validated'
            : 'estimated';

    const match = grouped.find(
      (g) =>
        Math.hypot(g.position.x - h.position.x, g.position.z - h.position.z) <= dedupeRadius &&
        !g.lost &&
        !lost
    );

    if (match) {
      if (!match.sources.includes(h.source)) {
        match.sources.push(h.source);
      }
      if (h.confidence > match.confidence) {
        match.confidence = h.confidence;
        match.position = { ...h.position };
      }
      // Confirmed camera detection takes precedence when merged with radar
      if (tier === 'camera_confirmed') {
        match.tier = 'camera_confirmed';
        match.colorHex = TIER_COLORS.camera_confirmed;
      }
    } else {
      grouped.push({
        id: h.id,
        label: h.label,
        tier,
        colorHex: TIER_COLORS[tier],
        position: { ...h.position },
        velocity: { ...h.velocity },
        speedMps: h.speedMps,
        confidence: h.confidence,
        sources: [h.source],
        roomName: h.roomName,
        lastSeenAt: h.lastSeenAt,
        lost,
      });
    }
  }

  uncertainCount = grouped.filter((g) => g.tier === 'uncertain').length;

  return {
    targets: grouped,
    cameraVisibleCount,
    radarEstimatedCount,
    consolidatedUniqueCount: grouped.filter((g) => !g.lost).length,
    uncertainCount,
    lostCount,
  };
}

export interface SpatialRadarTechSpec {
  id: 'mmwave' | 'uwb' | 'wifi_csi' | 'ble' | 'ultrasound' | 'cameras';
  name: string;
  throughWallCapable: 'experimental_con_hardware' | 'no';
  requiresExternalHardware: boolean;
  hardwareExample: string;
  measuredOutputs: string[];
  scientificLimitation: string;
}

export const SPATIAL_RADAR_TECHNOLOGIES: SpatialRadarTechSpec[] = [
  {
    id: 'mmwave',
    name: 'Radar FMCW mmWave',
    throughWallCapable: 'experimental_con_hardware',
    requiresExternalHardware: true,
    hardwareExample: 'TI IWR6843 / LD2410 / LD2450 (24 / 60 GHz)',
    measuredOutputs: ['Presencia', 'Distancia radial', 'Velocidad micro-Doppler', 'Respiración (condiciones controladas)'],
    scientificLimitation:
      'La penetración tras muros depende del material (tablaroca vs concreto armado) y requiere calibración experimental.',
  },
  {
    id: 'uwb',
    name: 'Ultra-Wideband (UWB)',
    throughWallCapable: 'experimental_con_hardware',
    requiresExternalHardware: true,
    hardwareExample: 'Anclas Qorvo DW3000 / IEEE 802.15.4z',
    measuredOutputs: ['Rango submétrico TWR', 'Triangulación con ≥ 3 anclas', 'Seguimiento de etiquetas autorizadas'],
    scientificLimitation: 'La precisión cae con obstrucciones metálicas y requiere anclas sincronizadas.',
  },
  {
    id: 'wifi_csi',
    name: 'Wi-Fi CSI (Variación de Canal)',
    throughWallCapable: 'no',
    requiresExternalHardware: true,
    hardwareExample: 'ESP32-S3 CSI / NICs modificadas (Intel 5300 / Atheros)',
    measuredOutputs: ['Perturbación de canal frente a línea base', 'Estimación experimental de movimiento'],
    scientificLimitation:
      'Un escaneo Wi-Fi estándar NO permite ver cuerpos humanos detrás de paredes. Requiere captura CSI calibrada y no entrega silueta.',
  },
  {
    id: 'ble',
    name: 'Bluetooth Low Energy (BLE)',
    throughWallCapable: 'no',
    requiresExternalHardware: false,
    hardwareExample: 'Adaptador BLE / WebBluetooth',
    measuredOutputs: ['Descubrimiento', 'RSSI dBm', 'Balizas / telemetría', 'Proximidad aproximada'],
    scientificLimitation:
      'BLE no detecta personas sin dispositivo ni transmite vídeo HD. El RSSI varía drásticamente por absorción y multipath.',
  },
  {
    id: 'ultrasound',
    name: 'Sonar Acústico / Ultrasonido',
    throughWallCapable: 'no',
    requiresExternalHardware: false,
    hardwareExample: 'Micrófono y altavoz / transductor ultrasónico',
    measuredOutputs: ['Tiempo de vuelo de ecos', 'Cambios cercanos en el entorno', 'Espectro FFT real'],
    scientificLimitation:
      'El sonido no atraviesa paredes sólidas de manera útil para imagen; se limita a ecos en línea de vista dentro del cuarto.',
  },
  {
    id: 'cameras',
    name: 'Cámaras Calibradas (Visión)',
    throughWallCapable: 'no',
    requiresExternalHardware: false,
    hardwareExample: 'Cámara del dispositivo / RTSP / ONVIF / USB UVC',
    measuredOutputs: ['Detección de movimiento y personas visibles', 'Conteo en vista', 'Zonas ocupadas'],
    scientificLimitation: 'Requiere línea de vista e iluminación suficiente (o cámara NIR/térmica dedicada).',
  },
];

export interface NaturalLanguageQueryResult {
  query: string;
  answer: string;
  matchedEvents: TelemetryEvent[];
  matchedAnomalies: SpatialAnomaly[];
  matchedClips: RecordedClip[];
  confidenceNote: string;
}

/**
 * Local offline natural-language query engine that searches ONLY real logged events,
 * clips, anomalies, locations, and active targets — never invents synthetic answers.
 */
export function queryOmniskanEvents(params: {
  query: string;
  events: TelemetryEvent[];
  clips: RecordedClip[];
  anomalies: SpatialAnomaly[];
  humans: HumanTarget[];
  locations: LocationZone[];
}): NaturalLanguageQueryResult {
  const rawQuery = params.query.trim();
  const q = rawQuery
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!q) {
    return {
      query: rawQuery,
      answer: 'Escribe una pregunta sobre eventos, personas, sonidos o ubicaciones registradas.',
      matchedEvents: [],
      matchedAnomalies: [],
      matchedClips: [],
      confidenceNote: 'Sin consulta activa.',
    };
  }

  // Extract optional location keyword from user's real defined zones or common room words
  const roomKeywords = [
    ...params.locations.map((l) =>
      l.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    ),
    'pasillo',
    'sala',
    'patio',
    'entrada',
    'cocina',
    'oficina',
    'bodega',
  ];
  const matchedRooms = roomKeywords.filter((rk) => rk.length >= 3 && q.includes(rk));

  const wantsMotion = /movimiento|persona|entro|salio|camin|cuantas personas|gente/.test(q);
  const wantsSound = /sonido|audio|alarma|voz|golpe|cristal|grito|ruido/.test(q);
  const wantsNight = /noche|nocturn|madrugada|oscur/.test(q);
  const wantsIrOrEmf = /infrarroj|ir|emf|magnetic|camara oculta|rf|video/.test(q);

  const isNightHour = (ts: number) => {
    const h = new Date(ts).getHours();
    return h >= 20 || h < 6;
  };

  const matchedEvents = params.events.filter((ev) => {
    const text = `${ev.title} ${ev.detail} ${ev.kind}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (wantsNight && !isNightHour(ev.timestamp)) return false;
    if (matchedRooms.length > 0 && !matchedRooms.some((r) => text.includes(r))) return false;
    if (wantsMotion && (ev.kind === 'behind_wall_motion' || /movimiento|persona|eco/.test(text))) return true;
    if (wantsSound && /sonido|alarma|sonar|audio|voz|golpe|cristal/.test(text)) return true;
    if (wantsIrOrEmf && (ev.kind === 'ir_hotspot_detected' || ev.kind === 'emf_spike' || ev.kind === 'hidden_video_tx')) return true;
    if (!wantsMotion && !wantsSound && !wantsIrOrEmf) {
      return text.includes(q) || q.split(/\s+/).some((tok) => tok.length >= 4 && text.includes(tok));
    }
    return false;
  });

  const matchedAnomalies = params.anomalies.filter((an) => {
    const text = `${an.title} ${an.detail} ${an.kind}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (matchedRooms.length > 0 && !matchedRooms.some((r) => text.includes(r))) return false;
    if (wantsIrOrEmf && (an.kind === 'anomalia_emf' || an.kind === 'emisor_ir_oculto' || an.kind === 'transmision_rf')) return true;
    if (wantsMotion && an.kind === 'cavidad_estructural') return true;
    return q.split(/\s+/).some((tok) => tok.length >= 4 && text.includes(tok));
  });

  const matchedClips = params.clips.filter((cl) => {
    const text = `${cl.title} ${cl.summary} ${cl.triggerKind}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (wantsNight && !isNightHour(cl.createdAt)) return false;
    if (wantsMotion && /movimiento|motion|persona/.test(text)) return true;
    if (wantsSound && /sonar|audio|alarma|voz|golpe/.test(text)) return true;
    if (wantsIrOrEmf && /ir|emf|video/.test(text)) return true;
    return matchedRooms.some((r) => text.includes(r)) || text.includes(q);
  });

  const peopleConsolidated = consolidatePeopleTargets(params.humans);
  const asksCount = /cuant[ao]s personas|total de personas|ocupacion/.test(q);

  let answer = '';
  if (asksCount) {
    answer = `En este momento hay ${peopleConsolidated.consolidatedUniqueCount} objetivo(s) consolidado(s) (${peopleConsolidated.cameraVisibleCount} por cámara, ${peopleConsolidated.radarEstimatedCount} estimados por radar/sonar, ${peopleConsolidated.lostCount} perdido(s)).`;
  } else if (matchedEvents.length === 0 && matchedAnomalies.length === 0 && matchedClips.length === 0) {
    answer = `No se encontraron registros reales que coincidan con "${rawQuery}". (Total actual: ${params.events.length} eventos, ${params.anomalies.length} anomalías, ${params.clips.length} grabaciones).`;
  } else {
    const parts: string[] = [];
    if (matchedEvents.length > 0) parts.push(`${matchedEvents.length} evento(s)`);
    if (matchedAnomalies.length > 0) parts.push(`${matchedAnomalies.length} anomalía(s) 3D`);
    if (matchedClips.length > 0) parts.push(`${matchedClips.length} clip(s)`);
    answer = `Se encontraron ${parts.join(', ')} en la base local para "${rawQuery}".`;
  }

  return {
    query: rawQuery,
    answer,
    matchedEvents,
    matchedAnomalies,
    matchedClips,
    confidenceNote:
      'Resultados calculados 100% offline sobre registros reales locales (sin datos sintéticos).',
  };
}
