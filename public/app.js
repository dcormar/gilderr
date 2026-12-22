import { demoTracks, renderMelody } from "./demo.js";
import { loadLocalTracks, loadSpotifyTracks, matchGuess, normalize, shuffle } from "./round.js";
import { connectSpotify } from "./spotify.js";

const element = id => document.getElementById(id);
const setup = element("setup");
const setupForm = element("setup-form");
const setupError = element("setup-error");
const game = element("game");
const guessForm = element("guess");
const fields = ["title", "artist", "year"];
const labels = { title: "canción", artist: "artista", year: "año" };
const audio = new Audio();
const playButton = element("play");
const pauseButton = element("pause");

let players = [];
let tracks = [];
let round = 0;
let answers = [];
let stage = "setup";
let skippedTracks = 0;
let audioUrl = "";
let previewStart = null;
let previewEnd = 0;
let playbackRequest = 0;
let spotifyConnected = false;
let spotify;
let spotifyClip;
let missingReason;

function showAudioStatus(message) {
  element("audio-status").textContent = message;
  element("audio-status").hidden = !message;
}

function stopAudio() {
  playbackRequest++;
  audio.pause();
  if (spotifyClip) {
    spotify.pause().catch(() => showAudioStatus("No se pudo pausar el reproductor de Spotify."));
  }
  playButton.disabled = false;
  pauseButton.disabled = true;
}

function clearAudio() {
  stopAudio();
  spotifyClip = null;
  audio.removeAttribute("src");
  audio.load();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = "";
  previewStart = null;
  previewEnd = 0;
}

function prepareAudio(track) {
  clearAudio();
  playButton.textContent = "Escuchar fragmento";
  if (track.spotifyId) {
    spotifyClip = { trackId: track.spotifyId };
    return;
  }
  audioUrl = URL.createObjectURL(track.file || renderMelody(track));
  audio.src = audioUrl;
}

audio.addEventListener("loadedmetadata", () => {
  if (!Number.isFinite(audio.duration)) return;
  previewStart = Math.random() * Math.max(audio.duration - 30, 0);
  previewEnd = Math.min(audio.duration, previewStart + 30);
  audio.currentTime = previewStart;
});

async function playPreview() {
  if (!["answering", "ready"].includes(stage)) return;
  const request = ++playbackRequest;
  showAudioStatus("");
  playButton.disabled = true;
  pauseButton.disabled = false;
  try {
    if (spotifyClip) {
      await spotify.play(spotifyClip, finishPreview);
    } else {
      await audio.play();
    }
  } catch (error) {
    if (request !== playbackRequest) return;
    stopAudio();
    showAudioStatus(spotifyClip ? error.message
      : "No se pudo reproducir este archivo. Puedes pasar los turnos y continuar con la siguiente pista.");
  }
}

function finishPreview() {
  stopAudio();
  if (previewStart !== null) audio.currentTime = previewStart;
  playButton.textContent = "Repetir fragmento";
  showAudioStatus("Fragmento terminado.");
}

function updateScores() {
  const scores = [...players].sort((first, second) => second.points - first.points);
  element("scores").replaceChildren(...scores.map(player => {
    const row = document.createElement("li");
    const points = document.createElement("strong");
    points.textContent = `${player.points} ${player.points === 1 ? "punto" : "puntos"}`;
    const name = document.createElement("span");
    name.textContent = player.name;
    row.append(points, name);
    return row;
  }));
}

function updateTurn(focus = false) {
  element("turn").textContent = `Turno de ${players[answers.length].name}`;
  if (focus) element("turn").focus();
}

function beginRound() {
  stage = "answering";
  answers = [];
  guessForm.reset();
  guessForm.hidden = false;
  element("playback").hidden = false;
  element("reveal").hidden = true;
  element("result").hidden = true;
  element("winner").hidden = true;
  element("round").textContent = `Ronda ${round + 1} de ${tracks.length}`;
  const missingMessage = skippedTracks === 1
    ? `Se omitió una pista del TSV: ${missingReason}.`
    : `Se omitieron ${skippedTracks} pistas del TSV: ${missingReason}.`;
  showAudioStatus(round === 0 && skippedTracks ? missingMessage : "");
  prepareAudio(tracks[round]);
  updateTurn();
  element("round").focus();
}

function recordGuess(guess) {
  if (stage !== "answering") return;
  answers.push(guess);
  guessForm.reset();
  if (answers.length < players.length) {
    updateTurn(true);
    return;
  }
  stage = "ready";
  guessForm.hidden = true;
  element("reveal").hidden = false;
  element("reveal").focus();
}

function revealRound() {
  if (stage !== "ready") return;
  stage = "revealed";
  stopAudio();
  showAudioStatus("");
  const track = tracks[round];
  element("solution").textContent = track.title;
  element("solution-details").textContent = `${track.artist} · ${track.year}`;
  const resultRows = players.map((player, index) => {
    const matches = matchGuess(track, answers[index]);
    const correct = fields.filter(field => matches[field]);
    player.points += correct.length;
    const row = document.createElement("li");
    row.textContent = `${player.name}: +${correct.length}`;
    if (correct.length) row.textContent += ` · ${correct.map(field => labels[field]).join(", ")}`;
    return row;
  });
  updateScores();
  element("round-scores").replaceChildren(...resultRows);
  element("playback").hidden = true;
  element("reveal").hidden = true;
  element("result").hidden = false;
  element("next").textContent = round + 1 < tracks.length ? "Siguiente ronda" : "Ver resultado final";
  element("solution").focus();
}

function nextRound() {
  if (stage !== "revealed") return;
  round++;
  if (round < tracks.length) {
    beginRound();
    return;
  }

  stage = "finished";
  clearAudio();
  element("result").hidden = true;
  element("round").textContent = "Partida terminada";
  const highest = Math.max(...players.map(player => player.points));
  const winners = players.filter(player => player.points === highest).map(player => player.name);
  const winner = element("winner");
  winner.textContent = players.length === 1 ? `Puntuación final: ${highest} de ${tracks.length * 3}.`
    : winners.length === 1 ? `Gana ${winners[0]} con ${highest} ${highest === 1 ? "punto" : "puntos"}.`
    : `Empate a ${highest} ${highest === 1 ? "punto" : "puntos"} entre ${winners.join(", ")}.`;
  winner.hidden = false;
  element("round").focus();
}

function updateSource() {
  const source = setupForm.elements.source.value;
  const custom = source === "files";
  element("import").hidden = !custom;
  element("demo-hint").hidden = source !== "demo";
  element("spotify-options").hidden = source !== "spotify";
  element("playlist").required = custom;
  element("files").required = custom;
}

setupForm.addEventListener("change", updateSource);

async function checkSpotify() {
  const status = element("spotify-status");
  try {
    const response = await fetch("/api/spotify/status");
    if (!response.ok) throw new Error();
    const { configured, connected } = await response.json();
    element("spotify-login").hidden = !configured;
    if (!configured) {
      status.textContent = "Spotify aún no está configurado en este servidor.";
      if (setupForm.elements.source.value === "spotify") {
        setupForm.elements.source.value = "demo";
        updateSource();
      }
      return;
    }
    if (!connected) {
      status.textContent = new URLSearchParams(location.search).get("spotify") === "error"
        ? "La conexión con Spotify no se completó."
        : "Conecta tu Spotify Premium para escuchar las canciones.";
      return;
    }

    spotifyConnected = true;
    status.textContent = "Spotify conectado.";
    element("spotify-login").textContent = "Volver a conectar Spotify";
    element("spotify-library").hidden = false;
    const playlistsResponse = await fetch("/api/spotify/playlists");
    if (!playlistsResponse.ok) throw new Error();
    const { playlists } = await playlistsResponse.json();
    const picker = element("spotify-playlist");
    if (!playlists.length) {
      picker.append(new Option("Selecciona un TSV", ""));
      return;
    }
    for (const name of playlists) picker.append(new Option(name.replace(/\.tsv$/i, ""), name));
  } catch {
    status.textContent = spotifyConnected
      ? "No se pudieron cargar las playlists guardadas. Puedes elegir un archivo TSV."
      : "No se pudo comprobar la conexión con Spotify.";
  }
}

async function readPlaylist(file) {
  if (file.size > 200 * 1024) throw new Error("El TSV debe ocupar como máximo 200 KB.");
  return file.text();
}

async function getSpotifyPlaylist() {
  const file = element("spotify-file").files[0];
  if (file) return readPlaylist(file);
  const name = element("spotify-playlist").value;
  if (!name) throw new Error("Selecciona una playlist guardada o un archivo TSV.");
  const response = await fetch(`/api/spotify/playlist?name=${encodeURIComponent(name)}`);
  if (!response.ok) throw new Error("No se pudo cargar la playlist de Spotify.");
  return response.text();
}

element("generate-playlist").addEventListener("click", async () => {
  const button = element("generate-playlist");
  const start = element("start");
  const prompt = element("playlist-prompt").value.trim();
  const status = element("generation-status");
  status.hidden = false;
  if (!prompt) {
    status.textContent = "Escribe qué música quieres incluir.";
    element("playlist-prompt").focus();
    return;
  }
  button.disabled = true;
  start.disabled = true;
  status.textContent = "Generando la lista y buscando las canciones en Spotify…";
  try {
    const response = await fetch("/api/spotify/playlist/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    const picker = element("spotify-playlist");
    picker.add(new Option(data.name.replace(/\.tsv$/i, ""), data.name), 0);
    picker.value = data.name;
    element("spotify-file").value = "";
    const skipped = data.omitted ? ` · ${data.omitted} sin coincidencia fiable` : "";
    status.textContent = `${data.count} ${data.count === 1 ? "canción lista" : "canciones listas"} · ${data.model}${skipped}`;
  } catch (error) {
    status.textContent = error.message || "No se pudo generar la playlist.";
  } finally {
    button.disabled = false;
    start.disabled = false;
  }
});

setupForm.addEventListener("submit", async event => {
  event.preventDefault();
  const start = element("start");
  if (stage !== "setup" || start.disabled) return;
  start.disabled = true;
  setupError.hidden = true;
  try {
    const names = element("players").value.split("\n").map(name => name.trim()).filter(Boolean);
    const namesForComparison = new Set(names.map(normalize));
    if (names.length < 1 || names.length > 12 || names.some(name => name.length > 40)) {
      throw new Error("Indica entre 1 y 12 jugadores con nombres de hasta 40 caracteres.");
    }
    if (namesForComparison.size !== names.length) throw new Error("Usa un nombre distinto para cada jugador.");

    let selected = demoTracks;
    skippedTracks = 0;
    const source = setupForm.elements.source.value;
    if (source === "files") {
      const tsv = await readPlaylist(element("playlist").files[0]);
      const imported = loadLocalTracks(tsv, element("files").files);
      ({ tracks: selected, missing: skippedTracks } = imported);
      missingReason = "faltaba el audio";
    } else if (source === "spotify") {
      if (!spotifyConnected) throw new Error("Conecta tu Spotify Premium antes de empezar.");
      const imported = loadSpotifyTracks(await getSpotifyPlaylist());
      ({ tracks: selected, missing: skippedTracks } = imported);
      missingReason = "faltaba un enlace de Spotify válido";
      spotify ||= await connectSpotify(message => {
        if (spotifyClip) {
          stopAudio();
          showAudioStatus(message);
        } else {
          element("spotify-status").textContent = message;
        }
      });
    }
    players = names.map(name => ({ name, points: 0 }));
    tracks = shuffle(selected);
    round = 0;
    updateScores();
    setup.hidden = true;
    game.hidden = false;
    beginRound();
  } catch (error) {
    setupError.textContent = error.message;
    setupError.hidden = false;
  } finally {
    start.disabled = false;
  }
});

guessForm.addEventListener("submit", event => {
  event.preventDefault();
  recordGuess(Object.fromEntries(fields.map(field => [field, element(field).value.trim()])));
});
element("pass").addEventListener("click", () => recordGuess({ title: "", artist: "", year: "" }));
element("reveal").addEventListener("click", revealRound);
element("next").addEventListener("click", nextRound);
element("restart").addEventListener("click", () => {
  if (stage !== "finished" && !window.confirm("¿Terminar la partida y borrar su marcador?")) return;
  clearAudio();
  stage = "setup";
  game.hidden = true;
  setup.hidden = false;
  element("players").focus();
});

playButton.addEventListener("click", playPreview);
pauseButton.addEventListener("click", () => {
  stopAudio();
  playButton.textContent = "Continuar fragmento";
  showAudioStatus("Fragmento en pausa.");
});
audio.addEventListener("timeupdate", () => {
  if (!audio.paused && previewEnd && audio.currentTime >= previewEnd) finishPreview();
});
audio.addEventListener("ended", finishPreview);
checkSpotify();
