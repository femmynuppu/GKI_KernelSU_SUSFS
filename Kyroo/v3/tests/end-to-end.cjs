// The browser only submits validated argument vectors to a private host fixture.
const {chromium}=require("playwright");
const {base,url}=require("./lab.cjs");
const path=require("node:path");
const fs=require("node:fs");
const assert=require("node:assert/strict");
const {execFileSync,execFile}=require("node:child_process");
const {spawn}=require("node:child_process");
const {createInterface}=require("node:readline");
const {promisify}=require("node:util");
const run=promisify(execFile);
async function check(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true});
 const root=execFileSync("python3",["-B",path.resolve(base,"tests/device.py"),"fixture"],{encoding:"utf8"}).trim();
 assert(/^\/(?:private\/)?tmp\/kyro-ui-[a-zA-Z0-9_-]+$/.test(root));
 const target=path.join(root,"data/adb/modules/kyroo_13t/kyroo.sh");
 const env={PATH:"/bin:/usr/bin",SYSROOT:root};
 const file=k=>path.join(root,k);
 const read=k=>fs.readFileSync(file(k),"utf8").trim();
 const put=(k,v)=>fs.writeFileSync(file(k),v+"\n");
 const cmd=(...a)=>run("/bin/sh",[target,...a],{env,timeout:12000,maxBuffer:163840});
 const errors=[],calls=[];const streams=new Map();
 try{
    await cmd("boot");
    if(!fs.existsSync(file("state/config")))put("state/config","stock stock 0 0 0 0 1 - 8 auto 0 - 0 0,0,0,0");
    const p=await browser.newPage({viewport:{width:412,height:915},locale:"id-ID",reducedMotion:"reduce"});
    p.setDefaultTimeout(10000);
    p.on("pageerror",e=>errors.push(e.message));
    let tick=0;
    function ticks(){
        tick++;
        put("proc/stat",Array.from({length:8},(_,i)=>"cpu"+i+" "+(90-10*i)*tick+" 0 0 "+(10+10*i)*tick+" 0 0 0 0").join("\n"));
    }
    await p.exposeFunction("fixtureStream",(exe,raw,opts,key)=>{
        const args=JSON.parse(raw);
        assert.equal(exe,"/data/adb/ksu/bin/busybox");
        assert.equal(opts,"{}");
        assert.deepEqual(args.slice(0,3),["sh","/data/adb/modules/kyroo_13t/kyroo.sh","stream"]);
        assert.match(args[3],/^[0-9]+$/);
        assert(["brief","full"].includes(args[4]));
        assert.match(key,/^kyro_stream_[0-9]+$/);
        const child=spawn("/bin/sh",[target,...args.slice(2)],{env,stdio:["ignore","pipe","ignore"]});
        streams.set(key,child);calls.push("stream");
        createInterface({input:child.stdout}).on("line",line=>{
            ticks();
            p.evaluate(([name,data])=>window[name]?.stdout.emit("data",data),[key,line]).catch(()=>{});
        });
        child.on("exit",code=>{
            streams.delete(key);
            p.evaluate(([name,status])=>window[name]?.emit("exit",status),[key,code]).catch(()=>{});
        });
    });
    await p.exposeFunction("fixtureTransfer",async command=>{
       const prefix="/data/adb/ksu/bin/busybox sh /data/adb/modules/kyroo_13t/kyroo.sh ";
       assert(command.startsWith(prefix));
       const args=command.slice(prefix.length).split(" ");
       assert(args.every(x=>/^[a-zA-Z0-9_.,:-]+$/.test(x)));
       assert(["pulse","panel","status","studio","lease","toggle","apply","reset","generate","import","clocks","packages","modes","game","save","profiles","delete","restore","options","heat","frames","session","record"].includes(args[0]));
       if(args[0]==="pulse"){
         tick++;
         put("proc/stat",Array.from({length:8},(_,i)=>"cpu"+i+" "+(90-10*i)*tick+" 0 0 "+(10+10*i)*tick+" 0 0 0 0").join("\n"));
       }
       calls.push(args[0]);
       try{const result=await cmd(...args);return [0,result.stdout.trim(),result.stderr.trim()];}
       catch(err){errors.push(args[0]+" "+err.stderr?.slice(0,80));return [1,"",err.stderr||"error"];}
    });
    await p.addInitScript(()=>{window.ksu={exec:(cmd,opts,key)=>{
       if(opts!=="{}")throw Error("option schema");
       window.fixtureTransfer(cmd).then(r=>window[key]?.(...r));
    }};});
    const click=id=>p.locator("#"+id).click();
    const wait=()=>p.waitForFunction(()=>document.querySelector("#settings").getAttribute("aria-busy")==="false");
    const visible=async id=>p.locator("#"+id).textContent();
    await p.goto(url);
    await p.waitForFunction(()=>document.querySelector("#cpuTop").textContent==="55%"&&document.getElementById("hz").textContent==="120 Hz");
    assert.equal(await visible("gpuTop"),"38%");
    assert.equal(await visible("ram"),"6,61 GiB / 11,18 GiB");
    assert.equal(await visible("temp"),"35,4 °C");
    await click("live");
    await p.waitForFunction(()=>document.querySelector("#cpuTemp").textContent==="40,0 °C");
    assert.equal(await visible("gpuTemp"),"41,0 °C");
    assert.equal(await visible("sfHz"),"120 Hz");
    await click("power");assert.equal(await visible("signedPower"),"4,80 W");
    await click("prefs");await click("guard");await wait();
    assert.equal(read("state/config").split(" ")[3],"1");
    await click("bbr");await wait();assert.equal(read("proc/sys/net/ipv4/tcp_congestion_control"),"cubic");
    await p.locator("[data-profile=balanced]").click();await wait();
    assert.equal(read("state/effective"),"balanced:stock");
    assert.equal(read("sys/devices/system/cpu/cpufreq/policy0/scaling_max_freq"),"1600000");
    await click("rate");await p.check("input[value='144']");await click("confirm");await wait();
    assert.equal(read("miui_refresh_rate"),"144");
    await click("advanced");await p.waitForSelector("#group-game");
    await click("importPreset");
    await p.fill("#presetText",'[CPU]\nUP_RATE_LIMIT_US="500 1000 250"\n[GPU]\nGED_SMART_BOOST=1\n[VM]\nUNKNOWN_KEY=5');
    await click("confirm");await p.waitForSelector("#content input[type=checkbox]");
    assert.equal(await p.locator("#content input[type=checkbox]").count(),4);
    await click("confirm");await p.waitForFunction(()=>!document.querySelector("dialog").open);
    assert.equal(read("sys/module/ged/parameters/ged_smart_boost"),"1");
    assert.equal(read("sys/devices/system/cpu/cpufreq/policy7/schedutil/up_rate_limit_us"),"250");
    await click("group-game");
    await p.selectOption("#tune-gbe","1");
    await p.waitForFunction(()=>!document.querySelector("#tune-gbe").disabled);
    assert.equal(read("sys/kernel/gbe/gbe_enable"),"1"); await click("close");
    await click("group-memory");
    await p.selectOption("#tune-swap","60");
    await p.waitForFunction(()=>!document.querySelector("#tune-swap").disabled);
    assert.equal(read("proc/sys/vm/swappiness"),"60");await click("close");
    await click("prefs");await click("perApp");await click("importRules");
    await p.fill("#importText","com.example.arcade=performance;fps=120;vendor_key=5");
    await click("confirm");await p.waitForSelector("#content input[type=checkbox]");await click("confirm");await wait();
    assert(read("state/config").includes("com.example.arcade:performance:120"));
    assert.equal(read("state/effective"),"performance:120");
    await click("live");await click("record");await click("confirm");
    await p.waitForFunction(()=>document.querySelector("#record").textContent==="Selesai");
    await click("record");await p.waitForFunction(()=>document.querySelector("#record").textContent==="Uji lagi");
    assert.equal(await visible("sessionFps"),"–");
    await click("forget");await p.waitForFunction(()=>document.querySelector("#gameResultStats").hidden);
    await click("prefs");
    await click("reset");await click("confirm");await wait();
    assert.equal(read("proc/sys/vm/swappiness"),"80");
    assert.equal(read("sys/kernel/gbe/gbe_enable"),"0");
    assert.equal(read("miui_refresh_rate"),"120");
    await p.addInitScript(()=>{window.__enableStream=true;});
    await p.evaluate(()=>{
        window.ksu.spawn=(...args)=>window.fixtureStream(...args);
        Object.defineProperty(document,"hidden",{configurable:true,value:false});
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await p.waitForFunction(()=>document.querySelector("#cpuTop").textContent==="55%"&&!document.querySelector("#memoryTop").hidden);
    assert.equal(streams.size,1);
    await click("live");
    await p.waitForFunction(()=>document.getElementById("cpuTemp").textContent==="40,0 °C");
    await click("prefs");await click("guard");await wait();
    assert.equal(read("state/config").split(" ")[3],"1");
    await p.evaluate(()=>{
        Object.defineProperty(document,"hidden",{configurable:true,value:true});
        document.dispatchEvent(new Event("visibilitychange"));
    });
    for(let i=0;i<40&&streams.size;i++)await p.waitForTimeout(65);
    assert.equal(streams.size,0);
    await p.evaluate(()=>{
        window.ksu.spawn=()=>{throw Error("legacy host");};
        Object.defineProperty(document,"hidden",{configurable:true,value:false});
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await p.waitForFunction(()=>document.getElementById("temp").textContent==="35,4 °C");
    await cmd("reset");
    assert.deepEqual(errors,[]);
    console.log("Full WebUI → shell → Rust → mock drivers PASS",calls.length,"bridge calls", [...new Set(calls)].join(","));
 }finally{
    for(const child of streams.values())child.kill();
    await browser.close();
    put("data/adb/modules/kyroo_13t/disable","1");
    await cmd("session","clear").catch(()=>{});
    await run(path.join(root,"data/adb/modules/kyroo_13t/bin/kyro"),["notify"],{env}).catch(()=>{});
    if(root.includes("/kyro-ui-")&&fs.existsSync(file("fixture-only")))fs.rmSync(root,{recursive:true,force:true});
 }
}
check().catch(e=>{console.error(e);process.exitCode=1});
