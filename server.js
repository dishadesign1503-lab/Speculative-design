// THE LAST PHOTOGRAPH — game server
// Zero dependencies. Serves the participant game and the presenter dashboard,
// stores players and answers in data/session.json, and pushes live updates
// to the dashboard with Server-Sent Events.
//
//   node server.js                 → http://localhost:3000
//   PUBLIC_URL=https://… node server.js   → QR code points to that URL

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "session.json");

const CATEGORIES = ["grey", "blue", "yellow", "red", "purple"];
const MAX_PLAYERS = 1000;
const MAX_FIELD = 1200; // characters per answer field

// On a host such as Render the public URL is known from the environment.
let publicUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "";

// When hosted online, the dashboard is opened with /presenter?key=PRESENTER_KEY.
const PRESENTER_KEY = process.env.PRESENTER_KEY || "";

// ---------------------------------------------------------------- storage

function newSession() {
  return {
    sessionId: crypto.randomBytes(6).toString("hex"),
    startedAt: new Date().toISOString(),
    players: {},
  };
}

function load() {
  try {
    const s = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    if (s && s.sessionId && s.players) return s;
  } catch (_) {}
  return newSession();
}

let state = load();

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, DATA_FILE); // atomic replace
  }, 50);
}
save();

const hash = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function publicPlayer(p) {
  return { id: p.id, category: p.category, answer: p.answer || null };
}

// ------------------------------------------------------- presenter stream

const streams = new Set();

function snapshot() {
  const players = Object.values(state.players);
  const groups = {};
  for (const c of CATEGORIES) groups[c] = { count: 0, answers: [] };
  for (const p of players) {
    groups[p.category].count++;
    if (p.answer) groups[p.category].answers.push({ id: p.id.slice(0, 6), ...p.answer });
  }
  for (const c of CATEGORIES) groups[c].answers.sort((a, b) => a.at.localeCompare(b.at));
  return {
    sessionId: state.sessionId,
    startedAt: state.startedAt,
    publicUrl: gameUrl(),
    urlIsPublic: Boolean(publicUrl),
    total: players.length,
    submitted: players.filter((p) => p.answer).length,
    groups,
  };
}

function broadcast() {
  const msg = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of streams) res.write(msg);
}

setInterval(() => {
  for (const res of streams) res.write(": ping\n\n");
}, 20000);

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === "IPv4" && !i.internal) return i.address;
    }
  }
  return "localhost";
}

function gameUrl() {
  return publicUrl || `http://${lanAddress()}:${PORT}`;
}

// ------------------------------------------------------------------- http

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 16 * 1024) req.destroy();
      else chunks.push(c);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch (_) { resolve({}); }
    });
    req.on("error", () => resolve({}));
  });
}

// The presenter dashboard is served to the laptop itself, never through the
// public tunnel (tunnelled requests carry a Cloudflare / proxy header).
// When hosted online it is served to anyone holding PRESENTER_KEY.
function isPresenter(req) {
  if (PRESENTER_KEY) {
    const key = new URL(req.url, "http://x").searchParams.get("key") || "";
    if (safeEqual(hash(key), hash(PRESENTER_KEY))) return true;
  }
  const a = req.socket.remoteAddress || "";
  const local = a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
  const proxied = req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"];
  return local && !proxied;
}

function serveFile(res, file) {
  const full = path.join(PUBLIC_DIR, file);
  if (!full.startsWith(PUBLIC_DIR)) return send(res, 404, "Not found", TYPES[".txt"]);
  fs.readFile(full, (err, buf) => {
    if (err) return send(res, 404, "Not found", TYPES[".txt"]);
    const type = TYPES[path.extname(full)] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": file.startsWith("fonts/") ? "public, max-age=86400" : "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(buf);
  });
}

const clean = (v) => String(v || "").replace(/\r\n/g, "\n").trim().slice(0, MAX_FIELD);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;

  // ---- participant API
  if (req.method === "POST" && p === "/api/join") {
    const body = await readJson(req);
    // Restore an existing player only with matching session + secret.
    const existing = body.id && state.players[body.id];
    if (existing && body.session === state.sessionId && safeEqual(existing.secretHash, hash(body.secret))) {
      return send(res, 200, { session: state.sessionId, player: publicPlayer(existing) });
    }
    if (Object.keys(state.players).length >= MAX_PLAYERS) return send(res, 503, { error: "full" });
    const id = crypto.randomUUID();
    const secret = crypto.randomBytes(24).toString("hex");
    const player = {
      id,
      secretHash: hash(secret),
      category: CATEGORIES[crypto.randomInt(CATEGORIES.length)],
      joinedAt: new Date().toISOString(),
      answer: null,
    };
    state.players[id] = player;
    save();
    broadcast();
    return send(res, 200, { session: state.sessionId, secret, player: publicPlayer(player) });
  }

  if (req.method === "POST" && p === "/api/submit") {
    const body = await readJson(req);
    const player = body.id && state.players[body.id];
    if (!player || body.session !== state.sessionId || !safeEqual(player.secretHash, hash(body.secret))) {
      return send(res, 403, { error: "unknown player" });
    }
    if (player.answer) return send(res, 200, { player: publicPlayer(player) }); // already recorded
    const object = clean(body.object);
    const why = clean(body.why);
    if (!object) return send(res, 400, { error: "empty" });
    player.answer = { object, why, at: new Date().toISOString() };
    save();
    broadcast();
    return send(res, 200, { player: publicPlayer(player) });
  }

  // ---- presenter
  if (p === "/presenter" || p.startsWith("/api/presenter")) {
    if (!isPresenter(req)) return send(res, 404, "Not found", TYPES[".txt"]);

    if (p === "/presenter") return serveFile(res, "presenter.html");

    if (p === "/api/presenter/stream") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
      streams.add(res);
      req.on("close", () => streams.delete(res));
      return;
    }

    if (req.method === "POST" && p === "/api/presenter/reset") {
      // Archive the current session, then start a fresh one.
      if (Object.keys(state.players).length) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        fs.writeFileSync(path.join(DATA_DIR, `archive-${stamp}.json`), JSON.stringify(state, null, 2));
      }
      state = newSession();
      save();
      broadcast();
      return send(res, 200, { ok: true });
    }

    if (req.method === "POST" && p === "/api/presenter/url") {
      const body = await readJson(req);
      if (/^https:\/\/[^\s"<>]+$/.test(body.url || "")) publicUrl = body.url.replace(/\/$/, "");
      broadcast();
      return send(res, 200, { publicUrl });
    }

    return send(res, 404, "Not found", TYPES[".txt"]);
  }

  // ---- static
  if (req.method === "GET") {
    if (p === "/" || p === "/index.html") return serveFile(res, "index.html");
    const rel = decodeURIComponent(p).replace(/^\/+/, "");
    if (/^(fonts|vendor)\/[\w.-]+$/.test(rel) || /^[\w-]+\.(css|js)$/.test(rel)) return serveFile(res, rel);
  }

  send(res, 404, "Not found", TYPES[".txt"]);
});

// Let the launcher (start.js) set the public URL once the tunnel is up.
server.setPublicUrl = (u) => { publicUrl = u.replace(/\/$/, ""); broadcast(); };

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`\n  THE LAST PHOTOGRAPH is running`);
    console.log(`  Presenter dashboard:  http://localhost:${PORT}/presenter`);
    console.log(`  Game URL in QR code:  ${gameUrl()}${publicUrl ? "" : "   (same Wi-Fi only — run 'npm start' for a public URL)"}\n`);
  });
}

module.exports = { server, PORT };
