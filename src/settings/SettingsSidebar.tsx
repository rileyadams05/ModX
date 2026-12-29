import type { SettingsSection } from "./model";

const sections: Array<{ id: SettingsSection; label: string; description: string }> = [
  { id: "general", label: "General", description: "Application preferences" },
  { id: "about", label: "About", description: "Version and application information" },
];

export function SettingsSidebar({ current, onChange }: { current: SettingsSection; onChange: (section: SettingsSection) => void }) {
  return <nav className="settings-subnav" aria-label="Settings sections">
    {sections.map(section => <button className={current === section.id ? "active" : ""} onClick={() => onChange(section.id)} key={section.id}>
      <strong>{section.label}</strong><small>{section.description}</small>
    </button>)}
  </nav>;
}
