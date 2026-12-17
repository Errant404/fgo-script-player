import type { AudioSideEffect } from '../engine/runtime';
import { resourceCache } from './cache';

const BGM_PREPARE_TIMEOUT_MS = 2500;

export interface LoopSeSpec {
  url?: string;
  assetUrl?: string;
  volume?: number;
}

class AudioManager {
  private bgmAudio: HTMLAudioElement | null = null;
  private currentBgmUrl: string | null = null;
  private bgmPlaying = false;
  private standbyBgmAudio: HTMLAudioElement | null = null;
  private standbyBgmUrl: string | null = null;
  private bgmPrepareWaiters = new Map<HTMLAudioElement, Set<() => void>>();
  private voiceAudio: HTMLAudioElement | null = null;
  private voiceToken = 0;
  private voiceActive = false;
  private voiceEndWaiters = new Set<() => void>();
  private activeSe = new Map<string, Set<HTMLAudioElement>>();
  private activeLoopSeUrls = new Map<string, string>();
  private seScales = new Map<string, number>();
  private seGeneration = 0;
  private seKeyGeneration = new Map<string, number>();
  private pendingSeCounts = new Map<string, number>();
  private seEndWaiters = new Set<{ key?: string; resolve: () => void }>();
  private muted = false;
  private bgmVolume = 0.45;
  private seVolume = 0.7;
  private voiceVolume = 0.9;
  private bgmScale = 1;

  configure(opts: { muted: boolean; bgmVolume: number; seVolume: number; voiceVolume: number }) {
    this.muted = opts.muted;
    this.bgmVolume = opts.bgmVolume;
    this.seVolume = opts.seVolume;
    this.voiceVolume = opts.voiceVolume;
    if (this.bgmAudio) {
      this.bgmAudio.muted = this.muted;
      this.bgmAudio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
    }
    if (this.voiceAudio) {
      this.voiceAudio.muted = this.muted;
      this.voiceAudio.volume = this.voiceVolume;
    }
    for (const [key, set] of this.activeSe.entries()) {
      const scale = this.seScales.get(key) ?? 1;
      for (const se of set) {
        se.muted = this.muted;
        se.volume = Math.max(0, Math.min(1, this.seVolume * scale));
      }
    }
  }

  applyEffects(effects: AudioSideEffect[]) {
    for (const eff of effects) {
      switch (eff.type) {
        case 'bgm':
          if (eff.assetUrl) this.playBgm(eff.assetUrl, eff.volume ?? 1);
          break;
        case 'bgmStop':
          this.stopBgm();
          break;
        case 'bgmVolume':
          this.bgmScale = eff.volume ?? 1;
          if (this.bgmAudio) {
            this.bgmAudio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
          }
          break;
        case 'se':
          if (eff.assetUrl) this.playSe(eff.fileName ?? eff.assetUrl, eff.assetUrl, !!eff.loop);
          break;
        case 'seStop':
          this.stopSe(eff.fileName);
          break;
        case 'seVolume':
          if (eff.fileName && eff.volume !== undefined) {
            this.seScales.set(eff.fileName, eff.volume);
            const set = this.activeSe.get(eff.fileName);
            if (set) {
              for (const se of set) {
                se.volume = Math.max(0, Math.min(1, this.seVolume * eff.volume));
              }
            }
          }
          break;
        case 'voice':
          if (eff.assetUrl) this.playVoice(eff.assetUrl);
          break;
        case 'voiceStop':
          this.stopVoice();
          break;
        case 'soundStopAll':
          this.stopBgm();
          this.stopVoice();
          this.stopSe();
          break;
      }
    }
  }

  syncBgm(bgm: { assetUrl: string; volume: number } | null) {
    if (!bgm) {
      this.stopBgm();
      return;
    }
    this.playBgm(bgm.assetUrl, bgm.volume);
  }

  ensureBgmPlaying() {
    if (this.bgmPlaying && this.bgmAudio?.paused) {
      this.bgmAudio.play().catch(() => {});
    }
  }

  private flushBgmPrepareWaiters(audio: HTMLAudioElement) {
    const waiters = this.bgmPrepareWaiters.get(audio);
    if (!waiters) return;
    this.bgmPrepareWaiters.delete(audio);
    for (const done of Array.from(waiters)) {
      done();
    }
  }

  private clearStandbyBgm() {
    if (this.standbyBgmAudio) {
      const old = this.standbyBgmAudio;
      this.standbyBgmAudio = null;
      this.standbyBgmUrl = null;
      this.flushBgmPrepareWaiters(old);
      old.pause();
      old.removeAttribute('src');
      old.load();
    } else {
      this.standbyBgmUrl = null;
    }
  }

  /**
   * Silently pre-buffers the next upcoming BGM track in the background without
   * interrupting the currently playing BGM, so mid-cutscene BGM cues start with 0ms wait.
   */
  prefetchBgmStream(url: string | null | undefined) {
    if (!url || typeof Audio === 'undefined') return;
    if (url === this.currentBgmUrl || url === this.standbyBgmUrl) return;
    this.clearStandbyBgm();
    const audio = new Audio(url);
    audio.preload = 'auto';
    audio.loop = true;
    audio.muted = this.muted;
    audio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
    this.standbyBgmAudio = audio;
    this.standbyBgmUrl = url;
  }

  private getOrCreateBgm(url: string): HTMLAudioElement {
    if (this.currentBgmUrl === url && this.bgmAudio) {
      return this.bgmAudio;
    }
    this.stopBgm();
    if (this.standbyBgmUrl === url && this.standbyBgmAudio) {
      const promoted = this.standbyBgmAudio;
      this.standbyBgmAudio = null;
      this.standbyBgmUrl = null;
      promoted.muted = this.muted;
      promoted.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
      this.bgmAudio = promoted;
      this.currentBgmUrl = url;
      return promoted;
    }
    const audio = new Audio(url);
    audio.preload = 'auto';
    audio.loop = true;
    audio.muted = this.muted;
    audio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
    this.bgmAudio = audio;
    this.currentBgmUrl = url;
    return audio;
  }

  isBgmStreamReady(url: string | null | undefined): boolean {
    if (!url || typeof Audio === 'undefined') return true;
    if (
      this.currentBgmUrl === url &&
      !!this.bgmAudio &&
      (this.bgmAudio.readyState >= 3 || this.bgmAudio.error !== null)
    ) {
      return true;
    }
    return (
      this.standbyBgmUrl === url &&
      !!this.standbyBgmAudio &&
      (this.standbyBgmAudio.readyState >= 3 || this.standbyBgmAudio.error !== null)
    );
  }

  /**
   * Pre-buffers the streaming BGM element in standby without stopping the currently
   * playing BGM. Races `canplay` against `error`, `abort`, `stalled`, iOS `suspend`
   * (at `readyState === 0`), preemption, and a bounded timeout so loading never deadlocks.
   */
  prepareBgmStream(
    url: string | null | undefined,
    timeoutMs = BGM_PREPARE_TIMEOUT_MS
  ): Promise<void> {
    if (!url || typeof Audio === 'undefined') return Promise.resolve();

    let audio: HTMLAudioElement | null = null;
    if (this.currentBgmUrl === url && this.bgmAudio) {
      audio = this.bgmAudio;
    } else {
      if (this.standbyBgmUrl !== url || !this.standbyBgmAudio) {
        this.prefetchBgmStream(url);
      }
      audio = this.standbyBgmAudio;
    }

    if (!audio || audio.readyState >= 3 || audio.error !== null) {
      return Promise.resolve();
    }

    const target = audio;
    return new Promise<void>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      const onSuspend = () => {
        // On iOS Safari / mobile WebKit, preload='auto' is ignored until .play() in a user gesture,
        // firing `suspend` immediately at HAVE_NOTHING (readyState === 0).
        if (target.readyState === 0) {
          done();
        }
      };

      const done = () => {
        if (settled) return;
        settled = true;
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        target.removeEventListener('canplay', done);
        target.removeEventListener('error', done);
        target.removeEventListener('abort', done);
        target.removeEventListener('stalled', done);
        target.removeEventListener('suspend', onSuspend);
        const set = this.bgmPrepareWaiters.get(target);
        if (set) {
          set.delete(done);
          if (set.size === 0) this.bgmPrepareWaiters.delete(target);
        }
        resolve();
      };

      let set = this.bgmPrepareWaiters.get(target);
      if (!set) {
        set = new Set();
        this.bgmPrepareWaiters.set(target, set);
      }
      set.add(done);

      target.addEventListener('canplay', done, { once: true });
      target.addEventListener('error', done, { once: true });
      target.addEventListener('abort', done, { once: true });
      target.addEventListener('stalled', done, { once: true });
      target.addEventListener('suspend', onSuspend);

      if (timeoutMs > 0) {
        timerId = setTimeout(done, timeoutMs);
      }
    });
  }

  playBgm(url: string, scale = 1) {
    this.bgmScale = scale;
    const audio = this.getOrCreateBgm(url);
    this.bgmPlaying = true;
    audio.muted = this.muted;
    audio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
    if (audio.paused) {
      audio.play().catch(() => {
        // Autoplay may be blocked until first user gesture
      });
    }
  }

  stopBgm() {
    this.bgmPlaying = false;
    if (this.bgmAudio) {
      const old = this.bgmAudio;
      this.bgmAudio = null;
      this.currentBgmUrl = null;
      this.flushBgmPrepareWaiters(old);
      old.pause();
      old.removeAttribute('src');
      old.load();
    } else {
      this.currentBgmUrl = null;
    }
  }

  private resolveVoiceWaiters() {
    this.voiceActive = false;
    if (this.voiceEndWaiters.size === 0) return;
    const list = Array.from(this.voiceEndWaiters);
    this.voiceEndWaiters.clear();
    for (const fn of list) fn();
  }

  private hasActiveFiniteSe(key?: string): boolean {
    if (key) {
      if ((this.pendingSeCounts.get(key) ?? 0) > 0) return true;
      const set = this.activeSe.get(key);
      if (!set) return false;
      for (const se of set) {
        if (!se.loop && !se.ended && !se.error) return true;
      }
      return false;
    }
    for (const count of this.pendingSeCounts.values()) {
      if (count > 0) return true;
    }
    for (const set of this.activeSe.values()) {
      for (const se of set) {
        if (!se.loop && !se.ended && !se.error) return true;
      }
    }
    return false;
  }

  private checkSeWaiters() {
    if (this.seEndWaiters.size === 0) return;
    for (const waiter of Array.from(this.seEndWaiters)) {
      if (!this.hasActiveFiniteSe(waiter.key)) {
        this.seEndWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  }

  private decPendingSe(key: string) {
    const next = (this.pendingSeCounts.get(key) ?? 0) - 1;
    if (next <= 0) this.pendingSeCounts.delete(key);
    else this.pendingSeCounts.set(key, next);
  }

  private startSeElement(
    key: string,
    src: string,
    loop: boolean,
    gen: number,
    keyGen: number,
    trackedPending: boolean
  ) {
    if (gen !== this.seGeneration || keyGen !== (this.seKeyGeneration.get(key) ?? 0)) {
      return;
    }
    if (trackedPending) this.decPendingSe(key);
    const audio = new Audio(src);
    audio.loop = loop;
    audio.muted = this.muted;
    const scale = this.seScales.get(key) ?? 1;
    audio.volume = Math.max(0, Math.min(1, this.seVolume * scale));
    let set = this.activeSe.get(key);
    if (!set) {
      set = new Set();
      this.activeSe.set(key, set);
    }
    set.add(audio);
    const cleanup = () => {
      const current = this.activeSe.get(key);
      if (current) {
        current.delete(audio);
        if (current.size === 0) {
          this.activeSe.delete(key);
          if (loop) this.activeLoopSeUrls.delete(key);
        }
      }
      this.checkSeWaiters();
    };
    audio.addEventListener('ended', cleanup, { once: true });
    audio.addEventListener('error', cleanup, { once: true });
    audio.addEventListener('abort', cleanup, { once: true });
    audio.play().catch(cleanup);
  }

  playSe(key: string, url: string, loop = false) {
    const gen = this.seGeneration;
    const keyGen = this.seKeyGeneration.get(key) ?? 0;
    if (loop) {
      this.activeLoopSeUrls.set(key, url);
    }
    const syncUrl = resourceCache.getAssetUrl(url);
    if (syncUrl !== url) {
      this.startSeElement(key, syncUrl, loop, gen, keyGen, false);
      return;
    }
    if (!loop) {
      this.pendingSeCounts.set(key, (this.pendingSeCounts.get(key) ?? 0) + 1);
    }
    resourceCache
      .resolveAssetUrl(url)
      .then((blobUrl) => this.startSeElement(key, blobUrl, loop, gen, keyGen, !loop))
      .catch(() => this.startSeElement(key, url, loop, gen, keyGen, !loop));
  }

  /**
   * Reconciles active looping ambient SEs against a target snapshot (used after rollback,
   * seek, or resume so looping SEs aren't permanently silenced or left dangling).
   */
  syncLoopSe(active?: Record<string, LoopSeSpec> | null) {
    const desired = active ?? {};

    // Stop any active or in-flight looping SE that is no longer desired or changed URL
    const existingLoopKeys = new Set<string>(this.activeLoopSeUrls.keys());
    for (const [key, set] of this.activeSe.entries()) {
      for (const se of set) {
        if (se.loop) {
          existingLoopKeys.add(key);
          break;
        }
      }
    }

    for (const key of existingLoopKeys) {
      const spec = desired[key];
      const targetUrl = spec?.url ?? spec?.assetUrl;
      if (!targetUrl || this.activeLoopSeUrls.get(key) !== targetUrl) {
        this.stopSe(key);
      }
    }

    // Start missing looping SEs and sync volumes for kept ones
    for (const [key, spec] of Object.entries(desired)) {
      const targetUrl = spec?.url ?? spec?.assetUrl;
      if (!targetUrl) continue;
      const vol = spec.volume ?? 1;
      this.seScales.set(key, vol);
      const set = this.activeSe.get(key);
      if (this.activeLoopSeUrls.get(key) === targetUrl && set && set.size > 0) {
        for (const se of set) {
          se.muted = this.muted;
          se.volume = Math.max(0, Math.min(1, this.seVolume * vol));
        }
      } else {
        this.playSe(key, targetUrl, true);
      }
    }
  }

  waitForSeEnd(key?: string): Promise<void> {
    if (typeof Audio === 'undefined' || !this.hasActiveFiniteSe(key)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.seEndWaiters.add({ key, resolve });
    });
  }

  stopSe(key?: string) {
    if (!key) {
      this.seGeneration++;
      this.seKeyGeneration.clear();
      this.activeLoopSeUrls.clear();
      this.pendingSeCounts.clear();
      for (const set of this.activeSe.values()) {
        for (const se of set) {
          se.pause();
          se.src = '';
        }
      }
      this.activeSe.clear();
      this.seScales.clear();
      this.checkSeWaiters();
      return;
    }
    this.seKeyGeneration.set(key, (this.seKeyGeneration.get(key) ?? 0) + 1);
    this.activeLoopSeUrls.delete(key);
    this.seScales.delete(key);
    this.pendingSeCounts.delete(key);
    const set = this.activeSe.get(key);
    if (set) {
      for (const se of set) {
        se.pause();
        se.src = '';
      }
      this.activeSe.delete(key);
    }
    this.checkSeWaiters();
  }

  private startVoiceElement(src: string, token: number) {
    if (token !== this.voiceToken) return;
    const audio = new Audio(src);
    audio.muted = this.muted;
    audio.volume = this.voiceVolume;
    const finish = () => {
      if (token === this.voiceToken) {
        this.resolveVoiceWaiters();
      }
    };
    audio.addEventListener('ended', finish, { once: true });
    audio.addEventListener('error', finish, { once: true });
    audio.addEventListener('abort', finish, { once: true });
    this.voiceAudio = audio;
    audio.play().catch(finish);
  }

  playVoice(url: string) {
    this.stopVoice();
    const token = ++this.voiceToken;
    this.voiceActive = true;
    const syncUrl = resourceCache.getAssetUrl(url);
    if (syncUrl !== url) {
      this.startVoiceElement(syncUrl, token);
      return;
    }
    resourceCache
      .resolveAssetUrl(url)
      .then((blobUrl) => this.startVoiceElement(blobUrl, token))
      .catch(() => this.startVoiceElement(url, token));
  }

  waitForVoiceEnd(): Promise<void> {
    if (
      typeof Audio === 'undefined' ||
      !this.voiceActive ||
      this.voiceAudio?.ended ||
      this.voiceAudio?.error
    ) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.voiceEndWaiters.add(resolve);
    });
  }

  stopVoice() {
    this.voiceToken++;
    if (this.voiceAudio) {
      this.voiceAudio.pause();
      this.voiceAudio.src = '';
      this.voiceAudio = null;
    }
    this.resolveVoiceWaiters();
  }

  stopAll() {
    this.stopBgm();
    this.clearStandbyBgm();
    this.stopVoice();
    this.stopSe();
  }
}

export const audioManager = new AudioManager();
