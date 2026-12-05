import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export const DEFAULT_FETCH_TIMEOUT_MS = 6000;
export const DEFAULT_MAX_RESPONSE_BYTES = 512 * 1024; // 512 KB cap
export const DEFAULT_MAX_REDIRECTS = 3;

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type UrlValidationResult =
  | { ok: true; url: URL; addresses: string[] }
  | {
      ok: false;
      code: "INVALID_URL" | "SSRF_BLOCKED" | "DNS_FAILED";
      reason: string;
    };

export type SafeFetchResult =
  | {
      ok: true;
      text: string;
      finalUrl: string;
      bytesRead: number;
    }
  | {
      ok: false;
      code:
        | "INVALID_URL"
        | "SSRF_BLOCKED"
        | "FETCH_BLOCKED"
        | "TIMEOUT"
        | "TOO_LARGE"
        | "FETCH_ERROR";
      reason: string;
    };

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".home.arpa",
  ".corp",
  ".lan",
];

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value * 256) + octet;
  }
  return value >>> 0;
}

function inCidr4(ipInt: number, base: string, prefixLen: number): boolean {
  const baseInt = parseIpv4ToInt(base);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

const BLOCKED_IPV4_CIDRS: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8],       // "This" network / unspecified
  ["10.0.0.0", 8],      // RFC 1918 private
  ["100.64.0.0", 10],   // RFC 6598 CGNAT / shared address space
  ["127.0.0.0", 8],     // Loopback
  ["169.254.0.0", 16],  // Link-local & cloud metadata (169.254.169.254)
  ["172.16.0.0", 12],   // RFC 1918 private
  ["192.0.0.0", 24],    // IETF protocol assignments
  ["192.0.2.0", 24],    // TEST-NET-1
  ["192.168.0.0", 16],  // RFC 1918 private
  ["198.18.0.0", 15],   // Benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24],  // TEST-NET-3
  ["224.0.0.0", 4],     // Multicast
  ["240.0.0.0", 4],     // Reserved / future use (includes 255.255.255.255)
];

function expandIpv6Groups(rawIp: string): number[] | null {
  const withoutZone = rawIp.split("%")[0].toLowerCase();
  // Handle embedded IPv4 suffix (e.g., ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1)
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4ToInt(normalized.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;

  const full = [
    ...left,
    ...(halves.length === 2 ? Array(missing).fill("0") : []),
    ...right,
  ];
  if (full.length !== 8) return null;

  const groups: number[] = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups;
}

/**
 * Returns true if an IPv4 or IPv6 address is loopback, link-local, private, CGNAT,
 * cloud metadata, unspecified, multicast, or reserved.
 */
export function isBlockedIp(rawAddress: string): boolean {
  const cleaned = rawAddress.trim().replace(/^\[|\]$/g, "");
  const v4Int = parseIpv4ToInt(cleaned);
  if (v4Int !== null) {
    return BLOCKED_IPV4_CIDRS.some(([base, prefix]) => inCidr4(v4Int, base, prefix));
  }

  const v6 = expandIpv6Groups(cleaned);
  if (v6) {
    const isAllZero = v6.every((g) => g === 0);
    if (isAllZero) return true; // ::/128 unspecified

    const isLoopback = v6.slice(0, 7).every((g) => g === 0) && v6[7] === 1;
    if (isLoopback) return true; // ::1/128

    // IPv4-mapped IPv6 (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d)
    if (v6.slice(0, 5).every((g) => g === 0) && (v6[5] === 0xffff || v6[5] === 0)) {
      const embeddedV4 = ((v6[6] << 16) | v6[7]) >>> 0;
      return BLOCKED_IPV4_CIDRS.some(([base, prefix]) => inCidr4(embeddedV4, base, prefix));
    }

    // NAT64 well-known prefix 64:ff9b::/96
    if (v6[0] === 0x0064 && v6[1] === 0xff9b && v6.slice(2, 6).every((g) => g === 0)) {
      const embeddedV4 = ((v6[6] << 16) | v6[7]) >>> 0;
      return BLOCKED_IPV4_CIDRS.some(([base, prefix]) => inCidr4(embeddedV4, base, prefix));
    }

    // Unique local (fc00::/7)
    if ((v6[0] & 0xfe00) === 0xfc00) return true;
    // Link-local (fe80::/10)
    if ((v6[0] & 0xffc0) === 0xfe80) return true;
    // Site-local deprecated (fec0::/10)
    if ((v6[0] & 0xffc0) === 0xfec0) return true;
    // Multicast (ff00::/8)
    if ((v6[0] & 0xff00) === 0xff00) return true;
    // Documentation (2001:db8::/32)
    if (v6[0] === 0x2001 && v6[1] === 0x0db8) return true;

    return false;
  }

  // Unparseable address fails closed
  return true;
}

function isBlockedHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) return true;
  // Block single-label hosts without dots (intranet hosts like "http://redis" or "http://metadata")
  const unbracketed = host.replace(/^\[|\]$/g, "");
  if (isIP(unbracketed) !== 0) {
    return isBlockedIp(unbracketed);
  }
  if (!host.includes(".")) return true;
  // Block octal / hex / integer IP obfuscations (e.g. 0x7f000001, 2130706433, 0177.0.0.1)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  if (/^0\d+\./.test(host)) return true;
  return false;
}

const defaultLookup: DnsLookupFn = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Validates that a URL uses HTTP(S), has no embedded credentials, does not target a blocked
 * hostname/IP literal, and resolves exclusively to public, routable IP addresses.
 */
export async function validatePublicUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultLookup,
): Promise<UrlValidationResult> {
  const trimmed = rawUrl.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, code: "INVALID_URL", reason: "Invalid URL format." };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return {
      ok: false,
      code: "SSRF_BLOCKED",
      reason: "Only http:// and https:// URLs are permitted.",
    };
  }

  if (url.username || url.password) {
    return {
      ok: false,
      code: "SSRF_BLOCKED",
      reason: "URLs with embedded credentials are blocked.",
    };
  }

  const host = url.hostname.toLowerCase();
  const unbracketed = host.replace(/^\[|\]$/g, "");

  if (isBlockedHostname(host)) {
    return {
      ok: false,
      code: "SSRF_BLOCKED",
      reason: "Requests to localhost, loopback, link-local, or private/internal networks are blocked.",
    };
  }

  if (isIP(unbracketed) !== 0) {
    if (isBlockedIp(unbracketed)) {
      return {
        ok: false,
        code: "SSRF_BLOCKED",
        reason: "Requests to loopback, link-local, or private IP ranges are blocked.",
      };
    }
    return { ok: true, url, addresses: [unbracketed] };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(host);
  } catch {
    return {
      ok: false,
      code: "DNS_FAILED",
      reason: "Hostname could not be resolved.",
    };
  }

  if (!records || records.length === 0) {
    return {
      ok: false,
      code: "DNS_FAILED",
      reason: "Hostname returned no DNS records.",
    };
  }

  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      return {
        ok: false,
        code: "SSRF_BLOCKED",
        reason: "Resolved IP address falls inside a blocked private, loopback, or link-local range.",
      };
    }
  }

  return { ok: true, url, addresses: records.map((r) => r.address) };
}

/**
 * Strips scripts, styles, and HTML tags in memory and decodes common HTML entities.
 */
export function htmlToPlainText(raw: string): string {
  const withoutBlocks = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  const withLineBreaks = withoutBlocks
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|br|header|footer)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, " ");

  return withLineBreaks
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : " ";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  lookupFn?: DnsLookupFn;
  fetchFn?: FetchLike;
}

/**
 * Fetches a public web page safely in memory with SSRF protection on every hop,
 * strict timeout, and strict response byte cap. Zero disk writes.
 */
export async function safeFetchPublicText(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const lookupFn = options.lookupFn ?? defaultLookup;
  const fetchFn = options.fetchFn ?? fetch;

  let currentUrl = rawUrl.trim();
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validatePublicUrl(currentUrl, lookupFn);
    if (!check.ok) {
      return {
        ok: false,
        code: check.code === "DNS_FAILED" ? "FETCH_ERROR" : check.code,
        reason: check.reason,
      };
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return { ok: false, code: "TIMEOUT", reason: "Target URL fetch timed out." };
    }

    let res: Response;
    try {
      res = await fetchFn(check.url.toString(), {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(remaining),
        headers: {
          "User-Agent": "ATS-Resume-Builder-TargetAnalyzer/1.0",
          Accept: "text/html, text/plain, application/json;q=0.9, */*;q=0.1",
        },
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        return { ok: false, code: "TIMEOUT", reason: "Target URL fetch timed out." };
      }
      return {
        ok: false,
        code: "FETCH_ERROR",
        reason: "Could not reach the target URL; falling back to pasted text.",
      };
    }

    // Handle HTTP 3xx redirects by re-validating every hop against SSRF rules
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return {
          ok: false,
          code: "FETCH_ERROR",
          reason: "Redirect missing Location header.",
        };
      }
      if (hop === maxRedirects) {
        return {
          ok: false,
          code: "FETCH_ERROR",
          reason: "Too many redirects while fetching target URL.",
        };
      }
      try {
        currentUrl = new URL(location, check.url).toString();
      } catch {
        return { ok: false, code: "INVALID_URL", reason: "Invalid redirect target URL." };
      }
      continue;
    }

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      return {
        ok: false,
        code: "FETCH_BLOCKED",
        reason: `Target site blocked automated access (HTTP ${res.status}); using pasted text instead.`,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        code: "FETCH_ERROR",
        reason: `Target URL returned HTTP ${res.status}; using pasted text instead.`,
      };
    }

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (
      contentType &&
      !/text\/|application\/(?:json|xhtml\+xml|ld\+json|xml)/.test(contentType)
    ) {
      return {
        ok: false,
        code: "FETCH_ERROR",
        reason: "Target URL returned non-text content; paste the text directly instead.",
      };
    }

    // Stream response strictly up to maxBytes in memory
    const reader = res.body?.getReader();
    if (!reader) {
      return { ok: true, text: "", finalUrl: check.url.toString(), bytesRead: 0 };
    }

    const chunks: Uint8Array[] = [];
    let bytesRead = 0;
    try {
      while (true) {
        if (Date.now() > deadline) {
          await reader.cancel();
          return { ok: false, code: "TIMEOUT", reason: "Target URL fetch timed out while reading body." };
        }
        const { value, done } = await reader.read();
        if (done) break;
        bytesRead += value.byteLength;
        if (bytesRead > maxBytes) {
          await reader.cancel();
          return {
            ok: false,
            code: "TOO_LARGE",
            reason: `Target page exceeded the ${Math.round(maxBytes / 1024)} KB response cap.`,
          };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(bytesRead);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(merged);
    const text = contentType.includes("text/plain") ? decoded.trim() : htmlToPlainText(decoded);

    return {
      ok: true,
      text,
      finalUrl: check.url.toString(),
      bytesRead,
    };
  }

  return { ok: false, code: "FETCH_ERROR", reason: "Too many redirects." };
}
