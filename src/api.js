let token = localStorage.getItem("ledger_token");

export function hasSession() {
  return Boolean(token);
}

export function setSession(value) {
  token = value || null;
  if (token) localStorage.setItem("ledger_token", token);
  else localStorage.removeItem("ledger_token");
  localStorage.removeItem("ledger_user");
}

export async function request(path, { method = "GET", data, signal, anonymous = false } = {}) {
  const headers = {};
  if (token && !anonymous) headers.Authorization = "Bearer " + token;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch("/api" + path, {
    method, headers, signal, body: data === undefined ? undefined : JSON.stringify(data)
  });
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body;
  if (response.status === 401 && !anonymous && token) {
    setSession(null);
    window.dispatchEvent(new Event("ledger-session-expired"));
  }
  throw Object.assign(new Error(body.message || "Request failed (" + response.status + ")."), {
    status: response.status, body
  });
}

export const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
export const currency = paise => money.format(paise / 100);
export const dateLabel = value => value ? new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeZone: "UTC"
}).format(new Date(value)) : "—";
export const statusLabel = value => value?.replaceAll("_", " ") || "—";
export const formFields = event => Object.fromEntries(new FormData(event.currentTarget));

export function toPaise(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error("Enter a rupee amount with up to two decimal places.");
  const [rupees, fraction = ""] = value.split(".");
  return Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
}
