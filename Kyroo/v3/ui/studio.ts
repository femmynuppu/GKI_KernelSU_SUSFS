type KyroControl = {
    id:string; group:string; unit:string; choices:string[]; value:string|null; global:boolean;
};
type Tuning = {
    revision:number; profile:string; controls:KyroControl[];
    profiles:Record<string,Record<string,string>>; paused:string[]; owned:string[];
    backups:{stamp:number;count:number}[]; poll:number; debounce:number; suspended:boolean; pending:boolean
};
type StudioHost = {
    command:(values:string[])=>Promise<Tuning>;
    preset:(scope:string,hex:string)=>Promise<{values:Record<string,string>;skipped:number}>;
    sheet:(title:string,hint:string,confirm:string,action?:()=>void)=>void;
    toast:(value:string)=>void;
    writable:()=>boolean;
    scopes:()=>[string,string][];
    english:()=>boolean;
};

function createStudio(ui:StudioHost){
    const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
    const b=(id:string)=>$<HTMLButtonElement>(id);
    const list=$<HTMLSelectElement>("scope");
    const dialog=document.querySelector("dialog")!;
    const text=(id:string,en:string)=>ui.english()?en:id;
    const bind=(id:string,value:string)=>{$(id).textContent=value;};
    const element=<K extends keyof HTMLElementTagNameMap>(tag:K,body="")=>{
        const e=document.createElement(tag);
        e.textContent=body;
        return e;
    };
    type Names=Record<string,[string,string]>;
    const groups:Record<string,[string,string,string,string,string]>={
        cpu:["CPU","CPU","cpu","Pilih pengatur frekuensi, batas bawah dan jeda penyesuaian per kelompok inti.","Set governors, frequency floors and rate limits for each cluster."],
        scheduler:["Penjadwalan","Scheduling","balanced","Uclamp membatasi rentang beban yang dilihat penjadwal. Angkanya bukan persentase frekuensi.","Uclamp adjusts the utilization range seen by the scheduler. It does not set frequency percentages."],
        gpu:["GPU Mali","Mali GPU","chip","Atur frekuensi minimum GPU dan parameter GED yang tersedia.","Choose the GPU floor and available GED parameters."],
        bus:["Memori dan penyimpanan","Memory and storage","layers","Nilai DDR memakai satuan driver. UFS mengatur penyimpanan internal.","DDR uses the driver’s native units. UFS controls internal storage."],
        game:["FPSGO dan GBE","FPSGO & GBE","gamepad","Ubah satu nilai setiap kali, lalu periksa waktu frame di Monitor. Hasilnya bergantung pada game dan driver.","Change one setting at a time and check frame times in Monitor. Results depend on the game and driver."],
        touch:["Respons sentuhan","Touch response","hand","Atur respons prosesor saat layar disentuh. Untuk memilih 480 Hz, buka Pengaturan.","Adjust processor response to input. For 480 Hz reporting, use Settings."],
        memory:["Memori virtual","Virtual memory","archive","Pengaturan kernel ini berlaku untuk semua aplikasi. Hindari perubahan besar saat RAM hampir habis.","These kernel settings affect every app. Avoid large changes when free memory is low."],
        network:["Jaringan TCP","TCP networking","net","Opsi TCP ini berlaku untuk seluruh perangkat. Game yang memakai UDP tidak mengikuti setelan TCP.","These TCP options apply across the device. They do not control UDP traffic."],
        battery:["Batas pengisian","Charging limits","cell","Hanya batas yang lebih rendah atau sama dengan nilai driver yang ditawarkan. Pilih Ikuti sistem untuk memulihkan nilai awal. Dukungan bypass fisik belum terverifikasi.","Only limits at or below the current driver value are offered. Select System default to restore the original setting. Hardware bypass is unverified."]
    };
    const labels:Names={
        eas:["Penjadwalan hemat energi","Energy-aware scheduling"],
        topMin:["Aplikasi utama · Uclamp minimum","Top app · Uclamp minimum"],
        topMax:["Aplikasi utama · Uclamp maksimum","Top app · Uclamp maximum"],
        topLatency:["Utamakan respons aplikasi utama","Top app latency sensitivity"],
        fgMin:["Latar depan · Uclamp minimum","Foreground · Uclamp minimum"],
        fgMax:["Latar depan · Uclamp maksimum","Foreground · Uclamp maximum"],
        fgLatency:["Utamakan respons latar depan","Foreground latency sensitivity"],
        gpuGov:["Pengatur frekuensi GPU","GPU governor"],gpuMin:["Frekuensi minimum GPU","GPU frequency floor"],
        smartBoost:["Boost adaptif GED","GED smart boost"],gpuBoost:["Boost GPU","GPU boost"],
        frameOptimize:["Optimasi per frame","Frame-based optimization"],gpuMargin:["Margin DVFS","DVFS margin"],
        gpuStep:["Langkah DVFS","DVFS loading step"],gpuBoostLevel:["Tingkat boost","Boost level"],
        ddrGov:["Pengatur frekuensi DDR","DDR governor"],ddrMin:["Batas bawah DDR","DDR floor"],
        ddrMax:["Batas atas DDR","DDR ceiling"],turboQos:["DVFSRC Turbo QoS","DVFSRC Turbo QoS"],
        touchGame:["Mode game panel sentuh","Touch panel game mode"],touchDeboost:["Lepaskan boost saat render","Deboost during rendering"],
        fpsGame:["Mode game FPSGO","FPSGO game mode"],forceFpsgo:["Kebijakan FPSGO","FPSGO policy"],
        vip:["Prioritas VIP FBT","FBT VIP priority"],blcBoost:["Boost BLC","BLC boost"],fstbSelf:["Kontrol frame FSTB","FSTB self control"],
        gbeSecond:["Game Boost Engine 2","Game Boost Engine 2"],ufsDelay:["Jeda clock UFS","UFS clock gate delay"],
        magtAverage:["Arus rata-rata MAGT","MAGT average current"],magtMax:["Arus maksimum MAGT","MAGT maximum current"],
        ufsGov:["Pengatur frekuensi UFS","UFS governor"],ufsScale:["Penyesuaian clock UFS","UFS clock scaling"],
        fpsgo:["FPSGO","FPSGO"],boostTa:["Boost aplikasi utama","Top app boost"],
        rescue:["Pemulihan frame","Frame rescue"],ultraRescue:["Pemulihan ekstra","Ultra rescue"],
        filterFrames:["Filter frame minimum","Minimum frame filter"],heavyMask:["Masker CPU untuk beban berat","Heavy CPU mask"],
        rescuePercent:["Ambang pemulihan","Rescue threshold"],floorBound:["Batas bawah FBT","FBT floor bound"],
        headroomOpp:["Cadangan OPP","OPP headroom"],rescueEnhance:["Tambahan frekuensi FBT","FBT frequency enhancement"],
        downThrottle:["Jeda penurunan FBT","FBT down delay"],quantile:["Persentil FSTB","FSTB quantile"],
        gbe:["Game Boost Engine","Game Boost Engine"],dropThreshold:["Ambang penurunan FPS","FPS drop threshold"],
        touchBoost:["Boost saat disentuh","Touch boost"],touchTa:["Boost aplikasi utama","Top app boost"],
        touchFg:["Boost latar depan","Foreground boost"],touchSmooth:["Perhalus sentuhan","Touch smoothing"],
        swap:["Prioritas swap","Swappiness"],stat:["Interval statistik VM","VM statistics interval"],
        watermark:["Cadangan halaman memori","Watermark scale factor"],compaction:["Pemadatan proaktif","Proactive compaction"],
        cache:["Tekanan cache VFS","VFS cache pressure"],ttl:["Waktu simpan minimum MGLRU","MGLRU minimum TTL"],
        fastOpen:["TCP Fast Open","TCP Fast Open"],schedStats:["Statistik penjadwal","Scheduler statistics"],
        autoCork:["Penggabungan paket otomatis","TCP autocorking"],vmaRead:["Baca awal swap VMA","VMA swap read-ahead"],
        mglru:["MGLRU · reklamasi halaman","MGLRU · page reclaim"],
        chargeEnd:["Berhenti mengisi pada","Charge end threshold"],currentLimit:["Batas arus pengisian","Charging current ceiling"]
    };
    const suffix:Names={Gov:["Pengatur frekuensi","Governor"],Min:["Frekuensi minimum","Minimum frequency"],Up:["Jeda naik","Up rate limit"],Down:["Jeda turun","Down rate limit"]};
    for (const [n,range] of [["0","0–3"],["4","4–6"],["7","7"]]){
        for (const [name,[id,en]] of Object.entries(suffix))labels["cpu"+n+name]=["CPU "+range+" · "+id,"CPU "+range+" · "+en];
    }
    const nameOf=(c:KyroControl)=>labels[c.id]?.[ui.english()?1:0]??c.id;
    const valueOf=(c:KyroControl,s:string|null)=>{
        if(!s)return "–";
        if(s==="auto")return text("Ikuti sistem","System default");
        if(c.unit==="mode")return s==="2"?text("Otomatis","Automatic"):s==="1"?text("Aktif","On"):text("Nonaktif","Off");
        if(c.unit==="mask")return s==="112"?"CPU 4–6":s==="240"?"CPU 4–7":s==="255"?"CPU 0–7":s;
        if(c.unit==="mA")return s+" mA";
        if(c.unit==="mask-lru")return Number(s)===7?text("Penuh · 7","Full · 7"):Number(s)===3?text("Standar · 3","Standard · 3"):Number(s)===1?text("Dasar · 1","Basic · 1"):s;
        if(c.unit==="bool")return ["1","Y"].includes(s)?text("Aktif","On"):text("Nonaktif","Off");
        if(s==="max")return text("Maksimum","Maximum");
        if(c.unit==="kHz"||c.unit==="Hz"||c.unit==="uA")return String(+s/(c.unit==="Hz"?1e6:1000))+(c.unit==="uA"?" mA":" MHz");
        if(c.unit==="us")return s+" µs";
        if(c.unit==="%")return String(+s)+"%";
        return s+(["s","ms"].includes(c.unit)?" "+c.unit:"");
    };
    let state:Tuning|undefined;
    let loading=false,token=0;
    let writes=0;
    let activeGroup="";
    let activeScope="global";
    const scopeName=()=>list.selectedOptions[0]?.text??"";
    const auto=()=>text("Ikuti sistem","System default");
    const notice=(str:string)=>bind("studioStatus",str);
    const supported=(c:KyroControl)=>!!c.choices.length;
    function readResult(raw:Tuning){
        if(!Array.isArray(raw?.controls)||raw.controls.length>128||!Number.isSafeInteger(raw.revision)||
            !Array.isArray(raw.backups)||!raw.profiles||!Array.isArray(raw.paused)||!Array.isArray(raw.owned)||
            raw.controls.some(c=>!Object.hasOwnProperty.call(labels,c.id)||!Array.isArray(c.choices)||c.choices.length>160
              ||c.choices.some(v=>typeof v!=="string"||!/^[a-zA-Z0-9_.-]{1,48}$/.test(v))))throw Error(text("Data driver tidak lengkap.","Incomplete driver data."));
        state=raw;
    }
    function draw(){
        const o=state;
        list.disabled=!o||loading||writes>0;
        b("rescan").disabled=loading||writes>0;
        $("studioUtilities").hidden=!o;
        const blocked=!ui.writable();
        const wrapper=$("studioGroups");
        if(!o){wrapper.replaceChildren();return;}
        const scopes=ui.scopes();
        for(const key of Object.keys(o.profiles)) {
            if(!scopes.some(([id])=>id===key)) scopes.push([key,key+text(" · tanpa aturan"," · unassigned")]);
        }
        list.replaceChildren(...scopes.map(([id,name])=>new Option(name,id)));
        if(!scopes.some(([id])=>id===activeScope))activeScope="global";
        list.value=activeScope;
        const scoped=activeScope!=="global";
        bind("scopeNote",scoped?text("Pilihan di sini dipakai saat profil atau aturan aplikasi ini aktif. Pengaturan lain mengikuti setelan umum.","Overrides take effect while this profile or app rule is active. Other settings use the global values."):
            text("Atur nilai dasar di sini. Profil aplikasi punya prioritas tertinggi saat aktif.","These are your defaults. An active app rule takes priority."));
        const accessible=o.controls.filter(supported).length;
        notice(loading?text("Memeriksa driver…","Checking drivers…"):blocked?text("Hanya baca. Periksa status modul di Pengaturan.","Read only. Check the module in Settings."):
            o.pending?text("Pemulihan belum selesai. Coba pulihkan setelan awal.","Recovery pending. Try restoring defaults."):
            o.suspended?text("Sebagian penyesuaian dijeda karena layar mati atau suhu meningkat.","Some overrides are paused while the display is off or the device is warm."):
            o.paused.length?text(o.paused.length+" opsi dijeda. Nilai driver berubah atau tidak tersedia.",o.paused.length+" settings paused because a driver changed or is unavailable."):
            text(accessible+" dari "+o.controls.length+" pengaturan bisa diubah.",accessible+" of "+o.controls.length+" settings can be changed."));
        const box=element("div");box.className="panel";
        for(const [k,[id,en,icon]] of Object.entries(groups)){
            const all=o.controls.filter(c=>c.group===k && (!scoped||!c.global));
            if(!all.length)continue;
            const rows=all.filter(supported);
            const n=all.filter(c=>o.profiles[activeScope]?.[c.id]).length;
            const item=element("button");item.className="row";item.id="group-"+k;item.disabled=loading||!!writes;
            const glyph=element("i");
            const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
            const use=document.createElementNS(svg.namespaceURI,"use");
            use.setAttribute("href","#"+icon);svg.append(use);svg.setAttribute("aria-hidden","true");glyph.append(svg);
            const title=element("span",text(id,en));
            title.append(element("small",rows.length?text(rows.length+" bisa diubah",rows.length+" adjustable"):text("Lihat dukungan driver","View driver support")));
            const count=element("b",n?text(n+" khusus",n+" set"):rows.length?text("Atur","Edit"):text("Detail","Details"));
            item.append(glyph,title,count,chevron());
            item.onclick=()=>openGroup(k);
            box.append(item);
        }
        wrapper.replaceChildren(box);
        bind("timingNote",text("Periksa tiap ","Check every ")+time(o.poll)+text(" · tunggu "," · wait ")+time(o.debounce));
        b("clearScope").disabled=blocked||!o.profiles[activeScope]||!!writes;
        b("timing").disabled=blocked||!!writes;
        b("importPreset").disabled=blocked||!!writes;
        b("copies").disabled=blocked||!!writes;
    }
    function time(value:number){return value<1000?value+" ms":String(value/1000).replace(".",text(",","."))+" "+text("detik","s");}
    function chevron(){
        const s=document.createElementNS("http://www.w3.org/2000/svg","svg");
        const u=document.createElementNS(s.namespaceURI,"use");
        u.setAttribute("href","#chev");s.setAttribute("aria-hidden","true");s.append(u);return s;
    }
    async function load(group=""){
        if(writes||loading)return;
        const serial=++token;
        loading=true;draw();notice(text("Memeriksa driver…","Checking drivers…"));
        try{
            const raw=await ui.command(["status"]);
            if(serial!==token)return;
            readResult(raw);
            if(group&& !$("studio").hidden)openGroup(group);
        }catch{
            if(serial===token){
                state=undefined;
                notice(text("Driver belum terbaca. Ketuk Periksa lagi.","Could not read the drivers. Tap Refresh."));
            }
        }finally{loading=false;draw();}
    }
    function warning(msg:string){
        if(dialog.open)bind("invalid",msg);else ui.toast(msg);
    }
    async function change(args:string[],done?:()=>void){
        if(!state||writes||!ui.writable())return;
        writes++;draw();bind("invalid","");
        const controls=Array.from($("content").querySelectorAll<HTMLButtonElement|HTMLSelectElement>("select,button"));
        for(const node of controls)node.disabled=true;
        const pane=$("content");pane.setAttribute("aria-busy","true");
        const view=pane.firstChild;
        let ok=false;
        try{
            readResult(await ui.command(args));ok=true;
        }catch(error){
            try{readResult(await ui.command(["status"]));}catch{state=undefined;}
            warning(error instanceof Error?error.message:text("Belum tersimpan. Periksa lagi.","Not saved. Check again."));
        }finally{
            writes--;draw();pane.removeAttribute("aria-busy");
            if(view===pane.firstChild&&dialog.open){
                if(ok&&done){done();}
                else if(activeGroup&&state){openGroup(activeGroup,true);}
                else if(!state)dialog.close();
                else for(const node of controls)node.disabled=false;
            }
            if(ok)ui.toast(text("Setelan tersimpan.","Settings saved."));
        }
    }
    function openGroup(k:string,keep=false){
        if(!state)return;
        activeGroup=k;
        const group=groups[k];
        const message=$("invalid").textContent;
        const offset=dialog.scrollTop;
        const activeId=(document.activeElement as HTMLElement)?.id;
        ui.sheet(text(group[0],group[1]),text(group[3],group[4]),"");
        const entries=state.controls.filter(c=>c.group===k && (activeScope==="global"||!c.global));
        const root=$("content");
        const scope=element("p",scopeName());scope.className="groupContext";root.append(scope);
        const usable=entries.filter(c=>supported(c)||state!.profiles[activeScope]?.[c.id]);
        if(!usable.length)root.append(element("p",text("Kernel tidak menyediakan kontrol yang cocok. Daftar di bawah hanya untuk dibaca.","No matching controls are available. The list below is read only.")));
        for(const c of usable){
            const picked=state.profiles[activeScope]?.[c.id]??"auto";
            const label=element("label");label.className="tuningField";
            const title=element("span",nameOf(c));
            const meta=element("small",text("Terbaca ","Reported ")+valueOf(c,c.value)+(state.paused.includes(c.id)?text(" · dijeda"," · paused"):""));
            title.append(meta);
            const sel=element("select");sel.id="tune-"+c.id;sel.setAttribute("aria-label",nameOf(c));
            sel.append(new Option(activeScope==="global"?auto():text("Ikuti setelan umum","Inherit"),"auto"));
            for(const s of c.choices)sel.append(new Option(valueOf(c,s),s));
            if(!c.choices.includes(picked)&&picked!=="auto"){
                const old=new Option(valueOf(c,picked)+text(" · tersimpan"," · saved"),picked);old.disabled=true;sel.append(old);
            }
            sel.value=picked;sel.disabled=!ui.writable()||writes>0;
            sel.onchange=()=>{
                if(!state)return;
                const args=["set",activeScope,c.id,sel.value,String(state.revision)];
                if(c.group==="battery"&&sel.value!=="auto"){
                    ui.sheet(nameOf(c),text("Tetapkan batas ","Set the limit to ")+valueOf(c,sel.value)+text("? Laju pengisian bisa berkurang. Periksa hasilnya di Baterai.","? This may slow charging. Check the result in Battery."),text("Terapkan","Apply"),()=>void change(args,()=>openGroup(k)));
                }else void change(args);
            };
            label.append(title,sel);root.append(label);
        }
        const absent=entries.filter(c=>!usable.includes(c));
        if(absent.length){
            const details=element("details");details.className="absent";
            details.append(element("summary",text("Hanya baca atau tidak tersedia","Read only or unavailable")+" ("+absent.length+")"));
            for(const c of absent){const row=element("p",nameOf(c));row.append(element("b",valueOf(c,c.value)));details.append(row);}
            root.append(details);
        }
        if(keep){
            if(message)bind("invalid",message);
            if(activeId)$(activeId)?.focus({preventScroll:true});
            dialog.scrollTop=offset;
        }
    }
    function copies(){
        activeGroup="";
        ui.sheet(text("Cadangan tuning","Tuning backups"),text("Cadangan ini mencakup pengaturan lanjutan dan waktu deteksi. Lima salinan terakhir disimpan di ponsel.","Backups include advanced settings and detection timing. The five latest copies stay on this device."),"");
        const root=$("content");
        const save=element("button",text("Simpan salinan","Save a copy"));save.className="link";save.id="snapshot";
        save.onclick=()=>void change(["save"],copies);root.append(save);
        const backups=state?.backups??[];
        if(!backups.length)root.append(element("p",text("Belum ada cadangan.","No backups yet.")));
        for(const item of backups){
            const when=new Intl.DateTimeFormat(ui.english()?"en-GB":"id-ID",{dateStyle:"medium",timeStyle:"medium"}).format(item.stamp*1000);
            const row=element("div");row.className="slot";
            for(const key of ["restore","delete"]){
                const label=key==="restore"?text("Pulihkan","Restore"):text("Hapus","Delete");
                const btn=element("button",key==="restore"?when:label);
                if(key==="restore")btn.append(element("small",text(item.count+" penyesuaian",item.count+" overrides")));
                btn.setAttribute("aria-label",label+" "+when);
                btn.onclick=()=>ui.sheet(label+text(" cadangan?"," backup?"),when,label,()=>void change([key,String(item.stamp)],copies));
                row.append(btn);
            }
            root.append(row);
        }
    }
    b("importPreset").onclick=()=>{
        if(!state||!ui.writable())return;
        activeGroup="";
        const target=activeScope;
        const title=text("Impor setelan PerfMTK","Import PerfMTK settings");
        const help=target.includes(".")?
            text("Tempel profil .conf atau isi app_profiles.conf. KYRO akan mencari GBE, batas bawah DDR dan Uclamp maksimum untuk aplikasi ini.",
                "Paste a .conf profile or app_profiles.conf. KYRO checks GBE, the DDR floor and maximum Uclamp for this app."):
            text("Tempel isi profil .conf. KYRO hanya menawarkan nilai yang didukung perangkat ini. Setelan suhu dan pengisian akan dilewati.",
                "Paste a .conf profile. Only supported values are offered. Charging and thermal settings are skipped.");
        ui.sheet(title,help,
            text("Tinjau","Review"),async()=>{
                const raw=new TextEncoder().encode(field.value.trim());
                if(!raw.length||raw.length>4096){warning(text("Masukkan teks hingga 4 KiB.","Enter up to 4 KiB of text."));return;}
                b("confirm").disabled=true;
                try{
                    const hex=Array.from(raw,v=>v.toString(16).padStart(2,"0")).join("");
                    const reply=await ui.preset(target,hex);
                    if(!state||!dialog.open||!field.isConnected)return;
                    const selected:{field:HTMLInputElement;key:string}[]=[];
                    ui.sheet(text("Tinjau penyesuaian","Review overrides"),scopeName()+" · "+reply.skipped+text(" opsi dilewati"," skipped"),
                        text("Terapkan","Apply"),()=>{
                            const set=selected.filter(v=>v.field.checked).map(v=>v.key);
                            if(!set.length||!state){warning(text("Pilih setidaknya satu opsi.","Select at least one setting."));return;}
                            void change(["merge",target,set.join(","),String(state.revision)],()=>dialog.close());
                        });
                    for(const [id,value] of Object.entries(reply.values)){
                        const c=state.controls.find(r=>r.id===id);
                        if(!c||c.group==="battery"||!c.choices.includes(value))continue;
                        const box=element("input");box.type="checkbox";box.checked=true;
                        const label=element("label");label.className="option";
                        const name=element("span",nameOf(c));
                        const old=state.profiles[target]?.[id];
                        name.append(element("small",(old?valueOf(c,old):auto())+" → "+valueOf(c,value)));
                        label.append(name,box);$("content").append(label);
                        selected.push({field:box,key:id+":"+value});
                    }
                    if(!selected.length){
                        b("confirm").hidden=true;
                        warning(text("Tidak ada setelan yang cocok dengan profil dan driver ini.","No settings match this profile and driver."));
                    }
                }catch{if(field.isConnected)warning(text("Berkas tidak bisa dibaca. Periksa nama bagian dan nilai yang berulang.","Could not read this profile. Check the sections and repeated values."));}
                finally{b("confirm").disabled=false;}
            });
        const label=element("label",text("Isi profil","Profile contents"));
        const field=element("textarea");field.id="presetText";field.maxLength=4096;field.rows=7;field.placeholder="[GPU]\nGED_SMART_BOOST=1";field.spellcheck=false;
        label.append(field);$("content").append(label);
    };
    b("rescan").onclick=()=>void load();
    list.onchange=()=>{activeScope=list.value;draw();};
    b("copies").onclick=copies;
    b("clearScope").onclick=()=>{
        activeGroup="";
        ui.sheet(text("Kembalikan setelan profil?","Clear profile overrides?"),scopeName(),text("Kembalikan","Clear"),()=>void change(["clear",activeScope],()=>dialog.close()));
    };
    b("timing").onclick=()=>{
        if(!state)return;
        activeGroup="";
        ui.sheet(text("Deteksi aplikasi","App detection"),text("Pemeriksaan yang lebih sering bisa menambah beban CPU. Waktu tunggu mencegah profil berganti saat aplikasi hanya terbuka sebentar.","More frequent checks can use more CPU. A delay avoids profile changes for brief app switches."),text("Terapkan","Apply"),()=>{
            void change(["timing",poll.value,debounce.value],()=>dialog.close());
        });
        function field(id:string,title:string,values:number[],selected:number){
            const l=element("label",title),s=element("select");s.id=id;
            values.forEach(v=>s.append(new Option(v?time(v):text("Langsung","Immediately"),String(v))));
            s.value=String(selected);l.append(s);$("content").append(l);return s;
        }
        const poll=field("appPoll",text("Periksa aplikasi aktif setiap","Check active app every"),[1000,1500,2000,3000,4000,6000],state.poll);
        const debounce=field("appDelay",text("Tunggu sebelum mengganti profil","Wait before switching"),[0,250,500,1000,1500,2000,3000],state.debounce);
    };
    return {
        open:(battery=false)=>{
            if(battery)activeScope="global";
            if(state&&battery)openGroup("battery");else void load(battery?"battery":"");
        },
        redraw:draw,
        reset:()=>{state=undefined;activeScope="global";token++;draw();}
    };
}
