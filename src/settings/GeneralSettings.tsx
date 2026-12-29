import type { SettingsSection } from "./model";
import type { ThemePreference } from "../theme/useTheme";
import { AppearanceSettings } from "./AppearanceSettings";
import { LanguageSettings } from "./LanguageSettings";
import type { LocaleController } from "../i18n";
import { OverlayShortcutSettings } from "./OverlayShortcutSettings";

export function GeneralSettings({ hiddenCount, onNavigate, theme, onThemeChange, locale }: { hiddenCount: number; onNavigate: (section: SettingsSection) => void; theme: ThemePreference; onThemeChange: (theme: ThemePreference) => Promise<void>; locale: LocaleController }) {
  return <section className="settings-section-content">
    <div className="settings-breadcrumb"><span>Settings</span><b>›</b><strong>{locale.t("settings.general.title")}</strong></div>
    <h1>{locale.t("settings.general.title")}</h1><p className="settings-description">{locale.t("settings.general.description")}</p>
    <OverlayShortcutSettings />
    <AppearanceSettings theme={theme} onChange={onThemeChange} locale={locale} />
    <LanguageSettings locale={locale} />
    <button className="settings-link-card" onClick={() => onNavigate("hidden-games")}><div><h2>{locale.t("settings.hidden.title")}</h2><p>{locale.t("settings.hidden.description")}</p></div><span>{locale.t("settings.hidden.count", { count: hiddenCount })}&nbsp; ›</span></button>
  </section>;
}
