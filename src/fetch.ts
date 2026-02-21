/**
 * Axios-like HTTP client. For POST/PUT/PATCH with body, pass onUploadProgress
 * to get upload progress percentage (percent, loaded, total) by default.
 */

import type { FetchOptions, FetchResponse, UploadProgressCallback } from "./types.js";

function headersToRecord(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}

function xhrHeadersToRecord(xhr: XMLHttpRequest): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = xhr.getAllResponseHeaders();
  if (!raw) return out;
  for (const line of raw.trim().split("\r\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    out[key] = value;
  }
  return out;
}

/** Use XHR when we need upload progress (body + onUploadProgress) and XHR is available. */
function useXhrForUploadProgress(): boolean {
  return typeof XMLHttpRequest !== "undefined";
}

export async function fetch<T = unknown>(
  url: string,
  options: FetchOptions & { signal?: AbortSignal } = {}
): Promise<FetchResponse<T>> {
  const {
    method = "GET",
    headers = {},
    body,
    json,
    timeout = 0,
    signal,
    onUploadProgress,
  } = options;

  let bodySerialized: string | undefined;
  const h: Record<string, string> = { ...headers };
  if (json !== undefined) {
    bodySerialized = JSON.stringify(json);
    if (!h["content-type"]) h["content-type"] = "application/json";
  } else if (body !== undefined) {
    if (typeof body === "object" && body !== null && !(body instanceof Buffer)) {
      bodySerialized = JSON.stringify(body);
      if (!h["content-type"]) h["content-type"] = "application/json";
    } else {
      bodySerialized = typeof body === "string" ? body : String(body);
    }
  }

  const hasBody = bodySerialized !== undefined && (method === "POST" || method === "PUT" || method === "PATCH");
  const wantProgress = hasBody && typeof onUploadProgress === "function" && useXhrForUploadProgress();

  if (wantProgress && bodySerialized !== undefined) {
    return new Promise<FetchResponse<T>>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const total = (bodySerialized as string).length;

      if (signal) {
        signal.addEventListener("abort", () => {
          xhr.abort();
        });
      }

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      if (timeout > 0) {
        timeoutId = setTimeout(() => {
          xhr.abort();
        }, timeout);
      }

      xhr.upload.onprogress = (ev: ProgressEvent) => {
        if (ev.lengthComputable && total > 0) {
          const percent = Math.min(100, Math.round((ev.loaded / total) * 100));
          (onUploadProgress as UploadProgressCallback)(percent, ev.loaded, total);
        } else {
          (onUploadProgress as UploadProgressCallback)(ev.loaded > 0 ? 100 : 0, ev.loaded, total);
        }
      };

      xhr.onload = () => {
        if (timeoutId) clearTimeout(timeoutId);
        const resHeaders = xhrHeadersToRecord(xhr);
        resolve({
          ok: xhr.status >= 200 && xhr.status < 300,
          status: xhr.status,
          headers: resHeaders,
          async json() {
            return JSON.parse(xhr.responseText || "null") as T;
          },
          async text() {
            return xhr.responseText ?? "";
          },
        });
      };

      xhr.onerror = () => {
        if (timeoutId) clearTimeout(timeoutId);
        reject(new Error("Network error"));
      };

      xhr.onabort = () => {
        if (timeoutId) clearTimeout(timeoutId);
        reject(new DOMException("Aborted", "AbortError"));
      };

      xhr.open(method, url);
      for (const [k, v] of Object.entries(h)) {
        xhr.setRequestHeader(k, String(v));
      }
      xhr.send(bodySerialized);
    });
  }

  const ac = timeout > 0 ? new AbortController() : null;
  if (ac && timeout > 0) {
    setTimeout(() => ac.abort(), timeout);
  }
  const combinedSignal = signal ?? ac?.signal;

  const response = await globalThis.fetch(url, {
    method,
    headers: h,
    body: bodySerialized,
    signal: combinedSignal,
  });
  const resHeaders = headersToRecord(response.headers);
  const ok = response.ok;
  const status = response.status;

  return {
    ok,
    status,
    headers: resHeaders,
    async json() {
      return response.json() as Promise<T>;
    },
    async text() {
      return response.text();
    },
  };
}
