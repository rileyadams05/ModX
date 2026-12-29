import type { ThemePreference } from "../theme/useTheme";
import type { LocaleController } from "../i18n";

const themes: Array<{ id: ThemePreference; labelKey: string }> = [
  { id: "system", labelKey: "settings.appearance.system" },
  { id: "light", labelKey: "settings.appearance.light" },
  { id: "dark", labelKey: "settings.appearance.dark" },
];

export function AppearanceSettings({ theme, onChange, locale }: { theme: ThemePreference; onChange: (theme: ThemePreference) => Promise<void>; locale: LocaleController }) {
  return <div className="general-setting-card"><div><h2>{locale.t("settings.appearance.title")}</h2><p>{locale.t("settings.appearance.description")}</p></div><div className="theme-choice" role="group" aria-label={locale.t("settings.appearance.theme")}>
    {themes.map(option => <button className={theme === option.id ? "selected" : ""} aria-pressed={theme === option.id} onClick={() => void onChange(option.id)} key={option.id}>{locale.t(option.labelKey)}</button>)}
  </div></div>;
}
