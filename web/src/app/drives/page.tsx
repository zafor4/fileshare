"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  ChevronRight,
  FileText,
  Folder,
  HardDrive,
  Link2,
  Pin,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { useAuth } from "@/lib/auth";
import { request } from "@/lib/api";
import "./drives.css";

type Entry = { id: string; name: string; resourceKey?: string | null };
type DriveFile = Entry & {
  mimeType: string;
  modifiedTime: string;
  webViewLink?: string;
  size?: string;
};
type Listing = {
  current: Entry | null;
  files: DriveFile[];
  nextPageToken?: string;
};
type Status = { configured: boolean; email: string | null; pins: Entry[] };
const root = { id: "root", name: "My Drive" };
const shared = { id: "shared", name: "Shared with me" };
const post = (body = {}) => ({ method: "POST", body: JSON.stringify(body) });
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Could not complete this request.";
const statusRequest = () => request<Status>("/drive/status");

function parseFolder(input: string): Entry {
  const url = new URL(input);
  const id =
    url.pathname.match(/\/folders\/([\w-]+)(?:\/|$)/)?.[1] ||
    url.searchParams.get("id");
  if (
    url.protocol !== "https:" ||
    url.hostname !== "drive.google.com" ||
    !id ||
    !/^[\w-]+$/.test(id)
  )
    throw new Error("Paste a Google Drive folder link.");
  return {
    id,
    name: "Linked folder",
    resourceKey: url.searchParams.get("resourcekey"),
  };
}

export default function Drives() {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading && !user) router.replace("/login?next=/drives");
  }, [user, loading, router]);
  return (
    <>
      <SiteHeader />
      <main className="shell drives">
        {user ? <Browser /> : <p role="status">Checking vault access…</p>}
      </main>
    </>
  );
}

function Browser() {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [trail, setTrail] = useState<Entry[]>([root]);
  const [link, setLink] = useState("");
  const [revision, setRevision] = useState(0);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.search);
    const code = params.get("code");
    if (code || params.has("error")) history.replaceState(null, "", "/drives");
    async function start() {
      if (params.has("error"))
        setError("Google authorization was cancelled or denied.");
      if (code) {
        try {
          await request(
            "/drive/exchange",
            post({ code, state: params.get("state") }),
          );
        } catch (e) {
          setError(message(e));
        }
      }
      setStatus(await statusRequest());
    }
    start().catch((e) => setError(message(e)));
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function connect() {
    run(async () => {
      const { url } = await request<{ url: string }>("/drive/connect", post());
      location.assign(url);
    });
  }
  function disconnect() {
    if (
      !confirm(
        "Disconnect Google Drive and remove all pins? Your files will stay in Google Drive.",
      )
    )
      return;
    run(async () => {
      const { revoked } = await request<{ revoked: boolean }>(
        "/drive/account",
        { method: "DELETE" },
      );
      setTrail([root]);
      setStatus({ ...status!, email: null, pins: [] });
      setLink("");
      if (!revoked)
        setError(
          "Disconnected locally. Remove FileShare’s access in your Google Account as well.",
        );
    });
  }
  function navigate(next: Entry[]) {
    setError("");
    setTrail(next);
    setRevision((v) => v + 1);
  }
  function pin(folder: Entry, pinned: boolean) {
    run(async () => {
      if (pinned)
        await request("/drive/pins/" + encodeURIComponent(folder.id), {
          method: "DELETE",
        });
      else
        await request(
          "/drive/pins",
          post({ id: folder.id, key: folder.resourceKey }),
        );
      setStatus(await statusRequest());
    });
  }
  return (
    <>
      <header className="drive-head">
        <h1 className="page-title">Google Drive</h1>
        {status?.email && (
          <div>
            <span>{status.email}</span>
            {status.configured && (
              <button disabled={busy} onClick={connect}>
                Reconnect
              </button>
            )}
            <button disabled={busy} onClick={disconnect}>
              Disconnect
            </button>
          </div>
        )}
      </header>
      {error && (
        <p role="alert" className="alert-error">
          {error}{" "}
          {!status && (
            <button className="underline" onClick={() => location.reload()}>
              Retry
            </button>
          )}
        </p>
      )}
      {!status && !error && <p role="status">Checking connection…</p>}
      {status && (!status.configured || !status.email) && (
        <section className="panel blank">
          <HardDrive size={44} />
          <h2>
            {status.configured
              ? "Browse your Google Drive"
              : "Google Drive setup required"}
          </h2>
          <p>
            {status.configured
              ? "Browse folder and file details, pin folders and open originals in Google. FileShare cannot edit your files."
              : "Configure Google OAuth on the Worker first. Follow docs/google-drive.md in the project."}
          </p>
          {status.configured && (
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={connect}
            >
              Connect Google Drive
            </button>
          )}
        </section>
      )}
      {status?.configured && status.email && (
        <>
          <form
            className="drive-link"
            onSubmit={(e) => {
              e.preventDefault();
              try {
                navigate([parseFolder(link.trim())]);
                setLink("");
              } catch {
                setError("Paste a folder URL from drive.google.com.");
              }
            }}
          >
            <label>
              <Link2 size={18} />
              <input
                type="url"
                required
                value={link}
                onChange={(e) => setLink(e.target.value)}
                aria-label="Google Drive folder link"
                placeholder="Paste a Google Drive folder link"
              />
            </label>
            <button className="btn btn-primary">Open folder</button>
          </form>
          <div className="drive-layout">
            <aside>
              {[root, shared].map((f) => (
                <button
                  key={f.id}
                  aria-pressed={trail[0].id === f.id}
                  onClick={() => navigate([f])}
                >
                  {f === root ? <HardDrive size={18} /> : <Users size={18} />}
                  {f.name}
                </button>
              ))}
              <h2>Pinned folders</h2>
              {!status.pins.length && <p>Open a folder and select Pin.</p>}
              {status.pins.map((f) => (
                <div key={f.id}>
                  <button onClick={() => navigate([f])}>
                    <Folder size={17} />
                    <span className="truncate">{f.name}</span>
                  </button>
                  <button
                    disabled={busy}
                    aria-label={"Unpin " + f.name}
                    onClick={() => pin(f, true)}
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
            </aside>
            <FolderView
              key={revision}
              {...{ trail, navigate, pin, busy }}
              pins={status.pins}
            />
          </div>
        </>
      )}
    </>
  );
}

function FolderView({
  trail,
  navigate,
  pin,
  pins,
  busy,
}: {
  trail: Entry[];
  navigate: (next: Entry[]) => void;
  pin: (f: Entry, pinned: boolean) => void;
  pins: Entry[];
  busy: boolean;
}) {
  const here = trail[trail.length - 1];
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("name");
  const [type, setType] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<Listing>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const params = new URLSearchParams({
    id: here.id,
    key: here.resourceKey || "",
    search,
    sort,
    type,
  });
  const url = "/drive/files?" + params;
  const pinned = pins.some((p) => p.id === here.id);
  const label =
    data?.current && here.id !== "root" ? data.current.name : here.name;
  function reload() {
    setLoading(true);
    setError("");
    setRefresh((v) => v + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    request<Listing>(url, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(message(e));
          setData(undefined);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [url, refresh]);

  async function loadMore() {
    if (!data?.nextPageToken) return;
    setMore(true);
    setError("");
    try {
      params.set("page", data.nextPageToken);
      const next = await request<Listing>("/drive/files?" + params);
      setData((current) =>
        current === data
          ? { ...next, files: [...data.files, ...next.files] }
          : current,
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setMore(false);
    }
  }

  return (
    <section className="drive-content">
      <div className="drive-path">
        {trail.slice(0, -1).map((f, i) => (
          <button key={f.id} onClick={() => navigate(trail.slice(0, i + 1))}>
            {f.name}
            <ChevronRight size={15} />
          </button>
        ))}
        <strong>{label}</strong>
        {data?.current && here.id !== "root" && (
          <button
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => pin(data.current!, pinned)}
          >
            <Pin size={15} />
            {pinned ? "Unpin" : "Pin"}
          </button>
        )}
        <button
          aria-label="Refresh folder"
          disabled={loading || more}
          onClick={reload}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      <form
        className="drive-search"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(query.trim());
          reload();
        }}
      >
        <label>
          <input
            type="search"
            aria-label="Search by name"
            placeholder="Search by name"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value && search) {
                setSearch("");
                reload();
              }
            }}
          />
          <button aria-label="Search">
            <Search size={18} />
          </button>
        </label>
        <select
          aria-label="Filter items"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            reload();
          }}
        >
          <option value="">All items</option>
          <option value="folder">Folders</option>
          <option value="file">Files</option>
        </select>
        <select
          aria-label="Sort items"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value);
            reload();
          }}
        >
          <option value="name">Name A–Z</option>
          <option value="recent">Last updated</option>
        </select>
      </form>
      {error && (
        <p className="alert-error" role="alert">
          {error}{" "}
          <button className="underline" onClick={reload}>
            Retry
          </button>
        </p>
      )}
      {loading ? (
        <p role="status">Loading Google Drive…</p>
      ) : (
        data && (
          <div className="panel records">
            {!data.files.length && !data.nextPageToken && (
              <p className="p-6 text-muted">
                {type || search ? "No matching items." : "Nothing here yet."}
              </p>
            )}
            {data.files.map((f) => {
              const folder =
                f.mimeType === "application/vnd.google-apps.folder";
              const content = (
                <>
                  <span className={"symbol " + (folder ? "FOLDER" : "FILE")}>
                    {folder ? <Folder size={22} /> : <FileText size={22} />}
                  </span>
                  <span className="min-w-0 grow">
                    <b className="block truncate" title={f.name}>
                      {f.name}
                    </b>
                    <small>
                      {new Date(f.modifiedTime).toLocaleDateString()}
                      {f.size &&
                        " · " +
                          (Number(f.size) / 1024).toLocaleString(undefined, {
                            maximumFractionDigits: 1,
                          }) +
                          " KB"}
                    </small>
                  </span>
                  {folder ? (
                    <ChevronRight size={17} />
                  ) : (
                    <ArrowUpRight size={17} />
                  )}
                </>
              );
              return folder ? (
                <button
                  className="record"
                  key={f.id}
                  onClick={() =>
                    navigate([
                      ...trail.slice(0, -1),
                      { ...here, name: label },
                      f,
                    ])
                  }
                >
                  {content}
                </button>
              ) : (
                <a
                  className="record"
                  key={f.id}
                  href={
                    f.webViewLink ||
                    "https://drive.google.com/open?id=" +
                      encodeURIComponent(f.id)
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {content}
                </a>
              );
            })}
            {data.nextPageToken && (
              <button
                className="btn btn-ghost m-3"
                disabled={more}
                onClick={loadMore}
              >
                {more ? "Loading…" : "Load more"}
              </button>
            )}
          </div>
        )
      )}
    </section>
  );
}
