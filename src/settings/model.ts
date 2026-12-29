import type { ReactNode } from "react";
import type { ThemePreference } from "../theme/useTheme";
import type { LocaleController } from "../i18n";

export type SettingsSection = "general" | "hidden-games" | "about";

export type SettingsGame = {
  modXGameId: string;
  title: string;
  coverPath?: string;
  supportState: string;
  installations: Array<{ source: string }>;
};

export type SettingsContentProps = {
  games: SettingsGame[];
  hiddenCount: number;
  onRestore: (gameId: string) => void;
  onRestoreAll: () => void;
  renderArtwork: (game: SettingsGame) => ReactNode;
  sourceLabel: (game: SettingsGame) => string;
  statusLabel: (game: SettingsGame) => string;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  locale: LocaleController;
  version?: string;
};
