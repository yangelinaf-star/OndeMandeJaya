import { requestJson } from "./menu.js";

const modelUrl = new URL("./models/best.onnx", import.meta.url).href;
const manifestUrl = new URL("./models/manifest.json", import.meta.url).href;
const runtimeDirectory = new URL("./runtime/", import.meta.url).href;
const runtimeUrl = runtimeDirectory + "ort.wasm.min.mjs";
const localScanPath = "/api/detect";
const legacyScanPath = "/api/recognize";
const geminiScanPath = "/api/gemini-scan";
const confidenceThreshold = 0.25;
const overlapThreshold = 0.7;
const maxDetections = 30;

// Ingredient-level model labels sometimes correspond to several priced dishes.
const menuMatches = {
  ati_ampela: ["Ati Ampela"],
  ayam_potong_4: ["Ayam Bakar (Potong 4)", "Ayam Goreng (Potong 4)", "Ayam Gulai (Potong 4)"],
  ayam_potong_8: ["Ayam Bakar (Potong 8)", "Ayam Goreng (Potong 8)", "Ayam Gulai (Potong 8)"],
  gulai_cincang: ["Gulai Cincang (Isi 5)"],
  ikan_bawal: ["Ikan Bawal Goreng", "Ikan Bawal Bakar"],
  ikan_lele: ["Ikan Lele Goreng"],
  ikan_nila: ["Ikan Nila Goreng", "Ikan Nila Bakar"],
  kembung_bakar: ["Ikan Kembung Bakar"],
  rendang: ["Rendang Daging Sapi"],
  telur_ceplok: ["Telur Ceplok"],
  tunjang: ["Tunjang"],
};
let scanner;

async function scanRequest(path, { timeout, ...options }, signal) {
  if (!signal) return requestJson(path, { timeout, ...options });
  signal.throwIfAborted();

  const request = new AbortController();
  const abort = () => request.abort();
  const timer = setTimeout(abort, timeout);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const result = await requestJson(path, { ...options, signal: request.signal });
    signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

async function apiRecognizes(path, field = "available", signal) {
  const status = await scanRequest(path, { timeout: 3000 }, signal).catch(() => null);
  signal?.throwIfAborted();
  return status?.[field] === true;
}

export function geminiAvailable(signal) {
  return apiRecognizes(geminiScanPath, "available", signal);
}

export async function recognitionStatus({ checkGemini = true } = {}) {
  if (await apiRecognizes(`${localScanPath}/status`, "model_ready")) return "feli";
  if (await apiRecognizes(legacyScanPath)) return "server";
  if (checkGemini && await geminiAvailable()) return "gemini";
  return (await browserModelAvailable()) ? "browser" : null;
}

async function browserModelAvailable() {
  if (!globalThis.Worker || !globalThis.WebAssembly || !globalThis.createImageBitmap) return false;
  const assets = [manifestUrl, modelUrl, runtimeUrl,
    runtimeDirectory + "ort-wasm-simd-threaded.mjs",
    runtimeDirectory + "ort-wasm-simd-threaded.wasm"];
  try {
    const responses = await Promise.all(assets.map(url => fetch(url, {
      method: "HEAD", signal: AbortSignal.timeout(5000),
    })));
    return responses.every(response => response.ok);
  } catch {
    return false;
  }
}

async function loadScanner() {
  const [runtime, model] = await Promise.all([import(runtimeUrl), requestJson(manifestUrl)]);
  if (model.size !== 640 || !model.labels?.length || !model.labels.every(label => typeof label === "string")) {
    throw new Error("Unexpected browser model manifest");
  }
  runtime.env.wasm.wasmPaths = runtimeDirectory;
  runtime.env.wasm.numThreads = 1;
  runtime.env.wasm.proxy = true;
  runtime.env.wasm.initTimeout = 30000;
  const session = await runtime.InferenceSession.create(modelUrl, { executionProviders: ["wasm"] });
  return { runtime, model, session };
}

async function decodePhoto(image) {
  try {
    return await createImageBitmap(image);
  } catch {
    throw new Error("Foto tidak dapat dibaca. Pilih foto JPG, PNG, atau WebP.");
  }
}

async function prepareGeminiPhoto(image) {
  if (!globalThis.createImageBitmap) return image;
  const photo = await decodePhoto(image);
  try {
    const scale = Math.min(1, 1280 / Math.max(photo.width, photo.height));
    if (scale === 1 && image.type === "image/jpeg" && image.size <= 256 * 1024) return image;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(photo.width * scale));
    canvas.height = Math.max(1, Math.round(photo.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return image;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return jpeg?.size && (scale < 1 || jpeg.size < image.size) ? jpeg : image;
  } finally {
    photo.close();
  }
}

async function photoInput(image, size) {
  const photo = await decodePhoto(image);
  try {
    if (photo.width * photo.height > 36_000_000) throw new Error("Ukuran foto maksimal 36 megapiksel.");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const scale = Math.min(size / photo.width, size / photo.height);
    const width = Math.max(1, Math.round(photo.width * scale));
    const height = Math.max(1, Math.round(photo.height * scale));
    context.fillStyle = "#727272";
    context.fillRect(0, 0, size, size);
    context.drawImage(photo, Math.floor((size - width) / 2), Math.floor((size - height) / 2), width, height);
    const { data } = context.getImageData(0, 0, size, size);
    const pixels = size * size;
    const channels = new Float32Array(3 * pixels);
    for (let index = 0; index < pixels; index++) {
      channels[index] = data[index * 4] / 255;
      channels[index + pixels] = data[index * 4 + 1] / 255;
      channels[index + 2 * pixels] = data[index * 4 + 2] / 255;
    }
    return channels;
  } finally {
    photo.close();
  }
}

function overlap(first, second) {
  const width = Math.max(0, Math.min(first.right, second.right) - Math.max(first.left, second.left));
  const height = Math.max(0, Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top));
  const intersection = width * height;
  return intersection / (first.area + second.area - intersection);
}

function readDetections(output, labels) {
  const [batch, channels, proposals] = output.dims;
  if (batch !== 1 || channels < 4 + labels.length || !proposals) throw new Error("Unexpected YOLO output shape");
  const values = output.data;
  const candidates = [];
  for (let index = 0; index < proposals; index++) {
    let confidence = confidenceThreshold;
    let category = -1;
    for (let classIndex = 0; classIndex < labels.length; classIndex++) {
      const score = values[(classIndex + 4) * proposals + index];
      if (score > confidence) {
        confidence = score;
        category = classIndex;
      }
    }
    if (category < 0) continue;
    const x = values[index];
    const y = values[proposals + index];
    const width = values[2 * proposals + index];
    const height = values[3 * proposals + index];
    if (!(width > 0 && height > 0)) continue;
    candidates.push({
      category, confidence, area: width * height,
      left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2,
    });
  }

  const kept = [];
  for (const candidate of candidates.sort((a, b) => b.confidence - a.confidence)) {
    if (kept.some(box => box.category === candidate.category && overlap(box, candidate) > overlapThreshold)) continue;
    kept.push(candidate);
    if (kept.length === maxDetections) break;
  }

  return kept.map(({ category, confidence }) => ({ className: labels[category], confidence }));
}

function classLabel(name) {
  return name.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

function matchMenu(detections, menu) {
  const idsByName = new Map([...menu.values()].map(dish => [dish.name, dish.id]));
  return detections.map(({ className: name, confidence }) => {
    const matches = Object.hasOwn(menuMatches, name) ? menuMatches[name] : [];
    return {
      label: classLabel(name),
      confidence,
      dishIds: matches.filter(dish => idsByName.has(dish)).map(dish => idsByName.get(dish)),
      requiresChoice: matches.length > 1,
    };
  });
}

function matchLocalMenu(foods, menu) {
  if (!Array.isArray(foods)) return [];
  const idsByName = new Map([...menu.values()].map(dish => [dish.name, dish.id]));
  const detections = [];
  for (const food of foods) {
    if (!food || typeof food !== "object") continue;
    const menuName = typeof food.menu_name === "string" ? food.menu_name.trim() : "";
    const className = typeof food.class_name === "string" ? food.class_name.trim() : "";
    const label = menuName.replace(/ \(Termasuk Paket\)$/i, "") || classLabel(className);
    if (!label) continue;

    const included = food.included_in_package === true;
    const candidateNames = new Set();
    if (Array.isArray(food.candidate_menus)) {
      for (const candidate of food.candidate_menus) {
        const name = typeof candidate === "string" ? candidate : candidate?.name;
        if (typeof name === "string" && name.trim()) candidateNames.add(name.trim());
      }
    }
    if (!candidateNames.size && menuName) candidateNames.add(menuName);

    const dishIds = new Set();
    if (!included) {
      if (menu.has(food.menu_id)) dishIds.add(food.menu_id);
      for (const name of candidateNames) {
        if (idsByName.has(name)) dishIds.add(idsByName.get(name));
      }
    }
    detections.push({
      label,
      confidence: Number.isFinite(food.confidence) ? food.confidence : undefined,
      dishIds: [...dishIds],
      requiresChoice: !included && (candidateNames.size > 1 || dishIds.size > 1 || food.needs_confirmation === true),
      quantity: Number.isSafeInteger(food.quantity) && food.quantity > 0 ? food.quantity : 1,
      included,
    });
  }
  return detections;
}

async function recognizeWithLocalModel(image, menu, mode, signal) {
  if (mode === "feli") {
    const extensions = { "image/png": "png", "image/webp": "webp" };
    const extension = extensions[image.type] || image.name?.match(/\.(jpe?g|png|webp)$/i)?.[1] || "jpg";
    const body = new FormData();
    body.append("image", image, `scan.${extension.toLowerCase()}`);
    const result = await scanRequest(localScanPath, { method: "POST", body, timeout: 60000 }, signal);
    return matchLocalMenu(result?.detected_foods, menu);
  }
  const result = await scanRequest(legacyScanPath, { method: "POST", body: image, timeout: 60000 }, signal);
  const detections = Array.isArray(result?.detections) ? result.detections : [];
  return matchMenu(detections, menu);
}

async function recognizeWithGemini(image, signal, beforeSend) {
  signal?.throwIfAborted();
  const photo = await prepareGeminiPhoto(image);
  signal?.throwIfAborted();
  beforeSend?.();
  const result = await scanRequest(geminiScanPath, {
    method: "POST", body: photo, headers: { "Content-Type": "application/octet-stream" }, timeout: 45000,
  }, signal);
  return Array.isArray(result?.detections) ? result.detections : [];
}

export async function recognize(image, menu, mode, signal, { onFallback } = {}) {
  if (mode === "gemini") return { detections: await recognizeWithGemini(image, signal), provider: mode };
  if (mode !== "feli" && mode !== "server") {
    return { detections: await recognizeInBrowser(image, menu), provider: "browser" };
  }

  const matchesMenu = detections => detections.some(row => row.dishIds.some(id => menu.has(id)));
  let localDetections = [];
  let primaryError;
  try {
    localDetections = await recognizeWithLocalModel(image, menu, mode, signal);
    if (matchesMenu(localDetections)) return { detections: localDetections, provider: mode };
  } catch (error) {
    signal?.throwIfAborted();
    const { status } = error;
    const retryable = status == null || [404, 405, 408].includes(status) || status >= 500;
    const invalidResponse = status >= 200 && status < 300;
    if (!retryable && !invalidResponse) throw error;
    primaryError = error;
  }

  if (await geminiAvailable(signal)) {
    try {
      const detections = await recognizeWithGemini(image, signal, onFallback);
      if (matchesMenu(detections) || !localDetections.length) return { detections, provider: "gemini" };
    } catch (error) {
      signal?.throwIfAborted();
      if (!localDetections.length) throw error;
    }
    return { detections: localDetections, provider: mode, backupMissed: true };
  }
  if (localDetections.length) return { detections: localDetections, provider: mode };
  const browserReady = await browserModelAvailable();
  signal?.throwIfAborted();
  if (browserReady) return { detections: await recognizeInBrowser(image, menu), provider: "browser" };
  if (primaryError) throw primaryError;
  return { detections: [], provider: mode };
}

async function recognizeInBrowser(image, menu) {
  scanner ??= loadScanner();
  let loaded;
  try {
    loaded = await scanner;
  } catch {
    scanner = undefined;
    throw new Error("Model AI tidak dapat dimuat. Coba lagi atau pilih menu secara manual.");
  }
  const { runtime, model, session } = loaded;
  const channels = await photoInput(image, model.size);
  const input = new runtime.Tensor("float32", channels, [1, 3, model.size, model.size]);
  let boxOutput;
  try {
    const output = await session.run({ [session.inputNames[0]]: input }, [model.boxOutput]);
    boxOutput = output[model.boxOutput];
    return matchMenu(readDetections(boxOutput, model.labels), menu);
  } catch {
    throw new Error("Foto gagal dipindai. Coba foto lain atau pilih menu secara manual.");
  } finally {
    input.dispose();
    boxOutput?.dispose();
  }
}

export function sampleDetections(menu) {
  const rendang = [...menu.values()].find(dish => dish.name === "Rendang Daging Sapi");
  return [
    { label: "Rendang", dishIds: rendang ? [rendang.id] : [] },
    { label: "Nasi", dishIds: [] },
    { label: "Daun Singkong", dishIds: [] },
    { label: "Sambal", dishIds: [] },
  ];
}
