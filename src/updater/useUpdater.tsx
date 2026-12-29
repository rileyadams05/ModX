import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { startupUpdate } from "./updateService";

export function useUpdater() {
  const [version, setVersion] = useState<string>();
  const [ready, setReady] = useState<Awaited<ReturnType<typeof startupUpdate>>>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void getVersion().then(setVersion).catch(() => setVersion("Unavailable"));
    void startupUpdate(() => invoke("discover_latest_release"), () => check({ timeout: 15000 }), relaunch)
      .then(setReady).catch(error => console.warn("Startup update skipped", error));
  }, []);
  return {
    version,
    prompt: ready && <div className="modal-backdrop">
      <section role="dialog" aria-modal="true" aria-labelledby="update-title" className="dialog-surface startup-dialog">
        <h2 id="update-title">Mod X {ready.version} is ready</h2>
        <p>{failed ? "Installation failed. Mod X will check again on next launch." :
          "Save your work. Mod X will close and install the signed update automatically."}</p>
        <div className="dialog-actions">
          <button disabled={busy} onClick={() => { setReady(undefined); void ready.later(); }}>Later</button>
          {!failed && <button disabled={busy} onClick={async () => {
            setBusy(true);
            try { await ready.install(); } catch { setFailed(true); setBusy(false); }
          }}>{busy ? "Installing…" : "Restart and install"}</button>}
        </div>
      </section>
    </div>,
  };
}
