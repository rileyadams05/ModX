import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import manifest from "../src-tauri/watchdogs/modx.json";
import { useTrainer } from "./WatchDogs";
import icon from "./assets/modx-icon.png";
import "./TrainerOverlay.css";

const watchGroups = manifest.layout.groups;
type Group = {label:string;controls:{label:string;kind:"toggle"|"apply"|"slider"|"stepper";binding:string}[]};
type Target = { title:string; executable:string; game_id:string };
type CommunityPack = {enabled:boolean;entry:{manifest:{name:string;layout?:{groups:Group[]};overlay?:{title:string;accent:string;background:string;text:string;row_height:number}}}};
const groupsFor = (target?: Target, packs:CommunityPack[]=[]): Group[] => {
  const enabled=packs.filter(p=>p.enabled && p.entry.manifest.layout);
  if(enabled.length) return enabled.flatMap(p=>p.entry.manifest.layout!.groups.map(g=>({...g,label:p.entry.manifest.name+" · "+g.label})));
  return target?.game_id === "watch-dogs" ? watchGroups as Group[] : [];
};
type Cursor = { group: number | null; index: number };
export const home: Cursor = { group: null, index: 0 };
type Action = "up" | "down" | "select" | "back" | "close" | "right";

export function navigate(cursor: Cursor, action: Action, mask: number, groups: Group[] = watchGroups as Group[]) {
  const { group, index } = cursor;
  const category = group === null ? null : groups[group];
  const count = category?.controls.length ?? groups.length;
  if (action === "close" || (action === "back" && group === null)) return { close: true };
  if (count === 0) return {};
  if (action === "back") return { cursor: { group: null, index: group ?? 0 } };
  if (action === "up" || action === "down") {
    return { cursor: { group, index: (index + count + (action === "up" ? -1 : 1)) % count } };
  }
  if (!category) return { cursor: { group: index, index: 0 } };
  if (action === "right") return { cursor: { group, index: (index + 1) % count } };
  const control = category.controls[index];
  const id = Number(control.binding);
  const apply = control.kind === "apply";
  return { command: { id, on: apply || !(mask & (1 << id)), label: control.label, apply } };
}

export function padAction(buttons: readonly boolean[], previous: readonly boolean[]) {
  const mapping: [number, Action][] = [[1,"back"],[12,"up"],[13,"down"],[14,"back"],[15,"right"],[0,"select"]];
  return mapping.find(([i]) => buttons[i] && !previous[i])?.[1];
}

export function TrainerOverlay() {
  const trainer = useTrainer();
  const [cursor, setCursor] = useState(home);
  const [shortcut,setShortcut] = useState("F8");
  const [target,setTarget] = useState<Target>();
  const [packages,setPackages] = useState<CommunityPack[]>([]);
  const groups = groupsFor(target,packages);
  useEffect(()=>{void invoke<Target>("overlay_target").then(setTarget); void invoke<{label:string}>("overlay_shortcut_get").then(v=>setShortcut(v.label));},[]);
  useEffect(()=>{if(target) void invoke<CommunityPack[]>("installed_packages",{gameId:target.game_id}).then(setPackages).catch(()=>setPackages([]));},[target]);
  const controller = false;
  const closing = useRef(false);
  const handle = (action: Action, from = cursor) => {
    if (closing.current) return;
    const next = navigate(from, action, trainer.mask, groups);
    if (next.close) {
      closing.current = true;
      void invoke("overlay_close").catch(() => { closing.current = false; });
    } else if (next.cursor) setCursor(next.cursor);
    else if (next.command && !packages.some(p=>p.enabled && p.entry.manifest.layout) && trainer.ready && !trainer.busy && !trainer.pollError) {
      const { id, on, label, apply } = next.command;
      void trainer.send(id,on,label,apply);
    }
  };
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    const stop = listen<Action>("overlay-nav", event => latest.current(event.payload));
    return () => { void stop.then(unlisten => unlisten()); };
  }, []);
  useEffect(() => {
    document.querySelector(".mx-items [aria-current=true]")?.scrollIntoView({block:"nearest"});
  }, [cursor]);
  return <OverlayPanel {...trainer} cursor={cursor} shortcut={shortcut} target={target} packages={packages} controller={controller}
    choose={index => { const next = { ...cursor, index }; setCursor(next); handle("select", next); }}
    close={() => handle("close")} back={() => handle("back")} />;
}

type Props = Omit<ReturnType<typeof useTrainer>, "send"> & {
  cursor: Cursor; shortcut: string; target?: Target; packages?: CommunityPack[]; controller: boolean;
  choose: (index: number) => void; close: () => void; back: () => void;
};
export function OverlayPanel({cursor, shortcut, target, packages=[], mask, ready, busy, feedback, pollError, choose, close, back}: Props) {
  const groups = groupsFor(target,packages);
  const community=packages.some(p=>p.enabled && p.entry.manifest.layout);
  const appearance=packages.find(p=>p.enabled && p.entry.manifest.layout && p.entry.manifest.overlay)?.entry.manifest.overlay;
  const style=appearance ? {"--mx-accent":appearance.accent,"--mx-background":appearance.background,"--mx-text":appearance.text,"--mx-row-height":appearance.row_height+"px"} as React.CSSProperties : undefined;
  const group = cursor.group === null ? null : groups[cursor.group];
  const rows = group?.controls ?? groups;
  const count = community ? 0 : groups.flatMap(g => g.controls).filter(c => c.kind === "toggle" && (mask & (1 << Number(c.binding)))).length;
  const selected = group?.controls[cursor.index];
  const notice = feedback?.id === Number(selected?.binding) ? feedback : undefined;
  const help = community ? "Community layout preview. Open a compatible loader to use this package." : !selected ? "Select a category to see its controls." : selected.kind === "apply"
    ? "Apply " + selected.label + " once. This may change saved progress."
    : "Turn " + selected.label + (mask & (1 << Number(selected.binding)) ? " off." : " on.");
  return <section className="mx-panel" style={style} aria-label="Mod X game overlay">
    <header><img src={icon} alt=""/><div><strong>{appearance?.title ?? "Mod X"}</strong><small>{target?.title.toUpperCase() ?? "GAME"} · OFFLINE</small></div>
      <span>{community ? "Preview" : ready ? count + " active" : "Syncing"}</span><button onClick={close} aria-label="Close menu">{shortcut} ×</button></header>
    <div className="mx-heading"><button onClick={back}>{group ? "‹  " + group.label : "Categories"}</button>
      <span>{rows.length ? cursor.index + 1 : 0} / {rows.length}</span></div>
    <div className="mx-items" aria-busy={busy}>{!rows.length && <p className="mx-empty">No built-in cheats for this game yet.</p>}
      {rows.map((row,i) => {
        const control = "binding" in row ? row : null;
        const checked = control?.kind === "toggle" && !!(mask & (1 << Number(control.binding)));
        return <button key={row.label} aria-current={cursor.index===i}
          aria-pressed={control?.kind==="toggle" ? checked : undefined}
          onClick={() => choose(i)}><span>{row.label}</span>
          {"controls" in row ? <small>{row.controls.length}　›</small> :
          <b>{community ? "Preview" : row.kind==="apply" ? "Apply" : !ready ? "…" : checked ? "On" : "Off"}</b>}</button>;
      })}
    </div>
    <div className="mx-response" role={pollError || notice?.error ? "alert" : "status"}>
      {pollError || (busy ? "Updating…" : notice?.text) || help}
    </div>
    <footer>↑ ↓  Move　 Enter  Select　 Backspace  Back</footer>
  </section>;
}
