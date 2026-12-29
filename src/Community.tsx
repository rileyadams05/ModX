import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./Community.css";
import { CheatList, type Layout } from "./CheatList";

type Entry = {
  repo: { html_url: string };
  manifest: { files?: { path: string; role: "mod" | "cheat" | "support" }[]; layout?: Layout; name: string; game: string; game_version: string; author: string; cheat_file: string; mod_file: string; version?: string; description: string };
  warning: boolean;
};

type Package = {
  id: string; matches_watch_dogs?: boolean; backend?: string; entry: Entry; enabled: boolean; installed_at: number;
  files: { name: string; size: number }[];
};
type Imported = { items: Package[]; status: string };

function useProgress() {
  const [progress, setProgress] = useState("");
  useEffect(() => {
    const subscription = listen<string>("community-extractor", event => setProgress(event.payload));
    return () => { void subscription.then(stop => stop()); };
  }, []);
  return progress;
}

export function packageKind(manifest: Entry["manifest"]) {
  const cheat = manifest.cheat_file || manifest.files?.some(file => file.role === "cheat");
  const mod = manifest.mod_file || manifest.files?.some(file => file.role === "mod");
  return mod ? (cheat ? "Cheat + mod" : "Mod") : "Cheat";
}

export function PackageControls({ item, openBuiltIn }: { item: Package; openBuiltIn?: () => void }) {
  if (!item.enabled) return null;
  if (item.matches_watch_dogs && openBuiltIn) {
    return <div className="package-actions">
      <span>The DLL and layout match Mod X’s built-in Watch Dogs trainer.</span>
      <button className="package-primary" onClick={openBuiltIn}>Open Mod X controls</button>
    </div>;
  }
  const layout = item.entry.manifest.layout;
  return layout ? <>
    <p>Layout preview · Use the creator’s compatible loader to run this package.</p>
    <CheatList layout={layout} />
  </> : null;
}

export function GameCommunity({ gameId, title, openBuiltIn }: { gameId: string; title: string; openBuiltIn?: () => void }) {
  const [items, setItems] = useState<Package[]>([]);
  const [busy, setBusy] = useState("list");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");

  useEffect(() => {
    let active = true;
    void invoke<Package[]>("installed_packages", { gameId })
      .then(value => { if (active) setItems(value); })
      .catch(reason => { if (active) setError(String(reason)); })
      .finally(() => { if (active) setBusy(""); });
    const reload = () => { void invoke<Package[]>("installed_packages", { gameId }).then(setItems).catch(e => setError(String(e))); };
    window.addEventListener("packages-changed", reload);
    return () => { active = false; window.removeEventListener("packages-changed", reload); };
  }, [gameId]);

  async function run(action: string, item: Package) {
    setBusy(action);
    setError("");
    setMessage("");
    setConfirm("");
    try {
      setItems(await invoke<Package[]>("manage_package", { gameId, id: item.id, action }));
      if (action === "uninstall") setMessage(item.entry.manifest.name + " uninstalled.");
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(""); }
  }

  function card(item: Package) {
    const { repo, manifest: m, warning } = item.entry;
    const kind = packageKind(m);
    const size = item.files.reduce((total, file) => total + file.size, 0);
    return <article key={item.id}>
      <div><small>{kind}{m.version && " · " + m.version} · Game version {m.game_version}</small>
        <h2>{m.name}</h2><span>By {m.author}</span>
      </div>
      <strong className={item.enabled ? "package-on" : "package-off"}>{item.enabled ? "Enabled" : "Disabled"}</strong>
      <p>{m.description}</p>
      <PackageControls item={item} openBuiltIn={openBuiltIn} />
      <div className="package-files">{item.files.map(file => file.name).join(" + ")}
        {" · " + Math.ceil(size / 1024).toLocaleString() + " KB · Installed " + new Date(item.installed_at * 1000).toLocaleDateString()}
        {item.backend && <div>Imported with {item.backend}</div>}
        {warning && <strong className="topic-warning">Warning · Contains a binary or script</strong>}
      </div>
      <div className="package-actions">
        {repo.html_url && <button onClick={() => void invoke("open_community_source", { url: repo.html_url }).catch(e => setError(String(e)))}>View source ↗</button>}
        {confirm === item.id ? <>
          <span>Remove these files?</span>
          <button onClick={() => setConfirm("")}>Cancel</button>
          <button className="package-remove" disabled={!!busy} onClick={() => void run("uninstall", item)}>Confirm uninstall</button>
        </> : <>
          <button disabled={!!busy} onClick={() => void run("folder", item)}>Open folder</button>
          <button disabled={!!busy} onClick={() => void run(item.enabled ? "disable" : "enable", item)}>{item.enabled ? "Disable" : "Enable"}</button>
          <button className="package-remove" disabled={!!busy} onClick={() => setConfirm(item.id)}>Uninstall</button>
        </>}
      </div>
    </article>;
  }

  return <section className="topics">
    <h2>Community cheats and mods</h2>
    <p>Drop a ZIP or RAR archive for {title}. No need to extract it first.</p>
    <div className="archive-drop">
      <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>
      </svg>
      <strong>Drop ZIP or RAR files here</strong>
    </div>
    {error && <div className="topic-banner" role="alert">{error}</div>}
    {message && <div className="topic-banner" role="status">{message}</div>}
    <div className="topic-summary"><h2>Installed for {title}</h2><span>{items.filter(p => p.enabled).length} enabled · {items.length} installed</span></div>
    <p>Enable moves files into this game’s Enabled folder. Use Open folder to access them with a compatible loader. Mod X doesn’t run community files or change the game installation.</p>
    {busy === "list" ? <p>Loading packages…</p> : !items.length && <p>No community packages installed yet.</p>}
    {items.map(item => card(item))}
  </section>;
}

export function LibraryDrops({ gameId }: { gameId?: string }) {
  const importing = useRef(false);
  useEffect(() => {
    void invoke("library_active", { active: true });
    return () => { void invoke("library_active", { active: false }); };
  }, []);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string[]>([]);
  const progress = useProgress();
  const accept = useCallback(async (paths: string[]) => {
    if (importing.current || !paths.length) return;
    importing.current = true;
    setBusy(true);
    const messages: string[] = [];
    try {
      for (const path of paths) {
        try {
          const result = await invoke<Imported>("import_release", { gameId: gameId ?? null, path });
          messages.push(result.status);
          window.dispatchEvent(new Event("packages-changed"));
        } catch (error) { messages.push(String(error)); }
      }
      setStatus(messages);
    } finally { importing.current = false; setBusy(false); }
  }, [gameId]);
  useEffect(() => {
    let active = true;
    const subscription = listen<string[]>("library-archives", event => {
      if (active) void accept(event.payload);
    });
    return () => { active = false; void subscription.then(stop => stop()); };
  }, [accept]);
  if (!busy && !status.length) return null;
  return <div className="modal-backdrop">
    <section role="dialog" aria-modal="true" aria-label="Community archive" className="dialog-surface startup-dialog">
      <h2>{busy ? "Importing archive…" : "Community import"}</h2>
      {busy ? <p role="status">{progress || "Checking archive…"}</p> :
        <>{status.map((message, i) => <p key={i}>{message}</p>)}<div className="dialog-actions"><button onClick={() => setStatus([])}>Done</button></div></>}
    </section>
  </div>;
}
