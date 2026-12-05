// OPS.LOG.1 — credential redaction for application logs.
//
// Every log line written through the Fastify/pino logger passes through
// `sanitizeLogArgs` (pino `hooks.logMethod`), and request URLs go through the
// `req` serializer. Credentials are replaced by fixed markers; diagnostics
// (request ids, routes, status codes, response times, error codes) are kept.

export const REDACTED = "[redacted]";

/** Query-string parameter names whose values are never logged. */
const SENSITIVE_QUERY_PARAMS = new Set(
  [
    "licensekey", "license_key", "license-key", "key", "apikey", "api_key",
    "token", "access_token", "refresh_token", "id_token", "accesstoken",
    "grant", "granttoken", "jwt", "code", "password", "pass", "pin",
    "secret", "client_secret", "signature", "sig", "otp",
  ],
);

/** Object property names whose values are never logged (case-insensitive). */
const SENSITIVE_KEYS = new Set(
  [
    "licensekey", "license_key", "x-license-key", "key", "apikey", "api_key",
    "token", "accesstoken", "access_token", "refreshtoken", "refresh_token",
    "idtoken", "id_token", "granttoken", "grant", "jwt", "bearertoken",
    "authorization", "cookie", "set-cookie", "password", "newpassword",
    "currentpassword", "oldpassword", "passwordhash", "pass", "passwd", "pin",
    "newpin", "pinhash", "secret", "clientsecret", "client_secret", "jwt_secret",
    "admin_jwt_secret", "otp", "resetlink", "reseturl", "verificationlink",
    "database_url", "databaseurl", "connectionstring",
  ],
);

const JWT_RE = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
// scheme://user:password@host  →  scheme://user:[redacted]@host
const URL_USERINFO_RE = /\b([a-z][a-z0-9+.-]*:\/\/[^:/\s@]+:)[^@\s/]+@/gi;
// Upper-case dash-grouped keys (CSTY-ABCD-EFGH-JKLM and legacy variants).
// Case-sensitive on purpose: lower-case UUIDs and ids are not touched.
const LICENSE_KEY_RE = /\b[A-Z0-9]{3,6}(?:-[A-Z0-9]{1,10}){3,5}\b/g;
const QUERY_PARAM_RE = /([?&;])([^=&#\s"'?;]+)=([^&#\s"';]*)/g;

function redactQueryParams(text: string): string {
  return text.replace(QUERY_PARAM_RE, (match, sep: string, name: string) => {
    let decoded = name;
    try {
      decoded = decodeURIComponent(name);
    } catch {
      /* keep raw name */
    }
    return SENSITIVE_QUERY_PARAMS.has(decoded.toLowerCase())
      ? `${sep}${name}=${REDACTED}`
      : match;
  });
}

/** Redacts credentials embedded in free text (messages, URLs, stacks). */
export function sanitizeText(text: string): string {
  if (!text) return text;
  let out = text;
  if (out.includes("=")) out = redactQueryParams(out);
  out = out.replace(JWT_RE, "[redacted-jwt]");
  out = out.replace(BEARER_RE, `$1${REDACTED}`);
  out = out.replace(URL_USERINFO_RE, `$1${REDACTED}@`);
  out = out.replace(LICENSE_KEY_RE, "[redacted-license-key]");
  return out;
}

/** Path + sanitized query string, for the request serializer. */
export function sanitizeUrl(url: string | undefined): string | undefined {
  if (typeof url !== "string") return url;
  return sanitizeText(url);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const MAX_DEPTH = 8;

function sanitizeError(err: Error, depth: number, seen: WeakSet<object>) {
  const out: Record<string, unknown> = {
    type: err.name || err.constructor?.name || "Error",
    message: sanitizeText(String(err.message ?? "")),
  };
  if (err.stack) out.stack = sanitizeText(err.stack);
  for (const k of Object.keys(err)) {
    if (k === "message" || k === "stack") continue;
    out[k] = sanitizeEntry(k, (err as unknown as Record<string, unknown>)[k], depth + 1, seen);
  }
  const cause = (err as { cause?: unknown }).cause;
  if (cause !== undefined && !("cause" in out)) {
    out.cause = sanitizeValue(cause, depth + 1, seen);
  }
  return out;
}

function sanitizeEntry(key: string, value: unknown, depth: number, seen: WeakSet<object>) {
  if (SENSITIVE_KEYS.has(key.toLowerCase()) && value !== null && value !== undefined && value !== "") {
    return REDACTED;
  }
  return sanitizeValue(value, depth, seen);
}

/**
 * Deep-sanitizes plain objects, arrays, errors and strings. Other class
 * instances (FastifyRequest/FastifyReply passed as `req`/`res`) are left to the
 * pino serializers, which never include headers or bodies.
 */
export function sanitizeValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > MAX_DEPTH) return "[truncated]";
  if (seen.has(value)) return "[circular]";

  if (value instanceof Error) {
    seen.add(value);
    return sanitizeError(value, depth, seen);
  }
  if (Array.isArray(value)) {
    seen.add(value);
    return value.map((v) => sanitizeValue(v, depth + 1, seen));
  }
  if (!isPlainObject(value)) return value;

  seen.add(value);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = sanitizeEntry(k, v, depth + 1, seen);
  }
  return out;
}

/** pino `hooks.logMethod` argument transform. */
export function sanitizeLogArgs(args: unknown[]): unknown[] {
  // Keep pino's `log.error(err)` shape: the error under `err`, its message as msg.
  if (args[0] instanceof Error) {
    const [err, ...rest] = args as [Error, ...unknown[]];
    const merged = { err: sanitizeValue(err) };
    return rest.length > 0
      ? [merged, ...rest.map((arg) => sanitizeValue(arg))]
      : [merged, sanitizeText(String(err.message ?? ""))];
  }
  return args.map((arg) => sanitizeValue(arg));
}

type SerializableRequest = {
  id?: unknown;
  method?: string;
  url?: string;
  hostname?: string;
  host?: string;
  ip?: string;
  routeOptions?: { url?: string };
  socket?: { remoteAddress?: string; remotePort?: number };
};

/**
 * Fastify/pino logger options: request ids, method, sanitized URL, route
 * pattern, remote address; never headers, cookies or bodies.
 */
export function buildSecureLoggerOptions(base: Record<string, unknown> = {}) {
  return {
    ...base,
    serializers: {
      req(request: SerializableRequest) {
        return {
          method: request.method,
          url: sanitizeUrl(request.url),
          route: request.routeOptions?.url,
          host: request.host ?? request.hostname,
          remoteAddress: request.ip ?? request.socket?.remoteAddress,
          remotePort: request.socket?.remotePort,
        };
      },
      res(reply: { statusCode?: number }) {
        return { statusCode: reply.statusCode };
      },
    },
    hooks: {
      logMethod(
        this: unknown,
        inputArgs: unknown[],
        method: (...args: unknown[]) => void,
      ) {
        return method.apply(this, sanitizeLogArgs(inputArgs));
      },
    },
  };
}
