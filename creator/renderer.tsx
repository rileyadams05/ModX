import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CheatList } from "../src/CheatList";
import { OverlayPanel } from "../src/TrainerOverlay";
import icon from "../src/assets/modx-icon.png";
import "../src/App.css";
import "../src/Community.css";
import "../src/TrainerOverlay.css";
import "./studio.css";

type Control={label:string;kind:"toggle"|"apply"|"slider"|"stepper";binding:string};
type Manifest={name:string;game:string;game_version:string;author:string;description:string;cheat_file?:string;mod_file?:string;layout?:{bindings:string[];groups:{label:string;controls:Control[]}[]};overlay?:{title:string;accent:string;background:string;text:string;row_height:number;width?:number;height?:number};files?:{path:string;role:string}[]};
type Settings={game_executable?:string;repository?:string;tag?:string};
type Project={folder?:string;manifest?:Manifest;settings?:Settings;error?:string};
type Bridge={load:()=>Promise<void>;save:()=>Promise<string>;handoff:()=>Promise<string>;githubStatus:()=>Promise<string>;githubLogin:()=>Promise<string>;runningGame:(exe:string)=>Promise<boolean>;publish:()=>Promise<string>;closeFloating:()=>Promise<void>;stopPreview:()=>Promise<void>;onProject:(fn:(project:Project)=>void)=>()=>void;onGithubProgress:(fn:(text:string)=>void)=>()=>void};
declare global {interface Window{modxCreator:Bridge}}

function Studio(){
  const [project,setProject]=useState<Project>({});
  const [github,setGithub]=useState("");
  const [message,setMessage]=useState("");
  const [running,setRunning]=useState(false);
  const [tab,setTab]=useState<"community"|"overlay">("community");
  const [cursor,setCursor]=useState({group:null as number|null,index:0});
  useEffect(()=>{const off=window.modxCreator.onProject(setProject);const progress=window.modxCreator.onGithubProgress(setMessage);void window.modxCreator.githubStatus().then(setGithub);void window.modxCreator.load();return()=>{off();progress();};},[]);
  const exe=project.settings?.game_executable||"";
  useEffect(()=>{
    if(!exe){setRunning(false);void window.modxCreator.stopPreview();return;}
    const poll=()=>void window.modxCreator.runningGame(exe).then(setRunning).catch(()=>setRunning(false));
    poll();const timer=setInterval(poll,2500);return()=>{clearInterval(timer);void window.modxCreator.stopPreview();};
  },[exe]);
  const action=(work:()=>Promise<string>)=>void work().then(setMessage).catch(error=>setMessage(String(error)));
  const m=project.manifest;
  const game=m?.game||"Your game";
  const title=m?.name||"Your AI is designing this package";
  const cheat=!!(m?.cheat_file||m?.files?.some(file=>file.role==="cheat"));
  const mod=!!(m?.mod_file||m?.files?.some(file=>file.role==="mod"));
  const kind=mod?(cheat?"Cheat + mod":"Mod"):"Cheat";
  const packs=m?.layout?[{enabled:true,entry:{manifest:{name:title,layout:m.layout,overlay:m.overlay}}}]:[];
  const canSave=!!m?.game&&!!m?.name;
  const signedIn=github.startsWith("Signed in as");
  return <div className="auto-shell creator-shell">
    <aside className="auto-sidebar creator-sidebar">
      <div className="brand"><div className="mark"><img src={icon} alt=""/></div><span>Mod X</span></div>
      <div className="nav-label">CREATOR</div><nav><button className="active"><span>Community preview</span></button></nav>
      <div className="creator-side-section"><strong>GitHub</strong><p>{github||"Checking sign-in…"}</p><button onClick={()=>action(async()=>{const result=await window.modxCreator.githubLogin();setGithub(await window.modxCreator.githubStatus());return result;})}>{signedIn?"GitHub connected":"Sign in with GitHub"}</button></div>
      <div className="creator-side-section"><strong>AI handoff</strong><p>Tell your AI what game, controls and appearance you want. It edits the design; the preview updates here.</p><button disabled={!signedIn||!project.folder} onClick={()=>action(()=>window.modxCreator.handoff())}>Copy AI handoff</button></div>
      <div className="creator-side-section"><strong>Overlay preview</strong><p>{!exe?"Your AI will identify the game executable.":running?"Game detected · floating preview active":`Run ${exe} to show the floating preview.`}</p></div>
    </aside>
    <main className="auto-main creator-main">
      <header className="topbar"><div><span>MOD X CREATOR</span><strong>Community preview</strong></div><div className="creator-top-actions"><button disabled={!signedIn||!project.folder} onClick={()=>action(()=>window.modxCreator.handoff())}>Copy AI handoff</button><button disabled={!canSave} onClick={()=>action(()=>window.modxCreator.save())}>Save design</button><button disabled={!canSave||!signedIn} onClick={()=>action(()=>window.modxCreator.publish())}>Upload to GitHub</button></div></header>
      {message&&<div role="status" className="creator-banner">{message}</div>}{project.error&&<div role="alert" className="creator-banner">{project.error}</div>}
      <div className="detail-page creator-detail">
        <section className="hero creator-hero"><div className="detail-cover creator-cover"><strong>{game}</strong></div><div className="detail-copy"><span>COMMUNITY DESIGN</span><h1>{game}</h1><p>{m?.game_version?`Version ${m.game_version}`:"Your AI will set the game and version."}</p><div className="compatibility">Preview in Mod X</div></div></section>
        <div className="game-choices" role="group" aria-label="Preview section"><button aria-pressed={tab==="community"} onClick={()=>setTab("community")}>Community</button><button aria-pressed={tab==="overlay"} onClick={()=>setTab("overlay")}>Game overlay</button></div>
        {tab==="community"?<section className="topics creator-community"><h2>Community cheats and mods</h2><p>How this package will appear inside Mod X.</p><article><div><small>{kind} · Game version {m?.game_version||"—"}</small><h2>{title}</h2><span>By {m?.author||"Your creator"}</span></div><strong className="package-on">Enabled</strong><p>{m?.description||"Tell your AI what you want this package to do."}</p>{m?.layout?.groups.length?<><p>Layout preview · Use a compatible loader to run the finished package.</p><CheatList layout={m.layout}/></>:<div className="creator-empty">Your AI's groups and controls will appear here as it edits the design.</div>}</article></section>
          :<section className="creator-overlay-page"><h2>Game overlay</h2><p>{!exe?"Give the AI your game details. It will set the executable used for preview.":running?"The running game was detected. The floating overlay uses this same Mod X panel.":`Run ${exe} to activate the floating game overlay preview.`}</p>{running&&m?.layout?<div className="overlay-frame" style={{width:m.overlay?.width||372,height:m.overlay?.height||490}}><OverlayPanel cursor={cursor} shortcut="F8" target={{title:game,executable:exe,game_id:"creator-preview"}} packages={packs} mask={0} ready={false} busy={false} feedback={undefined} pollError="" controller={false} choose={index=>setCursor({...cursor,index})} back={()=>setCursor({group:null,index:0})} close={()=>setRunning(false)}/></div>:<div className="creator-empty-overlay">The in-game preview appears when the AI's configured game is running.</div>}</section>}
      </div>
    </main>
  </div>;
}
function Floating(){const[project,setProject]=useState<Project>({});const[cursor,setCursor]=useState({group:null as number|null,index:0});useEffect(()=>{const off=window.modxCreator.onProject(setProject);void window.modxCreator.load();return off;},[]);const m=project.manifest;if(!m?.layout)return null;const packs=[{enabled:true,entry:{manifest:{name:m.name,layout:m.layout,overlay:m.overlay}}}];return <OverlayPanel cursor={cursor} shortcut="F8" target={{title:m.game,executable:project.settings?.game_executable||"",game_id:"creator-preview"}} packages={packs} mask={0} ready={false} busy={false} feedback={undefined} pollError="" controller={false} choose={index=>setCursor({...cursor,index})} back={()=>setCursor({group:null,index:0})} close={()=>void window.modxCreator.closeFloating()}/>;}
if(new URLSearchParams(location.search).has("floating"))document.documentElement.classList.add("creator-floating");
createRoot(document.getElementById("root")!).render(new URLSearchParams(location.search).has("floating")?<Floating/>:<Studio/>);
