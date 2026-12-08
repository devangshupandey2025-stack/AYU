# Run the local hardware demo

This guide starts the local ESP32 → MQTT → Worker → anomaly model → web app pipeline on
Windows. Open each PowerShell terminal at the repository root, and keep each long-running service
in its own terminal. The demo model is experimental and is not a diagnostic tool.

## What runs

```text
ESP32 → HiveMQ (MQTT) → backend bridge → local Worker/D1
                                      ↓
                              local anomaly API
                                      ↓
                              Vite web app
```

The backend sends device messages to the local Worker and, when configured, mirrors them to
Convex. The local demo analysis runs every 20 seconds. A continuous ECG window is needed before
the anomaly model can score it. Scores above `0.75` create experimental in-app flags only; this
demo does not send SMS, email, or calls.

## Single-lead localization limitation

The ESP32 currently sends one ECG channel. The upstream `ivanho-git/gbm-cardio` repository
provides a single-lead GBM detection API (`/predict`); it does not provide a culprit-territory
localization endpoint or the missing lead signals. AYU's existing territory model requires all
twelve measured leads and intentionally refuses a single-lead request.

Do not synthesize twelve leads from the device's one channel and present the result as a measured
localization. The optional GBM below adds only separate single-lead detection scores; artery
localization remains unavailable until the hardware supplies a supported set of real leads. The
GBM weights are fetched from the upstream repository at a pinned commit and verified during setup;
the model artifacts themselves remain ignored by git.

## Prerequisites and configuration

- Docker Desktop, Node.js, Python 3.11, Arduino IDE, and the ESP32 sketch.
- Install the project dependencies once from the repository root with `npm install`. If the
  backend dependencies are not installed, run `npm install` once from `backend`.
- The existing HiveMQ Docker container is named `hivemq`. The steps below start that container.

Keep local credentials in ignored environment files; never commit them or paste them into chat.

The root `.dev.vars` must include `DEVICE_SECRET`, `ADMIN_TOKEN`, and
`ECG_SCORE_DEMO_MODE=true`. Set `ANOMALY_MODEL_URL` to `http://127.0.0.1:8003`.
To include the optional local GBM detection head, also set
`GBM_MODEL_URL=http://127.0.0.1:8001` and `ECG_SCORE_DEMO_GBM=true`. Leave the GBM option off
unless its local service is running.

The backend's `backend/.env` must be configured for the same demo:

| Setting | Local demo value or requirement |
| --- | --- |
| `MQTT_URL` | `mqtt://127.0.0.1:1883` for the local Docker broker |
| `WORKER_INGEST_URL` | `http://127.0.0.1:8787` |
| `WORKER_DEVICE_SECRET` | Same value as root `.dev.vars` `DEVICE_SECRET` |
| `WORKER_ADMIN_TOKEN` | Same value as root `.dev.vars` `ADMIN_TOKEN` |
| `ECG_SCORE_DEMO_MODE` | `true` |

Set MQTT username/password only if required by the broker. The ESP32 must use the broker host
reachable from its Wi-Fi network. For a broker running on this PC, use the PC's LAN IP in the
sketch—not `localhost` or `127.0.0.1`, which refer to the ESP32 itself. The sketch uses MQTT
port `1883`; do not expose the broker or dashboard to an untrusted network.

## Start the services

### 1. Start HiveMQ

Start Docker Desktop, then in PowerShell:

```powershell
docker start hivemq
docker ps --filter "name=hivemq"
```

The broker uses port `1883`; its dashboard is on `8080`.

### 2. Start the Worker

In a new PowerShell terminal opened at the repository root:

```powershell
npm run db:migrate:local
npm run dev:worker
```

Keep this terminal open. The Worker listens on `127.0.0.1:8787`. Re-running the migration
command is safe; Wrangler applies only migrations not already recorded locally.

### 3. Start the anomaly model API

In another terminal opened at the repository root:

```powershell
Set-Location .\model\deploy\anomaly
```

Set up the Python environment once:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Then start the API (repeat this command on later runs):

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8003
```

Keep the terminal open. The API listens only on this PC at `127.0.0.1:8003`.

### 4. Optional: start the single-lead GBM API

The GBM returns experimental single-lead detection scores; it does not predict culprit arteries.
Fetch and verify its model files once from the repository root:

```powershell
python model\scripts\fetch_gbm_weights.py
```

Then configure the two optional `.dev.vars` settings above and open another terminal at the
repository root:

```powershell
Set-Location .\model\deploy\gbm
```

Set up the Python environment once:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Start the service:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Keep the terminal open. Demo mode calls this GBM only when its URL is a local loopback address.
Its scores are displayed for exploration and do not create alerts.

### 5. Start the MQTT bridge and analysis loop

In another terminal opened at the repository root:

```powershell
Set-Location .\backend
npm start
```

Look for the MQTT subscription message and the local demo-analysis message. This backend process
uses `backend/.env`; it is not the Vite website.

### 6. Start the website

In another terminal opened at the repository root:

```powershell
npm run dev
```

Open <http://127.0.0.1:5173>. Keep the terminal open while using the app. A separate `npx convex dev`
process is not required for the local Worker detections page; the backend may still mirror data to
the Convex deployment configured in `backend/.env`.

### 7. Connect the ESP32

Open your ESP32 `.ino` sketch in Arduino IDE, select the correct board and serial port, and upload it.
Open Serial Monitor at **115200 baud**. Confirm that it reports Wi-Fi and MQTT connected. Leave
the device streaming ECG continuously while the model collects a usable window.

## Verify the pipeline

From PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:8787/api/health
Invoke-RestMethod http://127.0.0.1:8003/health
Invoke-RestMethod "http://127.0.0.1:8787/api/detections?limit=15"
```

When enabled, also check the GBM service:

```powershell
Invoke-RestMethod http://127.0.0.1:8001/health
```

The Worker and started model health endpoints should respond. The Detections page should begin
showing local scores after ECG data arrives and is analyzed. Check each terminal for errors if a
step does not work:

- **MQTT does not connect:** verify HiveMQ is running, the broker host/port and credentials match,
  and the ESP32 can reach the PC over Wi-Fi.
- **Worker returns 502 in the app:** confirm `npm run dev:worker` is still running on port `8787`.
- **No model scores:** confirm the model API is healthy on port `8003`, demo settings and tokens
  match, and the device is sending continuous ECG data.
- **No GBM score:** confirm the optional GBM service is healthy on port `8001`, then restart the
  Worker after setting the local URL and `ECG_SCORE_DEMO_GBM=true` in `.dev.vars`.
- **No in-app flag:** the latest score must be strictly greater than `0.75`. Flags are experimental
  and remain visible for up to five minutes after the last qualifying score.

## Stop the demo and close its ports

1. Stop the ESP32 stream or power off the board.
2. Press `Ctrl+C` in the Vite, backend, Worker, and model API terminals. Also stop `npx convex dev`
   if you started it separately.
3. Stop the local broker and close its MQTT and dashboard ports:

   ```powershell
   docker stop hivemq
   ```

4. Confirm the AYU ports are no longer listening:

   ```powershell
   $ports = 5173,8787,8003,1883,8080
   Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
     Where-Object { $_.LocalPort -in $ports }
   ```

No output means those ports have closed. This check is scoped to the AYU demo; it does not stop
unrelated applications or Docker containers.
