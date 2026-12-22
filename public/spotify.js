let sdkPromise;

async function getAccessToken() {
  const response = await fetch("/api/spotify/token");
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data.accessToken;
}

function loadSDK() {
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://sdk.scdn.co/spotify-player.js";
      const fail = () => {
        clearTimeout(timeout);
        script.remove();
        sdkPromise = undefined;
        reject(new Error("No se pudo cargar el reproductor de Spotify."));
      };
      const timeout = setTimeout(fail, 15000);
      window.onSpotifyWebPlaybackSDKReady = () => {
        clearTimeout(timeout);
        resolve(window.Spotify);
      };
      script.addEventListener("error", fail, { once: true });
      document.head.append(script);
    });
  }
  return sdkPromise;
}

export async function connectSpotify(onError) {
  const Spotify = await loadSDK();
  let deviceId;
  let active;
  let timer;
  let pending = Promise.resolve();
  let revision = 0;
  let initialized = false;
  const player = new Spotify.Player({
    name: "Gilderr",
    volume: .8,
    enableMediaSession: false,
    getOAuthToken: callback => {
      getAccessToken().then(callback).catch(error => onError(error.message));
    },
  });
  player.addListener("ready", ({ device_id }) => {
    deviceId = device_id;
    initialized = true;
  });
  player.addListener("not_ready", () => { deviceId = undefined; });
  player.addListener("account_error", () => onError("Spotify requiere una cuenta Premium."));
  player.addListener("authentication_error", () => onError("No se pudo autenticar el reproductor. Vuelve a conectar Spotify."));
  player.addListener("initialization_error", () => onError("El navegador no pudo iniciar el reproductor de Spotify."));
  player.addListener("playback_error", () => onError("Spotify no pudo reproducir esta pista."));
  player.addListener("autoplay_failed", () => onError("El navegador ha bloqueado el audio. Vuelve a pulsar Escuchar fragmento."));

  const connected = await player.connect();
  if (!connected) throw new Error("No se pudo conectar el reproductor de Spotify.");

  function enqueue(action) {
    const next = pending.then(action);
    pending = next.catch(() => {});
    return next;
  }

  function pause() {
    revision++;
    clearTimeout(timer);
    return enqueue(async () => {
      if (!active) return;
      await player.pause();
      const state = await player.getCurrentState();
      if (state?.track_window.current_track.id === active.trackId) active.position = state.position;
      active = undefined;
    });
  }

  function play(clip, onEnd) {
    const request = ++revision;
    const activation = player.activateElement();
    return enqueue(async () => {
      await activation;
      if (request !== revision) return;
      if (!deviceId) throw new Error(initialized ? "El reproductor de Spotify se ha desconectado." : "Spotify está preparando el reproductor. Vuelve a pulsar Escuchar fragmento.");
      const token = await getAccessToken();
      const headers = { Authorization: `Bearer ${token}` };
      if (clip.start === undefined) {
        const response = await fetch(`https://api.spotify.com/v1/tracks/${clip.trackId}`, { headers });
        const track = response.ok ? await response.json() : null;
        const duration = Number.isFinite(track?.duration_ms) ? track.duration_ms : 30000;
        clip.start = Math.floor(Math.random() * Math.max(duration - 30000, 0));
        clip.end = Math.min(duration, clip.start + 30000);
      }

      if (request !== revision) return;
      const position = clip.position >= clip.start && clip.position < clip.end ? clip.position : clip.start;
      const response = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ uris: [`spotify:track:${clip.trackId}`], position_ms: position }),
      });
      if (!response.ok) {
        if (response.status === 403) throw new Error("Spotify no permite reproducir esta pista con la cuenta conectada. Comprueba Spotify Premium y el acceso de la app.");
        if (response.status === 429) throw new Error("Spotify ha limitado temporalmente la reproducción. Espera un momento e inténtalo otra vez.");
        throw new Error(`Spotify no pudo iniciar la reproducción (${response.status}).`);
      }
      active = clip;
      if (request !== revision) return;
      timer = setTimeout(() => {
        pause().then(() => {
          if (revision !== request + 1) return;
          clip.position = clip.start;
          onEnd();
        }).catch(error => onError(error.message));
      }, clip.end - position);
    });
  }

  return { play, pause };
}
