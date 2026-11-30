/**
 * Integration tests for the same-origin Next.js API proxy.
 *
 * Run against a locally-running frontend (port 3000) + backend (port 8000):
 *   node frontend/tests/test-proxy.cjs
 *
 * Tests:
 *   1. POST /api/backend/demo/login  → 200, sets yukti_demo_session cookie
 *   2. GET  /api/backend/auth/me     → 200, is_demo: true  (uses session cookie)
 *   3. POST /api/backend/auth/logout → 200 (clears cookie)
 *   4. GET  /api/backend/auth/me     → 401 after logout
 *   5. GET  /api/backend/health      → 200 (unauthenticated call through proxy)
 */

"use strict";

const BASE = process.env.FRONTEND_URL || "http://localhost:3000";

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ ${message}`);
    failed++;
  }
}

/**
 * Minimal cookie-jar: extracts Set-Cookie values and re-sends them as Cookie.
 */
function extractSetCookies(headers) {
  const raw = headers.getSetCookie
    ? headers.getSetCookie()           // Node 18+
    : (headers.get("set-cookie") || "").split(/,(?=[^ ])/).filter(Boolean);
  return raw.map((c) => c.split(";")[0]).join("; ");
}

async function run() {
  console.log(`\nProxy integration tests → ${BASE}\n`);

  /* ── Test 5: health check (no auth needed) ───────────────────────────── */
  console.log("Test 5: GET /api/backend/health (unauthenticated)");
  {
    const r = await fetch(`${BASE}/api/backend/health`);
    assert(r.ok, `status 200 (got ${r.status})`);
    const body = await r.json().catch(() => ({}));
    assert(typeof body.status === "string", `body has .status field`);
  }

  /* ── Test 1: demo login ──────────────────────────────────────────────── */
  console.log("\nTest 1: POST /api/backend/demo/login");
  let cookieHeader = "";
  {
    const r = await fetch(`${BASE}/api/backend/demo/login`, {
      method: "POST",
      redirect: "manual",
    });
    assert(r.ok, `status 200 (got ${r.status})`);

    cookieHeader = extractSetCookies(r.headers);
    const hasSession = cookieHeader.includes("yukti_demo_session");
    assert(hasSession, `yukti_demo_session cookie set (got: ${cookieHeader || "(none)"})`);

    const body = await r.json().catch(() => ({}));
    assert(body.ok === true, `body.ok === true`);
  }

  /* ── Test 2: auth/me with session cookie ─────────────────────────────── */
  console.log("\nTest 2: GET /api/backend/auth/me (authenticated via cookie)");
  {
    const r = await fetch(`${BASE}/api/backend/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert(r.ok, `status 200 (got ${r.status})`);
    const body = await r.json().catch(() => ({}));
    assert(body.is_demo === true, `is_demo: true (got ${JSON.stringify(body)})`);
  }

  /* ── Test 3: logout ──────────────────────────────────────────────────── */
  console.log("\nTest 3: POST /api/backend/auth/logout");
  {
    const r = await fetch(`${BASE}/api/backend/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    assert(r.ok, `status 200 (got ${r.status})`);
    const body = await r.json().catch(() => ({}));
    assert(body.ok === true, `body.ok === true`);

    // Update cookie jar — logout clears the session cookie
    const newCookies = extractSetCookies(r.headers);
    if (newCookies) cookieHeader = newCookies;
  }

  /* ── Test 4: auth/me after logout should be 401 ─────────────────────── */
  console.log("\nTest 4: GET /api/backend/auth/me (after logout → expect 401)");
  {
    const r = await fetch(`${BASE}/api/backend/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert(r.status === 401, `status 401 (got ${r.status})`);
  }

  /* ── Summary ─────────────────────────────────────────────────────────── */
  console.log(`\n${"─".repeat(50)}`);
  console.log(`Result: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error("Test runner error:", err);
  process.exit(1);
});
