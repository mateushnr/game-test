/// <reference types="vite/client" />
import { DuelistId } from '../data/duelistTypes';
import { SlashVfxTheme } from '../vfx/SwordSlashVfx';

export interface AudioPrefs {
  muted: boolean;
  sfxVolume: number;
  musicVolume: number;
  ambientVolume: number;
}

const STORAGE_KEY = 'duelo_de_ganryu_audio_v1';
const BGM_HEADROOM_GAIN = 0.62;
const NP_VOICE_GAIN = 0.96;
const NP_BGM_DUCK_RATIO = 0.36;

const AUDIO_ASSET_PATHS = {
  battleBgm: 'assets/audio/bgm_battle.mp3',
  np: {
    musashi: 'assets/audio/np_musashi.mp3',
    kojirou: 'assets/audio/np_kojirou.mp3',
  } as Record<DuelistId, string>,
} as const;

function resolveAudioAssetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}${relativePath}`;
}

interface ActiveBgmPlayback {
  source: AudioBufferSourceNode;
  fadeGain: GainNode;
}

interface ActiveNpVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Web Audio API sound engine combining procedural samurai combat SFX,
 * nocturnal temple ambience, looping battle OST, and Noble Phantasm voice/SFX clips.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmFilter: BiquadFilterNode | null = null;
  private bgmDuckGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;

  private rawAudioFetchPromises = new Map<string, Promise<ArrayBuffer | null>>();
  private decodedBuffers = new Map<string, AudioBuffer>();
  private decodeInFlight = new Set<string>();

  private activeBgm: ActiveBgmPlayback | null = null;
  private battleBgmWanted = false;
  private activeNpVoice: ActiveNpVoice | null = null;

  private ambientStarted = false;
  private paused = false;
  private muted = false;
  private sfxVolume = 0.8;
  private musicVolume = 0.55;
  private ambientVolume = 0.36;

  private readonly listeners: Array<(prefs: AudioPrefs) => void> = [];

  constructor() {
    this.loadPrefs();
  }

  /**
   * Begins fetching battle OST and Noble Phantasm audio files early so they are
   * ready in memory as soon as AudioContext unlocks on the first user gesture.
   */
  public preloadAssets(): void {
    const paths = [
      AUDIO_ASSET_PATHS.battleBgm,
      AUDIO_ASSET_PATHS.np.musashi,
      AUDIO_ASSET_PATHS.np.kojirou,
    ];
    for (const path of paths) {
      void this.ensureAssetFetched(path);
    }
    if (this.ctx) {
      this.decodeAllAssets(this.ctx);
    }
  }

  public getPrefs(): AudioPrefs {
    return {
      muted: this.muted,
      sfxVolume: this.sfxVolume,
      musicVolume: this.musicVolume,
      ambientVolume: this.ambientVolume,
    };
  }

  public onPrefsChange(cb: (prefs: AudioPrefs) => void): void {
    this.listeners.push(cb);
  }

  /**
   * Lazily initializes and resumes AudioContext on the first user gesture.
   */
  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Browser gesture policy may still defer until next explicit pointer/key event
      });
    }

    if (!this.ambientStarted) {
      this.startNocturnalAmbience(ctx);
    }
    this.decodeAllAssets(ctx);
    if (this.battleBgmWanted && !this.activeBgm) {
      this.tryStartBattleBgmNow();
    }
    this.syncBusGains();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.savePrefs();
    this.syncBusGains();
    this.notifyListeners();
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setSfxVolume(vol: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, vol));
    if (this.sfxVolume > 0 && this.muted) {
      this.muted = false;
    }
    this.savePrefs();
    this.syncBusGains();
    this.notifyListeners();
  }

  public setMusicVolume(vol: number): void {
    this.musicVolume = Math.max(0, Math.min(1, vol));
    if (this.musicVolume > 0 && this.muted) {
      this.muted = false;
    }
    this.savePrefs();
    this.syncBusGains();
    this.notifyListeners();
  }

  public setAmbientVolume(vol: number): void {
    this.ambientVolume = Math.max(0, Math.min(1, vol));
    if (this.ambientVolume > 0 && this.muted) {
      this.muted = false;
    }
    this.savePrefs();
    this.syncBusGains();
    this.notifyListeners();
  }

  public setPaused(paused: boolean): void {
    const changed = this.paused !== paused;
    this.paused = paused;
    if (changed && this.ctx && this.bgmFilter) {
      const now = this.ctx.currentTime;
      this.bgmFilter.frequency.cancelScheduledValues(now);
      this.bgmFilter.frequency.setValueAtTime(Math.max(200, this.bgmFilter.frequency.value), now);
      this.bgmFilter.frequency.setTargetAtTime(this.paused ? 1600 : 20000, now, 0.08);
    }
    this.syncBusGains();
  }

  /**
   * Starts looping the battle OST with a smooth fade-in.
   * Safe to call even before the MP3 finishes decoding (auto-starts on decode completion).
   */
  public startBattleBgm(restart = true): void {
    this.battleBgmWanted = true;
    this.preloadAssets();

    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    this.decodeAllAssets(ctx);
    this.restoreBgmDuck(0.18);

    if (restart && this.activeBgm) {
      this.fadeOutAndStopBgmInstance(this.activeBgm, 0.2);
      this.activeBgm = null;
    }

    if (!this.activeBgm) {
      this.tryStartBattleBgmNow();
    }
    this.syncBusGains();
  }

  /**
   * Smoothly fades out and stops the active battle OST.
   */
  public stopBattleBgm(fadeOutSec = 0.55): void {
    this.battleBgmWanted = false;
    if (this.activeBgm) {
      this.fadeOutAndStopBgmInstance(this.activeBgm, fadeOutSec);
      this.activeBgm = null;
    }
    this.syncBusGains();
  }

  /**
   * Smoothly stops any currently playing Noble Phantasm audio clip.
   */
  public stopNpAudio(fadeOutSec = 0.14, restoreDuck = true): void {
    const voice = this.activeNpVoice;
    this.activeNpVoice = null;

    if (voice && this.ctx) {
      const now = this.ctx.currentTime;
      const dur = Math.max(0.02, fadeOutSec);
      try {
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
        voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        voice.source.stop(now + dur + 0.02);
      } catch {
        // Source may have already stopped
      }
    }

    if (restoreDuck) {
      this.restoreBgmDuck(0.35);
    }
  }

  /**
   * Muffles nocturnal wind (and subtly lowpasses BGM) during Kojirou's Tsubame Gaeshi petal freeze.
   */
  public freezeAmbience(durationSec: number): void {
    if (!this.ctx || !this.ambientFilter || !this.ambientGain || this.muted) return;
    const now = this.ctx.currentTime;
    const targetVol = this.computeAmbientTargetGain();

    this.ambientFilter.frequency.cancelScheduledValues(now);
    this.ambientFilter.frequency.setValueAtTime(this.ambientFilter.frequency.value, now);
    this.ambientFilter.frequency.exponentialRampToValueAtTime(110, now + 0.14);
    this.ambientFilter.frequency.setValueAtTime(110, now + Math.max(0.2, durationSec - 0.35));
    this.ambientFilter.frequency.exponentialRampToValueAtTime(360, now + durationSec);

    this.ambientGain.gain.cancelScheduledValues(now);
    this.ambientGain.gain.setValueAtTime(this.ambientGain.gain.value, now);
    this.ambientGain.gain.linearRampToValueAtTime(targetVol * 0.18, now + 0.15);
    this.ambientGain.gain.setValueAtTime(targetVol * 0.18, now + Math.max(0.2, durationSec - 0.3));
    this.ambientGain.gain.linearRampToValueAtTime(targetVol, now + durationSec);

    if (this.bgmFilter) {
      const restFreq = this.paused ? 1600 : 20000;
      this.bgmFilter.frequency.cancelScheduledValues(now);
      this.bgmFilter.frequency.setValueAtTime(Math.max(200, this.bgmFilter.frequency.value), now);
      this.bgmFilter.frequency.exponentialRampToValueAtTime(1800, now + 0.16);
      this.bgmFilter.frequency.setValueAtTime(1800, now + Math.max(0.2, durationSec - 0.35));
      this.bgmFilter.frequency.exponentialRampToValueAtTime(restFreq, now + durationSec);
    }
  }

  // =========================================================================
  // COMBAT SFX
  // =========================================================================

  /**
   * Subtle metallic blade-draw glint during enemy attack/skill windups
   * (supports diegetic parry timing without ground circles).
   */
  public playWindupCue(duelistId: DuelistId, heavy: boolean): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const baseFreq = duelistId === 'musashi' ? (heavy ? 1750 : 2100) : heavy ? 1480 : 1820;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.85, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.18, now + 0.09);

    const peak = heavy ? 0.09 : 0.055;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (heavy ? 0.17 : 0.11));

    osc.connect(gain).connect(bus);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  public playSlash(theme: SlashVfxTheme, heavy: boolean, isEcho = false): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const jitter = 0.93 + Math.random() * 0.14;
    const dur = heavy ? 0.24 : isEcho ? 0.17 : 0.18;

    // 1. Filtered air-cleave noise sweep
    const noise = this.createNoiseSource(ctx, false);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = theme === 'wind' ? 2.4 : theme === 'water' ? 3.0 : 1.9;

    const startFreq =
      theme === 'wind'
        ? (heavy ? 1550 : 1900) * jitter
        : theme === 'water'
          ? 2150 * jitter
          : theme === 'dual'
            ? 2500 * jitter
            : 2600 * jitter;
    const endFreq =
      theme === 'wind' ? 260 * jitter : theme === 'water' ? 420 * jitter : 480 * jitter;

    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(endFreq, now + dur);

    const nGain = ctx.createGain();
    const vol = (isEcho ? 0.2 : heavy ? 0.36 : 0.27);
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(vol, now + 0.022);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    noise.connect(filter).connect(nGain).connect(bus);
    noise.start(now);
    noise.stop(now + dur + 0.02);

    // 2. Subtle steel whistle / elemental edge overtone
    const tone = ctx.createOscillator();
    const tGain = ctx.createGain();
    tone.type = theme === 'fire' ? 'sawtooth' : theme === 'water' ? 'triangle' : 'sine';

    const tStart =
      isEcho
        ? 1480 * jitter
        : theme === 'wind'
          ? (heavy ? 760 : 940) * jitter
          : theme === 'fire'
            ? 1120 * jitter
            : 1260 * jitter;
    const tEnd = tStart * (theme === 'water' ? 0.56 : 0.42);
    tone.frequency.setValueAtTime(tStart, now);
    tone.frequency.exponentialRampToValueAtTime(tEnd, now + dur * 0.85);

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.value = theme === 'fire' ? 2200 : 3000;

    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(isEcho ? 0.085 : heavy ? 0.11 : 0.075, now + 0.015);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.85);

    tone.connect(toneFilter).connect(tGain).connect(bus);
    tone.start(now);
    tone.stop(now + dur);

    // 3. Dual X-slash extra crossed edge layer
    if (theme === 'dual' && !isEcho) {
      this.scheduleSteelPing(ctx, bus, now + 0.025, 1680 * jitter, 0.075, 0.16);
    }
  }

  public playHit(heavy: boolean, isNp = false): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const jitter = 0.94 + Math.random() * 0.12;

    // Low impact punch
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime((isNp ? 185 : heavy ? 160 : 145) * jitter, now);
    sub.frequency.exponentialRampToValueAtTime(isNp ? 34 : heavy ? 42 : 52, now + (isNp ? 0.24 : heavy ? 0.17 : 0.12));

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(isNp ? 0.56 : heavy ? 0.44 : 0.3, now + 0.007);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + (isNp ? 0.28 : heavy ? 0.19 : 0.13));
    sub.connect(subGain).connect(bus);
    sub.start(now);
    sub.stop(now + 0.3);

    // Sharp slash bite burst
    const bite = this.createNoiseSource(ctx, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime((heavy ? 1900 : 2400) * jitter, now);
    hp.Q.value = 1.2;

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, now);
    bGain.gain.linearRampToValueAtTime(isNp ? 0.46 : heavy ? 0.34 : 0.24, now + 0.005);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + (heavy ? 0.14 : 0.095));

    bite.connect(hp).connect(bGain).connect(bus);
    bite.start(now);
    bite.stop(now + 0.16);
  }

  public playParryStart(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;
    this.scheduleSteelPing(ctx, bus, now, 1980, 0.07, 0.085);
    this.scheduleSteelPing(ctx, bus, now + 0.008, 3120, 0.045, 0.07);
  }

  /**
   * Iconic high-contrast katana steel clash on Perfect Parry.
   */
  public playParrySuccess(duelistId: DuelistId): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const base = duelistId === 'musashi' ? 1.04 : 0.96;

    // 1. Metallic inharmonic katana ring partials
    const partials: Array<[number, number, number]> = [
      [1180 * base, 0.22, 0.48],
      [2160 * base, 0.18, 0.42],
      [3410 * base, 0.13, 0.34],
      [4890 * base, 0.08, 0.22],
    ];
    for (const [freq, amp, dur] of partials) {
      this.scheduleSteelPing(ctx, bus, now, freq, amp, dur);
    }

    // 2. Crisp steel spark snap
    const snap = this.createNoiseSource(ctx, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.0001, now);
    sGain.gain.linearRampToValueAtTime(0.38, now + 0.004);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    snap.connect(hp).connect(sGain).connect(bus);
    snap.start(now);
    snap.stop(now + 0.11);

    // 3. Tight impact body
    const punch = ctx.createOscillator();
    const pGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(240, now);
    punch.frequency.exponentialRampToValueAtTime(75, now + 0.09);
    pGain.gain.setValueAtTime(0.0001, now);
    pGain.gain.linearRampToValueAtTime(0.28, now + 0.005);
    pGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    punch.connect(pGain).connect(bus);
    punch.start(now);
    punch.stop(now + 0.12);
  }

  public playParryWhiff(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(98, now + 0.19);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 540;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.2, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);

    osc.connect(lp).connect(gain).connect(bus);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  public playStaggerBreak(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // Deep taiko slam
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.42);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.55, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
    sub.connect(subGain).connect(bus);
    sub.start(now);
    sub.stop(now + 0.52);

    // Graphic posture fracture crackle + dissonant bronze shatter
    const crack = this.createNoiseSource(ctx, false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2800, now);
    bp.frequency.exponentialRampToValueAtTime(700, now + 0.24);
    bp.Q.value = 1.6;
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.0001, now);
    cGain.gain.linearRampToValueAtTime(0.36, now + 0.006);
    cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    crack.connect(bp).connect(cGain).connect(bus);
    crack.start(now);
    crack.stop(now + 0.28);

    this.scheduleSteelPing(ctx, bus, now, 620, 0.16, 0.55);
    this.scheduleSteelPing(ctx, bus, now + 0.015, 875, 0.12, 0.44);
    this.scheduleSteelPing(ctx, bus, now + 0.03, 1540, 0.09, 0.3);
  }

  public playStaggerRecover(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;
    this.scheduleSteelPing(ctx, bus, now, 520, 0.09, 0.18);
    this.scheduleSteelPing(ctx, bus, now + 0.06, 780, 0.1, 0.22);
  }

  public playDash(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const noise = this.createNoiseSource(ctx, false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1150, now);
    bp.frequency.exponentialRampToValueAtTime(290, now + 0.16);
    bp.Q.value = 1.7;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    noise.connect(bp).connect(gain).connect(bus);
    noise.start(now);
    noise.stop(now + 0.19);
  }

  public playPerfectDodge(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // Ethereal wind shimmer + crystalline chime
    this.scheduleSteelPing(ctx, bus, now, 988, 0.13, 0.24);
    this.scheduleSteelPing(ctx, bus, now + 0.045, 1480, 0.14, 0.3);

    const whoosh = this.createNoiseSource(ctx, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2600, now);
    hp.frequency.exponentialRampToValueAtTime(900, now + 0.2);
    hp.Q.value = 2.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    whoosh.connect(hp).connect(g).connect(bus);
    whoosh.start(now);
    whoosh.stop(now + 0.24);
  }

  public playFifthFormActivate(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // Flame surge + twin katana ignition ring
    const roar = this.createNoiseSource(ctx, true);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(420, now);
    bp.frequency.exponentialRampToValueAtTime(1600, now + 0.14);
    bp.frequency.exponentialRampToValueAtTime(340, now + 0.42);
    bp.Q.value = 1.4;
    const rGain = ctx.createGain();
    rGain.gain.setValueAtTime(0.0001, now);
    rGain.gain.linearRampToValueAtTime(0.36, now + 0.04);
    rGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    roar.connect(bp).connect(rGain).connect(bus);
    roar.start(now);
    roar.stop(now + 0.48);

    this.scheduleSteelPing(ctx, bus, now, 740, 0.16, 0.42);
    this.scheduleSteelPing(ctx, bus, now + 0.03, 1110, 0.15, 0.46);
    this.scheduleSteelPing(ctx, bus, now + 0.06, 1480, 0.12, 0.4);
  }

  public playTsubameKazeWave(waveIndex: number): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const pitch = waveIndex === 0 ? 1.0 : 1.16;
    const noise = this.createNoiseSource(ctx, false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400 * pitch, now);
    bp.frequency.exponentialRampToValueAtTime(520 * pitch, now + 0.24);
    bp.Q.value = 3.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.3, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    noise.connect(bp).connect(g).connect(bus);
    noise.start(now);
    noise.stop(now + 0.28);

    this.scheduleSteelPing(ctx, bus, now, 1320 * pitch, 0.11, 0.22);
  }

  public playNpReady(isLowHpClimax: boolean): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    if (isLowHpClimax) {
      // Dramatic low danger gong + sharp warning overtone
      const gong = ctx.createOscillator();
      const gGain = ctx.createGain();
      gong.type = 'triangle';
      gong.frequency.setValueAtTime(146, now);
      gong.frequency.exponentialRampToValueAtTime(110, now + 0.65);
      gGain.gain.setValueAtTime(0.0001, now);
      gGain.gain.linearRampToValueAtTime(0.32, now + 0.015);
      gGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
      gong.connect(gGain).connect(bus);
      gong.start(now);
      gong.stop(now + 0.75);
      this.scheduleSteelPing(ctx, bus, now + 0.04, 659, 0.14, 0.52);
      this.scheduleSteelPing(ctx, bus, now + 0.11, 932, 0.12, 0.48);
    } else {
      // Ceremonial Japanese chime triad (D5 -> A5 -> D6)
      this.scheduleSteelPing(ctx, bus, now, 587.3, 0.14, 0.45);
      this.scheduleSteelPing(ctx, bus, now + 0.07, 880, 0.14, 0.5);
      this.scheduleSteelPing(ctx, bus, now + 0.14, 1174.6, 0.13, 0.6);
    }
  }

  public playNpCutIn(duelistId: DuelistId): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const npPath = AUDIO_ASSET_PATHS.np[duelistId];
    const buffer = this.decodedBuffers.get(npPath);

    // Stop any previous NP audio clip before triggering the new one
    this.stopNpAudio(0.12, false);

    if (buffer) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(NP_VOICE_GAIN, now + 0.015);

      source.connect(gain).connect(bus);
      const active: ActiveNpVoice = { source, gain };
      this.activeNpVoice = active;

      source.onended = () => {
        if (this.activeNpVoice === active) {
          this.activeNpVoice = null;
        }
        try {
          source.disconnect();
          gain.disconnect();
        } catch {
          // Already disconnected
        }
      };

      this.duckBgmForNp(buffer.duration);
      source.start(now);
      return;
    }

    // Trigger background fetch/decode if not loaded yet and use procedural fallback
    this.preloadAssets();
    this.decodeAllAssets(ctx);
    this.playNpCutInSynthFallback(ctx, bus, now, duelistId);
  }

  private playNpCutInSynthFallback(
    ctx: AudioContext,
    bus: GainNode,
    now: number,
    duelistId: DuelistId
  ): void {
    // 1. Monumental taiko + sub shockwave
    const boom = ctx.createOscillator();
    const bGain = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(135, now);
    boom.frequency.exponentialRampToValueAtTime(30, now + 0.58);
    bGain.gain.setValueAtTime(0.0001, now);
    bGain.gain.linearRampToValueAtTime(0.62, now + 0.014);
    bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
    boom.connect(bGain).connect(bus);
    boom.start(now);
    boom.stop(now + 0.72);

    // 2. Dramatic rising resonance sweep across the 0.55s cut-in
    const riser = ctx.createOscillator();
    const rGain = ctx.createGain();
    riser.type = duelistId === 'musashi' ? 'sawtooth' : 'triangle';
    const rStart = duelistId === 'musashi' ? 220 : 293;
    const rEnd = duelistId === 'musashi' ? 880 : 1174;
    riser.frequency.setValueAtTime(rStart, now);
    riser.frequency.exponentialRampToValueAtTime(rEnd, now + 0.52);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(3600, now + 0.5);

    rGain.gain.setValueAtTime(0.0001, now);
    rGain.gain.linearRampToValueAtTime(0.16, now + 0.08);
    rGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
    riser.connect(lp).connect(rGain).connect(bus);
    riser.start(now);
    riser.stop(now + 0.6);

    // 3. Unsheathe metallic flash
    this.scheduleSteelPing(ctx, bus, now + 0.02, duelistId === 'musashi' ? 1560 : 1760, 0.2, 0.52);
    this.scheduleSteelPing(ctx, bus, now + 0.05, duelistId === 'musashi' ? 2640 : 2960, 0.14, 0.44);
  }

  public playKurikaraWave(waveIndex: number, isFinal: boolean): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    const pitch = 0.92 + waveIndex * 0.09;
    const dur = isFinal ? 0.45 : 0.28;

    // Blazing celestial corridor cleave
    const noise = this.createNoiseSource(ctx, true);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime((isFinal ? 1800 : 1450) * pitch, now);
    bp.frequency.exponentialRampToValueAtTime(220, now + dur);
    bp.Q.value = 1.25;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.linearRampToValueAtTime(isFinal ? 0.48 : 0.34, now + 0.015);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    noise.connect(bp).connect(nGain).connect(bus);
    noise.start(now);
    noise.stop(now + dur + 0.04);

    // Sub impact weight
    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isFinal ? 140 : 110, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + dur);
    sGain.gain.setValueAtTime(0.0001, now);
    sGain.gain.linearRampToValueAtTime(isFinal ? 0.48 : 0.28, now + 0.01);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    sub.connect(sGain).connect(bus);
    sub.start(now);
    sub.stop(now + dur + 0.03);

    if (isFinal) {
      this.scheduleSteelPing(ctx, bus, now, 1174, 0.16, 0.55);
      this.scheduleSteelPing(ctx, bus, now + 0.02, 1760, 0.12, 0.48);
    }
  }

  public playTsubameGaeshiCut(cutIndex: number): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // 3 overlapping multidimensional razor cuts
    const freqs = [2480, 3120, 3950];
    const f = freqs[cutIndex % freqs.length];
    this.scheduleSteelPing(ctx, bus, now, f, 0.2, 0.34);
    this.scheduleSteelPing(ctx, bus, now + 0.008, f * 1.41, 0.12, 0.26);

    const tear = this.createNoiseSource(ctx, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(3600 - cutIndex * 400, now);
    hp.frequency.exponentialRampToValueAtTime(680, now + 0.22);
    hp.Q.value = 2.4;
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.0001, now);
    tGain.gain.linearRampToValueAtTime(0.36, now + 0.008);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    tear.connect(hp).connect(tGain).connect(bus);
    tear.start(now);
    tear.stop(now + 0.26);

    if (cutIndex === 2) {
      // Final dimensional collapse thump
      const sub = ctx.createOscillator();
      const sGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(125, now);
      sub.frequency.exponentialRampToValueAtTime(30, now + 0.42);
      sGain.gain.setValueAtTime(0.0001, now);
      sGain.gain.linearRampToValueAtTime(0.5, now + 0.01);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
      sub.connect(sGain).connect(bus);
      sub.start(now);
      sub.stop(now + 0.48);
    }
  }

  public playPostureInsufficient(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // Subtle crisp wooden clack (non-annoying negative feedback)
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(135, now + 0.065);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    osc.connect(g).connect(bus);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playDefeatFinisher(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // Heavy climactic finishing blow + long temple bronze bell
    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(130, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.65);
    sGain.gain.setValueAtTime(0.0001, now);
    sGain.gain.linearRampToValueAtTime(0.58, now + 0.012);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
    sub.connect(sGain).connect(bus);
    sub.start(now);
    sub.stop(now + 0.75);

    this.scheduleSteelPing(ctx, bus, now, 311, 0.18, 1.15);
    this.scheduleSteelPing(ctx, bus, now + 0.01, 622, 0.13, 0.9);
    this.scheduleSteelPing(ctx, bus, now + 0.02, 1180, 0.1, 0.55);
  }

  public playVictoryFanfare(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // Japanese pentatonic ascending resolution (D4 - A4 - B4 - D5 - E5)
    const notes: Array<[number, number, number]> = [
      [293.66, 0.0, 0.55],
      [440.0, 0.09, 0.6],
      [493.88, 0.18, 0.65],
      [587.33, 0.28, 0.95],
      [880.0, 0.28, 0.85],
    ];
    for (const [freq, delay, dur] of notes) {
      this.schedulePluck(ctx, bus, now + delay, freq, 0.15, dur);
    }
  }

  public playDefeatToll(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;

    // Somber descending temple bell toll (D4 -> C4 -> A3)
    this.schedulePluck(ctx, bus, now, 293.66, 0.14, 0.65);
    this.schedulePluck(ctx, bus, now + 0.2, 261.63, 0.13, 0.75);
    this.schedulePluck(ctx, bus, now + 0.42, 220.0, 0.16, 1.1);
  }

  // =========================================================================
  // UI SFX
  // =========================================================================

  public playUiSelect(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;
    this.schedulePluck(ctx, bus, now, 587.33, 0.1, 0.13);
  }

  public playUiConfirm(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;
    this.schedulePluck(ctx, bus, now, 587.33, 0.12, 0.18);
    this.schedulePluck(ctx, bus, now + 0.055, 880.0, 0.14, 0.28);
  }

  public playUiClick(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;
    this.schedulePluck(ctx, bus, now, 493.88, 0.09, 0.11);
  }

  public playUiBack(): void {
    const out = this.prepareSfx();
    if (!out) return;
    const { ctx, bus, now } = out;
    this.schedulePluck(ctx, bus, now, 392.0, 0.1, 0.15);
    this.schedulePluck(ctx, bus, now + 0.045, 293.66, 0.09, 0.16);
  }

  // =========================================================================
  // INTERNAL SYNTHESIS HELPERS
  // =========================================================================

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;

    try {
      const ctx = new AudioCtxCtor();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.16;

      const master = ctx.createGain();
      const sfx = ctx.createGain();
      const bgm = ctx.createGain();
      const bgmFilter = ctx.createBiquadFilter();
      bgmFilter.type = 'lowpass';
      bgmFilter.frequency.value = 20000;
      bgmFilter.Q.value = 0.7;
      const bgmDuck = ctx.createGain();
      bgmDuck.gain.value = 1;
      const ambient = ctx.createGain();

      sfx.connect(master);
      bgmDuck.connect(bgmFilter).connect(bgm).connect(master);
      ambient.connect(master);
      master.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.sfxGain = sfx;
      this.bgmGain = bgm;
      this.bgmFilter = bgmFilter;
      this.bgmDuckGain = bgmDuck;
      this.ambientGain = ambient;
      this.buildNoiseBuffers(ctx);
      this.syncBusGains();
      this.decodeAllAssets(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private prepareSfx(): { ctx: AudioContext; bus: GainNode; now: number } | null {
    if (this.muted || this.sfxVolume <= 0.001) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return null;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return { ctx, bus: this.sfxGain, now: ctx.currentTime };
  }

  private startNocturnalAmbience(ctx: AudioContext): void {
    if (this.ambientStarted || !this.ambientGain || !this.pinkNoiseBuffer) return;
    this.ambientStarted = true;

    // Gentle moonlit temple breeze (pink noise through slow LFO-swept bandpass)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.pinkNoiseBuffer;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.6;
    this.ambientFilter = windFilter;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.24;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 140;
    lfo.connect(lfoDepth).connect(windFilter.frequency);

    windSrc.connect(windFilter).connect(windGain).connect(this.ambientGain);
    windSrc.start();
    lfo.start();

    // High airy sakura rustle layer
    const rustleSrc = ctx.createBufferSource();
    rustleSrc.buffer = this.pinkNoiseBuffer;
    rustleSrc.loop = true;
    const rustleFilter = ctx.createBiquadFilter();
    rustleFilter.type = 'bandpass';
    rustleFilter.frequency.value = 1650;
    rustleFilter.Q.value = 3.4;
    const rustleGain = ctx.createGain();
    rustleGain.gain.value = 0.045;

    const lfo2 = ctx.createOscillator();
    lfo2.type = 'sine';
    lfo2.frequency.value = 0.09;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 0.025;
    lfo2.connect(lfo2Gain).connect(rustleGain.gain);

    rustleSrc.connect(rustleFilter).connect(rustleGain).connect(this.ambientGain);
    rustleSrc.start();
    lfo2.start();
  }

  private buildNoiseBuffers(ctx: AudioContext): void {
    const length = ctx.sampleRate * 2;

    const white = ctx.createBuffer(1, length, ctx.sampleRate);
    const wData = white.getChannelData(0);
    for (let i = 0; i < length; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    this.whiteNoiseBuffer = white;

    const pink = ctx.createBuffer(1, length, ctx.sampleRate);
    const pData = pink.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.09;
      b6 = w * 0.115926;
    }
    this.pinkNoiseBuffer = pink;
  }

  private createNoiseSource(ctx: AudioContext, usePink: boolean): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = usePink ? this.pinkNoiseBuffer : this.whiteNoiseBuffer;
    src.loop = true;
    return src;
  }

  private scheduleSteelPing(
    ctx: AudioContext,
    bus: GainNode,
    startTime: number,
    freq: number,
    peak: number,
    durationSec: number
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.985, startTime + durationSec);

    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peak, startTime + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(g).connect(bus);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
  }

  private schedulePluck(
    ctx: AudioContext,
    bus: GainNode,
    startTime: number,
    freq: number,
    peak: number,
    durationSec: number
  ): void {
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, startTime);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(freq * 5.5, startTime);
    lp.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 1.4), startTime + durationSec);

    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peak, startTime + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.35;

    osc.connect(lp);
    osc2.connect(harmonicGain).connect(lp);
    lp.connect(g).connect(bus);

    osc.start(startTime);
    osc2.start(startTime);
    osc.stop(startTime + durationSec + 0.03);
    osc2.stop(startTime + durationSec + 0.03);
  }

  // =========================================================================
  // PRELOADED AUDIO ASSETS & BATTLE BGM HELPERS
  // =========================================================================

  private ensureAssetFetched(relativePath: string): Promise<ArrayBuffer | null> {
    const existing = this.rawAudioFetchPromises.get(relativePath);
    if (existing) return existing;

    const url = resolveAudioAssetUrl(relativePath);
    const promise = fetch(url)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} for ${url}`);
        }
        return res.arrayBuffer();
      })
      .catch((err) => {
        console.warn(`[AudioManager] Failed to load audio asset "${relativePath}":`, err);
        this.rawAudioFetchPromises.delete(relativePath);
        return null;
      });

    this.rawAudioFetchPromises.set(relativePath, promise);
    return promise;
  }

  private decodeAllAssets(ctx: AudioContext): void {
    const paths = [
      AUDIO_ASSET_PATHS.battleBgm,
      AUDIO_ASSET_PATHS.np.musashi,
      AUDIO_ASSET_PATHS.np.kojirou,
    ];
    for (const path of paths) {
      void this.decodeAsset(ctx, path);
    }
  }

  private async decodeAsset(ctx: AudioContext, relativePath: string): Promise<void> {
    if (this.decodedBuffers.has(relativePath) || this.decodeInFlight.has(relativePath)) {
      return;
    }
    this.decodeInFlight.add(relativePath);

    try {
      const raw = await this.ensureAssetFetched(relativePath);
      if (!raw) return;
      // Copy buffer before decodeAudioData because it detaches the input ArrayBuffer
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      this.decodedBuffers.set(relativePath, decoded);

      if (
        relativePath === AUDIO_ASSET_PATHS.battleBgm &&
        this.battleBgmWanted &&
        !this.activeBgm
      ) {
        this.tryStartBattleBgmNow();
      }
    } catch (err) {
      console.warn(`[AudioManager] Failed to decode audio asset "${relativePath}":`, err);
    } finally {
      this.decodeInFlight.delete(relativePath);
    }
  }

  private tryStartBattleBgmNow(): void {
    if (!this.ctx || !this.bgmDuckGain || this.activeBgm) return;
    const buffer = this.decodedBuffers.get(AUDIO_ASSET_PATHS.battleBgm);
    if (!buffer) return;

    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const fadeGain = this.ctx.createGain();
    fadeGain.gain.setValueAtTime(0.0001, now);
    fadeGain.gain.linearRampToValueAtTime(1, now + 0.35);

    source.connect(fadeGain).connect(this.bgmDuckGain);
    const playback: ActiveBgmPlayback = { source, fadeGain };
    this.activeBgm = playback;

    source.onended = () => {
      if (this.activeBgm === playback) {
        this.activeBgm = null;
      }
      try {
        source.disconnect();
        fadeGain.disconnect();
      } catch {
        // Already disconnected
      }
    };

    source.start(now);
  }

  private fadeOutAndStopBgmInstance(playback: ActiveBgmPlayback, fadeOutSec: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.03, fadeOutSec);
    try {
      playback.fadeGain.gain.cancelScheduledValues(now);
      playback.fadeGain.gain.setValueAtTime(Math.max(0.0001, playback.fadeGain.gain.value), now);
      playback.fadeGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      playback.source.stop(now + dur + 0.02);
    } catch {
      // Source may have already ended
    }
  }

  private duckBgmForNp(clipDurationSec: number): void {
    if (!this.ctx || !this.bgmDuckGain) return;
    const now = this.ctx.currentTime;
    const holdUntil = now + Math.max(0.5, clipDurationSec - 0.75);
    const restoreAt = now + Math.max(0.9, clipDurationSec);

    this.bgmDuckGain.gain.cancelScheduledValues(now);
    this.bgmDuckGain.gain.setValueAtTime(this.bgmDuckGain.gain.value, now);
    this.bgmDuckGain.gain.linearRampToValueAtTime(NP_BGM_DUCK_RATIO, now + 0.14);
    this.bgmDuckGain.gain.setValueAtTime(NP_BGM_DUCK_RATIO, holdUntil);
    this.bgmDuckGain.gain.linearRampToValueAtTime(1, restoreAt);
  }

  private restoreBgmDuck(rampSec: number): void {
    if (!this.ctx || !this.bgmDuckGain) return;
    const now = this.ctx.currentTime;
    this.bgmDuckGain.gain.cancelScheduledValues(now);
    this.bgmDuckGain.gain.setValueAtTime(this.bgmDuckGain.gain.value, now);
    this.bgmDuckGain.gain.linearRampToValueAtTime(1, now + Math.max(0.04, rampSec));
  }

  private computeAmbientTargetGain(): number {
    if (this.paused) return this.ambientVolume * 0.3;
    return this.battleBgmWanted ? this.ambientVolume * 0.45 : this.ambientVolume;
  }

  private syncBusGains(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    const masterTarget = this.muted ? 0 : 1;
    const ambTarget = this.computeAmbientTargetGain();
    const bgmTarget =
      (this.paused ? this.musicVolume * 0.42 : this.musicVolume) * BGM_HEADROOM_GAIN;

    this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.025);
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.025);
    this.ambientGain.gain.setTargetAtTime(ambTarget, now, 0.06);

    if (this.bgmGain) {
      this.bgmGain.gain.setTargetAtTime(bgmTarget, now, 0.05);
    }
  }

  private loadPrefs(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
      if (typeof parsed.muted === 'boolean') this.muted = parsed.muted;
      if (typeof parsed.sfxVolume === 'number' && Number.isFinite(parsed.sfxVolume)) {
        this.sfxVolume = Math.max(0, Math.min(1, parsed.sfxVolume));
      }
      if (typeof parsed.musicVolume === 'number' && Number.isFinite(parsed.musicVolume)) {
        this.musicVolume = Math.max(0, Math.min(1, parsed.musicVolume));
      }
      if (typeof parsed.ambientVolume === 'number' && Number.isFinite(parsed.ambientVolume)) {
        this.ambientVolume = Math.max(0, Math.min(1, parsed.ambientVolume));
      }
    } catch {
      // Ignore storage errors in private/restricted browsers
    }
  }

  private savePrefs(): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.getPrefs()));
    } catch {
      // Ignore storage errors
    }
  }

  private notifyListeners(): void {
    const prefs = this.getPrefs();
    for (const cb of this.listeners) {
      cb(prefs);
    }
  }
}
