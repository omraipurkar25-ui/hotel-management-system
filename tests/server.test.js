import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("../server.js", import.meta.url));

function waitForServer(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error("Server did not start in time.")), 5000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timeout);
        resolve(match[0]);
      }
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      if (!output.includes("Staywise is running")) {
        clearTimeout(timeout);
        reject(new Error(`Server exited before starting (code ${code}).`));
      }
    });
  });
}

test("server limits public files and sets browser security headers", async (t) => {
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
  });

  const baseUrl = await waitForServer(child);
  const homeResponse = await fetch(`${baseUrl}/`);
  assert.equal(homeResponse.status, 200);
  assert.equal(homeResponse.headers.get("x-content-type-options"), "nosniff");
  assert.equal(homeResponse.headers.get("x-frame-options"), "DENY");
  assert.equal(homeResponse.headers.get("referrer-policy"), "no-referrer");
  assert.match(homeResponse.headers.get("content-security-policy"), /script-src 'self'/);
  assert.doesNotMatch(await homeResponse.text(), /fonts\.googleapis\.com/);

  for (const path of ["/README.md", "/package.json", "/server.js", "/.git/config", "/.data/accounts.json", "/tests/store.test.js", "/%2e%2e%2fserver.js"]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 404, `${path} should not be publicly served`);
  }

  const postResponse = await fetch(baseUrl, { method: "POST" });
  assert.equal(postResponse.status, 405);
});

test("manager signup and login use hashed passwords and protected sessions", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "staywise-auth-test-"));
  const authStorePath = join(directory, "accounts.json");
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: "0", AUTH_STORE_PATH: authStorePath, TRUST_PROXY: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await rm(directory, { recursive: true, force: true });
  });

  const baseUrl = await waitForServer(child);
  const initialSession = await fetch(`${baseUrl}/api/auth/session`).then((response) => response.json());
  assert.equal(initialSession.hasAccounts, false);
  assert.equal(initialSession.user, null);

  const signupPayload = {
    name: "Test Manager",
    email: "Manager@Example.invalid",
    password: "correct-horse-battery-staple",
  };
  const signupHeaders = {
    Origin: "https://staywise.example",
    "Content-Type": "application/json",
    "X-Forwarded-Proto": "https",
    "X-Forwarded-Host": "staywise.example",
  };
  const rejectedOrigin = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signupPayload),
  });
  assert.equal(rejectedOrigin.status, 403);

  const weakPassword = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: signupHeaders,
    body: JSON.stringify({ ...signupPayload, password: "short" }),
  });
  assert.equal(weakPassword.status, 400);

  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: signupHeaders,
    body: JSON.stringify(signupPayload),
  });
  assert.equal(signupResponse.status, 200);
  assert.deepEqual(await signupResponse.json(), {
    user: { name: "Test Manager", email: "manager@example.invalid" },
  });
  const setCookie = signupResponse.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Secure/);
  const cookie = setCookie.split(";")[0];

  const accountStore = await readFile(authStorePath, "utf8");
  assert.equal(accountStore.includes(signupPayload.password), false);
  const storedUser = JSON.parse(accountStore).users[0];
  assert.equal(storedUser.email, "manager@example.invalid");
  assert.equal(storedUser.passwordHash.length, 128);

  const signedIn = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: cookie } }).then((response) => response.json());
  assert.deepEqual(signedIn.user, { name: "Test Manager", email: "manager@example.invalid" });

  const wrongPassword = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: signupHeaders,
    body: JSON.stringify({ email: signupPayload.email, password: "wrong-password-value" }),
  });
  assert.equal(wrongPassword.status, 401);

  const duplicateAccount = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: signupHeaders,
    body: JSON.stringify(signupPayload),
  });
  assert.equal(duplicateAccount.status, 409);

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { ...signupHeaders, Cookie: cookie },
  });
  assert.equal(logout.status, 200);
  const signedOut = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: cookie } }).then((response) => response.json());
  assert.equal(signedOut.user, null);

  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: signupHeaders,
    body: JSON.stringify({ email: signupPayload.email, password: signupPayload.password }),
  });
  assert.equal(loginResponse.status, 200);
});

test("manager signup accepts the configured public frontend origin", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "staywise-auth-test-"));
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      PORT: "0",
      AUTH_STORE_PATH: join(directory, "accounts.json"),
      TRUST_PROXY: "true",
      PUBLIC_ORIGINS: "https://staywise-hotel-management-omraipurkar25.netlify.app",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await rm(directory, { recursive: true, force: true });
  });

  const baseUrl = await waitForServer(child);
  const rejectedOrigin = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: {
      Origin: "https://another-site.netlify.app",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "Untrusted Manager",
      email: "untrusted@example.invalid",
      password: "correct-horse-battery-staple",
    }),
  });
  assert.equal(rejectedOrigin.status, 403);

  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: {
      Origin: "https://staywise-hotel-management-omraipurkar25.netlify.app",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "Netlify Manager",
      email: "netlify@example.invalid",
      password: "correct-horse-battery-staple",
    }),
  });
  assert.equal(signupResponse.status, 200);
});
