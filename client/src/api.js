const KEY = "ticket-token";
export const getToken = () => sessionStorage.getItem(KEY);
export const setToken = (token) => (token ? sessionStorage.setItem(KEY, token) : sessionStorage.removeItem(KEY));

export async function api(path, { method = "GET", body } = {}) {
  const token = getToken();
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = data.details?.map((d) => `${d.field}: ${d.message}`).join("; ");
    const error = new Error([data.error ?? "Request failed", details].filter(Boolean).join(" - "));
    error.status = response.status;
    throw error;
  }
  return data;
}
