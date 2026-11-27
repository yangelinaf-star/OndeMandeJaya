# Onde Mande Jaya menu scanner

This prototype uses plain HTML for the screens, CSS for styling, and JavaScript for the camera, cart, and checkout. Node.js serves the files and runs the mock API. The app uses Indonesian labels, example prices, a temporary cart, and simulated payment.

## 1. Run it on Windows

Install the free [Node.js LTS release](https://nodejs.org/en/download) if `node --version` fails. LTS means Long-Term Support. Open PowerShell in the extracted prototype folder and run:

```powershell
node --version
node .\server.mjs
```

Leave that window open. Go to [http://localhost:5173](http://localhost:5173) in Chrome or Edge. `localhost` means your own computer. Stop the server with **Ctrl+C**. There are no package installation steps. If the port is already in use, try:

```powershell
$env:PORT = '5180'
node .\server.mjs
```

Then open [http://localhost:5180](http://localhost:5180).

## 2. Walk through the screens

| Screen | Layout and action |
| --- | --- |
| Scan | Live preview with a guide frame. Start the camera and take a photo, pick an image, or select a dish and click **Coba contoh**. |
| Result | Captured or uploaded photo when available, dish name, unit price, retry, and add. The no-camera sample button has no photo. |
| Cart | Dish rows with unit price and quantity, plus/minus and remove controls, total, scan again, and checkout. |
| Payment | Total with success and failure simulation buttons. Failure leaves the cart available for retry. |
| Confirmation | Demo order reference, paid-demo amount, and a new-order button. |

These five screens cover the core flow. The prototype includes camera unavailable, unsupported match, loading, empty cart, and payment failure states inside their relevant screens.

## 3. Read and edit the starter code

1. Open `index.html` in an editor and find the five screen sections. Change a heading, save, and reload the browser.
2. Open `style.css` and edit a color near the top. Resize the browser to see the responsive layout.
3. In `menu.js`, update a sample price. The dish ID is the stable key that connects a prediction to a menu item.
4. Read `app.js` in this order: screen switching, camera and photo capture, scan results, cart, payment. The cart is a JavaScript Map that holds each dish ID and its quantity. Adding the same ID increments its quantity. The total is the sum of each unit price multiplied by quantity. Prices use whole rupiah and Indonesian currency formatting. Reloading clears the cart and receipt.
5. Open `recognition.js` to see how the page calls the mock server and where to adapt the real request.

## 4. Agree on the API with your teammate

An **API** defines how your browser asks the backend to do something. An **endpoint** is the URL that receives the request.

I checked the public repository's `main` branch. Its requirements list Flask, Flask-Cors, Ultralytics, PyTorch, and OpenCV. The root `app.py` and `backend/app.py` both expose menu, calculation, checkout, and transaction routes. Neither exposes a prediction route. The two versions differ, so agree on the entry point with your teammate before integrating. The examples below use the root `app.py` because it initializes the database and exposes active menu entries. [Requirements](https://github.com/yangelinaf-star/OndeMandeJaya/blob/main/requirements.txt) · [Root Flask app](https://github.com/yangelinaf-star/OndeMandeJaya/blob/main/app.py) · [Other Flask app](https://github.com/yangelinaf-star/OndeMandeJaya/blob/main/backend/app.py)

### Try the existing Flask API

With your teammate's local root Flask app running on port 5000 against a development copy of the database, run these read-only checks in a separate PowerShell window:

```powershell
$api = 'http://127.0.0.1:5000'
Invoke-RestMethod "$api/api/menu" | Format-Table id,name,price
$order = @{items = @(@{name = 'Rendang Daging Sapi'; quantity = 2})} | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Post -Uri "$api/api/calculate" -ContentType 'application/json' -Body $order
```

Use the exact `name` from the menu response. With the root app's seed data, this example returns `total_price: 44000`. The other app's price response uses `total`. The seeded menu includes two portion sizes for ayam gulai, so ask the customer to choose the portion if the model cannot tell them apart. Confirm which products are available before mapping labels such as sambal ijo and perkedel. `POST /api/checkout` writes a transaction to SQLite and should stay out of the mock-payment flow. [Root pricing code](https://github.com/yangelinaf-star/OndeMandeJaya/blob/main/pricing.py) · [Root menu seed data](https://github.com/yangelinaf-star/OndeMandeJaya/blob/main/database.py) · [Other pricing code](https://github.com/yangelinaf-star/OndeMandeJaya/blob/main/backend/pricing.py)

### Connect the future recognition route

The mock API uses the selected dish ID and never sends the camera photo to the server. With the server running, try this in a second PowerShell window:

```powershell
Invoke-RestMethod -Method Post -Uri 'http://localhost:5173/api/mock-recognize?sample=rendang'
```

The following is a proposal to agree on together. It has not been checked against your teammate's code.

| Field | Proposed value |
| --- | --- |
| Request | `POST /predict` with a multipart form file named `image` |
| Match | JSON such as `{"dishId":"rendang"}` |
| No match | JSON `{"dishId":null}` |
| Supported IDs | `rendang`, `gulai_ayam`, `sambal_ijo`, `perkedel` |
| Ownership | Backend decides model thresholds and image preprocessing. Front end maps IDs to display names and prototype prices. |

Multipart is a format browsers use for file uploads. `FormData` builds the request and lets the browser set the correct Content-Type header. JSON is a text format for structured data.

1. Agree on the route, file field, photo formats and size limits, labels, and responses. Ask for a curl command or sample request that already works.
2. Run the backend separately on the port your teammate gives you. Test their example with a known image.
3. In `recognition.js`, fill in `endpoint` and adapt the file field and result mapping to match their actual API. For example, if they add the proposed route to the root Flask app, use `http://127.0.0.1:5000/predict`. An empty endpoint returns the app to mock mode. In real mode, photos are sent to that endpoint.
4. If the services run on different ports, ask the backend owner to allow the frontend origin `http://localhost:5173` via **CORS**, the browser's rules for requests between different origins. The origin includes scheme, host, and port. For deployment, a shared HTTPS origin with a proxy for the backend is another option. A proxy forwards requests from one server to another.
5. Test a known dish, an unknown dish, and a stopped backend. Keep the mock mode available for demos while integration is in progress.
6. When you move off sample prices, fetch the active menu from `GET /api/menu`, map predictions to actual menu rows, and verify the cart total with `POST /api/calculate` before showing checkout. Agree on missing dishes and portion choices with the team.

Keep this prototype in its own folder. If the team wants it in the shared repository, start a branch from their latest main, add the prototype under a new `frontend/` folder, and open a pull request for review. Keep their Python dependencies, models, and routes out of your diff. The standalone server listens on port 5173 by default and does not require Python. Your teammate's service can run alongside it on another port.

## 5. Move from laptop to phone

The layout adapts to phone widths. For a quick upload-only test on trusted Wi-Fi, stop the server, then run:

```powershell
$env:HOST = '0.0.0.0'
node .\server.mjs
```

In another PowerShell window run `ipconfig`, find your Wi-Fi adapter's IPv4 address, and open `http://YOUR-LAPTOP-IP:5173` on the phone on the same network. If Windows prompts about firewall access, the LAN check requires access on the private network. Stop the LAN server after testing and run `Remove-Item Env:HOST` to restore the local-only setting for later runs.

For live camera on the phone, serve the app and its mock API or real recognition API through HTTPS. Camera access works on laptop localhost with permission. The phone's localhost refers to the phone itself, and the laptop's plain HTTP Wi-Fi address usually cannot use live camera. Use **Pilih foto** for the Wi-Fi test. [MDN camera requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

## 6. Keep payment in demo mode

The demo never collects money, card numbers, QRIS codes, e-wallet credentials, or bank data. For a real integration, the backend should calculate prices from product IDs and quantities, create the checkout with a provider, and keep the provider credentials on the server. The browser opens a provider-hosted checkout and shows a paid order only after the backend verifies it. A webhook is a provider-to-server status notification. Use the provider's sandbox, meaning its test environment, before handling money. Actual cash orders would likewise need a backend order and an authorized staff confirmation.

## 7. Test before showing the team

- Dismiss camera permission or try a laptop without a camera. The photo picker and demo should still work.
- Choose Rendang, click **Coba contoh**, retry, and repeat. An unconfirmed result should leave the cart empty.
- Add two Rendang and one Perkedel. Expect **Rp50.000**. Reduce Rendang to one and expect **Rp28.000**. Remove Perkedel and expect **Rp22.000**.
- Try paying from an empty cart. The checkout button should be unavailable.
- Simulate payment failure and verify the total stays put. Then simulate success and verify the confirmation reference and cleared cart.
- Use Chrome or Edge Developer Tools to try a phone width. Test a real phone when available.
- If the browser reports a module error after you double-click the HTML file, use the server URL. If the real API fails, check Developer Tools → Network for the request URL, status, and response. A successful HTTP response still needs to be checked for a supported dish ID.

