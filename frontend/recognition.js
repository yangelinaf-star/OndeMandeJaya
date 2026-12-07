import { requestJson } from "./menu.js";

const modelUrl = new URL("./models/best.onnx", import.meta.url).href;
const manifestUrl = new URL("./models/manifest.json", import.meta.url).href;
const runtimeDirectory = new URL("./runtime/", import.meta.url).href;
const runtimeUrl = runtimeDirectory + "ort.wasm.min.mjs";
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

async function apiRecognizes(path) {
  const status = await requestJson(path, { timeout: 3000 }).catch(() => null);
  return status?.available === true;
}

export async function recognitionStatus({ checkGemini = true } = {}) {
  if (checkGemini && await apiRecognizes(geminiScanPath)) return "gemini";
  if (await apiRecognizes("/api/recognize")) return "server";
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

function matchMenu(detections, menu) {
  const idsByName = new Map([...menu.values()].map(dish => [dish.name, dish.id]));
  return detections.map(({ className: name, confidence }) => {
    const matches = Object.hasOwn(menuMatches, name) ? menuMatches[name] : [];
    return {
      label: name.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase()),
      confidence,
      dishIds: matches.filter(dish => idsByName.has(dish)).map(dish => idsByName.get(dish)),
      requiresChoice: matches.length > 1,
    };
  });
}

export async function recognize(image, menu, mode, signal) {
  if (mode === "gemini") {
    const photo = await prepareGeminiPhoto(image);
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(45000);
    const { detections } = await requestJson(geminiScanPath, {
      method: "POST", body: photo, headers: { "Content-Type": "application/octet-stream" },
      signal: signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return detections;
  }
  if (mode === "server") {
    try {
      const { detections } = await requestJson("/api/recognize", {
        method: "POST", body: image, timeout: 60000,
      });
      return matchMenu(detections, menu);
    } catch (error) {
      if (![404, 405, 502, 503, 504].includes(error.status) || !(await browserModelAvailable())) throw error;
    }
  }

  return recognizeInBrowser(image, menu);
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
