import { loadMenu, requestJson, sendOrder } from "./menu.js";
import { geminiAvailable, recognize, recognitionStatus, sampleDetections } from "./recognition.js";
import { initDailyQueue } from "./daily-queue.js";

const byId = id => document.getElementById(id);
const money = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", maximumFractionDigits: 0,
}).format;
const cart = new Map();
const sessionKey = "onde-mande-draft";
const scanPreferenceKey = "rm-teraso-lamo.scan-model";
const samplePath = "/sample-padang.jpg";
const preview = byId("preview");
const camera = byId("camera");
const scanMode = byId("scan-mode");
const retryGemini = byId("retry-gemini");
const dialog = byId("checkout-dialog");
const customerName = byId("customer-name");
const orderDate = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" });
const quickNames = ["Rendang Daging Sapi", "Ayam Bakar (Potong 8)", "Ikan Nila Goreng", "Telur Barendo"];
const pages = {
  kasir: ["Kasir", "Pesanan baru", "Pindai hidangan pelanggan atau pilih langsung dari daftar menu."],
  menu: ["Daftar menu", "Daftar menu", "Cari hidangan dan tambahkan porsinya ke pesanan."],
  riwayat: ["Riwayat", "Riwayat pesanan", "Lihat pesanan yang sudah tersimpan."],
};
let menu;
let menuError = "";
let recognitionMode;
let geminiBackup = false;
let prefersGemini = false;
let retryPhoto;
let view;
let stream;
let cameraVersion = 0;
let cameraLoading = false;
let scanVersion = 0;
let scanController;
let scanning = false;
let photoUrl;
let historyVersion = 0;
let checkoutVersion = 0;
let quote;
let verifySave = false;
let saving = false;
let checkoutSaved = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

function notice(id, text = "", error = false) {
  const node = byId(id);
  node.textContent = text;
  node.hidden = !text;
  node.dataset.tone = error ? "error" : "info";
}

function scanNotice(text = "", error = false, offerMenu = false) {
  notice("scan-message", text, error);
  byId("scan-menu-link").hidden = !offerMenu;
}

function cancelScan() {
  scanVersion++;
  scanController?.abort();
  scanController = undefined;
  scanning = false;
  scanNotice();
  updateScanButtons();
}

function persistCart() {
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify({ lines: [...cart], verifySave, customerName: customerName.value }));
  } catch {
    // The current page can still take orders when browser storage is disabled.
  }
}

function restoreCart() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(sessionKey));
    for (const [id, line] of draft?.lines ?? []) cart.set(id, line);
    if (typeof draft?.customerName === "string") customerName.value = draft.customerName;
    verifySave = Boolean(draft?.verifySave || draft?.pending);
  } catch {
    cart.clear();
    verifySave = false;
  }
}

async function connect() {
  byId("connection").dataset.state = "loading";
  byId("connection-text").textContent = "Menghubungkan…";
  menuError = "";
  renderMenu();
  try {
    menu = await loadMenu();
    if (!verifySave) {
      for (const [id, line] of cart) {
        const fresh = menu.get(id);
        if (fresh) cart.set(id, { dish: fresh, quantity: line.quantity });
      }
      persistCart();
    }
    byId("connection").dataset.state = "online";
    byId("connection-text").textContent = "Server terhubung";
  } catch (error) {
    menuError = error.message;
    byId("connection").dataset.state = "offline";
    byId("connection-text").textContent = "Server terputus";
  }
  renderMenu();
  renderCart();
  updateScanButtons();
  await checkRecognition();
}

async function checkRecognition() {
  const mode = await recognitionStatus();
  geminiBackup = mode === "gemini" || (Boolean(mode) && await geminiAvailable());
  recognitionMode = mode;
  const localOption = byId("scan-mode-local");
  const labels = { feli: "YOLO", server: "AI di server", browser: "AI di browser" };
  localOption.textContent = labels[mode] || "YOLO";
  localOption.disabled = !mode || mode === "gemini";
  byId("scan-mode-gemini").disabled = !geminiBackup;
  byId("scan-mode-manual").hidden = Boolean(mode);
  scanMode.hidden = false;
  updateScannerChoice();
  updateScanButtons();
  return selectedRecognitionMode();
}

function selectedRecognitionMode() {
  return prefersGemini && geminiBackup ? "gemini" : recognitionMode;
}

function updateScannerChoice() {
  const mode = selectedRecognitionMode();
  scanMode.value = mode === "gemini" ? "gemini" : mode ? "local" : "manual";
  scanMode.dataset.state = mode ? "ready" : "manual";
  const privacy = byId("gemini-note");
  privacy.hidden = !mode;
  if (!geminiBackup) {
    privacy.textContent = "Gemini belum aktif. Setel kunci API pada server untuk memilih Gemini.";
  } else {
    privacy.textContent = mode === "gemini"
      ? "Foto pemindaian dikirim ke Google Gemini."
      : "Foto dapat dikirim ke Google saat AI lokal tidak menemukan padanan menu atau Anda memilih Coba Gemini.";
  }
}

scanMode.addEventListener("change", () => {
  prefersGemini = scanMode.value === "gemini";
  try {
    localStorage.setItem(scanPreferenceKey, scanMode.value);
  } catch {
    // The choice still works for this page when browser storage is unavailable.
  }
  updateScannerChoice();
});

function navigate() {
  const next = location.hash.slice(1);
  const target = Object.hasOwn(pages, next) ? next : "kasir";
  if (view === target) return;
  const previous = view;
  if (previous === "kasir") {
    stopCamera();
    cancelScan();
  }
  view = target;
  const [crumb, title, description] = pages[view];
  byId("breadcrumb").textContent = crumb;
  byId("page-title").textContent = title;
  byId("page-description").textContent = description;
  byId("order-workspace").hidden = view === "riwayat";
  byId("scanner").hidden = byId("quick-add").hidden = byId("daily-queue").hidden = view !== "kasir";
  byId("review").hidden = view !== "kasir" || !byId("detections").childElementCount;
  byId("catalog").hidden = view !== "menu";
  byId("history").hidden = view !== "riwayat";
  document.querySelectorAll("[data-view]").forEach(link => {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (view === "riwayat") void loadHistory();
  if (view === "kasir") dailyQueue.render();
  if (previous) {
    window.scrollTo(0, 0);
    byId("page-title").focus({ preventScroll: true });
  }
}

function updateScanButtons() {
  const checkingMode = recognitionMode === undefined;
  scanMode.disabled = !recognitionMode || scanning;
  camera.disabled = checkingMode || cameraLoading || (scanning && !stream);
  byId("capture").hidden = !stream || preview.hidden;
  byId("capture").disabled = scanning || !preview.videoWidth;
  byId("scan-again").hidden = !stream || !preview.hidden;
  byId("scan-again").disabled = scanning;
  byId("upload-button").hidden = byId("scan-footer").hidden = Boolean(stream);
  byId("upload-button").disabled = checkingMode || scanning || cameraLoading;
  byId("demo").disabled = scanning || cameraLoading || !menu;
  retryGemini.disabled = scanning || !retryPhoto;
  camera.querySelector("span").textContent = stream ? "Tutup kamera" : "Buka kamera";
  camera.classList.toggle("primary", !stream);
  camera.classList.toggle("secondary", !!stream);
  updateReviewButton();
}

function labelPreview(text) {
  byId("preview-label").replaceChildren(element("span"), document.createTextNode(text));
}

function showPhoto(image) {
  const photo = byId("scan-photo");
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = image ? URL.createObjectURL(image) : undefined;
  photo.src = photoUrl || samplePath;
  photo.alt = image ? "Foto hidangan pelanggan" : "Contoh sepiring nasi Padang dengan rendang";
  preview.hidden = true;
  photo.hidden = false;
  labelPreview(image ? "Foto pesanan" : "Foto contoh");
}

function showLivePreview() {
  closeReview();
  byId("scan-photo").hidden = true;
  preview.hidden = false;
  labelPreview("Kamera aktif");
  scanNotice();
  updateScanButtons();
  byId("capture").focus();
}

function stopCamera() {
  cameraVersion++;
  cameraLoading = false;
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  preview.pause();
  preview.srcObject = null;
  preview.hidden = true;
  byId("scan-photo").hidden = false;
  labelPreview(photoUrl ? "Foto pesanan" : "Foto contoh");
  updateScanButtons();
}

camera.addEventListener("click", async () => {
  if (stream) {
    if (scanning) cancelScan();
    stopCamera();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    scanNotice("Kamera memerlukan HTTPS atau localhost. Anda tetap bisa mengunggah foto.", true);
    return;
  }
  const version = ++cameraVersion;
  cameraLoading = true;
  updateScanButtons();
  scanNotice("Menunggu izin kamera…");
  try {
    const candidate = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false,
    });
    if (version !== cameraVersion) {
      candidate.getTracks().forEach(track => track.stop());
      return;
    }
    stream = candidate;
    preview.srcObject = stream;
    await preview.play();
    if (version !== cameraVersion) return;
    cameraLoading = false;
    showLivePreview();
  } catch {
    if (version !== cameraVersion) return;
    stopCamera();
    scanNotice("Kamera tidak tersedia. Periksa izin kamera atau unggah foto.", true);
  }
});
preview.addEventListener("loadeddata", updateScanButtons);

function closeReview() {
  retryPhoto = undefined;
  retryGemini.hidden = true;
  byId("review").hidden = true;
  byId("detections").replaceChildren();
}

async function scan(image, fromCamera = false, { forceGemini = false } = {}) {
  if (scanning || view !== "kasir") return;
  const version = ++scanVersion;
  const controller = new AbortController();
  let mode = forceGemini ? "gemini" : selectedRecognitionMode();
  let cloudScan = Boolean(image && mode === "gemini");
  scanController = controller;
  scanning = true;
  if (!forceGemini) {
    if (!fromCamera) stopCamera();
    closeReview();
    showPhoto(image);
  }
  updateScanButtons();
  const progress = cloudScan ? "Memindai dengan Gemini…" : fromCamera ? "Memindai bingkai kamera…" : "Memeriksa foto…";
  scanNotice(image ? progress : "", false, cloudScan);
  try {
    if (!menu) {
      scanNotice("Daftar menu belum tersedia. Periksa koneksi dan coba lagi.", true);
      return;
    }
    if (image && !mode) mode = await checkRecognition();
    if (version !== scanVersion) return;
    if (image && !mode) {
      scanNotice("Model AI belum tersedia. Gunakan foto contoh atau tambahkan hidangan lewat daftar menu.", true);
      return;
    }
    cloudScan = Boolean(image && mode === "gemini");
    const result = image
      ? await recognize(image, menu, mode, controller.signal, {
        onFallback: () => {
          if (version !== scanVersion) return;
          cloudScan = true;
          scanNotice("AI lokal belum menemukan padanan menu. Memindai dengan Gemini cadangan…", false, true);
        },
      })
      : { detections: sampleDetections(menu), provider: "example" };
    if (version !== scanVersion) return;
    const { detections, provider, backupMissed } = result;
    cloudScan = provider === "gemini";
    if (!detections.length) {
      const message = forceGemini
        ? "Gemini belum menemukan hidangan. Hasil sebelumnya masih tersedia."
        : fromCamera
        ? "Belum ada hidangan yang dikenali. Dekatkan kamera ke piring, pastikan makanan terlihat jelas, lalu pindai lagi."
        : "Belum ada hidangan yang dikenali. Coba foto lain atau buka daftar menu.";
      scanNotice(message, false, fromCamera || cloudScan);
      return;
    }
    scanNotice(backupMissed ? "Cadangan Gemini belum memberi padanan menu. Hasil AI lokal masih tersedia." : "");
    retryPhoto = image && !cloudScan && geminiBackup ? image : undefined;
    retryGemini.hidden = !retryPhoto;
    renderReview(detections, provider);
  } catch (error) {
    if (version === scanVersion) {
      const message = cloudScan && error.status === 504
        ? "Gemini terlalu lama merespons. Periksa koneksi internet dan coba pindai lagi."
        : error.message;
      scanNotice(message, true, cloudScan);
    }
  } finally {
    if (version === scanVersion) {
      scanController = undefined;
      scanning = false;
      updateScanButtons();
    }
  }
}

byId("upload-button").onclick = () => byId("upload").click();
byId("upload").onchange = event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (!/\.(jpe?g|png|webp)$/i.test(file.name) || !file.size || file.size > 8 * 1024 * 1024) {
    scanNotice("Pilih foto JPG, PNG, atau WebP hingga 8 MB.", true);
    return;
  }
  void scan(file);
};
byId("capture").onclick = () => {
  if (!stream || preview.hidden || !preview.videoWidth || scanning) return;
  const version = cameraVersion;
  const scanAtCapture = scanVersion;
  const scale = Math.min(1, 1280 / Math.max(preview.videoWidth, preview.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(preview.videoWidth * scale);
  canvas.height = Math.round(preview.videoHeight * scale);
  canvas.getContext("2d").drawImage(preview, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(blob => {
    if (version !== cameraVersion || scanAtCapture !== scanVersion) return;
    if (blob) void scan(blob, true);
    else scanNotice("Bingkai kamera gagal diambil. Coba pindai lagi.", true);
  }, "image/jpeg", 0.88);
};
byId("scan-again").onclick = showLivePreview;
byId("demo").onclick = () => void scan(null);
retryGemini.onclick = () => {
  if (retryPhoto) void scan(retryPhoto, Boolean(stream), { forceGemini: true });
};
byId("dismiss-review").onclick = () => {
  if (scanning) cancelScan();
  closeReview();
  (stream ? byId("scan-again") : camera).focus();
};

function renderReview(detections, provider) {
  const list = byId("detections");
  const example = provider === "example";
  const labels = { feli: "Hasil YOLO. ", gemini: "Hasil Gemini. " };
  list.replaceChildren();
  byId("review-description").textContent = example
    ? "Hasil contoh. Centang hidangan yang ingin ditambahkan."
    : (labels[provider] || "") + "Centang hidangan yang sesuai dengan isi piring.";

  detections.forEach(({ label, confidence, dishIds, requiresChoice, quantity = 1, included }) => {
    const dishes = dishIds.map(id => menu.get(id)).filter(Boolean);
    const row = element("div", "detection-row");
    const heading = element("div", "line-description");
    heading.append(element("strong", "", label));
    const details = [];
    if (quantity > 1) details.push(quantity + " porsi");
    if (confidence != null) details.push("Skor AI " + Math.round(confidence * 100) + "%");
    if (details.length) heading.append(element("small", "", details.join(" · ")));
    row.append(heading);
    if (!dishes.length) {
      row.append(element("span", "unpriced", included ? "Termasuk paket" : "Belum ada padanan menu"));
    } else {
      const select = element("select");
      select.setAttribute("aria-label", "Varian " + label);
      const check = element("input");
      check.type = "checkbox";
      check.dataset.quantity = quantity;
      check.setAttribute("aria-label", "Sertakan " + label);
      if (dishes.length > 1 || requiresChoice) select.add(new Option("Pilih varian", ""));
      for (const dish of dishes) select.add(new Option(dish.name + " · " + money(dish.price), dish.id));
      check.disabled = !select.value;
      check.checked = example && !check.disabled;
      select.onchange = () => {
        check.disabled = !select.value;
        check.checked = false;
        updateReviewButton();
      };
      check.onchange = updateReviewButton;
      row.append(select, check);
    }
    list.append(row);
  });
  byId("review").hidden = false;
  updateReviewButton();
  byId("review-title").focus();
}

function checkedDetections() {
  return [...byId("detections").querySelectorAll("input:checked")].map(check => ({
    dish: menu.get(Number(check.parentElement.querySelector("select").value)),
    quantity: Number(check.dataset.quantity),
  })).filter(({ dish }) => dish);
}

function updateReviewButton() {
  byId("add-detections").disabled = scanning || verifySave || !checkedDetections().length;
}

byId("review-form").onsubmit = event => {
  event.preventDefault();
  if (scanning || verifySave) return;
  let added = 0;
  for (const { dish, quantity } of checkedDetections()) {
    added += addDish(dish, quantity);
  }
  closeReview();
  renderCart();
  byId("order-message").textContent = added ? added + " porsi ditambahkan." : "Jumlah maksimum per hidangan adalah 99 porsi.";
  byId(stream ? "scan-again" : "order-title").focus();
};

function emptyMenu(container, text) {
  container.append(element("p", "notice", text));
}

function renderMenu() {
  const search = byId("menu-search").value.trim().toLocaleLowerCase("id-ID");
  const quick = byId("quick-menu");
  const catalog = byId("catalog-menu");
  for (const container of [quick, catalog]) {
    container.replaceChildren();
    if (!menu) {
      emptyMenu(container, menuError || "Memuat daftar menu…");
      if (menuError) {
        const retry = element("button", "button secondary", "Coba lagi");
        retry.onclick = () => void connect();
        container.append(retry);
      }
    }
  }
  if (!menu) return;
  const items = [...menu.values()];
  const featured = quickNames.map(name => items.find(dish => dish.name === name)).filter(Boolean);
  const visible = items.filter(dish => dish.name.toLocaleLowerCase("id-ID").includes(search));
  for (const dish of featured.length ? featured : items.slice(0, 4)) quick.append(dishButton(dish));
  for (const dish of visible) catalog.append(dishButton(dish));
  if (!items.length) emptyMenu(quick, "Belum ada hidangan aktif.");
  if (!visible.length) emptyMenu(catalog, search ? "Hidangan tidak ditemukan." : "Belum ada hidangan aktif.");
}

function dishButton(dish) {
  const button = element("button", "dish");
  button.type = "button";
  const mark = element("span", "dish-icon");
  mark.append(icon("dish"));
  const label = element("span", "line-description");
  label.append(element("strong", "", dish.name), element("small", "", money(dish.price)));
  const plus = element("span", "dish-plus");
  plus.append(icon("plus"));
  button.append(mark, label, plus);
  button.setAttribute("aria-label", "Tambah " + dish.name + ", " + money(dish.price));
  button.onclick = () => {
    if (verifySave) {
      void openCheckout();
      return;
    }
    const added = addDish(dish);
    renderCart();
    byId("order-message").textContent = added ? dish.name + " ditambahkan." : "Jumlah maksimum per hidangan adalah 99 porsi.";
  };
  return button;
}
byId("menu-search").oninput = renderMenu;

function addDish(dish, portions = 1) {
  const quantity = cart.get(dish.id)?.quantity ?? 0;
  const added = Math.min(portions, 99 - quantity);
  if (added > 0) cart.set(dish.id, { dish, quantity: quantity + added });
  return added;
}

function orderTotals(subtotal) {
  const tax = Math.round(subtotal / 10);
  return { subtotal, tax, total: subtotal + tax };
}

function showTotals(prefix, totals = {}) {
  for (const part of ["subtotal", "tax", "total"]) {
    byId(prefix + "-" + part).textContent = totals[part] == null ? "—" : money(totals[part]);
  }
}

customerName.addEventListener("input", () => {
  customerName.setCustomValidity("");
  persistCart();
});

function renderCart(focusId, focusDirection) {
  const list = byId("cart-items");
  list.replaceChildren();
  let count = 0;
  let subtotal = 0;
  let replacement;
  for (const [id, { dish, quantity }] of cart) {
    count += quantity;
    subtotal += quantity * dish.price;
    const row = element("li");
    const label = element("span", "line-description");
    label.append(element("strong", "", dish.name), element("small", "", money(dish.price) + " / porsi"));
    const controls = element("div", "quantity");
    for (const [direction, glyph, verb] of [[-1, "minus", "Kurangi"], [1, "plus", "Tambah"]]) {
      const button = element("button");
      button.type = "button";
      button.setAttribute("aria-label", verb + " " + dish.name);
      button.disabled = verifySave || quantity + direction > 99;
      button.append(icon(glyph));
      button.onclick = () => {
        const next = quantity + direction;
        if (next === 0) cart.delete(id);
        else cart.set(id, { dish, quantity: next });
        renderCart(id, direction);
      };
      if (id === focusId && direction === focusDirection && !button.disabled) replacement = button;
      if (direction === 1) controls.append(element("span", "", quantity));
      controls.append(button);
    }
    label.append(element("span", "line-total", money(quantity * dish.price)));
    row.append(label, controls);
    list.append(row);
  }
  const itemCount = count + " item";
  const totals = orderTotals(subtotal);
  customerName.readOnly = verifySave;
  byId("cart-empty").hidden = count > 0;
  byId("cart-count").textContent = byId("jump-count").textContent = itemCount;
  showTotals("cart", totals);
  byId("jump-total").textContent = money(totals.total);
  byId("mobile-order-bar").hidden = count === 0;
  byId("cart-jump").setAttribute("aria-label", "Lihat pesanan, " + itemCount);
  byId("checkout").disabled = count === 0;
  byId("checkout").firstChild.textContent = verifySave ? "Cek penyimpanan pesanan " : "Lanjut ke ringkasan ";
  byId("return-to-draft").hidden = !verifySave;
  byId("order-message").textContent = "";
  updateReviewButton();
  persistCart();
  if (focusId !== undefined) (replacement ?? byId("order-title")).focus();
}

byId("cart-jump").onclick = () => {
  if (view === "riwayat") {
    location.hash = "kasir";
    navigate();
  }
  byId("order-title").focus({ preventScroll: true });
  byId("order").scrollIntoView({ block: "start" });
};

function showQuote(result) {
  const list = byId("receipt-items");
  list.replaceChildren();
  for (const item of result.items) {
    const row = element("li");
    const label = element("span", "line-description");
    label.append(element("strong", "", item.name), element("small", "", item.quantity + " × " + money(item.price)));
    row.append(label, element("strong", "line-total", money(item.subtotal)));
    list.append(row);
  }
  showTotals("summary", orderTotals(result.total));
}

function showReceipt(order) {
  byId("checkout-summary").hidden = true;
  byId("checkout-description").hidden = true;
  byId("checkout-title").textContent = "Struk pesanan";
  byId("checkout-icon").replaceChildren(icon("receipt"));
  byId("receipt-customer").textContent = order.customerName;
  byId("receipt-time").textContent = orderDate.format(new Date(order.date));
  byId("receipt-queue-number").textContent = order.queueNumber == null ? "—" : String(order.queueNumber).padStart(3, "0");
  byId("receipt-transaction").textContent = "#" + order.transactionId;
  byId("receipt-lines").replaceChildren(...order.items.map(item => {
    const row = element("tr");
    row.append(
      element("td", "", item.name),
      element("td", "", item.quantity),
      element("td", "", money(item.price)),
      element("td", "", money(item.subtotal)),
    );
    return row;
  }));
  showTotals("receipt", order);
  byId("receipt").hidden = false;
}

function openSavedReceipt(order) {
  if (dialog.open) return;
  checkoutSaved = false;
  showReceipt(order);
  notice("checkout-message");
  updateCheckoutButtons();
  dialog.showModal();
  byId("print-receipt").focus();
}

function updateCheckoutButtons() {
  const showingReceipt = !byId("receipt").hidden;
  const showVerification = verifySave && !saving && !showingReceipt;
  byId("save-order").disabled = saving || !quote;
  byId("save-order").textContent = saving ? "Menyimpan…" : "Simpan pesanan";
  byId("save-order").hidden = byId("edit-order").hidden = showVerification || showingReceipt;
  byId("edit-order").disabled = byId("close-checkout").disabled = saving;
  byId("verify-in-history").hidden = byId("confirm-saved").hidden = byId("confirm-not-saved").hidden = !showVerification;
  byId("new-order").hidden = !checkoutSaved;
  byId("print-receipt").hidden = !showingReceipt;
}

async function openCheckout() {
  if (!cart.size || dialog.open) return;
  if (!verifySave) {
    customerName.setCustomValidity(customerName.value.trim() ? "" : "Masukkan nama pemesan.");
    if (!customerName.reportValidity()) return;
  }
  const version = ++checkoutVersion;
  quote = undefined;
  checkoutSaved = false;
  byId("checkout-summary").hidden = false;
  byId("receipt").hidden = true;
  byId("checkout-description").hidden = false;
  byId("checkout-title").textContent = "Ringkasan pesanan";
  byId("checkout-description").textContent = "Periksa daftar hidangan dan total.";
  byId("checkout-icon").replaceChildren(icon("receipt"));
  byId("summary-customer").textContent = customerName.value.trim() || "—";
  byId("receipt-items").replaceChildren();
  showTotals("summary");
  notice("checkout-message");
  updateCheckoutButtons();
  dialog.showModal();
  if (verifySave) {
    showSaveVerification();
    byId("verify-in-history").focus();
    return;
  }
  notice("checkout-message", "Memeriksa harga terbaru…");
  try {
    const result = await sendOrder("/api/calculate", { items: orderItems() });
    if (version !== checkoutVersion || !dialog.open) return;
    quote = result;
    applyPrices(result);
    showQuote(result);
    notice("checkout-message");
  } catch (error) {
    if (version === checkoutVersion && dialog.open) notice("checkout-message", error.message, true);
  } finally {
    if (version === checkoutVersion && dialog.open) updateCheckoutButtons();
  }
}

function orderItems() {
  return [...cart.values()].map(({ dish, quantity }) => ({ name: dish.name, quantity }));
}

function applyPrices(result) {
  for (const item of result.items) {
    const line = cart.get(item.menu_id);
    if (line) {
      const dish = { ...line.dish, price: item.price };
      cart.set(item.menu_id, { dish, quantity: line.quantity });
      menu?.set(dish.id, dish);
    }
  }
  renderMenu();
  renderCart();
}

function showSaveVerification() {
  const items = [...cart.values()].map(({ dish, quantity }) => ({
    name: dish.name, price: dish.price, quantity, subtotal: dish.price * quantity,
  }));
  showQuote({ items, total: items.reduce((total, item) => total + item.subtotal, 0) });
  byId("checkout-title").textContent = "Cek penyimpanan pesanan";
  byId("checkout-description").textContent = "Draf tersimpan di tab ini.";
  notice("checkout-message", "Status belum bisa dipastikan. Periksa Riwayat, lalu pilih apakah pesanan sudah tersimpan.", true);
}

function resetOrder() {
  verifySave = false;
  quote = undefined;
  cart.clear();
  customerName.value = "";
  customerName.setCustomValidity("");
  renderCart();
  cancelScan();
  stopCamera();
  closeReview();
  showPhoto(null);
}

function startNewOrder() {
  dialog.close();
  if (view !== "kasir") location.hash = "kasir";
  else customerName.focus();
}

byId("checkout").onclick = () => void openCheckout();
byId("close-checkout").onclick = byId("edit-order").onclick = () => dialog.close();
byId("new-order").onclick = startNewOrder;
byId("print-receipt").onclick = () => window.print();
byId("verify-in-history").onclick = () => {
  dialog.close();
  location.hash = "riwayat";
};
byId("confirm-saved").onclick = () => {
  resetOrder();
  startNewOrder();
};
byId("confirm-not-saved").onclick = () => {
  verifySave = false;
  renderCart();
  dialog.close();
  byId("checkout").focus();
};
byId("return-to-draft").onclick = () => {
  location.hash = "kasir";
  navigate();
  void openCheckout();
};
dialog.addEventListener("cancel", event => {
  if (saving) event.preventDefault();
});

byId("save-order").onclick = async () => {
  if (saving || verifySave || !quote || !dialog.open) return;
  const name = customerName.value.trim();
  verifySave = true;
  saving = true;
  persistCart();
  updateCheckoutButtons();
  notice("checkout-message", "Menyimpan pesanan…");
  try {
    const result = await sendOrder("/api/checkout", { items: orderItems() });
    if (!Number.isInteger(result.transaction_id) || !Array.isArray(result.items) || !Number.isFinite(result.total)) {
      throw new Error("Server belum mengirim struk pesanan.");
    }
    const order = {
      transactionId: result.transaction_id,
      customerName: name,
      date: new Date().toISOString(),
      items: result.items,
      ...orderTotals(result.total),
    };
    const priceChanged = quote.total !== result.total;
    const receipt = await dailyQueue.record(order).catch(() => order);
    checkoutSaved = true;
    resetOrder();
    showReceipt(receipt);
    byId("checkout-title").textContent = "Pesanan tersimpan";
    byId("checkout-icon").replaceChildren(icon("check"));
    if (receipt.queueNumber == null) notice("checkout-message", "Pesanan tersimpan. Nomor antrian belum tersedia.", true);
    else notice("checkout-message", priceChanged ? "Harga diperbarui saat penyimpanan. Struk menampilkan total terbaru." : "");
  } catch (error) {
    if (error.status === 400) {
      verifySave = false;
      quote = undefined;
      renderCart();
      notice("checkout-message", error.message, true);
    } else {
      renderCart();
      showSaveVerification();
    }
  } finally {
    saving = false;
    updateCheckoutButtons();
    if (checkoutSaved) byId("new-order").focus();
    else if (verifySave) byId("verify-in-history").focus();
  }
};

const historyClear = byId("clear-history");

async function loadHistory({ clear = false } = {}) {
  const version = ++historyVersion;
  byId("reload-history").disabled = true;
  historyClear.disabled = true;
  byId("history-table").hidden = true;
  notice("history-message", clear ? "Menghapus riwayat di browser ini…" : "Memuat transaksi…");
  try {
    const transactions = await requestJson("/api/transactions");
    if (version !== historyVersion) return;
    let persisted = true;
    if (clear) {
      const latestId = transactions.reduce((latest, { id }) => Math.max(latest, id), 0);
      persisted = await dailyQueue.clearHistory(latestId);
      if (version !== historyVersion) return;
    }
    const { cutoff, receipts } = dailyQueue.history();
    const visible = verifySave ? transactions : transactions.filter(({ id }) => id > cutoff);
    const rows = byId("transactions");
    rows.replaceChildren();
    for (const transaction of visible) {
      const row = element("tr");
      const timestamp = new Date(transaction.created_at.replace(" ", "T") + "Z");
      const receipt = receipts.get(transaction.id);
      const actions = element("td");
      if (receipt) {
        const button = element("button", "text-button", "Lihat struk");
        button.type = "button";
        button.setAttribute("aria-label", "Lihat struk transaksi " + transaction.id);
        button.onclick = () => openSavedReceipt(receipt);
        actions.append(button);
      } else actions.textContent = "—";
      row.append(
        element("td", "", "#" + transaction.id),
        element("td", "", Number.isNaN(+timestamp) ? "—" : orderDate.format(timestamp)),
        element("td", "", receipt?.customerName || "—"),
        element("td", "", money(transaction.total_price)),
        element("td", "", receipt ? money(receipt.total) : "—"),
        actions,
      );
      rows.append(row);
    }
    byId("history-table").hidden = !visible.length;
    historyClear.disabled = verifySave || (!visible.length && !receipts.size);
    if (clear) {
      const message = persisted
        ? "Riwayat di browser ini dihapus. Nomor antrian dimulai lagi dari 001."
        : "Nomor antrian dimulai lagi dari 001. Reset hanya berlaku selama halaman ini terbuka.";
      notice("history-message", message, !persisted);
    } else if (verifySave && cutoff) {
      notice("history-message", "Riwayat dari server ditampilkan untuk mengecek penyimpanan draf.");
    } else {
      notice("history-message", visible.length ? "" : "Belum ada transaksi di riwayat ini.");
    }
  } catch (error) {
    if (version === historyVersion) notice("history-message", error.message, true);
  } finally {
    if (version === historyVersion) {
      byId("reload-history").disabled = false;
      if (clear && view === "riwayat") byId("reload-history").focus();
    }
  }
}

byId("reload-history").onclick = () => void loadHistory();
historyClear.onclick = () => {
  if (window.confirm("Hapus riwayat dan struk di browser ini, kosongkan antrian, lalu mulai lagi dari nomor 001?")) {
    void loadHistory({ clear: true });
  }
};
window.addEventListener("hashchange", navigate);
window.addEventListener("pagehide", () => {
  stopCamera();
  cancelScan();
});
const dailyQueue = initDailyQueue({
  onReceipt: openSavedReceipt,
  onHistoryCleared: () => {
    if (view === "riwayat") void loadHistory();
  },
});
try {
  prefersGemini = localStorage.getItem(scanPreferenceKey) === "gemini";
} catch {
  // Start with the default scanner when browser storage is unavailable.
}
restoreCart();
navigate();
renderCart();
void connect();
