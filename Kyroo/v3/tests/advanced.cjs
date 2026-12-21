const {chromium}=require("playwright");
const fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const {base,url,setup,controls}=require("./lab.cjs");
const assert=require("node:assert/strict");
const shotRoot=process.env.SHOTS;
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM||undefined});
 let count=0,checks=0,minContrast=20;
 const errors=[],requests=[];
 const names=Array.from(new Set(controls.map(n=>n.group)));
 try{
    const p=await browser.newPage({viewport:{width:390,height:844},colorScheme:"light",locale:"id-ID"});
    p.setDefaultTimeout(5500);
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",msg=>{if(msg.type()==="error")errors.push(msg.text().slice(0,160))});
    await p.route(/^https?:/,r=>{requests.push(r.request().url());return r.abort()});
    const wait=ms=>p.waitForTimeout(ms);
    const click=async id=>{await p.locator("#"+id).click();count++};
    const text=id=>p.locator("#"+id).textContent();
    const select=async(id,value)=>{await p.locator("#"+id).selectOption(value);count++};
    const shot=async n=>{if(shotRoot){await wait(360);await p.screenshot({path:path.join(shotRoot,n+".png")});}};
    const idle=()=>p.waitForFunction(()=>!document.querySelector("#content").hasAttribute("aria-busy")&&document.querySelector("#settings").getAttribute("aria-busy")==="false");
    const stable=()=>p.waitForFunction(()=>document.getElementById("group-cpu")&&!document.getElementById("group-cpu").disabled);
    const measured=()=>p.waitForFunction(()=>document.querySelector("#hz").textContent.includes("Hz")&&document.querySelector("#cpuTop").textContent.includes("%"));
    async function inspect(where){
        const data=await p.evaluate(()=>{
            const faults=[],visible=node=>node.getClientRects().length&&node.offsetWidth;
            if(document.querySelectorAll("#detail svg").length!==1)faults.push("duplicate chevron");
            if(document.documentElement.scrollWidth>innerWidth+1)faults.push("body overflow");
            const dlg=document.querySelector("dialog");
            if(dlg.open&&dlg.scrollWidth>dlg.clientWidth+1)faults.push("dialog overflow");
            const rgb=s=>s.match(/[\d.]+/g).map(Number);
            const y=s=>s.slice(0,3).map(v=>v/255).map(t=>t<=.04045?t/12.92:Math.pow((t+.055)/1.055,2.4)).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
            let contrast=20;
            for(const e of document.querySelectorAll("button,header span,p,h1,h2,h3,small,dd,dt,b,select,strong,.sub,summary")){
                if(!visible(e)||e.closest("[hidden]")||!e.textContent.trim()||e.matches(".sr,.dial"))continue;
                if(e.scrollWidth>e.clientWidth+3&&e.clientWidth>0&&e.tagName!=="SELECT")faults.push("width "+e.tagName+":"+e.id+":"+e.textContent.slice(0,22));
                const box=e.getBoundingClientRect();
                if((box.width<43.95||box.height<43.95)&&e.matches("button,select,summary"))faults.push("tap "+e.tagName+":"+e.id+" "+box.width+" "+box.height);
                if(e.tagName==="SELECT"&&!e.labels?.length&&!e.getAttribute("aria-label"))faults.push("no label "+e.id);
                if(e.tagName==="BUTTON"&&!e.innerText.trim()&&!e.getAttribute("aria-label"))faults.push("no name "+e.id);
                if(![...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||e.closest(":disabled")||e.closest("#message"))continue;
                let bg,ptr=e;
                while(ptr){let value=getComputedStyle(ptr).backgroundColor;
                    if(!value.startsWith("rgb"))break;
                    const col=rgb(value);if(col.length===3||col[3]===1){bg=col;break;}ptr=ptr.parentElement;}
                if(!bg)continue;
                const fg=y(rgb(getComputedStyle(e).color)),base=y(bg);
                const ratio=(Math.max(fg,base)+.05)/(Math.min(fg,base)+.05);
                if(ratio<4.49)faults.push("contrast "+e.id+" "+ratio.toFixed(2)+" "+e.textContent.slice(0,26));
                contrast=Math.min(contrast,ratio);
            }
            return {faults,contrast};
        });
        minContrast=Math.min(minContrast,data.contrast);
        assert.deepEqual(data.faults,[],where+" "+JSON.stringify(data.faults));
        checks++;
    }
    await p.goto(pathToFileURL(path.join(base,"release/KYRO-Modules-Preview.html")).href);
    await measured();assert.match(await text("demo"),/Simulasi/);
    await click("advanced");await stable();await click("group-game");
    assert(await p.isVisible("#tune-gbe"));
    await click("close");await click("importPreset");
    await p.fill("#presetText",'[CPU]\nMIN_FREQS="400000 800000 1000000"\nUP_RATE_LIMIT_US=500\n[VM]\nMGLRU=3\n[GBE]\nSWAPPINESS=60');
    await click("confirm");await p.waitForSelector("#content input[type=checkbox]");
    assert.equal(await p.locator("#content input[type=checkbox]").count(),7);
    await click("confirm");await idle();
    assert.equal(await p.evaluate(()=>window.mockStudio.profiles.global.cpu7Min),"1000000");
    await select("scope","com.example.arcade");
    await click("importPreset");
    await p.fill("#presetText","com.example.arcade=performance;gbe=1;uclamp_max=85;dram_min=350000000\ncom.example.other=balanced;gbe=0");
    await click("confirm");await p.waitForSelector("#content input[type=checkbox]");
    assert.equal(await p.locator("#content input[type=checkbox]").count(),3);
    await click("confirm");await idle();
    assert.equal(await p.evaluate(()=>window.mockStudio.profiles["com.example.arcade"].topMax),"85.00");
    await click("prefs");await click("touch");await idle();
    assert(await p.locator("#touch").isChecked());await click("en");assert.match(await text("demo"),/Simulation/);
    await p.addInitScript({content:setup});
    await p.goto(url);
    await measured();await click("id");
    await p.setViewportSize({width:412,height:915});
    await p.waitForFunction(()=>document.getElementById("cpuTrace").getAttribute("d").length>0);
    await shot("home-light");
    await inspect("home");
    await click("advanced");await stable();
    await shot("studio-light");
    assert.equal(await p.locator("#studioGroups button").count(),names.length);
    for(const name of names){
        await click("group-"+name);
        await inspect("group-"+name);
        if(name==="cpu")await shot("studio-cpu");
        for(const feature of controls.filter(c=>c.group===name&&c.choices.length)){
            const sel="tune-"+feature.id,value=feature.choices.find(v=>v!==feature.value);
            assert.notEqual(value,undefined,sel);
            await select(sel,value);
            if(name==="battery"){assert((await text("title")).length);await click("confirm");}
            await idle();
            assert.equal(await p.locator("#"+sel).inputValue(),value,sel);
            await select(sel,"auto");
            await idle();
            assert.equal(await p.locator("#"+sel).inputValue(),"auto",sel);
        }
        if(name==="memory")assert.match(await text("content"),/MGLRU/);
        if(name==="game"){await p.locator("#content summary").click();assert.match(await text("content"),/MAGT/);}
        await click("close");
    }
    await select("scope","com.example.arcade");
    assert.equal(await p.locator("#group-battery").count(),0);
    await click("group-game");await select("tune-gbe","1");await idle();await click("close");
    assert.match(await text("group-game"),/khusus/);
    await click("clearScope");await click("confirm");await idle();assert(await p.isDisabled("#clearScope"));
    await click("timing");await select("appPoll","1000");await select("appDelay","250");await click("confirm");await idle();
    assert.match(await text("timingNote"),/250 ms/);
    await click("copies");await click("snapshot");await idle();
    assert(await p.isVisible(".slot"));await p.locator(".slot button:first-child").first().click();await click("confirm");await idle();
    await p.locator(".slot button:last-child").first().click();await click("confirm");await idle();await click("close");
    await click("rescan");await stable();
    await select("scope","global");await click("group-game");
    await p.evaluate(()=>window.deny=true);await select("tune-gbe","1");await idle();
    assert.equal(await p.locator("#tune-gbe").inputValue(),"auto");assert((await text("invalid")).length>0);
    await p.evaluate(()=>window.deny=false);await click("close");
    await click("power");await shot("battery-light");await click("chargeOptions");await p.waitForSelector("#tune-chargeEnd");
    await select("tune-chargeEnd","75");await click("close");
    assert.equal(await p.evaluate(()=>window.mockStudio.profiles.global?.chargeEnd),undefined);
    await click("live");await click("measure");
    await p.waitForFunction(()=>document.querySelector("#gameFps").textContent==="58 FPS");
    assert.match(await text("frameTime"),/19,2/);
    await click("measure");assert.equal(await text("gameFps"),"–");
    await click("record");await select("recordGame","com.example.arcade");await click("confirm");
    await p.waitForFunction(()=>document.querySelector("#record").textContent==="Selesai");
    await click("record");
    await p.waitForFunction(()=>document.querySelector("#record").textContent==="Uji lagi");
    assert.match(await text("sessionFps"),/60 FPS/);await click("forget");
    await p.waitForFunction(()=>document.querySelector("#gameResultStats").hidden);
    await click("prefs");await click("perApp");await click("importRules");
    await p.fill("#importText","com.example.demo=performance;fps=120;touch=game;render_boost=1\ncom.example.two=powersave;unknown=3");
    await click("confirm");await p.waitForSelector("#content input[type=checkbox]");
    assert.match(await text("content"),/dilewati/);
    await click("confirm");await idle();assert.match(await p.evaluate(()=>window.state.config.rules),/com.example.demo:performance:120:both/);
    await p.locator("#quick [data-profile=performance]").click();await idle();
    assert.equal(await p.evaluate(()=>state.config.profile),"performance");
    await click("theme");await click("live");await click("measure");await shot("monitor-dark");
    await click("power");await shot("battery-dark");await click("prefs");await shot("home-dark");
    await click("theme");await click("prefs");
    for(const w of [320,360,390,412,480,600,820,1024]){
        await p.setViewportSize({width:w,height:w===820?390:844});
        for(const lang of ["id","en"]){
            await click(lang);
            for(const d of [false,true]){
                if((await p.locator("html").getAttribute("data-dark"))!==String(d))await click("theme");
                for(const tab of ["prefs","advanced","live","power"]){
                    await click(tab);if(tab==="advanced")await stable();
                    await inspect([w,lang,d,tab].join("-"));
                }
            }
        }
    }
    await p.setViewportSize({width:390,height:844});
    await click("prefs");await click("about");await p.waitForSelector("dialog[open]");await p.keyboard.press("Escape");assert(!await p.isVisible("dialog"));
    await p.locator("#advanced").focus();await p.keyboard.press("Enter");await stable();
    await p.keyboard.press("Tab");assert(await p.evaluate(()=>document.activeElement.matches(":focus-visible")));
    await p.emulateMedia({reducedMotion:"reduce"});
    await click("prefs");
    assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector("#settings")).animationName),"none");
    await p.evaluate(()=>window.stale=true);
    await p.waitForSelector("#retry");
    assert.equal(await text("temp"),"–");
    await p.evaluate(()=>window.stale=false);
    await click("retry");await measured();
    assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log("WebUI advanced PASS",JSON.stringify({widths:8,language:2,themes:2,groups:names.length,registry:controls.length,count,checks,minContrast}));
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
