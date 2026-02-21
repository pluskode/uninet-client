/**
 * Push subscription utility. User stores the returned JSON (DB, variable, etc.).
 * Works when app/website/browser is closed (Service Worker + Web Push).
 */

export interface PushSubscriptionJson {
  endpoint: string;
  keys?: { p256dh: string; auth: string };
  expirationTime?: number | null;
}

/** Get push subscription. User stores result in DB/variable and sends via their API. */
export async function getPushSubscription(
  serviceWorkerPath: string,
  vapidPublicKey: string
): Promise<{ subscription: PushSubscriptionJson } | { error: "unsupported" | "denied" }> {
  if (typeof navigator === "undefined" || !navigator.serviceWorker) return { error: "unsupported" };
  if (!("PushManager" in window)) return { error: "unsupported" };

  const reg = await navigator.serviceWorker.register(serviceWorkerPath, { scope: "/" });
  await navigator.serviceWorker.ready;

  const permission = await Notification.requestPermission();
  if (permission !== "granted") return { error: "denied" };

  // Use existing subscription if already registered
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    const json = existing.toJSON();
    return {
      subscription: {
        endpoint: json.endpoint ?? "",
        keys: json.keys as { p256dh: string; auth: string } | undefined,
        expirationTime: json.expirationTime ?? undefined,
      },
    };
  }

  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey as BufferSource,
  });

  const json = subscription.toJSON();
  return {
    subscription: {
      endpoint: json.endpoint ?? "",
      keys: json.keys as { p256dh: string; auth: string } | undefined,
      expirationTime: json.expirationTime ?? undefined,
    },
  };
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
