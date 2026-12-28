"use client";

import { Folder, FileText, Link2, KeyRound, Search, LayoutGrid, List, ChevronRight, FolderOpen } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

type PublicFolder = {
  id: string;
  name: string;
  shareToken: string | null;
  updatedAt: string;
  itemCount: number;
  childCount: number;
};

type PublicItem = {
  id: string;
  type: "FILE" | "LINK" | "CREDENTIAL";
  title: string;
  shareToken: string | null;
  url?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  notes?: string | null;
  updatedAt: string;
  folderName?: string | null;
};

type Filter = "ALL" | "FILE" | "LINK" | "CREDENTIAL" | "FOLDER";

export function PublicLibrary() {
  const [grid, setGrid] = useState(false);
  const [folders, setFolders] = useState<PublicFolder[]>([]);
  const [items, setItems] = useState<PublicItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");

  useEffect(() => {
    api.share
      .publicList()
      .then((data) => {
        setFolders(data.folders);
        setItems(data.items);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, []);

  const filteredFolders = useMemo(() => {
    if (filter !== "ALL" && filter !== "FOLDER") return [];
    const q = query.trim().toLowerCase();
    return folders.filter((f) => !q || f.name.toLowerCase().includes(q));
  }, [folders, filter, query]);

  const filteredItems = useMemo(() => {
    if (filter === "FOLDER") return [];
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (filter !== "ALL" && i.type !== filter) return false;
      if (!q) return true;
      return (
        i.title.toLowerCase().includes(q) ||
        (i.fileName || "").toLowerCase().includes(q) ||
        (i.url || "").toLowerCase().includes(q) ||
        (i.folderName || "").toLowerCase().includes(q)
      );
    });
  }, [items, filter, query]);

  const empty =
    !loading &&
    !error &&
    filteredFolders.length === 0 &&
    filteredItems.length === 0;

  const filters: { value: Filter; label: string }[] = [
    { value: "ALL", label: "All" },
    { value: "FOLDER", label: "Folders" },
    { value: "FILE", label: "Files" },
    { value: "LINK", label: "Links" },
    { value: "CREDENTIAL", label: "Credentials" },
  ];


  const rows = [
    ...filteredFolders.map(f => ({
      ...f, type: "FOLDER" as const, title: f.name,
      detail: [f.itemCount + " items", f.childCount ? f.childCount + " folders" : ""].filter(Boolean).join(" · ")
    })),
    ...filteredItems.map(i => ({...i, detail: subtitleForItem(i)}))
  ];
  const narrowed = query.trim() || filter !== "ALL";
  return <>
    <header className="sky">
      <h1 className="page-title">Public library</h1>
      <p>Explore files, folders, links and credentials shared with everyone.</p>
      <label className="finder"><Search size={20}/>
        <input type="search" placeholder="Search the library" aria-label="Search the library"
          value={query} onChange={e => setQuery(e.target.value)}/>
      </label>
    </header>
    <div className="tools">
      <div className="filter-bar">
        {filters.map(({ value, label }) => (
          <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>
      <div className="switch">
        <button aria-label="List view" aria-pressed={!grid} onClick={() => setGrid(false)}><List size={19}/></button>
        <button aria-label="Grid view" aria-pressed={grid} onClick={() => setGrid(true)}><LayoutGrid size={18}/></button>
      </div>
    </div>
    {loading && <p role="status">Loading library…</p>}
    {error && <div role="alert" className="alert-error">{error} <button className="underline" onClick={() => location.reload()}>Retry</button></div>}
    {empty && <div className="panel blank">
      <FolderOpen size={46} strokeWidth={1.5}/>
      <h2>{narrowed ? "No matches" : "No public items yet"}</h2>
      {narrowed ? <button className="btn btn-ghost" onClick={() => {setFilter("ALL"); setQuery("");}}>Clear filters</button>
        : <p>Items will appear here when someone makes them public.</p>}
    </div>}
    {!!rows.length && <section className={grid ? "tiles" : "panel records"}>
      {rows.map(row => {
        const Icon = {FOLDER: Folder, FILE: FileText, LINK: Link2, CREDENTIAL: KeyRound}[row.type];
        const kind = row.type === "FOLDER" ? "folder" : "item";
        return <a key={kind + row.id} className="record"
          href={row.shareToken ? "/share/" + kind + "/" + row.shareToken : undefined}>
          <span className={"symbol " + row.type}><Icon size={23} aria-label={row.type}/></span>
          <div className="min-w-0 grow">
            <h2 className="truncate" title={row.title}>{row.title}</h2>
            <p className="truncate">{row.detail && row.detail !== row.title ? row.detail : filters.find(f => f.value === row.type)?.label.slice(0,-1)}</p>
          </div>
          <time dateTime={row.updatedAt}>{new Date(row.updatedAt).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"})}</time>
          {row.shareToken && <ChevronRight size={18}/>}
        </a>;
      })}
    </section>}
  </>;
}

function subtitleForItem(item: PublicItem) {
  if (item.folderName) return item.folderName;
  if (item.type === "FILE" && item.fileName) return item.fileName;
  if (item.type === "LINK" && item.url) return item.url;
  return item.type === "CREDENTIAL" ? "Credential" : "";
}
