import type { AudioSideEffect } from '../engine/runtime';
import { resourceCache } from './cache';

class AudioManager {
  private bgmAudio: HTMLAudioElement | null = null;
  private currentBgmUrl: string | null = null;
  private preparedBgm: { url: string; audio: HTMLAudioElement; promise: Promise<void> } | null = null;
  private bgmToken = 0;
  private voiceAudio: HTMLAudioElement | null = null;
  private voiceToken = 0;
  private activeSe = new Map<string, Set<HTMLAudioElement>>();
  private seGeneration = 0;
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
    for (const set of this.activeSe.values()) {
      for (const se of set) {
        se.muted = this.muted;
        se.volume = this.seVolume;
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
          this.stopAll();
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
    if (this.bgmAudio && this.bgmAudio.paused && this.currentBgmUrl) {
      this.bgmAudio.play().catch(() => {});
    }
  }

  /**
   * Pre-buffers a streaming BGM track until the browser has enough media buffered
   * (`canplay` / `HAVE_FUTURE_DATA`) to begin playback immediately without downloading
   * the entire MP3 file up front. Reused seamlessly when `playBgm(url)` is called.
   */
  prepareBgmStream(url: string | null | undefined): Promise<void> {
    if (!url || typeof Audio === 'undefined') return Promise.resolve();
    if (this.currentBgmUrl === url && this.bgmAudio && this.bgmAudio.readyState >= 3) {
      return Promise.resolve();
    }
    if (this.preparedBgm && this.preparedBgm.url === url) {
      return this.preparedBgm.promise;
    }

    this.clearPreparedBgm();

    const audio = new Audio();
    audio.preload = 'auto';
    audio.loop = true;

    const promise = new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        audio.removeEventListener('canplay', done);
        audio.removeEventListener('canplaythrough', done);
        audio.removeEventListener('error', done);
        audio.removeEventListener('abort', done);
        resolve();
      };
      audio.addEventListener('canplay', done, { once: true });
      audio.addEventListener('canplaythrough', done, { once: true });
      audio.addEventListener('error', done, { once: true });
      audio.addEventListener('abort', done, { once: true });
      audio.src = url;
      audio.load();
      if (audio.readyState >= 3) {
        done();
      }
    });

    this.preparedBgm = { url, audio, promise };
    return promise;
  }

  private clearPreparedBgm() {
    if (!this.preparedBgm) return;
    const { audio } = this.preparedBgm;
    this.preparedBgm = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  private startBgmElement(src: string, token: number) {
    if (token !== this.bgmToken) return;
    let audio: HTMLAudioElement;
    if (this.preparedBgm && this.preparedBgm.url === src) {
      audio = this.preparedBgm.audio;
      this.preparedBgm = null;
    } else {
      audio = new Audio();
      audio.preload = 'auto';
      audio.loop = true;
      audio.src = src;
    }
    audio.muted = this.muted;
    audio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
    audio.play().catch(() => {
      // Autoplay may be blocked until first user gesture
    });
    this.bgmAudio = audio;
  }

  playBgm(url: string, scale = 1) {
    this.bgmScale = scale;
    if (this.currentBgmUrl === url && (this.bgmAudio || this.bgmToken > 0)) {
      if (this.bgmAudio) {
        this.bgmAudio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
        if (this.bgmAudio.paused) {
          this.bgmAudio.play().catch(() => {});
        }
      }
      return;
    }
    this.stopBgm();
    this.currentBgmUrl = url;
    const token = ++this.bgmToken;
    // Stream BGM progressively via native HTMLAudioElement HTTP Range requests
    // instead of waiting for full-file Blob download in Cache API.
    this.startBgmElement(url, token);
  }

  stopBgm() {
    this.bgmToken++;
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.removeAttribute('src');
      this.bgmAudio.load();
      this.bgmAudio = null;
    }
    this.currentBgmUrl = null;
  }

  private startSeElement(key: string, src: string, loop: boolean, gen: number) {
    if (gen !== this.seGeneration) return;
    const audio = new Audio(src);
    audio.loop = loop;
    audio.muted = this.muted;
    audio.volume = this.seVolume;
    let set = this.activeSe.get(key);
    if (!set) {
      set = new Set();
      this.activeSe.set(key, set);
    }
    set.add(audio);
    audio.onended = () => {
      const current = this.activeSe.get(key);
      if (current) {
        current.delete(audio);
        if (current.size === 0) this.activeSe.delete(key);
      }
    };
    audio.play().catch(() => {});
  }

  playSe(key: string, url: string, loop = false) {
    const gen = this.seGeneration;
    const syncUrl = resourceCache.getAssetUrl(url);
    if (syncUrl !== url) {
      this.startSeElement(key, syncUrl, loop, gen);
      return;
    }
    resourceCache
      .resolveAssetUrl(url)
      .then((blobUrl) => this.startSeElement(key, blobUrl, loop, gen))
      .catch(() => this.startSeElement(key, url, loop, gen));
  }

  stopSe(key?: string) {
    if (!key) {
      this.seGeneration++;
      for (const set of this.activeSe.values()) {
        for (const se of set) {
          se.pause();
          se.src = '';
        }
      }
      this.activeSe.clear();
      return;
    }
    const set = this.activeSe.get(key);
    if (set) {
      for (const se of set) {
        se.pause();
        se.src = '';
      }
      this.activeSe.delete(key);
    }
  }

  private startVoiceElement(src: string, token: number) {
    if (token !== this.voiceToken) return;
    const audio = new Audio(src);
    audio.muted = this.muted;
    audio.volume = this.voiceVolume;
    audio.play().catch(() => {});
    this.voiceAudio = audio;
  }

  playVoice(url: string) {
    this.stopVoice();
    const token = ++this.voiceToken;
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

  stopVoice() {
    this.voiceToken++;
    if (this.voiceAudio) {
      this.voiceAudio.pause();
      this.voiceAudio.src = '';
      this.voiceAudio = null;
    }
  }

  stopAll() {
    this.clearPreparedBgm();
    this.stopBgm();
    this.stopVoice();
    this.stopSe();
  }
}

export const audioManager = new AudioManager();
