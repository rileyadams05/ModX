import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {validate} from "../cli/modx-cli.mjs";

const cli=join(process.cwd(),"cli/modx-cli.mjs");
test("standalone creator CLI writes a community release manifest and rejects invalid layouts",()=>{
  const root=mkdtempSync(join(tmpdir(),"modx-cli-test-"));
  const folder=join(root,"pack");
  const run=(...args)=>execFileSync(process.execPath,[cli,...args],{encoding:"utf8"});
  try {
    const firstPrompt=run("prompt",folder);
    assert.match(firstPrompt,/Ask me for missing game, version, author/);
    assert.match(firstPrompt,/does not need|Do not require the Mod X application source/i);
    run("init",folder,"--name","Test pack","--game","Example","--game-version","1.0","--author","Creator","--description","Example options");
    run("group",folder,"Player");
    run("control",folder,"Player","toggle","infinite_health","Infinite health");
    run("overlay",folder,"--title","My overlay","--accent","#6633cc","--background","#10131c","--text","#ffffff","--row-height","40","--width","420","--height","540","--anchor","top-right","--margin","24");
    assert.match(run("validate",folder,"--draft"),/Valid Mod X community draft/);
    assert.throws(()=>run("validate",folder),/Declare a cheat|mod file/);
    writeFileSync(join(folder,"Example.dll"),"test binary");
    run("file",folder,"add","cheat","Example.dll");
    run("seal",folder);
    assert.match(run("validate",folder),/Valid Mod X community manifest/);
    const manifest=JSON.parse(readFileSync(join(folder,"modx.json"),"utf8"));
    assert.equal(manifest.topic,"mod-x-community");
    assert.equal(manifest.layout.groups[0].controls[0].binding,"infinite_health");
    assert.match(manifest.files[0].sha256,/^[a-f0-9]{64}$/);
    assert.equal(manifest.overlay.title,"My overlay");
    assert.equal(manifest.overlay.anchor,"top-right");
    const webPrompt=run("prompt",folder,"--web");
    assert.match(webPrompt,/Current modx.json:/);
    assert.match(webPrompt,/Custom|Infinite health/);
    assert.match(webPrompt,/ZIP or RAR/);
    assert.match(webPrompt,/extracts the archive/);
    assert.match(webPrompt,/working Windows cheat DLL/);
    assert.match(webPrompt,/Keep the editable \.CT project outside the release archive/);
    assert.match(webPrompt,/validate FOLDER --draft/);
    assert.doesNotMatch(webPrompt,new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")));
    assert.throws(()=>run("control",folder,"Player","toggle","infinite_health","Duplicate"),/duplicate|unused|unique/i);
    assert.equal(JSON.parse(readFileSync(join(folder,"modx.json"),"utf8")).layout.groups[0].controls.length,1);
    assert.throws(()=>run("file",folder,"add","support","../escape.dll"),/safe|relative|Use file/i);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("creator validation catches manifests the desktop importer rejects",()=>{
  const base={name:"Pack",game:"Example",game_version:"1.0",author:"Creator",description:"Options",topic:"mod-x-community",files:[{role:"cheat",path:"bin/Trainer.dll"}]};
  assert.doesNotThrow(()=>validate(base));
  for(const path of ["CON.dll","bin/trailing.","@config/file.dat","bin/modx.json","bin/"+"a".repeat(151)]) {
    assert.throws(()=>validate({...base,files:[{role:"cheat",path}]}),/safe relative path/);
  }
  assert.throws(()=>validate({...base,extra:true}),/unsupported field/);
  assert.throws(()=>validate({...base,files:[{...base.files[0],extra:true}]}),/unsupported field/);
  assert.throws(()=>validate({...base,repository:"https://example.com/owner/repo"}),/GitHub repository URL/);
  assert.throws(()=>validate({...base,files:[{role:"cheat",path:"source.ct"}]}),/\.CT project file/);
  assert.throws(()=>validate({...base,files:[{role:"cheat",path:"source.exe"}]}),/compiled \.DLL/);
  assert.doesNotThrow(()=>validate({...base,files:[]},false));
  assert.throws(()=>validate({...base,files:Array.from({length:256},(_,i)=>({role:"cheat",path:`f${i}.dll`}))}),/At most 255 files/);
  assert.doesNotThrow(()=>validate({...base,layout:{bindings:["level"],groups:[{label:"Options",controls:[{label:"Level",kind:"slider",binding:"level",min:0,max:10,initial:3}]}]}}));
});
