# RM Teraso Lamo

The browser app reads its menu and prices from Flask and saves orders in SQLite.

## Start the cashier

Run this from the repository root in PowerShell.

```powershell
npm start
```

Open [http://localhost:5173](http://localhost:5173). **Coba foto contoh** runs a sample scan. **Daftar menu** lets you enter an order manually.

`npm start` launches the cashier and its Flask API. It can reuse servers that are already running locally. Press **Ctrl+C** in the same terminal to stop the servers it started.

## First-time setup on Windows

Install Node.js and Python. From the repository root, create the Python environment and install the Flask dependencies.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

If you use an existing uv-managed Python installation, you can create the environment with `uv venv --python 3.12 --seed` instead of `python -m venv .venv`.

Then run `npm start`.

## Take an order

1. Select **Buka kamera**, frame the customer's plate, and press **Pindai dari kamera** to scan that frame. Use **Pindai lagi** to return to the live preview for the next plate. You can also use **Unggah foto** with an existing picture or **Coba foto contoh** for a simulated scan.
2. Under **Periksa hasil pindai**, choose a cooking variant if prompted and check the items you want to add. Detections without a confirmed menu match stay visible in the review.
3. Use **Tambah manual** or search **Daftar menu** for any missing dishes. Enter **Nama pemesan** and adjust portions in **Pesanan**. The draft survives a reload in the same browser tab.
4. Open **Lanjut ke ringkasan** to review current prices, 10% tax, and the final total. Choose **Simpan pesanan** to add the order to today's queue and open the receipt. Use **Cetak struk** to print or save it as a PDF. If the connection drops during saving, use **Periksa riwayat** to check whether the order was stored before submitting it again.
5. In **Antrian pesanan hari ini**, open a receipt again or remove a finished order. **Kosongkan antrian** clears today's waiting list after confirmation. Same-day receipts stay available in **Riwayat**.
6. In **Riwayat**, use **Hapus riwayat** to clear the history shown in this browser, remove its saved receipts, and empty today's queue. The next saved order starts at **001**. Flask retains the transaction records.

The browser keeps the daily queue, customer names and receipt details locally. Queue numbers reset on the next local calendar day. The frontend adds tax to the item subtotal returned by Flask and rounds it to the nearest rupiah. Flask continues to store the item subtotal and transaction history.

## Photo recognition

Flask uses the supplied PyTorch checkpoint at `backend/best.pt`. Camera captures and uploaded photos are sent to Flask, and the cashier reviews detections against the current menu. Set `PADANG_MODEL_PATH` to an absolute path to use a different checkpoint. Restart Flask after replacing the checkpoint. The model only recognizes classes it was trained on, and some photos may produce no confident detections.

### Optional Google Gemini scanning

Create a key in [Google AI Studio](https://aistudio.google.com/apikey). Stop the current frontend, then run these commands from the repository root in PowerShell. Paste the key into the masked prompt.

```powershell
$key = Read-Host 'Gemini API key' -AsSecureString
$env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', $key).Password
Remove-Variable key
npm run gemini:check
if ($LASTEXITCODE -eq 0) { npm start }
```

When the scanner shows **Gemini**, **Pindai dari kamera** sends the captured frame and the active menu's dish names and IDs to Google through the Node server. The camera preview stays on your device. Review the suggestions before adding them to the order. Flask supplies the prices and saves orders.

The [Gemini system prompt](frontend/gemini.mjs) guides recognition for Padang plates. It asks Gemini to suggest possible menu variants when the preparation or portion is unclear and leave uncertain matches unpriced for review. Test the scanner with photos of actual plates and confirm each suggestion before checkout.

For clearer scans, point the camera directly at the plate in even lighting and keep the food large in the frame. If Gemini times out or cannot identify the food, **Pindai lagi** lets you change the camera angle and try again. **Buka daftar menu** lets you continue taking the order manually. The Node terminal reports Gemini response times and HTTP status codes for troubleshooting.

If scans fail, stop the app and run `npm run gemini:check` in the PowerShell window that has `GEMINI_API_KEY`. It sends a short text request to check the key, model, and connection. The result includes a diagnostic code if the request fails.

The API key lives in the server's environment. Setting `GEMINI_API_KEY` selects Gemini at startup. Set `GEMINI_MODEL` before startup to override the default `gemini-3.5-flash-lite`. A launch without the key uses the existing Flask recognizer and browser fallback. [Gemini API key guide](https://aistudio.google.com/docs/api-key)

### Optional browser fallback

Install the browser runtime and export the same checkpoint from the repository root to enable browser inference if Flask recognition is unavailable.

```powershell
npm ci --prefix frontend
.\.venv\Scripts\python.exe -m pip install 'onnx>=1.17,<2'
.\.venv\Scripts\python.exe .\frontend\export_model.py .\backend\best.pt
```

The export reads the supplied PyTorch file and writes `frontend/models/best.onnx` and `frontend/models/manifest.json`. Restart the frontend server if it is already running and refresh the browser. A supported browser uses ONNX Runtime Web to analyze each photo locally. Menu lookup, pricing, and checkout use the team's existing Flask API. [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/)

The scan gives suggestions that the cashier confirms. A class such as `ikan_nila` identifies the fish and leaves the cooking method for the cashier to choose. The class-to-menu mapping is in [recognition.js](frontend/recognition.js). Rice, sambal, and cassava leaves remain visible as detections without separate prices in the current menu.

## API

| Route | Browser behavior |
| --- | --- |
| `GET /api/menu` | Loads the live menu IDs, names, and prices. |
| `GET /api/gemini-scan` | Checks whether the Node server has a Gemini key configured. |
| `POST /api/gemini-scan` | Accepts JPEG, PNG, or WebP bytes up to 8 MB and returns Gemini suggestions for review. |
| `GET /api/recognize` | Reports whether Flask has a checkpoint and inference dependencies. |
| `POST /api/recognize` | Accepts JPEG, PNG, or WebP bytes up to 8 MB and returns class names and confidence scores. |
| `POST /api/calculate` | Quotes `{ items: [{ name, quantity }] }` using current prices. |
| `POST /api/checkout` | Sends `{ items: [{ name, quantity }] }` and shows the saved transaction receipt. |
| `GET /api/transactions` | Loads saved transaction IDs, timestamps, and totals. |

The frontend server proxies these routes to `http://127.0.0.1:5000` by default. Set `BACKEND_PORT` to change the local Flask port, `BACKEND_URL` to connect to an existing Flask server, or `PORT` to change the browser port. If your backend supports `PADANG_DB_PATH`, use it to select a separate SQLite database. `npm --prefix frontend start` runs the frontend server by itself.

## Install on a phone

The cashier can open from a Home Screen icon in its own app window. Use a private HTTPS URL so the phone can use **Buka kamera**. [Browser camera requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

1. Install Tailscale on the Windows laptop and phone. Sign in on both devices with the same account and connect them. [Tailscale downloads](https://tailscale.com/download)
2. Stop the current cashier and run the following in the same PowerShell window from the repository root. If using Gemini, this keeps your existing API key available in that window.

   ```powershell
   $env:HOST = '127.0.0.1'
   $env:PORT = '5175'
   npm start
   ```

3. In a second PowerShell window, run `tailscale serve 5175`. Follow the HTTPS setup link if prompted, then open the resulting HTTPS URL on your phone. [Tailscale Serve guide](https://tailscale.com/docs/features/tailscale-serve)
4. On **iPhone**, open the URL in Safari and choose **Share → Add to Home Screen → Open as Web App → Add**. [Apple's instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)
5. On **Android**, open the URL in Chrome and choose **⋮ → Install and create shortcut → Install**. [Chrome's instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en)

Open the **Teraso Lamo** icon from your Home Screen and grant camera access when asked. Keep the laptop and both PowerShell windows running when you use the app. The daily queue and local receipts belong to the device where you enter the orders.

### Wi-Fi preview

For a quick preview on trusted Wi-Fi, stop the current frontend, set `$env:HOST = '0.0.0.0'`, and run `npm start`. Use `ipconfig` to find the laptop's Wi-Fi IPv4 address. Open `http://LAPTOP-IP:5173` on the phone, using the actual port printed by the terminal.

Stop Node and run `Remove-Item Env:HOST` when you return to local-only testing.
