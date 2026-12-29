import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CheatList } from "../src/CheatList";
import { OverlayPanel } from "../src/TrainerOverlay";
import "../src/App.css";
import "../src/Community.css";
import "../src/TrainerOverlay.css";
import "./studio.css";

type Manifest = { name:string; game:string; game_version:string; author:string; description:string; repository?:string; cheat_file?:string; mod_file?:string; layout?:{bindings:string[];groups:{label:string;controls:{label:string;kind:"toggle"|"apply"|"slider"|"stepper";binding:string}[]}[]}; overlay?:{title:string;accent:string;background:string;text:string;row_height:number;width?:number;height?:number;anchor?:string;margin?:number}; files?:{path:string;role:string}[] };
type Project = {folder?:string;manifest?:Manifest;error?:string};
type Bridge = {
  open:()=>Promise<void>;create:()=>Promise<void>;load:()=>Promise<void>;save:(manifest:Manifest)=>Promise<string>;prompt:()=>Promise<string>;
  githubStatus:()=>Promise<string>;githubLogin:()=>Promise<string>;runningGame:(executable:string)=>Promise<boolean>;
  publish:(options:{repo:string;tag:string})=>Promise<string>;onProject:(listener:(data:Project)=>void)=>()=>void;onGithubProgress:(listener:(data:string)=>void)=>()=>void;
  closeFloating:()=>Promise<void>;
  stopPreview:()=>Promise<void>;
};
declare global { interface Window { modxCreator:Bridge } }

function Studio() {
  const [project,setProject]=useState<Project>({});
  const [raw,setRaw]=useState("");
  const [message,setMessage]=useState("");
  const [github,setGithub]=useState("");
  const [gameExe,setGameExe]=useState(localStorage.getItem("gameExe")||"");
  const [running,setRunning]=useState(false);
  const [tag,setTag]=useState("v1.0.0");
  const [repo,setRepo]=useState("");
  const [cursor,setCursor]=useState({group:null as number|null,index:0});
  useEffect(()=>{
    const off=window.modxCreator.onProject(data=>{setProject(data);if(data.manifest){setRaw(JSON.stringify(data.manifest,null,2));setRepo(data.manifest.repository?.replace("https://github.com/","")||"");}});
    const offProgress=window.modxCreator.onGithubProgress(setMessage);
    void window.modxCreator.githubStatus().then(setGithub);
    void window.modxCreator.load();
    return ()=>{off();offProgress();};
  },[]);
  useEffect(()=>{
    localStorage.setItem("gameExe",gameExe);
    if(!gameExe){setRunning(false);void window.modxCreator.stopPreview();return;}
    const poll=()=>void window.modxCreator.runningGame(gameExe).then(setRunning).catch(()=>setRunning(false));
    poll();const timer=setInterval(poll,2500);return ()=>{clearInterval(timer);void window.modxCreator.stopPreview();};
  },[gameExe]);
  const action=(work:()=>Promise<unknown>)=>void work().then(value=>setMessage(String(value??"Done"))).catch(error=>setMessage(String(error)));
  const draft=(()=>{try{return JSON.parse(raw) as Manifest;}catch{return undefined;}})();
  const m=draft;
  const cheat=!!(m?.cheat_file||m?.files?.some(f=>f.role==="cheat"));
  const mod=!!(m?.mod_file||m?.files?.some(f=>f.role==="mod"));
  const kind=mod?(cheat?"Cheat + mod":"Mod"):"Cheat";
  const packages=m?.layout?[{enabled:true,entry:{manifest:{name:m.name,layout:m.layout,overlay:m.overlay}}}]:[];
  return <div className="studio">
    <aside className="studio-side"><h1>Mod X Creator</h1><p>AI connector and live layout preview</p>
      <button onClick={()=>action(()=>window.modxCreator.open())}>Open creator folder</button> <button onClick={()=>action(()=>window.modxCreator.create())}>New project</button>
      <p className="path">{project.folder||"Choose your AI project folder"}</p>
      <h2>GitHub</h2><p>{github}</p>
      <button onClick={()=>action(async()=>{const result=await window.modxCreator.githubLogin();setGithub(await window.modxCreator.githubStatus());return result;})}>Sign in with GitHub</button>
      <h2>AI handoff</h2><p>Save the design, then give your AI the prompt file and modx.json. Your AI can edit the same file; this preview reloads it automatically.</p>
      <button disabled={!project.folder} onClick={()=>action(()=>window.modxCreator.prompt())}>Save AI prompt</button>
      <h2>Game overlay preview</h2><label>Running game executable<input value={gameExe} onChange={e=>setGameExe(e.target.value)} placeholder="Game.exe"/></label>
      <p>{running?"Game detected · overlay preview available":"Start the game to unlock its overlay preview"}</p>
    </aside>
    <main className="studio-main"><header><div><small>CREATOR PREVIEW</small><h2>{m?.game||"No project open"}</h2></div><button disabled={!draft||!project.folder} onClick={()=>action(()=>window.modxCreator.save(draft!))}>Save design</button></header>
      {message&&<p role="status" className="studio-message">{message}</p>}{project.error&&<p role="alert">{project.error}</p>}
      <div className="studio-grid"><section className="studio-preview topics"><h2>Community cheats and mods</h2><p>Preview of your package inside Mod X</p>
        {m?<article><div><small>{kind} · Game version {m.game_version}</small><h2>{m.name}</h2><span>By {m.author}</span></div><strong className="package-on">Enabled</strong><p>{m.description}</p>{m.layout?<><p>Layout preview · Use the creator's compatible loader to run this package.</p><CheatList layout={m.layout}/></>:<p>Your AI has not added controls yet.</p>}</article>:<p>Open a folder containing modx.json.</p>}
      </section><section className="studio-editor"><h2>AI design file</h2><p>Edit through your AI, or paste its updated JSON here. Save to refresh the preview.</p><textarea aria-label="modx.json" spellCheck={false} value={raw} onChange={e=>setRaw(e.target.value)}/></section></div>
      <section className="studio-bottom"><div><h2>Overlay</h2><p>{running?"This uses Mod X's overlay renderer.":"Run the game to see the overlay preview."}</p>
        {running&&m?.layout&&<div className="overlay-frame" style={{width:m.overlay?.width||372,height:m.overlay?.height||490}}><OverlayPanel cursor={cursor} shortcut="F8" target={{title:m.game,executable:gameExe,game_id:"creator-preview"}} packages={packages} mask={0} ready={false} busy={false} feedback={undefined} pollError="" controller={false} choose={index=>setCursor({...cursor,index})} back={()=>setCursor({group:null,index:0})} close={()=>setRunning(false)}/></div>}</div>
        <div><h2>Publish through your GitHub</h2><p>After your AI builds the DLL and saves the final manifest, publish a ZIP as a Release in your repository.</p><label>Repository<input value={repo} onChange={e=>setRepo(e.target.value)} placeholder="owner/repository"/></label><label>Release tag<input value={tag} onChange={e=>setTag(e.target.value)}/></label><button disabled={!project.folder} onClick={()=>action(()=>window.modxCreator.publish({repo,tag}))}>Publish release</button></div></section>
    </main></div>;
}
function Floating() {
  const [project,setProject]=useState<Project>({});
  const [cursor,setCursor]=useState({group:null as number|null,index:0});
  useEffect(()=>{const off=window.modxCreator.onProject(setProject);void window.modxCreator.load();return off;},[]);
  const m=project.manifest;
  const executable=new URLSearchParams(location.search).get("executable")||"";
  if(!m?.layout)return null;
  const packs=[{enabled:true,entry:{manifest:{name:m.name,layout:m.layout,overlay:m.overlay}}}];
  return <OverlayPanel cursor={cursor} shortcut="F8" target={{title:m.game,executable,game_id:"creator-preview"}} packages={packs} mask={0} ready={false} busy={false} feedback={undefined} pollError="" controller={false} choose={index=>setCursor({...cursor,index})} back={()=>setCursor({group:null,index:0})} close={()=>void window.modxCreator.closeFloating()}/>;
}
if(new URLSearchParams(location.search).has("floating"))document.documentElement.classList.add("creator-floating");
createRoot(document.getElementById("root")!).render(new URLSearchParams(location.search).has("floating")?<Floating/>:<Studio/>);
