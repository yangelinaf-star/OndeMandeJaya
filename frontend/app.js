(function () {
  "use strict";

  // Jika dibuka dari Flask (/ui), gunakan origin yang sama. Jika dibuka terpisah, arahkan ke port 5000.
  const API_BASE =
    window.location.protocol === "file:" || window.location.port !== "5000"
      ? "http://127.0.0.1:5000"
      : "";

  const PRESETS = {
    paket_rendang: {
      detections: [
        { class_name: "rendang", confidence: 0.94 },
        { class_name: "nasi", confidence: 0.92 },
        { class_name: "daun_singkong", confidence: 0.89 },
        { class_name: "sayur_nangka", confidence: 0.86 },
        { class_name: "sambal", confidence: 0.84 },
      ],
    },
    ikan_nila: {
      detections: [
        { class_name: "ikan_nila", confidence: 0.95 },
        { class_name: "nasi", confidence: 0.92 },
      ],
    },
    ayam_perkedel: {
      detections: [
        { class_name: "ayam_potong_8", confidence: 0.91 },
        { class_name: "nasi", confidence: 0.90 },
        { class_name: "perkedel", confidence: 0.88 },
      ],
    },
    gulai_cincang: {
      detections: [
        { class_name: "gulai_cincang", confidence: 0.78 },
        { class_name: "nasi", confidence: 0.93 },
      ],
    },
  };

  const state = {
    selectedFile: null,
    menus: [],
    cart: [],
    lastDetectionResponse: null,
    selectedOverrides: {},
  };

  const el = {
    backendStatusBadge: document.getElementById("backendStatusBadge"),
    modelStatusBadge: document.getElementById("modelStatusBadge"),
    tabButtons: document.querySelectorAll(".tab-btn"),
    tabPanels: document.querySelectorAll(".tab-panel"),
    dropzone: document.getElementById("dropzone"),
    imageInput: document.getElementById("imageInput"),
    confidenceInput: document.getElementById("confidenceInput"),
    confidenceValue: document.getElementById("confidenceValue"),
    scanImageBtn: document.getElementById("scanImageBtn"),
    previewGrid: document.getElementById("previewGrid"),
    originalPreview: document.getElementById("originalPreview"),
    annotatedBox: document.getElementById("annotatedBox"),
    annotatedPreview: document.getElementById("annotatedPreview"),
    jsonPayloadInput: document.getElementById("jsonPayloadInput"),
    scanJsonBtn: document.getElementById("scanJsonBtn"),
    presetButtons: document.querySelectorAll("[data-preset]"),
    detectAlert: document.getElementById("detectAlert"),
    confirmationBadge: document.getElementById("confirmationBadge"),
    warningsBox: document.getElementById("warningsBox"),
    detectionEmptyState: document.getElementById("detectionEmptyState"),
    detectionResultsWrapper: document.getElementById("detectionResultsWrapper"),
    packageSummaryBox: document.getElementById("packageSummaryBox"),
    detectedTableBody: document.getElementById("detectedTableBody"),
    aiEstimatedTotal: document.getElementById("aiEstimatedTotal"),
    menuSelect: document.getElementById("menuSelect"),
    manualQtyInput: document.getElementById("manualQtyInput"),
    addMenuBtn: document.getElementById("addMenuBtn"),
    cartEmptyState: document.getElementById("cartEmptyState"),
    cartWrapper: document.getElementById("cartWrapper"),
    cartTableBody: document.getElementById("cartTableBody"),
    cartTotalValue: document.getElementById("cartTotalValue"),
    recalculateBtn: document.getElementById("recalculateBtn"),
    checkoutBtn: document.getElementById("checkoutBtn"),
    checkoutAlert: document.getElementById("checkoutAlert"),
    refreshTransactionsBtn: document.getElementById("refreshTransactionsBtn"),
    transactionsEmptyState: document.getElementById("transactionsEmptyState"),
    transactionsWrapper: document.getElementById("transactionsWrapper"),
    transactionsTableBody: document.getElementById("transactionsTableBody"),
  };

  function formatRupiah(amount) {
    if (amount === null || amount === undefined) {
      return "Perlu konfirmasi";
    }
    return "Rp" + Number(amount).toLocaleString("id-ID");
  }

  function showAlert(target, message, type) {
    target.className = "alert alert-" + type;
    target.textContent = message;
    target.classList.remove("hidden");
  }

  function hideAlert(target) {
    target.classList.add("hidden");
    target.textContent = "";
  }

  async function apiFetch(path, options) {
    const response = await fetch(API_BASE + path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const errMsg = data.error || "Permintaan gagal (" + response.status + ").";
      throw new Error(errMsg);
    }
    return data;
  }

  async function checkSystemStatus() {
    try {
      const health = await apiFetch("/");
      el.backendStatusBadge.textContent = "Backend: Online";
      el.backendStatusBadge.className = "badge badge-ok";

      const modelInfo = await apiFetch("/api/detect/status");
      if (modelInfo.model_ready) {
        el.modelStatusBadge.textContent = "Model AI: Siap (best.pt)";
        el.modelStatusBadge.className = "badge badge-ok";
      } else {
        el.modelStatusBadge.textContent = "Model AI: best.pt belum ada (Mode JSON siap)";
        el.modelStatusBadge.className = "badge badge-warn";
      }
      if (health && health.model_ready && !modelInfo.model_ready) {
        el.modelStatusBadge.className = "badge badge-warn";
      }
    } catch (_err) {
      el.backendStatusBadge.textContent = "Backend: Offline";
      el.backendStatusBadge.className = "badge badge-err";
      el.modelStatusBadge.textContent = "Model AI: Tidak terjangkau";
      el.modelStatusBadge.className = "badge badge-err";
    }
  }

  async function loadMenus() {
    try {
      const menus = await apiFetch("/api/menu");
      state.menus = menus;
      el.menuSelect.innerHTML = "";
      if (!menus.length) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "Menu belum tersedia";
        el.menuSelect.appendChild(opt);
        return;
      }
      menus.forEach((menu) => {
        const opt = document.createElement("option");
        opt.value = menu.name;
        opt.textContent = menu.name + " (" + formatRupiah(menu.price) + ")";
        el.menuSelect.appendChild(opt);
      });
    } catch (err) {
      el.menuSelect.innerHTML = "";
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Gagal memuat menu: " + err.message;
      el.menuSelect.appendChild(opt);
    }
  }

  async function loadTransactions() {
    try {
      const rows = await apiFetch("/api/transactions");
      el.transactionsTableBody.innerHTML = "";
      if (!rows.length) {
        el.transactionsEmptyState.classList.remove("hidden");
        el.transactionsWrapper.classList.add("hidden");
        return;
      }
      el.transactionsEmptyState.classList.add("hidden");
      el.transactionsWrapper.classList.remove("hidden");

      rows.forEach((tx) => {
        const tr = document.createElement("tr");
        const cells = [
          "#" + tx.id,
          tx.created_at || "-",
          String(tx.total_items ?? "-"),
          formatRupiah(tx.total_price),
        ];
        cells.forEach((val) => {
          const td = document.createElement("td");
          td.textContent = val;
          tr.appendChild(td);
        });
        el.transactionsTableBody.appendChild(tr);
      });
    } catch (_err) {
      el.transactionsEmptyState.textContent = "Gagal memuat riwayat transaksi.";
    }
  }

  function setCartFromSuggestions(suggestedItems) {
    state.cart = [];
    if (!Array.isArray(suggestedItems)) {
      renderCart();
      return;
    }
    suggestedItems.forEach((item) => {
      const menuObj = state.menus.find((m) => m.name === item.name);
      state.cart.push({
        name: item.name,
        price: menuObj ? menuObj.price : 0,
        quantity: item.quantity || 1,
      });
    });
    if (state.cart.length > 0) {
      recalculateCart();
    } else {
      renderCart();
    }
  }

  function renderDetectionResult(result) {
    state.lastDetectionResponse = result;

    if (result.annotated_image) {
      el.annotatedPreview.src = result.annotated_image;
      el.annotatedBox.classList.remove("hidden");
      el.previewGrid.classList.remove("hidden");
    }

    if (result.needs_confirmation) {
      el.confirmationBadge.textContent = "Perlu Konfirmasi";
      el.confirmationBadge.className = "badge badge-warn";
    } else {
      el.confirmationBadge.textContent = "Terverifikasi";
      el.confirmationBadge.className = "badge badge-ok";
    }

    if (Array.isArray(result.warnings) && result.warnings.length > 0) {
      el.warningsBox.innerHTML = "";
      result.warnings.forEach((warnText) => {
        const div = document.createElement("div");
        div.textContent = "• " + warnText;
        el.warningsBox.appendChild(div);
      });
      el.warningsBox.classList.remove("hidden");
    } else {
      el.warningsBox.classList.add("hidden");
      el.warningsBox.innerHTML = "";
    }

    const foods = result.detected_foods || [];
    el.detectedTableBody.innerHTML = "";

    if (!foods.length) {
      el.detectionEmptyState.classList.remove("hidden");
      el.detectionResultsWrapper.classList.add("hidden");
      setCartFromSuggestions([]);
      return;
    }

    el.detectionEmptyState.classList.add("hidden");
    el.detectionResultsWrapper.classList.remove("hidden");

    const pkg = result.pricing ? result.pricing.package : null;
    if (pkg) {
      el.packageSummaryBox.textContent = "Paket terdeteksi: " + pkg;
      el.packageSummaryBox.classList.remove("hidden");
    } else {
      el.packageSummaryBox.classList.add("hidden");
    }

    foods.forEach((food) => {
      const tr = document.createElement("tr");

      const clsTd = document.createElement("td");
      clsTd.textContent = food.class_name;
      tr.appendChild(clsTd);

      const menuTd = document.createElement("td");
      if (Array.isArray(food.candidate_menus) && food.candidate_menus.length > 1) {
        const select = document.createElement("select");
        select.className = "inline-select";
        const currentChosen =
          state.selectedOverrides[food.class_name] || food.candidate_menus[0].name;

        food.candidate_menus.forEach((cand) => {
          const opt = document.createElement("option");
          opt.value = cand.name;
          opt.textContent = cand.name + " (" + formatRupiah(cand.price) + ")";
          if (cand.name === currentChosen) {
            opt.selected = true;
          }
          select.appendChild(opt);
        });

        select.addEventListener("change", () => {
          state.selectedOverrides[food.class_name] = select.value;
          updateCartVariant(food.candidate_menus, select.value, food.quantity || 1);
        });
        menuTd.appendChild(select);
      } else {
        menuTd.textContent = food.menu_name || "Belum ada di database";
      }
      tr.appendChild(menuTd);

      const confTd = document.createElement("td");
      confTd.textContent = (Number(food.confidence) * 100).toFixed(0) + "%";
      tr.appendChild(confTd);

      const qtyTd = document.createElement("td");
      qtyTd.textContent = food.quantity === null ? "-" : String(food.quantity);
      tr.appendChild(qtyTd);

      const subTd = document.createElement("td");
      subTd.textContent = food.included_in_package
        ? "Rp0 (Paket)"
        : formatRupiah(food.subtotal);
      tr.appendChild(subTd);

      el.detectedTableBody.appendChild(tr);
    });

    const totalPrice = result.pricing ? result.pricing.total_price : null;
    el.aiEstimatedTotal.textContent = formatRupiah(totalPrice);
    setCartFromSuggestions(result.suggested_checkout_items || []);
  }

  function updateCartVariant(candidates, chosenName, qty) {
    const candidateNames = candidates.map((c) => c.name);
    const existingIdx = state.cart.findIndex((item) => candidateNames.includes(item.name));
    const menuObj = state.menus.find((m) => m.name === chosenName);
    const price = menuObj ? menuObj.price : 0;

    if (existingIdx >= 0) {
      state.cart[existingIdx].name = chosenName;
      state.cart[existingIdx].price = price;
    } else {
      state.cart.push({ name: chosenName, price, quantity: qty });
    }
    recalculateCart();
  }

  function renderCart(calculatedItems, calculatedTotal) {
    el.cartTableBody.innerHTML = "";
    if (!state.cart.length) {
      el.cartEmptyState.classList.remove("hidden");
      el.cartWrapper.classList.add("hidden");
      el.cartTotalValue.textContent = "Rp0";
      return;
    }

    el.cartEmptyState.classList.add("hidden");
    el.cartWrapper.classList.remove("hidden");

    let fallbackTotal = 0;
    state.cart.forEach((item, idx) => {
      const tr = document.createElement("tr");
      const matched = calculatedItems
        ? calculatedItems.find((c) => c.name === item.name)
        : null;
      const unitPrice = matched ? matched.price : item.price;
      const subtotal = matched ? matched.subtotal : unitPrice * item.quantity;
      fallbackTotal += subtotal;

      const nameTd = document.createElement("td");
      nameTd.textContent = item.name;
      tr.appendChild(nameTd);

      const priceTd = document.createElement("td");
      priceTd.textContent = formatRupiah(unitPrice);
      tr.appendChild(priceTd);

      const qtyTd = document.createElement("td");
      const qtyInput = document.createElement("input");
      qtyInput.type = "number";
      qtyInput.min = "1";
      qtyInput.value = String(item.quantity);
      qtyInput.className = "qty-input";
      qtyInput.addEventListener("change", () => {
        const parsed = parseInt(qtyInput.value, 10);
        if (!Number.isFinite(parsed) || parsed < 1) {
          qtyInput.value = String(item.quantity);
          return;
        }
        state.cart[idx].quantity = parsed;
        recalculateCart();
      });
      qtyTd.appendChild(qtyInput);
      tr.appendChild(qtyTd);

      const subTd = document.createElement("td");
      subTd.textContent = formatRupiah(subtotal);
      tr.appendChild(subTd);

      const actTd = document.createElement("td");
      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "btn-danger-sm";
      rmBtn.textContent = "×";
      rmBtn.title = "Hapus item";
      rmBtn.addEventListener("click", () => {
        state.cart.splice(idx, 1);
        if (state.cart.length) {
          recalculateCart();
        } else {
          renderCart();
        }
      });
      actTd.appendChild(rmBtn);
      tr.appendChild(actTd);

      el.cartTableBody.appendChild(tr);
    });

    const displayTotal =
      typeof calculatedTotal === "number" ? calculatedTotal : fallbackTotal;
    el.cartTotalValue.textContent = formatRupiah(displayTotal);
  }

  async function recalculateCart() {
    hideAlert(el.checkoutAlert);
    if (!state.cart.length) {
      renderCart();
      return;
    }
    try {
      const payload = {
        items: state.cart.map((item) => ({
          name: item.name,
          quantity: item.quantity,
        })),
      };
      const result = await apiFetch("/api/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      renderCart(result.items, result.total_price);
    } catch (err) {
      renderCart();
      showAlert(el.checkoutAlert, err.message, "error");
    }
  }

  async function checkoutCart() {
    hideAlert(el.checkoutAlert);
    if (!state.cart.length) {
      showAlert(el.checkoutAlert, "Tambahkan minimal satu menu sebelum checkout.", "error");
      return;
    }
    el.checkoutBtn.disabled = true;
    try {
      const payload = {
        items: state.cart.map((item) => ({
          name: item.name,
          quantity: item.quantity,
        })),
      };
      const res = await apiFetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      showAlert(
        el.checkoutAlert,
        "Transaksi #" + res.transaction_id + " tersimpan (" + formatRupiah(res.total_price) + ").",
        "success"
      );
      state.cart = [];
      renderCart();
      await loadTransactions();
    } catch (err) {
      showAlert(el.checkoutAlert, err.message, "error");
    } finally {
      el.checkoutBtn.disabled = false;
    }
  }

  async function scanSelectedImage() {
    hideAlert(el.detectAlert);
    if (!state.selectedFile) {
      showAlert(el.detectAlert, "Pilih file gambar terlebih dahulu.", "error");
      return;
    }
    el.scanImageBtn.disabled = true;
    el.scanImageBtn.textContent = "Memproses Gambar...";

    try {
      const formData = new FormData();
      formData.append("image", state.selectedFile);
      formData.append("confidence_threshold", el.confidenceInput.value);
      if (Object.keys(state.selectedOverrides).length > 0) {
        formData.append("selected_menus", JSON.stringify(state.selectedOverrides));
      }

      const result = await apiFetch("/api/detect", {
        method: "POST",
        body: formData,
      });
      renderDetectionResult(result);
    } catch (err) {
      showAlert(el.detectAlert, err.message, "error");
    } finally {
      el.scanImageBtn.disabled = false;
      el.scanImageBtn.textContent = "Deteksi & Hitung Estimasi";
    }
  }

  async function scanJsonPayload() {
    hideAlert(el.detectAlert);
    let parsed;
    try {
      parsed = JSON.parse(el.jsonPayloadInput.value);
    } catch (_err) {
      showAlert(el.detectAlert, "Format JSON tidak valid. Periksa tanda kutip dan koma.", "error");
      return;
    }

    parsed.confidence_threshold = parseFloat(el.confidenceInput.value);
    if (Object.keys(state.selectedOverrides).length > 0) {
      parsed.selected_menus = state.selectedOverrides;
    }

    el.scanJsonBtn.disabled = true;
    try {
      const result = await apiFetch("/api/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      el.annotatedBox.classList.add("hidden");
      renderDetectionResult(result);
    } catch (err) {
      showAlert(el.detectAlert, err.message, "error");
    } finally {
      el.scanJsonBtn.disabled = false;
    }
  }

  function handleSelectedFile(file) {
    if (!file) return;
    state.selectedFile = file;
    state.selectedOverrides = {};
    el.scanImageBtn.disabled = false;

    const reader = new FileReader();
    reader.onload = (e) => {
      el.originalPreview.src = e.target.result;
      el.annotatedBox.classList.add("hidden");
      el.previewGrid.classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  }

  function bindEvents() {
    el.tabButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        el.tabButtons.forEach((b) => b.classList.remove("active"));
        el.tabPanels.forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById(btn.dataset.tab).classList.add("active");
      });
    });

    el.confidenceInput.addEventListener("input", () => {
      el.confidenceValue.textContent = Number(el.confidenceInput.value).toFixed(2);
    });

    el.imageInput.addEventListener("change", (e) => {
      handleSelectedFile(e.target.files[0]);
    });

    el.dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      el.dropzone.classList.add("dragover");
    });

    el.dropzone.addEventListener("dragleave", () => {
      el.dropzone.classList.remove("dragover");
    });

    el.dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      el.dropzone.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleSelectedFile(e.dataTransfer.files[0]);
      }
    });

    el.presetButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = PRESETS[btn.dataset.preset];
        if (preset) {
          state.selectedOverrides = {};
          el.jsonPayloadInput.value = JSON.stringify(preset, null, 2);
        }
      });
    });

    el.scanImageBtn.addEventListener("click", scanSelectedImage);
    el.scanJsonBtn.addEventListener("click", scanJsonPayload);

    el.addMenuBtn.addEventListener("click", () => {
      const name = el.menuSelect.value;
      const qty = parseInt(el.manualQtyInput.value, 10);
      if (!name || !Number.isFinite(qty) || qty < 1) return;

      const menuObj = state.menus.find((m) => m.name === name);
      const existing = state.cart.find((item) => item.name === name);
      if (existing) {
        existing.quantity += qty;
      } else {
        state.cart.push({
          name,
          price: menuObj ? menuObj.price : 0,
          quantity: qty,
        });
      }
      recalculateCart();
    });

    el.recalculateBtn.addEventListener("click", recalculateCart);
    el.checkoutBtn.addEventListener("click", checkoutCart);
    el.refreshTransactionsBtn.addEventListener("click", loadTransactions);
  }

  bindEvents();
  checkSystemStatus();
  loadMenus();
  loadTransactions();
})();
