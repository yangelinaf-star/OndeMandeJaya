export async function requestJson(path, { timeout = 10000, ...options } = {}) {
  let response;
  try {
    response = await fetch(path, { signal: AbortSignal.timeout(timeout), ...options });
  } catch {
    throw new Error("Koneksi ke server terputus atau terlalu lama. Coba lagi.");
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.error || "Server belum dapat memproses permintaan. Coba lagi.");
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function loadMenu() {
  const items = await requestJson("/api/menu");
  if (!Array.isArray(items)) throw new Error("Server mengirim daftar menu yang tidak valid.");
  return new Map(items.map(({ id, name, price }) => [id, { id, name, price }]));
}

export function sendOrder(path, body) {
  const headers = { "Content-Type": "application/json" };
  return requestJson(path, { method: "POST", headers, body: JSON.stringify(body), timeout: 15000 });
}
