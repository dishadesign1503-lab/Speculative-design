// One-command launcher for the presentation:
//   1. starts the game server
//   2. opens a free Cloudflare quick tunnel → public https URL (no account)
//   3. points the QR code at that URL and opens the presenter dashboard

const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { server, PORT } = require("./server");

function findCloudflared() {
  const local = path.join(__dirname, "tools", process.platform === "win32" ? "cloudflared.exe" : "cloudflared");
  if (fs.existsSync(local)) return local;
  const probe = spawnSync("cloudflared", ["--version"], { shell: process.platform === "win32" });
  return probe.status === 0 ? "cloudflared" : null;
}

function openBrowser(url) {
  const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
}

// A fresh tunnel name takes a few seconds to appear in DNS. If a phone looks it
// up too early, the Wi-Fi router may remember "does not exist" for many minutes.
// So ask Cloudflare's DNS directly (bypassing the local router) until it answers.
async function waitUntilLive(url) {
  const host = new URL(url).hostname;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, {
        headers: { accept: "application/dns-json" },
      });
      const d = await r.json();
      if (d.Status === 0 && d.Answer && d.Answer.length) {
        await new Promise((ok) => setTimeout(ok, 3000)); // small margin
        return;
      }
    } catch (_) {}
    await new Promise((ok) => setTimeout(ok, 1500));
  }
}

server.listen(PORT, () => {
  const dash = `http://localhost:${PORT}/presenter`;
  console.log(`\n  THE LAST PHOTOGRAPH`);
  console.log(`  Presenter dashboard: ${dash}`);

  const bin = findCloudflared();
  if (!bin) {
    console.log(`\n  cloudflared was not found, so there is no public URL yet.`);
    console.log(`  Install it once:   winget install --id Cloudflare.cloudflared`);
    console.log(`  (then open a new terminal and run 'npm start' again)`);
    console.log(`  Until then the QR code works only for phones on the same Wi-Fi.\n`);
    openBrowser(dash);
    return;
  }

  console.log(`  Opening public tunnel…`);
  const tunnel = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://localhost:${PORT}`], {
    shell: bin === "cloudflared" && process.platform === "win32",
  });

  let found = false;
  const onData = (buf) => {
    const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !found) {
      found = true;
      console.log(`  Tunnel created: ${m[0]}`);
      console.log(`  Waiting until the link is reachable on the internet…`);
      waitUntilLive(m[0]).then(() => {
        server.setPublicUrl(m[0]);
        console.log(`\n  Public game URL:     ${m[0]}`);
        console.log(`  The QR code on the dashboard now points there. Keep this window open.\n`);
        openBrowser(dash);
      });
    }
  };
  tunnel.stdout.on("data", onData);
  tunnel.stderr.on("data", onData);
  tunnel.on("exit", (code) => {
    console.log(`\n  Tunnel stopped (code ${code}). Restart with 'npm start'.`);
  });

  const stop = () => { tunnel.kill(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
});
