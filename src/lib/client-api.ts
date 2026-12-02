export function api(path: string, init: RequestInit & { method: "DELETE" }): Promise<void>;
export function api<T>(path: string, init?: RequestInit): Promise<T>;
export async function api(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, { cache: "no-store", ...init });
  if (response.status === 204) return;
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error || "The request failed. Please try again.");
  }
  return body;
}
