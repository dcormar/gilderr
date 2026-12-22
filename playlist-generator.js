const localModel = process.env.OLLAMA_MODEL || "gemma4:12b-it-q4_K_M";
const localUrl = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const cloudModel = process.env.OPENAI_MODEL || "gpt-6.1-terra";
const cloudKey = process.env.OPENAI_API_KEY;
const maxTracks = 8;
const instructions = `Eres selector de música para un juego de adivinar canciones.
Propón entre 3 y ${maxTracks} canciones reales y distintas según la petición.
Si no se indica cantidad, propón ${maxTracks}. Prioriza canciones reconocibles que encajen con la petición.
Para cada una, usa el artista, el título original y el año de publicación original de esa grabación.
Evita inventar canciones, años y versiones. Si no estás seguro de un dato, elige otra canción.`;

const schema = {
  type: "object",
  properties: {
    tracks: {
      type: "array",
      items: {
        type: "object",
        properties: { artist: { type: "string" }, title: { type: "string" }, year: { type: "integer" } },
        required: ["artist", "title", "year"],
        additionalProperties: false,
      },
    },
  },
  required: ["tracks"],
  additionalProperties: false,
};

function normalize(text) {
  return text.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, "");
}

function parseTracks(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("Respuesta JSON inválida");
  }
  const tracks = data?.tracks;
  if (!Array.isArray(tracks) || tracks.length < 3 || tracks.length > maxTracks) {
    throw new Error("Cantidad de canciones fuera del intervalo esperado");
  }
  const seen = new Set();
  const parsed = [];
  const clean = value => typeof value === "string" && !/[\r\n\t]/.test(value)
    && value.trim().length <= 160 && normalize(value);
  for (const { artist, title, year } of tracks.filter(Boolean)) {
    const artistKey = clean(artist);
    const titleKey = clean(title);
    const key = `${artistKey}:${titleKey}`;
    if (!artistKey || !titleKey || !Number.isInteger(year) || year < 1000
        || year > new Date().getFullYear() || seen.has(key)) continue;
    seen.add(key);
    parsed.push({ artist: artist.trim(), title: title.trim(), year });
  }
  if (parsed.length < 3) throw new Error("La lista contiene menos de tres canciones válidas");
  return parsed;
}

async function postJson(url, body, timeout, headers = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function suggestLocal(prompt) {
  const result = await postJson(new URL("/api/chat", localUrl), {
    model: localModel,
    stream: false,
    think: false,
    format: schema,
    messages: [{ role: "system", content: instructions }, { role: "user", content: prompt }],
    options: { temperature: 0.2, num_predict: 640, num_ctx: 2048 },
  }, 55000);
  if (!result.done || result.done_reason === "length") throw new Error("Ollama no terminó la lista");
  return parseTracks(result.message?.content);
}

async function suggestCloud(prompt) {
  const result = await postJson("https://api.openai.com/v1/responses", {
    model: cloudModel,
    store: false,
    reasoning: { effort: "low" },
    instructions,
    input: prompt,
    max_output_tokens: 2000,
    text: { format: { type: "json_schema", name: "playlist", strict: true, schema } },
  }, 35000, { Authorization: `Bearer ${cloudKey}` });
  if (result.status !== "completed") throw new Error("OpenAI no terminó la lista");
  const content = result.output.flatMap(item => item.type === "message" ? item.content : []);
  return parseTracks(content.find(item => item.type === "output_text")?.text);
}

async function findTrack(track, token) {
  const params = new URLSearchParams({ q: `${track.title} ${track.artist}`, type: "track", limit: "10" });
  const response = await fetch(`https://api.spotify.com/v1/search?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw new Error(`Spotify search: HTTP ${response.status}`);
  const data = await response.json();
  const title = normalize(track.title);
  const artist = normalize(track.artist);
  const matches = data.tracks.items.filter(item => item?.is_playable !== false
    && /^[a-zA-Z0-9]{22}$/.test(item?.id)
    && normalize(item.name) === title
    && (item.artists.some(candidate => normalize(candidate.name) === artist)
      || normalize(item.artists.map(candidate => candidate.name).join(" ")) === artist));
  const exactYear = matches.find(item => item.album.release_date?.startsWith(String(track.year)));
  const match = exactYear || matches[0];
  return match && { ...track, id: match.id };
}

async function resolveTracks(suggestions, token) {
  const tracks = new Map();
  for (let start = 0; start < suggestions.length; start += 6) {
    const batch = await Promise.all(suggestions.slice(start, start + 6).map(track => findTrack(track, token)));
    for (const track of batch) {
      if (track && !tracks.has(track.id)) tracks.set(track.id, track);
    }
  }
  const tsv = [...tracks.values()].map(({ artist, title, year, id }) =>
    `${artist}\t${title}\t${year}\thttps://open.spotify.com/track/${id}`).join("\n");
  return { tsv, count: tracks.size, omitted: suggestions.length - tracks.size };
}

async function generatePlaylist(prompt, token) {
  let suggestions;
  try {
    suggestions = await suggestLocal(prompt);
  } catch (error) {
    console.warn("Generación local de playlist:", error.message);
  }

  if (suggestions) {
    const local = await resolveTracks(suggestions, token);
    if (local.count) return { ...local, model: localModel };
  }

  if (!cloudKey) throw new Error("El modelo local no produjo una lista utilizable y falta configurar el respaldo de OpenAI.");
  const cloud = await resolveTracks(await suggestCloud(prompt), token);
  if (!cloud.count) throw new Error("Spotify no encontró coincidencias fiables para esta lista.");
  return { ...cloud, model: cloudModel };
}

module.exports = { generatePlaylist };
