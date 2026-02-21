/**
 * Client-only types. No dependency on uninet (server).
 */
/** Packet format: event id for recovery, ackId for acknowledgements */
interface WsPacket {
    type: string;
    data?: unknown;
    id?: string;
    ackId?: string;
}
/** Upload progress callback: percent (0–100), loaded bytes, total bytes (0 if unknown) */
type UploadProgressCallback = (percent: number, loaded: number, total: number) => void;
/** Fetch options (axios-like). POST/PUT/PATCH with body: upload progress % is supported by default — pass onUploadProgress to receive it. */
interface FetchOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer | object;
    json?: object;
    timeout?: number;
    signal?: AbortSignal;
    /** Upload progress (percent, loaded, total). Default: supported for requests with body; pass this to receive progress %. */
    onUploadProgress?: UploadProgressCallback;
}
/** Fetch response with parsed body helpers */
interface FetchResponse<T = unknown> {
    ok: boolean;
    status: number;
    headers: Record<string, string>;
    json(): Promise<T>;
    text(): Promise<string>;
}
/** WebSocket client options */
interface CreateWebSocketOptions {
    open?(): void | Promise<void>;
    message?(data: string | Buffer | ArrayBuffer): void | Promise<void>;
    close?(): void | Promise<void>;
    error?(err: Error): void | Promise<void>;
    /** When true, use binaryType 'arraybuffer'; message callback receives ArrayBuffer */
    binary?: boolean;
}
/** Unified client options: WS-first, HTTP fallback */
interface UninetClientOptions {
    path?: string;
    transports?: ("ws" | "http")[];
    reconnection?: boolean;
    reconnectionAttempts?: number;
    reconnectionDelay?: number;
    reconnectionDelayMax?: number;
    timeout?: number;
    extraHeaders?: Record<string, string>;
    withCredentials?: boolean;
    debug?: boolean;
    /** When true, queue emit() while disconnected and flush on connect (Node/browser) */
    queueEmitsWhenDisconnected?: boolean;
    /** Max queued emits when queueEmitsWhenDisconnected (default: 100) */
    maxQueuedEmits?: number;
    /** Cookie file path for persistence (Node only); load on init, save on Set-Cookie */
    cookieFile?: string;
    /** Add random jitter to reconnect delay to avoid thundering herd (default: true) */
    reconnectJitter?: boolean;
    /** Poll interval in ms when using HTTP fallback (default: 2000) */
    pollInterval?: number;
    /** Max poll backoff when no events (default: 30000) */
    pollBackoffMax?: number;
    /** Custom WebSocket factory (e.g. React Native). When set, used instead of global WebSocket. */
    wsFactory?: (url: string) => WebSocket;
}
/**
 * Event map for type-safe realtime: event name → payload type.
 * Use with createUninetClient<ServerEvents>() or uninetClient<ServerEvents>(config).
 * Example: interface ServerEvents { message: string; user_typing: { id: string }; }
 */
type ServerEvents = Record<string, unknown>;
/** String-key subset of Events for on/off/emit (WS event names are strings) */
type EventKeys<Events extends ServerEvents> = Extract<keyof Events, string>;
/** Connection state for connectionState event */
type ConnectionState = "connecting" | "connected" | "disconnected" | "reconnecting";
interface UninetClient<Events extends ServerEvents = ServerEvents> {
    on<K extends EventKeys<Events>>(event: K, fn: (data?: Events[K]) => void): void;
    off<K extends EventKeys<Events>>(event: K, fn?: (data?: Events[K]) => void): void;
    emit<K extends EventKeys<Events>>(event: K, data?: Events[K], ack?: (err: Error | null, data?: unknown) => void): void;
    connect(): void;
    disconnect(): void;
    readonly transport: "ws" | "http" | null;
    readonly connected: boolean;
    readonly id?: string;
    /** Clear all cookies in the jar (e.g. after logout). */
    clearCookies?(): void;
    /** Socket-first API: send HTTP-like request over WebSocket. Rejects if not on WS. Used internally. */
    rpc?(options: {
        method: string;
        path: string;
        query?: Record<string, string | string[]>;
        headers?: Record<string, string>;
        body?: unknown;
        timeoutMs?: number;
    }): Promise<{
        status: number;
        headers?: Record<string, string>;
        body?: unknown;
    }>;
}
/** Upload progress: loaded, total, percentage (0–100) */
interface UploadProgress {
    loaded: number;
    total: number;
    percentage?: number;
}
/** Request options for api.get/post/put/patch/delete and api.request() */
interface ApiRequestOptions {
    /** Query params (serialized to ?key=val&...) */
    query?: Record<string, string | number | boolean | undefined | (string | number)[]>;
    headers?: Record<string, string>;
    /** Request body (object = JSON, FormData/Blob passed through) */
    body?: unknown;
    /** Pre-serialized body (e.g. JSON string). When set, used as-is; no JSON.stringify. Use for hot paths. */
    bodyPrepared?: string;
    timeout?: number;
    signal?: AbortSignal;
    /** Upload progress (loaded, total, percentage). Works for POST/PUT/PATCH with body. */
    onProgress?: (progress: UploadProgress) => void;
    /** Alias for onProgress (same as onUploadProgress in fetch) */
    onUploadProgress?: (percent: number, loaded: number, total: number) => void;
    /** If true, do not fall back to HTTP when socket is unavailable (realtime only) */
    disableHttpFallback?: boolean;
    /** Retry count on 5xx / network error (default: 0) */
    retry?: number;
    /** Initial retry delay ms (default: 1000); exponential backoff applied */
    retryDelay?: number;
    /** When true, dedupe in-flight requests with same method+url; second caller gets same promise */
    dedupe?: boolean;
    /** Stale-while-revalidate: return cached body if fresh (within ttl), revalidate in background */
    cache?: "swr";
    /** Cache TTL in ms when cache: 'swr' (default: 60_000) */
    ttl?: number;
    /** When true, always use HTTP for this request (e.g. logout so server can clear session cookies). */
    forceHttp?: boolean;
}
/** Minimal request shape for request interceptor */
interface ApiRequestConfig {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: unknown;
    signal?: AbortSignal;
}
/** Interceptors: request (before send), response (after receive) */
interface ApiInterceptors {
    request?: (config: ApiRequestConfig) => ApiRequestConfig | Promise<ApiRequestConfig>;
    response?: <T>(response: ApiResponse<T>) => ApiResponse<T> | Promise<ApiResponse<T>>;
}
/** Streaming response: status, headers, and async iterable body. */
interface StreamResponse {
    status: number;
    ok: boolean;
    headers: Record<string, string>;
    /** Async iterable of body chunks (Uint8Array). */
    body: AsyncIterable<Uint8Array>;
    /** Consume body as UTF-8 text lines (e.g. NDJSON). */
    textLines(): AsyncIterable<string>;
}
/** Response with parsed .body. All methods return this. */
interface ApiResponse<T = unknown> {
    status: number;
    ok: boolean;
    headers: Record<string, string>;
    /** Parsed response body (JSON or text) */
    body: T;
    json<R = T>(): R;
    text(): string;
    /** Raw body (same as .body) */
    raw(): T;
}
/** DevTools: capture requests and WS events for debugging / replay. */
interface DevToolsOptions {
    /** When true, record each request (url, method, status, duration) and each realtime event. */
    capture?: boolean;
}
/** Single captured request entry. */
interface DebugRequestEntry {
    url: string;
    method: string;
    timestamp: number;
    status?: number;
    duration?: number;
}
/** Single captured realtime event. */
interface DebugEventEntry {
    event: string;
    data?: unknown;
    timestamp: number;
}
/** Snapshot returned by getDebugSnapshot() for DevTools / replay. */
interface DebugSnapshot {
    requests: DebugRequestEntry[];
    events: DebugEventEntry[];
}
/** API client config (baseUrl required; rest optional) */
interface UninetApiConfig {
    baseUrl: string;
    /** WebSocket path for realtime (default: "/") */
    socketPath?: string;
    /** Default headers for every request */
    headers?: Record<string, string>;
    timeout?: number;
    /** Initial reconnect delay ms (default: 1000) */
    reconnectInterval?: number;
    /** Max reconnect delay ms (default: 5000) */
    maxReconnectInterval?: number;
    /** Auto-connect realtime on creation (default: true) */
    autoConnect?: boolean;
    /** Prefer WebSocket over HTTP for realtime (default: true) */
    preferSocket?: boolean;
    credentials?: RequestCredentials;
    /** Custom fetch (e.g. node-fetch in Node) */
    fetchImpl?: typeof globalThis.fetch;
    /** Custom WebSocket factory */
    wsFactory?: (url: string) => WebSocket;
    /** Request/response interceptors (auth, logging, etc.) */
    interceptors?: ApiInterceptors;
    /** Add random jitter to reconnect delay (default: true) */
    reconnectJitter?: boolean;
    /** Poll interval ms when HTTP fallback (default: 2000) */
    pollInterval?: number;
    /** Max poll backoff when no events (default: 30000) */
    pollBackoffMax?: number;
    /** Default dedupe for in-flight requests (React strict mode). Default: false */
    defaultDedupe?: boolean;
    /** Default cache TTL when cache: 'swr' (ms). Default: 60_000 */
    defaultCacheTtl?: number;
    /** Parent signal: when aborted, all in-flight requests cancel (e.g. component unmount). */
    signal?: AbortSignal;
    /** Queue REST requests when offline (network error); retry when back. Default: false */
    queueWhenOffline?: boolean;
    /** Max queued requests when queueWhenOffline. Default: 50 */
    maxOfflineQueueSize?: number;
    /** HTTP path for file upload (default: "/api/upload"). Used when WS upload fails. */
    uploadPath?: string;
    /** WS path for file upload (e.g. "/upload"). When set, uploadFile tries WS first, then HTTP fallback. */
    uploadWsPath?: string;
    /** DevTools: capture requests and events for getDebugSnapshot() / replay. */
    devTools?: DevToolsOptions;
    /** Path for logout (default: "/auth/logout"). Used by api.logout() so server can clear session. */
    logoutPath?: string;
}
/** API client instance: REST + realtime with optional type-safe event map (generic Events). */
interface UninetApiClient<Events extends ServerEvents = ServerEvents> {
    get<T = unknown>(path: string, options?: ApiRequestOptions): Promise<ApiResponse<T>>;
    post<T = unknown>(path: string, options?: ApiRequestOptions): Promise<ApiResponse<T>>;
    put<T = unknown>(path: string, options?: ApiRequestOptions): Promise<ApiResponse<T>>;
    patch<T = unknown>(path: string, options?: ApiRequestOptions): Promise<ApiResponse<T>>;
    delete<T = unknown>(path: string, options?: ApiRequestOptions): Promise<ApiResponse<T>>;
    request<T = unknown>(options: ApiRequestOptions & {
        path: string;
        method?: string;
    }): Promise<ApiResponse<T>>;
    /** Streaming response: returns async iterable of chunks (e.g. for NDJSON or chunked). GET by default. */
    stream(path: string, options?: Omit<ApiRequestOptions, "body" | "cache"> & {
        method?: string;
    }): Promise<StreamResponse>;
    /** Upload file: prefers WS when uploadWsPath set, else HTTP POST. Returns { url, fileType?, fileName? }. */
    uploadFile?(file: File | Blob, options?: {
        onProgress?: (p: UploadProgress) => void;
    }): Promise<{
        url: string;
        fileType?: string;
        fileName?: string;
    }>;
    /** Run multiple requests in parallel (Promise.all) */
    all<T = unknown>(...promises: Promise<ApiResponse<T>>[]): Promise<ApiResponse<T>[]>;
    on<K extends EventKeys<Events>>(event: K, fn: (data?: Events[K]) => void): void;
    off<K extends EventKeys<Events>>(event: K, fn?: (data?: Events[K]) => void): void;
    emit<K extends EventKeys<Events>>(event: K, data?: Events[K], ack?: (err: Error | null, data?: unknown) => void): void;
    connect(): void;
    disconnect(): void;
    close(): void;
    /** Logout: call server logout (HTTP), clear cookies, disconnect socket. Works on any transport (WS or HTTP). */
    logout(options?: {
        path?: string;
    }): Promise<ApiResponse<unknown>>;
    readonly connected: boolean;
    readonly transport: "ws" | "http" | null;
    /** DevTools: return captured requests and events when devTools.capture is enabled. */
    getDebugSnapshot?(): DebugSnapshot;
    /** DevTools: clear captured requests and events. */
    clearDebugSnapshot?(): void;
}

/**
 * Unified client: WS-first, HTTP fallback, auto-reconnect, cookies, event-based.
 * Connects to uninet servers (no dependency on uninet server package).
 */

declare function createUninetClient<Events extends ServerEvents = ServerEvents>(url: string, options?: UninetClientOptions): UninetClient<Events>;

/**
 * Unified API client (sockress-style): REST (get/post/put/patch/delete/request) + realtime (on/off/emit/connect/close).
 * Response has .body (parsed), .status, .ok, .headers. Query, onProgress, retry, interceptors, api.all().
 */

/** Create unified API client: REST + realtime. Sockress-style, better. Pass Events for type-safe on/emit. */
declare function uninetClient<Events extends ServerEvents = ServerEvents>(config: UninetApiConfig): UninetApiClient<Events>;

/**
 * Push subscription utility. User stores the returned JSON (DB, variable, etc.).
 * Works when app/website/browser is closed (Service Worker + Web Push).
 */
interface PushSubscriptionJson {
    endpoint: string;
    keys?: {
        p256dh: string;
        auth: string;
    };
    expirationTime?: number | null;
}
/** Get push subscription. User stores result in DB/variable and sends via their API. */
declare function getPushSubscription(serviceWorkerPath: string, vapidPublicKey: string): Promise<{
    subscription: PushSubscriptionJson;
} | {
    error: "unsupported" | "denied";
}>;

/**
 * WebSocket client: global WebSocket (Node 18+ / browser) or optional 'ws'.
 */

declare function createWebSocket(url: string, options?: CreateWebSocketOptions): WebSocket;

/**
 * Axios-like HTTP client. For POST/PUT/PATCH with body, pass onUploadProgress
 * to get upload progress percentage (percent, loaded, total) by default.
 */

declare function fetch<T = unknown>(url: string, options?: FetchOptions & {
    signal?: AbortSignal;
}): Promise<FetchResponse<T>>;

export { type ApiInterceptors, type ApiRequestConfig, type ApiRequestOptions, type ApiResponse, type ConnectionState, type CreateWebSocketOptions, type DebugEventEntry, type DebugRequestEntry, type DebugSnapshot, type DevToolsOptions, type EventKeys, type FetchOptions, type FetchResponse, type PushSubscriptionJson, type ServerEvents, type StreamResponse, type UninetApiClient, type UninetApiConfig, type UninetClient, type UninetClientOptions, type UploadProgress, type UploadProgressCallback, type WsPacket, createUninetClient, createWebSocket, fetch, getPushSubscription, fetch as request, uninetClient };
