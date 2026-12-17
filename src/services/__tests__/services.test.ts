import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioManager } from '../audio';
import { fetchSvtScripts, getCachedSvtScript } from '../atlasApi';
import { resourceCache } from '../cache';

type ListenerEntry = {
  fn: EventListener;
  once: boolean;
};

class MockAudioElement {
  static instances: MockAudioElement[] = [];

  src: string;
  preload = '';
  loop = false;
  muted = false;
  volume = 1;
  paused = true;
  ended = false;
  readyState = 0;
  error: MediaError | null = null;
  playCalls = 0;
  pauseCalls = 0;
  loadCalls = 0;
  removedSrc = false;

  private listeners = new Map<string, Set<ListenerEntry>>();

  constructor(src = '') {
    this.src = src;
    MockAudioElement.instances.push(this);
  }

  addEventListener(type: string, fn: EventListener, opts?: { once?: boolean } | boolean) {
    const once = typeof opts === 'object' ? Boolean(opts?.once) : false;
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add({ fn, once });
  }

  removeEventListener(type: string, fn: EventListener) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const entry of Array.from(set)) {
      if (entry.fn === fn) set.delete(entry);
    }
  }

  dispatch(type: string) {
    if (type === 'canplay') this.readyState = 3;
    if (type === 'ended') {
      this.ended = true;
      this.paused = true;
    }
    const set = this.listeners.get(type);
    if (!set) return;
    for (const entry of Array.from(set)) {
      if (entry.once) set.delete(entry);
      entry.fn({ type } as Event);
    }
  }

  play(): Promise<void> {
    this.playCalls++;
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.pauseCalls++;
    this.paused = true;
  }

  removeAttribute(attr: string) {
    if (attr === 'src') {
      this.src = '';
      this.removedSrc = true;
    }
  }

  load() {
    this.loadCalls++;
  }
}

class MockImageElement {
  crossOrigin = '';
  decoding = '';
  naturalWidth = 512;
  naturalHeight = 512;
  complete = false;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = '';

  get src() {
    return this._src;
  }

  set src(val: string) {
    this._src = val;
    queueMicrotask(() => {
      this.complete = true;
      this.onload?.();
    });
  }

  decode(): Promise<void> {
    return Promise.resolve();
  }
}

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('AudioManager audit fixes', () => {
  const originalAudio = globalThis.Audio;

  beforeEach(() => {
    MockAudioElement.instances = [];
    (globalThis as unknown as { Audio: unknown }).Audio = MockAudioElement;
    audioManager.stopAll();
    MockAudioElement.instances = [];
  });

  afterEach(() => {
    audioManager.stopAll();
    vi.restoreAllMocks();
    vi.useRealTimers();
    (globalThis as unknown as { Audio: unknown }).Audio = originalAudio;
  });

  it('P0 #7: prepareBgmStream prebuffers into standby without stopping active BGM', () => {
    audioManager.playBgm('https://cdn.example/bgmA.mp3', 1);
    expect(MockAudioElement.instances).toHaveLength(1);
    const bgmA = MockAudioElement.instances[0];
    expect(bgmA.paused).toBe(false);
    expect(bgmA.src).toBe('https://cdn.example/bgmA.mp3');

    // Start prebuffering next track B while A is still actively playing
    void audioManager.prepareBgmStream('https://cdn.example/bgmB.mp3');

    // Active BGM A must NOT be paused or stripped while B is buffering
    expect(bgmA.paused).toBe(false);
    expect(bgmA.removedSrc).toBe(false);
    expect(bgmA.src).toBe('https://cdn.example/bgmA.mp3');
    expect(MockAudioElement.instances).toHaveLength(2);
    const bgmB = MockAudioElement.instances[1];
    expect(bgmB.src).toBe('https://cdn.example/bgmB.mp3');
    expect(bgmB.paused).toBe(true);

    // Promoting standby B only happens when playBgm(B) commits
    bgmB.dispatch('canplay');
    audioManager.playBgm('https://cdn.example/bgmB.mp3', 0.8);
    expect(bgmA.paused).toBe(true);
    expect(bgmB.paused).toBe(false);
    // Should reuse the prebuffered standby instance instead of creating a 3rd Audio
    expect(MockAudioElement.instances).toHaveLength(2);
  });

  it('P0 #7: prepareBgmStream resolves via bounded timeout when stream never fires canplay/error/abort', async () => {
    vi.useFakeTimers();

    let settled = false;
    const p = audioManager.prepareBgmStream('https://cdn.example/ios-hang.mp3').then(() => {
      settled = true;
    });

    // Advance past bounded timeout (e.g. 2.5s - 3s)
    await vi.advanceTimersByTimeAsync(4000);
    expect(settled).toBe(true);
    await p;
  });

  it('P0 #7: prepareBgmStream resolves promptly on stalled or suspend(readyState=0) fallback', async () => {
    let settledStalled = false;
    const p1 = audioManager.prepareBgmStream('https://cdn.example/stalled.mp3').then(() => {
      settledStalled = true;
    });
    const el1 = MockAudioElement.instances[MockAudioElement.instances.length - 1];
    el1.dispatch('stalled');
    await Promise.resolve();
    await Promise.resolve();
    expect(settledStalled).toBe(true);
    await p1;

    let settledSuspend = false;
    const p2 = audioManager.prepareBgmStream('https://cdn.example/suspend.mp3').then(() => {
      settledSuspend = true;
    });
    const el2 = MockAudioElement.instances[MockAudioElement.instances.length - 1];
    el2.readyState = 0;
    el2.dispatch('suspend');
    await Promise.resolve();
    await Promise.resolve();
    expect(settledSuspend).toBe(true);
    await p2;
  });

  it('P1 #26: stopSe(key) cancels in-flight async playSe(key) so stopped looping SE never starts', async () => {
    const url = 'https://cdn.example/se_rain.mp3';
    const pending = deferred<string>();
    vi.spyOn(resourceCache, 'getAssetUrl').mockReturnValue(url);
    vi.spyOn(resourceCache, 'resolveAssetUrl').mockReturnValue(pending.promise);

    audioManager.playSe('se_rain', url, true);
    audioManager.stopSe('se_rain');

    pending.resolve('blob:se_rain');
    await pending.promise;
    await Promise.resolve();
    await Promise.resolve();

    expect(MockAudioElement.instances).toHaveLength(0);
  });

  it('P1 #26: stale in-flight finite playSe(key) after stopSe(key) must not decrement new call pending count', async () => {
    const url1 = 'https://cdn.example/hit1.mp3';
    const url2 = 'https://cdn.example/hit2.mp3';
    const d1 = deferred<string>();
    const d2 = deferred<string>();

    vi.spyOn(resourceCache, 'getAssetUrl').mockImplementation((u) => u);
    vi.spyOn(resourceCache, 'resolveAssetUrl').mockImplementation((u) =>
      u === url1 ? d1.promise : d2.promise
    );

    audioManager.playSe('hit', url1, false);
    audioManager.stopSe('hit');
    audioManager.playSe('hit', url2, false);

    let waitResolved = false;
    const waitP = audioManager.waitForSeEnd('hit').then(() => {
      waitResolved = true;
    });

    // Resolve stale first call — must NOT create audio or resolve waitForSeEnd('hit')
    d1.resolve('blob:hit1');
    await d1.promise;
    await Promise.resolve();
    await Promise.resolve();

    expect(MockAudioElement.instances).toHaveLength(0);
    expect(waitResolved).toBe(false);

    // Resolve second call and end it — now waitForSeEnd('hit') should resolve
    d2.resolve('blob:hit2');
    await d2.promise;
    await Promise.resolve();
    await Promise.resolve();

    expect(MockAudioElement.instances).toHaveLength(1);
    expect(MockAudioElement.instances[0].src).toBe('blob:hit2');
    MockAudioElement.instances[0].dispatch('ended');
    await waitP;
    expect(waitResolved).toBe(true);
  });

  it('P2: syncLoopSe reconciles active looping SEs (starts missing, stops removed)', () => {
    const syncLoopSe = (audioManager as unknown as {
      syncLoopSe?: (active?: Record<string, { url: string; volume: number }> | null) => void;
    }).syncLoopSe;
    expect(typeof syncLoopSe).toBe('function');

    vi.spyOn(resourceCache, 'getAssetUrl').mockImplementation((u) => `blob:${u}`);

    syncLoopSe!.call(audioManager, {
      rain: { url: 'https://cdn.example/rain.mp3', volume: 0.5 },
    });
    expect(MockAudioElement.instances).toHaveLength(1);
    expect(MockAudioElement.instances[0].loop).toBe(true);
    expect(MockAudioElement.instances[0].paused).toBe(false);

    syncLoopSe!.call(audioManager, {});
    expect(MockAudioElement.instances[0].paused).toBe(true);
  });
});

describe('atlasApi fetchSvtScripts negative cache & cooldown fixes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('P1 #22: negative-caches absent charaGraphId as null after [] response and avoids re-fetching', async () => {
    const absentId = 9998001;
    const spy = vi.spyOn(resourceCache, 'fetchJson').mockResolvedValue([]);

    const first = await fetchSvtScripts('JP', [absentId]);
    expect(first.size).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(getCachedSvtScript('JP', absentId)).toBeNull();

    // Second call must hit negative cache without calling fetchJson again
    const second = await fetchSvtScripts('JP', [absentId]);
    expect(second.size).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('P1 #22: suppresses rapid retry storm after API failure with cooldown backoff', async () => {
    vi.useFakeTimers();
    const failingId = 9998002;
    const spy = vi
      .spyOn(resourceCache, 'fetchJson')
      .mockRejectedValue(new Error('HTTP 503 Service Unavailable'));

    await fetchSvtScripts('JP', [failingId]);
    await fetchSvtScripts('JP', [failingId]);
    await fetchSvtScripts('JP', [failingId]);
    await fetchSvtScripts('JP', [failingId]);

    // During cooldown window, should only have attempted once (not 4 times)
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('ResourceCacheManager audit fixes', () => {
  const originalFetch = globalThis.fetch;
  const originalImage = globalThis.Image;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  let blobCounter = 0;
  let revokedUrls: string[] = [];

  beforeEach(async () => {
    blobCounter = 0;
    revokedUrls = [];
    (globalThis as unknown as { Image: unknown }).Image = MockImageElement;
    URL.createObjectURL = vi.fn(() => `blob:mock-${++blobCounter}`);
    URL.revokeObjectURL = vi.fn((u: string) => {
      revokedUrls.push(u);
    });
    await resourceCache.clearAll();
  });

  afterEach(async () => {
    await resourceCache.clearAll();
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
    (globalThis as unknown as { Image: unknown }).Image = originalImage;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('P1 #28: clearAll() increments epoch so stale in-flight fetches cannot resurrect entries', async () => {
    const imgUrl = 'https://cdn.example/epoch-test.png';
    const pendingResp = deferred<Response>();
    globalThis.fetch = vi.fn(() => pendingResp.promise) as unknown as typeof fetch;

    const preloadPromise = resourceCache.preloadAndWait([{ url: imgUrl, kind: 'image' }]);

    // Clear cache while fetch is still in flight
    await resourceCache.clearAll();

    // Now the stale pre-clear fetch completes
    pendingResp.resolve(new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 }));
    await preloadPromise;

    expect(resourceCache.isAllReady([{ url: imgUrl, kind: 'image' }])).toBe(false);
    expect(resourceCache.getDecodedImage(imgUrl)).toBeUndefined();
    expect(resourceCache.getAssetUrl(imgUrl)).toBe(imgUrl);
  });

  it('P1 #28: subscribeInvalidation notifies listeners on clearAll()', async () => {
    const subscribeInvalidation = (resourceCache as unknown as {
      subscribeInvalidation?: (cb: (revokedUrl?: string) => void) => () => void;
    }).subscribeInvalidation;
    expect(typeof subscribeInvalidation).toBe('function');

    const cb = vi.fn();
    const unsub = subscribeInvalidation!.call(resourceCache, cb);
    await resourceCache.clearAll();
    expect(cb).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('P1 #28: evicting decodedImageMem past 120 also removes URL from preloadedUrls', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(new Blob(['img'], { type: 'image/png' }), { status: 200 })
    ) as unknown as typeof fetch;

    const items = Array.from({ length: 125 }, (_, i) => ({
      url: `https://cdn.example/img-${i}.png`,
      kind: 'image' as const,
    }));

    await resourceCache.preloadAndWait(items);

    const oldestUrl = items[0].url;
    expect(resourceCache.getDecodedImage(oldestUrl)).toBeUndefined();
    // Must stay in sync: evicted decoded image must NOT report as ready
    expect(resourceCache.isAllReady([{ url: oldestUrl, kind: 'image' }])).toBe(false);
  });

  it('P1 #28: _1344_626.png fallback alias is evicted from preloadedUrls when fallback blob is evicted', async () => {
    const fsBgUrl = 'https://cdn.example/Back/back100_1344_626.png';
    const stdBgUrl = 'https://cdn.example/Back/back100.png';

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u === fsBgUrl) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(new Blob(['data'], { type: 'image/png' }), { status: 200 });
    }) as unknown as typeof fetch;

    await resourceCache.preloadAndWait([{ url: fsBgUrl, kind: 'image' }]);
    expect(resourceCache.isAllReady([{ url: fsBgUrl, kind: 'image' }])).toBe(true);

    // Preload 205 audio files to push stdBgUrl out of blobUrlMem (MAX_BLOB_URLS = 200)
    const audioItems = Array.from({ length: 205 }, (_, i) => ({
      url: `https://cdn.example/se-${i}.mp3`,
      kind: 'audio' as const,
    }));
    await resourceCache.preloadAndWait(audioItems);

    // stdBgUrl was evicted from blobUrlMem -> its alias fsBgUrl must also be removed from preloadedUrls
    expect(resourceCache.getAssetUrl(stdBgUrl)).toBe(stdBgUrl);
    expect(resourceCache.isAllReady([{ url: fsBgUrl, kind: 'image' }])).toBe(false);
    expect(revokedUrls.length).toBeGreaterThan(0);
  });

  it('P1 #28: transient network errors are not permanently trapped in failedUrls', async () => {
    const url = 'https://cdn.example/transient-voice.mp3';
    let attempt = 0;
    globalThis.fetch = vi.fn(async () => {
      attempt++;
      if (attempt === 1) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(new Blob(['audio'], { type: 'audio/mpeg' }), { status: 200 });
    }) as unknown as typeof fetch;

    await resourceCache.preloadAndWait([{ url, kind: 'audio' }]);
    expect(attempt).toBe(1);

    // Network recovers — retrying preloadAndWait must re-attempt and succeed
    await resourceCache.preloadAndWait([{ url, kind: 'audio' }]);
    expect(attempt).toBe(2);
    expect(resourceCache.isAllReady([{ url, kind: 'audio' }])).toBe(true);
  });
});
