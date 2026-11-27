// A tiny local web server using only Node's built-in modules.
import http from "node:http";
import { readFile } from "node:fs/promises";

import { menu } from "./menu.js";

const port = Number(process.env.PORT || 5173);
const host = process.env.HOST || "localhost";
const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/style.css", ["style.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/menu.js", ["menu.js", "text/javascript"]],
  ["/recognition.js", ["recognition.js", "text/javascript"]],
]);

http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (request.method === "POST" && url.pathname === "/api/mock-recognize") {
    const dishId = url.searchParams.get("sample");
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify({ dishId: Object.hasOwn(menu, dishId) ? dishId : null }));
    return;
  }
  const file = files.get(request.url.split("?")[0]);
  if (request.method !== "GET" || !file) {
    response.writeHead(404).end("Not found");
    return;
  }
  try {
    const content = await readFile(new URL(file[0], import.meta.url));
    response.writeHead(200, { "Content-Type": file[1] + "; charset=utf-8", "Cache-Control": "no-store" });
    response.end(content);
  } catch {
    response.writeHead(500).end("Could not load file");
  }
}).on("error", error => {
  console.error(error.code === "EADDRINUSE" ? "Port already in use. Set PORT to a free port and retry." : error.message);
  process.exitCode = 1;
}).listen(port, host, () => console.log("Listening on " + host + ":" + port));

