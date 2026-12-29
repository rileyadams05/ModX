import { useEffect, useMemo, useRef, useState } from "react";
import { type LocaleController, type LocalePreference } from "../i18n";

export function LanguageSettings({ locale }: { locale: LocaleController }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLLabelElement>(null);
  const systemLabel = `${locale.t("settings.language.system")} — ${locale.systemLocaleLabel}`;
  const selectedLabel = locale.preference === "system" ? systemLabel : locale.availableLocales.find(option => option.id === locale.preference)?.label ?? locale.preference;
  const options = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const values = [{ id: "system", label: systemLabel }, ...locale.availableLocales];
    return normalized ? values.filter(option => option.label.toLocaleLowerCase().includes(normalized)) : values;
  }, [locale.availableLocales, query, systemLabel]);

  useEffect(() => {
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", escape); };
  }, []);

  return <div className="general-setting-card language-settings-card">
    <div><h2>{locale.t("settings.language.title")}</h2><p>{locale.t("settings.language.description")}</p><small>{locale.t("settings.language.example")}: {locale.formatDate(new Date())} · {locale.formatNumber(1000.5)}</small></div>
    <label ref={root} className="locale-picker"><span>{locale.t("settings.language.label")}</span><button type="button" className="locale-picker-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => { setOpen(value => !value); setQuery(""); }}><strong>{selectedLabel}</strong><i aria-hidden="true">⌄</i></button>
      {open && <div className="locale-picker-menu"><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search languages and countries" aria-label="Search languages and countries" /><div role="listbox" aria-label={locale.t("settings.language.label")}>
        {options.map(option => <button type="button" role="option" aria-selected={locale.preference === option.id} className={locale.preference === option.id ? "selected" : ""} key={option.id} onClick={() => { void locale.changeLocale(option.id as LocalePreference); setOpen(false); }}>{option.label}</button>)}
        {!options.length && <p>No matching languages or countries</p>}
      </div></div>}
    </label>
  </div>;
}
