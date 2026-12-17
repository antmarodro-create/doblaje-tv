// Reproductor de YouTube (IFrame API) para la TV.
// Los trailers se reproducen con el embed oficial de YouTube (sin descargar nada).
// Nota: en el iframe de vista previa de Arena no hay red externa → el caller debe
// mostrar un aviso si loadYouTube() falla.

let apiPromise = null;

export function loadYouTube() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 8000);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      if (typeof prev === 'function') prev();
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      clearTimeout(timer);
      apiPromise = null;
      reject(new Error('script'));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

export class YTPlayer {
  constructor(containerEl, videoId) {
    this.container = containerEl;
    this.videoId = videoId;
    this.player = null;
    this._ready = false;
    this._pending = [];
    this._state = -1;
    this.onEnded = null;
    this.onStateChange = null;
  }

  async load({ width = '100%', height = '100%' } = {}) {
    const YT = await loadYouTube();
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('yt-ready-timeout')), 10000);
      this.player = new YT.Player(this.container, {
        width,
        height,
        videoId: this.videoId,
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          iv_load_policy: 3,
          origin: location.origin
        },
        events: {
          onReady: () => {
            clearTimeout(t);
            this._ready = true;
            this._pending.forEach((fn) => fn());
            this._pending = [];
            resolve();
          },
          onStateChange: (e) => {
            this._state = e.data;
            if (e.data === YT.PlayerState.ENDED && this.onEnded) this.onEnded();
            if (this.onStateChange) this.onStateChange(e.data);
          },
          onError: (e) => {
            console.warn('YouTube error', e.data);
            if (this.onError) this.onError(e.data);
          }
        }
      });
    });
    return this;
  }

  _whenReady(fn) {
    if (this._ready) fn();
    else this._pending.push(fn);
  }

  play() {
    this._whenReady(() => this.player.playVideo());
  }
  pause() {
    this._whenReady(() => this.player.pauseVideo());
  }
  stop() {
    this._whenReady(() => this.player.stopVideo());
  }
  seekTo(sec, allowSeekAhead = true) {
    this._whenReady(() => this.player.seekTo(sec, allowSeekAhead));
  }
  setVolume(v) {
    this._whenReady(() => this.player.setVolume(Math.round(v)));
  }
  mute() {
    this._whenReady(() => this.player.mute());
  }
  unMute() {
    this._whenReady(() => this.player.unMute());
  }
  isMuted() {
    try {
      return this.player && this.player.isMuted();
    } catch {
      return false;
    }
  }
  getCurrentTime() {
    try {
      return this._ready ? this.player.getCurrentTime() : 0;
    } catch {
      return 0;
    }
  }
  getDuration() {
    try {
      return this._ready ? this.player.getDuration() : 0;
    } catch {
      return 0;
    }
  }
  destroy() {
    try {
      this.player && this.player.destroy();
    } catch {}
    this.player = null;
    this._ready = false;
  }
}
