/**
 * Pure JS cookie jar: parse Set-Cookie, serialize Cookie header.
 */

export interface Cookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: Date;
  maxAge?: number;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string;
}

function parseCookiePair(str: string): Cookie | null {
  const eq = str.indexOf("=");
  if (eq === -1) return null;
  const name = str.slice(0, eq).trim();
  let value = str.slice(eq + 1).trim();
  if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  return { name, value };
}

function parseSetCookieHeader(header: string): Cookie | null {
  const parts = header.split(";").map((p) => p.trim());
  const first = parseCookiePair(parts[0]);
  if (!first) return null;
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    const eq = p.indexOf("=");
    const key = eq === -1 ? p.toLowerCase() : p.slice(0, eq).trim().toLowerCase();
    const v = eq === -1 ? "" : p.slice(eq + 1).trim();
    if (key === "domain") first.domain = v;
    else if (key === "path") first.path = v || "/";
    else if (key === "expires") first.expires = new Date(v);
    else if (key === "max-age") first.maxAge = parseInt(v, 10);
    else if (key === "secure") first.secure = true;
    else if (key === "httponly") first.httpOnly = true;
    else if (key === "samesite") first.sameSite = v;
  }
  if (!first.path) first.path = "/";
  return first;
}

export function parseSetCookie(headers: string | string[]): Cookie[] {
  const arr = Array.isArray(headers) ? headers : [headers];
  const out: Cookie[] = [];
  for (const h of arr) {
    const c = parseSetCookieHeader(h);
    if (c) out.push(c);
  }
  return out;
}

function cookieMatches(c: Cookie, host: string, path: string): boolean {
  if (c.domain) {
    if (!host.endsWith(c.domain) && host !== c.domain) return false;
  }
  if (c.path && !path.startsWith(c.path)) return false;
  if (c.expires && c.expires.getTime() < Date.now()) return false;
  if (c.maxAge !== undefined && c.maxAge <= 0) return false;
  return true;
}

export class CookieJar {
  private cookies: Cookie[] = [];
  private _cookieHeaderCache: { key: string; value: string } | null = null;

  setFromResponse(host: string, path: string, setCookieHeaders: string | string[]) {
    this._cookieHeaderCache = null;
    const list = parseSetCookie(setCookieHeaders);
    for (const c of list) {
      if (!c.domain) c.domain = host;
      const idx = this.cookies.findIndex((x) => x.name === c.name && x.domain === c.domain && x.path === c.path);
      if (idx >= 0) this.cookies[idx] = c;
      else this.cookies.push(c);
    }
  }

  getCookieHeader(host: string, path: string): string {
    const key = `${host}|${path}`;
    if (this._cookieHeaderCache?.key === key) return this._cookieHeaderCache.value;
    const valid = this.cookies.filter((c) => cookieMatches(c, host, path));
    const value = valid.map((c) => `${encodeURIComponent(c.name)}=${encodeURIComponent(c.value)}`).join("; ");
    this._cookieHeaderCache = { key, value };
    return value;
  }

  /** Serialize cookies for persistence (e.g. JSON). */
  serialize(): Cookie[] {
    return this.cookies.map((c) => ({ ...c }));
  }

  /** Load cookies from a serialized array (e.g. from file). */
  loadCookies(cookies: Cookie[]): void {
    this._cookieHeaderCache = null;
    this.cookies = cookies.map((c) => ({ ...c }));
  }

  /** Clear all cookies (e.g. on logout). */
  clear(): void {
    this._cookieHeaderCache = null;
    this.cookies = [];
  }
}
