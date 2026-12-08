# THE LAST PHOTOGRAPH

*What if cameras in your world stopped capturing photographs? What would they capture instead?*

A speculative design card game. Each participant scans a QR code, gets a random future card (Probable, Plausible, Possible, Preferable or Fantasy), flips it and writes one answer. The presenter dashboard shows the answers live, grouped by future.

## One-time setup

1. Install Node.js 18 or newer (already installed on this laptop).
2. Install Cloudflare's tunnel tool. It gives the game a free public `https://` link and needs no account:

   ```
   winget install --id Cloudflare.cloudflared
   ```

   Close and reopen the terminal afterwards.

## On presentation day

```
cd "d:\Speculative design\last-object"
npm start
```

- The presenter dashboard opens at `http://localhost:3000/presenter`. Click the QR code to show it full screen.
- Keep the terminal window open for the whole session. Closing it ends the game.
- The public link changes each time you run `npm start`, but the QR code always follows it.
- Without cloudflared, `npm start` still runs. The QR code then points to your laptop's Wi-Fi address and only works for phones on the same network.

## Option B: host it online (a permanent link, the laptop can be off)

1. Go to [render.com](https://render.com) and sign in with GitHub.
2. Choose **New → Blueprint**, pick this repository, then **Apply**. It reads `render.yaml`.
3. Open your service's **Environment** tab and copy the `PRESENTER_KEY` value.
4. Open the dashboard at `https://<your-app>.onrender.com/presenter?key=<PRESENTER_KEY>`. The QR code on it points to the game.

Things to know about the free plan:
- **It sleeps after about 15 minutes without visitors.** Open the dashboard a few minutes before you present so it's awake.
- **Answers are lost when the service restarts or redeploys.** Screenshot or copy the dashboard after the session.

## Good to know

- **Rehearse first, then reset.** Click **New session** at the bottom of the dashboard. The old answers are archived in `data/` and the dashboard starts empty.
- **Answers are stored** in `data/session.json` on your laptop.
- **Refreshing is safe.** A participant who reloads or reopens the page gets the same card, draft and answer back.
- **Each phone has its own secret key,** so nobody can overwrite anyone else's answer.
- **The dashboard can only be opened on the laptop itself.** It can't be reached through the public link.
- **Colours are random.** Group sizes are not forced to be equal.

## Files

| File | What it does |
| --- | --- |
| `server.js` | Game server, no dependencies: API, storage and live dashboard updates |
| `start.js` | Starts the server and the public tunnel, then opens the dashboard |
| `public/index.html` | The participant game: landing, card, blank page, recorded |
| `public/presenter.html` | The live presenter dashboard |
| `public/base.css` | Colours and fonts (Archivo and Instrument Serif, both OFL) |
| `public/vendor/qrcode.js` | QR code generator (MIT) |
