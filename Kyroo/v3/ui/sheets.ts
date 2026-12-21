// Modal editors are local and loaded only when a user opens one.
function attachSheets(ui:ReturnType<typeof initApp>){
    const {button,dialog,content,show,put,el,t,sheet,toast,request,make,dash,select,mutate,applyProfile,
        hasCustom,powerOptions,rules,validApps,packageId,emptyLimits,domainLabels,heatLabel,validHeat,off,unit,gib}=ui;
    type Config=typeof ui.draft;
    type Info=NonNullable<typeof ui.info>;
    type HeatState=Pick<NonNullable<Info["options"]>,"heat"|"bootHeat"|"heatLevel"|"canSeparate">;
    type Value=number|null;
    button("about").onclick=()=>{
        sheet("KYRO Modules · 3.0 Alpha 1",t("Xiaomi 13T (aristotle)\nSensor dibaca saat halaman terlihat. Data tetap di perangkat.","Xiaomi 13T (aristotle)\nSensors are read while this page is visible. Data stays on your phone."),"");
        content.append(make("p",t("Referensi desain modul dan profil daya","Module design and power profile credits")),
            make("p",t("KYRO · HyperTweaks\nUkriu · HyperUnlock\nNvdorman · HyperCharge\nfemmynuppu · KYRO Modules\n@femii2 · femii2_extended_13T\nJUANIMAN · PerfMTK & Manager\nyc9559 / yinwanxi · Uperf\nTim KernelSU · WebUI dan akses modul","KYRO · HyperTweaks\nUkriu · HyperUnlock\nNvdorman · HyperCharge\nfemmynuppu · KYRO Modules\n@femii2 · femii2_extended_13T\nJUANIMAN · PerfMTK & Manager\nyc9559 / yinwanxi · Uperf\nKernelSU team · WebUI and module access")));
    };
    button("guardDetail").onclick=()=>{
        sheet("RAM Guard",t("KYRO memantau tekanan memori. Aplikasi tetap berjalan dan cache tetap utuh.","KYRO monitors memory pressure. It leaves apps and caches alone."),"");
        content.append(make("p",t("KYRO memeriksa sisa RAM yang tersedia (MemAvailable). Jika angkanya 10% atau kurang dari total RAM, status di Monitor berubah menjadi “RAM menipis”.","KYRO checks available memory (MemAvailable). At 10% of total RAM or lower, Monitor shows “Low memory”.")),
            make("p",t("Jika angka itu tidak tersedia, KYRO memeriksa waktu tunggu akibat tekanan memori (PSI). Peringatan muncul saat rata-rata 10 detik mencapai 5%.","If that reading is missing, KYRO checks memory stalls using PSI. A 10-second average of 5% or more triggers the warning.")),
            make("p",t("Sebaiknya biarkan mati. Pemeriksaan berkala bisa membuat beban CPU melonjak.","We recommend leaving this off. Periodic checks can cause CPU spikes.")));
    };
    button("bbrDetail").onclick=()=>{
        sheet("TCP BBR","Bottleneck Bandwidth and Round-Trip Time","");
        content.append(make("p",t("BBR memperkirakan kapasitas bagian paling lambat di jalur jaringan dan waktu tercepat paket pergi-pulang. Kernel memakai dua perkiraan ini untuk mengatur laju pengiriman data TCP.","BBR estimates the bandwidth of the slowest link and the shortest round-trip time. The kernel uses both to pace outgoing TCP data.")),
            make("p",t("Saat aktif, KYRO memilih BBR untuk koneksi TCP baru. Saat dimatikan, KYRO mengembalikan pilihan sebelumnya. Jika sistem sudah memakai BBR sejak awal, BBR bisa tetap aktif.","KYRO sets BBR as the default for new TCP connections. Switching it off restores the previous choice. If BBR was already the system default, it may stay active.")),
            make("p",t("Hasilnya bergantung pada jaringan. BBR tidak mengatur trafik UDP dan tidak menjamin ping lebih rendah.","Results depend on your network. BBR does not control UDP traffic or guarantee lower ping.")));
    };

    type Domain = {steps:number[];max:number;ceiling?:number}|null;
    type Backup = {slot:number;time:number;config:Config};
    // A dismissed sheet must never reopen if a late read arrives.
    function waiting(title:string){
        sheet(title,t("Membaca dari perangkat…","Reading from device…"),"");
        const marker=make("div");content.append(marker);
        return ()=>dialog.open&&marker.isConnected;
    }
    button("tune").onclick=async()=>{
        const title=t("Batas CPU dan GPU","CPU and GPU limits");
        const open=waiting(title);
        try{
            const tables=await request<Domain[]>("clocks");
            if(!open())return;
            if(!Array.isArray(tables)||tables.length!==4||!tables.some(d=>d?.steps?.length))throw Error();
            const limits=(ui.draft.limits||emptyLimits).split(",");

            sheet(title,t("Pilih frekuensi maksimum untuk profil Kustom. HyperOS tetap bisa menurunkannya sesuai suhu dan daya.","Set maximum frequencies for the Custom profile. HyperOS can lower them to manage heat and power."),t("Terapkan","Apply"),()=>{
                const values=fields.map(f=>f.value);
                if(fields.some(f=>f.selectedOptions[0]?.disabled))return show("invalid",t("Ada batas lama yang tidak tersedia. Pilih Sistem atau frekuensi yang tersedia.","A saved limit is unavailable. Choose System or an available frequency."));
                if(values.every(v=>v==="0"))return show("invalid",t("Pilih setidaknya satu batas. Untuk melepas semuanya, pilih profil Bawaan.","Set at least one limit. To release all limits, choose the System profile."));
                ui.draft.limits=values.join(",");
                ui.draft.profile="custom";
                dialog.close();applyProfile();
            });
            const fields=tables.map((d,i)=>{
                const mhz=(v:number)=>unit(v/(i===3?1e6:1000)," MHz");
                const ceiling=d?.ceiling??d?.max??0;
                const steps=(d?.steps||[]).filter(v=>Number.isSafeInteger(v)&&v>0&&v<=ceiling).sort((a,b)=>b-a);
                const options=steps.map((v):[string,string]=>[String(v),mhz(v)]);
                const inherits=t("Sistem","System");
                const field=select("",[["0",steps.length?inherits:dash],...options],steps.includes(+limits[i])?limits[i]:"0");
                field.id="domain"+i;
                if(+limits[i]>0 && !steps.includes(+limits[i])){
                    const saved=new Option(mhz(+limits[i])+t(" · tidak tersedia"," · unavailable"),limits[i]);
                    saved.disabled=true;
                    field.add(saved);field.value=limits[i];
                    field.options[0].text=inherits;
                }else field.disabled=!steps.length;
                const label=field.parentElement!;
                label.className="clock";
                const description=make("span",domainLabels[i]);
                description.append(make("small",d&&steps.length?t("Batas saat ini ","Current cap ")+mhz(d.max):t("Tidak tersedia","Unavailable")));
                label.prepend(description);
                return field;
            });
            const note=make("p",t("Daftar mengikuti batas sistem saat ini. Perubahan juga berlaku untuk aplikasi yang memakai profil Kustom.","Available frequencies follow current system limits. Changes apply to all apps using Custom."));
            note.className="note";content.append(note);
        }catch{if(open())sheet(title,t("Tabel frekuensi belum terbaca. Coba lagi.","Frequency tables unavailable. Try again."),"");}
    };

    const slotsTitle=()=>t("Profil tersimpan","Saved profiles");
    button("library").onclick=async()=>{
        const open=waiting(slotsTitle());
        try{
            const items=await request<Backup[]>("profiles");
            if(open())showSlots(items);
        }catch{if(open())sheet(slotsTitle(),t("Profil belum terbaca. Coba lagi.","Could not load profiles. Try again."),"");}
    };
    function showSlots(items:Backup[]){
        sheet(slotsTitle(),t("Ketuk profil untuk memuat setelan daya, layar, sentuhan, aturan aplikasi, RAM Guard, dan TCP BBR. ZRAM tetap sama.","Tap a saved profile to load power, display, touch, app rules, RAM Guard and TCP BBR settings. ZRAM stays unchanged."),"");
        const format=new Intl.DateTimeFormat(ui.english?"en-GB":"id-ID",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:false});
        const autos=items.filter(v=>v.slot>5).sort((a,b)=>b.time-a.time);
        for(const slot of [1,2,3,4,5,...autos.map(item=>item.slot)]){
            const auto=slot>5;
            if(slot===autos[0]?.slot)content.append(make("h3",t("Cadangan otomatis","Automatic backups")));
            const item=items.find(v=>v.slot===slot);
            const row=make("div");row.className="slot";
            const target=make("button",(auto?"":slot+" · ")+(item?ui.names[item.config.profile]:t("Kosong","Empty")));
            target.disabled=!item;
            if(item){
                const hz=item.config.hz==="stock"?t("Otomatis","Auto"):item.config.hz+" Hz";
                target.append(make("small",hz+" · "+format.format(item.time*1000)));
                target.setAttribute("aria-label",t("Muat profil ","Load profile ")+slot+" · "+ui.names[item.config.profile]+" · "+hz);
                target.onclick=()=>sheet(t("Muat profil ","Load profile ")+slot+"?",
                    ui.names[item.config.profile]+" · "+hz+"\n"+t("Setelan saat ini bisa dikembalikan lewat Muat profil sebelumnya. ZRAM tetap sama.","Use Load previous profile to undo this change. ZRAM stays unchanged."),
                    t("Muat","Load"),()=>{dialog.close();void mutate("restore",[String(slot),String(item.time)]);});
            }
            const save=make("button",item?t("Ganti","Replace"):t("Simpan","Save"));
            save.setAttribute("aria-label",save.textContent+" · "+slot);
            const write=async()=>{
                const open=waiting(slotsTitle());
                show("hint",t("Menyimpan profil…","Saving profile…"));
                try{
                    const saved=await request<Backup[]>("save",[String(slot)]);
                    if(open())showSlots(saved);
                }catch{if(open())sheet(slotsTitle(),t("Profil gagal disimpan. Coba lagi.","Could not save profile. Try again."),"");}
            };
            save.onclick=()=>item?sheet(t("Ganti profil ","Replace profile ")+slot+"?",t("Salinan lama akan diganti dengan setelan saat ini.","Your current settings will replace this saved copy."),t("Ganti","Replace"),write):void write();
            row.append(target);
            if(!auto)row.append(save);
            if(item){
                const remove=make("button",t("Hapus","Delete"));remove.className="delete";
                remove.setAttribute("aria-label",remove.textContent+" · "+slot);
                remove.onclick=()=>sheet(t("Hapus salinan ini?","Delete this copy?"),
                    ui.names[item.config.profile]+" · "+format.format(item.time*1000)+"\n"+t("Profil yang aktif tetap sama.","Your active profile stays unchanged."),
                    t("Hapus","Delete"),async()=>{
                        const open=waiting(slotsTitle());
                        try{
                            const next=await request<Backup[]>("delete",[String(slot),String(item.time)]);
                            if(open())showSlots(next);
                        }catch{if(open())sheet(slotsTitle(),t("Salinan tidak terhapus. Muat ulang daftar.","Copy not deleted. Reload the list."),"");}
                    });
                row.append(remove);
            }
            content.append(row);
        }
    }

    function picker(title:string,hint:string,items:string[][],current:string,commit:(value:string)=>void){
        let choice=current;
        sheet(title,hint,t("Terapkan","Apply"),()=>{commit(choice);dialog.close();applyProfile();});
        for (const [key,name,detail] of items) {
            const row=make("label"); row.className="option";
            const text=make("span",name);
            if(detail) text.append(make("small",detail));
            const radio=make("input");radio.type="radio";radio.name="choice";radio.value=key;
            radio.checked=key===current;radio.onchange=()=>choice=key;
            row.append(text,radio);content.append(row);
        }
    }
    button("profile").onclick=()=>picker(t("Profil daya","Power profile"),t("Frekuensi mengikuti tabel yang disediakan driver.","Frequencies follow the steps supported by the driver."),[
        ["stock",ui.names.stock,t("Kembalikan batas awal sistem.","Restore the original system limits.")],
        ["eco",ui.names.eco,t("Batasi frekuensi puncak hingga 55%. Aplikasi bisa terasa lebih lambat.","Cap peak frequency at 55%. Apps may feel slower.")],
        ["battery",ui.names.battery,t("Batasi frekuensi puncak sekitar 70% untuk mengurangi beban.","Cap peak frequency at about 70% to reduce power use.")],
        ["balanced",ui.names.balanced,t("Gunakan batas sekitar 85% untuk aktivitas harian.","Use a cap of about 85% for everyday use.")],
        ["performance",ui.names.performance,t("Lepaskan batas KYRO hingga batas awal perangkat. Tanpa overclock.","Remove KYRO limits up to the original maximum. No overclocking.")],
        ...(hasCustom()?[["custom",ui.names.custom,t("Gunakan batas CPU dan GPU yang kamu simpan.","Use your saved CPU and GPU limits.")]]:[])
    ],ui.draft.profile,key=>ui.draft.profile=key as Config["profile"]);
    button("rate").onclick=()=>picker("Refresh rate",t("KYRO meminta batas bawah dan atas yang sama. HyperOS dapat menurunkan Hz untuk menjaga suhu dan daya.","KYRO requests the same minimum and maximum rate. HyperOS may lower it to manage temperature and battery use."),[
        ["stock",t("Otomatis","Automatic")],...ui.info!.perf.hz.filter(n=>[60,90,120,144].includes(n)).map(n=>[String(n),n+" Hz"])
    ],ui.draft.hz,key=>ui.draft.hz=key);
    type Preset="balanced"|"battery"|"eco";
    type Generated={
        cpu:{id:string;cpus:string|null;ceilingKHz:number}[];gpu:{id:string;ceilingHz:number}[];
        ram:{totalKiB:Value;zramGiB:Value};
        customLimits:{compatible:boolean;limits:Record<Preset,string>|null};
    };
    function optionsDialog(id:string,hint:string,entries:[string,string][],key:"care"|"singlePage"|"sleepProfile"){
        const options=ui.info?.options;
        if(!options)return;
        const title=el(id).querySelector("span[data-en]")!.textContent!;
        sheet(title,hint,t("Terapkan","Apply"),()=>{
            if(!entries.some(([k])=>k===field.value))return;
            const next={...options,[key]:field.value};
            if(key==="care")next.language=ui.english?"en":"id";
            dialog.close();
            void mutate("options",[next.care,next.language,next.sleepProfile,"keep",next.singlePage].map(String));
        });
        const field=select(t("Pilihan","Selection"),entries,String(options[key]));
        field.id="optionValue";
    }
    button("care").onclick=()=>{
        const levels=Array.from({length:16},(_,i):[string,string]=>[String(75+i),(75+i)+"%"]);
        optionsDialog("care",t("KYRO mengirim satu pengingat per sesi pengisian lewat notifikasi Shell Android. Kamu tetap perlu mencabut kabel. Pengisian tidak berhenti otomatis.","KYRO posts one Android Shell notification per charge. Unplug the charger yourself. Charging does not stop automatically."),[["0",off()],...levels],"care");
        const note=make("p",t("Buka Baterai untuk memeriksa apakah driver menyediakan batas pengisian.","Open Battery to check whether your driver provides a charge limit."));
        note.className="note";content.append(note);
    };
    type HeatKey="now"|"boot"|"level";
    type HeatChoice={key:HeatKey;value:number};
    function heatChange(current:HeatState,{key,value}:HeatChoice):HeatState{
        const state={...current};
        if(key==="now") state.heat=value?state.heatLevel:0;
        if(key==="boot") state.bootHeat=value?state.heatLevel:0;
        if(key==="level"){
            state.heatLevel=value;
            if(state.heat)state.heat=value;
            if(state.bootHeat)state.bootHeat=value;
        }
        return state;
    }
    button("adaptive").onclick=()=>{
        if(!ui.info?.options)return;
        sheet(t("Respons suhu KYRO","KYRO heat response"),
            t("Atur kapan KYRO merespons panas. Proteksi suhu Android dan HyperOS tetap aktif.",
              "Choose when KYRO responds to heat. Android and HyperOS thermal protection stays on."),"");
        const wrapper=make("div");wrapper.className="heatControls";content.append(wrapper);
        const pendingChanges:HeatChoice[]=[];
        const toggle=(key:"now"|"boot",title:string,help:string)=>{
            const label=make("label");label.className="row";
            const text=make("span",title),detail=make("small",help);
            const control=make("input");
            control.id=key==="now"?"heatNow":"heatBoot";
            control.type="checkbox";control.setAttribute("role","switch");
            control.setAttribute("aria-label",title);
            detail.id=control.id+"Description";
            control.setAttribute("aria-describedby",detail.id);
            control.onchange=()=>enqueue({key,value:+control.checked});
            text.append(detail);label.append(text,control);wrapper.append(label);
            return control;
        };
        const now=toggle("now",t("Sesi ini","This session"),
            t("Langsung berlaku sampai ponsel dimulai ulang.","Takes effect immediately until the next restart."));
        const boot=toggle("boot",t("Setelah mulai ulang","After restart"),
            t("Berlaku setiap kali ponsel dinyalakan kembali.","Applies at the next restart and on future boots."));
        const field=select(t("Ambang respons KYRO","KYRO response threshold"),[["2",heatLabel(2)],["3",heatLabel(3)]],String(ui.info.options.heatLevel));
        field.id="heatLevel";field.onchange=()=>enqueue({key:"level",value:Number(field.value)});
        const saved=make("p");saved.className="heatSummary";saved.id="heatSummary";saved.setAttribute("role","status");
        const note=make("p",t("Saat suhu mencapai ambang atau datanya tidak jelas, KYRO memakai profil Hemat. Layar dan sentuhan kembali mengikuti sistem. Hemat+ dan Kustom tetap dipakai jika dipilih sebagai profil utama.",
            "At the threshold or if readings are unreliable, KYRO uses Battery saver and returns display and touch to Android. Battery saver+ and Custom main profiles stay in place."));
        note.className="note";content.append(saved,note);
        function sync(){
            if(!wrapper.isConnected||!dialog.open)return;
            const base=ui.info?.options;
            const ready=validHeat(base)&&base.canSeparate&&!!ui.info&&!ui.info.blocked;
            now.disabled=boot.disabled=field.disabled=!ready;
            if(!validHeat(base)||!ready){
                for(const item of [now,boot,field])item.setAttribute("aria-busy","false");
                put(saved,t("Setelan belum tersedia. Periksa koneksi KernelSU dan status modul.","Settings unavailable. Check KernelSU and module status."));
                return;
            }
            const state=pendingChanges.reduce<HeatState>(heatChange,base);
            now.checked=!!state.heat;boot.checked=!!state.bootHeat;field.value=String(state.heatLevel);
            for(const [key,input] of [["now",now],["boot",boot],["level",field]] as const)
                input.setAttribute("aria-busy",String(pendingChanges.some(v=>v.key===key)));
            put(saved,pendingChanges.length?t("Menyimpan…","Saving…"):
                t("Sekarang · ","Now · ")+heatLabel(state.heat)+t("\nSetelah mulai ulang · ","\nAfter restart · ")+heatLabel(state.bootHeat));
        }
        function enqueue(change:HeatChoice){
            if(!ui.info?.options?.canSeparate||ui.info.blocked)return;
            show("invalid","");
            const tail=pendingChanges.length-1;
            if(tail>=1&&pendingChanges[tail].key===change.key)pendingChanges[tail]=change;
            else pendingChanges.push(change);
            sync();
            if(pendingChanges.length===1)void flush();
        }
        async function flush(){
            ui.busy(true);
            try{
                while(pendingChanges.length&&ui.info?.options&&!ui.info.blocked){
                    const change=pendingChanges[0];
                    const result=await request<HeatState>("heat",[change.key,String(change.value)]);
                    const observed=change.key==="now"?Number(!!result?.heat):change.key==="boot"?Number(!!result?.bootHeat):result?.heatLevel;
                    if(!validHeat(result)||observed!==change.value)throw Error(t("Pilihan belum terverifikasi.","Could not verify your selection."));
                    const {heat,bootHeat,heatLevel,canSeparate}=result;
                    Object.assign(ui.info.options,{heat,bootHeat,heatLevel,canSeparate});
                    pendingChanges.shift();sync();
                }
            }catch(error){
                pendingChanges.length=0;
                const message=error instanceof Error?error.message:t("Setelan gagal disimpan.","Could not save settings.");
                try{
                    ui.info=await request<Info>("status");ui.draft={...ui.info.config};
                }catch{ui.info=undefined;}
                if(wrapper.isConnected&&dialog.open)show("invalid",message);
                else toast(message);
            }finally{
                sync();ui.busy(false);
            }
        }
        sync();
    };
    button("sleepProfile").onclick=()=>optionsDialog("sleepProfile",t("Pilih profil saat layar mati. Begitu layar menyala, KYRO kembali ke aturan sebelumnya. Aktifkan penghematan layar mati untuk memakai pilihan ini.","Used only when screen-off savings are enabled. Waking the screen restores your normal rules."),[["battery",ui.names.battery],["eco",ui.names.eco]],"sleepProfile");
    button("pageMode").onclick=()=>optionsDialog("pageMode",t("Jika ZRAM menjadi satu-satunya swap, kamu bisa membaca satu halaman setiap kali. Ini mengurangi data tambahan yang dibaca, tetapi akses berurutan bisa lebih lambat. Ukuran ZRAM tetap sama.","When all swap is on ZRAM, reading a single page can reduce unnecessary reads but slow sequential access. ZRAM size stays the same."),[["0",t("Ikuti sistem","System default")],["1",t("Satu halaman","One page")]],"singlePage");
    button("generate").onclick=async()=>{
        const title=t("Buat profil otomatis","Generate a profile");
        const open=waiting(title);
        try{
            const g=await request<Generated>("generate");
            if(!open())return;
            const limits=g.customLimits.limits;
            if(!g.customLimits.compatible||!limits||g.cpu.length!==3||g.gpu.length!==1)throw Error();
            const caps=[...g.cpu.map(v=>v.ceilingKHz),g.gpu[0].ceilingHz];
            const presets:Preset[]=["balanced","battery","eco"];
            if(!presets.every(k=>/^[1-9]\d{0,8}(,[1-9]\d{0,8}){3}$/.test(limits[k])&&limits[k].split(",").every((v,i)=>+v<=caps[i])))throw Error();
            sheet(title,t("KYRO menghitung batas dari tabel driver saat ini. Jika diterapkan, hasilnya mengganti profil Kustom, termasuk untuk aplikasi yang memakainya.","KYRO uses the current driver tables. Applying these limits replaces Custom for all apps using that profile."),t("Terapkan","Apply"),()=>{
                const key=field.value as Preset;
                if(!presets.includes(key))return;
                ui.draft.limits=limits[key];ui.draft.profile="custom";
                dialog.close();applyProfile();
            });
            const field=select(t("Profil acuan","Base profile"),presets.map(k=>[k,ui.names[k]]),"balanced");
            field.id="preset";
            const readings=make("dl");readings.className="readings estimates";
            const cells=[...g.cpu.map(v=>v.cpus?"CPU "+v.cpus.replace(/-/g,"–"):v.id),"Mali-G610"].map(name=>{
                const row=make("div"),value=make("dd");row.append(make("dt",name),value);readings.append(row);return value;
            });
            const update=()=>limits[field.value as Preset].split(",").forEach((v,i)=>{
                const scale=i===3?1e6:1000;
                put(cells[i],unit(+v/scale," MHz"));
            });
            field.onchange=update;update();content.append(readings);
            if(g.ram.zramGiB){
                const note=make("p",t("RAM terdeteksi ","Detected RAM ")+gib(g.ram.totalKiB)+t(". Saran ZRAM ",". Suggested ZRAM ")+g.ram.zramGiB+t(" GiB. Setelan memori tidak ikut berubah."," GiB. Memory settings stay unchanged."));
                note.className="note";content.append(note);
            }
        }catch{if(open())sheet(title,t("Belum ada tabel frekuensi lengkap untuk ketiga kelompok CPU dan GPU.","Complete frequency tables for all three CPU groups and the GPU are unavailable."),"");}
    };

    type GameModes={current:string;available:string};
    button("gameModes").onclick=async()=>{
        const title=t("Mode game Android","Android Game Mode");
        const open=waiting(title);
        try{
            const items=(await request<string[]>("packages")).filter(id=>validApps([id])).sort();
            if(!open())return;
            if(!items.length)throw Error();
            sheet(title,t("Pilih game untuk melihat mode yang didukung Android. Perubahan disimpan oleh Android dan tetap berlaku setelah profil KYRO direset.","Select a game to see the modes Android supports. Android saves this choice separately, so it survives a KYRO reset."),"");
            const list=select(t("Aplikasi terpasang","Installed apps"),[["",t("Pilih game","Choose a game")],...items.map((v):[string,string]=>[v,v])],"");
            list.id="gamePackage";
            const details=make("div");details.id="gameResult";content.append(details);
            list.onchange=async()=>{
                const pkg=list.value;
                button("confirm").hidden=true;details.replaceChildren();show("invalid","");
                if(!items.includes(pkg))return;
                put(details,t("Memeriksa dukungan…","Checking support…"));
                const current=()=>details.isConnected&&dialog.open&&list.value===pkg;
                try{
                    const data=await request<GameModes>("modes",[pkg]);
                    if(!current())return;
                    const labels:Record<string,string>={standard:t("Standar","Standard"),performance:ui.names.performance,battery:ui.names.battery,custom:ui.names.custom};
                    const modes=data.available.split(",").filter(k=>Object.hasOwnProperty.call(labels,k));
                    if(!modes.includes(data.current))throw Error();
                    details.replaceChildren();
                    const field=select(t("Mode Android","Android mode"),modes.map(k=>[k,labels[k]]),data.current);
                    details.append(field.parentElement!);
                    show("confirm",t("Terapkan","Apply"));
                    const apply=button("confirm");
                    apply.hidden=false;
                    apply.onclick=async()=>{
                        if(!current()||!modes.includes(field.value))return;
                        const mode=field.value;
                        apply.hidden=true;list.disabled=field.disabled=true;
                        try{
                            const after=await request<GameModes>("game",[pkg,mode]);
                            if(after.current!==mode)throw Error();
                            if(current()){dialog.close();toast(t("Mode Android aktif · ","Android mode · ")+labels[mode]);}
                        }catch{
                            if(current())show("invalid",t("Mode belum terverifikasi. Pilih ulang game untuk memeriksanya.","Mode unverified. Select the game again to check."));
                        }finally{list.disabled=field.disabled=false;}
                    };
                }catch{if(current())put(details,t("Android belum menyediakan mode untuk aplikasi ini.","Android has no available modes for this app."));}
            };
        }catch{if(open())sheet(title,t("Daftar aplikasi belum terbaca.","Installed apps unavailable."),"");}
    };

    function appProfiles(){
        const entries=rules();
        sheet(t("Profil per aplikasi","App profiles"),
            t("Pilih aplikasi dan profilnya. KYRO tetap mendahulukan aturan layar mati dan suhu.","Choose an app and a profile. Screen-off and heat rules take priority."),
            t("Tambah aplikasi","Add app"),entries.length<16?()=>editRule(entries,-1):undefined);
        const transfer=make("button",t("Impor dari PerfMTK","Import from PerfMTK"));transfer.className="link";transfer.id="importRules";
        transfer.onclick=importRules;content.append(transfer);
        if (!entries.length) content.append(make("p",t("Belum ada profil khusus. Semua aplikasi mengikuti profil utama.","All apps currently use your main profile.")));
        entries.forEach(([pkg,profile,hz,touch],idx)=>{
            const row=make("button");
            row.className="rule";
            row.append(make("span",pkg),make("small",ui.names[profile as Config["profile"]]+(hz==="inherit"?"":" · "+hz+" Hz")+((touch==="game"||touch==="both"||touch==="paired")?" · 480 Hz":"")+((touch==="render"||touch==="both"||touch==="paired"||touch==="split")?" · Render":"")));
            row.onclick=()=>editRule(entries,idx);
            content.append(row);
        });
    }
    type ImportEntry={package:string;mode:Config["profile"];hz:string;touch:boolean;render:boolean;ignored:number};
    function importRules(){
        const title=t("Impor profil PerfMTK","Import PerfMTK profiles");
        sheet(title,t("Tempel isi app_profiles.conf. Nilai fps dan refresh dipakai sebagai target Hz layar. Aturan suhu dan pengisian akan dilewati.",
            "Paste app_profiles.conf. The fps and refresh fields set a display target in Hz. Thermal and charging rules are skipped."),
            t("Tinjau profil","Review profiles"),async()=>{
                const raw=new TextEncoder().encode(field.value.trim());
                if(!raw.length||raw.length>4096)return show("invalid",t("Masukkan teks hingga 4 KiB.","Enter up to 4 KiB of text."));
                const encoded=Array.from(raw,n=>n.toString(16).padStart(2,"0")).join("");
                button("confirm").disabled=true;
                try{
                    const preview=await request<{entries:ImportEntry[];skipped:number}>("import",[encoded]);
                    if(!dialog.open||!field.isConnected)return;
                    if(!Array.isArray(preview.entries)||!preview.entries.length||preview.entries.length>64)throw Error();
                    reviewRules(preview.entries,preview.skipped);
                }catch{if(field.isConnected)show("invalid",t("Belum ada profil yang bisa dibaca. Periksa format dan nama paket ganda.","No readable rules. Check the format and duplicate package names."));}
                finally{button("confirm").disabled=false;}
            });
        const label=make("label",t("Isi berkas","File contents"));
        const field=make("textarea");field.id="importText";field.rows=6;field.spellcheck=false;field.maxLength=4096;
        field.placeholder="com.example.game=performance;fps=120";label.append(field);content.append(label);
    }
    function reviewRules(entries:ImportEntry[],skipped:number){
        const merged=new Map(rules().map(row=>[row[0],row.join(":")]));
        const changes:{checkbox:HTMLInputElement;pkg:string;rule:string}[]=[];
        sheet(t("Tinjau profil","Review profiles"),t("Centang profil yang ingin ditambahkan. Nama paket yang sama akan diganti. Maksimal 16 aplikasi.","Select the rules to import. Matching packages will be replaced. Up to 16 apps."),t("Impor pilihan","Import selection"),()=>{
            const next=new Map(merged);
            for(const item of changes)if(item.checkbox.checked)next.set(item.pkg,item.rule);
            if(!changes.some(x=>x.checkbox.checked))return show("invalid",t("Pilih minimal satu aplikasi.","Select at least one app."));
            const raw=[...next.values()].join(",");
            if(next.size>16||raw.length>2800)return show("invalid",t("Daftar terlalu panjang. Kurangi jumlah aplikasi.","Too many rules. Select fewer apps."));
            ui.draft.rules=raw;dialog.close();applyProfile();
        });
        let ignored=skipped;
        for(const e of entries){
            if(!packageId.test(e.package)||!Object.hasOwnProperty.call(ui.names,e.mode)||!["battery","balanced","performance","eco"].includes(e.mode))continue;
            const hz=ui.info!.perf.hz.map(String).includes(e.hz)?e.hz:"inherit";
            const touch=e.touch&&ui.info!.perf.touch, render=e.render&&!!ui.info?.options?.route;
            const mode=touch&&render?"both":touch?"game":render?"render":"";
            const rule=[e.package,e.mode,hz,...(mode?[mode]:[])].join(":");
            const detail=[ui.names[e.mode],...(hz==="inherit"?[]:[hz+" Hz"]),...(touch?["480 Hz"]:[]),...(render?["Render"]:[])];
            if(merged.has(e.package))detail.push(t("Ganti","Replace"));
            const label=make("label");label.className="option";
            const title=make("span",e.package);title.append(make("small",detail.join(" · ")));
            const checkbox=make("input");checkbox.type="checkbox";checkbox.checked=!merged.has(e.package);
            label.append(title,checkbox);content.append(label);
            changes.push({checkbox,pkg:e.package,rule});
            ignored+=e.ignored+Number(e.touch&&!touch)+Number(e.render&&!render)+Number(e.hz!==hz);
        }
        if(ignored){
            content.prepend(make("p",t(ignored+" baris atau opsi dilewati.",ignored+" lines or options skipped.")));
            content.append(make("p",t("Untuk mengimpor GBE, DDR dan Uclamp, pilih aplikasinya di Tuning lalu gunakan berkas yang sama.",
                "For GBE, DDR and Uclamp, choose the app in Tuning and import the same file.")));
        }
    }
    button("perApp").onclick=appProfiles;
    function editRule(entries:string[][],idx:number){
        const [pkg,mode,hz,touch]=entries[idx]??["",ui.draft.profile,"inherit"];
        const finish=()=>{
            ui.draft.rules=entries.map(row=>row.join(":")).join(",");
            dialog.close();applyProfile();
        };
        sheet(t("Profil aplikasi","App profile"),
            t("Pilih aplikasi dari ponsel atau ketik nama paketnya.","Select an installed app or enter its package name."),
            t("Terapkan","Apply"),()=>{
                const id=field.value.trim();
                if (!validApps([id])||entries.some(([k],i)=>k===id&&i!==idx)) {
                    return show("invalid",t("Periksa nama paket. Setiap aplikasi hanya boleh punya satu profil.","Enter a valid package name. Each app can have only one profile."));
                }
                const render=route.value==="render";
                const extra=route.value==="split"?(report.value==="game"?"paired":"split"):report.value==="game"?(render?"both":"game"):(render?"render":"");
                entries[idx<0?entries.length:idx]=[id,power.value,rate.value,...(extra?[extra]:[])];finish();
            });
        const label=make("label",t("Nama paket","Package name"));
        const field=make("input");field.type="text";field.id="packageName";field.autocapitalize="off";field.spellcheck=false;
        field.maxLength=150;field.placeholder="com.example.game";field.value=pkg;
        label.append(field);
        const choose=make("button",t("Daftar aplikasi","Installed apps"));
        choose.id="loadApps";choose.className="link";
        content.append(choose,label);
        choose.onclick=async()=>{
            choose.disabled=true;show("invalid","");
            try {
                const ids=(await request<string[]>("packages")).filter(v=>packageId.test(v)).sort();
                if(!choose.isConnected || !dialog.open)return;
                if(!ids.length)throw Error();
                const list=select(t("Aplikasi terpasang","Installed apps"),[["",t("Pilih aplikasi","Select an app")],...ids.map((v):[string,string]=>[v,v])],"");
                list.id="installed";
                list.onchange=()=>{if(list.value)field.value=list.value;};
                choose.replaceWith(list.parentElement!);
            }catch{
                if(choose.isConnected) {
                    choose.disabled=false;
                    show("invalid",t("Daftar aplikasi belum terbaca. Ketik nama paket di bawah.","App list unavailable. Enter the package name below."));
                }
            }
        };
        const power=select(t("Profil daya","Power profile"),powerOptions(),mode);
        const rate=select("Refresh rate",[["inherit",t("Ikuti profil utama","Use main profile")],...ui.info!.perf.hz.map((n):[string,string]=>[String(n),n+" Hz"])],hz);
        if(!rate.value)rate.value="inherit";
        const report=select(t("Laju sentuhan","Touch rate"),[["inherit",t("Ikuti profil utama","Use main profile")],["game","480 Hz · Goodix"]],touch==="game"||touch==="both"||touch==="paired"?"game":"inherit");
        report.id="ruleTouch";
        if(!ui.info!.perf.touch)report.disabled=true;
        const route=select(t("Thread render","Render threads"),[["system",t("Ikuti sistem","System default")],["render",t("CPU 4–7 · Bersama","CPU 4–7 · Shared")],["split",t("Pisahkan game dan grafis","Separate game and graphics")]],touch==="split"||touch==="paired"?"split":touch==="render"||touch==="both"?"render":"system");
        route.id="ruleRender";
        route.disabled=!ui.info?.options?.route&&route.value==="system";
        if(!route.disabled){
            const note=make("p",t("Mode terpisah mengutamakan CPU 7 untuk game dan CPU 4–6 untuk grafis jika sistem mengizinkan. Pemakaian daya bisa meningkat.","Split mode prefers CPU 7 for game logic and CPUs 4–6 for rendering when allowed. This can increase power use."));
            note.className="note";content.append(note);
        }
        if(idx>=0){
            const remove=make("button",t("Hapus profil aplikasi","Remove app profile"));
            remove.id="removeRule";remove.className="link";
            remove.onclick=()=>{entries.splice(idx,1);finish();};
            content.append(remove);
        }
    }
    button("undo").onclick=()=>{
        const saved=ui.info?.previous;
        if(!saved)return;
        sheet(t("Muat profil sebelumnya?","Load previous profile?"),
            t("KYRO akan mengembalikan profil, layar, dan pengaturan otomatis sebelumnya. ZRAM tetap seperti sekarang.","Restore the previous profile, display and automation settings. ZRAM stays unchanged."),
            t("Terapkan","Apply"),()=>{
                const {size,algo,managed}=ui.info!.config;
                ui.draft={...saved,size,algo,managed};
                dialog.close();applyProfile();
            });
    };

    const sizes=["4","6","8","12","24"];
    function memorySheet(size=String(ui.draft.size),algo=ui.draft.algo) {
        const m=ui.info!.mem;
        if(!m.algos.includes(algo)) algo="auto";
        sheet(t("Atur ZRAM","Set up ZRAM"),t("KYRO hanya menyiapkan ZRAM jika tidak ada swap aktif. Setelan ini akan diperiksa lagi setiap boot.","KYRO only sets up ZRAM when no swap is active. It checks this setting at each boot."),t("Terapkan ZRAM","Apply ZRAM"),()=>{
            if (!sizes.includes(cap.value)|| !["auto",...m.algos].includes(compression.value)) return show("invalid",t("Pilih ukuran dan algoritma yang tersedia.","Select a supported size and algorithm."));
            const apply=()=>{dialog.close();void mutate("memory",[cap.value,compression.value]);};
            if (+cap.value>=12) {
                sheet(cap.value+t(" GiB untuk ZRAM?"," GiB for ZRAM?"),t("Sebaiknya mulai dari 8 GiB. Makin banyak data yang dikompresi, makin berat kerja CPU dan baterai bisa lebih cepat habis. ZRAM tidak menambah RAM fisik.","We recommend starting with 8 GiB. Compressing more data can increase CPU load and battery use. ZRAM does not add physical RAM."),t("Lanjutkan","Continue"),apply);
            } else apply();
        });
        const cap=select(t("Ukuran","Size"),sizes.map(x=>[x,x+" GiB"+(x==="8"?t(" · disarankan"," · recommended"):"")]),size);
        const compression=select(t("Algoritma","Algorithm"),[["auto",t("Otomatis · ","Automatic · ")+(m.preferred||dash)],...m.algos.map((a):[string,string]=>[a,a])],algo);
        content.append(make("p",m.little?t("Untuk menyiapkan ZRAM, KYRO mencoba memakai inti CPU ","Setup requests cores ")+m.little+t(". Kernel menentukan inti untuk kompresi.",". The kernel selects the cores for compression."):t("Kernel menentukan inti untuk kompresi.","The kernel selects the cores for compression.")));
    }
    button("memory").onclick=()=>memorySheet();
    button("reset").onclick=()=>sheet(t("Pulihkan setelan awal?","Restore defaults?"),t("KYRO akan mengembalikan setelan yang masih dikelolanya. Cadangan tuning tetap tersedia. Swap aktif tetap dipakai sampai ponsel dimulai ulang.","Restore settings still managed by KYRO. Tuning backups are kept. Active swap stays in use until restart."),t("Pulihkan","Restore"),()=>{
        dialog.close();void mutate("reset");
    });
}
