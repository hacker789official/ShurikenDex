import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const DEFAULT_APP_URL = "http://127.0.0.1:4173";
const DEFAULT_INBUCKET_URL = "http://127.0.0.1:54324";
const REQUEST_TIMEOUT_MS = 5_000;
const MAIL_TIMEOUT_MS = 45_000;
const UI_TIMEOUT_MS = 30_000;

function requiredEnv(name, fallback) {
  const value = process.env[name] || fallback;
  if (!value || !value.trim()) throw new Error(`Set ${name} before running this local E2E test.`);
  return value.trim();
}

function localUrl(raw, name) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be a valid loopback URL; refusing to use a remote service.`);
  }
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error(`${name} must point to localhost or 127.0.0.1; remote projects are never used by this test.`);
  }
  if (url.username || url.password) throw new Error(`${name} must not include credentials in its URL.`);
  return url;
}

function readConfig() {
  const supabaseUrl = localUrl(requiredEnv("SUPABASE_URL"), "SUPABASE_URL");
  const appUrl = localUrl(requiredEnv("APP_URL", DEFAULT_APP_URL), "APP_URL");
  const inbucketUrl = localUrl(requiredEnv("INBUCKET_URL", DEFAULT_INBUCKET_URL), "INBUCKET_URL");
  const anonKey = requiredEnv("SUPABASE_ANON_KEY");
  const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  return { supabaseUrl, appUrl, inbucketUrl, anonKey, serviceRoleKey };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function jsonOrNull(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function checkLocalServices(config) {
  let appResponse;
  try {
    appResponse = await fetchWithTimeout(config.appUrl);
  } catch {
    throw new Error(`The local app did not respond at ${config.appUrl}. Start it locally (for example, on port 4173) and retry.`);
  }
  if (!appResponse.ok) {
    throw new Error(`The local app at ${config.appUrl} returned HTTP ${appResponse.status}; start the app server and retry.`);
  }

  let authResponse;
  try {
    authResponse = await fetchWithTimeout(new URL("/auth/v1/health", config.supabaseUrl));
  } catch {
    throw new Error(`Local Supabase Auth did not respond at ${config.supabaseUrl}. Start the local Supabase stack with the Supabase CLI and retry.`);
  }
  if (!authResponse.ok) {
    throw new Error(`Local Supabase Auth returned HTTP ${authResponse.status}. Check that the local stack is running and healthy.`);
  }

  let functionResponse;
  try {
    functionResponse = await fetchWithTimeout(new URL("/functions/v1/multiplayer", config.supabaseUrl), {
      method: "POST",
      headers: {
        apikey: config.anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "list_players" }),
    });
  } catch {
    throw new Error(`The local multiplayer Edge Function did not respond at ${config.supabaseUrl}. Start it with ` +
      "`supabase functions serve multiplayer --no-verify-jwt` and retry.");
  }
  if (!functionResponse.ok) {
    throw new Error(`The local multiplayer Edge Function returned HTTP ${functionResponse.status}. ` +
      "Ensure migrations are applied and run `supabase functions serve multiplayer --no-verify-jwt`.");
  }
}

async function createLocalUser(config, email) {
  let response;
  try {
    response = await fetchWithTimeout(new URL("/auth/v1/admin/users", config.supabaseUrl), {
      method: "POST",
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        password: `${randomUUID()}-Aa9!`,
        email_confirm: true,
        user_metadata: { source: "local-online-presence-e2e" },
      }),
    });
  } catch {
    throw new Error("Could not reach the local Supabase Auth admin API to provision a test user. Check the local stack and service-role key.");
  }
  const data = await jsonOrNull(response);
  const userId = data?.user?.id || data?.id;
  if (!response.ok || typeof userId !== "string") {
    throw new Error(`Local Supabase Auth could not provision a test user (HTTP ${response.status}). ` +
      "Check SUPABASE_SERVICE_ROLE_KEY and ensure the local database/migrations are ready.");
  }
  return { id: userId, handle: `player_${userId.replaceAll("-", "").slice(0, 8)}` };
}

async function deleteLocalUser(config, userId) {
  try {
    const response = await fetchWithTimeout(new URL(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, config.supabaseUrl), {
      method: "DELETE",
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
      },
    });
    return response.ok;
  } catch {
    return false;
  }
}

function responseMessages(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.messages)) return value.messages;
  if (value && Array.isArray(value.mail)) return value.mail;
  return value && typeof value === "object" ? [value] : [];
}

async function getInbucketJson(url) {
  try {
    const response = await fetchWithTimeout(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    return await jsonOrNull(response);
  } catch {
    return null;
  }
}

function collectStrings(value, found = [], depth = 0) {
  if (depth > 6 || value == null) return found;
  if (typeof value === "string") {
    found.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, found, depth + 1);
  } else if (typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (/^(text|html|body|content|data|messages?|payload)$/i.test(key)) {
        collectStrings(child, found, depth + 1);
      } else if (typeof child === "object" && child !== null) {
        collectStrings(child, found, depth + 1);
      }
    }
  }
  return found;
}

function extractLocalMagicLink(message, expectedOrigin) {
  const text = collectStrings(message).join("\n")
    .replaceAll("&amp;", "&")
    .replaceAll("&#x3D;", "=")
    .replaceAll("&#61;", "=");
  const candidates = text.match(/https?:[^\s"'<>]+/g) || [];
  for (const candidate of candidates) {
    let link;
    try {
      link = new URL(candidate.replace(/[),.;]+$/, ""));
    } catch {
      continue;
    }
    if (link.origin !== expectedOrigin) continue;
    if (!link.pathname.includes("/auth/v1/verify")) continue;
    if (!link.searchParams.has("token") && !link.searchParams.has("token_hash")) continue;
    return link.href;
  }
  return null;
}

async function inbucketMagicLink(config, email) {
  const deadline = Date.now() + MAIL_TIMEOUT_MS;
  const mailboxNames = [...new Set([email.split("@")[0], email])];
  const apiRoot = new URL("/api/v1/mailbox/", config.inbucketUrl);
  const expectedOrigin = config.supabaseUrl.origin;
  let sawInbucket = false;

  while (Date.now() < deadline) {
    for (const mailbox of mailboxNames) {
      const encodedMailbox = encodeURIComponent(mailbox);
      const listUrl = new URL(encodedMailbox, apiRoot);
      const listed = await getInbucketJson(listUrl);
      if (listed !== null) sawInbucket = true;
      for (const summary of responseMessages(listed)) {
        const summaryLink = extractLocalMagicLink(summary, expectedOrigin);
        if (summaryLink) return summaryLink;
        const messageId = summary?.id || summary?.messageId || summary?.message_id;
        if (typeof messageId !== "string" || !messageId) continue;
        const detailUrl = new URL(`${encodedMailbox}/${encodeURIComponent(messageId)}`, apiRoot);
        const detail = await getInbucketJson(detailUrl);
        if (detail !== null) sawInbucket = true;
        const link = extractLocalMagicLink(detail, expectedOrigin);
        if (link) return link;
      }
    }
    await sleep(400);
  }

  if (!sawInbucket) {
    throw new Error(`Could not reach the Inbucket API at ${config.inbucketUrl}. Start local Supabase/Inbucket or set INBUCKET_URL to its loopback URL.`);
  }
  throw new Error("No local Supabase magic link arrived in Inbucket before timeout. Check local SMTP/Auth mail settings and the configured Inbucket endpoint.");
}

async function provisionAndRequestLink(page, config, email) {
  await page.goto(config.appUrl.href, { waitUntil: "domcontentloaded" });
  await page.locator("#online-open-button").click({ timeout: UI_TIMEOUT_MS });
  await page.locator("#online-panel").waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
  await page.locator("#online-email").fill(email);
  await page.locator("#online-login-button").click();
  try {
    await page.waitForFunction(() => {
      const status = document.querySelector("#online-status");
      return status?.textContent?.includes("Check your email") === true;
    }, null, { timeout: UI_TIMEOUT_MS });
  } catch {
    throw new Error("The app did not confirm that it sent a passwordless sign-in email. Check the local app, Supabase client configuration, and Auth logs.");
  }
  return inbucketMagicLink(config, email);
}

async function openMagicLink(page, magicLink) {
  try {
    await page.goto(magicLink, { waitUntil: "domcontentloaded", timeout: UI_TIMEOUT_MS });
  } catch {
    throw new Error("Could not open the local magic link. Check local Auth redirect URLs and Supabase service availability.");
  }
}

async function readSessionIdentity(page) {
  return page.evaluate(() => {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.endsWith("-auth-token")) continue;
      try {
        const stored = JSON.parse(localStorage.getItem(key));
        const token = stored?.access_token;
        const userId = stored?.user?.id;
        if (typeof token !== "string" || typeof userId !== "string") continue;
        const payloadPart = token.split(".")[1];
        if (!payloadPart) continue;
        const normalized = payloadPart.replace(/-/g, "+").replace(/_/g, "/");
        const payload = JSON.parse(atob(normalized));
        if (typeof payload.session_id === "string") {
          return { userId, sessionId: payload.session_id };
        }
      } catch {
        // Ignore unrelated or temporarily incomplete local-storage entries.
      }
    }
    return null;
  });
}

async function waitForSignedIn(page, email, userId) {
  try {
    await page.waitForFunction(({ expectedEmail }) => {
      const authenticated = document.querySelector("#online-authenticated");
      const displayedEmail = document.querySelector("#online-user-email");
      return authenticated && !authenticated.hidden && displayedEmail?.textContent?.trim() === expectedEmail;
    }, { expectedEmail: email }, { timeout: UI_TIMEOUT_MS });
  } catch {
    throw new Error("The requesting browser context did not complete its local passwordless sign-in. Check Auth redirect configuration.");
  }
  const identity = await readSessionIdentity(page);
  assert.ok(identity, "The local Supabase session did not expose a session identity in browser storage.");
  assert.equal(identity.userId, userId, "The magic link authenticated a different local test account.");
  assert.ok(identity.sessionId, "The authenticated session is missing its session ID.");
  return identity;
}

async function waitForCard(page, handle, shouldExist, requireOnline = false) {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  let lastRefreshError = null;
  while (Date.now() < deadline) {
    const refreshButton = page.locator("#online-refresh-button");
    try {
      if (await refreshButton.isEnabled()) await refreshButton.click();
      await sleep(1000);
      const cards = page.locator("#online-players .online-card").filter({ hasText: `@${handle}` });
      const count = await cards.count();
      if (shouldExist && count > 0) {
        if (!requireOnline || (await cards.first().getByText("Online now", { exact: true }).count()) > 0) return cards.first();
      } else if (count === 0) {
        const emptyMessage = (await page.locator("#online-players .online-empty").textContent().catch(() => "")) || "";
        if (emptyMessage.includes("Could not load")) throw new Error("The local player directory request failed.");
        if (!emptyMessage.includes("Loading public players")) {
          if (!shouldExist) return null;
        }
      }
    } catch (error) {
      lastRefreshError = error;
    }
  }
  if (lastRefreshError) {
    throw new Error("Could not refresh the public player directory. Check the local multiplayer Edge Function and online panel.");
  }
  if (shouldExist && requireOnline) {
    throw new Error(`Expected public profile @${handle} to be listed with an “Online now” indicator, but it did not appear. Check visibility, presence heartbeat, and local Edge Function services.`);
  }
  if (shouldExist) throw new Error(`Expected public profile @${handle} to appear in the local directory, but it did not.`);
  throw new Error(`Private profile @${handle} remained visible in the public directory after refresh.`);
}

async function waitForLastSeen(page, handle) {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const refreshButton = page.locator("#online-refresh-button");
    if (await refreshButton.isEnabled()) await refreshButton.click();
    await sleep(1000);
    const card = page.locator("#online-players .online-player-card").filter({ hasText: `@${handle}` }).first();
    if (await card.count()) {
      const label = await card.locator(".online-presence").textContent();
      if (label?.trim().startsWith("Last seen")) return card;
    }
  }
  throw new Error(`Expected @${handle} to remain listed with a last-seen label after its tab left, but it did not.`);
}

test("local passwordless sessions expose online public profiles and hide private profiles", async () => {
  const config = readConfig();
  await checkLocalServices(config);

  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    throw new Error("Playwright is not installed in this environment. Run this standalone spec where the Playwright package and Chromium browser are available; no project dependency is added by this test.");
  }

  const suffix = randomUUID().replaceAll("-", "");
  const emailA = `shurikendex-e2e-a-${suffix}@example.test`;
  const emailB = `shurikendex-e2e-b-${suffix}@example.test`;
  const users = [];
  const contexts = [];
  let browser;
  let testFailure;

  try {
    browser = await chromium.launch({ headless: true });
    const contextOptions = {
      viewport: { width: 1365, height: 1000 },
      serviceWorkers: "block",
    };
    const contextA = await browser.newContext(contextOptions);
    const contextB = await browser.newContext(contextOptions);
    contexts.push(contextA, contextB);

    for (const context of contexts) {
      await context.addInitScript(({ url, key }) => {
        window.SHURIKENDEX_SUPABASE_URL = url;
        window.SHURIKENDEX_SUPABASE_PUBLISHABLE_KEY = key;
      }, { url: config.supabaseUrl.href.replace(/\/$/, ""), key: config.anonKey });
    }

    const userA = await createLocalUser(config, emailA);
    users.push(userA.id);
    const userB = await createLocalUser(config, emailB);
    users.push(userB.id);

    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const linkA = await provisionAndRequestLink(pageA, config, emailA);
    const linkB = await provisionAndRequestLink(pageB, config, emailB);

    await openMagicLink(pageA, linkA);
    const sessionA = await waitForSignedIn(pageA, emailA, userA.id);
    await openMagicLink(pageB, linkB);
    const sessionB = await waitForSignedIn(pageB, emailB, userB.id);
    assert.notEqual(sessionA.userId, sessionB.userId, "The isolated contexts must authenticate different test users.");
    if (sessionA.sessionId === sessionB.sessionId) {
      throw new Error("The isolated browser contexts unexpectedly share the same Supabase session.");
    }

    await waitForCard(pageA, userB.handle, false);
    await waitForCard(pageB, userA.handle, false);

    const publicToggle = pageA.locator("#online-profile-public");
    await publicToggle.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
    await publicToggle.check();
    await pageB.locator("#online-profile-public").waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
    await pageB.locator("#online-profile-public").check();
    await waitForCard(pageB, userA.handle, true, true);
    await waitForCard(pageA, userB.handle, true, true);

    await pageA.locator("#online-close-button").click();
    await waitForLastSeen(pageB, userA.handle);
    await pageA.locator("#online-open-button").click();
    await waitForCard(pageB, userA.handle, true, true);

    await publicToggle.uncheck();
    await waitForCard(pageB, userA.handle, false);
  } catch (error) {
    testFailure = error;
    throw error;
  } finally {
    for (const context of contexts) {
      try {
        await context.close();
      } catch {
        // Continue cleanup for the other isolated context.
      }
    }
    if (browser) {
      try {
        await browser.close();
      } catch {
        // Browser shutdown should not prevent local test-user deletion.
      }
    }
    const cleanupResults = await Promise.all(users.map(id => deleteLocalUser(config, id)));
    if (!testFailure && cleanupResults.some(ok => !ok)) {
      throw new Error("The test completed, but a local Supabase test user could not be deleted. Remove the uniquely named local test users with the Auth admin API.");
    }
  }
});
