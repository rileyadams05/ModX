import type { SettingsContentProps } from "./model";

export function HiddenGamesSettings({ games, hiddenCount, onRestore, onRestoreAll, renderArtwork, sourceLabel, statusLabel }: SettingsContentProps) {
  return <section className="settings-section-content hidden-games-section">
    <div className="settings-section-heading"><div><div className="settings-breadcrumb"><span>Settings</span><b>›</b><strong>Hidden Games from Library</strong></div><h1>Hidden Games from Library</h1><p className="settings-description">Games you hide from the main library appear here. Restoring a game does not change its Mod X support status.</p></div><div className="hidden-heading-actions"><span>{hiddenCount} hidden</span>{hiddenCount > 0 && <button className="restore-all-button" onClick={onRestoreAll}>Restore All</button>}</div></div>
    {games.length ? <div className="hidden-game-list">{games.map(game => <article key={game.modXGameId}><div className="hidden-cover">{renderArtwork(game)}</div><div><strong>{game.title}</strong><span>{sourceLabel(game)}</span><small className={game.supportState}>{statusLabel(game)}</small></div><button onClick={() => onRestore(game.modXGameId)}>Restore</button></article>)}</div>
      : <div className="empty-hidden"><h2>No currently installed hidden games</h2><p>{hiddenCount ? `${hiddenCount} saved hidden preference${hiddenCount === 1 ? " is" : "s are"} for games that are not currently installed.` : "Unsupported games you hide will appear here."}</p></div>}
  </section>;
}
