/**
 * WebSocket client: global WebSocket (Node 18+ / browser) or optional 'ws'.
 */

import type { CreateWebSocketOptions } from "./types.js";

function getWebSocketCtor(): typeof WebSocket {
  if (typeof WebSocket !== "undefined") return WebSocket;
  try {
    if (typeof require === "function") return require("ws") as typeof WebSocket;
  } catch {
    // fallthrough
  }
  throw new Error("uninet-client: WebSocket requires global WebSocket (browser/Node 18+) or optional dependency 'ws'.");
}

export function createWebSocket(
  url: string,
  options: CreateWebSocketOptions = {}
): WebSocket {
  const Ws = getWebSocketCtor();
  const ws = new Ws(url);
  if (options.binary && "binaryType" in ws) {
    (ws as WebSocket & { binaryType: string }).binaryType = "arraybuffer";
  }
  ws.onopen = () => {
    options.open?.();
  };
  ws.onmessage = (ev: MessageEvent | { data: string | Buffer | ArrayBuffer }) => {
    const d = (ev as MessageEvent).data ?? (ev as { data: string | Buffer | ArrayBuffer }).data;
    const data =
      options.binary && d instanceof ArrayBuffer
        ? d
        : typeof d === "string"
          ? d
          : Buffer.isBuffer(d)
            ? d
            : Buffer.from(d as ArrayBuffer);
    options.message?.(data);
  };
  ws.onclose = () => {
    options.close?.();
  };
  ws.onerror = (ev: Event & { error?: Error }) => {
    const err = ev.error ?? new Error("WebSocket error");
    options.error?.(err instanceof Error ? err : new Error(String(err)));
  };
  return ws;
}
