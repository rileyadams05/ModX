import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export type Shortcut = { vk: number; modifiers: number; label: string };

export function capturedShortcut(event: KeyboardEvent): Shortcut | undefined {
  const code=event.code;
  if (/^(Control|Alt|Shift|Meta)/.test(code)) return;
  const f=/^F([1-9]|1[0-9]|2[0-4])$/.exec(code);
  const letter=/^Key([A-Z])$/.exec(code);
  const digit=/^Digit([0-9])$/.exec(code);
  const numpad=/^Numpad([0-9])$/.exec(code);
  const other: Record<string,number>={
    Space:32,Tab:9,ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39,
    Enter:13,Backspace:8,Escape:27,Delete:46,Insert:45,Home:36,End:35,
    PageUp:33,PageDown:34,Minus:189,Equal:187,BracketLeft:219,BracketRight:221,
    Backslash:220,Semicolon:186,Quote:222,Comma:188,Period:190,Slash:191,Backquote:192,
  };
  const vk=f ? 111+Number(f[1]) : letter ? letter[1].charCodeAt(0)
    : digit ? 48+Number(digit[1]) : numpad ? 96+Number(numpad[1]) : other[code];
  if (!vk) return;
  const modifiers=(event.ctrlKey ? 2 : 0)|(event.altKey ? 1 : 0)|(event.shiftKey ? 4 : 0);
  if (!modifiers && [8,13,27,37,38,39,40].includes(vk)) return;
  const name=code.startsWith("Key") ? code.slice(3) : code.startsWith("Digit") ? code.slice(5) : code.replace("Arrow","");
  return { vk,modifiers,label:[modifiers&2&&"Ctrl",modifiers&1&&"Alt",modifiers&4&&"Shift",name].filter(Boolean).join(" + ") };
}

export function OverlayShortcutSettings(){
  const [shortcut,setShortcut]=useState<Shortcut>({vk:119,modifiers:0,label:"F8"});
  const [recording,setRecording]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{void invoke<Shortcut>("overlay_shortcut_get").then(setShortcut).catch(e=>setError(String(e)));},[]);
  useEffect(()=>{
    if(!recording)return;
    const press=(event:KeyboardEvent)=>{
      event.preventDefault();event.stopPropagation();
      const next=capturedShortcut(event);
      if(!next)return;
      setRecording(false);
      void invoke("overlay_shortcut_set",{shortcut:next}).then(()=>{setShortcut(next);setError("");}).catch(e=>setError(String(e)));
    };
    window.addEventListener("keydown",press,true);
    return ()=>window.removeEventListener("keydown",press,true);
  },[recording]);
  return <div className="general-setting-card"><div>
    <h2>In-game overlay</h2>
    <p>Launch a game through Mod X, then use this shortcut to open its overlay. Click the shortcut and press a key, with Ctrl, Alt or Shift if you want a combination.</p>
    {error&&<p role="alert">{error}</p>}
  </div><button className="refresh-button" aria-label="Change overlay shortcut"
    aria-live="polite" onClick={()=>setRecording(true)} onBlur={()=>setRecording(false)}>{recording?"Press a key…":shortcut.label}</button></div>;
}
