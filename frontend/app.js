import { menu } from "./menu.js";
import { recognize, demoMode } from "./recognition.js";

const byId = id => document.getElementById(id);
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const money = amount => rupiah.format(amount);
const cart = new Map(); // In-memory state: dish ID → quantity. Refresh starts a new session.
const preview = byId("preview");
let screen = "scan";
let stream;
let cameraRequest = 0;
let scanRequest = 0;
let selectedDish;
let photoUrl;

for (const [id, dish] of Object.entries(menu)) {
  byId("sample").add(new Option(dish.name, id));
}
byId("demo-controls").hidden = !demoMode;

// Leaving the scan screen releases the webcam and invalidates pending work.
function stopCamera() {
  cameraRequest++;
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  preview.srcObject = null;
  preview.hidden = true;
  byId("camera-placeholder").hidden = false;
  byId("camera").textContent = "Aktifkan kamera";
  byId("camera").disabled = false;
  byId("capture").disabled = true;
}

function show(next) {
  if (next === "payment" && cart.size === 0) return;
  if (screen === "scan") {
    stopCamera();
    scanRequest++;
    setBusy(false);
    byId("scan-message").textContent = "";
  }
  if (screen === "result") {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = undefined;
    byId("result-photo").removeAttribute("src");
    byId("result-photo").hidden = true;
    selectedDish = undefined;
  }
  screen = next;
  document.querySelectorAll("main section").forEach(section => {
    section.hidden = section.id !== next;
  });
  document.querySelectorAll("[data-step]").forEach(step => {
    if (step.dataset.step === next) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });
  if (next === "payment") byId("payment-message").textContent = "";
  if (next === "cart") renderCart();
  byId(next).querySelector("h1").focus();
}

function setBusy(busy) {
  byId("demo").disabled = busy;
  byId("upload").disabled = busy;
  byId("capture").disabled = busy || !stream || preview.videoWidth === 0;
}

byId("camera").onclick = async () => {
  if (stream) {
    stopCamera();
    return;
  }
  const request = ++cameraRequest;
  byId("camera").disabled = true;
  byId("scan-message").textContent = "Menunggu izin kamera…";
  try {
    const nextStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    if (request !== cameraRequest) {
      nextStream.getTracks().forEach(track => track.stop());
      return;
    }
    stream = nextStream;
    preview.srcObject = stream;
    await preview.play();
    if (request !== cameraRequest) return;
    preview.hidden = false;
    byId("camera-placeholder").hidden = true;
    byId("camera").textContent = "Matikan kamera";
    byId("capture").disabled = byId("upload").disabled || !preview.videoWidth;
    if (!byId("upload").disabled) byId("scan-message").textContent = "";
  } catch {
    if (request !== cameraRequest) return;
    stopCamera();
    byId("scan-message").textContent = "Kamera tidak tersedia. Periksa izin atau pilih foto.";
  } finally {
    if (request === cameraRequest) byId("camera").disabled = false;
  }
};

async function scan(imageOrPromise) {
  if (screen !== "scan" || byId("upload").disabled) return;
  const request = ++scanRequest;
  setBusy(true);
  byId("scan-message").textContent = "Memeriksa foto…";
  try {
    const image = await imageOrPromise;
    if (request !== scanRequest) return;
    const dishId = await recognize(image, byId("sample").value);
    if (request !== scanRequest) return;
    if (!Object.hasOwn(menu, dishId)) {
      byId("scan-message").textContent = "Hidangan belum dikenali. Coba foto lain.";
      return;
    }
    selectedDish = dishId;
    byId("dish-name").textContent = menu[dishId].name;
    byId("dish-price").textContent = money(menu[dishId].price);
    byId("result-note").textContent = demoMode ? "Hasil simulasi mengikuti hidangan contoh yang dipilih." : "";
    if (image) {
      photoUrl = URL.createObjectURL(image);
      byId("result-photo").src = photoUrl;
      byId("result-photo").hidden = false;
    }
    show("result");
  } catch {
    if (request === scanRequest) byId("scan-message").textContent = "Pemeriksaan gagal. Coba lagi atau pilih foto lain.";
  } finally {
    if (request === scanRequest) setBusy(false);
  }
}

byId("demo").onclick = () => scan(null);
byId("upload").onchange = event => {
  const image = event.target.files[0];
  event.target.value = ""; // Allow retrying the same file.
  if (!image) return;
  if (!image.type.startsWith("image/") || image.size > 8 * 1024 * 1024) {
    byId("scan-message").textContent = "Pilih berkas gambar hingga 8 MB.";
    return;
  }
  void scan(image);
};
byId("capture").onclick = () => {
  if (!preview.videoWidth) return;
  // Copy one video frame to a canvas, then encode it as a JPEG file in memory.
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1280 / Math.max(preview.videoWidth, preview.videoHeight));
  canvas.width = Math.round(preview.videoWidth * scale);
  canvas.height = Math.round(preview.videoHeight * scale);
  canvas.getContext("2d").drawImage(preview, 0, 0, canvas.width, canvas.height);
  void scan(new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Empty image")), "image/jpeg", 0.88);
  }));
};

const total = () => [...cart].reduce((sum, [id, quantity]) => sum + menu[id].price * quantity, 0);

function updateCart() {
  const count = [...cart.values()].reduce((sum, quantity) => sum + quantity, 0);
  byId("cart-nav").textContent = "Keranjang (" + count + ")";
  byId("cart-total").textContent = money(total());
  byId("payment-total").textContent = money(total());
  byId("checkout").disabled = count === 0;
  byId("empty").hidden = count > 0;
}

function renderCart() {
  updateCart();
  byId("items").replaceChildren();
  for (const [id, quantity] of cart) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = menu[id].name + " · " + quantity + " × " + money(menu[id].price);
    const actions = document.createElement("div");
    actions.className = "actions";
    const controls = [
      ["−", "Kurangi", Math.max(1, quantity - 1)],
      ["+", "Tambah", Math.min(99, quantity + 1)],
      ["Hapus", "Hapus", 0],
    ];
    for (const [text, verb, nextQuantity] of controls) {
      const button = document.createElement("button");
      button.textContent = text;
      button.setAttribute("aria-label", verb + " " + menu[id].name);
      button.disabled = nextQuantity === quantity;
      button.onclick = () => {
        if (nextQuantity) cart.set(id, nextQuantity);
        else cart.delete(id);
        renderCart();
        const replacement = [...byId("items").querySelectorAll("button")].find(
          candidate => !candidate.disabled && candidate.getAttribute("aria-label") === button.getAttribute("aria-label"),
        );
        (replacement || byId("cart").querySelector("h1")).focus();
      };
      actions.append(button);
    }
    item.append(label, actions);
    byId("items").append(item);
  }
}

byId("add").onclick = () => {
  if (screen !== "result" || !selectedDish) return;
  cart.set(selectedDish, Math.min(99, (cart.get(selectedDish) || 0) + 1));
  show("cart");
};

byId("fail").onclick = () => {
  byId("payment-message").textContent = "Pembayaran simulasi gagal. Keranjang masih tersimpan.";
};

byId("pay").onclick = () => {
  if (screen !== "payment" || cart.size === 0) return;
  const amount = total();
  const reference = "DEMO-" + Date.now().toString(36).toUpperCase();
  byId("receipt").textContent = reference + " · Total simulasi " + money(amount);
  cart.clear();
  updateCart();
  show("done");
};

byId("cart-nav").onclick = () => show("cart");
document.querySelectorAll("[data-go]").forEach(button => {
  button.onclick = () => show(button.dataset.go);
});
window.addEventListener("pagehide", () => {
  stopCamera();
  scanRequest++;
  setBusy(false);
  byId("scan-message").textContent = "";
});
updateCart();
document.querySelector('[data-step="scan"]').setAttribute("aria-current", "step");

