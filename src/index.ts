/**
 * uninet-client — HTTP, WebSocket, and unified real-time client.
 * No dependency on uninet (server). Use with any uninet server.
 */

export { createUninetClient } from "./unified-client.js";
export { uninetClient } from "./api-client.js";
export { getPushSubscription } from "./notifications.js";
export { createWebSocket } from "./ws-client.js";
export { fetch, fetch as request } from "./fetch.js";

export type { PushSubscriptionJson } from "./notifications.js";
export type {
  WsPacket,
  ServerEvents,
  EventKeys,
  ConnectionState,
  FetchOptions,
  FetchResponse,
  UploadProgressCallback,
  CreateWebSocketOptions,
  UninetClientOptions,
  UninetClient,
  ApiResponse,
  ApiRequestOptions,
  ApiRequestConfig,
  ApiInterceptors,
  StreamResponse,
  UninetApiConfig,
  UninetApiClient,
  UploadProgress,
  DevToolsOptions,
  DebugRequestEntry,
  DebugEventEntry,
  DebugSnapshot,
} from "./types.js";
