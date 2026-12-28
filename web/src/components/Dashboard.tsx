"use client";

import { ArrowUpDown, ChevronRight, Download, Ellipsis, FileText, FolderClosed, FolderOpen, FolderPlus, Globe, KeyRound, Link2, LockKeyhole, Plus, Search, Trash2, Upload, X } from "lucide-react";
import "./vault.css";
import { FormEvent, useRef, useCallback, useEffect, useMemo, useState } from "react";
import { FilePreview } from "@/components/FilePreview";
import { api } from "@/lib/api";
import type { Folder, Item, Visibility } from "@/lib/types";

type Modal =
  | null
  | { kind: "new" }
  | { kind: "actions"; entry: Folder | Item }
  | { kind: "folder" }
  | { kind: "link" }
  | { kind: "credential" }
  | { kind: "file" }
  | { kind: "secret"; item: Item }
  | { kind: "preview"; item: Item; url: string };

export function Dashboard() {
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("ALL");
  const [sort, setSort] = useState("recent");
  const [folders, setFolders] = useState<Folder[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<Modal>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");

  const loadFolder = useCallback(() => Promise.all([
      api.folders.list(),
      api.items.list(currentFolderId),
    ]), [currentFolderId]);

  async function refresh() {
    const [f, i] = await loadFolder();
    setFolders(f);
    setItems(i);
  }

  useEffect(() => {
    let active = true;
    loadFolder().then(([f, i]) => {
      if (!active) return;
      setFolders(f);
      setItems(i);
      setError("");
    }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : "Failed to load");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadFolder]);

  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const matches = (...fields: (string | null | undefined)[]) =>
    fields.some(field => field?.toLowerCase().includes(query));
  const compare = (a: Folder | Item, b: Folder | Item) =>
    sort === "recent" ? b.updatedAt.localeCompare(a.updatedAt) :
    ("name" in a ? a.name : a.title).localeCompare("name" in b ? b.name : b.title, undefined, {numeric:true});
  const visibleFolders = filter === "ALL" ? folders.filter(f =>
    f.parentId === currentFolderId && matches(f.name)).sort(compare) : [];
  const visibleItems = items.filter(i =>
    (filter === "ALL" || i.type === filter) &&
    matches(i.title, i.fileName, i.url, i.username, i.notes)).sort(compare);

  function resetFilters() {
    setSearch("");
    setFilter("ALL");
  }

  function navigate(id: string | null) {
    resetFilters();
    if (id === currentFolderId) return;
    setError("");
    setLoading(true);
    setItems([]);
    setCurrentFolderId(id);
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const currentFolder = folders.find((f) => f.id === currentFolderId) ?? null;
  const breadcrumb = useMemo(() => {
    const path: Folder[] = [];
    let cur = currentFolder;
    while (cur) {
      path.unshift(cur);
      cur = folders.find((f) => f.id === cur?.parentId) ?? null;
    }
    return path;
  }, [currentFolder, folders]);

  async function copyShare(kind: "folder" | "item", token: string) {
    const url = `${window.location.origin}/share/${kind}/${token}`;
    await navigator.clipboard.writeText(url);
    setCopied("Share link copied");
    setTimeout(() => setCopied(""), 2000);
  }

  async function toggleVisibility(
    target: "folder" | "item",
    id: string,
    visibility: Visibility,
  ) {
    if (visibility === "PRIVATE" && !confirm("Make this public? Anyone can find and open it without signing in.")) return;
    const next = visibility === "PRIVATE" ? "PUBLIC" : "PRIVATE";
    if (target === "folder") await api.folders.update(id, { visibility: next });
    else await api.items.update(id, { visibility: next });
    await refresh();
  }

  async function removeFolder(id: string) {
    if (!confirm("Delete this folder and its nested folders?")) return;
    await api.folders.remove(id);
    if (currentFolderId === id) return navigate(currentFolder?.parentId ?? null);
    await refresh();
  }

  async function removeItem(id: string) {
    if (!confirm("Delete this item?")) return;
    await api.items.remove(id);
    await refresh();
  }

  async function downloadFile(id: string, name: string) {
    const blob = await api.items.fetchBlob(id, "download");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function previewFile(item: Item) {
    try {
      const blob = await api.items.fetchBlob(item.id, "view");
      const url = URL.createObjectURL(blob);
      setModal({ kind: "preview", item, url });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Preview failed");
    }
  }

  function closeModal() {
    if (modal?.kind === "preview") URL.revokeObjectURL(modal.url);
    setError("");
    setModal(null);
  }

  const entry = modal?.kind === "actions" ? modal.entry : null;
  const target = entry && "name" in entry ? "folder" : "item";
  const filtered = !!query || filter !== "ALL";
  const more = (record: Folder | Item) => (
    <button className="v-more" disabled={busy}
      aria-label={"Actions for " + ("name" in record ? record.name : record.title)}
      onClick={() => setModal({kind:"actions", entry:record})}>
      <Ellipsis size={20}/>
    </button>
  );

  return (
    <main className="shell vault">
      <header className="v-head">
        <h1 className="page-title">My vault</h1>
        <button className="btn btn-ghost" disabled={busy || loading} onClick={() => setModal({kind:"new"})}><Plus size={18}/>New</button>
        <button className="btn btn-primary" disabled={busy || loading} onClick={() => setModal({kind:"file"})}><Upload size={17}/>Upload</button>
      </header>
      {currentFolder && <nav className="v-path" aria-label="Folder path">
        <button disabled={busy} onClick={() => navigate(null)}>My vault</button>
        {breadcrumb.map(f => <span key={f.id}>
          <ChevronRight size={16}/>
          {f.id === currentFolderId ? <strong>{f.name}</strong> :
            <button disabled={busy} onClick={() => navigate(f.id)}>{f.name}</button>}
        </span>)}
        <Access value={currentFolder.visibility}/>{more(currentFolder)}
      </nav>}
      <div className="v-tools">
        <label className="v-search"><Search size={19}/>
          <input aria-label="Search this folder" placeholder="Search this folder" type="search"
            value={search} onChange={e => setSearch(e.target.value)}/>
        </label>
        <label className="v-sort"><ArrowUpDown size={16}/>
          <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}>
            <option value="recent">Last updated</option>
            <option value="name">Name A–Z</option>
          </select>
        </label>
      </div>
      <div className="v-tabs">
        {Object.entries({ALL:"All",FILE:"Files",LINK:"Links",CREDENTIAL:"Credentials"}).map(([key,label]) =>
          <button key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>{label}</button>)}
      </div>
      {error && !modal && <p role="alert" className="alert-error">{error} <button className="underline" onClick={() => setError("")}>Dismiss</button></p>}
      {copied && <p className="v-toast" role="status">{copied}</p>}
      {loading ? <p role="status">Loading folder…</p> : <>
        {!!visibleFolders.length && <>
          <h2>Folders <small>{visibleFolders.length}</small></h2>
          <div className="v-folders">
            {visibleFolders.map(f => <div key={f.id} className="panel v-folder">
              <button disabled={busy} onClick={() => navigate(f.id)}>
                <FolderClosed fill="#ffda80" stroke="#cb8720" size={32} strokeWidth={1.3}/>
                <span className="min-w-0"><b className="block truncate" title={f.name}>{f.name}</b><Access value={f.visibility}/></span>
              </button>
              {more(f)}
            </div>)}
          </div>
        </>}
        {!!visibleItems.length && <>
          <h2>Items <small>{visibleItems.length}</small></h2>
          <section className="panel v-list">
            {visibleItems.map(i => {
              const Icon = {FILE: FileText, LINK: Link2, CREDENTIAL: KeyRound}[i.type];
              const detail = i.type === "LINK" ? i.url : i.type === "CREDENTIAL" ? i.username || "Credential" :
                [i.fileName === i.title ? "" : i.fileName, i.fileSize != null ? (i.fileSize/1024).toFixed(1)+" KB" : "File"].filter(Boolean).join(" · ");
              const label = <>
                <span className={"symbol "+i.type}><Icon size={21}/></span>
                <span className="min-w-0"><b className="block truncate" title={i.title}>{i.title}</b>
                  <small className="block truncate">{detail}</small></span>
              </>;
              return <article key={i.id}>
                {i.type === "LINK" ? <a href={i.url ?? undefined} target="_blank" rel="noreferrer">{label}</a> :
                  <button disabled={busy} onClick={() => i.type === "FILE" ? perform(() => previewFile(i)) : setModal({kind:"secret",item:i})}>{label}</button>}
                <Access value={i.visibility}/>
                <time dateTime={i.updatedAt}>{new Date(i.updatedAt).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})}</time>
                {more(i)}
              </article>;
            })}
          </section>
        </>}
        {!visibleFolders.length && !visibleItems.length && !error && <section className="panel blank">
          <FolderOpen size={46}/>
          <h2>{filtered ? "No matches in this folder" : "This folder is empty"}</h2>
          {filtered ? <button className="btn btn-ghost" onClick={resetFilters}>Clear filters</button> :
            <p>Upload a file or use New to add a folder, link or credential.</p>}
        </section>}
      </>}
      {modal ? (
        <ModalShell
          key={modal.kind}
          title={modal.kind}
          busy={busy}
          onClose={closeModal}
          wide={modal.kind === "preview"}
        >
          {error && <p role="alert" className="alert-error mb-3">{error}</p>}
          {modal.kind === "new" && <div className="v-options">
            <h3>Add to {currentFolder?.name ?? "my vault"}</h3>
            <button onClick={() => setModal({kind:"folder"})}><FolderPlus/>New folder</button>
            <button onClick={() => setModal({kind:"link"})}><Link2/>Save link</button>
            <button onClick={() => setModal({kind:"credential"})}><KeyRound/>Save credential</button>
          </div>}
          {entry && <div className="v-options">
            <h3>{"name" in entry ? entry.name : entry.title}</h3>
            {"notes" in entry && entry.notes && <p className="text-sm whitespace-pre-wrap mb-4">{entry.notes}</p>}
            {"type" in entry && entry.type === "FILE" &&
              <button onClick={() => perform(async () => {await downloadFile(entry.id, entry.fileName || entry.title); closeModal();})}><Download/>Download</button>}
            {entry.visibility === "PUBLIC" && entry.shareToken &&
              <button onClick={() => perform(async () => {await copyShare(target,entry.shareToken!); closeModal();})}><Link2/>Copy public link</button>}
            <button onClick={() => perform(async () => {await toggleVisibility(target,entry.id,entry.visibility); closeModal();})}>
              {entry.visibility === "PUBLIC" ? <><LockKeyhole/>Make private</> : <><Globe/>Make public</>}
            </button>
            <button className="text-danger" onClick={() => perform(async () => {
              if (target === "folder") await removeFolder(entry.id);
              else await removeItem(entry.id);
              closeModal();
            })}><Trash2/>Delete {target}</button>
          </div>}
          {modal.kind === "folder" ? (
            <FolderForm
              busy={busy}
              onCancel={closeModal}
              onSubmit={async (name, visibility) => {
                setBusy(true);
                try {
                  await api.folders.create({
                    name,
                    parentId: currentFolderId ?? undefined,
                    visibility,
                  });
                  resetFilters();
                  closeModal();
                  await refresh();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Failed");
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : null}
          {modal.kind === "link" ? (
            <LinkForm
              busy={busy}
              onCancel={closeModal}
              onSubmit={async (data) => {
                setBusy(true);
                try {
                  await api.items.createLink({
                    ...data,
                    folderId: currentFolderId ?? undefined,
                  });
                  resetFilters();
                  closeModal();
                  await refresh();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Failed");
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : null}
          {modal.kind === "credential" ? (
            <CredentialForm
              busy={busy}
              onCancel={closeModal}
              onSubmit={async (data) => {
                setBusy(true);
                try {
                  await api.items.createCredential({
                    ...data,
                    folderId: currentFolderId ?? undefined,
                  });
                  resetFilters();
                  closeModal();
                  await refresh();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Failed");
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : null}
          {modal.kind === "file" ? (
            <FileForm
              busy={busy}
              onCancel={closeModal}
              onSubmit={async (form) => {
                setBusy(true);
                try {
                  if (currentFolderId) form.set("folderId", currentFolderId);
                  await api.items.createFile(form);
                  resetFilters();
                  closeModal();
                  await refresh();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Failed");
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : null}
          {modal.kind === "secret" ? (
            <RevealSecret itemId={modal.item.id} onClose={closeModal} />
          ) : null}
          {modal.kind === "preview" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold">{modal.item.title}</h3>
                  <p className="text-sm text-muted">{modal.item.fileName}</p>
                </div>
                <button
                  className="btn btn-ghost text-sm"
                  type="button"
                  onClick={() =>
                    downloadFile(
                      modal.item.id,
                      modal.item.fileName || modal.item.title,
                    )
                  }
                >
                  Download
                </button>
              </div>
              <FilePreview
                src={modal.url}
                mimeType={modal.item.mimeType}
                fileName={modal.item.fileName}
              />
            </div>
          ) : null}
        </ModalShell>
      ) : null}
    </main>
  );
}

function Access({value}: {value: Visibility}) {
  return <span className="v-access" data-access={value}>
    {value === "PUBLIC" ? <><Globe size={14}/>Public</> : <><LockKeyhole size={14}/>Private</>}
  </span>;
}

function ModalShell({children, onClose, wide, title, busy}: {
  children: React.ReactNode;
  onClose: () => void;
  wide: boolean;
  title: string;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} className={"v-dialog panel " + (wide ? "max-w-4xl" : "max-w-md")}
      onCancel={e => {e.preventDefault(); if (!busy) onClose();}}>
      <button className="v-more" aria-label="Close" disabled={busy} onClick={onClose}><X size={20}/></button>
      <fieldset disabled={busy} className="min-w-0">
        {children}
      </fieldset>
      {busy && <p role="status">Working…</p>}
    </dialog>
  );
}

function FolderForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (name: string, visibility: Visibility) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("PRIVATE");

  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSubmit(name, visibility);
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <h3 className="text-lg font-semibold">New folder</h3>
      <div>
        <label className="label">Name</label>
        <input className="field" required value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <VisibilitySelect value={visibility} onChange={setVisibility} />
      <FormActions busy={busy} onCancel={onCancel} label="Create" />
    </form>
  );
}

function LinkForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (data: {
    title: string;
    url: string;
    notes?: string;
    visibility: Visibility;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("PRIVATE");

  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSubmit({ title, url, notes: notes || undefined, visibility });
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <h3 className="text-lg font-semibold">Add link</h3>
      <div>
        <label className="label">Title</label>
        <input className="field" required value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div>
        <label className="label">URL</label>
        <input
          className="field"
          type="url"
          required
          placeholder="https://..."
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </div>
      <div>
        <label className="label">Notes</label>
        <textarea className="field" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <VisibilitySelect value={visibility} onChange={setVisibility} />
      <FormActions busy={busy} onCancel={onCancel} label="Save" />
    </form>
  );
}

function CredentialForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (data: {
    title: string;
    username?: string;
    secret: string;
    notes?: string;
    visibility: Visibility;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [username, setUsername] = useState("");
  const [secret, setSecret] = useState("");
  const [notes, setNotes] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("PRIVATE");

  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSubmit({
      title,
      username: username || undefined,
      secret,
      notes: notes || undefined,
      visibility,
    });
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <h3 className="text-lg font-semibold">Add credential</h3>
      <div>
        <label className="label">Title</label>
        <input className="field" required value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div>
        <label className="label">Username</label>
        <input className="field" value={username} onChange={(e) => setUsername(e.target.value)} />
      </div>
      <div>
        <label className="label">Password / secret</label>
        <input
          className="field"
          type="password"
          required
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
      </div>
      <div>
        <label className="label">Notes</label>
        <textarea className="field" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <VisibilitySelect value={visibility} onChange={setVisibility} />
      <p className="text-xs text-muted">
        Secrets are encrypted with AES-256-GCM. Prefer private unless you truly want this public.
      </p>
      <FormActions busy={busy} onCancel={onCancel} label="Save" />
    </form>
  );
}

function FileForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (form: FormData) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("PRIVATE");
  const [file, setFile] = useState<File | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    if (title) form.append("title", title);
    if (notes) form.append("notes", notes);
    form.append("visibility", visibility);
    await onSubmit(form);
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <h3 className="text-lg font-semibold">Upload file</h3>
      <div>
        <label className="label">File</label>
        <input
          className="field"
          type="file"
          required
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <div>
        <label className="label">Title (optional)</label>
        <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div>
        <label className="label">Notes</label>
        <textarea className="field" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <VisibilitySelect value={visibility} onChange={setVisibility} />
      <FormActions busy={busy || !file} onCancel={onCancel} label="Upload" />
    </form>
  );
}

function RevealSecret({
  itemId,
  onClose,
}: {
  itemId: string;
  onClose: () => void;
}) {
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.items
      .get(itemId, true)
      .then((item) => setSecret(item.secret || ""))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed"));
  }, [itemId]);

  return (
    <div className="space-y-3">
      <h3 className="text-lg font-semibold">Credential secret</h3>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {secret === null ? (
        <p className="text-sm text-muted">Decrypting…</p>
      ) : (
        <code className="block break-all rounded-xl bg-stone-100 p-3 text-sm">
          {secret}
        </code>
      )}
      <button className="btn btn-ghost" onClick={onClose} type="button">
        Close
      </button>
    </div>
  );
}

function VisibilitySelect({
  value,
  onChange,
}: {
  value: Visibility;
  onChange: (v: Visibility) => void;
}) {
  return (
    <div>
      <label className="label">Access</label>
      <select
        className="field"
        value={value}
        onChange={(e) => onChange(e.target.value as Visibility)}
      >
        <option value="PRIVATE">Private — vault login required</option>
        <option value="PUBLIC">Public — listed & open without login</option>
      </select>
    </div>
  );
}

function FormActions({
  busy,
  onCancel,
  label,
}: {
  busy: boolean;
  onCancel: () => void;
  label: string;
}) {
  return (
    <div className="flex gap-2 pt-1">
      <button className="btn btn-primary" disabled={busy} type="submit">
        {label}
      </button>
      <button className="btn btn-ghost" onClick={onCancel} type="button">
        Cancel
      </button>
    </div>
  );
}
