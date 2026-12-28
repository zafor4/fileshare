import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { getSignedCookie, setSignedCookie, deleteCookie } from "hono/cookie";
import { decrypt, encrypt, randomHex } from "./crypto";
import type { AppEnv } from "./index";

export const drive = new Hono<AppEnv>();
type C = Context<AppEnv>;
const scope = "https://www.googleapis.com/auth/drive.metadata.readonly";
const folderType = "application/vnd.google-apps.folder";
const cookie = "drive_flow";
const path = "/api/drive";
const owner = (c: C) => c.get("user").id;
const valid = /^[A-Za-z0-9_-]{1,256}$/;
type Tokens = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
};
type Session = { access: string; refresh: string; expires: number };
type FileInfo = {
  id: string;
  name: string;
  mimeType: string;
  resourceKey?: string;
  trashed?: boolean;
  driveId?: string;
};

function stop(
  message: string,
  status: 400 | 403 | 404 | 409 | 429 | 502 = 400,
): never {
  throw new HTTPException(status, { message });
}

function config(c: C) {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = c.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI)
    stop("Google Drive is not configured on this server.");
  return {
    client_id: GOOGLE_CLIENT_ID,
    client_secret: GOOGLE_CLIENT_SECRET,
    redirect_uri: GOOGLE_REDIRECT_URI,
  };
}

async function google(url: string, init: RequestInit) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(15000) }).catch(() =>
    stop("Could not reach Google. Try again.", 502),
  );
}

async function grant(c: C, fields: Record<string, string>) {
  const res = await google("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ ...config(c), ...fields }),
  });
  if (!res.ok)
    stop(
      "Google authorization failed or expired. Reconnect your account.",
      403,
    );
  const data = await res.json<Tokens>();
  if (
    !data.access_token ||
    ((!fields.refresh_token || data.scope) &&
      !data.scope?.split(" ").includes(scope))
  )
    stop("Allow read-only access to Drive metadata to continue.", 403);
  return data;
}

async function read<T>(
  token: string,
  route: string,
  params: Record<string, string>,
  key?: string,
) {
  const headers = new Headers({ Authorization: "Bearer " + token });
  if (key) headers.set("X-Goog-Drive-Resource-Keys", key);
  const res = await google(
    "https://www.googleapis.com/drive/v3/" +
      route +
      "?" +
      new URLSearchParams(params),
    { headers },
  );
  if (res.status === 401)
    stop("Google access expired. Reconnect your account.", 403);
  if (res.status === 429)
    stop("Google request limit reached. Try again later.", 429);
  if (res.status === 403 || res.status === 404)
    stop("Check the folder link and your Google account’s access.", 403);
  if (!res.ok) stop("Drive could not load this view. Try refreshing.", 502);
  return res.json<T>();
}

async function account(c: C) {
  const row = await c.env.DB.prepare(
    "SELECT credentials FROM drive_accounts WHERE owner=?",
  )
    .bind(owner(c))
    .first<{ credentials: string }>();
  if (!row) stop("Connect a Google account first.", 404);
  const session: Session = JSON.parse(
    await decrypt(row.credentials, c.env.ENCRYPTION_KEY),
  );
  return { session, previous: row.credentials };
}

async function access(c: C) {
  const { session, previous } = await account(c);
  if (session.expires > Date.now() + 60000) return session.access;
  const data = await grant(c, {
    grant_type: "refresh_token",
    refresh_token: session.refresh,
  });
  const next = {
    access: data.access_token,
    refresh: data.refresh_token || session.refresh,
    expires: Date.now() + data.expires_in * 1000,
  };
  await c.env.DB.prepare(
    "UPDATE drive_accounts SET credentials=? WHERE owner=? AND credentials=?",
  )
    .bind(
      await encrypt(JSON.stringify(next), c.env.ENCRYPTION_KEY),
      owner(c),
      previous,
    )
    .run();
  return next.access;
}

drive.get("/status", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT email FROM drive_accounts WHERE owner=?",
  )
    .bind(owner(c))
    .first<{ email: string }>();
  const pins = await c.env.DB.prepare(
    "SELECT id,name,resourceKey FROM drive_pins WHERE owner=? ORDER BY name COLLATE NOCASE",
  )
    .bind(owner(c))
    .all();
  return c.json({
    configured: !!(
      c.env.GOOGLE_CLIENT_ID &&
      c.env.GOOGLE_CLIENT_SECRET &&
      c.env.GOOGLE_REDIRECT_URI
    ),
    email: row?.email ?? null,
    pins: pins.results,
  });
});

drive.post("/connect", async (c) => {
  const { client_id, redirect_uri } = config(c);
  const state = randomHex(32);
  const verifier = randomHex(32);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  await setSignedCookie(
    c,
    cookie,
    JSON.stringify({
      state,
      verifier,
      owner: owner(c),
      expires: Date.now() + 600000,
    }),
    c.env.JWT_SECRET,
    {
      httpOnly: true,
      secure: redirect_uri.startsWith("https:"),
      sameSite: "Lax",
      path,
      maxAge: 600,
    },
  );
  const params = new URLSearchParams({
    client_id,
    redirect_uri,
    scope,
    state,
    response_type: "code",
    access_type: "offline",
    prompt: "consent select_account",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return c.json({
    url: "https://accounts.google.com/o/oauth2/v2/auth?" + params,
  });
});

drive.post("/exchange", async (c) => {
  const raw = await getSignedCookie(c, c.env.JWT_SECRET, cookie);
  if (!raw) stop("Connection expired. Start again.", 403);
  const flow = JSON.parse(raw);
  const { code, state } = await c.req.json<{ code: string; state: string }>();
  if (
    !code ||
    flow.owner !== owner(c) ||
    flow.state !== state ||
    flow.expires < Date.now()
  )
    stop("Invalid connection request. Start again.", 403);
  deleteCookie(c, cookie, { path });
  const data = await grant(c, {
    code,
    code_verifier: flow.verifier,
    grant_type: "authorization_code",
  });
  if (!data.refresh_token)
    stop("Google did not grant offline access. Connect again.");
  const { user } = await read<{ user: { emailAddress: string } }>(
    data.access_token,
    "about",
    { fields: "user(emailAddress)" },
  );
  if (!user?.emailAddress) stop("Unable to identify the Google account.");
  const session = {
    access: data.access_token,
    refresh: data.refresh_token,
    expires: Date.now() + data.expires_in * 1000,
  };
  const updated = await c.env.DB.prepare(
    `INSERT INTO drive_accounts(owner,email,credentials) VALUES(?,?,?)
    ON CONFLICT(owner) DO UPDATE SET credentials=excluded.credentials WHERE drive_accounts.email=excluded.email`,
  )
    .bind(
      owner(c),
      user.emailAddress,
      await encrypt(JSON.stringify(session), c.env.ENCRYPTION_KEY),
    )
    .run();
  if (!updated.meta.changes)
    stop("Disconnect the current account before switching accounts.", 409);
  return c.json({ ok: true });
});

drive.delete("/account", async (c) => {
  const { session } = await account(c);
  const res = await google("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    body: new URLSearchParams({ token: session.refresh }),
  }).catch(() => null);
  await c.env.DB.prepare("DELETE FROM drive_accounts WHERE owner=?")
    .bind(owner(c))
    .run();
  return c.json({ revoked: !!res?.ok });
});

async function folder(token: string, id: string, key = "") {
  if (
    typeof id !== "string" ||
    typeof key !== "string" ||
    !valid.test(id) ||
    (key && !valid.test(key))
  )
    stop("Invalid folder link.");
  const file = await read<FileInfo>(
    token,
    "files/" + id,
    {
      supportsAllDrives: "true",
      fields: "id,name,resourceKey,mimeType,trashed,driveId",
    },
    key ? id + "/" + key : undefined,
  );
  if (file.mimeType !== folderType || file.trashed)
    stop("Choose an accessible Google Drive folder.");
  return { ...file, resourceKey: file.resourceKey || key || null };
}

drive.get("/files", async (c) => {
  const token = await access(c);
  const {
    id = "root",
    key = "",
    page = "",
    search = "",
    type = "",
    sort = "",
  } = c.req.query();
  const shared = id === "shared";
  const current = shared ? null : await folder(token, id, key);
  const clauses = [
    shared ? "sharedWithMe" : "'" + current!.id + "' in parents",
    "trashed = false",
  ];
  if (search.trim()) {
    const safe = search.trim().replaceAll("\\", "\\\\").replaceAll("'", "\\'");
    clauses.push("name contains '" + safe + "'");
  }
  if (type === "folder" || type === "file")
    clauses.push(
      "mimeType " + (type === "file" ? "!=" : "=") + " '" + folderType + "'",
    );
  const params: Record<string, string> = {
    q: clauses.join(" and "),
    pageSize: "50",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    fields:
      "nextPageToken,files(id,name,mimeType,modifiedTime,size,webViewLink,resourceKey)",
    orderBy: sort === "recent" ? "modifiedTime desc" : "folder,name_natural",
  };
  if (current?.driveId)
    Object.assign(params, { corpora: "drive", driveId: current.driveId });
  if (page) params.pageToken = page;
  const result = await read<{ files: FileInfo[]; nextPageToken?: string }>(
    token,
    "files",
    params,
    current?.resourceKey ? current.id + "/" + current.resourceKey : undefined,
  );
  return c.json({ ...result, current });
});

drive.post("/pins", async (c) => {
  const { id, key } = await c.req.json<{ id: string; key?: string }>();
  const f = await folder(await access(c), id, key || "");
  await c.env.DB.prepare(
    `INSERT INTO drive_pins(owner,id,name,resourceKey) VALUES(?,?,?,?)
    ON CONFLICT(owner,id) DO UPDATE SET name=excluded.name,resourceKey=excluded.resourceKey`,
  )
    .bind(owner(c), f.id, f.name, f.resourceKey)
    .run();
  return c.json({ ok: true });
});

drive.delete("/pins/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM drive_pins WHERE owner=? AND id=?")
    .bind(owner(c), c.req.param("id"))
    .run();
  return c.json({ ok: true });
});
