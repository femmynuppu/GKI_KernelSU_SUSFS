function initApp(){
type Value = number | null;
type Core = [Value, Value, Value];
type Snapshot = {
    usage?:Value[]; batteryWatts?:Value; ddrRaw?:Value; coreOnline?:string|null; remainingMinutes?:Value;
    chargeType:string|null;fastCharge:boolean|null;inputSuspended:boolean|null;chargeControlEndThreshold:Value;psiSomeAvg10:Value;psiFullAvg10:Value;
    time:number; cpu:Core[]; gpu:Value; gpuKHz:Value; temp:Value; cpuTemp:Value; gpuTemp:Value;
    temps:[string,Value][]; ramTotal:Value; ramAvail:Value; swapTotal:Value; swapUsed:Value;
    zramTotal:Value; zramUsed:Value; zramPhys:Value; zramAlgo:string|null;
    hz:Value; touchHz:Value; brightness:Value; charging:boolean|null; capacity:Value; microamps:Value; microvolts:Value; cycles:Value; fullUAh:Value; designUAh:Value; soh:Value;
};
type PanelStats = {
    statusOverride:boolean|null;halReady:boolean|null; skinC:Value; skinSeverity:Value;
    zonesEnabled:Value; zonesKnown:Value; displayManagerHz:Value; surfaceHz:Value;
};
type Sample = PanelStats & {pinned?:number;routing:string;alert:string;severity:Value;mode:string; caps?:Value[]|null; tcp?:string; data:Snapshot; displayHz:Value; thermalHz:Value; miuiHz:Value; targetHz:string; reason:string; pressure:string};
let english=false;
const t=(id:string,en:string)=>english?en:id;
const idNames = {stock:"Bawaan",battery:"Hemat",balanced:"Seimbang",performance:"Performa",eco:"Hemat+",custom:"Kustom"};
let names=idNames;
type Config = {
    rules:string; sleep:number; limits:string;
    profile:keyof typeof names; hz:string; touch:number; guard:number;
    bbr:number; size:number; algo:string; managed:number;
};
type Info = {
    options?:Options;
    previous:Config|null; config:Config; blocked:boolean; conflicts:string; problem:boolean; thermalDisabled:boolean;
    perf:{hz:number[]; touch:boolean; touchLabel:string; cpu:boolean; gpu:boolean; guard:boolean};
    mem:{algos:string[];preferred:string;little:string;bbr:boolean;tcp:string;activeAlgo:string;activeKiB:Value;diskKiB:Value};
};
type Bridge = {exec(command:string,opts:string,callback:string):void;spawn?:(command:string,args:string,opts:string,key:string)=>void};
const host = window as unknown as Window & {ksu?:Bridge; [key:string]:unknown};
const el = <T extends HTMLElement=HTMLElement>(id:string) => document.getElementById(id) as T;
const button = (id:string) => el<HTMLButtonElement>(id);
const input = (id:string) => el<HTMLInputElement>(id);
function put(node:Element, value:string) {
    if (node.textContent !== value) node.textContent = value;
}
const show = (id:string,value:string) => put(el(id),value);
function make<K extends keyof HTMLElementTagNameMap>(tag:K,label="") {
    const node = document.createElement(tag);
    if (label) node.textContent=label;
    return node;
}
const dash = "–";
let info:Info|undefined;
let draft:Config;
let changing = false;
let serial = 0;
let toastId = 0;
function toast(text:string) {
    show("message",text);
    el("message").hidden=false;
    clearTimeout(toastId);
    toastId=window.setTimeout(()=>el("message").hidden=true,2800);
}

const packageId = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
function validApps(ids:string[]) {
    return ids.length<=16 && ids.join(",").length<=2048 && ids.every(id=>id.length<=150 && packageId.test(id)) && new Set(ids).size===ids.length;
}
type Operation="status"|"sample"|"panel"|"pulse"|"lease"|"frames"|"import"|"session"|"record"|"studio"|"apply"|"memory"|"reset"|"packages"|"toggle"|"clocks"|"profiles"|"save"|"restore"|"delete"|"generate"|"options"|"heat"|"modes"|"game";
let queue=Promise.resolve();
let revision=0;
function request<T>(op:Operation,args:string[]=[]):Promise<T> {
    if(op==="panel"||op==="pulse"||op==="frames"||op==="sample"||op==="lease"||op==="import"||op==="session"&&args[0]==="get")return execute<T>(op,args);
    const write=!["status","packages","clocks","profiles","generate","modes"].includes(op) && !(op==="studio" && args[0]==="status");
    if(write)revision++;
    const result=queue.then(()=>execute<T>(op,args));
    queue=result.then(()=>{},()=>{});
    return result.finally(()=>{if(write)revision++;});
}
function execute<T>(op:Operation,args:string[]):Promise<T> {
    return new Promise((resolve,reject)=>{
        if (!host.ksu?.exec) return reject(Error(t("Buka melalui KernelSU Manager.","Open in KernelSU Manager.")));
        if (!args.every(s=>/^[A-Za-z0-9_.,:-]+$/.test(s))) return reject(Error(t("Pilihan tidak valid.","Invalid option.")));
        const name="kyroo_"+Date.now()+"_"+(++serial);
        const limit = op==="pulse"||op==="lease"?2500:op==="sample"||op==="panel"||op==="frames" ? 7500 : 20000;
        const timer=window.setTimeout(()=>{
            delete host[name];
            reject(Error(t("KernelSU belum merespons. Periksa status sebelum mencoba lagi.","KernelSU timed out. Check the status before trying again.")));
        },limit);
        function cleanup(){clearTimeout(timer);delete host[name];}
        host[name]=(code:number,out:string,err:string)=>{
            cleanup();
            if (Number(code)!==0) {
                if(op==="studio"){
                    const code=(err??"").match(/KYRO_([a-z]+)/)?.[1];
                    const message:Record<string,string>={
                        blocked:t("Ada modul lain yang aktif. Periksa Pengaturan.","Another module is active. Check Settings."),
                        revision:t("Profil berubah. Periksa lagi sebelum menyimpan.","Profile changed. Check again before saving."),
                        range:t("Batas bawah tidak boleh melebihi batas atas.","The minimum cannot exceed the maximum."),
                        unsupported:t("Pilihan ini tidak tersedia di driver.","This choice is unavailable on your driver."),
                        changed:t("Setelan sudah diubah oleh sistem.","The system changed this setting."),
                        readback:t("Driver tidak mengonfirmasi nilai baru.","The driver did not confirm the new value."),
                        readonly:t("Driver menolak perubahan.","The driver rejected this change."),
                        recovery:t("Pemulihan belum selesai. Periksa driver terlebih dahulu.","Recovery pending. Check the driver first.")
                    };
                    return reject(Error(message[code??""]??t("Belum tersimpan. Periksa lagi status driver.","Not saved. Refresh the driver status.")));
                }
                if (/sedang bekerja/i.test(err)) return reject(Error(t("KYRO sedang memproses setelan. Coba lagi.","KYRO is busy. Try again.")));
                if (op==="memory" && /swap aktif|swap menjadi aktif/i.test(err)) return reject(Error(t("Swap masih aktif atau statusnya belum jelas. Ukuran ZRAM tetap sama.","Swap is active or its status is unclear. ZRAM size is unchanged.")));
                if (op==="reset") return reject(Error(t("Pemulihan belum selesai. Periksa profil dan swap di Monitor.","Restore incomplete. Check your profile and swap in Monitor.")));
                return reject(Error(t(err?.trim().slice(-260)||"Perintah ditolak. Periksa dukungan perangkat.","Request failed. Check the module status and supported options.")));
            }
            try { resolve(JSON.parse(out)); }
            catch { reject(Error(t("Data dari modul tidak terbaca.","Could not read the module response."))); }
        };
        try {
            const command=["/data/adb/ksu/bin/busybox","sh","/data/adb/modules/kyroo_13t/kyroo.sh",op,...args].join(" ");
            host.ksu.exec(command,"{}",name);
        } catch (error) { cleanup(); reject(error); }
    });
}

function dark(on:boolean) {
    document.documentElement.dataset.dark=String(on);
    el("theme").querySelector("use")!.setAttribute("href",on?"#sun":"#moon");
    el("theme").setAttribute("aria-label",on?t("Pakai tema terang","Use light theme"):t("Pakai tema gelap","Use dark theme"));
}
dark(matchMedia("(prefers-color-scheme: dark)").matches);
button("theme").onclick=()=>dark(document.documentElement.dataset.dark!=="true");
type Page="settings"|"monitor"|"powerView"|"studio";
let page:Page="settings";
const pages=[["prefs","settings"],["live","monitor"],["power","powerView"],["advanced","studio"]] as const;
function tab(target:Page,go=true) {
    page=target;
    for(const [btn,section] of pages){
        el(section).hidden=target!==section;
        el(btn).setAttribute("aria-pressed",String(target===section));
    }
    const label=page==="monitor"?t("Pengaturan","Settings"):t("Lihat monitor","View monitor");
    if(detailLabel.nodeValue!==label)detailLabel.nodeValue=label;
    if(go)el("message").hidden=true;
    document.body.dataset.page=page;
    if(page==="settings"&&previous)homeChart(previous.data);
    if(page==="monitor"||page==="powerView"){
        if(previous)drawMonitor(previous,loads);
        if(page==="monitor"&&go)schedule(0);
    }
    if(go&&feedKey&&feedDetail!==detailMode()){
        feedDetail=detailMode();
        const saved=feedKey;
        void request<boolean>("lease",[saved,feedDetail]).catch(()=>{if(saved===feedKey)endFeed(true);});
    }
    if(page!=="monitor"){if(measuring)stopFrames();clearTimeout(sessionTimer);sessionRev++;sessionWait=false;}
    else if(go)void sessionRead();
    else sessionDraw();
    if(page==="studio"){
        if(go&&info)studio.open();
        else studio.redraw();
    }
    if(go&&!document.hidden)window.scrollTo({top:0,behavior:"instant"});
}
const detailLabel=el("detail").firstChild!;
button("detail").onclick=()=>tab(page==="monitor"?"settings":"monitor");
for(const [id,target] of pages)button(id).onclick=()=>tab(target);

const dialog=document.querySelector("dialog")!;
const content=el("content");
function sheet(title:string,hint:string,confirm:string,action?:()=>void) {
    show("title",title); show("hint",hint); show("invalid","");
    content.replaceChildren();
    show("close",action?t("Batal","Cancel"):t("Tutup","Close"));
    button("confirm").disabled=false;
    button("confirm").hidden=!action;
    show("confirm",confirm);
    button("confirm").onclick=()=>action?.();
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
}
button("close").onclick=()=>dialog.close();
dialog.onclick=e=>{if(e.target===dialog) dialog.close();};
const domainLabels=["CPU 0–3","CPU 4–6","CPU 7","Mali-G610"];
const emptyLimits="0,0,0,0";
function hasCustom(){return !!draft.limits && draft.limits!==emptyLimits;}
function powerOptions():[string,string][] {
    return Object.entries(names).filter(([id])=>id!=="custom"||hasCustom());
}
function select(title:string,entries:[string,string][],value:string) {
    const label=make("label",title), node=make("select");
    for (const [key,text] of entries) node.add(new Option(text,key));
    node.value=value;
    label.append(node);content.append(label);
    return node;
}
type HeatState={heat:number;bootHeat:number;heatLevel:number;canSeparate:boolean};
type Options = HeatState & {care:number;language:"id"|"en";sleepProfile:"battery"|"eco";singlePage:number;pageCluster:Value;zramOnly:boolean;powerAidl:boolean;route:boolean};
const off=()=>t("Nonaktif","Off");
const yesNo=(value:boolean|null|undefined)=>value===true?t("Ya","Yes"):value===false?t("Tidak","No"):dash;
const heatLabel=(level:number)=>level===2?t("Sedang","Moderate"):level===3?t("Berat","Severe"):off();
function validHeat(s:HeatState|undefined):s is HeatState{
    return !!s&&[2,3].includes(s.heatLevel)&&[0,s.heatLevel].includes(s.heat)&&
        [0,s.heatLevel].includes(s.bootHeat)&&typeof s.canSeparate==="boolean";
}
function rules() {
    return draft.rules ? draft.rules.split(",").map(entry=>entry.split(":")) : [];
}
const flags=["touch","guard","bbr","sleep"] as const;
type Change={key:typeof flags[number]; value:number};
const switches: Change[]=[];
function updateDraft({key,value}:Change){
    draft[key]=value;
}
for (const key of flags) input(key).onchange=()=>{
    const change={key,value:Number(input(key).checked)};
    updateDraft(change);
    const last=switches[switches.length-1];
    if(switches.length>1 && last.key===key) switches[switches.length-1]=change;
    else switches.push(change);
    render();
    if(switches.length===1) void flushSwitches();
};
async function flushSwitches(){
    clearTimeout(timer);
    while(switches.length && info && !info.blocked){
        const {key,value}=switches[0];
        try {
            const result=await request<{config:Config;previous:Config;tcp:string}>("toggle",[key,String(value)]);
            if(!result?.config||result.config[key]!==value)throw Error(t("Setelan belum tersimpan.","Settings not saved."));
            info.config=result.config;
            info.previous=result.previous;
            info.mem.tcp=result.tcp;
        }catch(error){
            toast(error instanceof Error?error.message:t("Setelan gagal disimpan.","Could not save settings."));
            try{info=await request<Info>("status");}catch{info=undefined;}
        }
        switches.shift();
        if(info){
            draft={...info.config};
            for(const change of switches) updateDraft(change);
        }
        render();
    }
    if(switches.length){
        switches.length=0;
        if(info)draft={...info.config};
        render();
    }
    schedule(0);
}
function tcpLabel(m:Info["mem"]){
    show("tcpHelp",(m.bbr?t("TCP aktif · ","Active TCP · "):t("BBR tidak tersedia · ","BBR unavailable · "))+(m.tcp?.toUpperCase()||dash));
}
function render(){
    const unavailable = !info || info.blocked || changing;
    const lock = unavailable || switches.length>0;
    const perf=info?.perf, m=info?.mem;
    const adjustable=!!(perf?.cpu||perf?.gpu);
    el("settings").setAttribute("aria-busy",String(changing||switches.length>0));
    const available={sleep:adjustable,touch:perf?.touch,guard:perf?.guard,bbr:m?.bbr};
    for(const key of flags){
        input(key).disabled=unavailable||!available[key];
        input(key).setAttribute("aria-busy",String(switches.some(s=>s.key===key)));
        input(key).checked=!!available[key]&&!!draft?.[key];
    }
    button("profile").disabled=lock||!adjustable;
    for(const option of document.querySelectorAll<HTMLButtonElement>("#quick button")){
        option.disabled=lock||!adjustable;
        option.setAttribute("aria-pressed",String(option.dataset.profile===draft?.profile));
    }
    show("profileState",draft?.profile==="eco"||draft?.profile==="custom"?names[draft.profile]:"");
    button("chargeOptions").disabled=lock;
    button("measure").disabled=!info;
    button("record").disabled=!info||lock||sessionWait;
    if(page==="studio")studio.redraw();
    button("rate").disabled=lock||!perf?.hz.length;
    button("perApp").disabled=lock||!adjustable;
    button("tune").disabled=lock||!adjustable;
    button("library").disabled=lock;
    for(const key of ["care","adaptive","sleepProfile","pageMode","gameModes","generate"])button(key).disabled=lock||!info?.options;
    button("pageMode").disabled=lock||!(info?.options?.zramOnly||info?.options?.singlePage);
    button("undo").hidden=!info?.previous;
    button("undo").disabled=lock;
    button("memory").disabled=lock||!m?.algos.length;
    button("reset").disabled=lock;
    rateStatus();
    if (!info || !perf || !m) return;
    const label=(id:string,text:string)=>put(el(id).querySelector("b")!,text);
    label("profile",draft.profile==="custom"||draft.profile==="eco"?names[draft.profile]:t("Lihat","View"));
    const o=info.options;
    if(o){
        label("care",o.care?o.care+"%":off());
        label("adaptive",heatLabel(o.heat));
        show("heatHelp",validHeat(o)?t("Setelah mulai ulang · ","After restart · ")+heatLabel(o.bootHeat):dash);
        label("sleepProfile",names[o.sleepProfile]);
        label("pageMode",!o.zramOnly&&!o.singlePage?dash:o.singlePage&&o.pageCluster===0?t("1 halaman","1 page"):o.singlePage?t("Cek ulang","Check"):t("Sistem","System"));
    }
    label("tune",draft.profile==="custom"?t("Aktif","Active"):hasCustom()?t("Edit","Edit"):t("Atur","Set up"));
    label("rate",draft.hz==="stock"?t("Otomatis","Automatic"):draft.hz+" Hz");
    const count=(n:number)=>n+t(" aplikasi",n===1?" app":" apps");
    label("perApp",draft.rules?count(rules().length):t("Atur","Set up"));
    label("memory",draft.managed?draft.size+" GiB":t("Atur","Set up"));
    show("profileHelp",perf.cpu&&perf.gpu?t("Lihat batas CPU dan GPU tiap profil","Compare CPU and GPU limits"):perf.cpu?t("CPU · GPU mengikuti sistem","CPU · System controls GPU"):perf.gpu?t("GPU · CPU mengikuti sistem","GPU · System controls CPU"):t("Kontrol frekuensi tidak tersedia","Frequency control unavailable"));
    show("touchHelp",perf.touch?t("Gunakan mode 480 Hz dari Goodix.","Use Goodix 480 Hz reporting."):t("Driver belum mendukung pengaturan ini.","This driver does not support this control."));
    if(!m.algos.length) label("memory",t("Tidak tersedia","Unavailable"));
    show("memHelp",!m.algos.length?t("Perangkat ZRAM tidak terdeteksi","No ZRAM device detected"):draft.managed?t("Target · ","Target · ")+(draft.algo==="auto"?m.preferred:draft.algo):t("Disarankan 8 GiB · ","Suggested size 8 GiB · ")+(m.preferred||dash));
    tcpLabel(m);
    const warnings:string[]=[];
    if(info.thermalDisabled) warnings.push(t("Semua zona suhu yang terbaca nonaktif. Periksa proteksi suhu sebelum menjalankan aplikasi berat.","All readable thermal zones are disabled. Check thermal protection before running demanding apps."));
    else if(info.conflicts.includes("thermal_engine_disabler_only")) warnings.push(t("Ada modul yang mematikan proteksi suhu. Periksa sebelum menjalankan aplikasi berat.","A module disables thermal protection. Check it before running demanding apps."));
    if(info.blocked) warnings.push(info.conflicts?t("Hanya Monitor yang tersedia. Nonaktifkan modul berikut di KernelSU lalu mulai ulang ponsel. ","Monitoring only. Disable these modules in KernelSU and restart your phone. ")+info.conflicts.split(",").join(", "):t("Hanya Monitor yang tersedia. Periksa status modul di KernelSU lalu mulai ulang ponsel.","Monitoring only. Check the module in KernelSU and restart your phone."));
    if(info.problem) warnings.push(t("Sebagian perubahan belum terverifikasi. Periksa Monitor sebelum mencoba lagi.","Some changes are unverified. Check Monitor before trying again."));
    show("conflict",warnings.join(" "));el("conflict").hidden=!warnings.length;
}
function applyProfile(){
    const d=draft;
    if(!Object.hasOwnProperty.call(names,d.profile)||!["stock","60","90","120","144"].includes(d.hz)) return toast(t("Periksa pilihan profil.","Check your profile settings."));
    void mutate("apply",[d.profile,d.hz,d.touch,d.guard,0,0,d.bbr,"-",d.rules||"-",d.sleep,...(d.limits&&d.limits!==emptyLimits?[d.limits]:[])].map(String));
}

const numeric=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const unit=(v:Value,suffix:string,n=0)=>numeric(v)?v.toFixed(n).replace(".",t(",","."))+suffix:dash;
const gib=(k:Value)=>numeric(k)?unit(k/1048576," GiB",2):dash;
const freq=(k:Value)=>numeric(k)?unit(k/1000," MHz"):dash;
const ratio=(a:Value,b:Value)=>numeric(a)&&numeric(b)&&b>0&&a>=0&&a<=b?gib(a)+" / "+gib(b):dash;
function used(s:Snapshot):Value {
    return numeric(s.ramTotal)&&numeric(s.ramAvail)&&s.ramTotal>0&&s.ramAvail>=0&&s.ramTotal>=s.ramAvail?s.ramTotal-s.ramAvail:null;
}
function load(core:Core,old?:Core):Value {
    if (!old) return null;
    const [idle,total]=core,[oldIdle,oldTotal]=old;
    if(!numeric(total)||!numeric(idle)||!numeric(oldTotal)||!numeric(oldIdle)) return null;
    const dt=total-oldTotal,di=idle-oldIdle;
    return dt>0 && di>=0 && di<=dt ? Math.round(100*(dt-di)/dt) : null;
}
let loads:Value[]=[];
let previous:Sample|undefined;
let panelHz:Value=null;
let readback=false;
let lastPanel=0;
let severity:Value=null;
let panel:PanelStats|undefined;
function drawThermal(){
    const thermalNames=["Normal",t("Ringan","Light"),heatLabel(2),heatLabel(3),t("Kritis","Critical"),t("Darurat","Emergency"),t("Mati otomatis","Shutdown")];
    const describe=(v:unknown)=>numeric(v)&&Number.isInteger(v)&&thermalNames[v]?thermalNames[v]+" · "+v:dash;
    show("severity",describe(severity));
    show("skinSeverity",describe(panel?.skinSeverity));
    show("skinC",unit(panel?.skinC??null," °C",1));
    show("overrideStatus",yesNo(panel?.statusOverride));
    show("halReady",panel?.halReady===true?t("Siap","Ready"):panel?.halReady===false?t("Belum siap","Not ready"):dash);
    const enabled=panel?.zonesEnabled,known=panel?.zonesKnown;
    show("zoneCount",numeric(enabled)&&numeric(known)&&enabled>=0&&enabled<=known&&known>0?enabled+" / "+known:dash);
    show("dmHz",unit(panel?.displayManagerHz??null," Hz"));
    show("sfHz",unit(panel?.surfaceHz??null," Hz"));
    show("miuiLimit",unit(miuiHz," Hz"));
    const main=info?.config.hz;
    show("primaryHz",!main?dash:main==="stock"?t("Otomatis","Automatic"):unit(+main," Hz"));
    let note="";
    if(panel?.statusOverride===true){
        note=t("Status suhu Android sedang dipaksa. Periksa pembacaan HAL sebelum menilai suhu perangkat.","Android thermal status is overridden. Check the HAL readings before assessing device temperature.");
    }else if(!numeric(severity)||panel?.halReady!==true||!numeric(panel?.skinSeverity)){
        note=t("Sebagian data suhu belum terbaca. Coba lagi sebentar lagi.","Some thermal readings are missing. Check again when sensors are available.");
    }else if(panel.skinSeverity!==severity){
        note=t("Status Android dan sensor permukaan berbeda. Keduanya bisa mencakup sensor dan waktu pembacaan yang berbeda.","Android and skin status differ. They can reflect different sensors and sampling times.");
    }
    el("thermalNote").hidden=!note;show("thermalNote",note);
}

let thermalHz:Value=null,miuiHz:Value=null;
function rateStatus(){
    const hz=panelHz??previous?.data.hz??null;
    const profileTarget=previous?.mode && previous.mode!=="unknown" ? previous.targetHz : info?.config.hz;
    const target=profileTarget && profileTarget!=="stock"?Number(profileTarget):null;
    const mainTarget=info?.config.hz;
    const active=unit(hz," Hz"), desired=unit(target," Hz");
    show("requested",numeric(target)?desired:t("Otomatis","Automatic"));
    show("thermalHz",unit(thermalHz," Hz"));
    const edited=draft && mainTarget!==draft.hz;
    show("rateHelp",edited?t("Menerapkan…","Applying…"):t("Layar saat ini · ","Current display · ")+active);
    let notice="";
    if(numeric(thermalHz) && target && thermalHz<target && !info?.blocked){
        const cap=unit(thermalHz," Hz");
        notice=t("HyperOS membatasi layar ke "+cap+" karena suhu. Target "+desired+".","HyperOS limits the display to "+cap+" due to heat. Target "+desired+".");
    }else if(target && numeric(hz) && Math.abs(hz-target)>0.5){
        notice=t("Target "+desired+". Layar masih berjalan di "+active+".","Target "+desired+". The display is still running at "+active+".");
        if(numeric(miuiHz)&&miuiHz<target) notice+=t(" Batas HyperOS saat ini "," The current HyperOS limit is ")+unit(miuiHz," Hz")+".";
    }
    if (readback && numeric(hz) && !changing) {
        readback=false;
        toast(notice || (target && Math.abs(hz-target)<0.5 ? t("Layar aktif di ","Display running at ")+active : t("Layar saat ini · ","Current display · ")+active));
    }
    show("rateNotice",notice);el("rateNotice").hidden=!notice;
    const actual=previous?.mode==="custom"?previous.caps:null;
    const limits=info?.config.limits?.split(",").map(Number);
    const diff:string[]=[];
    if(actual && limits && !changing && !info?.blocked){
        actual.forEach((v,i)=>{
            if(!limits[i]||v===limits[i])return;
            const factor=i===3?1e6:1000;
            const target=unit(limits[i]/factor," MHz");
            const current=numeric(v)?unit(v/factor," MHz"):dash;
            diff.push(domainLabels[i]+t(" saat ini "," now ")+current+t(", target ",", target ")+target+".");
        });
    }
    el("capNotice").hidden=!diff.length;show("capNotice",diff.join(" "));
}
function drawPower(sample:Sample){
    const s=sample.data;
    batteryReading(s);
    drawPath("powerLine",powerHistory,288,54,Math.max(1,...powerHistory));
    show("charging",s.charging===true?t("Mengisi","Charging"):s.charging===false?(s.capacity===100?t("Penuh","Full"):t("Tidak mengisi","Not charging")):dash);
    show("capacity",unit(s.capacity,"%"));
    show("chargeType",s.chargeType?.replace(/_/g," ")||dash);
    const minutes=s.remainingMinutes;
    show("runtimeLeft",numeric(minutes)&&minutes>0&&s.charging===false?
        (minutes>=60?Math.floor(minutes/60)+t(" jam "," h "):"")+(minutes%60)+t(" mnt"," min"):dash);
    show("fastCharge",yesNo(s.fastCharge));show("suspended",yesNo(s.inputSuspended));
    show("endThreshold",unit(s.chargeControlEndThreshold,"%"));
    show("alertStatus",!info?.options?.care?off():sample.alert==="failed"?t("Gagal dikirim","Failed to send"):sample.alert==="sent"?t("Terkirim","Posted"):info.options.care+"%");
    show("volts",numeric(s.microvolts)?unit(s.microvolts/1e6," V",2):dash);
    show("current",numeric(s.microamps)?unit(s.microamps/1000," mA"):dash);
    show("cycles",unit(s.cycles,""));
    show("soh",unit(s.soh,"%"));
    show("full",numeric(s.fullUAh)?unit(s.fullUAh/1000," mAh"):dash);
    show("design",numeric(s.designUAh)?unit(s.designUAh/1000," mAh"):dash);
    show("watts",numeric(s.microamps)&&numeric(s.microvolts)?unit(Math.abs(s.microamps*s.microvolts)/1e12," W",2):dash);
}
function drawMonitor(sample:Sample,percentages:Value[]){
    if(page==="powerView"){drawPower(sample);return;}
    if(page!=="monitor")return;
    const s=sample.data;
    show("gpu",unit(s.gpu,"%"));show("gpuKHz",freq(s.gpuKHz));
    show("touchHz",unit(s.touchHz," Hz"));
    show("brightness",unit(s.brightness,"%"));show("display",unit(panelHz??s.hz," Hz"));
    show("ramDetail",ratio(used(s),s.ramTotal));
    show("zram",s.zramTotal===0?t("Tidak aktif","Inactive"):ratio(s.zramUsed,s.zramTotal));
    show("phys",numeric(s.zramPhys)?(s.zramPhys<1024?unit(s.zramPhys," KiB"):unit(s.zramPhys/1024," MiB",1)):dash);
    show("compression",s.zramAlgo||dash);
    show("pressure",info?.config.guard?sample.pressure==="low"?t("RAM menipis","Low memory"):sample.pressure==="normal"?"Normal":dash:t("Nonaktif","Off"));
    show("cpuTemp",unit(s.cpuTemp," °C",1));show("gpuTemp",unit(s.gpuTemp," °C",1));
    show("coreCount",numeric(s.cpu?.length)&&s.cpu.length?s.cpu.filter(c=>c[0]!==null).length+t(" inti aktif"," cores online"):dash);
    show("ddrRead",numeric(s.ddrRaw)?String(s.ddrRaw):dash);
    show("psiSome",unit(s.psiSomeAvg10,"%",2));show("psiFull",unit(s.psiFullAvg10,"%",2));
    show("powerHal",info?.options?.powerAidl?t("Terdeteksi","Detected"):dash);
    drawThermal();
    show("routing",sample.routing==="active"?"CPU 4–7"+(sample.pinned?" · "+sample.pinned+" thread":""):sample.routing==="waiting"?t("Menunggu thread","Waiting for thread"):sample.routing==="unavailable"?dash:off());
    const trigger:Record<string,string>={cooldown:t("Pemulihan menunggu suhu turun","Waiting for cooldown"),thermalUnknown:t("Data suhu belum jelas","Unreliable thermal status"),thermal:t("Status suhu","Thermal status"),sleep:t("Layar mati","Screen off"),rule:t("Profil aplikasi","App profile"),none:t("Profil utama","Main profile")};
    const mode=Object.prototype.hasOwnProperty.call(names,sample.mode)?sample.mode as Config["profile"]:info?.config.profile;
    show("active",mode&&!info?.blocked&&!info?.problem?names[mode]:dash);
    show("reason",info?.blocked?dash:trigger[sample.reason]??(info?.config.rules||info?.config.sleep?dash:trigger.none));
    const cores=el("cores");
    if (!s.cpu.length) put(cores,t("Data CPU belum tersedia.","CPU data unavailable."));
    else if (cores.children.length!==s.cpu.length){
        cores.replaceChildren(...s.cpu.map((_,i)=>{
            const row=make("div"), bar=make("progress");bar.max=100;

            row.append(make("span","CPU "+i),bar,make("span"),make("span"));
            return row;
        }));
    }
    s.cpu.forEach((core,i)=>{
        const [,bar,loadLabel,freqLabel]=cores.children[i].children;
        const value=percentages[i];
        bar.setAttribute("aria-label",t("Beban CPU ","CPU usage ")+i);
        bar.setAttribute("value",String(value??0));
        bar.setAttribute("aria-valuetext",unit(value,"%"));
        put(loadLabel,unit(value,"%"));put(freqLabel,freq(core[2]));
    });
    const zones=el("zones");
    if (!zones.closest("details")!.open) return;
    if (!s.temps.length) {put(zones,t("Tidak ada sensor yang terbaca.","No sensors available."));return;}
    if(zones.children.length!==s.temps.length){
        zones.replaceChildren(...s.temps.map(()=>{const row=make("div");row.append(make("dt"),make("dd"));return row;}));
    }
    s.temps.forEach(([name,value],i)=>{
        const [label,temp]=zones.children[i].children;
        put(label,name);put(temp,unit(value," °C",1));
    });
}
document.querySelector("details")!.ontoggle=()=>{
    if(previous)drawMonitor(previous,loads);
    if(document.querySelector("details")!.open && !pending)schedule(0);
};
const clock=new Intl.DateTimeFormat("id-ID",{hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
function draw(sample:Sample,readDisplay:boolean) {
    const s=sample.data;
    if(s && s.cpu===null) s.cpu=[];
    if(!numeric(s?.time)||!Array.isArray(s.cpu)||!Array.isArray(s.temps)||Math.abs(Date.now()-s.time)>10000) throw Error(t("Sampel kedaluwarsa.","Sample out of date."));
    if(readDisplay){panel=sample;severity=sample.severity;panelHz=sample.displayHz;thermalHz=sample.thermalHz;miuiHz=sample.miuiHz;lastPanel=Date.now();}
    loads=s.cpu.map((core,i)=>{
        const raw=s.usage?.[i];
        if(s.usage)return numeric(raw)&&raw>=0&&raw<=100?raw:null;
        return load(core,previous?.data.cpu[i]);
    });
    previous=sample;
    if(info && sample.tcp!==undefined && !changing && !switches.some(s=>s.key==="bbr")){
        info.mem.tcp=sample.tcp;
        tcpLabel(info.mem);
    }
    rateStatus();
    summary(s);
    refreshCharts(s);
    if (page==="monitor"||page==="powerView") drawMonitor(sample,loads);
    else if(readDisplay)drawThermal();
}
// Visual scale only. Keep the sensor reading and the Android thermal policy independent.
const temperatureStops = [
    [ 0, [30, 90,194], [129,187,255]],
    [20, [ 0,109,123], [ 73,213,225]],
    [30, [ 0,117, 76], [ 78,215,149]],
    [36, [145, 94,  0], [240,198, 86]],
    [43, [184, 65,  5], [255,152, 76]],
    [52, [198, 31, 28], [255,113, 94]],
    [65, [163, 16, 41], [255, 97,109]],
    [80, [121, 11, 37], [255, 87,130]]
] as const;
function batteryTemperature(value:Value){
    const node=el("batteryTemp");
    show("temp",unit(value," °C",1));
    if(!numeric(value)){
        node.style.removeProperty("--temp-light");
        node.style.removeProperty("--temp-dark");
        return;
    }
    const c=Math.max(0,Math.min(80,value));
    const i=Math.max(1,temperatureStops.findIndex(([stop])=>stop>=c));
    const lo=temperatureStops[i-1],hi=temperatureStops[i];
    const f=(c-lo[0])/(hi[0]-lo[0]);
    const color=(theme:1|2)=>"rgb("+lo[theme].map((n,j)=>Math.round(n+(hi[theme][j]-n)*f)).join(",")+")";
    node.style.setProperty("--temp-light",color(1));
    node.style.setProperty("--temp-dark",color(2));
}
type GameSession={phase:"active"|"ready";package:string;count:number;attempts:number;fps:Value;p95Tenths:Value;left:number;ttl:number};
let gameSession:GameSession|null=null;
let sessionTimer=0,sessionRev=0,sessionWait=false,sessionError=false;
function sessionDraw(){
    const session=gameSession;
    const running=session?.phase==="active";
    button("record").disabled=!info||!!info.blocked||sessionWait||changing||!!switches.length;
    button("record").dataset.recording=String(running);
    show("record",running?t("Selesai","Finish"):session?t("Uji lagi","Run again"):t("Mulai","Start"));
    el("gameResultStats").hidden=!session;
    el("forget").hidden=!session;
    if(!session){
        show("sessionState",sessionError?t("Hasil belum terbaca. Buka lagi Monitor.","Session unavailable. Reopen Monitor."):
        t("Pilih game dari profil aplikasi. Buka game setelah tes dimulai, lalu kembali ke sini untuk melihat hasil.","Pick a game from your app profiles. Start the test, open the game and return here for the results."));
        return;
    }
    show("sessionState",session.package+"\n"+(running?t("Buka game sekarang. Sisa "+session.left+" detik.","Open the game. "+session.left+" seconds left."):
        (session.count?t("Hasil di RAM akan hilang dalam "+session.ttl+" detik.","Results expire from memory in "+session.ttl+" seconds."):
        t("Tidak ada sampel yang valid. Game harus aktif dan memberikan waktu presentasi frame.","No valid samples. The game must be active and report frame presentation times."))));
    show("sessionFps",unit(session.fps," FPS"));
    show("sessionLatency",numeric(session.p95Tenths)?unit(session.p95Tenths/10," ms",1):dash);
    show("sessionCount",session.count+" / "+session.attempts);
}
async function sessionRead(action:"get"|"finish"|"clear"|"record"="get",app=""){
    if(!host.ksu||page!=="monitor"||document.hidden)return;
    const serial=++sessionRev;
    clearTimeout(sessionTimer);
    sessionWait=action!=="get";sessionDraw();
    try{
        const fresh=await request<GameSession|null>(action==="record"?"record":"session",[action==="record"?app:action]);
        if(serial!==sessionRev)return;
        if(fresh!==null&&(!packageId.test(fresh.package)||!["active","ready"].includes(fresh.phase)||!numeric(fresh.left)||!numeric(fresh.ttl)))throw Error();
        sessionError=false;gameSession=fresh;
    }catch{
        if(serial!==sessionRev)return;
        sessionError=true;gameSession=null;
        if(action!=="get")toast(t("Sesi belum berhasil. Periksa profil game dan status modul.","Could not update the session. Check app profiles and module status."));
    }finally{
        if(serial===sessionRev){
            sessionWait=false;sessionDraw();
            if(page==="monitor"&&!document.hidden&&gameSession)sessionTimer=window.setTimeout(()=>void sessionRead(),gameSession.phase==="active"?1700:5000);
        }
    }
}
button("record").onclick=()=>{
    if(gameSession?.phase==="active"){void sessionRead("finish");return;}
    const apps=rules().map(r=>r[0]);
    if(!apps.length){
        sheet(t("Pilih game dulu","Add a game first"),t("Buat profil aplikasi untuk game yang ingin kamu ukur.","Create an app profile for the game to measure."),
          t("Buat profil","Add profile"),()=>{dialog.close();tab("settings");button("perApp").click();});
        return;
    }
    sheet(t("Uji game 90 detik","90-second game test"),
        t("Setelah dimulai, buka game yang kamu pilih. Setiap 3 detik, KYRO mencoba membaca waktu frame. Angka ringkasan hanya ada di RAM selama 4 menit 30 detik sejak tes dimulai. Tes baru menghapus hasil sebelumnya.",
          "Start the test, then open your game. KYRO checks frame times every 3 seconds. The summary lives in memory for 4 minutes and 30 seconds from the start. A new test clears the previous result."),
          t("Mulai","Start"),async()=>{
              const id=field.value;if(!apps.includes(id))return;
              dialog.close();stopFrames();
              if(gameSession){await sessionRead("clear");if(sessionError)return;}
              await sessionRead("record",id);
          });
    const field=select(t("Pilih game","Choose a game"),apps.map(v=>[v,v]),apps[0]);field.id="recordGame";
};
button("forget").onclick=()=>void sessionRead("clear");
const cpuHistory:number[]=[],powerHistory:number[]=[];
const motion=matchMedia("(prefers-reduced-motion: reduce)");
function drawPath(id:string,points:number[],width:number,height:number,ceiling:number){
    const line=document.getElementById(id)!;
    const max=Math.max(1,ceiling);
    const path=points.length<2?"":points.map((v,i)=>(i?"L":"M")+(i*width/(points.length-1)).toFixed(1)+" "+(height-3-(height-6)*v/max).toFixed(1)).join(" ");
    line.setAttribute("d",path);
    if(id==="cpuTrace")el("cpuShade").setAttribute("d",path?path+" L"+width+" "+height+"H0Z":"");
}
function historyPoint(data:number[],sample:Value){
    if(!numeric(sample)){data.length=0;return;}
    if(data.length===32)data.shift();
    data.push(sample);
}
function activeLabel(){
    const name=panelSample?.mode;
    const mode=name&&Object.hasOwnProperty.call(names,name)?names[name as keyof typeof names]:undefined;
    show("modeTag",info?.blocked?t("Hanya baca","Read only"):mode??t("Ringkasan","Overview"));
    show("activeNote",panelError?t("Layar belum terbaca","Panel unavailable"):previous?.data.zramTotal?previous.data.zramAlgo?.toUpperCase()??"":t("ZRAM nonaktif","ZRAM off"));
}
function anim(node:HTMLElement){
    if(motion.matches||document.hidden||typeof node.animate!=="function")return;
    node.animate([{opacity:.55,transform:"translateY(2px)"},{opacity:1,transform:"translateY(0)"}],
        {duration:240,easing:"cubic-bezier(.2,.8,.2,1)"});
}
function liveValue(id:string,value:string){
    const n=el(id);
    if(n.textContent!==value){put(n,value);anim(n);}
}
function netPower(s:Snapshot):Value{
    if(numeric(s.batteryWatts))return s.batteryWatts;
    return numeric(s.microamps)&&numeric(s.microvolts)?s.microamps*s.microvolts/1e12:null;
}
function batteryReading(s:Snapshot){
    const reading=netPower(s);
    liveValue("batteryLevel",unit(s.capacity,"%"));
    el("fillBattery").style.transform="scaleX("+(numeric(s.capacity)?Math.max(0,Math.min(1,s.capacity/100)):0)+")";
    show("batteryMessage",s.charging===true?t("Sedang mengisi daya","Charging"):s.charging===false?
        s.capacity===100?t("Baterai penuh","Fully charged"):t("Tidak sedang mengisi daya","Not charging"):t("Status pengisian belum terbaca","Charging status unavailable"));
    liveValue("signedPower",unit(reading," W",2));
}
function homeChart(s:Snapshot){
    const avg=cpuHistory[cpuHistory.length-1]??null;
    el("pulseLine").hidden=false;
    liveValue("cpuTop",unit(avg,"%"));
    liveValue("gpuTop",unit(s.gpu,"%"));
    drawPath("cpuTrace",cpuHistory,240,40,100);
}
function refreshCharts(s:Snapshot){
    const data=loads.filter(numeric);
    historyPoint(cpuHistory,data.length?data.reduce((a,b)=>a+b,0)/data.length:null);
    const power=netPower(s);
    historyPoint(powerHistory,numeric(power)?Math.abs(power):null);
    if(page==="settings")homeChart(s);
}
function clearHistory(){
    cpuHistory.length=0;powerHistory.length=0;
    drawPath("cpuTrace",[],240,40,100);drawPath("powerLine",[],288,54,1);
    el("pulseLine").hidden=true;
    el("fillBattery").style.transform="scaleX(0)";
    for(const id of ["batteryLevel","signedPower","batteryMessage","coreCount","cpuTop","gpuTop"])show(id,dash);
}
type FrameData={fps:number;p95Tenths:number;intervalTenths:number;samples:number;spanMs:number;deltas:number[]};
let measuring=false, frameBusy=false, frameTimer=0, frameEpoch=0;
function frameEmpty(){
    show("gameFps",dash);show("frameTime",dash);
    drawPath("frameLine",[],288,54,1);
    show("frameNote",measuring?t("Belum ada lapisan game yang bisa diukur. Gunakan layar terpisah jika game mendukungnya.","No measurable game layer. Try split screen if your game supports it."):
      t("Lihat FPS dan jeda antarframe di layar terbagi. Untuk bermain layar penuh, pilih uji game di bawah.","Check FPS and frame times in split screen. For full-screen games, start a test below."));
}
function stopFrames(){
    frameEpoch++;measuring=false;clearTimeout(frameTimer);
    button("measure").setAttribute("aria-pressed","false");
    show("measure",t("Ukur","Measure"));frameEmpty();
}
async function measureFrames(){
    if(!measuring||page!=="monitor"||document.hidden)return;
    if(frameBusy){frameTimer=window.setTimeout(measureFrames,500);return;}
    frameBusy=true;
    const epoch=frameEpoch;
    try{
        const data=await request<FrameData|null>("frames");
        if(epoch!==frameEpoch||document.hidden)return;
        if(!data||!numeric(data.fps)||data.fps<1||data.fps>250||!numeric(data.p95Tenths)||!Array.isArray(data.deltas)
            ||data.deltas.length>24||!data.deltas.every(v=>numeric(v)&&v>=0))return frameEmpty();
        liveValue("gameFps",data.fps+" FPS");liveValue("frameTime",unit(data.p95Tenths/10," ms",1));
        drawPath("frameLine",data.deltas,288,54,Math.max(1,...data.deltas));
        show("frameNote",t(data.samples+" frame dalam ",data.samples+" frames in ")+unit(data.spanMs," ms")+t(". Untuk 95% frame, jedanya paling lama ",". For 95% of frames, the interval was at most ")+unit(data.p95Tenths/10," ms",1)+".");
    }catch{if(epoch===frameEpoch)frameEmpty();}
    finally{
        frameBusy=false;
        if(epoch===frameEpoch&&measuring&&!document.hidden)frameTimer=window.setTimeout(measureFrames,2000);
    }
}
button("measure").onclick=()=>{
    if(measuring)return stopFrames();
    measuring=true;button("measure").setAttribute("aria-pressed","true");show("measure",t("Hentikan","Stop"));
    show("frameNote",t("Mencari lapisan game yang aktif…","Looking for an active game surface…"));
    void measureFrames();
};
function summary(s:Snapshot) {
    const value=used(s);
    const target=info?.options?.care;
    const reminder=!!target&&numeric(s.capacity)&&s.capacity>=target&&(s.charging===true||s.capacity===100&&previous?.alert==="sent");
    el("careNotice").hidden=!reminder;
    if(reminder) show("careNotice",t("Baterai sudah "+s.capacity+"%. Kamu bisa mencabut pengisi daya sekarang.","Battery at "+s.capacity+"%. You can unplug now."));
    show("sampleTime",t("Diperbarui ","Updated ")+clock.format(s.time));
    activeLabel();
    batteryTemperature(s.temp);
    show("hz",unit(panelHz??s.hz," Hz"));
    const pair=(id:string,amount:Value,total:Value)=>{
        const display=ratio(amount,total);
        if(el(id).textContent===display)return;
        if(display===dash){show(id,dash);return;}
        const [left,right]=display.split(" GiB / ");
        const hidden=make("span"," GiB");hidden.className="sr";
        el(id).replaceChildren(left,hidden," / "+right);
    };
    pair("ram",value,s.ramTotal);
    if(s.zramTotal===0)show("zramTop",t("Tidak aktif","Inactive"));
    else pair("zramTop",s.zramUsed,s.zramTotal);
    show("topTouch",unit(s.touchHz," Hz"));
    for(const [id,amount,total] of [["ramBar",value,s.ramTotal],["zramBar",s.zramUsed,s.zramTotal]] as const){
        const value=numeric(amount)&&numeric(total)&&total>0&&amount>=0&&amount<=total?100*amount/total:null;
        show(id==="ramBar"?"ramPercent":"zramPercent",unit(value,"%"));
        const arc=el(id);
        arc.setAttribute("stroke-dashoffset",String(100-(value??0)));
        arc.setAttribute("visibility",value?"visible":"hidden");
    }
    el("intro").hidden=true;
    show("headline",t("Memori","Memory"));
    show("summary",s.zramAlgo?"ZRAM · "+s.zramAlgo.toUpperCase():"");
    el("summary").hidden=!s.zramAlgo||!s.zramTotal;
    el("memoryTop").hidden=false;
}
function unavailable(error:unknown) {
    previous=undefined;panel=undefined;lastPanel=0;panelHz=thermalHz=miuiHz=severity=null;rateStatus();
    clearPanel();clearHistory();stopFrames();
    show("modeTag","KYRO Modules");show("activeNote","");
    el("thermalNote").hidden=true;el("careNotice").hidden=true;
    el("intro").hidden=false;
    batteryTemperature(null);
    el("memoryTop").hidden=true;el("summary").hidden=false;
    el("zones").replaceChildren();
    show("tcpHelp",t("Status TCP belum tersedia","TCP status unavailable"));
    show("headline",host.ksu?t("Data belum tersedia","Data unavailable"):t("Buka dari KernelSU","Open in KernelSU"));
    show("summary",host.ksu?(error instanceof Error?error.message:t("Tidak ada data. Coba lagi.","No data. Try again.")):t("Monitor dan pengaturan memerlukan jembatan KernelSU di Xiaomi 13T.","Monitoring and settings need the KernelSU bridge on a Xiaomi 13T."));
    show("sampleTime",t("Belum terhubung","Disconnected"));
    el("retry").hidden=!host.ksu;
    for (const node of document.querySelectorAll("main dd:not(.dial)")) put(node,dash);
    put(el("cores"),t("Menunggu sampel CPU.","Waiting for CPU data."));
}
let timer=0;
let pending:Promise<void>|undefined;
let screenRead:Promise<void>|undefined;
let generation=0;
let lastSensor=0;
let missingTimer=0;
let panelExpiry=0;
let panelSample:Sample|undefined;
let panelError=false;
let feedKey="",feedDetail="",feedName="",feedWait=0;
let usePolling=false;
const detailMode=()=>page==="monitor"?"full":"brief";
function acceptPulse(data:Snapshot){
    if(!data||!numeric(data.time)||Math.abs(Date.now()-data.time)>10000)throw Error(t("Data sudah terlalu lama.","Sample expired."));
    const sample=panelSample?{...panelSample,data}:emptySample(data);
    draw(sample,false);
    lastSensor=Date.now();clearTimeout(missingTimer);
    missingTimer=window.setTimeout(()=>{
        if(Date.now()-lastSensor>6500&&!document.hidden){
            unavailable(Error(t("Data sudah terlalu lama. Coba lagi.","Sample expired. Try again.")));
        }
    },7000);
    el("retry").hidden=true;
}
function endFeed(fallback=false){
    const key=feedKey,cb=feedName;
    if(fallback)usePolling=true;
    clearTimeout(feedWait);feedKey="";feedName="";
    if(!key)return;
    void request<boolean>("lease",[key,"end"]).catch(()=>{});
    const discard={emit:()=>{}};
    host[cb]={stdout:discard,stderr:discard,emit:()=>{delete host[cb];}};
    window.setTimeout(()=>{delete host[cb];},13500);
    if(fallback)schedule(0);
}
function beginFeed(){
    if(feedKey)return true;
    if(usePolling||typeof host.ksu?.spawn!=="function")return false;
    const key=String(Date.now())+String(++serial%10000);
    const cb="kyro_stream_"+key;
    feedName=cb;feedKey=key;feedDetail=detailMode();
    const expire=()=>{if(feedKey===key)endFeed(true);};
    const arm=()=>{clearTimeout(feedWait);feedWait=window.setTimeout(expire,2800);};
    host[cb]={
        stdout:{emit:(event:string,line:string)=>{
            if(event!=="data"||key!==feedKey||document.hidden)return;
            try{
                if(typeof line!=="string"||line.length>131072)throw Error();
                const data:Snapshot=JSON.parse(line);
                if(!changing&&!switches.length&&info)acceptPulse(data);
                arm();
            }catch{expire();}
        }},
        stderr:{emit:()=>{}},
        emit:(event:string)=>{if(event==="exit"||event==="error"){expire();delete host[cb];}}
    };
    arm();
    try{
        host.ksu.spawn("/data/adb/ksu/bin/busybox",JSON.stringify(["sh","/data/adb/modules/kyroo_13t/kyroo.sh","stream",key,feedDetail]),"{}",cb);
        return true;
    }catch{expire();return false;}
}
window.addEventListener("pagehide",()=>{clearTimeout(timer);endFeed();stopFrames();clearTimeout(sessionTimer);});
function schedule(delay=1000){
    clearTimeout(timer);
    if (!document.hidden && !changing && !switches.length && host.ksu) timer=window.setTimeout(poll,delay);
}
function clearPanel(){
    panel=undefined;panelSample=undefined;lastPanel=0;
    panelHz=thermalHz=miuiHz=severity=null;
    for(const id of ["dmHz","sfHz","miuiLimit","thermalHz","halReady","skinC","skinSeverity","zoneCount","overrideStatus","severity","active","reason","routing","alertStatus","pressure"])show(id,dash);
    drawThermal();
    el("thermalNote").hidden=false;
}
function updatePanel(){
    if(screenRead||!host.ksu||document.hidden||changing||switches.length||Date.now()-lastPanel<4000)return;
    const sequence=revision,epoch=generation;
    screenRead=(async()=>{
        try{
            const read=await request<Sample>("panel",feedKey?["brief",feedKey,detailMode()]:["brief"]);
            if(document.hidden||generation!==epoch||sequence!==revision||changing||switches.length)return;
            if(!numeric(read?.data?.time)||Math.abs(Date.now()-read.data.time)>10000)throw Error();
            lastPanel=Date.now();panelError=false;
            panelSample=read;panel=read;severity=read.severity;panelHz=read.displayHz;
            thermalHz=read.thermalHz;miuiHz=read.miuiHz;
            if(previous){
                previous={...read,data:previous.data};
                show("hz",unit(panelHz??previous.data.hz," Hz"));
                rateStatus();drawThermal();activeLabel();
                if(page==="monitor"||page==="powerView")drawMonitor(previous,loads);
            }
            clearTimeout(panelExpiry);
            panelExpiry=window.setTimeout(()=>{
                clearPanel();rateStatus();show("hz",unit(previous?.data.hz??null," Hz"));
            },10000);
        }catch{
            if(sequence===revision&&generation===epoch){clearPanel();panelError=true;lastPanel=Date.now();rateStatus();}
        }
    })().finally(()=>{screenRead=undefined;});
}
function emptySample(data:Snapshot):Sample{
    return {data,mode:"unknown",reason:"unknown",pressure:"unknown",routing:"idle",alert:"idle",
        statusOverride:null,halReady:null,skinSeverity:null,skinC:null,zonesEnabled:null,zonesKnown:null,
        surfaceHz:null,displayManagerHz:null,severity:null,displayHz:null,thermalHz:null,miuiHz:null,targetHz:"stock"};
}
async function poll(){
    clearTimeout(timer);
    if(pending||changing||switches.length||document.hidden||!host.ksu)return;
    const epoch=generation;
    let delay=1000;
    pending=(async()=>{
        try{
            if(!info){
                const latest=await request<Info>("status");
                if(epoch!==generation||document.hidden||changing)return;
                if(!latest?.config||!latest.mem||!latest.perf)throw Error(t("Setelan belum terbaca.","Settings unavailable."));
                info=latest;draft={...info.config};render();
                if(page==="studio")studio.open();
            }
            if(document.hidden||changing||switches.length||epoch!==generation)return;
            const reading=revision;
            const streaming=beginFeed();
            updatePanel();
            if(streaming){delay=1250;return;}
            // The previous tick counters cross the bridge only. No sample file is created.
            const before=previous?.data.cpu.map(([a,b])=>numeric(a)&&numeric(b)?a+":"+b:"-").join(",")||"-";
            const detail=detailMode();
            const data=await request<Snapshot>("pulse",[detail,before]);
            if(epoch!==generation||reading!==revision||document.hidden||changing||switches.length)return;
            acceptPulse(data);
        }catch(error){
            if(epoch===generation&&!document.hidden){unavailable(error);delay=4000;}
        }
    })();
    await pending;
    pending=undefined;
    schedule(epoch===generation?delay:0);
}

async function mutate(op:"memory"|"apply"|"reset"|"restore"|"options",args:string[]=[]){
    if(!info||info.blocked||changing)return;
    changing=true;clearTimeout(timer);render();
    try{
        revision++;
        const result=await request<Info>(op,args);
        if(!result?.config)throw Error(t("Status penerapan belum terbaca.","Could not verify changes."));
        const changedRate=(op==="apply"||op==="restore") && result.config.hz!==info.config.hz;
        info=result;draft={...info.config};lastPanel=0;
        if(op==="reset"){studio.reset();gameSession=null;sessionDraw();}
        clearPanel();
        if (changedRate) {
            previous=undefined;panel=undefined;panelHz=thermalHz=miuiHz=severity=null;readback=true;
        }
        toast(op==="reset"?t("Setelan dipulihkan.","Settings restored."):op==="memory"?t("Swap ZRAM sudah diverifikasi.","ZRAM swap verified."):changedRate?t("Target tersimpan. Memeriksa layar…","Target saved. Checking display…"):t("Setelan tersimpan.","Settings saved."));
    }catch(error){
        toast(error instanceof Error?error.message:t("Perubahan belum terverifikasi.","Changes not verified."));
        // Read back persisted settings so a rejected switch cannot appear enabled.
        try {
            info=await request<Info>("status");
            draft={...info.config};
        }catch {info=undefined;}
    }finally{changing=false;render();schedule(0);}
}
button("retry").onclick=()=>void poll();
document.addEventListener("visibilitychange",()=>{
    clearTimeout(timer);
    document.documentElement.toggleAttribute("data-paused",document.hidden);
    generation++;revision++;clearTimeout(sessionTimer);sessionRev++;sessionWait=false;
    if(document.hidden){
        endFeed();
        for(const animation of document.getAnimations?.()??[])animation.cancel();
    }
    previous=undefined;clearPanel();clearHistory();stopFrames();
    clearTimeout(missingTimer);clearTimeout(panelExpiry);rateStatus();batteryTemperature(null);
    if (!document.hidden) {
        el("intro").hidden=false;el("memoryTop").hidden=true;
        if(!changing && !switches.length && !dialog.open) {info=undefined;render();}
        void poll();
        if(page==="monitor")void sessionRead();
    }
});
// Indonesian is already in the HTML. Don't walk the document until the user switches.
function language(en:boolean){
    english=en;
    const next=en?"en":"id";
    if(document.documentElement.lang!==next){
        for(const node of document.querySelectorAll<HTMLElement>("[data-en]")){
            if(!node.hasAttribute("data-id"))node.setAttribute("data-id",node.textContent!);
            put(node,node.getAttribute("data-"+next)!);
        }
        document.documentElement.lang=next;
    }
    for(const code of ["id","en"])button(code).setAttribute("aria-pressed",String(code===document.documentElement.lang));
    names=en ? {stock:"System",battery:"Battery saver",balanced:"Balanced",performance:"Performance",eco:"Battery saver+",custom:"Custom"} : idNames;
    dark(document.documentElement.dataset.dark==="true");
    button("about").setAttribute("aria-label",t("Tentang KYRO Modules","About KYRO Modules"));
    el("quick").setAttribute("aria-label",t("Profil daya","Power profile"));
    if(!measuring)frameEmpty();else show("measure",t("Hentikan","Stop"));
    document.querySelector("nav")!.setAttribute("aria-label",t("Tampilan","View"));
    document.querySelector(".hero")!.setAttribute("aria-label",t("Ringkasan","Overview"));
    el("message").hidden=true;
    tab(page,false);
    render();
    if(previous){summary(previous.data);drawThermal();}
    else if(!host.ksu)unavailable(null);
    else if(el("retry").hidden){
        show("headline",t("Membaca sensor","Reading sensors"));
        show("summary",t("Menunggu data dari KernelSU.","Waiting for KernelSU."));
        show("sampleTime",t("Menunggu data","Waiting for data"));
    }else unavailable(null);
    if(!info){
        show("profileHelp",t("CPU dan GPU","CPU and GPU"));
        show("touchHelp",t("Menunggu informasi driver","Waiting for driver info"));
        show("memHelp",t("Ukuran dan algoritma","Size and algorithm"));
        show("tcpHelp",t("Menunggu informasi kernel","Waiting for kernel info"));
    }
}
const studioHost:StudioHost={
    command:values=>request<Tuning>("studio",values),
    preset:(scope,hex)=>request<{values:Record<string,string>;skipped:number}>("studio",["preview",scope,hex]),
    writable:()=>!!info&&!info.blocked&&!changing&&!switches.length,
    sheet,toast,english:()=>english,
    scopes:()=>{
        const values:[string,string][]=[["global",t("Semua profil","All profiles")]];
        if(!info)return values;
        values.push(...powerOptions(),...rules().map(([id]):[string,string]=>[id,id]));
        return values;
    }
};
let editor:ReturnType<typeof createStudio>|undefined;
let editorLoading=false;
let openBattery=false;
const studio={
    open(battery=false){
        openBattery=battery;
        if(editor){editor.open(battery);return;}
        const init=()=>{
            editorLoading=false;
            editor=createStudio(studioHost);
            if(page==="studio")editor.open(openBattery);
        };
        if(typeof createStudio==="function"){init();return;}
        if(editorLoading)return;
        editorLoading=true;
        show("studioStatus",t("Menyiapkan pengaturan…","Loading controls…"));
        const script=document.createElement("script");
        const failed=()=>{
            editorLoading=false;
            show("studioStatus",t("Pengaturan belum bisa dibuka. Ketuk Periksa lagi.","Controls unavailable. Tap Refresh."));
            button("rescan").onclick=()=>studio.open();
            script.remove();
        };
        script.onload=()=>{if(typeof createStudio==="function")init();else failed();};
        script.onerror=failed;
        script.src="studio.js";
        document.head.append(script);
    },
    redraw(){editor?.redraw();},
    reset(){editor?.reset();}
};
button("chargeOptions").onclick=()=>{tab("studio",false);window.scrollTo(0,0);studio.open(true);};
for(const item of document.querySelectorAll<HTMLButtonElement>("#quick button")){
    item.onclick=()=>{
        if(!info||info.blocked||changing||switches.length||!item.dataset.profile)return;
        if(item.dataset.profile===draft.profile)return;
        draft.profile=item.dataset.profile as Config["profile"];
        applyProfile();
    };
}
// Share only the typed actions required by the local editors.
const sheets={
    button,dialog,content,show,put,el,t,sheet,toast,request,make,dash,select,mutate,applyProfile,
    hasCustom,powerOptions,rules,validApps,packageId,emptyLimits,domainLabels,heatLabel,validHeat,off,unit,gib,
    get names(){return names;},get english(){return english;},
    get draft(){return draft;},set draft(value:Config){draft=value;},
    get info(){return info;},set info(value:Info|undefined){info=value;},
    busy(value:boolean){
        changing=value;
        if(value)clearTimeout(timer);
        else {lastPanel=0;schedule(0);}
        render();
    }
};
const sheetIds="about guardDetail bbrDetail tune library profile rate care adaptive sleepProfile pageMode generate gameModes perApp undo memory reset".split(" ");
let opening:HTMLButtonElement|undefined;
let loadingSheets=false;
function loadSheets(){
    if(loadingSheets)return;
    loadingSheets=true;
    const ready=()=>{
        const next=opening;
        opening=undefined;
        attachSheets(sheets);
        for(const key of sheetIds)button(key).removeEventListener("pointerdown",loadSheets);
        if(next&&!next.disabled&&!dialog.open&&!document.hidden&&next.getClientRects().length)next.click();
    };
    if(typeof attachSheets==="function"){ready();return;}
    const script=document.createElement("script");
    const fail=()=>{
        script.remove();loadingSheets=false;
        if(opening)toast(t("Pilihan belum bisa dibuka. Ketuk lagi.","Could not open settings. Tap again."));
        opening=undefined;
    };
    script.onload=()=>{if(typeof attachSheets==="function")ready();else fail();};
    script.onerror=fail;
    script.src="sheets.js";
    document.head.append(script);
}
for(const id of sheetIds){
    const target=button(id);
    target.addEventListener("pointerdown",loadSheets,{passive:true});
    target.onclick=()=>{opening=target;loadSheets();};
}
try{english=localStorage.getItem("kyroo.lang")==="en";}catch{}
language(english);
for(const code of ["id","en"])button(code).onclick=()=>{
    language(code==="en");
    try{localStorage.setItem("kyroo.lang",code);}catch{}
};
if (host.ksu) void poll();
return sheets;
}
initApp();
