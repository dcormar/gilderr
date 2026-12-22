export function normalize(value) {
  return value.normalize("NFD").toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function matchGuess(track, guess) {
  const matches = (answer, official, aliases = []) => {
    const key = normalize(answer);
    return key !== "" && [official, ...aliases].some(name => normalize(name) === key);
  };
  return {
    title: matches(guess.title, track.title, track.titles),
    artist: matches(guess.artist, track.artist, track.artists),
    year: [track.year, ...(track.years || [])].includes(guess.year),
  };
}

export function shuffle(items) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

export function loadLocalTracks(tsv, audioFiles) {
  const filesByName = new Map();
  const filesByTrack = new Map();
  for (const file of audioFiles) {
    filesByName.set(file.name.normalize("NFC").toLowerCase(), file);
    const stem = normalize(file.name.replace(/\.[^.]+$/, ""));
    if (filesByTrack.has(stem)) filesByTrack.set(stem, null);
    else filesByTrack.set(stem, file);
  }

  const tracks = [];
  let missing = 0;
  const seen = new Set();

  for (const { fourth, filename, ...track } of parsePlaylist(tsv)) {
    const namedFile = filename || (fourth && !/^https?:\/\//i.test(fourth) ? fourth : "");
    const file = namedFile
      ? filesByName.get(namedFile.normalize("NFC").toLowerCase())
      : filesByTrack.get(normalize(`${track.artist} - ${track.title}`));
    if (!file) {
      missing++;
      continue;
    }
    if (seen.has(file)) continue;
    tracks.push({ ...track, file });
    seen.add(file);
  }

  if (!tracks.length) {
    throw new Error("No hay canciones asociadas a los archivos seleccionados. Revisa los nombres de archivo del TSV.");
  }

  return { tracks, missing };
}

function parsePlaylist(tsv) {
  let firstRow = true;
  const entries = [];

  for (const [index, row] of tsv.split(/\r?\n/).entries()) {
    if (!row.trim()) continue;
    const [artist, title, year, fourth, filename] = row.split("\t").map(cell => cell.trim());
    const header = /^(artista|artist|grupo)$/i.test(artist) &&
      /^(canci[oó]n|t[ií]tulo|title|track|song)$/i.test(title);
    if (firstRow && header) {
      firstRow = false;
      continue;
    }
    firstRow = false;
    const datedParts = year?.match(/^Letra:\s*(\d{4})\s+M[uú]sica:\s*(\d{4})$/i);
    if (!artist || !title || (!/^\d{4}$/.test(year) && !datedParts)) {
      throw new Error(`Revisa la línea ${index + 1} del TSV. Debe incluir artista, canción y año de cuatro cifras.`);
    }

    entries.push({ artist, title, year, years: datedParts?.slice(1), fourth, filename });
  }
  return entries;
}


export function loadSpotifyTracks(tsv) {
  const tracks = [];
  let missing = 0;
  const seen = new Set();
  for (const { fourth, filename, ...track } of parsePlaylist(tsv)) {
    const match = fourth?.match(/^(?:https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([a-zA-Z0-9]{22})(?:[?#].*)?$/);
    if (!match) {
      missing++;
      continue;
    }
    const spotifyId = match[1];
    if (seen.has(spotifyId)) continue;
    seen.add(spotifyId);
    tracks.push({ ...track, spotifyId });
  }

  if (!tracks.length) throw new Error("El TSV no contiene enlaces válidos a canciones de Spotify.");
  return { tracks, missing };
}
