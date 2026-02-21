/**
 * Unified client: WS-first, HTTP fallback, auto-reconnect, cookies, event-based.
 * Connects to uninet servers (no dependency on uninet server package).
 */

import type { UninetClient, UninetClientOptions, WsPacket, ServerEvents } from "./types.js";
import { CookieJar } from "./cookies.js";

const PING = "\u0001ping";
const PONG = "\u0001pong";
const DEFAULT_TRANSPORTS: ("ws" | "http")[] = ["ws", "http"];

function getWsFactory(
  wsFactory?: (url: string) => WebSocket
): (url: string, opts?: { headers?: Record<string, string> }) => InstanceType<typeof WebSocket> {
  if (wsFactory) {
    return (url: string) => wsFactory(url) as InstanceType<typeof WebSocket>;
  }
  if (typeof WebSocket !== "undefined") {
    return (url: string) => new WebSocket(url) as InstanceType<typeof WebSocket>;
  }
  try {
    if (typeof require === "function") {
      const Ws = require("ws") as new (url: string, opts?: object) => WebSocket;
      return (url: string, opts?: { headers?: Record<string, string> }) =>
        new Ws(url, opts) as InstanceType<typeof WebSocket>;
    }
  } catch {
    // ignore
  }
  throw new Error("uninet-client: WebSocket not available. Install 'ws' in Node, use a browser, or pass wsFactory for React Native.");
}

function parseUrl(url: string): { origin: string; path: string; host: string } {
  const u = new URL(url);
  return {
    origin: u.origin,
    path: u.pathname || "/",
    host: u.hostname,
  };
}

export function createUninetClient<Events extends ServerEvents = ServerEvents>(
  url: string,
  options: UninetClientOptions = {}
): UninetClient<Events> {
  const {
    path = "/",
    transports = DEFAULT_TRANSPORTS,
    wsFactory,
    reconnection = true,
    reconnectionAttempts = Infinity,
    reconnectionDelay = 1000,
    reconnectionDelayMax = 5000,
    timeout = 20000,
    extraHeaders = {},
    withCredentials = true,
    debug = false,
    queueEmitsWhenDisconnected = false,
    maxQueuedEmits = 100,
    cookieFile,
    reconnectJitter = true,
  } = options;

  const { origin, host } = parseUrl(url);
  const basePath = path.startsWith("/") ? path : `/${path}`;
  const wsUrl = `${origin.replace(/^http/, "ws")}${basePath}`;
  const pollUrl = `${origin}${basePath}/poll`;
  const emitUrl = `${origin}${basePath}/emit`;

  const jar = withCredentials ? new CookieJar() : null;
  if (jar && cookieFile && typeof process !== "undefined" && process.versions?.node) {
    try {
      const fs = require("node:fs") as typeof import("node:fs");
      if (fs.existsSync(cookieFile)) {
        const data = fs.readFileSync(cookieFile, "utf8");
        jar.loadCookies(JSON.parse(data));
      }
    } catch {
      // ignore
    }
  }

  function saveCookieFile() {
    if (!jar || !cookieFile || typeof process === "undefined" || !process.versions?.node) return;
    try {
      const fs = require("node:fs") as typeof import("node:fs");
      fs.writeFileSync(cookieFile, JSON.stringify(jar.serialize(), null, 0));
    } catch {
      // ignore
    }
  }

  const emitQueue: (WsPacket & { ackId?: string })[] = [];
  const maxQueue = Math.max(0, maxQueuedEmits);
  const listeners = new Map<string, Set<(data?: unknown) => void>>();
  let currentTransport: "ws" | "http" | null = null;
  let ws: InstanceType<typeof WebSocket> | null = null;
  let pendingWs: InstanceType<typeof WebSocket> | null = null;
  let wsConnectTimeout: ReturnType<typeof setTimeout> | null = null;
  let pollAbort: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let lastEventId = "";
  let connected = false;
  let disconnecting = false;
  const ackCallbacks = new Map<string, (err: Error | null, data?: unknown) => void>();
  let ackIdCounter = 0;

  /** Pending RPC requests (socket-first API): requestId -> { resolve, reject, timeoutId } */
  const rpcPending = new Map<
    string,
    {
      resolve: (r: { status: number; headers?: Record<string, string>; body?: unknown }) => void;
      reject: (e: Error) => void;
      timeoutId: ReturnType<typeof setTimeout>;
    }
  >();

  const UNINET_CLIENT_PACKAGE = "uninet-client";
  const UNINET_CLIENT_VERSION = "0.1.0";

  function log(...args: unknown[]) {
    if (debug) console.log("[uninet-client]", ...args);
  }

  function emitLocal(event: string, data?: unknown) {
    const fns = listeners.get(event);
    if (fns) for (const fn of fns) fn(data);
    const any = listeners.get("*");
    if (any) for (const fn of any) fn({ event, data });
  }

  function stopPoll() {
    if (pollAbort) {
      pollAbort.abort();
      pollAbort = null;
    }
  }

  function closePendingWs() {
    if (pendingWs) {
      try {
        pendingWs.onopen = null;
        pendingWs.onclose = null;
        pendingWs.onerror = null;
        pendingWs.onmessage = null;
        pendingWs.close();
      } catch {
        // ignore
      }
      pendingWs = null;
    }
    if (wsConnectTimeout) {
      clearTimeout(wsConnectTimeout);
      wsConnectTimeout = null;
    }
  }

  function tryConnect() {
    if (disconnecting) return;
    emitLocal("connectionState", attempt > 0 ? "reconnecting" : "connecting");
    if (transports[0] === "ws" && attempt <= 2) {
      tryWs();
    } else {
      tryHttp();
    }
  }

  function tryWs() {
    if (ws?.readyState === 1) return;
    stopPoll();
    closePendingWs();
    currentTransport = "ws";
    const createWs = getWsFactory(wsFactory);
    const cookieHeader = jar ? jar.getCookieHeader(host, basePath) : "";
    const wsOptions = { headers: { ...extraHeaders, ...(cookieHeader ? { Cookie: cookieHeader } : {}) } };
    const w = createWs(wsUrl, wsOptions);
    pendingWs = w;
    wsConnectTimeout = setTimeout(() => {
      wsConnectTimeout = null;
      if (w.readyState !== 1) {
        try {
          w.close();
        } catch {
          // ignore
        }
        pendingWs = null;
        onClose();
      }
    }, timeout);
    w.onopen = () => {
      if (wsConnectTimeout) {
        clearTimeout(wsConnectTimeout);
        wsConnectTimeout = null;
      }
      pendingWs = null;
      ws = w;
      connected = true;
      attempt = 0;
      emitLocal("connectionState", "connected");
      emitLocal("connect");
      flushQueue();
      if (lastEventId) {
        w.send(JSON.stringify({ type: "_recover", lastEventId }));
      }
      log("ws connected");
    };
    w.onmessage = (ev: MessageEvent | { data: string | Buffer | ArrayBuffer }) => {
      const raw = (ev as MessageEvent).data ?? (ev as { data: string | Buffer }).data;
      const str = typeof raw === "string" ? raw : String(raw);
      if (str === PING) {
        w.send(PONG);
        return;
      }
      try {
        const p = JSON.parse(str) as WsPacket & { lastEventId?: string };
        if (p.type === "_ack") {
          const cb = p.ackId ? ackCallbacks.get(p.ackId) : undefined;
          if (cb) {
            ackCallbacks.delete(p.ackId!);
            cb(p.data instanceof Error ? p.data : null, p.data);
          }
          return;
        }
        if (p.type === "__rpc_response") {
          const rpcRes = p as { requestId?: string; status?: number; headers?: Record<string, string>; body?: unknown };
          if (rpcRes.requestId != null) {
            const pending = rpcPending.get(rpcRes.requestId);
            if (pending) {
              clearTimeout(pending.timeoutId);
              rpcPending.delete(rpcRes.requestId);
              pending.resolve({
                status: rpcRes.status ?? 500,
                headers: rpcRes.headers,
                body: rpcRes.body,
              });
            }
          }
          return;
        }
        if (p.id) lastEventId = p.id;
        emitLocal(p.type, p.data);
      } catch {
        emitLocal("message", str);
      }
    };
    w.onclose = () => {
      if (wsConnectTimeout) {
        clearTimeout(wsConnectTimeout);
        wsConnectTimeout = null;
      }
      pendingWs = null;
      ws = null;
      onClose();
    };
    w.onerror = () => {
      if (wsConnectTimeout) {
        clearTimeout(wsConnectTimeout);
        wsConnectTimeout = null;
      }
      pendingWs = null;
      ws = null;
      onClose();
    };
  }

  function tryHttp() {
    if (disconnecting) return;
    if (currentTransport === "http" && pollAbort) return;
    stopPoll();
    closePendingWs();
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
    currentTransport = "http";
    connected = true;
    attempt = 0;
    emitLocal("connectionState", "connected");
    emitLocal("connect");
    flushQueue();
    startPoll();
    log("http fallback connected");
  }

  const pollInterval = options.pollInterval ?? 2000;
  const pollBackoffMax = options.pollBackoffMax ?? 30_000;
  let pollBackoff = pollInterval;
  let hadEvents = false;
  let poll429Handled = false;

  function startPoll() {
    if (currentTransport !== "http" || disconnecting) return;
    stopPoll();
    pollAbort = new AbortController();
    poll429Handled = false;
    const cookieHeader = jar ? jar.getCookieHeader(host, basePath) : "";
    globalThis.fetch(`${pollUrl}?lastEventId=${encodeURIComponent(lastEventId)}`, {
      headers: { ...extraHeaders, ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
      signal: pollAbort.signal,
      credentials: withCredentials ? "include" : "omit",
    })
      .then((res) => {
        if (res.status === 429) {
          poll429Handled = true;
          const retryAfter = res.headers.get("retry-after");
          const wait = retryAfter ? Math.min(60_000, parseInt(retryAfter, 10) * 1000) : 60_000;
          log("429 rate limited, waiting", wait, "ms");
          setTimeout(() => {
            if (currentTransport === "http" && connected && !disconnecting) startPoll();
          }, wait);
          return null;
        }
        if (jar && res.headers.get("set-cookie")) {
          jar.setFromResponse(host, basePath, res.headers.get("set-cookie")!);
          saveCookieFile();
        }
        const cl = res.headers.get("content-length");
        if (cl === "2") return [] as (WsPacket & { id?: string })[];
        if (res.headers.get("content-type")?.includes("application/json")) {
          return res.json();
        }
        return res.text().then((t) => (t ? JSON.parse(t) : []));
      })
      .then((arr: (WsPacket & { id?: string })[] | null) => {
        if (arr === null) return;
        if (currentTransport !== "http" || disconnecting) return;
        hadEvents = arr.length > 0;
        if (hadEvents) pollBackoff = pollInterval;
        for (const p of arr) {
          if (p.id) lastEventId = p.id;
          if (p.type === "_ack" && p.ackId) {
            const cb = ackCallbacks.get(p.ackId);
            if (cb) {
              ackCallbacks.delete(p.ackId);
              cb(null, p.data);
            }
            continue;
          }
          emitLocal(p.type, p.data);
        }
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        log("poll error", err);
      })
      .finally(() => {
        if (poll429Handled) return;
        if (currentTransport === "http" && connected && !disconnecting) {
          const delay = hadEvents ? pollInterval : Math.min(pollBackoff, pollBackoffMax);
          if (!hadEvents) pollBackoff = Math.min(pollBackoff * 1.5, pollBackoffMax);
          setTimeout(() => startPoll(), delay);
        }
      });
  }

  function onClose() {
    connected = false;
    currentTransport = null;
    ws = null;
    pendingWs = null;
    emitLocal("connectionState", "disconnected");
    if (wsConnectTimeout) {
      clearTimeout(wsConnectTimeout);
      wsConnectTimeout = null;
    }
    emitLocal("disconnect");
    if (disconnecting) return;
    if (!reconnection || attempt >= reconnectionAttempts) return;
    attempt++;
    const base = Math.min(reconnectionDelay * Math.pow(2, attempt - 1), reconnectionDelayMax);
    const delay = reconnectJitter ? base * (0.5 + Math.random() * 0.5) : base;
    log("reconnect in", Math.round(delay), "attempt", attempt);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      tryConnect();
    }, delay);
  }

  function send(packet: WsPacket & { ackId?: string }) {
    if (!connected && queueEmitsWhenDisconnected) {
      emitQueue.push(packet);
      if (maxQueue > 0 && emitQueue.length > maxQueue) emitQueue.shift();
      return;
    }
    const payload = JSON.stringify(packet);
    if (currentTransport === "ws" && ws?.readyState === 1) {
      ws.send(payload);
      return;
    }
    if (currentTransport === "http") {
      const cookieHeader = jar ? jar.getCookieHeader(host, basePath) : "";
      globalThis
        .fetch(emitUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...extraHeaders,
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
          body: payload,
          credentials: withCredentials ? "include" : "omit",
        })
        .then((res) => {
          if (jar && res.headers.get("set-cookie")) {
            jar.setFromResponse(host, basePath, res.headers.get("set-cookie")!);
            saveCookieFile();
          }
        })
        .catch(() => {});
    }
  }

  function flushQueue() {
    while (emitQueue.length > 0) {
      const packet = emitQueue.shift()!;
      send(packet);
    }
  }

  const client = {
    on(event: string, fn: (data?: unknown) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    off(event: string, fn?: (data?: unknown) => void) {
      const set = listeners.get(event);
      if (!set) return;
      if (fn) set.delete(fn);
      else set.clear();
    },
    emit(event: string, data?: unknown, ack?: (err: Error | null, data?: unknown) => void) {
      const ackId = ack ? `a${++ackIdCounter}` : undefined;
      if (ackId && ack) ackCallbacks.set(ackId, ack);
      send({ type: event, data, ackId });
    },
    connect() {
      disconnecting = false;
      if (connected) return;
      tryConnect();
    },
    disconnect() {
      disconnecting = true;
      connected = false;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      stopPoll();
      closePendingWs();
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      currentTransport = null;
    },
    /** Clear all cookies (e.g. after logout). Use with api.logout(). */
    clearCookies() {
      if (jar) jar.clear();
    },
    get transport() {
      return currentTransport;
    },
    get connected() {
      return connected;
    },
    get id() {
      return undefined;
    },
    /**
     * Send HTTP-like request over WebSocket (socket-first API). Use only when transport === "ws".
     * Rejects if not connected over WS or on timeout. Used internally by api-client.
     */
    rpc(options: {
      method: string;
      path: string;
      query?: Record<string, string | string[]>;
      headers?: Record<string, string>;
      body?: unknown;
      timeoutMs?: number;
    }): Promise<{ status: number; headers?: Record<string, string>; body?: unknown }> {
      if (currentTransport !== "ws" || !ws || ws.readyState !== 1) {
        return Promise.reject(new Error("Not connected over WebSocket"));
      }
      const requestId = `rpc-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
      const timeoutMs = options.timeoutMs ?? timeout;
      ws.send(
        JSON.stringify({
          type: "__rpc",
          requestId,
          method: options.method,
          path: options.path,
          query: options.query,
          headers: options.headers,
          body: options.body,
          package: UNINET_CLIENT_PACKAGE,
          version: UNINET_CLIENT_VERSION,
        })
      );
      return new Promise((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          if (rpcPending.delete(requestId)) {
            reject(new Error("RPC timeout"));
          }
        }, timeoutMs);
        rpcPending.set(requestId, { resolve, reject, timeoutId });
      });
    },
  };

  return client as UninetClient<Events>;
}
