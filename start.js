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

server.listen(PORT, () => {
  const dash = `http://localhost:${PORT}/presenter`;
  console.log(`\n  THE LAST OBJECT`);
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
      server.setPublicUrl(m[0]);
      console.log(`  Public game URL:     ${m[0]}`);
      console.log(`\n  The QR code on the dashboard now points there. Keep this window open.\n`);
      openBrowser(dash);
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
