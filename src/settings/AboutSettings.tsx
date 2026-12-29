export function AboutSettings({ version }: { version?: string }) {
  return <section className="settings-section-content">
    <div className="settings-breadcrumb"><span>Settings</span><b>›</b><strong>About</strong></div>
    <h1>About</h1><p className="settings-description">Information about this Mod X installation.</p>
    <div className="settings-option-card"><div><h2>Mod X</h2><p>Desktop game library and trainer manager.</p></div><span className="settings-value">Version {version ?? "Loading…"}</span></div>
  </section>;
}
