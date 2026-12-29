import { useState } from "react";

type Control = {
  kind: "apply" | "toggle" | "slider" | "stepper";
  binding: string;
  label: string;
  hotkey?: string;
  badge?: string;
  min?: number;
  max?: number;
  step?: number | null;
  initial?: boolean | number | null;
};
export type Layout = { groups: { label: string; controls: Control[] }[] };

export type ControlValues = Record<string, number | boolean>;

export function CheatList({ layout, switches, change, onValue }: {
  onValue?: (binding: string, value: number | boolean) => void;
  layout: Layout;
  switches?: Record<string, boolean>;
  change?: (next: Record<string, boolean>) => void;
}) {
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const [numbers, setNumbers] = useState<Record<string, number>>({});
  const current = switches ?? local;
  return <div className="feature-list">{layout.groups.map((group, i) =>
    <section key={i}>
      {group.label && <h3>{group.label}</h3>}
      {group.controls.map(({ binding, kind, label, badge, hotkey, initial, min = 0, max = 0, step: increment }) => {
        const step = increment ?? 1;
        const checked = typeof current[binding] === "boolean" ? current[binding] : initial === true;
        const value = typeof numbers[binding] === "number" ? numbers[binding] : typeof initial === "number" ? initial : min;
        const set = (n: number) => {
          setNumbers({ ...numbers, [binding]: n });
          onValue?.(binding, n);
        };
        return <div key={binding} className="feature">
          <div><strong>{label} {badge && <mark>{badge}</mark>}</strong>{hotkey && <small>{hotkey}</small>}</div>
          {kind === "apply"
            ? <ApplyButton binding={binding} label={label} />
            : kind === "toggle"
            ? <button role="switch" aria-label={label} aria-checked={checked} className={checked ? "on" : ""}
                onClick={() => { (change ?? setLocal)({ ...current, [binding]: !checked }); onValue?.(binding, !checked); }}><span /></button>
            : <div className="numeric">
              {kind === "slider"
                ? <input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={e => set(e.currentTarget.valueAsNumber)} />
                : <button aria-label={"Decrease " + label} disabled={value <= min} onClick={() => set(value - step)}>−</button>}
              <output>{value}</output>
              {kind === "stepper" && <button aria-label={"Increase " + label} disabled={value >= max} onClick={() => set(value + step)}>+</button>}
            </div>}
        </div>;
      })}
    </section>
  )}</div>;
}

function ApplyButton({ binding, label }: { binding: string; label: string }) {
  const [presses, setPresses] = useState(0);
  return <button type="button" className="apply-control" data-binding={binding}
    aria-label={"Apply " + label} onClick={() => setPresses(n => n + 1)}>
    Apply{presses > 0 && <i key={presses} aria-hidden="true">✓</i>}
  </button>;
}
