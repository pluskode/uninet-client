# uninet-client — Feature examples (production-ready)

Har feature ke kam-az-kam 5 examples. **React**, **React Native**, browser aur Node dono ke liye use ho sakta hai — jahan support hai wahan note kiya gaya hai.

---

## Platform support (React, React Native, Node, Browser)

| Feature | Browser | React (web) | React Native | Node |
|--------|---------|-------------|-------------|------|
| **fetch** | ✅ | ✅ | ✅ (RN fetch) | ✅ (global fetch 18+) |
| **createWebSocket** | ✅ | ✅ | ✅ with wsFactory | ✅ (global/ws) |
| **createUninetClient** | ✅ | ✅ | ✅ with wsFactory | ✅ |
| **uninetClient** (REST + realtime) | ✅ | ✅ | ✅ with wsFactory | ✅ |
| **Cookies** | ✅ | ✅ | ✅ | ✅ + cookieFile |
| **getPushSubscription** | ✅ (SW) | ✅ (PWA) | ❌ | ❌ |

**React Native:** WebSocket kabhi built-in nahi hota — `wsFactory` pass karo (e.g. `(url) => new WebSocket(url)` agar polyfill use karte ho). Fetch React Native ka global fetch use karta hai.

---

# 1. fetch — HTTP client (axios-style)

`fetch(url, options)` — method, headers, body, json, timeout, signal, onUploadProgress.

---

**Example 1 — GET with timeout (React)**  
```ts
import { fetch } from "uninet-client";

const res = await fetch("https://api.example.com/users", {
  method: "GET",
  timeout: 5000,
});
const users = await res.json();
```

**Example 2 — POST JSON (production)**  
```ts
const res = await fetch(`${API_URL}/api/orders`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Request-Id": requestId },
  json: { items: cartItems, userId },
  timeout: 10_000,
});
if (!res.ok) throw new Error(await res.text());
const order = await res.json();
```

**Example 3 — AbortSignal (React useEffect cleanup)**  
```ts
useEffect(() => {
  const ac = new AbortController();
  fetch(`${API_URL}/api/search?q=${query}`, { signal: ac.signal })
    .then((r) => r.json())
    .then(setResults)
    .catch((e) => e.name === "AbortError" || setError(e));
  return () => ac.abort();
}, [query]);
```

**Example 4 — Upload progress (browser / React)**  
```ts
const res = await fetch(`${API_URL}/api/upload`, {
  method: "POST",
  body: formData,
  onUploadProgress: (percent, loaded, total) => {
    setProgress(percent);
  },
});
```

**Example 5 — Custom headers and text response**  
```ts
const res = await fetch("https://api.example.com/export/csv", {
  method: "GET",
  headers: { Authorization: `Bearer ${token}`, Accept: "text/csv" },
  timeout: 30_000,
});
const csv = await res.text();
```

**Example 6 — React Native (same API)**  
```ts
// React Native uses global fetch; same call works
const res = await fetch(API_URL + "/api/config", {
  method: "GET",
  timeout: 5000,
});
const config = await res.json();
```

---

# 2. createWebSocket — Raw WebSocket client

`createWebSocket(url, options)` — open, message, close, error, binary. Browser/Node/React Native (with wsFactory in app).

---

**Example 1 — Basic connect (React)**  
```ts
import { createWebSocket } from "uninet-client";
import { useEffect } from "react";

useEffect(() => {
  const ws = createWebSocket("wss://echo.example.com", {
    open() {
      setConnected(true);
    },
    message(data) {
      setMessage(typeof data === "string" ? data : String(data));
    },
    close() {
      setConnected(false);
    },
    error(err) {
      setError(err.message);
    },
  });
  return () => ws.close();
}, []);
```

**Example 2 — Send on open**  
```ts
const ws = createWebSocket(WS_URL, {
  open() {
    ws.send(JSON.stringify({ type: "subscribe", channel: "prices" }));
  },
  message(data) {
    const msg = JSON.parse(data.toString());
    handleTick(msg);
  },
});
```

**Example 3 — Binary (ArrayBuffer)**  
```ts
const ws = createWebSocket("wss://binary.example.com", {
  binary: true,
  message(data) {
    const buf = data instanceof ArrayBuffer ? data : new Uint8Array(data as ArrayBuffer);
    processBinary(buf);
  },
});
```

**Example 4 — React Native with custom WebSocket**  
```ts
// If your RN app uses a WebSocket polyfill or native module
import { createWebSocket } from "uninet-client";

const ws = createWebSocket(WS_URL, {
  open: () => {},
  message: (data) => {},
});
// createWebSocket uses global WebSocket; in RN ensure it's set (e.g. from 'react-native' or polyfill)
```

**Example 5 — Reconnect on close (production)**  
```ts
let ws: WebSocket;
function connect() {
  ws = createWebSocket(WS_URL, {
    open() {
      console.log("connected");
    },
    message(data) {
      onMessage(data);
    },
    close() {
      setTimeout(connect, 3000);
    },
    error() {
      // close will fire
    },
  });
}
connect();
```

**Example 6 — Timeout and cleanup**  
```ts
const ws = createWebSocket(WS_URL, {
  open() {
    clearTimeout(timeoutId);
  },
});
const timeoutId = setTimeout(() => ws.close(), 5000);
```

---

# 3. createUninetClient — WS-first realtime client

`createUninetClient(url, options)` — on, off, emit, connect, disconnect, transport, connected, clearCookies, reconnection, cookies, HTTP fallback (poll/emit).

---

**Example 1 — Basic chat (React)**  
```ts
import { createUninetClient } from "uninet-client";
import { useEffect, useState } from "react";

const client = createUninetClient(API_URL, { path: "/chat" });
client.on("connect", () => setConnected(true));
client.on("disconnect", () => setConnected(false));
client.on("message", (data) => setMessages((m) => [...m, data]));
client.connect();

useEffect(() => {
  return () => client.disconnect();
}, []);
```

**Example 2 — Type-safe events (TypeScript)**  
```ts
interface ServerEvents {
  message: { from: string; text: string };
  user_joined: { id: string };
  user_left: { id: string };
}

const client = createUninetClient<ServerEvents>(API_URL, { path: "/chat" });
client.on("message", (data) => {
  console.log(data?.from, data?.text);
});
client.emit("message", { from: "me", text: "Hi" });
```

**Example 3 — Reconnection options (production)**  
```ts
const client = createUninetClient(API_URL, {
  path: "/realtime",
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 10_000,
  reconnectJitter: true,
  timeout: 20_000,
});
client.on("connectionState", (state) => {
  setState(state); // "connecting" | "connected" | "disconnected" | "reconnecting"
});
client.connect();
```

**Example 4 — React Native: wsFactory**  
```ts
// React Native: pass WebSocket from your environment
import { createUninetClient } from "uninet-client";

const client = createUninetClient(API_URL, {
  path: "/chat",
  wsFactory: (url) => new WebSocket(url), // or from 'react-native' / polyfill
  withCredentials: false,
});
client.connect();
```

**Example 5 — Cookies and credentials**  
```ts
const client = createUninetClient(API_URL, {
  path: "/session",
  withCredentials: true,
  extraHeaders: { "X-App-Version": "1.0" },
});
client.on("connect", () => {});
client.clearCookies?.(); // after logout
client.connect();
```

**Example 6 — Emit with acknowledgement**  
```ts
client.emit("get_profile", { userId: "123" }, (err, data) => {
  if (err) return setError(err);
  setProfile(data);
});
```

**Example 7 — HTTP fallback (transports order)**  
```ts
// Prefer HTTP first (e.g. when WS blocked)
const client = createUninetClient(API_URL, {
  path: "/events",
  transports: ["http", "ws"],
  pollInterval: 2000,
  pollBackoffMax: 30_000,
});
client.connect();
```

**Example 8 — Queue emits when disconnected**  
```ts
const client = createUninetClient(API_URL, {
  path: "/chat",
  queueEmitsWhenDisconnected: true,
  maxQueuedEmits: 100,
});
client.emit("message", { text: "Hi" }); // queued if disconnected; sent on connect
```

---

# 4. uninetClient — REST + Realtime API client

`uninetClient(config)` — get, post, put, patch, delete, request, stream, uploadFile, all, on, off, emit, connect, disconnect, logout. Socket-first: when WS connected, API calls go over WebSocket; else HTTP.

---

## 4.1 Basic REST (get, post, put, patch, delete)

**Example 1 — GET (React)**  
```ts
import { uninetClient } from "uninet-client";

const api = uninetClient({
  baseUrl: process.env.REACT_APP_API_URL!,
  headers: { "X-App": "web" },
});

const res = await api.get("/api/users");
const users = res.body;
```

**Example 2 — GET with query**  
```ts
const res = await api.get("/api/orders", {
  query: { status: "pending", page: 1, limit: 20 },
});
```

**Example 3 — POST with body**  
```ts
const res = await api.post("/api/auth/login", {
  body: { email, password },
});
if (!res.ok) throw new Error((res.body as { message?: string })?.message);
const token = (res.body as { token: string }).token;
```

**Example 4 — PUT / PATCH**  
```ts
await api.put("/api/users/me", { body: { name, avatar } });
await api.patch("/api/orders/123", { body: { status: "shipped" } });
```

**Example 5 — DELETE**  
```ts
const res = await api.delete("/api/items/456");
if (res.ok) refreshList();
```

**Example 6 — request() with full options**  
```ts
const res = await api.request({
  path: "/api/search",
  method: "GET",
  query: { q: term },
  headers: { "X-Custom": "value" },
  timeout: 5000,
});
```

---

## 4.2 Interceptors (auth, logging)

**Example 1 — Add auth header (production)**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  interceptors: {
    request: (config) => {
      const token = getStoredToken();
      if (token) config.headers["Authorization"] = `Bearer ${token}`;
      return config;
    },
  },
});
```

**Example 2 — Response: refresh token on 401**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  interceptors: {
    response: async (res) => {
      if (res.status === 401) {
        await refreshToken();
        // Retry handled by caller or retry option
      }
      return res;
    },
  },
});
```

**Example 3 — Logging**  
```ts
interceptors: {
  request: (config) => {
    console.log(config.method, config.url);
    return config;
  },
  response: (res) => {
    console.log(res.status, res.headers["x-request-id"]);
    return res;
  },
},
```

**Example 4 — Add X-Request-Id**  
```ts
interceptors: {
  request: (config) => {
    config.headers["X-Request-Id"] = crypto.randomUUID();
    return config;
  },
},
```

**Example 5 — React: inject auth from context**  
```ts
const { token } = useAuth();
const api = useMemo(
  () =>
    uninetClient({
      baseUrl: API_URL,
      interceptors: {
        request: (config) => {
          if (token) config.headers["Authorization"] = `Bearer ${token}`;
          return config;
        },
      },
    }),
  [token]
);
```

---

## 4.3 Retry, timeout, signal

**Example 1 — Retry on 5xx**  
```ts
const res = await api.get("/api/data", {
  retry: 3,
  retryDelay: 1000,
});
```

**Example 2 — Timeout per request**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  timeout: 15_000,
});
const res = await api.get("/api/slow", { timeout: 30_000 });
```

**Example 3 — AbortSignal (React unmount)**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  signal: abortSignal, // e.g. from parent; when aborted, in-flight requests cancel
});
useEffect(() => {
  const ac = new AbortController();
  const api2 = uninetClient({ baseUrl: API_URL, signal: ac.signal });
  api2.get("/api/users").then(setUsers);
  return () => ac.abort();
}, []);
```

**Example 4 — Retry + exponential backoff**  
```ts
const res = await api.post("/api/orders", {
  body: order,
  retry: 2,
  retryDelay: 1000,
});
```

**Example 5 — Dedupe (React Strict Mode)**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  defaultDedupe: true,
});
// Same method+url in flight → same promise
const [a, b] = await Promise.all([api.get("/api/user"), api.get("/api/user")]);
```

---

## 4.4 Cache (stale-while-revalidate)

**Example 1 — SWR cache**  
```ts
const res = await api.get("/api/config", {
  cache: "swr",
  ttl: 60_000,
});
// Returns cached body if fresh; revalidates in background
```

**Example 2 — List with SWR**  
```ts
const res = await api.get("/api/products", { query: { page: 1 }, cache: "swr", ttl: 30_000 });
```

**Example 3 — Default TTL**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  defaultCacheTtl: 120_000,
});
const res = await api.get("/api/static-data", { cache: "swr" });
```

**Example 4 — React: SWR for config**  
```ts
const [config, setConfig] = useState(null);
useEffect(() => {
  api.get("/api/config", { cache: "swr", ttl: 60_000 }).then((r) => setConfig(r.body));
}, []);
```

**Example 5 — Multiple SWR requests**  
```ts
const [users, products] = await Promise.all([
  api.get("/api/users", { cache: "swr", ttl: 60_000 }),
  api.get("/api/products", { cache: "swr", ttl: 30_000 }),
]);
```

---

## 4.5 Upload progress, uploadFile, stream

**Example 1 — POST with upload progress**  
```ts
const res = await api.post("/api/upload", {
  body: formData,
  onProgress: ({ loaded, total, percentage }) => {
    setProgress(percentage ?? 0);
  },
});
```

**Example 2 — uploadFile (WS first, then HTTP)**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  uploadPath: "/api/upload",
  uploadWsPath: "/upload",
});
const { url } = await api.uploadFile(file, {
  onProgress: (p) => setProgress(p.percentage ?? 0),
});
```

**Example 3 — uploadFile in React**  
```ts
const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
  const file = e.target.files?.[0];
  if (!file) return;
  setUploading(true);
  try {
    const { url } = await api.uploadFile(file, { onProgress: (p) => setProgress(p.percentage ?? 0) });
    setImageUrl(url);
  } finally {
    setUploading(false);
  }
};
```

**Example 4 — Stream response (NDJSON)**  
```ts
const stream = await api.stream("/api/events/stream");
for await (const line of stream.textLines()) {
  const event = JSON.parse(line);
  handleEvent(event);
}
```

**Example 5 — Stream chunks**  
```ts
const stream = await api.stream("/api/export");
for await (const chunk of stream.body) {
  appendToBuffer(chunk);
}
```

---

## 4.6 Realtime (on, off, emit) + connection

**Example 1 — Listen and emit**  
```ts
const api = uninetClient({ baseUrl: API_URL, socketPath: "/chat" });
api.on("message", (data) => setMessages((m) => [...m, data]));
api.emit("message", { text: "Hello" });
```

**Example 2 — Type-safe events**  
```ts
interface Events {
  message: { from: string; text: string };
  typing: { userId: string };
}
const api = uninetClient<Events>({ baseUrl: API_URL, socketPath: "/chat" });
api.on("message", (data) => {
  console.log(data?.from, data?.text);
});
api.emit("typing", { userId: "me" });
```

**Example 3 — connect / disconnect**  
```ts
api.connect();
// later
api.disconnect();
```

**Example 4 — connected, transport**  
```ts
if (api.connected && api.transport === "ws") {
  console.log("Socket connected");
}
```

**Example 5 — Emit with ack**  
```ts
api.emit("get_profile", { userId }, (err, data) => {
  if (err) return setError(err);
  setProfile(data);
});
```

---

## 4.7 Logout, forceHttp, queueWhenOffline

**Example 1 — Logout (production)**  
```ts
await api.logout();
// POST to logoutPath (default /auth/logout) with forceHttp, clears cookies, disconnects socket
router.push("/login");
```

**Example 2 — Logout with custom path**  
```ts
await api.logout({ path: "/api/auth/signout" });
```

**Example 3 — forceHttp for single request**  
```ts
await api.post("/auth/logout", { forceHttp: true });
// Ensures HTTP so server can set Set-Cookie to clear session
```

**Example 4 — Queue when offline (mobile)**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  queueWhenOffline: true,
  maxOfflineQueueSize: 50,
});
// On network error, request queued and retried when back online
```

**Example 5 — React: logout and clear state**  
```ts
const handleLogout = async () => {
  await api.logout();
  setUser(null);
  navigate("/login");
};
```

---

## 4.8 DevTools (capture, getDebugSnapshot)

**Example 1 — Capture requests and events**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  devTools: { capture: true },
});
// ... use api ...
const snapshot = api.getDebugSnapshot?.();
console.log(snapshot?.requests, snapshot?.events);
```

**Example 2 — Replay / debug**  
```ts
api.getDebugSnapshot?.().requests.forEach((r) => console.log(r.url, r.status, r.duration));
api.clearDebugSnapshot?.();
```

**Example 3 — Development only**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  devTools: { capture: process.env.NODE_ENV === "development" },
});
```

**Example 4 — Inspect events**  
```ts
const snapshot = api.getDebugSnapshot?.();
snapshot?.events.forEach((e) => console.log(e.event, e.data, e.timestamp));
```

**Example 5 — Clear after sending to support**  
```ts
const snapshot = api.getDebugSnapshot?.();
sendToSupport(snapshot);
api.clearDebugSnapshot?.();
```

---

## 4.9 React Native: wsFactory, signal

**Example 1 — Full RN config**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  wsFactory: (url) => new WebSocket(url),
  headers: { "X-Platform": "react-native" },
  timeout: 15_000,
});
```

**Example 2 — RN + autoConnect false**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  wsFactory: (url) => new WebSocket(url),
  autoConnect: false,
});
useEffect(() => {
  api.connect();
  return () => api.disconnect();
}, []);
```

**Example 3 — RN + signal on unmount**  
```ts
useEffect(() => {
  const ac = new AbortController();
  const api = uninetClient({
    baseUrl: API_URL,
    wsFactory: (url) => new WebSocket(url),
    signal: ac.signal,
  });
  api.get("/api/config").then((r) => setConfig(r.body));
  return () => ac.abort();
}, []);
```

**Example 4 — RN upload**  
```ts
// uploadFile uses FormData; works in RN when blob/file from picker
const { url } = await api.uploadFile(blob, { onProgress: (p) => setProgress(p.percentage) });
```

**Example 5 — RN credentials**  
```ts
const api = uninetClient({
  baseUrl: API_URL,
  wsFactory: (url) => new WebSocket(url),
  credentials: "include",
});
```

---

## 4.10 api.all, close

**Example 1 — Parallel requests**  
```ts
const [users, orders, config] = await api.all(
  api.get("/api/users"),
  api.get("/api/orders"),
  api.get("/api/config")
);
```

**Example 2 — Multiple GETs**  
```ts
const results = await api.all(
  api.get("/api/a"),
  api.get("/api/b"),
  api.get("/api/c")
);
```

**Example 3 — close (alias disconnect)**  
```ts
api.close();
```

**Example 4 — Cleanup in React**  
```ts
useEffect(() => {
  const api = uninetClient({ baseUrl: API_URL });
  return () => api.close();
}, []);
```

**Example 5 — All with types**  
```ts
const [u, o] = await api.all<User[]>(
  api.get<User[]>("/api/users"),
  api.get<Order[]>("/api/orders")
);
```

---

# 5. getPushSubscription — Web Push (browser / PWA)

`getPushSubscription(serviceWorkerPath, vapidPublicKey)` — returns subscription JSON to store and send to server. **Browser / React PWA only;** React Native / Node par support nahi.

---

**Example 1 — Request permission and get subscription**  
```ts
import { getPushSubscription } from "uninet-client";

const result = await getPushSubscription("/sw.js", VAPID_PUBLIC_KEY);
if ("error" in result) {
  if (result.error === "denied") setMessage("Notifications denied");
  if (result.error === "unsupported") setMessage("Push not supported");
  return;
}
await api.post("/api/push/subscribe", { body: result.subscription });
```

**Example 2 — Store in backend**  
```ts
const result = await getPushSubscription("/sw.js", process.env.VAPID_PUBLIC_KEY!);
if (!("error" in result)) {
  await api.post("/api/users/me/push", { body: { subscription: result.subscription } });
}
```

**Example 3 — React PWA**  
```ts
const [pushSupported, setPushSupported] = useState(false);
useEffect(() => {
  if ("serviceWorker" in navigator && "PushManager" in window) setPushSupported(true);
}, []);
const enablePush = async () => {
  const r = await getPushSubscription("/sw.js", VAPID_KEY);
  if (!("error" in r)) await api.post("/api/push", { body: r.subscription });
};
```

**Example 4 — Check unsupported**  
```ts
const result = await getPushSubscription("/sw.js", VAPID_KEY);
if (result.error === "unsupported") {
  console.log("Use HTTPS and a browser that supports Service Worker + Push");
}
```

**Example 5 — Re-register after permission change**  
```ts
const result = await getPushSubscription("/sw.js", VAPID_KEY);
if (!("error" in result)) {
  localStorage.setItem("pushSubscription", JSON.stringify(result.subscription));
  await api.post("/api/push/register", { body: result.subscription });
}
```

---

# 6. Production checklist (React / React Native)

- **Base URL:** Env se (e.g. `process.env.REACT_APP_API_URL`).
- **Auth:** Interceptor me token; logout par `api.logout()` + clear local state.
- **Errors:** `res.ok` check; 401 par refresh ya redirect.
- **React:** Unmount par `disconnect` / `close` ya `signal.abort()`.
- **React Native:** `wsFactory` pass karo; upload ke liye blob/file from picker.
- **Retry:** 5xx ke liye `retry` + `retryDelay`.
- **Offline:** `queueWhenOffline` optional; SWR for cache.
- **Types:** `uninetClient<ServerEvents>()` for type-safe on/emit.

Yeh document uninet-client ke saare major features ko cover karta hai — har feature ke liye kam-az-kam 5 production-ready examples, React aur React Native support ke saath.
