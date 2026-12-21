"""Run the complete Rust registry in a disposable procfs/sysfs tree."""
import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from integration import Control

ROOT=Path(__file__).resolve().parents[1]
BIN=ROOT/"engine/target/debug/kyro"
CPU="sys/devices/system/cpu/cpufreq"
GPU="sys/class/devfreq/13000000.mali"
DDR="sys/class/devfreq/mtk-dvfsrc-devfreq"
UFS="sys/class/devfreq/112b0000.ufshci"
BAT="sys/class/power_supply/battery"

def put(root,rel,v):
    f=root/rel
    f.parent.mkdir(exist_ok=True,parents=True)
    f.write_text(str(v)+"\n")
    return f

def populate(root):
    put(root,"fixture-only","")
    put(root,"proc/sys/kernel/random/boot_id","babe-0001")
    (root/"state").mkdir(exist_ok=True)
    (root/"state").chmod(0o700)
    for k in [0,4,7]:
        base=f"{CPU}/policy{k}"
        for key,val in {"scaling_governor":"schedutil","scaling_available_governors":"schedutil powersave performance",
                        "scaling_min_freq":400000,"scaling_max_freq":2000000,"scaling_available_frequencies":"400000 800000 1000000 1500000 2000000",
                        "schedutil/up_rate_limit_us":2000,"schedutil/down_rate_limit_us":4000}.items():
            put(root,base+"/"+key,val)
    for f in [GPU,DDR,UFS]:
        for key,val in {"governor":"simple_ondemand","available_governors":"simple_ondemand performance powersave",
                        "available_frequencies":"219000000 350000000 538000000 950000000",
                        "min_freq":219000000,"max_freq":950000000}.items():
            put(root,f+"/"+key,val)
    for key in ["top-app","foreground"]:
        for target,raw in {"min":"0.00","max":"max","latency_sensitive":"0"}.items():
            put(root,f"dev/cpuctl/{key}/cpu.uclamp.{target}",raw)
    for group, base, vals in [
        ("sys","module/ged/parameters","ged_smart_boost ged_boost_enable gpu_dvfs_margin gpu_loading_base_dvfs_step"),
        ("sys","kernel/ged/hal","frame_base_optimize gpu_boost_level"),
        ("sys","module/fbt_cpu/parameters","boost_ta rescue_enable ultra_rescue filter_f_kmin cpumask_heavy rescue_percent floor_bound bhr_opp rescue_enhance_f down_throttle"),
        ("proc","sys/vm","swappiness stat_interval watermark_scale_factor compaction_proactiveness vfs_cache_pressure"),
        ("proc","sys/net/ipv4","tcp_fastopen tcp_autocorking"),
        ("proc","sys/kernel","sched_schedstats sched_energy_aware"),
        ("proc","touch_boost","enable boost_ta boost_fg")]:
        for key in vals.split():
            put(root,f"{group}/{base}/{key}",0)
    for name,num in {
        "sys/kernel/fpsgo/common/fpsgo_game_enable":0, "sys/kernel/fpsgo/common/force_onoff":2,
        "sys/class/touch/touch_dev/touch_thp_smooth":1,"proc/touch_boost/deboost_when_render":0,
        "sys/kernel/fpsgo/fbt/boost_VIP":0,"sys/kernel/fpsgo/fbt/blc_boost":1,
        "sys/kernel/fpsgo/fstb/fstb_self_ctrl_fps_enable":1,"sys/kernel/gbe/gbe_enable2":0,
        "sys/devices/platform/soc/112b0000.ufshci/clkgate_delay_ms":100,
        "sys/module/mtk_perf_ioctl_magt/parameters/advice_bat_avg_current":1000,
        "sys/module/mtk_perf_ioctl_magt/parameters/advice_bat_max_current":1200,
        "sys/module/fbt_cpu/parameters/cpumask_heavy":255,
        "sys/kernel/fpsgo/common/enable":0,"sys/kernel/fpsgo/fstb/quantile":80,"sys/kernel/gbe/gbe_enable":0,
        "sys/module/mtk_perf_ioctl_magt/parameters/fpsdrop_thrs":1,"proc/touchpanel/game_switch_enable":0,
        "sys/kernel/mm/lru_gen/min_ttl_ms":100,"sys/kernel/mm/lru_gen/enabled":"0x0007","sys/kernel/mm/swap/vma_ra_enabled":"Y",
        "sys/module/mtk_dvfsrc/parameters/turbo_qos":0,"sys/devices/platform/soc/112b0000.ufshci/clkscale_enable":1,
        BAT+"/charge_control_end_threshold":100, BAT+"/constant_charge_current_max":3000000,
        "proc/sys/vm/swappiness":80,"proc/sys/vm/stat_interval":1,"proc/sys/vm/watermark_scale_factor":10}.items():
        put(root,name,num)

class Studio(unittest.TestCase):
    def setUp(self):
        t=TemporaryDirectory(prefix="KYRO lab ")
        self.addCleanup(t.cleanup)
        self.root=Path(t.name)
        populate(self.root)
        self.env=dict(SYSROOT=str(self.root),PATH="/bin:/usr/bin")
        self.state=self.root/"state"
    def run_engine(self,*args,fail=False):
        proc=subprocess.run([BIN,*map(str,args)],env=self.env,capture_output=True,text=True,timeout=10)
        if fail:
            self.assertNotEqual(proc.returncode,0,args)
            return proc.stderr.strip()
        self.assertEqual(proc.returncode,0,(args,proc.stderr))
        return json.loads(proc.stdout) if proc.stdout else None
    def cmd(self,*a,**kw):
        return self.run_engine("studio",*a,**kw)
    def now(self,path):return (self.root/path).read_text().strip()
    def write(self,key,value,scope="global",fail=False):
        return self.cmd("set",scope,key,value,self.cmd("status")["revision"],fail=fail)
    def test_perf_profile_translation_and_merge(self):
        raw='[CPU]\nGOVERNOR="powersave schedutil powersave"\n[GPU]\nGED_SMART_BOOST=1\n[VM]\nSWAPPINESS=60\n[THERMAL_CHARGE]\nUNKNOWN=1\n[UCLAMP]\nUCLAMP_MIN_FG=25'
        v=self.cmd("preview","global",raw.encode().hex())
        self.assertEqual(v["skipped"],1)
        self.assertEqual(v["values"],dict(cpu0Gov="powersave",cpu4Gov="schedutil",cpu7Gov="powersave",smartBoost="1",swap="60",fgMin="25.00"))
        self.assertEqual(self.cmd("status")["revision"],0)
        limited=self.cmd("preview","performance",raw.encode().hex())
        self.assertNotIn("swap",limited["values"])
        self.cmd("merge","global","swap:60,gbe:1,chargeEnd:80","0",fail=True)
        self.cmd("merge","global","swap:60,gbe:1,gbe:0","0",fail=True)
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"80")
        target=",".join(k+":"+value for k,value in v["values"].items())
        self.cmd("merge","global",target,"0")
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"60")
        self.cmd("merge","global",target,"0",fail=True)
        self.cmd("reset")
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"80")
    def test_app_hardware_directives_are_scoped(self):
        text = ('com.example.a=performance;gbe=1;dram_min=350000000;uclamp_max=85;gentle_charge=500\n'
                'com.example.b=balanced;gbe=0')
        for scope, expected in [("global",{}), ("performance",{}), ("com.example.b",dict(gbe="0")),
                                ("com.example.a",dict(gbe="1",ddrMin="350000000",topMax="85.00"))]:
            result = self.cmd("preview",scope,text.encode().hex())
            self.assertEqual(result["values"],expected)
        self.cmd("preview","com.example.a",(text+"\n"+text).encode().hex(),fail=True)
        self.cmd("merge","com.example.a","gbe:1,ddrMin:350000000,topMax:85.00","0")
        self.assertEqual(self.now("sys/kernel/gbe/gbe_enable"),"0")
        self.cmd("sync","performance","com.example.a","rule")
        self.assertEqual(self.now("sys/kernel/gbe/gbe_enable"),"1")
        self.assertEqual(self.now(DDR+"/min_freq"),"350000000")
        self.cmd("sync","balanced","com.example.b","rule")
        self.assertEqual(self.now("sys/kernel/gbe/gbe_enable"),"0")
        self.assertEqual(self.now(DDR+"/min_freq"),"219000000")

    def test_uclamp_integer_and_decimal_readback(self):
        path = "dev/cpuctl/top-app/cpu.uclamp.max"
        self.write("topMax","85.00")
        for value in ["85", "85.0", "85.00"]:
            put(self.root,path,value)
            self.assertNotIn("topMax",self.cmd("status")["paused"])
        self.write("topMax","auto")
        self.assertEqual(self.now(path),"max")
        put(self.root,path,"90.50")
        self.write("topMax","80.00")
        self.cmd("reset")
        self.assertEqual(self.now(path),"90.50")
        put(self.root,path,"100.9")
        self.write("topMax","80.00",fail=True)

    def test_profile_cluster_order_and_masks(self):
        text = '[CPU]\nMIN_FREQS="400000 800000 1000000"\nUP_RATE_LIMIT_US=500\n[VM]\nMGLRU=3'
        result = self.cmd("preview","global",text.encode().hex())
        self.assertEqual(result["skipped"],0)
        self.assertEqual(result["values"],dict(cpu0Min="400000",cpu4Min="800000",cpu7Min="1000000",
                                               cpu0Up="500",cpu4Up="500",cpu7Up="500",mglru="0x0003"))
        bad = '[VM]\nMGLRU=5\n[CPU]\nMIN_FREQS="10000000 100000 0"\n[GBE]\nSWAPPINESS=60'
        self.assertEqual(self.cmd("preview","global",bad.encode().hex()),dict(skipped=5,values={}))

    def test_catalog_roundtrip(self):
        status=self.cmd("status")
        self.assertEqual(status["revision"],0)
        entries = self.run_engine("preset-map")
        self.assertEqual(len(entries),len({(s,k) for s,k,_ in entries}))
        self.assertTrue({v for _,_,v in entries}.issubset({c["id"] for c in status["controls"]}))
        self.assertGreaterEqual(len(status["controls"]),50)
        self.assertEqual(len({c["id"] for c in status["controls"]}),len(status["controls"]))
        checked=[]
        for c in status["controls"]:
            if c["id"] in ("magtAverage","magtMax"):
                self.assertEqual(c["choices"],[])
                continue
            self.assertTrue(c["choices"],c["id"])
            target=next((v for v in c["choices"] if v!=c["value"]),None)
            self.assertIsNotNone(target,c)
            val=self.write(c["id"],target)
            self.assertIn(c["id"],val["owned"])
            self.assertEqual(next(k["value"] for k in val["controls"] if k["id"]==c["id"]),target)
            auto=self.write(c["id"],"auto")
            self.assertEqual(next(k["value"] for k in auto["controls"] if k["id"]==c["id"]),c["value"])
            checked.append(c["id"])
        self.assertEqual(len(checked),len(status["controls"])-2)
        self.assertLessEqual(len(self.cmd("status")["backups"]),5)
        print("Studio verified write + readback + restore:",len(checked),"/",len(status["controls"]),"including two read-only entries")
    def test_scope_transition_and_heat(self):
        path="sys/kernel/gbe/gbe_enable"
        self.write("gbe","1","performance")
        self.assertEqual(self.now(path),"0")
        self.cmd("sync","performance","-","none")
        self.assertEqual(self.now(path),"1")
        self.write("gbe","0","com.example.game")
        self.cmd("sync","performance","com.example.game","rule")
        self.assertEqual(self.now(path),"0")
        self.cmd("sync","performance","-","none")
        self.assertEqual(self.now(path),"1")
        self.cmd("sync","performance","-","thermal")
        self.assertEqual(self.now(path),"0")
        self.cmd("sync","performance","-","none")
        self.assertEqual(self.now(path),"1")
        self.cmd("reset")
        self.assertEqual(self.now(path),"0")
    def test_refuse_paths_and_invalid_values(self):
        for key,value in [("../../other","1"),("swap","0;id"),("mglru","1"),("battery","99999"),
                          ("cpu0Min","2000000"),("cpu0Gov","userspace"),("currentLimit","3500000"),
                          ("swap","3"),("chargeEnd","95"),("gbe","echo"),("fpsgo","-1")]:
            self.write(key,value,fail=True)
        self.write("chargeEnd","80","balanced",fail=True)
        self.cmd("timing","1","0",fail=True)
        self.cmd("set","com.bad/app","gbe","1","0",fail=True)
    def test_no_device_path_injection(self):
        self.env["SYSROOT"]="/"
        self.assertIn("fixture",self.cmd("status",fail=True))
        self.env["SYSROOT"]=str(self.root)
        (self.root/"fixture-only").unlink()
        self.assertIn("fixture",self.cmd("status",fail=True))
    def test_unsupported_stays_unavailable(self):
        file=self.root/BAT/"charge_control_end_threshold"
        file.write_text("12\n")
        self.write("chargeEnd","80",fail=True)
        self.assertEqual(file.read_text(),"12\n")
        file.unlink()
        file.symlink_to(self.root/"proc/sys/vm/swappiness")
        self.write("chargeEnd","75",fail=True)
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"80")
        file.unlink()
        self.write("chargeEnd","80",fail=True)
    def test_apply_and_revision(self):
        first=self.write("swap","60")
        self.assertEqual(first["revision"],1)
        self.assertEqual(first["profiles"],{"global":{"swap":"60"}})
        self.assertIn("revision",self.cmd("set","global","swap","5","0",fail=True))
        self.assertEqual((self.state/"studio.json").stat().st_mode&0o777,0o600)
        self.assertFalse((self.state/"studio.pending").exists())
        self.cmd("timing","1500","250")
        self.assertEqual(self.cmd("status")["debounce"],250)
        self.cmd("clear","global")
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"80")
    def test_external_write_preserved(self):
        self.write("swap","60")
        put(self.root,"proc/sys/vm/swappiness",30)
        self.assertIn("swap",self.cmd("status")["paused"])
        self.cmd("reset")
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"30")
    def test_backup_undo_delete(self):
        second=self.write("swap","60")
        old=second["backups"][0]["stamp"]
        self.cmd("save")
        self.write("swap","20")
        self.cmd("restore",old)
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"80")
        self.cmd("delete",old)
        self.cmd("restore",old,fail=True)
        self.cmd("delete",old,fail=True)
    def test_incomplete_write_recovery(self):
        put(self.state,"studio.pending",json.dumps({"revision":1,"boot":"babe-0001",
            "steps":[{"key":"swap","before":"30","after":"80"}]}))
        self.cmd("timing","1000","500")
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"30")
    def test_reset_keeps_backups_but_uninstall_clears_them(self):
        self.write("swap","60")
        self.cmd("reset")
        before=self.cmd("status")
        self.assertTrue(before["backups"])
        self.assertEqual(before["profiles"],{})
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"80")
        self.cmd("uninstall")
        self.assertFalse((self.state/"studio.json").exists())

    def test_reset_cross_boot(self):
        self.write("swap","60")
        put(self.root,"proc/sys/kernel/random/boot_id","babe-0002")
        self.cmd("reset")
        self.assertEqual(self.now("proc/sys/vm/swappiness"),"60")
    def test_conflicts(self):
        for key in ["perfmtk","uperf","asoul_affinity_opt","unity_affinity_opt","HOS3_13T_Tweaks","femii-kernel-optimizer","thermal_engine_disabler_only"]:
            p=self.root/"data/adb/modules"/key
            p.mkdir(parents=True)
            self.assertIn("blocked",self.cmd("save",fail=True))
            (p/"disable").touch()
        self.cmd("save")
    def test_bad_state_fails_closed(self):
        put(self.state,"studio.json",'{ "broken": 1 }')
        self.assertIn("invalid",self.cmd("status",fail=True))

class Compatibility(unittest.TestCase):
    setUp=Control.setUp
    call=Control.call
    write=Control.write

    def test_reject_ambiguous_resume(self):
        for case in ["HAL Ready: false\nThermal Status: 0","Thermal Status: 0\nThermal Status: 3",
                     "Thermal Status: 3\nCurrent temperatures from HAL:\n"+"Temperature{mStatus=0}\n"*4,
                     "Thermal Status: 0\nCurrent temperatures from HAL:\nTemperature{mStatus=3}"]:
            self.write("bin/dumpsys","#!/bin/sh\ncat <<'EOF'\n"+case+"\nEOF")
            flag=self.write("state/display_pending","144")
            self.write("state/config","stock 144 0 0 0 0 0 - 8 auto 0 - 0")
            self.write("state/effective","stock:144")
            self.write("thermal_limit_refresh_rate","0")
            self.call("tick")
            self.assertEqual(flag.read_text().strip(),"144")
    def test_preserve_external_writer(self):
        miui=self.write('miui_refresh_rate','120')
        self.call('apply','balanced','144','0','0','0','0','1','-','-','0')
        self.assertEqual(miui.read_text().strip(),"144")
        self.assertEqual(self.conn.read_text().strip(),"bbr")
        miui.write_text("90\n")
        self.conn.write_text("reno\n")
        self.maximum.write_text("1200000\n")
        self.call("reset")
        self.assertEqual(miui.read_text().strip(),"90")
        self.assertEqual(self.conn.read_text().strip(),"reno")
        self.assertEqual(self.maximum.read_text().strip(),"1200000")
    def test_monitor_integration(self):
        populate(self.root)
        self.env["SYSROOT"]=str(self.root)
        subprocess.run([BIN,"studio","set","performance","gbe","1","0"],check=True,capture_output=True,env=self.env)
        self.call("apply","stock","stock","0","0","0","0","1","-","com.example.game:performance:120","0")
        target=self.root/"sys/kernel/gbe/gbe_enable"
        self.assertEqual(target.read_text().strip(),"1")
        self.write("bin/dumpsys","#!/bin/sh\necho topResumedActivity=com.example.other/.Main")
        self.call("tick")
        self.assertEqual(target.read_text().strip(),"0")

if __name__=="__main__":
    unittest.main(module=__name__,defaultTest=["Studio","Compatibility"])
