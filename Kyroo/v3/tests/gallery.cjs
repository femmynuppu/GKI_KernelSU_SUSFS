// Capture the downloadable preview without connecting a device or changing the UI.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"..");
const preview=path.join(root,"release/KYRO-Modules-Preview.html");
const dir=process.env.GALLERY||path.join(root,"qa");
async function main(){
    fs.mkdirSync(dir,{recursive:true});
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined});
    const errors=[];
    try{
        const p=await browser.newPage({viewport:{width:412,height:933},locale:"id-ID",
            timezoneId:"Asia/Jakarta",colorScheme:"light",deviceScaleFactor:1.5});
        p.setDefaultTimeout(8000);
        p.on("pageerror",error=>errors.push(error.message));
        await p.route(/^https?:/,route=>{errors.push("External request");return route.abort()});
        await p.goto(pathToFileURL(preview).href);
        const capture=async name=>{
            await p.waitForTimeout(420);
            assert.match(await p.locator("#demo").textContent(),/Simulasi/);
            assert(await p.locator("#demo").isVisible());
            await p.screenshot({path:path.join(dir,name+".png"),animations:"disabled"});
        };
        await p.waitForFunction(()=>document.querySelector("#hz").textContent==="120 Hz");
        await p.waitForFunction(()=>document.querySelector("#cpuTrace").getAttribute("d")?.length>110,
                                undefined,{timeout:18000});
        await capture("home");
        await p.click("#advanced");
        await p.waitForSelector("#group-cpu");
        await capture("tuning");
        await p.click("#theme");
        await p.click("#live");
        await p.click("#measure");
        await p.waitForFunction(()=>document.querySelector("#gameFps").textContent==="58 FPS");
        await capture("monitor");
        assert.deepEqual(errors,[]);
    }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
