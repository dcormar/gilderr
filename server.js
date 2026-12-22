require("dotenv").config({ quiet: true });
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const express = require("express");
const session = require("express-session");
const { generatePlaylist } = require("./playlist-generator");

const app = express();
const port = process.env.PORT || 3000;
const clientId = process.env.SPOTIFY_CLIENT_ID;
const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
const redirectUri = process.env.SPOTIFY_REDIRECT_URI;
const sessionSecret = process.env.SESSION_SECRET;
const configured = Boolean(clientId && clientSecret && redirectUri && sessionSecret);
const playlistDir = process.env.PLAYLIST_DIR || path.join(__dirname, "playlists");
const refreshes = new Map();
let generating = false;

app.disable("x-powered-by");
app.set("trust proxy", "loopback");

async function spotifyToken(params) {
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Authorization": "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Spotify token endpoint: ${response.status}`);
  const data = await response.json();
  if (!data.access_token || !Number.isFinite(data.expires_in)) throw new Error("Invalid Spotify token response");
  return {
    access: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    refresh: data.refresh_token,
  };
}

async function getSpotifyAccess(req) {
  const current = req.session.spotify;
  if (current.expiresAt > Date.now()) return current.access;

  const key = req.sessionID;
  if (!refreshes.has(key)) {
    const renewal = spotifyToken({ grant_type: "refresh_token", refresh_token: current.refresh })
      .finally(() => refreshes.delete(key));
    refreshes.set(key, renewal);
  }
  const updated = await refreshes.get(key);
  req.session.spotify = { ...updated, refresh: updated.refresh || current.refresh };
  return updated.access;
}

async function listPlaylists() {
  const files = await fs.readdir(playlistDir, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return files.filter(file => file.isFile() && /\.tsv$/i.test(file.name))
    .map(file => file.name).sort((a, b) => a.localeCompare(b, "es"));
}

const spotify = express.Router();
spotify.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

if (configured) {
  app.use(["/api/spotify", "/callback"], session({
    name: "gilderr.spotify",
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: new URL(redirectUri).protocol === "https:", maxAge: 8 * 60 * 60 * 1000 },
  }));

  spotify.get("/login", (req, res) => {
    const state = crypto.randomBytes(24).toString("base64url");
    req.session.oauth = { state, started: Date.now() };
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      scope: "streaming user-read-email user-read-private user-modify-playback-state",
      redirect_uri: redirectUri,
      state,
    });
    req.session.save(error => {
      if (error) return res.redirect("/?spotify=error");
      res.redirect("https://accounts.spotify.com/authorize?" + params);
    });
  });

  app.get("/callback", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const { state, code } = req.query;
    const oauth = req.session.oauth;
    if (!oauth || state !== oauth.state || Date.now() - oauth.started > 10 * 60 * 1000) {
      return res.status(400).send("La solicitud de conexión a Spotify ha caducado o no es válida.");
    }

    try {
      await new Promise((resolve, reject) => {
        req.session.regenerate(error => error ? reject(error) : resolve());
      });
      if (typeof code !== "string" || !code) return res.redirect("/?spotify=error");
      req.session.spotify = await spotifyToken({
        grant_type: "authorization_code", code, redirect_uri: redirectUri,
      });
      req.session.save(error => res.redirect(error ? "/?spotify=error" : "/?spotify=connected"));
    } catch (error) {
      console.error("Spotify authorization:", error.message);
      res.redirect("/?spotify=error");
    }
  });

  spotify.get("/token", async (req, res) => {
    if (!req.session.spotify) return res.status(401).json({ error: "Conecta tu cuenta de Spotify." });
    try {
      res.json({ accessToken: await getSpotifyAccess(req) });
    } catch (error) {
      console.error("Spotify refresh:", error.message);
      res.status(503).json({ error: "No se pudo renovar la sesión de Spotify. Vuelve a conectar tu cuenta." });
    }
  });

  spotify.get("/playlists", async (req, res) => {
    if (!req.session.spotify) return res.status(401).json({ error: "Conecta tu cuenta de Spotify." });
    res.json({ playlists: await listPlaylists() });
  });

  spotify.get("/playlist", async (req, res) => {
    if (!req.session.spotify) return res.status(401).json({ error: "Conecta tu cuenta de Spotify." });
    const name = req.query.name;
    if (typeof name !== "string" || !(await listPlaylists()).includes(name)) {
      return res.status(404).json({ error: "Playlist no encontrada." });
    }
    res.type("text/plain").send(await fs.readFile(path.join(playlistDir, name), "utf8"));
  });

  spotify.post("/playlist/generate", express.json({ limit: "4kb" }), async (req, res) => {
    if (!req.session.spotify) return res.status(401).json({ error: "Conecta tu cuenta de Spotify." });
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    if (!prompt || prompt.length > 700) {
      return res.status(400).json({ error: "Describe la playlist en un máximo de 700 caracteres." });
    }
    if (generating) return res.status(409).json({ error: "Ya hay una playlist en preparación." });

    generating = true;
    try {
      const { tsv, count, model, omitted } = await generatePlaylist(prompt, await getSpotifyAccess(req));
      const label = prompt.replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 60).trim() || "Playlist IA";
      const name = `${label} - ${crypto.randomBytes(5).toString("hex")}.tsv`;
      await fs.mkdir(playlistDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(path.join(playlistDir, name), tsv, { flag: "wx", mode: 0o600 });
      res.status(201).json({ name, count, model, omitted });
    } catch (error) {
      console.error("Generación de playlist:", error.message);
      res.status(502).json({ error: error.message.startsWith("Spotify search:")
        ? "Spotify no pudo buscar las canciones. Prueba de nuevo en un momento."
        : error.message.startsWith("El modelo local") || error.message.startsWith("Spotify no encontró")
          ? error.message
          : "No se pudo generar la playlist. Prueba de nuevo en un momento." });
    } finally {
      generating = false;
    }
  });
}

spotify.get("/status", (req, res) => res.json({ configured, connected: Boolean(req.session?.spotify) }));
app.use("/api/spotify", spotify);
app.use(express.static(path.join(__dirname, "public")));
app.listen(port, "127.0.0.1", () => {
  console.log(`Gilderr disponible en http://127.0.0.1:${port}`);
});
