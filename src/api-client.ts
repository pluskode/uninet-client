/**
 * Unified API client (sockress-style): REST (get/post/put/patch/delete/request) + realtime (on/off/emit/connect/close).
 * Response has .body (parsed), .status, .ok, .headers. Query, onProgress, retry, interceptors, api.all().
 */

import { fetch as uninetFetch } from "./fetch.js";
import { createUninetClient } from "./unified-client.js";
import type {
  UninetApiConfig,
  UninetApiClient,
  ApiRequestOptions,
  ApiRequestConfig,
  ApiResponse,
  StreamResponse,
  UploadProgress,
  ServerEvents,
  EventKeys,
  DebugRequestEntry,
  DebugEventEntry,
  DebugSnapshot,
} from "./types.js";

function responseHeadersToRecord(headers: Headers | Record<string, string>): Record<string, string> {
  if (headers instanceof Headers) {
    const out: Record<string, string> = {};
    headers.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
    return out;
  }
  return headers as Record<string, string>;
}

/** Build query string manually (avoids URLSearchParams allocation for small queries). */
function buildQueryString(query: Record<string, string | number | boolean | undefined | (string | number)[]>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(item))}`);
    } else {
      parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.join("&");
}

function buildUrl(baseUrl: string, path: string, query?: Record<string, string | number | boolean | undefined | (string | number)[]>): string {
  const base = baseUrl.replace(/\/$/, "");
  const p = path.startsWith("/") ? path : `/${path}`;
  let url = `${base}${p}`;
  if (query && Object.keys(query).length > 0) {
    const qs = buildQueryString(query);
    if (qs) url += (url.includes("?") ? "&" : "?") + qs;
  }
  return url;
}

type FetchLike =
  | { status: number; ok: boolean; headers: Record<string, string>; json(): Promise<unknown>; text(): Promise<string> }
  | Response;

async function mapFetchResultToResponse<T>(res: FetchLike): Promise<ApiResponse<T>> {
  const headers =
    res.headers instanceof Headers
      ? (() => {
          const out: Record<string, string> = {};
          res.headers.forEach((v, k) => {
            out[k.toLowerCase()] = v;
          });
          return out;
        })()
      : res.headers;
  const contentType = headers["content-type"] ?? "";
  const body = contentType.includes("application/json")
    ? ((await res.json()) as T)
    : ((await res.text()) as unknown as T);
  const out: ApiResponse<T> = {
    status: res.status,
    ok: res.ok,
    headers,
    body,
    json<R = T>(): R {
      return (out.body as unknown) as R;
    },
    text() {
      return typeof out.body === "string" ? out.body : JSON.stringify(out.body);
    },
    raw() {
      return out.body;
    },
  };
  return out;
}

function serializeBody(body: unknown): { body?: string | Buffer; json?: object; contentType?: string } {
  if (body === undefined || body === null) return {};
  if (typeof body === "string") return { body };
  if (body instanceof ArrayBuffer || (typeof Blob !== "undefined" && body instanceof Blob)) {
    return { body: body as unknown as string };
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    return {}; // fetch will use body as-is
  }
  if (typeof body === "object") {
    return { json: body as object };
  }
  return { body: String(body) };
}

/** FormData upload with XHR for upload progress (browser). Returns Response-like. */
function formDataXhrUpload(
  url: string,
  opts: {
    method: string;
    headers: Record<string, string>;
    body: FormData;
    signal?: AbortSignal;
    onProgress?: (percent: number, loaded: number, total: number) => void;
  }
): Promise<{ status: number; ok: boolean; headers: Record<string, string>; json(): Promise<unknown>; text(): Promise<string> }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const headers = opts.headers;

    if (opts.signal) {
      opts.signal.addEventListener("abort", () => xhr.abort());
    }

    xhr.upload.onprogress = (ev: ProgressEvent) => {
      if (opts.onProgress) {
        const total = ev.lengthComputable ? ev.total : 0;
        const percent = total > 0 ? Math.min(100, Math.round((ev.loaded / total) * 100)) : 0;
        opts.onProgress(percent, ev.loaded, total);
      }
    };

    xhr.onload = () => {
      const raw = xhr.getAllResponseHeaders() ?? "";
      const out: Record<string, string> = {};
      for (const line of raw.trim().split("\r\n")) {
        const idx = line.indexOf(":");
        if (idx === -1) continue;
        const k = line.slice(0, idx).trim().toLowerCase();
        const v = line.slice(idx + 1).trim();
        out[k] = v;
      }
      resolve({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300,
        headers: out,
        async json() {
          return JSON.parse(xhr.responseText || "null");
        },
        async text() {
          return xhr.responseText ?? "";
        },
      });
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));

    xhr.open(opts.method, url);
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, String(v));
    }
    xhr.send(opts.body);
  });
}

/** Create unified API client: REST + realtime. Sockress-style, better. Pass Events for type-safe on/emit. */
export function uninetClient<Events extends ServerEvents = ServerEvents>(config: UninetApiConfig): UninetApiClient<Events> {
  const {
    baseUrl,
    socketPath = "/",
    headers: defaultHeaders = {},
    timeout = 15_000,
    reconnectInterval = 1_000,
    maxReconnectInterval = 5_000,
    pollInterval = 2_000,
    pollBackoffMax = 30_000,
    defaultDedupe = false,
    defaultCacheTtl = 60_000,
    signal: configSignal,
    queueWhenOffline = false,
    maxOfflineQueueSize = 50,
    uploadPath = "/api/upload",
    uploadWsPath,
    autoConnect = true,
    preferSocket = true,
    credentials = "include",
    fetchImpl = globalThis.fetch,
    interceptors,
    reconnectJitter = true,
    devTools,
    logoutPath = "/auth/logout",
  } = config;

  const capture = devTools?.capture === true;
  const debugRequests: DebugRequestEntry[] = [];
  const debugEvents: DebugEventEntry[] = [];

  const effectiveInterceptors = capture
    ? {
        request: (cfg: ApiRequestConfig) => {
          if (interceptors?.request) {
            return Promise.resolve(interceptors.request(cfg)).then((out) => {
              debugRequests.push({ url: out.url, method: out.method, timestamp: Date.now() });
              return out;
            });
          }
          debugRequests.push({ url: cfg.url, method: cfg.method, timestamp: Date.now() });
          return Promise.resolve(cfg);
        },
        response: <T>(res: ApiResponse<T>) => {
          const last = [...debugRequests].reverse().find((r) => r.status === undefined);
          if (last) {
            last.status = res.status;
            last.duration = Date.now() - last.timestamp;
          }
          return interceptors?.response ? Promise.resolve(interceptors.response(res)) : Promise.resolve(res);
        },
      }
    : interceptors;

  const realtime = createUninetClient(baseUrl, {
    path: socketPath,
    wsFactory: config.wsFactory,
    transports: preferSocket ? ["ws", "http"] : ["http", "ws"],
    reconnection: true,
    reconnectionDelay: reconnectInterval,
    reconnectionDelayMax: maxReconnectInterval,
    timeout,
    pollInterval,
    pollBackoffMax,
    extraHeaders: defaultHeaders,
    withCredentials: credentials === "include",
    debug: false,
    reconnectJitter,
  });

  if (autoConnect) realtime.connect();

  if (capture) {
    realtime.on("*", (data?: unknown) => {
      const payload = data as { event: string; data?: unknown };
      debugEvents.push({ event: payload.event, data: payload.data, timestamp: Date.now() });
    });
  }

  const inFlightMap = new Map<string, Promise<ApiResponse<unknown>>>();
  const swrCache = new Map<string, { body: unknown; status: number; headers: Record<string, string>; timestamp: number }>();
  const offlineQueue: Array<{
    run: () => Promise<ApiResponse<unknown>>;
    resolve: (r: ApiResponse<unknown>) => void;
    reject: (e: unknown) => void;
    retries: number;
  }> = [];
  const maxQueue = Math.max(0, maxOfflineQueueSize);
  const MAX_OFFLINE_RETRIES = 10;
  let drainScheduled = false;
  const DRAIN_INTERVAL = 3000;

  function scheduleDrain() {
    if (drainScheduled || offlineQueue.length === 0) return;
    drainScheduled = true;
    setTimeout(async () => {
      drainScheduled = false;
      if (offlineQueue.length === 0) return;
      const item = offlineQueue.shift()!;
      try {
        const result = await item.run();
        item.resolve(result);
      } catch (err) {
        if (isNetworkError(err) && item.retries < MAX_OFFLINE_RETRIES) {
          item.retries++;
          offlineQueue.push(item);
        } else {
          item.reject(err);
        }
      }
      if (offlineQueue.length > 0) scheduleDrain();
    }, DRAIN_INTERVAL);
  }

  function isNetworkError(e: unknown): boolean {
    if (e instanceof TypeError && (e.message === "Failed to fetch" || e.message?.includes("network"))) return true;
    if (e instanceof Error && (e.name === "NetworkError" || e.message?.includes("fetch") || e.message?.includes("network")))
      return true;
    return false;
  }

  function combineSignals(a?: AbortSignal | null, b?: AbortSignal | null): AbortSignal | undefined {
    if (!a && !b) return undefined;
    if (!a) return b ?? undefined;
    if (!b) return a;
    if (typeof AbortSignal !== "undefined" && "any" in AbortSignal) {
      return (AbortSignal as { any(signals: AbortSignal[]): AbortSignal }).any([a, b]);
    }
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    a.addEventListener("abort", onAbort);
    b.addEventListener("abort", onAbort);
    return ctrl.signal;
  }

  async function readStreamToIterable(stream: ReadableStream<Uint8Array>): Promise<AsyncIterable<Uint8Array>> {
    const reader = stream.getReader();
    return {
      async *[Symbol.asyncIterator]() {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            yield value;
          }
        } finally {
          reader.releaseLock();
        }
      },
    };
  }

  async function* textLinesFromBody(body: AsyncIterable<Uint8Array>): AsyncIterable<string> {
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of body) {
      buf += decoder.decode(chunk, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) yield line.trimEnd();
    }
    if (buf) yield buf;
  }

  async function request<T = unknown>(
    options: ApiRequestOptions & { path: string; method?: string }
  ): Promise<ApiResponse<T>> {
    const {
      path,
      method = "GET",
      query,
      headers = {},
      body: optBody,
      bodyPrepared: optBodyPrepared,
      timeout: reqTimeout = timeout,
      signal,
      onProgress,
      onUploadProgress,
      retry: retryCount = 0,
      retryDelay: retryDelayMs = 1000,
      dedupe = defaultDedupe,
      cache: cacheOpt,
      ttl: ttlMs = defaultCacheTtl,
      forceHttp = false,
    } = options;

    let url = buildUrl(baseUrl, path, query);
    let headersMerged = { ...defaultHeaders, ...headers };
    let bodyToSend: unknown = optBodyPrepared !== undefined ? optBodyPrepared : optBody;
    let signalToUse = combineSignals(configSignal, signal);

    if (effectiveInterceptors?.request) {
      const config: ApiRequestConfig = { url, method, headers: headersMerged, body: bodyToSend, signal: signalToUse };
      const out = await Promise.resolve(effectiveInterceptors.request(config));
      url = out.url;
      headersMerged = out.headers;
      bodyToSend = out.body;
      signalToUse = out.signal;
    }

    const cacheKey = `${method} ${url}`;
    const dedupeKey = dedupe ? cacheKey : null;
    if (dedupeKey) {
      const existing = inFlightMap.get(dedupeKey);
      if (existing) return existing as Promise<ApiResponse<T>>;
    }

    let bodySerialized: string | undefined;
    let useFormData = false;
    if (optBodyPrepared !== undefined && (method === "POST" || method === "PUT" || method === "PATCH")) {
      bodySerialized = optBodyPrepared;
      if (!headersMerged["content-type"]) headersMerged["content-type"] = "application/json";
    } else if (bodyToSend !== undefined && bodyToSend !== null && (method === "POST" || method === "PUT" || method === "PATCH")) {
      if (typeof FormData !== "undefined" && bodyToSend instanceof FormData) {
        useFormData = true;
      } else {
        const { body: b, json: j } = serializeBody(bodyToSend);
        if (j !== undefined) {
          bodySerialized = JSON.stringify(j);
          if (!headersMerged["content-type"]) headersMerged["content-type"] = "application/json";
        } else if (b !== undefined) bodySerialized = typeof b === "string" ? b : String(b);
      }
    }

    const onUploadProgressResolved = onProgress
      ? (percent: number, loaded: number, total: number) => {
          const p: UploadProgress = { loaded, total, percentage: total > 0 ? percent : undefined };
          onProgress(p);
        }
      : onUploadProgress;

    const useFormDataWithProgress =
      useFormData &&
      (onProgress ?? onUploadProgress) &&
      typeof XMLHttpRequest !== "undefined";

    const headersForFetch = useFormData
      ? (() => {
          const h = { ...headersMerged };
          delete h["content-type"];
          return h;
        })()
      : headersMerged;

    async function doOneAttempt(): Promise<ApiResponse<T>> {
      if (useFormDataWithProgress || useFormData) {
        const res = useFormDataWithProgress
          ? await formDataXhrUpload(url, {
              method,
              headers: headersForFetch,
              body: bodyToSend as FormData,
              signal: signalToUse,
              onProgress: onUploadProgressResolved,
            })
          : await fetchImpl(url, {
              method,
              headers: headersForFetch,
              body: bodyToSend as BodyInit,
              signal: signalToUse,
              credentials,
            } as RequestInit);
        return await mapFetchResultToResponse<T>(res);
      }

      if (
        !forceHttp &&
        typeof realtime.rpc === "function" &&
        realtime.transport === "ws" &&
        realtime.connected
      ) {
        try {
          const rpcRes = await realtime.rpc({
            method,
            path: path.startsWith("/") ? path : `/${path}`,
            query: query as Record<string, string | string[]>,
            headers: headersMerged,
            body:
              method !== "GET" && method !== "HEAD" && bodyToSend !== undefined
                ? bodyToSend
                : undefined,
            timeoutMs: reqTimeout,
          });
          const body: T =
            rpcRes.body !== undefined
              ? (rpcRes.body as T)
              : (null as unknown as T);
          const response: ApiResponse<T> = {
            status: rpcRes.status,
            ok: rpcRes.status >= 200 && rpcRes.status < 300,
            headers: rpcRes.headers ?? {},
            body,
            json<R = T>(): R {
              return this.body as unknown as R;
            },
            text() {
              return typeof this.body === "string" ? this.body : JSON.stringify(this.body);
            },
            raw() {
              return this.body;
            },
          };
          return response;
        } catch {
          /* fallback to HTTP on RPC error (e.g. timeout, not connected) */
        }
      }

      const res = await uninetFetch<T>(url, {
        method,
        headers: headersMerged,
        json: bodySerialized ? undefined : (bodyToSend as object | undefined),
        body: bodySerialized,
        timeout: reqTimeout,
        signal: signalToUse,
        onUploadProgress: onUploadProgressResolved,
      });

      const rawHeaders = res.headers as Headers | Record<string, string>;
      let _headersCache: Record<string, string> | null = null;
      const getHeaders = () => {
        if (_headersCache === null) _headersCache = responseHeadersToRecord(rawHeaders);
        return _headersCache;
      };
      const contentType =
        (rawHeaders instanceof Headers ? rawHeaders.get("content-type") : (rawHeaders as Record<string, string>)["content-type"]) ?? "";
      let body: T;
      if (contentType.includes("application/json")) {
        body = (await res.json()) as T;
      } else {
        body = (await res.text()) as T;
      }

      const response: ApiResponse<T> = {
        status: res.status,
        ok: res.ok,
        get headers() {
          return getHeaders();
        },
        body,
        json<R = T>(): R {
          return this.body as unknown as R;
        },
        text() {
          return typeof this.body === "string" ? this.body : JSON.stringify(this.body);
        },
        raw() {
          return this.body;
        },
      };
      return response;
    }

    let lastError: unknown;
    const run = async (): Promise<ApiResponse<T>> => {
      for (let attempt = 0; attempt <= retryCount; attempt++) {
        try {
          const result = await doOneAttempt();
          const shouldRetry = !result.ok && result.status >= 500 && attempt < retryCount;
          if (shouldRetry) {
            const delay = retryDelayMs * Math.pow(2, attempt);
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }
        const out = effectiveInterceptors?.response
          ? ((await Promise.resolve(effectiveInterceptors.response(result))) as ApiResponse<T>)
          : result;
        if (cacheOpt === "swr" && out.ok) {
          swrCache.set(cacheKey, {
            body: out.body,
            status: out.status,
            headers: out.headers,
            timestamp: Date.now(),
          });
        }
        return out;
      } catch (err) {
          lastError = err;
          if (attempt === retryCount) break;
          const isAbort = err instanceof Error && err.name === "AbortError";
          if (isAbort) break;
          const delay = retryDelayMs * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
      throw lastError;
    };

    let promise = run();
    if (queueWhenOffline) {
      promise = promise.catch((err: unknown) => {
        if (!isNetworkError(err) || offlineQueue.length >= maxQueue) throw err;
        return new Promise<ApiResponse<T>>((resolve, reject) => {
          const item = {
            run: () => run(),
            resolve: resolve as (r: ApiResponse<unknown>) => void,
            reject,
            retries: 0,
          };
          offlineQueue.push(item);
          if (offlineQueue.length === 1) scheduleDrain();
        });
      }) as Promise<ApiResponse<T>>;
    }
    if (dedupeKey) {
      inFlightMap.set(dedupeKey, promise as Promise<ApiResponse<unknown>>);
      promise.finally(() => inFlightMap.delete(dedupeKey));
    }
    if (cacheOpt === "swr") {
      const entry = swrCache.get(cacheKey);
      if (entry && Date.now() - entry.timestamp < ttlMs) {
        const cachedRes: ApiResponse<T> = {
          status: entry.status,
          ok: entry.status >= 200 && entry.status < 300,
          headers: entry.headers,
          body: entry.body as T,
          json<R = T>(): R {
            return this.body as unknown as R;
          },
          text() {
            return typeof this.body === "string" ? this.body : JSON.stringify(this.body);
          },
          raw() {
            return this.body;
          },
        };
        promise
          .then((result) => {
            if (result.ok)
              swrCache.set(cacheKey, {
                body: result.body,
                status: result.status,
                headers: result.headers,
                timestamp: Date.now(),
              });
          })
          .catch(() => {});
        return effectiveInterceptors?.response
          ? Promise.resolve(effectiveInterceptors.response(cachedRes)) as Promise<ApiResponse<T>>
          : Promise.resolve(cachedRes);
      }
    }
    return promise;
  }

  const api = {
    get<T = unknown>(path: string, options?: ApiRequestOptions) {
      return request<T>({ ...options, path, method: "GET" });
    },
    post<T = unknown>(path: string, options?: ApiRequestOptions) {
      return request<T>({ ...options, path, method: "POST" });
    },
    put<T = unknown>(path: string, options?: ApiRequestOptions) {
      return request<T>({ ...options, path, method: "PUT" });
    },
    patch<T = unknown>(path: string, options?: ApiRequestOptions) {
      return request<T>({ ...options, path, method: "PATCH" });
    },
    delete<T = unknown>(path: string, options?: ApiRequestOptions) {
      return request<T>({ ...options, path, method: "DELETE" });
    },
    request<T = unknown>(options: ApiRequestOptions & { path: string; method?: string }) {
      return request<T>(options);
    },
    /** Logout: call server logout over HTTP (so server can clear session/cookies), clear client cookies, disconnect socket. Works on any transport. */
    async logout(options?: { path?: string }): Promise<ApiResponse<unknown>> {
      const path = options?.path ?? logoutPath;
      try {
        await request<unknown>({
          path,
          method: "POST",
          forceHttp: true,
        });
      } catch {
        /* ignore network errors; still clear client state */
      }
      realtime.clearCookies?.();
      realtime.disconnect();
      return {
        status: 204,
        ok: true,
        headers: {},
        body: undefined as unknown,
        json<R = unknown>(): R {
          return undefined as unknown as R;
        },
        text: () => "",
        raw: () => undefined as unknown,
      };
    },
    async stream(path: string, options?: Omit<ApiRequestOptions, "body" | "cache"> & { method?: string }): Promise<StreamResponse> {
      const url = buildUrl(baseUrl, path, options?.query);
      const headersMerged = { ...defaultHeaders, ...(options?.headers ?? {}) };
      const res = await fetchImpl(url, {
        method: options?.method ?? "GET",
        headers: headersMerged,
        signal: options?.signal,
        credentials,
      } as RequestInit);
      const headersRecord = responseHeadersToRecord(res.headers as Headers);
      const bodyStream = res.body;
      const body: AsyncIterable<Uint8Array> = bodyStream
        ? await readStreamToIterable(bodyStream)
        : (async function* () {})();
      return {
        status: res.status,
        ok: res.ok,
        headers: headersRecord,
        body,
        textLines() {
          return textLinesFromBody(body);
        },
      };
    },
    async uploadFile(
      file: File | Blob,
      opts?: { onProgress?: (p: UploadProgress) => void }
    ): Promise<{ url: string; fileType?: string; fileName?: string }> {
      const fileName = (file as File).name ?? "upload";
      const mime = (file as File).type ?? "application/octet-stream";
      const CHUNK = 64 * 1024;

      if (uploadWsPath && typeof WebSocket !== "undefined") {
        try {
          const wsUrl = baseUrl.replace(/^http/, "ws").replace(/\/$/, "") + (uploadWsPath.startsWith("/") ? uploadWsPath : "/" + uploadWsPath);
          const ws = new WebSocket(wsUrl);
          await new Promise<void>((resolve, reject) => {
            ws.onopen = () => resolve();
            ws.onerror = () => reject(new Error("WS connect failed"));
            setTimeout(() => reject(new Error("WS timeout")), 15000);
          });
          const result = await new Promise<{ url: string }>((resolve, reject) => {
            ws.onmessage = (ev) => {
              try {
                const p = JSON.parse(ev.data as string) as { type?: string; data?: { url?: string } };
                if (p.type === "file:done" && p.data?.url) resolve({ url: p.data.url });
              } catch {
                // ignore
              }
            };
            ws.onerror = () => reject(new Error("WS error"));
            (async () => {
              ws.send(JSON.stringify({ type: "file:start", filename: fileName, mimetype: mime }));
              const buf = await (file as Blob).arrayBuffer();
              const arr = new Uint8Array(buf);
              for (let i = 0; i < arr.length; i += CHUNK) {
                const chunk = arr.slice(i, i + CHUNK);
                const b64 = btoa(String.fromCharCode(...chunk));
                ws.send(JSON.stringify({ type: "file:chunk", data: b64 }));
                if (opts?.onProgress && arr.length > 0) {
                  opts.onProgress({ loaded: Math.min(i + CHUNK, arr.length), total: arr.length, percentage: Math.round((Math.min(i + CHUNK, arr.length) / arr.length) * 100) });
                }
              }
              ws.send(JSON.stringify({ type: "file:end" }));
            })();
          });
          ws.close();
          return { url: result.url };
        } catch {
          /* fallback to HTTP */
        }
      }

      const formData = new FormData();
      formData.append("file", file, fileName);
      formData.append("fileName", fileName);
      const res = await request<{ url: string; fileType?: string; fileName?: string }>({
        path: uploadPath,
        method: "POST",
        body: formData,
        onProgress: opts?.onProgress,
      });
      if (!res.ok) throw new Error((res.body as { message?: string })?.message ?? "Upload failed");
      const b = res.body as { url: string; fileType?: string; fileName?: string };
      return { url: b.url, fileType: b.fileType, fileName: b.fileName };
    },
    all<T = unknown>(...promises: Promise<ApiResponse<T>>[]) {
      return Promise.all(promises);
    },
    on(event: EventKeys<Events>, fn: (data?: unknown) => void) {
      realtime.on(event as string, fn);
    },
    off(event: EventKeys<Events>, fn?: (data?: unknown) => void) {
      realtime.off(event as string, fn);
    },
    emit(event: EventKeys<Events>, data?: unknown, ack?: (err: Error | null, data?: unknown) => void) {
      realtime.emit(event as string, data, ack);
    },
    connect() {
      realtime.connect();
    },
    disconnect() {
      realtime.disconnect();
    },
    close() {
      realtime.disconnect();
    },
    get connected() {
      return realtime.connected;
    },
    get transport() {
      return realtime.transport;
    },
    getDebugSnapshot(): DebugSnapshot {
      return {
        requests: [...debugRequests],
        events: [...debugEvents],
      };
    },
    clearDebugSnapshot() {
      debugRequests.length = 0;
      debugEvents.length = 0;
    },
  };

  return api as UninetApiClient<Events>;
}
