// Run with Node 24 and npx tsx --test tests/drive.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../worker/index";
import { signJwt } from "../worker/crypto";

test("Google Drive authorization, listing, isolation and revocation", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of ["0001_init", "0002_drive"])
    db.exec(readFileSync("worker/migrations/" + file + ".sql", "utf8"));
  for (const id of ["a", "b"])
    db.prepare(
      "INSERT INTO users(id,email,passwordHash,createdAt,updatedAt) VALUES(?,?, 'test','now','now')",
    ).run(id, id + "@example.com");
  const env = {
    DB: {
      prepare(sql: string) {
        const q = db.prepare(sql);
        return {
          bind(...values: string[]) {
            return {
              first: () => q.get(...values),
              all: () => ({ results: q.all(...values) }),
              run: () => ({ meta: q.run(...values) }),
            };
          },
        };
      },
    },
    JWT_SECRET: "mock".repeat(10),
    ENCRYPTION_KEY: "ab".repeat(32),
    GOOGLE_CLIENT_ID: "mock",
    GOOGLE_CLIENT_SECRET: "mock",
    GOOGLE_REDIRECT_URI: "https://localhost/drives",
  };
  let cookie = "";
  let refreshed = false,
    revoked = false;
  const folder = {
    id: "folder1",
    name: "Demo",
    mimeType: "application/vnd.google-apps.folder",
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    if (u.pathname === "/token") {
      refreshed = String(init.body).includes("grant_type=refresh_token");
      return Response.json({
        access_token: "access123",
        refresh_token: "refresh123",
        expires_in: refreshed ? 3600 : 1,
        scope: "https://www.googleapis.com/auth/drive.metadata.readonly",
      });
    }
    if (u.pathname === "/revoke") {
      revoked = true;
      return new Response();
    }
    if (u.pathname.endsWith("/about"))
      return Response.json({ user: { emailAddress: "drive@example.com" } });
    if (u.pathname.endsWith("/files/folder1")) return Response.json(folder);
    if (u.pathname.endsWith("/files")) {
      assert.equal(
        new Headers(init.headers).get("X-Goog-Drive-Resource-Keys"),
        "folder1/key1",
      );
      assert.match(u.searchParams.get("q")!, /folder1/);
      return Response.json({ files: [{ id: "one", name: "Invoice.pdf" }] });
    }
    throw new Error("Unexpected Google API request");
  });
  async function call(
    route: string,
    method = "GET",
    body?: object,
    id = "a",
    expected = 200,
  ) {
    const auth = id
      ? "Bearer " +
        (await signJwt(
          { sub: id, email: id + "@example.com" },
          env.JWT_SECRET,
          1,
        ))
      : "";
    const req = new Request("https://localhost/api/drive/" + route, {
      method,
      headers: {
        Authorization: auth,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const res = await worker.fetch(req, env as never, {} as never);
    const data = await res.json();
    assert.equal(res.status, expected, JSON.stringify(data));
    if (res.headers.has("set-cookie"))
      cookie = res.headers.get("set-cookie")!.split(";")[0];
    return data as Record<string, any>;
  }
  await call("status", "GET", undefined, "", 401);
  const { url } = await call("connect", "POST");
  const state = new URL(url).searchParams.get("state");
  await call("exchange", "POST", { state: "invalid", code: "demo" }, "a", 403);
  await call("exchange", "POST", { state, code: "demo" }, "b", 403);
  await call("exchange", "POST", { state, code: "demo" });
  assert.doesNotMatch(
    JSON.stringify(db.prepare("SELECT * FROM drive_accounts").all()),
    /refresh123|access123/,
  );
  assert.equal((await call("files?id=folder1&key=key1")).files.length, 1);
  assert.ok(refreshed);
  await call("pins", "POST", { id: "folder1", key: "key1" });
  assert.equal((await call("status")).pins.length, 1);
  assert.equal((await call("status", "GET", undefined, "b")).pins.length, 0);
  await call("account", "DELETE");
  assert.ok(revoked);
  assert.equal((await call("status")).pins.length, 0);
  await call("files", "GET", undefined, "a", 404);
});
