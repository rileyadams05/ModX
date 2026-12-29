import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export type ThemePreference = "system" | "light" | "dark";

function resolvedTheme(preference: ThemePreference, systemDark: boolean) {
  return preference === "system" ? (systemDark ? "dark" : "light") : preference;
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>("system");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void invoke<ThemePreference>("get_theme_preference")
      .then(setPreference)
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => { document.documentElement.dataset.theme = resolvedTheme(preference, media.matches); };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference]);

  async function changeTheme(next: ThemePreference) {
    const previous = preference;
    setPreference(next);
    try {
      await invoke("set_theme_preference", { theme: next });
    } catch (error) {
      setPreference(previous);
      throw error;
    }
  }

  return { preference, ready, changeTheme };
}
