import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const vite = await createServer({optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true, hmr:false, watch:null},appType:"custom"});
after(() => vite.close());
const read = file => readFileSync(file,"utf8");
const render = (component,props) => renderToStaticMarkup(createElement(component,props));

test("General includes configurable overlay shortcut",async()=>{
  const {GeneralSettings}=await vite.ssrLoadModule("/src/settings/GeneralSettings.tsx");
  const strings=JSON.parse(read("src/i18n/locales/en/common.json"));
  const html=render(GeneralSettings,{locale:{formatDate:String,formatNumber:String,t:key=>strings[key],preference:"system",availableLocales:[]},theme:"system",hiddenCount:0});
  assert.deepEqual([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(x=>x[1]),["In-game overlay","Appearance","Language &amp; Region","Hidden Games from Library"]);
  assert.match(html,/Change overlay shortcut/);
  assert.doesNotMatch(html,/F5<\/option>|F6<\/option>|F7<\/option>/);
  assert.doesNotMatch(html,/GitHub|Repair Extractor|Check for updates/i);
});

test("player app has no creator features and only the Library accepts archive drops",()=>{
  const app=read("src/App.tsx");
  assert.match(app,/page === "library" && <LibraryDrops/);
  assert.doesNotMatch(app,/DevModeSettings|devModeEnabled|dev-mode-nav-label|page === "studio"|<Workspace/);
  assert.doesNotMatch(read("src-tauri/src/lib.rs"),/studio_(?:access|enable|disable|bridge_start|bridge_stop|release)|manage\(dev_mode::Studio/);
  for(const root of ["src","src-tauri/src"]){
    for(const name of readdirSync(root,{recursive:true}).filter(n=>/\.(tsx?|rs)$/.test(n))){
      const code=read(root+"/"+name);
      assert.doesNotMatch(code,/inspect_ct|convert_ct_to_project|import_nxe_cheat_file|onDragDropEvent|onDrop\s*=|repair_extractor|import-ct|Drop a \.CT/i,name);
      if(code.includes("WindowEvent::DragDrop")) assert.equal(name,"lib.rs");
      if(code.includes('invoke<Imported>("import_release"')) assert.equal(name,"Community.tsx");
    }
  }
});

test("creator workflow is outside the player app",()=>{
  assert.doesNotMatch(read("src/App.tsx")+read("src/settings/GeneralSettings.tsx"),/Workspace|DEV Mode|Start AI bridge/);
  assert.match(read("cli/modx-cli.mjs"),/Mod X Creator CLI/);
});

test("Library and creator previews share labeled controls",async()=>{
  const {CheatList}=await vite.ssrLoadModule("/src/CheatList.tsx");
  const controls=["slider","toggle","stepper"].map(kind=>({kind,binding:kind,label:kind,badge:"Offline",hotkey:"F1",min:1,max:5,step:null}));
  const html=render(CheatList,{layout:{groups:[{label:"Movement",controls}]}});
  for(const text of ['step="1"','role="switch"','type="range"','Increase stepper',"Offline","F1","Movement"])assert.ok(html.includes(text));
  for(const path of ["src/App.tsx","src/Community.tsx"])assert.match(read(path),/<CheatList /);
});

test("startup waits for verification and consent before install and restart",async()=>{
  const {startupUpdate}=await vite.ssrLoadModule("/src/updater/updateService.ts");
  const events=[];
  const discover=async()=>({developmentBuild:false,updateAvailable:true});
  const check=async()=>({version:"2",download:async()=>events.push("verified"),install:async()=>events.push("install"),close:async()=>events.push("closed")});
  const restart=async()=>events.push("restart");
  const prompt=await startupUpdate(discover,check,restart);
  assert.deepEqual(events,["verified"]);
  assert.match(read("src/updater/useUpdater.tsx"),/Restart and install/);
  await prompt.install();
  assert.deepEqual(events,["verified","install","restart"]);
  events.length=0;
  await (await startupUpdate(discover,check,restart)).later();
  assert.deepEqual(events,["verified","closed"]);
  await assert.rejects(startupUpdate(discover,async()=>({...await check(),download:async()=>{throw Error("signature")}}),restart),/signature/);
  assert.equal(await startupUpdate(async()=>({updateAvailable:false}),check,restart),undefined);
  assert.deepEqual(events,["verified","closed","closed"]);
});

test("Quick Launch uses visible playable games in launch order above pinned Settings",async()=>{
  const {QuickLaunch}=await vite.ssrLoadModule("/src/App.tsx");
  const game=id=>({modXGameId:id,title:id,installations:[{installed:true,launchUri:"steam://run/1"}]});
  const games=[game("First"),game("Second"),{...game("Missing"),installations:[]}];
  const list=history=>render(QuickLaunch,{games,history,launch:()=>{}});
  assert.match(list([]),/Launch a game to see it here/);
  const before=list(["Second","First","Hidden","Missing"]);
  assert.match(before,/Launch Second.*Launch First/);
  assert.doesNotMatch(before,/Hidden|Missing/);
  assert.match(list(["First","Second"]),/Launch First.*Launch Second/);
  const app=read("src/App.tsx");
  assert.doesNotMatch(app,/Emulator games|"emulators"|>Emulators</);
  assert.match(app,/<QuickLaunch history=\{recentIds\} games=\{visibleLibrary\} launch=\{launch\} \/>[\s\S]*settings-standalone/);
  assert.match(app,/setRecentIds\(await invoke<string\[\]>\("launch_detected_installation"/);
  const css=read("src/App.css");
  assert.match(css,/\.auto-sidebar \.quick-launch\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0/);
  assert.match(css,/\.quick-launch nav\s*\{[^}]*overflow-y:\s*auto/);
});

test("Apply is momentary in the Community controls",async()=>{
  const {CheatList}=await vite.ssrLoadModule("/src/CheatList.tsx");
  const controls=[{kind:"apply",label:"Add 1 Level",binding:"level"}];
  const layout={groups:[{label:"Progression",controls}]};
  const html=render(CheatList,{layout});
  assert.match(html,/>Apply<\/button>/);
  assert.doesNotMatch(html,/output|Increase|Decrease|switch|Apply once/);
  controls.push({kind:"toggle",binding:"opt",label:"Test",initial:true},
    {kind:"stepper",binding:"amount",label:"Amount",min:0,max:8,step:2,initial:4});
  const controlsHtml=render(CheatList,{layout});
  assert.match(controlsHtml,/aria-checked="true"/);
  assert.match(controlsHtml,/<output>4<\/output>/);
});

test("compiled releases route only verified matches to the built-in controls",async()=>{
  const {PackageControls,packageKind}=await vite.ssrLoadModule("/src/Community.tsx");
  const manifest=JSON.parse(read("src-tauri/watchdogs/modx.json"));
  const item={enabled:true,entry:{manifest},matches_watch_dogs:true};
  const openBuiltIn=()=>{};
  assert.equal(packageKind(manifest),"Cheat");
  assert.equal(packageKind({files:[{role:"mod"},{role:"support"}]}),"Mod");
  assert.equal(packageKind({files:[{role:"cheat"},{role:"mod"}]}),"Cheat + mod");
  const actual=render(PackageControls,{item,openBuiltIn});
  assert.match(actual,/Open Mod X controls/);
  assert.doesNotMatch(actual,/role="switch"/);
  assert.equal(render(PackageControls,{item:{...item,enabled:false},openBuiltIn}),"");
  for(const props of [{item},{item:{...item,matches_watch_dogs:false},openBuiltIn}]){
    const html=render(PackageControls,props);
    assert.doesNotMatch(html,/Open Mod X controls/);
    assert.match(html,/Layout preview/);
  }
});

test("bundled trainer is an x64 DLL with the declared checksum and supported controls",async()=>{
  const {createHash}=await import("node:crypto");
  const base="src-tauri/watchdogs/";
  const manifest=JSON.parse(read(base+"modx.json"));
  assert.equal(manifest.cheat_file,"WatchDogs.dll");
  const data=readFileSync(base+manifest.cheat_file);
  assert.equal(createHash("sha256").update(data).digest("hex"),manifest.sha256);
  const pe=data.readUInt32LE(60);
  assert.equal(data.readUInt32LE(pe),0x4550);
  assert.equal(data.readUInt16LE(pe+4),0x8664);
  assert.ok(data.readUInt16LE(pe+22)&0x2000);
  assert.ok(data.includes(Buffer.from("WD_Control\0")));
  const controls=manifest.layout.groups.flatMap(group=>group.controls);
  assert.deepEqual(controls.map(c=>Number(c.binding)).sort((a,b)=>a-b),[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,18,19]);
  assert.ok(controls.every(c=>c.kind===(Number(c.binding)>=18?"apply":"toggle")));
});

test("Watch Dogs label and native panel use the same local match",async()=>{
  const {Details}=await vite.ssrLoadModule("/src/App.tsx");
  const game={title:"Watch_Dogs",identifiers:{steam:"243470"},catalogueGameId:"watch-dogs",
    installations:[{id:"steam",source:"steam",gameVersion:"0, 1, 0, 1",installed:true,modFrameworks:[]}],
    supportState:"supported",compatibility:"supported",trainer:{gameId:"watch-dogs",features:[]}};
  const html=render(Details,{game});
  assert.match(html,/Trainer available/);
  assert.doesNotMatch(html,/Support information unavailable/);
  assert.equal((html.match(/role="switch"/g)??[]).length,16);
  assert.equal((html.match(/>Apply<\/button>/g)??[]).length,2);
  const mismatch=render(Details,{game:{...game,trainer:undefined,supportState:"incompatible-build",compatibility:"incompatible-build"}});
  assert.match(mismatch,/Installed build not supported/);
  assert.doesNotMatch(mismatch,/role="switch"/);
});

test("Watch Dogs feedback appears only beside the control that produced it",async()=>{
  const {WatchDogsPanel}=await vite.ssrLoadModule("/src/WatchDogs.tsx");
  const controls=JSON.parse(read("src-tauri/watchdogs/modx.json")).layout.groups.flatMap(g=>g.controls);
  for(const c of controls){
    for(const error of c.kind==="apply" ? [false,true] : [true]){
      const text=error?"Action failed":"Applied. Reopen Statistics to refresh.";
      const html=render(WatchDogsPanel,{mask:0,busy:false,send:()=>{},feedback:{id:Number(c.binding),text,error}});
      const rows=html.split('class="feature watch-dogs-row"').slice(1);
      assert.equal(rows.length,18);
      assert.equal(rows.filter(row=>row.includes(text)).length,1);
      const row=rows[controls.indexOf(c)];
      assert.ok(row.includes(text));
      assert.ok(row.includes('role="'+(error?"alert":"status")+'"'));
      const id="watch-dogs-feedback-"+c.binding;
      assert.ok(row.includes('id="'+id+'"'));
      assert.ok(row.includes('aria-describedby="'+id+'"'));
    }
  }
});

test("Overlay navigates all Watch Dogs categories and respects shared status bits",async()=>{
  const {home,navigate,OverlayPanel,padAction}=await vite.ssrLoadModule("/src/TrainerOverlay.tsx");
  const {groups}=JSON.parse(read("src-tauri/watchdogs/modx.json")).layout;
  const view=(cursor,mask=0,feedback)=>render(OverlayPanel,{cursor,mask,ready:true,shortcut:"F8",target:{game_id:"watch-dogs",title:"Watch Dogs"},feedback});
  assert.match(view(home),/Categories/);
  assert.deepEqual(navigate(home,"back",0),{close:true});
  assert.deepEqual(navigate(home,"up",0).cursor,{group:null,index:groups.length-1});
  let actions=0, toggles=0;
  for (const [group,g] of groups.entries()){
    const parent={group:null,index:group};
    let cursor=navigate(parent,"select",0).cursor;
    assert.deepEqual(cursor,{group,index:0});
    assert.deepEqual(navigate(cursor,"back",0).cursor,parent);
    for(const c of g.controls){
      const id=Number(c.binding), bit=1<<id;
      assert.equal(navigate(cursor,"right",0).command,undefined);
      const cmd=navigate(cursor,"select",0).command;
      assert.deepEqual(cmd,{id,on:true,label:c.label,apply:c.kind==="apply"});
      const selected=html=>html.split('aria-current="true"')[1].split("</button>")[0];
      if(cmd.apply){
        actions++;
        assert.ok(navigate(cursor,"select",bit).command.on);
        assert.match(selected(view(cursor)),/>Apply</);
        assert.match(view(cursor,0,{id,text:"Applied successfully"}),/Applied successfully/);
      }else{
        toggles++;
        assert.equal(navigate(cursor,"select",bit).command.on,false);
        assert.match(selected(view(cursor,bit)),/>On</);
        assert.match(selected(view(cursor)),/>Off</);
      }
      assert.match(view(cursor,0,{id,text:"Test failure",error:true}),/role="alert">Test failure/);
      cursor=navigate(cursor,"down",0).cursor;
    }
    assert.equal(cursor.index,0);
  }
  assert.deepEqual([toggles,actions],[16,2]);
  const held=[true];
  assert.equal(padAction(held,[]),"select");
  assert.equal(padAction(held,held),undefined);
  assert.equal(padAction([false,true],[]),"back");
  const down=Array(14).fill(false); down[13]=true;
  assert.equal(padAction(down,[]),"down");
});

test("enabled community layout and appearance replace overlay preview without native actions",async()=>{
  const {OverlayPanel}=await vite.ssrLoadModule("/src/TrainerOverlay.tsx");
  const pack={enabled:true,entry:{manifest:{name:"Creator pack",layout:{groups:[{label:"Custom group",controls:[{kind:"toggle",label:"Custom option",binding:"custom"}]}]},overlay:{title:"Creator menu",accent:"#6633cc",background:"#10131c",text:"#ffffff",row_height:40}}}};
  const html=render(OverlayPanel,{cursor:{group:null,index:0},shortcut:"F8",target:{game_id:"watch-dogs",title:"Watch Dogs"},packages:[pack],mask:0,ready:true});
  assert.match(html,/Creator menu/);
  assert.match(html,/Creator pack · Custom group/);
  assert.match(html,/Preview/);
  assert.match(html,/--mx-accent:#6633cc/);
  assert.doesNotMatch(html,/Infinite Health|0 active/);
});

test("Shortcut capture supports modifiers and empty game panels",async()=>{
  const {capturedShortcut}=await vite.ssrLoadModule("/src/settings/OverlayShortcutSettings.tsx");
  assert.deepEqual(capturedShortcut({code:"F1",ctrlKey:true,altKey:true,shiftKey:false}),{vk:112,modifiers:3,label:"Ctrl + Alt + F1"});
  assert.deepEqual(capturedShortcut({code:"KeyB",ctrlKey:false,altKey:false,shiftKey:true}),{vk:66,modifiers:4,label:"Shift + B"});
  assert.equal(capturedShortcut({code:"ControlLeft",ctrlKey:true}),undefined);
  assert.equal(capturedShortcut({code:"ArrowUp",ctrlKey:false,altKey:false,shiftKey:false}),undefined);
  const {OverlayShortcutSettings}=await vite.ssrLoadModule("/src/settings/OverlayShortcutSettings.tsx");
  const setting=render(OverlayShortcutSettings,{});
  assert.match(setting,/Change overlay shortcut/);
  assert.doesNotMatch(setting,/<select|<option/);
  const {OverlayPanel,navigate,home}=await vite.ssrLoadModule("/src/TrainerOverlay.tsx");
  const target={title:"Blackjet",game_id:"blackjet",executable:"Blackjet.exe"};
  assert.match(render(OverlayPanel,{cursor:home,shortcut:"Ctrl + F1",target,ready:true,mask:0}),/No built-in cheats/);
  assert.deepEqual(navigate(home,"select",0,[]),{});
});
