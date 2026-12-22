export type AudioOutputMode = 'mono' | 'stereo' | 'binaural_experimental';

export interface AudioFusionConfig {
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  voiceEnhancement: boolean;
  highPassHz: number;
  vadThresholdDb: number;
  outputMode: AudioOutputMode;
  preserveOriginalTrack: boolean;
}

export const DEFAULT_AUDIO_FUSION_CONFIG: AudioFusionConfig = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  voiceEnhancement: true,
  highPassHz: 85,
  vadThresholdDb: -42,
  outputMode: 'stereo',
  preserveOriginalTrack: true,
};

export interface AcousticEventAnalysis {
  rmsDbFs: number;
  voiceActivityDetected: boolean;
  peakBand: 'bajo' | 'voz' | 'agudo_alarma' | 'silencio';
  suggestedTag: string | null;
  confidence: number; // 0..100
}

/**
 * Honest human-readable label for output mode — never labels stereo output as "5.1 Surround".
 */
export function getHonestAudioModeLabel(mode: AudioOutputMode): string {
  switch (mode) {
    case 'mono':
      return 'Mono (1 canal real)';
    case 'stereo':
      return 'Estéreo (2 canales reales)';
    case 'binaural_experimental':
      return 'Binaural HRTF (experimental sobre estéreo, no es 5.1)';
  }
}

/**
 * Estimates inter-microphone delay (in milliseconds) using normalized cross-correlation
 * over a bounded lag window so Audio Fusion can align multiple local mic tracks without duplicating voices.
 */
export function estimateMicDelayMs(params: {
  reference: Float32Array | number[];
  target: Float32Array | number[];
  sampleRateHz: number;
  maxLagMs?: number;
}): {
  lagSamples: number;
  delayMs: number;
  correlation: number;
} {
  const { reference, target, sampleRateHz } = params;
  const maxLagMs = Math.max(1, Math.min(80, params.maxLagMs ?? 20));
  const n = Math.min(reference.length, target.length);
  if (n < 16 || sampleRateHz <= 0) {
    return { lagSamples: 0, delayMs: 0, correlation: 0 };
  }

  const maxLag = Math.min(n - 4, Math.floor((maxLagMs / 1000) * sampleRateHz));
  let bestLag = 0;
  let bestCorr = -Infinity;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let sumProd = 0;
    let sumRef2 = 0;
    let sumTgt2 = 0;
    for (let i = 0; i < n; i++) {
      const j = i + lag;
      if (j < 0 || j >= n) continue;
      const r = reference[i];
      const t = target[j];
      sumProd += r * t;
      sumRef2 += r * r;
      sumTgt2 += t * t;
    }
    const denom = Math.sqrt(sumRef2 * sumTgt2);
    const corr = denom > 1e-8 ? sumProd / denom : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  return {
    lagSamples: bestLag,
    delayMs: Number(((bestLag / sampleRateHz) * 1000).toFixed(2)),
    correlation: Number(Math.max(-1, Math.min(1, bestCorr)).toFixed(3)),
  };
}

/**
 * Computes honest VAD and rough band-energy acoustic classification from real FFT bins (0..1 or 0..255)
 * and measured echo dBFS.
 */
export function analyzeAcousticSpectrum(params: {
  bins: number[];
  echoDb: number;
  peakHz: number;
  vadThresholdDb?: number;
}): AcousticEventAnalysis {
  const threshold = params.vadThresholdDb ?? -42;
  const normalized = params.bins.map((b) => (b > 1.5 ? Math.min(1, b / 255) : Math.max(0, b)));
  if (normalized.length === 0) {
    return {
      rmsDbFs: params.echoDb,
      voiceActivityDetected: false,
      peakBand: 'silencio',
      suggestedTag: null,
      confidence: 0,
    };
  }

  const len = normalized.length;
  const lowEnd = Math.max(1, Math.floor(len * 0.22));
  const midEnd = Math.max(lowEnd + 1, Math.floor(len * 0.65));

  const avg = (arr: number[]) =>
    arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length;

  const lowE = avg(normalized.slice(0, lowEnd));
  const midE = avg(normalized.slice(lowEnd, midEnd));
  const highE = avg(normalized.slice(midEnd));
  const active = params.echoDb >= threshold && Math.max(lowE, midE, highE) >= 0.08;

  if (!active) {
    return {
      rmsDbFs: Number(params.echoDb.toFixed(1)),
      voiceActivityDetected: false,
      peakBand: 'silencio',
      suggestedTag: null,
      confidence: 0,
    };
  }

  if (highE > midE * 1.15 && highE > lowE * 1.15 && params.peakHz >= 1800) {
    return {
      rmsDbFs: Number(params.echoDb.toFixed(1)),
      voiceActivityDetected: false,
      peakBand: 'agudo_alarma',
      suggestedTag: 'Tono agudo / posible alarma o cristal',
      confidence: Math.min(92, Math.round(52 + highE * 40)),
    };
  }
  if (midE >= lowE * 0.9 && params.peakHz >= 220 && params.peakHz <= 3200) {
    return {
      rmsDbFs: Number(params.echoDb.toFixed(1)),
      voiceActivityDetected: true,
      peakBand: 'voz',
      suggestedTag: 'Actividad en banda de voz (VAD)',
      confidence: Math.min(94, Math.round(55 + midE * 38)),
    };
  }
  return {
    rmsDbFs: Number(params.echoDb.toFixed(1)),
    voiceActivityDetected: false,
    peakBand: 'bajo',
    suggestedTag: 'Golpe o vibración de baja frecuencia',
    confidence: Math.min(86, Math.round(48 + lowE * 36)),
  };
}

export type NvrStorageTarget = 'ssd_local' | 'disco_externo' | 'nas_local';

export interface NvrConfiguration {
  enabled: boolean;
  storageTarget: NvrStorageTarget;
  mountPath: string;
  retentionDays: number;
  quotaGb: number;
  segmentSeconds: number;
  fps: number;
  resolution: '1920x1080' | '1280x720' | '2560x1440';
  bitrateKbps: number;
  recordContinuous: boolean;
  recordOnEvents: boolean;
  recordAudioSeparate: boolean;
}

export const DEFAULT_NVR_CONFIG: NvrConfiguration = {
  enabled: true,
  storageTarget: 'ssd_local',
  mountPath: './omniskan-nvr-recordings',
  retentionDays: 14,
  quotaGb: 250,
  segmentSeconds: 300,
  fps: 15,
  resolution: '1920x1080',
  bitrateKbps: 2500,
  recordContinuous: true,
  recordOnEvents: true,
  recordAudioSeparate: true,
};

export interface NvrCameraStreamSpec {
  id: string;
  name: string;
  rtspUrl: string;
}

/**
 * Generates real MediaMTX YAML configuration for standalone local NVR recording
 * (independent of browser, works 100% offline with RTSP -> WebRTC + segmented MP4).
 */
export function generateMediaMtxYamlConfig(
  config: NvrConfiguration,
  cameras: NvrCameraStreamSpec[]
): string {
  const safePath = config.mountPath.replace(/[\r\n]/g, '').trim() || './omniskan-nvr-recordings';
  const pathsBlock =
    cameras.length === 0
      ? `  # Agrega tus cámaras RTSP/ONVIF locales aquí:\n  # entrada:\n  #   source: rtsp://USUARIO:CLAVE@192.168.1.50:554/stream1\n  #   record: ${config.recordContinuous ? 'yes' : 'no'}\n`
      : cameras
          .map((c) => {
            const slug =
              c.name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '_')
                .replace(/^_|_$/g, '') || c.id;
            return [
              `  ${slug}:`,
              `    source: ${c.rtspUrl}`,
              `    record: ${config.recordContinuous ? 'yes' : 'no'}`,
              `    recordPath: ${safePath}/%path/%Y-%m-%d_%H-%M-%S-%f`,
              `    recordSegmentDuration: ${Math.max(30, config.segmentSeconds)}s`,
              `    recordDeleteAfter: ${Math.max(1, config.retentionDays)}d`,
            ].join('\n');
          })
          .join('\n');

  return [
    '# OMNISKAN Local NVR — Configuración MediaMTX (Offline-First)',
    'logLevel: info',
    'rtsp: yes',
    'rtspAddress: :8554',
    'webrtc: yes',
    'webrtcAddress: :8889',
    'hls: yes',
    'hlsAddress: :8888',
    'recordFormat: fmp4',
    `recordDeleteAfter: ${Math.max(1, config.retentionDays)}d`,
    '',
    'paths:',
    pathsBlock,
  ].join('\n');
}

/**
 * Computes a deterministic manifest checksum string for recording integrity verification.
 */
export function buildRecordingIntegrityManifest(
  clips: Array<{ id: string; title: string; sizeBytes: number; createdAt: number }>
): {
  generatedAt: number;
  totalClips: number;
  totalBytes: number;
  manifestHash: string;
} {
  let hash = 2166136261;
  let totalBytes = 0;
  for (const c of clips) {
    totalBytes += Math.max(0, c.sizeBytes);
    const sig = `${c.id}|${c.title}|${c.sizeBytes}|${c.createdAt}`;
    for (let i = 0; i < sig.length; i++) {
      hash ^= sig.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return {
    generatedAt: Date.now(),
    totalClips: clips.length,
    totalBytes,
    manifestHash: `FNV1A-${(hash >>> 0).toString(16).toUpperCase().padStart(8, '0')}`,
  };
}
