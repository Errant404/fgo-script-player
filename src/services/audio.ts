import type { AudioSideEffect } from '../engine/runtime';

class AudioManager {
  private bgmAudio: HTMLAudioElement | null = null;
  private currentBgmUrl: string | null = null;
  private voiceAudio: HTMLAudioElement | null = null;
  private activeSe = new Map<string, HTMLAudioElement>();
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
    for (const se of this.activeSe.values()) {
      se.muted = this.muted;
      se.volume = this.seVolume;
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
            const se = this.activeSe.get(eff.fileName);
            if (se) {
              se.volume = Math.max(0, Math.min(1, this.seVolume * eff.volume));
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

  playBgm(url: string, scale = 1) {
    this.bgmScale = scale;
    if (this.currentBgmUrl === url && this.bgmAudio) {
      this.bgmAudio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
      if (this.bgmAudio.paused) {
        this.bgmAudio.play().catch(() => {});
      }
      return;
    }
    this.stopBgm();
    this.currentBgmUrl = url;
    const audio = new Audio(url);
    audio.loop = true;
    audio.muted = this.muted;
    audio.volume = Math.max(0, Math.min(1, this.bgmVolume * this.bgmScale));
    audio.play().catch(() => {
      // Autoplay may be blocked until first user gesture
    });
    this.bgmAudio = audio;
  }

  stopBgm() {
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.src = '';
      this.bgmAudio = null;
    }
    this.currentBgmUrl = null;
  }

  playSe(key: string, url: string, loop = false) {
    const audio = new Audio(url);
    audio.loop = loop;
    audio.muted = this.muted;
    audio.volume = this.seVolume;
    audio.onended = () => {
      this.activeSe.delete(key);
    };
    this.activeSe.set(key, audio);
    audio.play().catch(() => {});
  }

  stopSe(key?: string) {
    if (!key) {
      for (const se of this.activeSe.values()) {
        se.pause();
        se.src = '';
      }
      this.activeSe.clear();
      return;
    }
    const se = this.activeSe.get(key);
    if (se) {
      se.pause();
      se.src = '';
      this.activeSe.delete(key);
    }
  }

  playVoice(url: string) {
    this.stopVoice();
    const audio = new Audio(url);
    audio.muted = this.muted;
    audio.volume = this.voiceVolume;
    audio.play().catch(() => {});
    this.voiceAudio = audio;
  }

  stopVoice() {
    if (this.voiceAudio) {
      this.voiceAudio.pause();
      this.voiceAudio.src = '';
      this.voiceAudio = null;
    }
  }

  stopAll() {
    this.stopBgm();
    this.stopVoice();
    this.stopSe();
  }
}

export const audioManager = new AudioManager();
