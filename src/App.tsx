import { listen } from "@tauri-apps/api/event";
import { WatchDogs } from "./WatchDogs";
import { CheatList } from "./CheatList";
import { GameCommunity, LibraryDrops } from "./Community";
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import modxIcon from "./assets/modx-icon.png";
import { SettingsPage } from "./settings/SettingsPage";
import { useLocale } from "./i18n";
import { useTheme } from "./theme/useTheme";
import { useUpdater } from "./updater/useUpdater";
import "./App.css";

type Source = "steam" | "epic" | "gog" | "ubisoft" | "ea" | "xbox" | "microsoft-store" | "battlenet" | "rockstar" | "custom";
type Installation = { id: string; title: string; source: Source; sourceGameId?: string; sourceNamespace?: string; installDirectory: string; executablePath?: string; launchUri?: string; gameVersion?: string; executableVersion?: string; coverPath?: string; heroPath?: string; installed: boolean; modFrameworks: string[] };
type Feature = { id: string; name: string; type: string; defaultHotkey?: string };
type Trainer = { gameId: string; trainerVersion: string; supportedVersions: string[]; features: Feature[] };
type SupportState = "supported" | "unsupported" | "no-trainer" | "unknown" | "incompatible-build" | "incompatible-store" | "update-required";
type Game = { modXGameId: string; title: string; identifiers: Record<string, string>; installations: Installation[]; catalogueGameId?: string; supportState: SupportState; supportReason?: string; coverPath?: string; heroPath?: string; trainer?: Trainer; compatibility: SupportState };
type ProviderStatus = { source: string; count: number; error?: string };
type Snapshot = { games: Game[]; providers: ProviderStatus[]; installationCount: number; uniqueGameCount: number; scannedAt: number };
type CatalogueRefresh = { updated: boolean; snapshot: Snapshot };
type LibraryPage = "library" | "settings";
type GameContextMenu = { game: Game; x: number; y: number };
type LibraryToolsMenu = { x: number; y: number; expanded: boolean };
type ScanNotice = { id: number; scannedGames: number; compatibleGames: number };
type EmulatorCheat = { id: string; gameId: string; title: string; platform: string; emulator: string; version: string; filename: string; sha256: string; fileSize: number; cheatCount: number };

const sourceName: Record<string, string> = { steam: "Steam", epic: "Epic Games", gog: "GOG", ubisoft: "Ubisoft Connect", ea: "EA app", xbox: "Xbox / Game Pass", "microsoft-store": "Microsoft Store", battlenet: "Battle.net", rockstar: "Rockstar", custom: "Manual" };
const sourceOrder: Source[] = ["steam", "epic", "xbox", "microsoft-store", "gog", "ubisoft", "ea", "battlenet", "rockstar", "custom"];

function gameSources(game: { installations: Array<{ source: string }> }) {
  const sources = [...new Set(game.installations.map(installation => installation.source))]
    .sort((left, right) => sourceOrder.indexOf(left as Source) - sourceOrder.indexOf(right as Source));
  return sources.map(source => sourceName[source] ?? source).join(" + ");
}

function isEmulatorGame(game: Game) {
  return game.installations.some(installation => installation.source === "custom" && !installation.executablePath?.toLowerCase().endsWith(".exe"));
}

function supportLabel(game: { supportState: string }) {
  switch (game.supportState) {
    case "supported": return "Trainer available";
    case "unsupported": return "Unsupported by Mod X";
    case "no-trainer": return "No trainer available";
    case "incompatible-build": return "Installed build not supported";
    case "incompatible-store": return "Store version not supported";
    case "update-required": return "Version check required";
    default: return "Support information unavailable";
  }
}

function supportDetail(game: Game) {
  if (game.supportState === "unsupported") return "The Mod X catalogue explicitly marks this game as unsupported.";
  if (game.supportState === "unknown") return "Mod X does not currently have authoritative support information for this game.";
  if (game.supportState === "no-trainer") return "This is a known Mod X game, but no official trainer is currently available.";
  if (game.supportState === "incompatible-store") return "The game is known, but the installed storefront distribution is not compatible with the current trainer.";
  if (game.supportState === "incompatible-build") return "The installed game build does not match a supported trainer build.";
  if (game.supportState === "update-required") return "Mod X could not verify this installed build against the current trainer manifest.";
  return "The installed distribution and build match the official Mod X trainer manifest.";
}

function useArtworkUrl(path?: string) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = () => setRevision(value => value + 1);
    window.addEventListener("modx-artwork-refreshed", changed);
    return () => window.removeEventListener("modx-artwork-refreshed", changed);
  }, []);
  useEffect(() => {
    let active = true;
    setUrl(undefined);
    setFailed(false);
    if (!path) return () => { active = false; };
    void invoke<string>("read_artwork_asset", { path }).then(value => {
      if (active) setUrl(value);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [path, revision]);
  return { url, failed };
}

function GameArtwork({ path, title }: { path?: string; title: string }) {
  const { url, failed } = useArtworkUrl(path);
  if (!path || failed) {
    return <span className="artwork-placeholder" role="img" aria-label={`${title} title tile`}><strong>{title}</strong></span>;
  }
  if (!url) return <span className="artwork-placeholder artwork-loading" aria-label={`Loading artwork for ${title}`} />;
  return <img src={url} alt={`${title} cover`} />;
}

function launchTarget(game: Game) {
  return game.installations.find(item => item.installed && (item.launchUri || item.executablePath));
}

export function QuickLaunch({ history, games, launch }: {
  history: string[];
  games: Game[];
  launch: (game: Game) => void;
}) {
  const available = new Map(games.filter(launchTarget).map(game => [game.modXGameId, game]));
  const recent = history.flatMap(id => available.get(id) ?? []);
  return <section className="quick-launch" aria-labelledby="quick-launch-title">
    <div className="nav-label" id="quick-launch-title">QUICK LAUNCH</div>
    {recent.length ? <nav aria-label="Recently launched games">
      {recent.map(game => <button key={game.modXGameId} title={game.title}
        aria-label={"Launch " + game.title} onClick={() => launch(game)}>
        <span className="quick-cover" aria-hidden="true"><GameArtwork path={game.coverPath} title={game.title} /></span>
        <span className="quick-title">{game.title}</span>
      </button>)}
    </nav> : <p>Launch a game to see it here.</p>}
  </section>;
}

export default function App() {
  const theme = useTheme();
  const locale = useLocale();
  const updater = useUpdater();
  const [library, setLibrary] = useState<Snapshot>();
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<Game>();
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<string>();
  const [scanning, setScanning] = useState(true);
  const [enabled, setEnabled] = useState<Record<string, Record<string, boolean>>>({});
  const [page, setPage] = useState<LibraryPage>("library");
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [hiddenReady, setHiddenReady] = useState(false);
  const [contextMenu, setContextMenu] = useState<GameContextMenu>();
  const [toolsMenu, setToolsMenu] = useState<LibraryToolsMenu>();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkSelection, setBulkSelection] = useState<Set<string>>(new Set());
  const [restoreAllOpen, setRestoreAllOpen] = useState(false);

  const [scanNotice, setScanNotice] = useState<ScanNotice>();

  const showScanNotice = useCallback((snapshot: Snapshot) => {
    setScanNotice({
      id: Date.now(),
      scannedGames: snapshot.games.length,
      compatibleGames: snapshot.games.filter(game => game.supportState === "supported" && game.compatibility === "supported" && Boolean(game.trainer)).length,
    });
  }, []);

  async function refresh(showNotice = true) {
    if (scanning && library) return;
    setScanning(true);
    setMessage(undefined);
    try {
      const next = await invoke<Snapshot>("scan_installed_library");
      setLibrary(next);
      if (showNotice) showScanNotice(next);
      setSelected(current => current ? next.games.find(game => game.modXGameId === current.modXGameId) : undefined);
    } catch (error) {
      setMessage(String(error));
    } finally {
      setScanning(false);
    }
  }

  async function refreshCatalogue(showProgress: boolean, showNotice = showProgress) {
    if (showProgress) {
      setScanning(true);
      setMessage(undefined);
    }
    try {
      const result = await invoke<CatalogueRefresh>("refresh_catalogue_and_library");
      setLibrary(result.snapshot);
      window.dispatchEvent(new Event("modx-artwork-refreshed"));
      if (showNotice) showScanNotice(result.snapshot);
      setSelected(current => current ? result.snapshot.games.find(game => game.modXGameId === current.modXGameId) : undefined);
      if (showProgress) setMessage(result.updated ? "The Mod X catalogue and library were updated." : "Library refreshed using the current Mod X catalogue.");
    } catch (error) {
      if (showProgress) setMessage(String(error));
    } finally {
      if (showProgress) setScanning(false);
    }
  }

  useEffect(() => {
    void invoke("frontend_ready");
    void invoke<string[]>("get_recent_games").then(setRecentIds).catch(error => setMessage(String(error)));
    void invoke<string[]>("get_hidden_games")
      .then(ids => setHiddenIds(new Set(ids)))
      .catch(error => setMessage(String(error)))
      .finally(() => setHiddenReady(true));
    void refresh(false).then(() => refreshCatalogue(false, true));
  }, []);
  useEffect(() => {
    if (!scanNotice) return;
    const timer = window.setTimeout(() => setScanNotice(current => current?.id === scanNotice.id ? undefined : current), 10000);
    return () => window.clearTimeout(timer);
  }, [scanNotice]);
  useEffect(() => {
    if (!contextMenu && !toolsMenu) return;
    const close = () => { setContextMenu(undefined); setToolsMenu(undefined); };
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("click", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", keydown);
    };
  }, [contextMenu, toolsMenu]);

  const visibleLibrary = useMemo(() => library?.games.filter(game => !hiddenIds.has(game.modXGameId)) ?? [], [library, hiddenIds]);
  const games = useMemo(() => visibleLibrary.filter(game => game.title.toLowerCase().includes(query.toLowerCase())), [visibleLibrary, query]);
  useEffect(() => {
    const unlisten = listen<string>("overlay-error", e => setMessage(e.payload));
    void invoke("overlay_config").catch(e => setMessage(String(e)));
    return () => { void unlisten.then(stop => stop()); };
  }, []);
  const unsupportedGames = useMemo(() => visibleLibrary.filter(game => game.supportState === "unsupported"), [visibleLibrary]);
  const hiddenGames = useMemo(() => library?.games.filter(game => hiddenIds.has(game.modXGameId)) ?? [], [library, hiddenIds]);

  async function hide(gameIds: string[]) {
    try {
      const stored = await invoke<string[]>("hide_games", { gameIds });
      setHiddenIds(new Set(stored));
      setSelected(current => current && stored.includes(current.modXGameId) ? undefined : current);
      setMessage(`${gameIds.length} unsupported game${gameIds.length === 1 ? "" : "s"} hidden from the library.`);
      return true;
    } catch (error) {
      setMessage(`Could not hide the selected game${gameIds.length === 1 ? "" : "s"}: ${String(error)}`);
      return false;
    }
  }

  async function restore(gameId: string) {
    try {
      setHiddenIds(new Set(await invoke<string[]>("restore_hidden_game", { gameId })));
      setMessage("Game restored to the library.");
    } catch (error) {
      setMessage(`Could not restore the game: ${String(error)}`);
    }
  }

  async function restoreAll() {
    try {
      setHiddenIds(new Set(await invoke<string[]>("restore_all_hidden_games")));
      setRestoreAllOpen(false);
      setMessage("All hidden games were restored to the library.");
    } catch (error) {
      setMessage(`Could not restore hidden games: ${String(error)}`);
    }
  }

  function openBulk() {
    setContextMenu(undefined);
    setBulkSelection(new Set());
    setBulkOpen(true);
  }

  function openGameContext(event: React.MouseEvent, game: Game) {
    event.preventDefault();
    event.stopPropagation();
    setToolsMenu(undefined);
    if (game.supportState !== "unsupported") {
      setContextMenu(undefined);
      return;
    }
    setContextMenu({
      game,
      x: Math.min(event.clientX, window.innerWidth - 215),
      y: Math.min(event.clientY, window.innerHeight - 100),
    });
  }

  function openLibraryTools(event: React.MouseEvent) {
    event.preventDefault();
    setContextMenu(undefined);
    setToolsMenu({
      x: Math.min(event.clientX, window.innerWidth - 430),
      y: Math.min(event.clientY, window.innerHeight - 90),
      expanded: false,
    });
  }

  async function addManual() {
    const path = await open({ multiple: false, directory: false, title: "Choose a game file" });
    if (typeof path !== "string") return;
    setScanning(true);
    try {
      const next = await invoke<Snapshot>("add_manual_installed_game", { executablePath: path });
      setLibrary(next);
      showScanNotice(next);
      setMessage("Game added. Mod X also refreshed the automatic library.");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setScanning(false);
    }
  }

  async function refreshArtwork() {
    setScanning(true);
    try {
      const next = await invoke<Snapshot>("refresh_game_artwork");
      setLibrary(next);
      window.dispatchEvent(new Event("modx-artwork-refreshed"));
      setSelected(current => current ? next.games.find(game => game.modXGameId === current.modXGameId) : undefined);
      setMessage("Official storefront artwork was refreshed.");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setScanning(false);
    }
  }

  async function chooseCover(game: Game) {
    const path = await open({ multiple: false, directory: false, title: "Choose a portrait cover", filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }] });
    if (typeof path !== "string") return;
    setScanning(true);
    try {
      const next = await invoke<Snapshot>("set_library_cover", { gameId: game.modXGameId, imagePath: path });
      setLibrary(next);
      setSelected(next.games.find(item => item.modXGameId === game.modXGameId));
      window.dispatchEvent(new Event("modx-artwork-refreshed"));
    } catch (error) { setMessage(String(error)); }
    finally { setScanning(false); }
  }

  async function launch(game: Game) {
    const target = launchTarget(game);
    if (!target) {
      setMessage("No launch target is available for this installation.");
      return;
    }
    try {
      setRecentIds(await invoke<string[]>("launch_detected_installation", { installationId: target.id }));
    } catch (error) {
      setMessage(String(error));
    }
  }

  if (!library || !hiddenReady || !theme.ready || !locale.ready) return <div className="scan-screen">{updater.prompt}<img src={modxIcon} /><div className="scan-spinner" /><h1>Scanning installed games…</h1><p>Checking launcher manifests, registries and Windows packages.</p></div>;

  return <div className="auto-shell">
    {updater.prompt}
    {page === "library" && <LibraryDrops gameId={selected?.modXGameId} />}
    <aside className="auto-sidebar">
      <div className="brand"><div className="mark"><img src={modxIcon} /></div><span>Mod X</span></div>
      <div className="nav-label">LIBRARY</div>
      <nav><button className={page === "library" && !selected ? "active" : ""} onClick={() => { setPage("library"); setSelected(undefined); }}><span>Games</span><b>{visibleLibrary.length}</b></button></nav>

      <QuickLaunch history={recentIds} games={visibleLibrary} launch={launch} />
      <div className="settings-standalone">
        <div className="nav-label">SETTINGS</div>
        <nav><button className={page === "settings" ? "active" : ""} onClick={() => { setPage("settings"); setSelected(undefined); }}><span>Settings</span></button></nav>
      </div>
    </aside>
    <main className="auto-main">
      {message && <div className="global-message"><span>{message}</span><button onClick={() => setMessage(undefined)}>×</button></div>}
      {scanNotice && <div className="scan-notification" role="status" aria-live="polite">
        <span className="scan-notification-icon">✓</span>
        <span><strong>Game scan complete</strong><small>{scanNotice.scannedGames} game{scanNotice.scannedGames === 1 ? "" : "s"} scanned · {scanNotice.compatibleGames} compatible with Mod X</small></span>
        <button aria-label="Dismiss scan notification" onClick={() => setScanNotice(undefined)}>×</button>
      </div>}
      {page === "settings"
        ? <SettingsPage games={hiddenGames} hiddenCount={hiddenIds.size} onRestore={gameId => void restore(gameId)} onRestoreAll={() => setRestoreAllOpen(true)} renderArtwork={game => <GameArtwork path={game.coverPath} title={game.title} />} sourceLabel={gameSources} statusLabel={supportLabel} theme={theme.preference} onThemeChange={async preference => { try { await theme.changeTheme(preference); } catch (error) { setMessage(`Could not save the theme: ${String(error)}`); } }} locale={locale} version={updater.version} />
        : selected
        ? <Details key={selected.modXGameId} game={selected} enabled={enabled[selected.modXGameId] ?? {}} setEnabled={value => setEnabled(current => ({...current, [selected.modXGameId]: value}))} onBack={() => { setSelected(undefined);  }} onLaunch={() => void launch(selected)} onRefreshArtwork={() => void refreshArtwork()} onChooseCover={() => void chooseCover(selected)} refreshing={scanning} />
        : <>
          <header className="topbar"><div><span>MOD X LIBRARY</span><strong>Games</strong></div><div className="library-header-actions"><button className="refresh-button" disabled={scanning} onClick={() => void refreshCatalogue(true)}>{scanning ? "Scanning…" : "Refresh library"}</button><button className="refresh-button" disabled={scanning} onClick={() => void addManual()}>Add game</button></div></header>
          <section className="auto-library" onContextMenu={openLibraryTools}>
            <div className="library-summary"><div><h1>Your games are ready</h1><p>{visibleLibrary.length} games shown{hiddenIds.size ? ` · ${hiddenIds.size} hidden` : ""}</p></div></div>
            <label className="library-search"><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search installed games" /><kbd>{games.length}</kbd></label>
            {games.length
              ? <div className="cover-grid">{games.map(game => <button className="cover-card" onContextMenu={event => openGameContext(event, game)} onClick={() => setSelected(game)} key={game.modXGameId}>
                <div className="cover-art"><GameArtwork path={game.coverPath} title={game.title} /><em className={`support-dot ${game.compatibility}`} /></div>
                <strong>{game.title}</strong>
                <span className="card-source">{gameSources(game)}</span>
                <small>{supportLabel(game)}</small>
              </button>)}</div>
              : <div className="empty-library"><h2>{query ? "No matching games" : "No installed games detected"}</h2><p>Mod X scanned the configured launchers automatically. Use Refresh after installing a game, or add an executable manually as a fallback.</p></div>}
          </section>
        </>}
    </main>
    {contextMenu && <div className="game-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} onClick={event => event.stopPropagation()}>
      <button onClick={() => { const id = contextMenu.game.modXGameId; setContextMenu(undefined); void hide([id]); }}>Hide from library</button>
      <button onClick={openBulk}>Select multiple to hide…</button>
    </div>}
    {toolsMenu && <div className="game-context-menu library-tools-menu" style={{ left: toolsMenu.x, top: toolsMenu.y }} onClick={event => event.stopPropagation()}>
      <button className="more-tools-trigger" onClick={() => setToolsMenu(current => current ? { ...current, expanded: !current.expanded } : current)}><span>More Tools</span><b>›</b></button>
      {toolsMenu.expanded && <div className="library-tools-submenu"><button onClick={() => { setToolsMenu(undefined); void addManual(); }}>Add Game Manually</button></div>}
    </div>}
    {bulkOpen && <div className="modal-backdrop" onMouseDown={() => setBulkOpen(false)}>
      <section className="unsupported-modal" onMouseDown={event => event.stopPropagation()}>
        <header><div><span>LIBRARY VISIBILITY</span><h2>Manage unsupported games</h2><p>Select the unsupported titles you want to hide, then click Apply.</p></div><button aria-label="Close" onClick={() => setBulkOpen(false)}>×</button></header>
        <div className="bulk-toolbar"><button onClick={() => setBulkSelection(new Set(unsupportedGames.map(game => game.modXGameId)))}>Select all unsupported</button><button onClick={() => setBulkSelection(new Set())}>Clear</button><span>{bulkSelection.size} selected</span></div>
        <div className="unsupported-list">{unsupportedGames.map(game => <label className={bulkSelection.has(game.modXGameId) ? "selected" : ""} key={game.modXGameId}>
          <input type="checkbox" checked={bulkSelection.has(game.modXGameId)} onChange={() => setBulkSelection(current => { const next = new Set(current); if (next.has(game.modXGameId)) next.delete(game.modXGameId); else next.add(game.modXGameId); return next; })} />
          <div className="bulk-cover"><GameArtwork path={game.coverPath} title={game.title} /></div><span><strong>{game.title}</strong><small>{gameSources(game)} · {supportLabel(game)}</small></span>
        </label>)}</div>
        <footer><button onClick={() => setBulkOpen(false)}>Cancel</button><button className="apply-hide" disabled={bulkSelection.size === 0} onClick={() => void hide([...bulkSelection]).then(success => { if (success) setBulkOpen(false); })}>Apply</button></footer>
      </section>
    </div>}
    {restoreAllOpen && <div className="modal-backdrop" onMouseDown={() => setRestoreAllOpen(false)}><section className="restore-confirm" onMouseDown={event => event.stopPropagation()}><h2>Restore all hidden games?</h2><p>Every hidden game will return to the main library. Its Mod X support status will not change.</p><footer><button onClick={() => setRestoreAllOpen(false)}>Cancel</button><button onClick={() => void restoreAll()}>Restore All</button></footer></section></div>}
  </div>;
}

function EmulatorCheats({ gameId }: { gameId: string }) {
  const [cheats, setCheats] = useState<EmulatorCheat[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [downloading, setDownloading] = useState<string>();
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    let active = true;
    setLoading(true); setError(undefined); setCheats([]);
    void invoke<{ cheats?: EmulatorCheat[] }>("find_emulator_cheats", { gameId })
      .then(result => { if (active) setCheats(result.cheats ?? []); })
      .catch(reason => { if (active) setError(String(reason).toLowerCase().includes("not found") ? "The Emulators catalog service needs its API update before this game ID can be checked." : String(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [gameId]);

  async function download(cheat: EmulatorCheat) {
    setDownloading(cheat.id); setError(undefined); setMessage(undefined);
    try {
      const path = await invoke<string>("download_emulator_cheat", { gameId, cheatId: cheat.id, filename: cheat.filename, expectedSha256: cheat.sha256 });
      setMessage(`JSON cheat saved to ${path}`);
    } catch (reason) { setError(String(reason)); }
    finally { setDownloading(undefined); }
  }

  return <section className="emulator-cheats">
    <header><div><span>SEPARATE CATALOG · JSON</span><h2>Emulator cheats</h2><p>Matched using game ID <code>{gameId}</code></p></div><span>{loading ? "Checking…" : `${cheats.length} available`}</span></header>
    {error && <p className="emulator-cheat-message error" role="alert">{error}</p>}
    {message && <p className="emulator-cheat-message" role="status">{message}</p>}
    {loading && <div className="emulator-cheat-empty">Checking the emulator catalog for this game ID…</div>}
    {!loading && !error && !cheats.length && <div className="emulator-cheat-empty">No emulator JSON cheats are published for this game ID yet.</div>}
    {cheats.map(cheat => <article className="emulator-cheat-card" key={cheat.id}><div><strong>{cheat.title}</strong><small>{cheat.platform} · {cheat.emulator} · {cheat.version}</small><span>{cheat.cheatCount} cheats · {(cheat.fileSize / 1024).toFixed(1)} KB · {cheat.filename}</span></div><button disabled={downloading === cheat.id} onClick={() => void download(cheat)}>{downloading === cheat.id ? "Downloading…" : "Download JSON"}</button></article>)}
  </section>;
}

export function Details({ game, enabled, setEnabled, onBack, onLaunch, onRefreshArtwork, onChooseCover, refreshing }: { game: Game; enabled: Record<string, boolean>; setEnabled: (value: Record<string, boolean>) => void; onBack: () => void; onLaunch: () => void; onRefreshArtwork: () => void; onChooseCover: () => void; refreshing: boolean }) {
  const [community, setCommunity] = useState(false);
  const installation = game.installations[0];
  const supported = game.compatibility === "supported";
  const watchDogs = supported && game.trainer?.gameId === "watch-dogs";
  const hero = useArtworkUrl(game.heroPath);
  return <div className="detail-page">
    <button className="back-button" onClick={onBack}>← Back to library</button>
    <section className="hero" style={hero.url ? { backgroundImage: `linear-gradient(90deg,rgba(9,11,15,.97),rgba(9,11,15,.35)),url(${hero.url})` } : undefined}>
      <div className="detail-cover"><GameArtwork path={game.coverPath} title={game.title} /></div>
      <div className="detail-copy"><span>{gameSources(game)}</span><h1>{game.title}</h1><p>Version: {installation.gameVersion ?? "Unknown"} · {game.installations.length} installation{game.installations.length === 1 ? "" : "s"}</p><div className={`compatibility ${game.supportState}`}>{supportLabel(game)}</div></div>
      <div className="hero-actions"><button className="artwork-button" disabled={refreshing} onClick={onChooseCover}>Choose cover</button><button className="artwork-button" disabled={refreshing} onClick={onRefreshArtwork}>{refreshing ? "Refreshing…" : "Refresh artwork"}</button><button className="play-button" onClick={onLaunch}>Play</button></div>
    </section>
      <div className="game-choices" role="group" aria-label="Cheat source">
        <button aria-pressed={!community} onClick={() => setCommunity(false)}>Mod X</button>
        <button aria-pressed={community} onClick={() => setCommunity(true)}>Community</button>
      </div>
      {community ? <GameCommunity gameId={game.modXGameId} title={game.title} openBuiltIn={watchDogs ? () => setCommunity(false) : undefined} /> : <>
      {isEmulatorGame(game) && <EmulatorCheats gameId={game.identifiers.custom ?? game.modXGameId.split(":").slice(1).join(":")} />}
      {watchDogs ? <WatchDogs /> : <section className="trainer-panel"><header><div><h2>Mod X cheats</h2><p>{game.trainer ? `Trainer ${game.trainer.trainerVersion}` : game.catalogueGameId ? "Official Mod X catalogue record" : "Built-in cheats tested by Mod X"}</p></div>{installation.modFrameworks.length > 0 && <span className="frameworks">{installation.modFrameworks.join(" · ")}</span>}</header>{supported && game.trainer?.features.length ? <CheatList layout={{ groups: [{ label: "", controls: game.trainer.features.map(f => ({ kind: "toggle", binding: f.id, label: f.name, hotkey: f.defaultHotkey ?? f.type })) }] }} switches={enabled} change={setEnabled} /> : <div className="trainer-empty"><h3>{game.trainer ? supportLabel(game) : "No built-in cheats available"}</h3><p>{game.trainer || game.supportState === "unsupported" ? supportDetail(game) : "No tested Mod X cheats have been added for this game yet."}</p></div>}</section>}
      </>}
      <section className="installations"><h2>Installations</h2>{game.installations.map(item => <div key={item.id}><span className="installation-source"><strong>{sourceName[item.source] ?? item.source}</strong><small>Game location</small></span><code title={item.installDirectory || item.launchUri}>{item.installDirectory || item.launchUri || "Location unavailable"}</code><b>{item.installed ? "Installed" : "Unavailable"}</b></div>)}</section>
  </div>;
}
