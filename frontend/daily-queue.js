const storageKey = "rm-teraso-lamo.daily-queue";
const orderTime = new Intl.DateTimeFormat("id-ID", { timeStyle: "short" });

function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

function action(text, onClick, className = "text-button") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.onclick = onClick;
  return button;
}

export function initDailyQueue({ onReceipt, onHistoryCleared }) {
  const list = document.getElementById("queue-list");
  const empty = document.getElementById("queue-empty");
  const clear = document.getElementById("clear-queue");
  const message = document.getElementById("queue-message");
  message.textContent = "Penyimpanan browser tidak tersedia. Perubahan antrian hanya tersimpan selama halaman ini terbuka.";
  message.dataset.tone = "error";
  empty.tabIndex = -1;
  let state = { date: localDay(), orders: [], historyCutoff: 0 };
  let canStore = true;

  function loadToday() {
    const date = localDay();
    if (state.date !== date) state = { ...state, date, orders: [] };
    if (!canStore) return;
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey));
      state = {
        date,
        orders: saved?.date === date && Array.isArray(saved.orders) ? saved.orders : [],
        historyCutoff: Number.isSafeInteger(saved?.historyCutoff) ? saved.historyCutoff : 0,
      };
    } catch (error) {
      if (!(error instanceof SyntaxError)) canStore = false;
    }
  }

  function saveToday() {
    if (!canStore) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      canStore = false;
    }
  }

  function render() {
    loadToday();
    const orders = state.orders.filter(order => !order.removed);
    const day = state.date;
    list.replaceChildren(...orders.map((order, index) => queueRow(order, index, day)));
    empty.hidden = orders.length > 0;
    list.hidden = clear.disabled = orders.length === 0;
    message.hidden = canStore;
  }

  async function update(change) {
    const apply = () => {
      loadToday();
      const result = change();
      saveToday();
      return result;
    };
    // Lock the read and write together when multiple cashier tabs share this browser.
    const result = navigator.locks
      ? await navigator.locks.request(storageKey, apply).catch(apply)
      : apply();
    render();
    return result;
  }

  function queueRow(order, index, day) {
    const row = document.createElement("li");
    row.className = "queue-row";
    const details = document.createElement("div");
    details.className = "queue-order";
    const name = document.createElement("strong");
    name.textContent = order.customerName;
    const number = String(order.queueNumber).padStart(3, "0");
    const time = document.createElement("small");
    time.textContent = "#" + number + " · " + orderTime.format(new Date(order.date));
    details.append(name, time);

    const buttons = document.createElement("div");
    buttons.className = "queue-actions";
    const receipt = action("Lihat struk", () => onReceipt(order));
    receipt.setAttribute("aria-label", "Lihat struk antrian " + number);
    const remove = action("Hapus dari antrian", async () => {
      await update(() => {
        if (state.date !== day) return;
        const entry = state.orders.find(item => item.transactionId === order.transactionId);
        if (entry) entry.removed = true;
      });
      const nextRow = list.children[index] || list.lastElementChild;
      (nextRow?.querySelector(".queue-remove") || empty).focus();
    }, "text-button queue-remove");
    remove.setAttribute("aria-label", "Hapus dari antrian " + number);
    buttons.append(receipt, remove);
    row.append(details, buttons);
    return row;
  }

  clear.onclick = async () => {
    const day = state.date;
    if (!window.confirm("Hapus semua pesanan dari antrian hari ini?")) return;
    await update(() => {
      if (state.date !== day) return;
      for (const order of state.orders) order.removed = true;
    });
    empty.focus();
  };

  function refreshAtMidnight() {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    window.setTimeout(() => {
      render();
      refreshAtMidnight();
    }, midnight - Date.now());
  }

  window.addEventListener("storage", event => {
    if (event.key !== storageKey && event.key !== null) return;
    const previousCutoff = state.historyCutoff;
    render();
    if (state.historyCutoff !== previousCutoff) onHistoryCleared();
  });
  window.addEventListener("focus", () => {
    if (state.date !== localDay()) render();
  });
  refreshAtMidnight();
  render();

  return {
    record(order) {
      return update(() => {
        if (order.transactionId <= state.historyCutoff) return order;
        const existing = state.orders.find(item => item.transactionId === order.transactionId);
        if (existing) return existing;
        const recorded = { ...order, queueNumber: state.orders.length + 1 };
        state.orders.push(recorded);
        return recorded;
      });
    },
    history() {
      loadToday();
      return {
        cutoff: state.historyCutoff,
        receipts: new Map(state.orders.map(order => [order.transactionId, order])),
      };
    },
    async clearHistory(latestId) {
      await update(() => {
        const cutoff = Math.max(state.historyCutoff, latestId);
        state.historyCutoff = state.orders.reduce((id, order) => Math.max(id, order.transactionId), cutoff);
        state.orders = [];
      });
      return canStore;
    },
    render,
  };
}
