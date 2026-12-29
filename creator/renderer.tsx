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
type Project={folder?:string;manifest?:Manifest;settings?:Settings;assets?:{available:string[];missing:string[]};error?:string};
type Bridge={load:()=>Promise<void>;save:()=>Promise<string>;handoff:()=>Promise<string>;clear:()=>Promise<string>;pathForFile:(file:File)=>string;importFiles:(paths:string[])=>Promise<string>;runningGame:(exe:string)=>Promise<boolean>;closeFloating:()=>Promise<void>;stopPreview:()=>Promise<void>;onProject:(fn:(project:Project)=>void)=>()=>void};
declare global {interface Window{modxCreator:Bridge}}

function Studio(){
  const [project,setProject]=useState<Project>({});
  const [message,setMessage]=useState("");
  const [running,setRunning]=useState(false);
  const [tab,setTab]=useState<"community"|"overlay">("community");
  const [cursor,setCursor]=useState({group:null as number|null,index:0});
  useEffect(()=>{const off=window.modxCreator.onProject(setProject);void window.modxCreator.load();return off;},[]);
  const exe=project.settings?.game_executable||"";
  useEffect(()=>{
    if(!exe){setRunning(false);void window.modxCreator.stopPreview();return;}
    const poll=()=>void window.modxCreator.runningGame(exe).then(setRunning).catch(()=>setRunning(false));
    poll();const timer=setInterval(poll,2500);return()=>{clearInterval(timer);void window.modxCreator.stopPreview();};
  },[exe]);
  const action=(work:()=>Promise<string>)=>void work().then(setMessage).catch(error=>setMessage(String(error)));
  const m=project.manifest;
  const imported=!!(m?.files?.length||m?.cheat_file||m?.mod_file);
  const assetsReady=imported&&project.assets?.missing.length===0;
  const active=!!(m?.cheat_file||m?.mod_file||m?.files?.some(file=>file.role==="cheat"||file.role==="mod"));
  const designed=!!(assetsReady&&active&&m?.name&&m?.game);
  const game=m?.game||"Your game";
  const title=m?.name||"Your AI is designing this package";
  const cheat=!!(m?.cheat_file||m?.files?.some(file=>file.role==="cheat"));
  const mod=!!(m?.mod_file||m?.files?.some(file=>file.role==="mod"));
  const kind=mod?(cheat?"Cheat + mod":"Mod"):"Cheat";
  const packs=m?.layout?[{enabled:true,entry:{manifest:{name:title,layout:m.layout,overlay:m.overlay}}}]:[];
  const assetNames=[...(m?.files?.map(file=>file.path)||[]),m?.cheat_file,m?.mod_file].filter((path):path is string=>!!path);
  const canSave=!!(designed&&m?.game_version&&m?.author&&m?.description);
  const drop=(event:React.DragEvent)=>{event.preventDefault();const paths=Array.from(event.dataTransfer.files, file=>window.modxCreator.pathForFile(file));if(paths.length)action(()=>window.modxCreator.importFiles(paths));};
  return <div className="auto-shell creator-shell" onDragOver={event=>event.preventDefault()} onDrop={drop}>
    <aside className="auto-sidebar creator-sidebar">
      <div className="brand"><div className="mark"><img src={icon} alt=""/></div><span>Mod X</span></div>
      <div className="nav-label">CREATOR</div><nav><button className="active"><span>Community preview</span></button></nav>
      <div className="creator-side-section"><strong>AI connection</strong><p>Copy the connection details for a local AI agent. It can read and update this live preview while Creator is open.</p><button disabled={!project.folder} onClick={()=>action(()=>window.modxCreator.handoff())}>Copy AI connection</button></div>
      <div className="creator-side-section"><strong>Save and share</strong><p>When the design looks right, save its modx.json. Give that file to your AI to build and upload the release.</p></div>
      <div className="creator-side-section"><strong>New game</strong><p>Reset this preview when you are ready to design another game.</p><button disabled={!project.folder} onClick={()=>action(async()=>{const result=await window.modxCreator.clear();if(result.startsWith("Creator cleared"))setTab("community");return result;})}>Clear design</button></div>
      <div className="creator-side-section"><strong>Overlay preview</strong><p>{!exe?"Your AI will identify the game executable.":running?"Game detected · floating preview active":`Run ${exe} to show the floating preview.`}</p></div>
    </aside>
    <main className="auto-main creator-main">
      <header className="topbar"><div><span>MOD X CREATOR</span><strong>Community preview</strong></div><div className="creator-top-actions"><button disabled={!project.folder} onClick={()=>action(()=>window.modxCreator.handoff())}>Copy AI connection</button><button disabled={!canSave} onClick={()=>action(()=>window.modxCreator.save())}>Save modx.json</button></div></header>
      {message&&<div role="status" className="creator-banner">{message}</div>}{project.error&&<div role="alert" className="creator-banner">{project.error}</div>}
      <div className="detail-page creator-detail">
        {designed&&<section className="hero creator-hero"><div className="detail-cover creator-cover"><strong>{game}</strong></div><div className="detail-copy"><span>COMMUNITY DESIGN</span><h1>{game}</h1><p>{m?.game_version?`Version ${m.game_version}`:"Your AI will set the game and version."}</p><div className="compatibility">Preview in Mod X</div></div></section>}
        <div className="game-choices" role="group" aria-label="Preview section"><button aria-pressed={tab==="community"} onClick={()=>setTab("community")}>Community</button><button aria-pressed={tab==="overlay"} onClick={()=>setTab("overlay")}>Game overlay</button></div>
        {tab==="community"?<section className="topics creator-community"><h2>Community cheats and mods</h2><p>Drop your existing cheat or mod files here, or have your AI import them through the connection.</p><div className="archive-drop creator-drop">Drop ZIP, RAR, 7z or individual mod files here</div>{imported&&!designed&&<div className="creator-assets"><strong>{assetNames.length} files ready for your AI</strong><p>{assetNames.join(" · ")}</p></div>}{designed?<article><div><small>{kind} · Game version {m?.game_version||"—"}</small><h2>{title}</h2><span>By {m?.author||"Your creator"}</span></div><strong className="package-on">Enabled</strong><p>{m?.description}</p><small>{assetNames.join(" · ")}</small>{m?.layout?.groups.length?<CheatList layout={m.layout}/>:<div className="creator-empty">Your AI will add controls here based on the files and behavior you describe.</div>}</article>:<div className="creator-empty">{project.assets?.missing.length?`Add the declared files to preview: ${project.assets.missing.join(", ")}`:imported?"Files added. Tell your AI which files are cheats, mods or support files and what each control should do.":"No Community package yet. Add your files to start the live preview."}</div>}</section>
          :<section className="creator-overlay-page"><h2>Game overlay</h2><p>{!exe?"Give the AI your game details. It will set the executable used for preview.":running?"The running game was detected. The floating overlay uses this same Mod X panel.":`Run ${exe} to activate the floating game overlay preview.`}</p>{running&&designed&&m?.layout?<div className="overlay-frame" style={{width:m.overlay?.width||372,height:m.overlay?.height||490}}><OverlayPanel cursor={cursor} shortcut="F8" target={{title:game,executable:exe,game_id:"creator-preview"}} packages={packs} mask={0} ready={false} busy={false} feedback={undefined} pollError="" controller={false} choose={index=>setCursor({...cursor,index})} back={()=>setCursor({group:null,index:0})} close={()=>setRunning(false)}/></div>:<div className="creator-empty-overlay">The in-game preview appears when the AI's configured game is running.</div>}</section>}
      </div>
    </main>
  </div>;
}
function Floating(){const[project,setProject]=useState<Project>({});const[cursor,setCursor]=useState({group:null as number|null,index:0});useEffect(()=>{const off=window.modxCreator.onProject(setProject);void window.modxCreator.load();return off;},[]);const m=project.manifest;if(!m?.layout||!project.assets?.available.length||project.assets.missing.length)return null;const packs=[{enabled:true,entry:{manifest:{name:m.name,layout:m.layout,overlay:m.overlay}}}];return <OverlayPanel cursor={cursor} shortcut="F8" target={{title:m.game,executable:project.settings?.game_executable||"",game_id:"creator-preview"}} packages={packs} mask={0} ready={false} busy={false} feedback={undefined} pollError="" controller={false} choose={index=>setCursor({...cursor,index})} back={()=>setCursor({group:null,index:0})} close={()=>void window.modxCreator.closeFloating()}/>;}
if(new URLSearchParams(location.search).has("floating"))document.documentElement.classList.add("creator-floating");
createRoot(document.getElementById("root")!).render(new URLSearchParams(location.search).has("floating")?<Floating/>:<Studio/>);
