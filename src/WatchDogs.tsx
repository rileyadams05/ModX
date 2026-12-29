import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import manifest from "../src-tauri/watchdogs/modx.json";

type Feedback = { id: number; text: string; error?: boolean };

export function WatchDogs() {
  const state = useTrainer();
  return <WatchDogsPanel {...state} />;
}

export function useTrainer() {
  const [ready, setReady] = useState(false);
  const [mask, setMask] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [pollError, setPollError] = useState("");
  const pending = useRef(false);
  const revision = useRef(0);
  useEffect(() => {
    let disposed = false;
    async function poll() {
      if (pending.current) return;
      const rev = revision.current;
      try {
        const status = await invoke<number>("watch_dogs_control", { id: 0, on: false });
        if (!disposed && rev === revision.current) { setMask(status); setReady(true); setPollError(""); }
      } catch (e) {
        if (!disposed && rev === revision.current) setPollError(String(e));
      }
    }
    void poll();
    const timer = window.setInterval(poll, 800);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);
  async function send(id: number, on: boolean, label: string, apply: boolean) {
    if (pending.current) return;
    pending.current = true;
    revision.current++;
    setBusy(true);
    setFeedback(undefined);
    setPollError("");
    try {
      const status = await invoke<number>("watch_dogs_control", { id, on });
      setMask(status);
      if (apply) setFeedback({ id, text: label + " applied. Reopen Statistics to refresh." });
    } catch (e) {
      setFeedback({ id, text: label + " — " + String(e), error: true });
    } finally { pending.current = false; setBusy(false); }
  }
  return { mask, ready, busy, feedback, pollError, send };
}

export function WatchDogsPanel({ mask, busy, feedback, pollError, send }: {
  mask: number; busy: boolean; feedback?: Feedback; pollError?: string;
  send: (id: number, on: boolean, label: string, apply: boolean) => void;
}) {
  return <section className="trainer-panel">
    <header><div><h2>Mod X cheats</h2><p>Watch Dogs · BUDM4N · Offline single-player only</p></div></header>
    {pollError && <div role="alert" className="trainer-poll-error">{pollError}</div>}
    <div className="feature-list" aria-busy={busy}>
      {manifest.layout.groups.map(group => <section key={group.label}>
        <h3>{group.label}</h3>
        {group.controls.map(({binding, kind, label}) => {
          const id = Number(binding);
          const checked = Boolean(mask & (1 << id));
          const notice = feedback?.id === id ? feedback : undefined;
          const description = notice ? "watch-dogs-feedback-" + binding : undefined;
          return <div key={binding} className="feature watch-dogs-row">
            <div><strong>{label}</strong></div>
            {notice && <span className="trainer-feedback" id={description}
              role={notice.error ? "alert" : "status"} aria-atomic="true">{notice.text}</span>}
            {kind === "apply" ?
              <button type="button" className="apply-control" disabled={busy} aria-describedby={description} aria-label={"Apply " + label}
                onClick={() => void send(id, true, label, true)}>Apply</button> :
              <button type="button" role="switch" className={checked ? "on" : ""} disabled={busy} aria-describedby={description}
                aria-label={label} aria-checked={checked} onClick={() => void send(id, !checked, label, false)}><span /></button>}
          </div>;
        })}
      </section>)}
    </div>
  </section>;
}
