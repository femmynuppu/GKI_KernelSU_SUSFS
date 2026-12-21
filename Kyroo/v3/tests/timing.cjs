// A/B test of the two real WebUIs. Only KernelSU responses are simulated.
const {chromium}=require("playwright");
const {url,mock,base}=require("./lab.cjs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {createHash}=require("node:crypto");
const fs=require("node:fs");
const assert=require("node:assert/strict");
const sha=p=>createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const previous=process.env.BASELINE||path.resolve(base,"../v2");
const before=path.join(previous,"module/webroot/index.html");
const baseline=fs.existsSync(before);
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const suites=[["KYRO Modules",url,base]];
if(baseline)suites.unshift(["Alpha 11",pathToFileURL(before).href,previous]);
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM||undefined});
 const runs=[],errors=[],memory=[];
 try{
  for(const [name,file,root] of suites){
    const page=await browser.newPage({viewport:{width:390,height:844},locale:"id-ID",colorScheme:"light"});
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.addInitScript({content:mock+"\nmock();"});
    await page.route(/^https?:/,r=>r.abort());
    const key=name==="Alpha 11"?"sample":"pulse";
    const rows=[];
    for(const delay of [0,250,800]){
      for(let i=0;i<5;i++){
        await page.goto(file);
        await page.waitForFunction(()=>document.getElementById('hz').textContent==="120 Hz");
        const result=await page.evaluate(async ({key,delay})=>{
            let resolve,reject;
            const finished=new Promise((a,b)=>{resolve=a;reject=b});
            let began=0,ui=0,sent=0,confirmed=0,released=0,held=false,applied=false,read=false;
            const start=()=>{
               began=performance.now();
               const ctl=document.querySelector("#guard");
               ctl.click();
               ui=performance.now()-began;
               applied=ctl.checked;
            };
            const timeout=setTimeout(()=>reject(Error("No response")),4200);
            const exec=window.ksu.exec;
            function check(){
               if(confirmed&&(!delay||read)){clearTimeout(timeout);resolve()}
            }
            window.ksu.exec=(cmd,opt,cb)=>{
              const mode=cmd.split(" ")[3],original=window[cb];
              if(mode===key&&!held&&delay){
                  held=true;
                  window[cb]=(...args)=>{
                      start();
                      setTimeout(()=>{
                          released=performance.now()-began;
                          original(...args);
                          read=true;check();
                      },delay);
                  };
              }
              if(mode==="toggle"){
                  sent=performance.now()-began;
                  window[cb]=(...args)=>{
                      confirmed=performance.now()-began;
                      original(...args);check();
                  };
              }
              return exec(cmd,opt,cb);
            };
            if(!delay)start();
            await finished;
            const round=n=>+n.toFixed(2);
            return {uiMs:round(ui),sentMs:round(sent),confirmedMs:round(confirmed),
                    releasedMs:round(released),applied,saved:window.state.config.guard,
                    writes:window.maxWrites,concurrent:window.maxPending};
        },{delay,key});
        assert.equal(result.applied,true);assert.equal(result.saved,1);
        assert.equal(result.writes,1);
        if(delay){
           assert(result.releasedMs>=delay-5);
           if(key==="pulse")assert(result.sentMs<result.releasedMs,"write queued behind telemetry");
           else assert(result.sentMs>=result.releasedMs-2,"serialized reference was not observed");
        }
        rows.push({delay,run:i+1,...result});
      }
    }
    const medians=[0,250,800].map(ms=>{
      const slice=rows.filter(r=>r.delay===ms);
      const summarise=k=>median(slice.map(x=>x[k]));
      return {delay:ms,ui:summarise("uiMs"),sent:summarise("sentMs"),confirmation:summarise("confirmedMs")};
    });
    console.log(name,JSON.stringify(medians));
    runs.push({name,sha256:sha(path.join(root,"module/webroot/app.js")),rows,medians});
    // Explicit GC is restricted to the host browser harness. This is not Android PSS.
    const devtools=await page.context().newCDPSession(page);
    await devtools.send("HeapProfiler.enable");
    await page.goto(file);await page.waitForFunction(()=>document.getElementById('hz').textContent==="120 Hz");
    const sequence=await page.evaluate(()=>{
       const v=window.samples;
       Object.defineProperty(document,"hidden",{configurable:true,value:true});
       document.dispatchEvent(new Event("visibilitychange"));
       return !!v;
    });
    assert.equal(sequence,false);
    const marks=[];
    let total=0;
    for(const n of [0,50,500,2000]){
       total+=n;
       await page.evaluate(n=>{for(let i=0;i<n;i++){
         document.getElementById(i%2===0?"live":"prefs").click();
       }},n);
       await page.waitForTimeout(400);
       await devtools.send("HeapProfiler.collectGarbage");
       const heap=await devtools.send("Runtime.getHeapUsage");
       const dom=await devtools.send("Memory.getDOMCounters");
       const rendered=await page.evaluate(()=>({arrows:document.querySelectorAll("#detail svg").length,live:document.querySelectorAll("*").length}));
       if(key==="pulse")assert.equal(rendered.arrows,1);
       marks.push({switches:total,heapBytes:heap.usedSize,embedderBytes:heap.embedderHeapUsedSize,
           backingStorageBytes:heap.backingStorageSize,documents:dom.documents,nodes:dom.nodes,...rendered});
    }
    memory.push({name,marks});await page.close();
  }
  assert.deepEqual(errors,[]);
  const report={environment:"Chromium "+browser.version()+" "+process.platform+" "+process.arch+", bridge simulated, scheduled write callback 25 ms, 390 x 844",runs,memory};
  if(process.env.TIMINGS)fs.writeFileSync(process.env.TIMINGS,JSON.stringify(report,null,2)+"\n");
  console.log("DOM and heap snapshots",JSON.stringify(memory));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
