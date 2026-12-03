import { loadMenu, requestJson, sendOrder } from "./menu.js";
import { recognize, recognitionStatus, sampleDetections } from "./recognition.js";

const byId = id => document.getElementById(id);
const money = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", maximumFractionDigits: 0,
}).format;
const cart = new Map();
const sessionKey = "onde-mande-draft";
const samplePath = "/sample-padang.jpg";
const preview = byId("preview");
const camera = byId("camera");
const dialog = byId("checkout-dialog");
const quickNames = ["Rendang Daging Sapi", "Ayam Bakar (Potong 8)", "Ikan Nila Goreng", "Telur Barendo"];
const pages = {
  kasir: ["Kasir", "Pesanan baru", "Pindai hidangan pelanggan atau pilih langsung dari daftar menu."],
  menu: ["Daftar menu", "Daftar menu", "Cari hidangan dan tambahkan porsinya ke pesanan."],
  riwayat: ["Riwayat", "Riwayat pesanan", "Lihat pesanan yang sudah tersimpan."],
};
let menu;
let menuError = "";
let aiAvailable = false;
let view;
let stream;
let cameraVersion = 0;
let cameraLoading = false;
let scanVersion = 0;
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

function persistCart() {
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify({ lines: [...cart], verifySave }));
  } catch {
    // The current page can still take orders when browser storage is disabled.
  }
}

function restoreCart() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(sessionKey));
    for (const [id, line] of draft?.lines ?? []) cart.set(id, line);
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
  aiAvailable = await recognitionStatus();
  byId("scan-mode").textContent = aiAvailable ? "AI di browser" : "Mode manual";
  byId("scan-mode").dataset.state = aiAvailable ? "ready" : "manual";
  byId("scan-mode").hidden = false;
}

function navigate() {
  const next = location.hash.slice(1);
  const target = Object.hasOwn(pages, next) ? next : "kasir";
  if (view === target) return;
  const previous = view;
  if (previous === "kasir") {
    stopCamera();
    scanVersion++;
    if (scanning) notice("scan-message");
    scanning = false;
    updateScanButtons();
  }
  view = target;
  const [crumb, title, description] = pages[view];
  byId("breadcrumb").textContent = crumb;
  byId("page-title").textContent = title;
  byId("page-description").textContent = description;
  byId("order-workspace").hidden = view === "riwayat";
  byId("scanner").hidden = byId("quick-add").hidden = view !== "kasir";
  byId("review").hidden = view !== "kasir" || !byId("detections").childElementCount;
  byId("catalog").hidden = view !== "menu";
  byId("history").hidden = view !== "riwayat";
  document.querySelectorAll("[data-view]").forEach(link => {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (view === "riwayat") void loadHistory();
  if (previous) {
    window.scrollTo(0, 0);
    byId("page-title").focus({ preventScroll: true });
  }
}

function updateScanButtons() {
  camera.disabled = scanning || cameraLoading;
  byId("upload-button").disabled = scanning;
  byId("capture").hidden = !stream;
  byId("capture").disabled = scanning || !preview.videoWidth;
  byId("demo").disabled = scanning || !menu;
  camera.querySelector("span").textContent = stream ? "Tutup kamera" : "Buka kamera";
  camera.classList.toggle("primary", !stream);
  camera.classList.toggle("secondary", !!stream);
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
  if (!stream) labelPreview(image ? "Foto pesanan" : "Foto contoh");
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
    stopCamera();
    notice("scan-message");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    notice("scan-message", "Kamera memerlukan HTTPS atau localhost. Anda tetap bisa mengunggah foto.", true);
    return;
  }
  const version = ++cameraVersion;
  cameraLoading = true;
  updateScanButtons();
  notice("scan-message", "Menunggu izin kamera…");
  try {
    const candidate = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } }, audio: false,
    });
    if (version !== cameraVersion) {
      candidate.getTracks().forEach(track => track.stop());
      return;
    }
    stream = candidate;
    preview.srcObject = stream;
    await preview.play();
    if (version !== cameraVersion) return;
    closeReview();
    byId("scan-photo").hidden = true;
    preview.hidden = false;
    labelPreview("Kamera aktif");
    cameraLoading = false;
    updateScanButtons();
    notice("scan-message");
  } catch {
    if (version !== cameraVersion) return;
    stopCamera();
    notice("scan-message", "Kamera tidak tersedia. Periksa izin kamera atau unggah foto.", true);
  }
});
preview.addEventListener("loadeddata", updateScanButtons);

function closeReview() {
  byId("review").hidden = true;
  byId("detections").replaceChildren();
}

async function scan(image) {
  if (scanning || view !== "kasir") return;
  const version = ++scanVersion;
  scanning = true;
  stopCamera();
  closeReview();
  showPhoto(image);
  notice("scan-message", image ? "Memeriksa foto…" : "");
  try {
    if (!menu) {
      notice("scan-message", "Daftar menu belum tersedia. Periksa koneksi dan coba lagi.", true);
      return;
    }
    if (image && !aiAvailable) await checkRecognition();
    if (version !== scanVersion) return;
    if (image && !aiAvailable) {
      notice("scan-message", "Model AI di browser belum tersedia. Gunakan foto contoh atau tambahkan hidangan lewat daftar menu.", true);
      return;
    }
    const detections = image ? await recognize(image, menu) : sampleDetections(menu);
    if (version !== scanVersion) return;
    if (!detections.length) {
      notice("scan-message", "Belum ada hidangan yang dikenali. Coba foto lain atau buka daftar menu.");
      return;
    }
    notice("scan-message");
    renderReview(detections, !image);
  } catch (error) {
    if (version === scanVersion) notice("scan-message", error.message, true);
  } finally {
    if (version === scanVersion) {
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
    notice("scan-message", "Pilih foto JPG, PNG, atau WebP hingga 8 MB.", true);
    return;
  }
  void scan(file);
};
byId("capture").onclick = () => {
  if (!preview.videoWidth || scanning) return;
  const version = cameraVersion;
  const scale = Math.min(1, 1280 / Math.max(preview.videoWidth, preview.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(preview.videoWidth * scale);
  canvas.height = Math.round(preview.videoHeight * scale);
  canvas.getContext("2d").drawImage(preview, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(blob => {
    if (version !== cameraVersion) return;
    if (blob) void scan(blob);
    else notice("scan-message", "Foto gagal diambil. Coba lagi atau unggah foto.", true);
  }, "image/jpeg", 0.88);
};
byId("demo").onclick = () => void scan(null);
byId("dismiss-review").onclick = () => {
  closeReview();
  camera.focus();
};

function renderReview(detections, example) {
  const list = byId("detections");
  list.replaceChildren();
  byId("review-description").textContent = example
    ? "Hasil contoh. Centang hidangan yang ingin ditambahkan."
    : "Pilih varian dan centang hidangan sesuai isi piring.";

  detections.forEach(({ label, confidence, dishIds, requiresChoice }) => {
    const dishes = dishIds.map(id => menu.get(id)).filter(Boolean);
    const row = element("div", "detection-row");
    const heading = element("div", "line-description");
    heading.append(element("strong", "", label));
    if (confidence != null) heading.append(element("small", "", "Keyakinan " + Math.round(confidence * 100) + "%"));
    row.append(heading);
    if (!dishes.length) {
      row.append(element("span", "unpriced", "Belum ada padanan menu"));
    } else {
      const select = element("select");
      select.setAttribute("aria-label", "Varian " + label);
      const check = element("input");
      check.type = "checkbox";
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
  return [...byId("detections").querySelectorAll("input:checked")].map(check =>
    menu.get(Number(check.parentElement.querySelector("select").value)));
}

function updateReviewButton() {
  byId("add-detections").disabled = verifySave || !checkedDetections().length;
}

byId("review-form").onsubmit = event => {
  event.preventDefault();
  if (verifySave) return;
  let added = 0;
  for (const dish of checkedDetections()) {
    if (addDish(dish)) added++;
  }
  closeReview();
  renderCart();
  byId("order-message").textContent = added ? added + " porsi ditambahkan." : "Jumlah maksimum per hidangan adalah 99 porsi.";
  byId("order-title").focus();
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

function addDish(dish) {
  const quantity = cart.get(dish.id)?.quantity ?? 0;
  if (quantity >= 99) return false;
  cart.set(dish.id, { dish, quantity: quantity + 1 });
  return true;
}

function renderCart(focusId, focusDirection) {
  const list = byId("cart-items");
  list.replaceChildren();
  let count = 0;
  let total = 0;
  let replacement;
  for (const [id, { dish, quantity }] of cart) {
    count += quantity;
    total += quantity * dish.price;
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
  const totalLabel = money(total);
  byId("cart-empty").hidden = count > 0;
  byId("cart-count").textContent = byId("jump-count").textContent = itemCount;
  byId("cart-total").textContent = byId("jump-total").textContent = totalLabel;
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
  byId("receipt-total").textContent = money(result.total);
}

function updateCheckoutButtons() {
  const showVerification = verifySave && !saving;
  byId("save-order").disabled = saving || !quote;
  byId("save-order").textContent = saving ? "Menyimpan…" : "Simpan pesanan";
  byId("save-order").hidden = byId("edit-order").hidden = showVerification || checkoutSaved;
  byId("edit-order").disabled = byId("close-checkout").disabled = saving;
  byId("verify-in-history").hidden = byId("confirm-saved").hidden = byId("confirm-not-saved").hidden = !showVerification;
  byId("new-order").hidden = !checkoutSaved;
}

async function openCheckout() {
  if (!cart.size || dialog.open) return;
  const version = ++checkoutVersion;
  quote = undefined;
  checkoutSaved = false;
  byId("checkout-title").textContent = "Ringkasan pesanan";
  byId("checkout-description").textContent = "Periksa daftar hidangan dan total.";
  byId("checkout-icon").replaceChildren(icon("receipt"));
  byId("receipt-items").replaceChildren();
  byId("receipt-total").textContent = "—";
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
  renderCart();
  scanVersion++;
  scanning = false;
  stopCamera();
  closeReview();
  showPhoto(null);
  notice("scan-message");
}

function startNewOrder() {
  dialog.close();
  if (view !== "kasir") location.hash = "kasir";
  else camera.focus();
}

byId("checkout").onclick = () => void openCheckout();
byId("close-checkout").onclick = byId("edit-order").onclick = () => dialog.close();
byId("new-order").onclick = startNewOrder;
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
    checkoutSaved = true;
    resetOrder();
    showQuote(result);
    byId("checkout-title").textContent = "Pesanan tersimpan";
    byId("checkout-description").textContent = "Transaksi #" + result.transaction_id;
    byId("checkout-icon").replaceChildren(icon("check"));
    notice("checkout-message");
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

const historyDate = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" });
async function loadHistory() {
  const version = ++historyVersion;
  byId("reload-history").disabled = true;
  byId("history-table").hidden = true;
  notice("history-message", "Memuat transaksi…");
  try {
    const transactions = await requestJson("/api/transactions");
    if (version !== historyVersion) return;
    if (!transactions.length) {
      notice("history-message", "Belum ada transaksi tersimpan.");
      return;
    }
    const rows = byId("transactions");
    rows.replaceChildren();
    for (const transaction of transactions) {
      const row = element("tr");
      const timestamp = new Date(transaction.created_at.replace(" ", "T") + "Z");
      row.append(
        element("td", "", "#" + transaction.id),
        element("td", "", Number.isNaN(+timestamp) ? "—" : historyDate.format(timestamp)),
        element("td", "", money(transaction.total_price)),
      );
      rows.append(row);
    }
    byId("history-table").hidden = false;
    notice("history-message");
  } catch (error) {
    if (version === historyVersion) notice("history-message", error.message, true);
  } finally {
    if (version === historyVersion) byId("reload-history").disabled = false;
  }
}

byId("reload-history").onclick = () => void loadHistory();
window.addEventListener("hashchange", navigate);
window.addEventListener("pagehide", () => {
  stopCamera();
  scanVersion++;
  if (scanning) notice("scan-message");
  scanning = false;
  updateScanButtons();
});
restoreCart();
navigate();
renderCart();
void connect();
