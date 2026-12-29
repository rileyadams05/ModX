import { useState } from "react";
import { AboutSettings } from "./AboutSettings";
import { GeneralSettings } from "./GeneralSettings";
import { HiddenGamesSettings } from "./HiddenGamesSettings";
import type { SettingsContentProps, SettingsSection } from "./model";
import { SettingsSidebar } from "./SettingsSidebar";

export function SettingsPage(props: SettingsContentProps) {
  const [section, setSection] = useState<SettingsSection>("general");
  return <div className="settings-area">
    <header className="topbar"><div><span>MOD X</span><strong>Settings</strong></div></header>
    <div className="settings-layout">
      <aside><div className="settings-parent-title"><h1>Settings</h1><p>Configure Mod X preferences and application behavior.</p></div><SettingsSidebar current={section} onChange={setSection} /></aside>
      <main>
        {section === "general" && <GeneralSettings hiddenCount={props.hiddenCount} onNavigate={setSection} theme={props.theme} onThemeChange={props.onThemeChange} locale={props.locale} />}
        {section === "hidden-games" && <HiddenGamesSettings {...props} />}
        {section === "about" && <AboutSettings version={props.version} />}
      </main>
    </div>
  </div>;
}
