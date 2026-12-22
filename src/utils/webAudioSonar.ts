export type SonarAcousticMode = 'audible' | 'ultrasonic';

export interface AcousticEchoHit {
  distanceMeters: number;
  strength: number; // 0..1
  peakHz: number;
  capturedAt: number;
}

class WebAudioSonarEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private micStream: MediaStream | null = null;
  private freqBins = new Uint8Array(128);
  private micActive = false;
  private chirpStartedAtMs = 0;
  private baselineEnergy = 0.08;
  private recentEchoes: AcousticEchoHit[] = [];

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /**
   * Emits a real acoustic chirp (either audible tactical sonar ping or near-ultrasonic 18.2-20.4 kHz sweep)
   * and arms real microphone echo time-of-flight capture if mic is active.
   */
  public triggerChirp(mode: SonarAcousticMode = 'audible'): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (mode === 'ultrasonic') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(18200, now);
      osc.frequency.exponentialRampToValueAtTime(20400, now + 0.14);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2480, now);
      osc.frequency.exponentialRampToValueAtTime(1420, now + 0.22);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.38);
    }

    this.chirpStartedAtMs = performance.now();
    return true;
  }

  public async startMicrophone(): Promise<{ ok: boolean; error?: string }> {
    const ctx = this.ensureContext();
    if (!ctx) return { ok: false, error: 'Web Audio API no disponible.' };
    if (this.micActive && this.micStream) return { ok: true };

    if (!navigator.mediaDevices?.getUserMedia) {
      return { ok: false, error: 'Captura de micrófono no soportada.' };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      source.connect(analyser);

      this.micStream = stream;
      this.analyser = analyser;
      this.freqBins = new Uint8Array(analyser.frequencyBinCount);
      this.micActive = true;
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Permiso de micrófono denegado.',
      };
    }
  }

  public stopMicrophone(): void {
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    this.analyser = null;
    this.micActive = false;
    this.recentEchoes = [];
  }

  public isMicActive(): boolean {
    return this.micActive;
  }

  /**
   * Returns 32 normalized spectrum bins (0..1) from the real microphone AnalyserNode.
   * When mic is inactive, returns flat zeros — never synthetic fake waveforms.
   */
  public getSpectrumSample(): {
    bins: number[];
    peakHz: number;
    echoDb: number;
    isLiveMic: boolean;
    echoHits: AcousticEchoHit[];
  } {
    if (!this.micActive || !this.analyser) {
      return {
        bins: Array.from({ length: 32 }, () => 0),
        peakHz: 0,
        echoDb: -90,
        isLiveMic: false,
        echoHits: [],
      };
    }

    this.analyser.getByteFrequencyData(this.freqBins);
    const bins: number[] = [];
    const totalBins = this.freqBins.length;
    const step = Math.max(1, Math.floor(totalBins / 32));

    let maxVal = 0;
    let maxIdx = 0;
    let energySum = 0;

    for (let i = 0; i < 32; i++) {
      let bucketPeak = 0;
      const start = i * step;
      const end = Math.min(totalBins, start + step);
      for (let j = start; j < end; j++) {
        const norm = this.freqBins[j] / 255;
        if (norm > bucketPeak) bucketPeak = norm;
        if (norm > maxVal) {
          maxVal = norm;
          maxIdx = j;
        }
      }
      bins.push(Number(bucketPeak.toFixed(3)));
      energySum += bucketPeak;
    }

    const avgEnergy = energySum / 32;
    const sampleRate = this.ctx?.sampleRate ?? 48000;
    const nyquist = sampleRate / 2;
    const peakHz = maxVal > 0.02 ? Math.round(((maxIdx + 0.5) / totalBins) * nyquist) : 0;
    const echoDb =
      maxVal > 0.005 ? Number((-84 + maxVal * 72).toFixed(1)) : -90;

    // Detect real acoustic backscatter peaks during the post-chirp window (4ms..95ms => 0.7m..16.3m)
    const nowMs = performance.now();
    const dtChirpMs = nowMs - this.chirpStartedAtMs;
    if (this.chirpStartedAtMs > 0 && dtChirpMs >= 4 && dtChirpMs <= 95) {
      if (avgEnergy > this.baselineEnergy * 1.45 && maxVal > 0.22) {
        // Round-trip acoustic time-of-flight: d = (t_sec * 343 m/s) / 2
        const distM = Number((((dtChirpMs / 1000) * 343) / 2).toFixed(2));
        this.recentEchoes = [
          {
            distanceMeters: Math.max(0.6, Math.min(16, distM)),
            strength: Number(maxVal.toFixed(2)),
            peakHz,
            capturedAt: Date.now(),
          },
          ...this.recentEchoes.filter((e) => Date.now() - e.capturedAt < 6000),
        ].slice(0, 6);
      }
    } else {
      this.baselineEnergy = this.baselineEnergy * 0.92 + avgEnergy * 0.08;
      this.recentEchoes = this.recentEchoes.filter(
        (e) => Date.now() - e.capturedAt < 6000
      );
    }

    return {
      bins,
      peakHz,
      echoDb,
      isLiveMic: true,
      echoHits: this.recentEchoes,
    };
  }
}

export const sonarAudioEngine = new WebAudioSonarEngine();
