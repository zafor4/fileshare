import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { drive } from "./drive";
import {
  decrypt,
  encrypt,
  hashPassword,
  randomHex,
  signJwt,
  verifyJwt,
  verifyPassword,
} from "./crypto";

type Env = {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  JWT_SECRET: string;
  ENCRYPTION_KEY: string;
  JWT_EXPIRES_IN_DAYS?: string;
  MAX_UPLOAD_MB?: string;
};

type Visibility = "PRIVATE" | "PUBLIC";
type ItemType = "FILE" | "LINK" | "CREDENTIAL";

type UserRow = {
  id: string;
  email: string;
  passwordHash: string;
  name: string | null;
  createdAt: string;
  updatedAt: string;
};

type FolderRow = {
  id: string;
  name: string;
  visibility: Visibility;
  shareToken: string | null;
  parentId: string | null;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
};

type ItemRow = {
  id: string;
  type: ItemType;
  title: string;
  visibility: Visibility;
  shareToken: string | null;
  folderId: string | null;
  ownerId: string;
  url: string | null;
  fileName: string | null;
  filePath: string | null;
  mimeType: string | null;
  fileSize: number | null;
  username: string | null;
  secretEnc: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AppEnv = {
  Bindings: Env;
  Variables: { user: { id: string; email: string; name: string | null } };
};
type Ctx = Context<AppEnv>;
type Body = Record<string, unknown>;

const SAFE_ITEM = `id, type, title, visibility, shareToken, folderId, ownerId, url,
  fileName, mimeType, fileSize, username, notes, createdAt, updatedAt`;

const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const shareToken = () => randomHex(24);

function fail(status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string): never {
  throw new HTTPException(status, { message });
}

async function readBody(c: Ctx, allowed: string[]): Promise<Body> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    fail(400, "Invalid JSON body");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    fail(400, "Invalid JSON body");
  }
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) fail(400, `property ${key} should not exist`);
  }
  return body as Body;
}

function str(body: Body, key: string, min = 0): string {
  const v = body[key];
  if (typeof v !== "string") fail(400, `${key} must be a string`);
  if (v.length < min) fail(400, `${key} must be at least ${min} character(s)`);
  if (v.length > 20_000) fail(400, `${key} is too long`);
  return v;
}

function optStr(body: Body, key: string, min = 0): string | undefined {
  return body[key] === undefined || body[key] === null ? undefined : str(body, key, min);
}

function email(body: Body) {
  const v = str(body, "email", 3).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) fail(400, "email must be an email");
  return v;
}

function visibility(v: unknown): Visibility | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (v !== "PRIVATE" && v !== "PUBLIC") fail(400, "visibility must be PRIVATE or PUBLIC");
  return v;
}

function httpUrl(v: string) {
  let parsed: URL;
  try {
    parsed = new URL(v);
  } catch {
    fail(400, "url must be a valid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    fail(400, "url must start with http:// or https://");
  }
  return v;
}

function access(v: Visibility | undefined) {
  const vis = v ?? "PRIVATE";
  return { visibility: vis, shareToken: vis === "PUBLIC" ? shareToken() : null };
}

function accessUpdate(current: { shareToken: string | null }, next: Visibility | undefined) {
  if (next === "PUBLIC") {
    return { visibility: next, shareToken: current.shareToken ?? shareToken() };
  }
  if (next === "PRIVATE") return { visibility: next, shareToken: null };
  return {};
}

async function insert(db: D1Database, table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row);
  await db
    .prepare(
      `INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    )
    .bind(...keys.map((k) => row[k] ?? null))
    .run();
}

async function update(db: D1Database, table: string, id: string, data: Record<string, unknown>) {
  const entries = Object.entries({ ...data, updatedAt: now() }).filter(
    ([, v]) => v !== undefined,
  );
  await db
    .prepare(`UPDATE ${table} SET ${entries.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`)
    .bind(...entries.map(([, v]) => v), id)
    .run();
}

async function all<T>(db: D1Database, sql: string, ...args: unknown[]) {
  const res = await db.prepare(sql).bind(...args).all<T>();
  return res.results;
}

function one<T>(db: D1Database, sql: string, ...args: unknown[]) {
  return db.prepare(sql).bind(...args).first<T>();
}

async function ownedFolder(db: D1Database, ownerId: string, id: string) {
  const folder = await one<FolderRow>(
    db,
    "SELECT * FROM folders WHERE id = ? AND ownerId = ?",
    id,
    ownerId,
  );
  if (!folder) fail(403, "Folder not found");
  return folder;
}

async function ownedItem(db: D1Database, ownerId: string, id: string) {
  const item = await one<ItemRow>(
    db,
    "SELECT * FROM items WHERE id = ? AND ownerId = ?",
    id,
    ownerId,
  );
  if (!item) fail(404, "Item not found");
  return item;
}

async function safeItem(env: Env, item: ItemRow, reveal: boolean) {
  const { secretEnc, filePath: _filePath, ...rest } = item;
  return {
    ...rest,
    secret: reveal && secretEnc ? await decrypt(secretEnc, env.ENCRYPTION_KEY) : undefined,
    hasSecret: Boolean(secretEnc),
  };
}

async function publicItem(env: Env, item: ItemRow, reveal: boolean) {
  const { visibility: _v, folderId: _f, ownerId: _o, ...rest } = await safeItem(env, item, reveal);
  return rest;
}

const INLINE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
  "application/pdf",
]);

const EXT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
};

function inlineType(item: ItemRow) {
  const mime = (item.mimeType || "").toLowerCase().split(";")[0].trim();
  const ext = (item.fileName || "").toLowerCase().split(".").pop() || "";
  const candidate = mime && mime !== "application/octet-stream" ? mime : EXT_TYPES[ext] || "";
  if (INLINE_TYPES.has(candidate)) return candidate;
  if (/^(video|audio)\/[a-z0-9.+-]+$/.test(candidate)) return candidate;
  if (
    candidate.startsWith("text/") ||
    candidate === "application/json" ||
    candidate === "application/xml" ||
    candidate === "application/javascript" ||
    /^(txt|md|csv|json|xml|log|ts|tsx|js|jsx|css|html|py|rs|go)$/.test(ext)
  ) {
    return "text/plain; charset=utf-8";
  }
  return null;
}

async function serveFile(c: Ctx, item: ItemRow, mode: "view" | "download") {
  if (item.type !== "FILE" || !item.filePath) fail(404, "File not found");
  const rangeHeader = c.req.header("Range");
  let object: R2ObjectBody | null;
  try {
    object = await c.env.FILES.get(
      item.filePath,
      rangeHeader ? { range: c.req.raw.headers } : undefined,
    );
  } catch {
    return new Response(null, { status: 416 });
  }
  if (!object) fail(404, "File not found");

  const name = encodeURIComponent(item.fileName || "download").replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });

  const viewType = mode === "view" ? inlineType(item) : null;
  if (viewType) {
    headers.set("Content-Type", viewType);
    headers.set("Content-Disposition", `inline; filename*=UTF-8''${name}`);
    if (viewType !== "application/pdf") {
      headers.set(
        "Content-Security-Policy",
        "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
      );
    }
  } else {
    headers.set("Content-Type", "application/octet-stream");
    headers.set("Content-Disposition", `attachment; filename*=UTF-8''${name}`);
    headers.set("Content-Security-Policy", "sandbox");
  }

  if (rangeHeader && object.range) {
    const r = object.range as { offset?: number; length?: number; suffix?: number };
    const offset = r.suffix !== undefined ? object.size - r.suffix : (r.offset ?? 0);
    const length = r.suffix ?? r.length ?? object.size - offset;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

const api = new Hono<AppEnv>().basePath("/api");

api.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ statusCode: err.status, message: err.message }, err.status);
  }
  console.error(err);
  return c.json({ statusCode: 500, message: "Internal server error" }, 500);
});

api.notFound((c) => c.json({ statusCode: 404, message: "Not found" }, 404));

api.use("*", async (c, next) => {
  await next();
  if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
});

api.get("/health", (c) => c.json({ ok: true }));

// ---------- Auth ----------

async function session(c: Ctx, user: Pick<UserRow, "id" | "email" | "name">) {
  const days = Number(c.env.JWT_EXPIRES_IN_DAYS) || 7;
  return {
    user: { id: user.id, email: user.email, name: user.name },
    accessToken: await signJwt({ sub: user.id, email: user.email }, c.env.JWT_SECRET, days),
  };
}

api.get("/auth/status", async (c) => {
  const existing = await one(c.env.DB, "SELECT id FROM users LIMIT 1");
  return c.json({ registrationOpen: !existing });
});

api.post("/auth/register", async (c) => {
  const body = await readBody(c, ["email", "password", "name"]);
  const addr = email(body);
  const password = str(body, "password", 8);
  const name = str(body, "name", 1);
  if (password.length > 256) fail(400, "password is too long");

  if (await one(c.env.DB, "SELECT id FROM users LIMIT 1")) {
    fail(403, "Registration is closed. This vault already has an owner.");
  }

  const id = newId();
  const ts = now();
  const result = await c.env.DB.prepare(
    `INSERT INTO users (id, email, passwordHash, name, createdAt, updatedAt)
     SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
  )
    .bind(id, addr, await hashPassword(password), name, ts, ts)
    .run();
  if (!result.meta.changes) fail(403, "Registration is closed. This vault already has an owner.");
  return c.json(await session(c, { id, email: addr, name }), 201);
});

api.post("/auth/login", async (c) => {
  const body = await readBody(c, ["email", "password"]);
  const addr = email(body);
  const password = str(body, "password", 1);
  if (password.length > 256) fail(401, "Invalid credentials");

  const db = c.env.DB;
  const key = c.req.header("CF-Connecting-IP") || "local";
  const t = Date.now();
  const attempt = await one<{ count: number; resetAt: number }>(
    db,
    "SELECT count, resetAt FROM login_attempts WHERE key = ?",
    key,
  );
  if (attempt && attempt.resetAt > t && attempt.count >= 10) {
    fail(429, "Too many login attempts. Try again in a few minutes.");
  }

  const user = await one<UserRow>(db, "SELECT * FROM users WHERE email = ?", addr);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    await db
      .prepare(
        `INSERT INTO login_attempts (key, count, resetAt) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN resetAt > ? THEN count + 1 ELSE 1 END,
           resetAt = CASE WHEN resetAt > ? THEN resetAt ELSE excluded.resetAt END`,
      )
      .bind(key, t + 15 * 60_000, t, t)
      .run();
    fail(401, "Invalid credentials");
  }
  await db.prepare("DELETE FROM login_attempts WHERE key = ? OR resetAt <= ?").bind(key, t).run();
  return c.json(await session(c, user), 201);
});

async function requireAuth(c: Ctx, next: () => Promise<void>) {
  const header = c.req.header("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const payload = token ? await verifyJwt(token, c.env.JWT_SECRET) : null;
  if (!payload) fail(401, "Unauthorized");
  const user = await one<{ id: string; email: string; name: string | null }>(
    c.env.DB,
    "SELECT id, email, name FROM users WHERE id = ?",
    payload.sub,
  );
  if (!user) fail(401, "Unauthorized");
  c.set("user", user);
  await next();
}

api.get("/auth/me", requireAuth, async (c) => {
  const user = await one(
    c.env.DB,
    "SELECT id, email, name, createdAt FROM users WHERE id = ?",
    c.get("user").id,
  );
  return c.json(user);
});

// ---------- Folders ----------

api.use("/drive/*", requireAuth);
api.route("/drive", drive);
api.use("/folders", requireAuth);
api.use("/folders/*", requireAuth);

api.get("/folders", async (c) => {
  const rows = await all<FolderRow & { itemCount: number; childCount: number }>(
    c.env.DB,
    `SELECT f.*,
       (SELECT COUNT(*) FROM items i WHERE i.folderId = f.id) AS itemCount,
       (SELECT COUNT(*) FROM folders ch WHERE ch.parentId = f.id) AS childCount
     FROM folders f WHERE f.ownerId = ? ORDER BY f.name ASC`,
    c.get("user").id,
  );
  return c.json(
    rows.map(({ itemCount, childCount, ...f }) => ({
      ...f,
      _count: { items: itemCount, children: childCount },
    })),
  );
});

api.get("/folders/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  const folder = await one<FolderRow>(
    db,
    "SELECT * FROM folders WHERE id = ? AND ownerId = ?",
    id,
    c.get("user").id,
  );
  if (!folder) fail(404, "Folder not found");
  const [items, children] = await Promise.all([
    all(db, `SELECT ${SAFE_ITEM} FROM items WHERE folderId = ? ORDER BY updatedAt DESC`, id),
    all(db, "SELECT * FROM folders WHERE parentId = ? ORDER BY name ASC", id),
  ]);
  return c.json({ ...folder, items, children });
});

api.post("/folders", async (c) => {
  const db = c.env.DB;
  const ownerId = c.get("user").id;
  const body = await readBody(c, ["name", "parentId", "visibility"]);
  const parentId = optStr(body, "parentId") || null;
  if (parentId) await ownedFolder(db, ownerId, parentId);
  const ts = now();
  const folder: FolderRow = {
    id: newId(),
    name: str(body, "name", 1),
    ...access(visibility(body.visibility)),
    parentId,
    ownerId,
    createdAt: ts,
    updatedAt: ts,
  };
  await insert(db, "folders", folder);
  return c.json(folder, 201);
});

api.patch("/folders/:id", async (c) => {
  const db = c.env.DB;
  const ownerId = c.get("user").id;
  const id = c.req.param("id");
  const body = await readBody(c, ["name", "parentId", "visibility"]);
  const current = await ownedFolder(db, ownerId, id);

  let parentId: string | null | undefined;
  if (body.parentId === null) parentId = null;
  else if (body.parentId !== undefined) {
    parentId = str(body, "parentId", 1);
    let cursor: FolderRow | null = await ownedFolder(db, ownerId, parentId);
    while (cursor) {
      if (cursor.id === id) fail(400, "A folder cannot be moved inside itself");
      cursor = cursor.parentId ? await ownedFolder(db, ownerId, cursor.parentId) : null;
    }
  }

  await update(db, "folders", id, {
    name: optStr(body, "name", 1),
    parentId,
    ...accessUpdate(current, visibility(body.visibility)),
  });
  return c.json(await ownedFolder(db, ownerId, id));
});

api.delete("/folders/:id", async (c) => {
  const db = c.env.DB;
  const id = c.req.param("id");
  await ownedFolder(db, c.get("user").id, id);
  await db.prepare("DELETE FROM folders WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

// ---------- Items ----------

api.use("/items", requireAuth);
api.use("/items/*", requireAuth);

async function createItem(
  c: Ctx,
  type: ItemType,
  fields: Partial<ItemRow> & { title: string },
  vis: Visibility | undefined,
) {
  const db = c.env.DB;
  const ownerId = c.get("user").id;
  const folderId = fields.folderId || null;
  if (folderId) await ownedFolder(db, ownerId, folderId);
  const ts = now();
  const id = newId();
  await insert(db, "items", {
    ...fields,
    id,
    type,
    folderId,
    ownerId,
    ...access(vis),
    createdAt: ts,
    updatedAt: ts,
  });
  return c.json(await one(db, `SELECT ${SAFE_ITEM} FROM items WHERE id = ?`, id), 201);
}

api.get("/items", async (c) => {
  const folderId = c.req.query("folderId");
  const type = c.req.query("type");
  const where = ["ownerId = ?"];
  const args: unknown[] = [c.get("user").id];
  if (folderId === "root") where.push("folderId IS NULL");
  else if (folderId) {
    where.push("folderId = ?");
    args.push(folderId);
  }
  if (type) {
    if (!["FILE", "LINK", "CREDENTIAL"].includes(type)) fail(400, "Invalid type");
    where.push("type = ?");
    args.push(type);
  }
  return c.json(
    await all(
      c.env.DB,
      `SELECT ${SAFE_ITEM} FROM items WHERE ${where.join(" AND ")} ORDER BY updatedAt DESC`,
      ...args,
    ),
  );
});

api.post("/items/links", async (c) => {
  const body = await readBody(c, ["title", "url", "folderId", "visibility", "notes"]);
  return createItem(
    c,
    "LINK",
    {
      title: str(body, "title", 1),
      url: httpUrl(str(body, "url", 1)),
      folderId: optStr(body, "folderId"),
      notes: optStr(body, "notes"),
    },
    visibility(body.visibility),
  );
});

api.post("/items/credentials", async (c) => {
  const body = await readBody(c, ["title", "username", "secret", "notes", "folderId", "visibility"]);
  return createItem(
    c,
    "CREDENTIAL",
    {
      title: str(body, "title", 1),
      username: optStr(body, "username"),
      secretEnc: await encrypt(str(body, "secret", 1), c.env.ENCRYPTION_KEY),
      folderId: optStr(body, "folderId"),
      notes: optStr(body, "notes"),
    },
    visibility(body.visibility),
  );
});

api.post("/items/files", async (c) => {
  const maxBytes = (Number(c.env.MAX_UPLOAD_MB) || 50) * 1024 * 1024;
  const length = Number(c.req.header("Content-Length") || 0);
  if (length > maxBytes + 1024 * 1024) fail(413, "File too large");

  let form: FormData;
  try {
    form = await c.req.raw.formData();
  } catch {
    fail(400, "Invalid upload");
  }
  const file = form.get("file");
  if (!file || typeof file === "string") fail(400, "File is required");
  if (file.size > maxBytes) fail(413, "File too large");

  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v ? v : undefined;
  };
  const folderId = field("folderId");
  const vis = visibility(field("visibility"));
  if (folderId) await ownedFolder(c.env.DB, c.get("user").id, folderId);

  const key = `uploads/${randomHex(16)}`;
  const mimeType = file.type || "application/octet-stream";
  await c.env.FILES.put(key, file.stream(), { httpMetadata: { contentType: mimeType } });
  try {
    return await createItem(
      c,
      "FILE",
      {
        title: field("title")?.trim() || file.name || "Untitled",
        fileName: file.name || "file",
        filePath: key,
        mimeType,
        fileSize: file.size,
        folderId,
        notes: field("notes"),
      },
      vis,
    );
  } catch (err) {
    await c.env.FILES.delete(key);
    throw err;
  }
});

api.get("/items/:id", async (c) => {
  const item = await ownedItem(c.env.DB, c.get("user").id, c.req.param("id"));
  const reveal = c.req.query("reveal");
  return c.json(await safeItem(c.env, item, reveal === "1" || reveal === "true"));
});

api.get("/items/:id/view", async (c) =>
  serveFile(c, await ownedItem(c.env.DB, c.get("user").id, c.req.param("id")), "view"),
);

api.get("/items/:id/download", async (c) =>
  serveFile(c, await ownedItem(c.env.DB, c.get("user").id, c.req.param("id")), "download"),
);

api.patch("/items/:id", async (c) => {
  const db = c.env.DB;
  const ownerId = c.get("user").id;
  const id = c.req.param("id");
  const body = await readBody(c, [
    "title",
    "folderId",
    "visibility",
    "url",
    "username",
    "secret",
    "notes",
  ]);
  const item = await ownedItem(db, ownerId, id);

  let folderId: string | null | undefined;
  if (body.folderId === null) folderId = null;
  else if (body.folderId !== undefined) {
    folderId = str(body, "folderId", 1);
    await ownedFolder(db, ownerId, folderId);
  }

  const url = optStr(body, "url");
  const secret = optStr(body, "secret");
  if (secret && item.type !== "CREDENTIAL") fail(400, "Secret only for credentials");

  await update(db, "items", id, {
    title: optStr(body, "title", 1),
    folderId,
    notes: optStr(body, "notes"),
    url: url ? httpUrl(url) : undefined,
    username: optStr(body, "username"),
    secretEnc: secret ? await encrypt(secret, c.env.ENCRYPTION_KEY) : undefined,
    ...accessUpdate(item, visibility(body.visibility)),
  });
  return c.json(await safeItem(c.env, await ownedItem(db, ownerId, id), false));
});

api.delete("/items/:id", async (c) => {
  const db = c.env.DB;
  const item = await ownedItem(db, c.get("user").id, c.req.param("id"));
  await db.prepare("DELETE FROM items WHERE id = ?").bind(item.id).run();
  if (item.type === "FILE" && item.filePath) await c.env.FILES.delete(item.filePath);
  return c.json({ ok: true });
});

// ---------- Public sharing ----------

api.get("/share/public", async (c) => {
  const db = c.env.DB;
  const [folders, items] = await Promise.all([
    all(
      db,
      `SELECT f.id, f.name, f.shareToken, f.updatedAt,
         (SELECT COUNT(*) FROM items i WHERE i.folderId = f.id AND i.visibility = 'PUBLIC') AS itemCount,
         (SELECT COUNT(*) FROM folders ch WHERE ch.parentId = f.id AND ch.visibility = 'PUBLIC') AS childCount
       FROM folders f
       WHERE f.visibility = 'PUBLIC' AND f.shareToken IS NOT NULL
       ORDER BY f.updatedAt DESC`,
    ),
    all(
      db,
      `SELECT i.id, i.type, i.title, i.shareToken, i.url, i.fileName, i.mimeType,
         i.fileSize, i.notes, i.updatedAt, f.name AS folderName
       FROM items i
       LEFT JOIN folders f ON f.id = i.folderId AND f.visibility = 'PUBLIC'
       WHERE i.visibility = 'PUBLIC' AND i.shareToken IS NOT NULL
       ORDER BY i.updatedAt DESC`,
    ),
  ]);
  return c.json({ folders, items });
});

api.get("/share/folders/:token", async (c) => {
  const db = c.env.DB;
  const folder = await one<FolderRow>(
    db,
    "SELECT * FROM folders WHERE shareToken = ? AND visibility = 'PUBLIC'",
    c.req.param("token"),
  );
  if (!folder) fail(404, "Shared folder not found");
  const [items, children] = await Promise.all([
    all<ItemRow>(
      db,
      "SELECT * FROM items WHERE folderId = ? AND visibility = 'PUBLIC' ORDER BY updatedAt DESC",
      folder.id,
    ),
    all(
      db,
      "SELECT id, name, shareToken FROM folders WHERE parentId = ? AND visibility = 'PUBLIC' ORDER BY name ASC",
      folder.id,
    ),
  ]);
  return c.json({
    kind: "folder",
    id: folder.id,
    name: folder.name,
    children,
    items: await Promise.all(items.map((i) => publicItem(c.env, i, false))),
  });
});

async function sharedItem(db: D1Database, token: string) {
  const item = await one<ItemRow>(
    db,
    "SELECT * FROM items WHERE shareToken = ? AND visibility = 'PUBLIC'",
    token,
  );
  if (!item) fail(404, "Shared item not found");
  return item;
}

api.get("/share/items/:token", async (c) => {
  const item = await sharedItem(c.env.DB, c.req.param("token"));
  return c.json({ kind: "item", ...(await publicItem(c.env, item, item.type === "CREDENTIAL")) });
});

api.get("/share/items/:token/view", async (c) =>
  serveFile(c, await sharedItem(c.env.DB, c.req.param("token")), "view"),
);

api.get("/share/items/:token/download", async (c) =>
  serveFile(c, await sharedItem(c.env.DB, c.req.param("token")), "download"),
);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return api.fetch(request, env, ctx);
    }

    // Static export has one shell page per share kind; the token is read client-side.
    const share = url.pathname.match(/^\/share\/(folder|item)\/[^/]+\/?$/);
    if (share) {
      url.pathname = `/share/${share[1]}`;
      return env.ASSETS.fetch(new Request(url, request));
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
