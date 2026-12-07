import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const children = new Set();
let stopping = false;

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  for (const child of children) {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
  }
}

function fail(message) {
  if (stopping) return;
  console.error(message);
  stop(1);
}

function launch(name, command, args, { cwd = root, env = process.env } = {}) {
  const child = spawn(command, args, { cwd, env, stdio: "inherit", windowsHide: true });
  children.add(child);
  child.on("error", error => fail(`${name} could not start. ${error.message} See the setup in README.md.`));
  child.once("exit", (code, signal) => {
    children.delete(child);
    fail(`${name} stopped (${signal ?? code}). See the server output above.`);
  });
}

function portNumber(variable, fallback) {
  const port = Number(process.env[variable] || fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${variable} must be a port number between 1 and 65535.`);
  }
  return port;
}

async function isReady(url, verify) {
  const endpoint = url.origin + url.pathname;
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(1500), redirect: "error" });
  } catch (error) {
    const causes = error.cause?.errors ?? [error.cause];
    if (causes.length && causes.every(cause => cause?.code === "ECONNREFUSED")) return false;
    throw new Error(`Could not connect to ${endpoint}. ${error.cause?.code ?? error.message}`);
  }
  if (!response.ok || !(await verify(response))) {
    throw new Error(`Unexpected response from ${endpoint} (HTTP ${response.status}). Check the server and port.`);
  }
  return true;
}

async function ensureRunning({ name, url, verify, start, reuse = true }) {
  if (await isReady(url, verify)) {
    if (!reuse) throw new Error(`${url.origin} is in use. Set PORT to a free port for this backend.`);
    console.log(`${name} is already running.`);
    return;
  }
  if (stopping) return;
  if (!start) throw new Error(`${name} is unavailable at ${url.origin}. Check BACKEND_URL.`);

  start();
  const deadline = Date.now() + 12000;
  while (!stopping && Date.now() < deadline) {
    if (await isReady(url, verify)) return;
    await delay(150);
  }
  if (!stopping) throw new Error(`${name} did not become ready at ${url.origin}.`);
}

async function isMenu(response) {
  const items = await response.json().catch(() => null);
  return Array.isArray(items) && items.every(item =>
    Number.isInteger(item?.id) && typeof item.name === "string" && Number.isFinite(item.price));
}

async function main() {
  const customBackend = process.env.BACKEND_URL;
  const backendPort = customBackend ? 5000 : portNumber("BACKEND_PORT", 5000);
  const backend = new URL(customBackend || `http://127.0.0.1:${backendPort}`);
  const port = portNumber("PORT", 5173);
  const host = process.env.HOST || "localhost";
  const address = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  const probeHost = address.includes(":") ? `[${address}]` : address;
  const frontend = new URL(`http://${probeHost}:${port}`);

  const windows = process.platform === "win32";
  const systemPython = windows ? "python" : "python3";
  const venvPython = join(root, ".venv", windows ? "Scripts" : "bin", windows ? "python.exe" : "python");
  const python = process.env.PYTHON || (existsSync(venvPython) ? venvPython : systemPython);
  const dbPath = process.env.PADANG_DB_PATH;
  const flaskEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "GEMINI_API_KEY"));
  if (dbPath) flaskEnv.PADANG_DB_PATH = resolve(root, dbPath);

  await ensureRunning({
    name: "Flask API",
    url: new URL("/api/menu", backend),
    verify: isMenu,
    start: customBackend ? null : () => launch("Flask API", python, [
      "-u", "-m", "flask", "--app", "app.py", "run", "--host", "127.0.0.1",
      "--port", String(backendPort), "--no-reload", "--no-debugger",
    ], { cwd: join(root, "backend"), env: flaskEnv }),
  });
  if (stopping) return;

  await ensureRunning({
    name: "Cashier frontend",
    url: frontend,
    verify: async response => (await response.text()).includes('id="order-workspace"'),
    start: () => launch("Cashier frontend", process.execPath, ["frontend/server.mjs"], {
      env: { ...process.env, HOST: host, PORT: String(port), BACKEND_URL: backend.origin },
    }),
    reuse: backend.origin === "http://127.0.0.1:5000",
  });
  if (stopping) return;

  if (!(await isReady(new URL("/api/menu", frontend), isMenu))) {
    throw new Error("The cashier stopped before it could load the menu.");
  }
  if (!stopping) console.log(`Open the cashier at ${frontend.href}`);
}

process.once("SIGINT", () => stop());
process.once("SIGTERM", () => stop());
if (process.platform === "win32") process.once("SIGBREAK", () => stop());
await main().catch(error => fail(error.message));
