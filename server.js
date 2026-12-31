import { createServer } from "node:http";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
const trustProxy = process.env.TRUST_PROXY === "true";
const authStorePath = resolve(process.env.AUTH_STORE_PATH || join(root, ".data", "accounts.json"));
const defaultPublicOrigin = "https://staywise-hotel-management-omraipurkar25.netlify.app";
const publicOrigins = new Set((process.env.PUBLIC_ORIGINS || defaultPublicOrigin).split(",").map((origin) => origin.trim()).filter(Boolean));
const sessionDurationMs = 8 * 60 * 60 * 1000;
const passwordHashLength = 64;
const scrypt = promisify(scryptCallback);
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};
const publicFiles = new Set(["index.html", "styles.css", "src/app.js", "src/store.js"]);
const sessions = new Map();
const authAttempts = new Map();
const securityHeaders = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
let usersCache;
let accountWrites = Promise.resolve();

function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    ...securityHeaders,
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function users() {
  if (usersCache) return usersCache;
  try {
    const parsed = JSON.parse(await readFile(authStorePath, "utf8"));
    if (!Array.isArray(parsed.users)) throw new Error("Account store has an invalid shape.");
    usersCache = parsed.users;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    usersCache = [];
  }
  return usersCache;
}

async function saveUsers(records) {
  await mkdir(dirname(authStorePath), { recursive: true });
  const temporaryPath = `${authStorePath}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await writeFile(temporaryPath, JSON.stringify({ users: records }), { mode: 0o600 });
    await rename(temporaryPath, authStorePath);
    usersCache = records;
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

function serializeAccountWrite(task) {
  const result = accountWrites.then(task);
  accountWrites = result.catch(() => {});
  return result;
}

function requestUsesHttps(request) {
  if (request.socket.encrypted) return true;
  if (!trustProxy) return false;
  return request.headers["x-forwarded-proto"]?.split(",")[0].trim() === "https";
}

function sessionCookie(token, maxAge, request) {
  const secure = requestUsesHttps(request) ? "; Secure" : "";
  return `staywise_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function readSessionToken(request) {
  const cookies = (request.headers.cookie || "").split(";");
  const session = cookies.map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith("staywise_session="));
  return session ? session.slice("staywise_session=".length) : "";
}

function currentUser(request, records) {
  const token = readSessionToken(request);
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  const user = records.find((record) => record.email === session.email);
  return user ? { name: user.name, email: user.email } : null;
}

function originIsSame(request) {
  const origin = request.headers.origin;
  const forwardedProtocol = trustProxy ? request.headers["x-forwarded-proto"]?.split(",")[0].trim() : "";
  const forwardedHost = trustProxy ? request.headers["x-forwarded-host"]?.split(",")[0].trim() : "";
  const protocol = forwardedProtocol || (request.socket.encrypted ? "https" : "http");
  const requestHost = forwardedHost || request.headers.host;
  if (!origin || !requestHost || !["http", "https"].includes(protocol)) return false;
  try {
    const requestOrigin = new URL(origin).origin;
    return requestOrigin === `${protocol}://${requestHost}` || publicOrigins.has(requestOrigin);
  } catch {
    return false;
  }
}

function withinRateLimit(request) {
  const key = request.socket.remoteAddress || "unknown";
  const now = Date.now();
  const attempt = authAttempts.get(key);
  if (!attempt || attempt.resetAt <= now) {
    authAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (attempt.count >= 15) return false;
  attempt.count += 1;
  return true;
}

async function readJson(request) {
  let size = 0;
  let tooLarge = false;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8192) tooLarge = true;
    else chunks.push(chunk);
  }
  if (tooLarge) throw httpError(413, "Request is too large.");
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("JSON body must be an object.");
    return body;
  } catch {
    throw httpError(400, "Enter valid form details.");
  }
}

function createSession(user, request, response) {
  for (const [token, session] of sessions) {
    if (session.expiresAt <= Date.now()) sessions.delete(token);
  }
  const token = randomBytes(32).toString("base64url");
  sessions.set(token, { email: user.email, expiresAt: Date.now() + sessionDurationMs });
  json(response, 200, { user: { name: user.name, email: user.email } }, {
    "Set-Cookie": sessionCookie(token, Math.floor(sessionDurationMs / 1000), request),
  });
}

async function handleAuth(request, response, pathname) {
  if (request.method === "GET" && pathname === "/api/auth/session") {
    const records = await users();
    json(response, 200, { user: currentUser(request, records), hasAccounts: records.length > 0 });
    return;
  }
  if (!["/api/auth/signup", "/api/auth/login", "/api/auth/logout"].includes(pathname)) {
    json(response, 404, { error: "Not found." });
    return;
  }
  if (request.method !== "POST") {
    json(response, 405, { error: "Method not allowed." }, { Allow: "POST" });
    return;
  }
  if (!originIsSame(request)) {
    json(response, 403, { error: "Request origin could not be verified." });
    return;
  }
  if (pathname === "/api/auth/logout") {
    sessions.delete(readSessionToken(request));
    json(response, 200, { ok: true }, { "Set-Cookie": sessionCookie("", 0, request) });
    return;
  }
  if (!withinRateLimit(request)) {
    json(response, 429, { error: "Too many sign-in attempts. Try again in 15 minutes." });
    return;
  }
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    json(response, 415, { error: "Use a JSON request body." });
    return;
  }

  try {
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (pathname === "/api/auth/signup") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 80) throw httpError(400, "Enter a name no longer than 80 characters.");
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        throw httpError(400, "Enter a valid email address.");
      }
      if (password.length < 12 || password.length > 128) {
        throw httpError(400, "Use a password between 12 and 128 characters.");
      }
      const user = await serializeAccountWrite(async () => {
        const records = await users();
        if (records.some((record) => record.email === email)) {
          throw httpError(409, "An account with this email already exists.");
        }
        const salt = randomBytes(16);
        const passwordHash = await scrypt(password, salt, passwordHashLength);
        const createdUser = { name, email, salt: salt.toString("hex"), passwordHash: passwordHash.toString("hex") };
        await saveUsers([...records, createdUser]);
        return createdUser;
      });
      createSession(user, request, response);
      return;
    }

    if (!email || !password || password.length > 128) throw httpError(400, "Enter your email and password.");
    const records = await users();
    const user = records.find((record) => record.email === email);
    if (!user) {
      await scrypt(password, Buffer.alloc(16), passwordHashLength);
      throw httpError(401, "Email or password is incorrect.");
    }
    const actualHash = await scrypt(password, Buffer.from(user.salt, "hex"), passwordHashLength);
    const savedHash = Buffer.from(user.passwordHash, "hex");
    if (savedHash.length !== actualHash.length || !timingSafeEqual(savedHash, actualHash)) {
      throw httpError(401, "Email or password is incorrect.");
    }
    createSession(user, request, response);
  } catch (error) {
    if (error.status) {
      json(response, error.status, { error: error.message });
      return;
    }
    console.error("Authentication request failed:", error);
    json(response, 500, { error: "Unable to process this request right now." });
  }
}

const server = createServer(async (request, response) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  } catch {
    response.writeHead(400, securityHeaders).end("Bad request");
    return;
  }

  if (pathname.startsWith("/api/auth/")) {
    try {
      await handleAuth(request, response, pathname);
    } catch (error) {
      console.error("Authentication service failed:", error);
      json(response, 500, { error: "Unable to process this request right now." });
    }
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { ...securityHeaders, Allow: "GET, HEAD" }).end("Method not allowed");
    return;
  }

  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const relativePath = requestedPath.replace(/^[/\\]+/, "");
  if (!publicFiles.has(relativePath)) {
    response.writeHead(404, securityHeaders).end("Not found");
    return;
  }
  const filePath = resolve(join(root, relativePath));

  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      response.writeHead(404, securityHeaders).end("Not found");
      return;
    }
    const body = request.method === "HEAD" ? null : await readFile(filePath);
    response.writeHead(200, {
      ...securityHeaders,
      "Content-Type": contentTypes[extname(filePath)] || "application/octet-stream",
      "Content-Length": info.size,
      "Cache-Control": "no-cache",
    });
    response.end(body);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      response.writeHead(404, securityHeaders).end("Not found");
      return;
    }
    console.error("Failed to serve request:", error);
    response.writeHead(500, securityHeaders).end("Internal server error");
  }
});

server.listen(port, host, () => {
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  console.log(`Staywise is running at http://${displayHost}:${server.address().port}`);
});
