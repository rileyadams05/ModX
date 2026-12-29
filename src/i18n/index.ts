import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import english from "./locales/en/common.json";
import australianEnglish from "./locales/en-AU/overrides.json";
import britishEnglish from "./locales/en-GB/overrides.json";
import americanEnglish from "./locales/en-US/overrides.json";

type Messages = Record<string, string>;

const regionalMessages: Record<string, Messages> = {
  "en-AU": australianEnglish,
  "en-GB": britishEnglish,
  "en-US": americanEnglish,
};

const fallbackLocales = ["en-AU", "en-CA", "en-GB", "en-IE", "en-IN", "en-NZ", "en-PH", "en-SG", "en-US", "en-ZA"];

export type LocalePreference = string;

function canonicalLocale(value: string) {
  try {
    return Intl.getCanonicalLocales(value)[0] ?? "en";
  } catch {
    return "en";
  }
}

function systemLocale() {
  return canonicalLocale(navigator.languages[0] ?? navigator.language ?? "en");
}

function localeDisplayName(locale: string, displayLocale = "en") {
  try {
    const parsed = new Intl.Locale(locale);
    if (!parsed.region || !/^[A-Z]{2}$/.test(parsed.region)) return undefined;
    const language = new Intl.DisplayNames([displayLocale], { type: "language" }).of(parsed.language) ?? parsed.language;
    if (language.toLocaleLowerCase() === parsed.language.toLocaleLowerCase()) return undefined;
    const details: string[] = [];
    if (parsed.script) details.push(new Intl.DisplayNames([displayLocale], { type: "script" }).of(parsed.script) ?? parsed.script);
    if (parsed.region) details.push(new Intl.DisplayNames([displayLocale], { type: "region" }).of(parsed.region) ?? parsed.region);
    return details.length ? `${language} (${details.join(", ")})` : language;
  } catch {
    return undefined;
  }
}

export type LocaleController = {
  preference: LocalePreference;
  resolvedLocale: string;
  systemLocaleLabel: string;
  availableLocales: Array<{ id: string; label: string }>;
  ready: boolean;
  t: (key: string, values?: Record<string, string | number>) => string;
  formatDate: (value: Date | number) => string;
  formatNumber: (value: number) => string;
  changeLocale: (locale: LocalePreference) => Promise<void>;
};

export function useLocale(): LocaleController {
  const [preference, setPreference] = useState<LocalePreference>("en-AU");
  const [availableLocaleIds, setAvailableLocaleIds] = useState<string[]>(fallbackLocales);
  const [ready, setReady] = useState(false);
  const resolvedLocale = preference === "system" ? systemLocale() : preference;

  useEffect(() => {
    void Promise.all([invoke<string>("get_locale_preference"), invoke<string[]>("get_available_locales")])
      .then(([value, locales]) => {
        setAvailableLocaleIds(locales.length ? locales : fallbackLocales);
        setPreference(value);
      })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    document.documentElement.lang = resolvedLocale;
  }, [resolvedLocale]);

  return useMemo(() => {
    const language = resolvedLocale.split("-")[0];
    const regional = regionalMessages[resolvedLocale] ?? {};
    const languageMessages: Messages = language === "en" ? english : {};
    const collator = new Intl.Collator(resolvedLocale, { sensitivity: "base" });
    const availableLocales = availableLocaleIds
      .map(id => ({ id, label: localeDisplayName(id, resolvedLocale) }))
      .filter((option): option is { id: string; label: string } => Boolean(option.label))
      .sort((left, right) => collator.compare(left.label, right.label));
    const t = (key: string, values: Record<string, string | number> = {}) => {
      const template = regional[key] ?? languageMessages[key] ?? english[key as keyof typeof english] ?? key;
      return Object.entries(values).reduce((result, [name, value]) => result.split(`{${name}}`).join(String(value)), template);
    };
    return {
      preference,
      resolvedLocale,
      systemLocaleLabel: localeDisplayName(systemLocale(), resolvedLocale) ?? systemLocale(),
      availableLocales,
      ready,
      t,
      formatDate: (value: Date | number) => new Intl.DateTimeFormat(resolvedLocale, { dateStyle: "short", timeStyle: "short" }).format(value),
      formatNumber: (value: number) => new Intl.NumberFormat(resolvedLocale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value),
      changeLocale: async (next: LocalePreference) => {
        const previous = preference;
        setPreference(next);
        try {
          await invoke("set_locale_preference", { locale: next });
        } catch (error) {
          setPreference(previous);
          throw error;
        }
      },
    };
  }, [availableLocaleIds, preference, ready, resolvedLocale]);
}
