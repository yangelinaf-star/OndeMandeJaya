import http from "node:http";
import https from "node:https";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { handleGeminiScan } from "./gemini.mjs";

const port = Number(process.env.PORT || 5173);
const host = process.env.HOST || "localhost";
const backendUrl = new URL(process.env.BACKEND_URL || "http://127.0.0.1:5000");
const backend = backendUrl.protocol === "https:" ? https : http;

const files = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/manifest.webmanifest", ["manifest.webmanifest", "application/manifest+json; charset=utf-8"]],
  ["/icons/icon-192.png", ["icons/icon-192.png", "image/png"]],
  ["/icons/icon-512.png", ["icons/icon-512.png", "image/png"]],
  ["/icons/apple-touch-icon.png", ["icons/apple-touch-icon.png", "image/png"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/menu.js", ["menu.js", "text/javascript; charset=utf-8"]],
  ["/daily-queue.js", ["daily-queue.js", "text/javascript; charset=utf-8"]],
  ["/recognition.js", ["recognition.js", "text/javascript; charset=utf-8"]],
  ["/sample-padang.jpg", ["sample-padang.jpg", "image/jpeg"]],
  ["/models/best.onnx", ["models/best.onnx", "application/octet-stream"]],
  ["/models/manifest.json", ["models/manifest.json", "application/json; charset=utf-8"]],
]);

for (const file of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  const contentType = file.endsWith(".wasm") ? "application/wasm" : "text/javascript; charset=utf-8";
  files.set("/runtime/" + file, ["node_modules/onnxruntime-web/dist/" + file, contentType]);
}

function proxyToBackend(req, res, url) {
  const proxyReq = backend.request(backendUrl, {
    path: url.pathname + url.search,
    method: req.method,
    headers: { ...req.headers, host: backendUrl.host },
  }, proxyRes => {
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    proxyRes.on("error", () => res.destroy());
    proxyRes.pipe(res);
  });

  proxyReq.setTimeout(65000, () => proxyReq.destroy(new Error("API timeout")));
  proxyReq.on("error", () => {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Backend tidak tersedia. Pastikan Flask berjalan di " + backendUrl.origin }));
  });
  res.on("close", () => {
    if (!res.writableFinished) proxyReq.destroy();
  });
  req.on("error", () => proxyReq.destroy());
  req.pipe(proxyReq);
}

http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/api/gemini-scan") {
    await handleGeminiScan(request, response, backendUrl);
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    proxyToBackend(request, response, url);
    return;
  }

  const file = files.get(url.pathname);
  if (!["GET", "HEAD"].includes(request.method) || !file) {
    response.writeHead(404).end("Not found");
    return;
  }
  let handle;
  try {
    handle = await open(new URL(file[0], import.meta.url));
    const { size } = await handle.stat();
    response.writeHead(200, { "Content-Type": file[1], "Content-Length": size, "Cache-Control": "no-store" });
    if (request.method === "HEAD") response.end();
    else await pipeline(handle.createReadStream(), response);
  } catch (error) {
    if (response.destroyed) return;
    if (response.headersSent) response.destroy();
    else if (error.code === "ENOENT") response.writeHead(404).end("Not found");
    else response.writeHead(500).end("Could not load file");
  } finally {
    await handle?.close().catch(() => {});
  }
}).on("error", error => {
  console.error(error.code === "EADDRINUSE" ? "Port already in use. Set PORT to a free port and retry." : error.message);
  process.exitCode = 1;
}).listen(port, host, () => console.log("Frontend listening on http://" + host + ":" + port + " → " + backendUrl.origin));
