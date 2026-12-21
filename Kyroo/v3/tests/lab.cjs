// Offline bridge. No network, shell command forwarding, or real KernelSU binding.
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {pathToFileURL}=require("node:url");
const base=path.resolve(__dirname,"..");
const root=path.join(base,"module/webroot");
const index=path.join(root,"index.html");
const mockSource=fs.readFileSync(path.join(__dirname,"web.cjs"),"utf8");
const mock=mockSource.slice(mockSource.indexOf("function mock(){"),mockSource.indexOf("(async()=>"));
const {controls,fields}=JSON.parse(execFileSync("python3",["-B",path.join(__dirname,"registry.py")],{encoding:"utf8"}));
function lab(){
   const old=window.ksu.exec;
   state.perf.touch=true;
   state.config.rules="com.example.arcade:performance:120:both";
   state.config.profile="balanced";
   state.mem.activeKiB=8388608;state.mem.activeAlgo="lz4";
   window.samples=n=>{
      const series=[31,22,26,21,32,35,28,36,43,41,59,55,42,37,39,41,34,39,28,25,30,41,37,43];
      const y=series[n%series.length];
      return {
        usage:[y-4,y-12,y+9,y-6,y+17,y-4,y+5,y+16],gpu:Math.max(0,y-7),gpuKHz:538000,ddrRaw:3200000000,
        chargeType:"USB_PD",fastCharge:true,chargeControlEndThreshold:80,cycles:201,capacity:72,charging:true,
        microvolts:4083000,microamps:1540000+18000*(y-30),batteryWatts:6.3+.07*(y-30),
        temp:window.testTemp===undefined?35.4+(y-30)*.02:window.testTemp,
        ramTotal:11728120,ramAvail:4959000+y*1320,zramTotal:8388604,zramUsed:2470000+y*1380,zramPhys:1020555,
        zramAlgo:"lz4",touchHz:state.config.touch?480:240,temps:[["CPU",45.9],["GPU",44.3],["Skin",34.5],["Battery",35.4]]
      };
   };
   window.ksu.exec=function(command,opts,cb){
      const [op,...args]=command.split(" ").slice(3);
      if(op==="studio"&&args[0]==="preview"){
          const raw=args[2]||"";
          const text=new TextDecoder().decode(Uint8Array.from(raw.match(/../g)||[],p=>parseInt(p,16)));
          const values={};let skipped=0,section="",error=false,foundApp=false;
          const add=(key,input)=>{
              const entry=mockStudio.controls.find(c=>c.id===key);
              if(!entry||entry.global&&args[1]!=="global"){skipped++;return;}
              if(entry.unit==="bool"){
                  if(["1","true","Y"].includes(input))input=entry.choices.includes("Y")?"Y":"1";
                  if(["0","false","N"].includes(input))input=entry.choices.includes("N")?"N":"0";
              }
              const value=entry.choices.find(n=>n===input||entry.unit==="%"&&(n===input+".00"||n==="max"&&+input===100)||
                  entry.unit==="mask-lru"&&/^(0x)?[0-9a-f]+$/.test(input)&&Number(n)===Number(input));
              if(!value){skipped++;return;}
              if(values[key]&&values[key]!==value)error=true;
              values[key]=value;
          };
          for(const line of text.split("\n").map(s=>s.trim())){
              if(!line||/^[#;]/.test(line))continue;
              if(line.startsWith("[")){section=line.endsWith("]")?line.slice(1,-1):"";continue;}
              if(!section&&args[1].includes(".")&&line.split("=")[0].trim()===args[1]){
                  if(foundApp)error=true;
                  foundApp=true;
                  const [mode,...parts]=line.slice(line.indexOf("=")+1).split(";").map(item=>item.trim());
                  if(!["balanced","performance","powersave","powersave+"].includes(mode)){skipped++;continue;}
                  for(const part of parts){
                      const [key,val]=part.split("=").map(item=>item.trim());
                      add(({gbe:"gbe",dram_min:"ddrMin",uclamp_max:"topMax"})[key],val);
                  }
                  continue;
              }
              const [key,val,...extra]=line.split("=").map(v=>v.trim());
              if(!val||extra.length){skipped++;continue;}
              const raw=val.replace(/^"+|"+$/g,"");
              const clusters={GOVERNOR:"Gov",MIN_FREQS:"Min",UP_RATE_LIMIT_US:"Up",DOWN_RATE_LIMIT_US:"Down"};
              if(section==="CPU"&&Object.prototype.hasOwnProperty.call(clusters,key)){
                  const list=raw.split(/\s+/);
                  if(list.length!==1&&list.length!==3){skipped++;continue;}
                  [0,4,7].forEach((n,i)=>add("cpu"+n+clusters[key],list.length===1?list[0]:list[i]));
              }else add(window.presetFields.find(([s,k])=>s===section&&k===key)?.[2],raw);
          }
          if(error)return setTimeout(()=>window[cb]?.(2,"","KYRO_duplicate"),20);
          return setTimeout(()=>window[cb]?.(0,JSON.stringify({values,skipped}),""),20);
      }
      if(op==="studio"&&args[0]==="merge"){
          const v=mockStudio.profiles[args[1]]??={};
          for(const pair of args[2].split(",")){
              const [key,value]=pair.split(":");v[key]=value;
              if(args[1]==="global")mockStudio.controls.find(c=>c.id===key).value=value;
          }
          mockStudio.revision++;
          return setTimeout(()=>window[cb]?.(0,JSON.stringify(mockStudio),""),25);
      }
      if(op==="import"){
          const raw=args[0]||"";
          const pairs=raw.match(/../g)||[];
          const text=new TextDecoder().decode(Uint8Array.from(pairs.map(p=>parseInt(p,16))));
          const entries=[];
          let skipped=0;
          for(const line of text.split(/\n/)){
              const m=line.trim().match(/^([A-Za-z]\w*(?:\.[A-Za-z]\w*)+)=(performance|balanced|powersave\+?)(.*)$/);
              if(!m){skipped++;continue;}
              const v=m[3].split(";").filter(Boolean);
              const rate=v.find(x=>/^(?:fps|refresh)=(?:60|90|120|144)$/.test(x));
              const touch=v.includes("touch=game"),render=v.includes("render_boost=1");
              entries.push({package:m[1],mode:m[2]==="powersave+"?"eco":m[2]==="powersave"?"battery":m[2],hz:rate?rate.split("=")[1]:"inherit",
                            touch,render,ignored:v.length-Number(!!rate)-Number(touch)-Number(render)});
          }
          return setTimeout(()=>window[cb]?.(0,JSON.stringify({entries,skipped}),""),20);
      }
      const fn=window[cb];
      if(op==="panel")window[cb]=(code,raw,err)=>{
          const out=JSON.parse(raw);
          Object.assign(out,{severity:0,skinSeverity:0,skinC:34.5,displayHz:state.config.hz==="stock"?120:Number(state.config.hz),
           surfaceHz:state.config.hz==="stock"?120:Number(state.config.hz),thermalHz:null,miuiHz:144,mode:state.config.profile,targetHz:state.config.hz,reason:"none"});
          fn(code,JSON.stringify(out),err);
      };
      if(op==="session"&&args[0]==="get"&&window.gameSession?.phase==="active"){
          gameSession.left=Math.max(0,gameSession.left-2);
          gameSession.ttl=Math.max(0,gameSession.ttl-2);
          if(!gameSession.left)gameSession.phase="ready";
      }
      if(op==="reset"){
          state.config.profile="stock";state.config.hz="stock";state.config.touch=0;
          state.config.guard=0;state.config.sleep=0;state.config.bbr=0;
          state.config.rules="";state.config.managed=0;state.config.limits="0,0,0,0";state.previous=null;
          Object.assign(mockStudio,{profiles:{},owned:[],paused:[]});
      }
      return old(command,opts,cb);
   };
}
const setup="window.fixtureControls="+JSON.stringify(controls)+";\nwindow.presetFields="+JSON.stringify(fields)+";\n"+mock+"\nmock();\n("+lab.toString()+")();";
const url=pathToFileURL(index).href;
function preview(dest){
   let html=fs.readFileSync(index,"utf8");
   const css=fs.readFileSync(path.join(root,"style.css"),"utf8");
   const js=["studio.js","sheets.js","app.js"].map(name=>fs.readFileSync(path.join(root,name),"utf8")).join("\n;\n");
   // The preview owns a private mock. A real bridge is never used in this page.
   html=html.replace("style-src 'self'; script-src 'self'","style-src 'unsafe-inline'; script-src 'unsafe-inline'")
    .replace('<link rel="stylesheet" href="style.css">',()=>"<style>"+css+"\n#demo{font:600 .78rem/1.5 system-ui;color:var(--blue);background:var(--soft);padding:.57rem .9rem;text-align:center}</style>")
    .replace('<script defer src="app.js"></script>',"")
    .replace("<body>",'<body><aside id="demo" data-en="Simulation only. No changes are made to your phone.">Simulasi · Semua data tiruan. Setelan ponsel tidak berubah.</aside>')
    .replace("</body>",()=>"<script>if(!window.ksu){"+setup+"\n"+js.replace(/<\/script/gi,"<\\/script")+"\n}else{document.getElementById('demo').textContent='Preview only. Open in a browser.'}</script>\n</body>");
   fs.writeFileSync(dest,html);
}
module.exports={base,root,url,setup,preview,controls,mock};
if(require.main===module){
    fs.mkdirSync(path.join(base,"release"),{recursive:true});
    preview(process.argv[2]||path.join(base,"release","KYRO-Modules-Preview.html"));
}
