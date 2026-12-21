"""Build an Android filesystem fixture for the packaged bridge. Host execution only."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import tempfile
from studio import BIN, ROOT, populate, put


def install(root, *, guest=False):
    populate(root)
    mod=root/"data/adb/modules/kyroo_13t"
    shutil.copytree(ROOT/"module",mod,ignore=shutil.ignore_patterns("bin","webroot"))
    (mod/"bin").mkdir()
    if not guest:
        shutil.copy2(BIN,mod/"bin/kyro")
    script=mod/"kyroo.sh"
    original=script.read_text()
    # Replace only absolute Android paths and hardware identity checks for the test host.
    for before,after in [
        ("export PATH=/system/bin:/system/xbin:/vendor/bin",'export PATH="$SYSROOT/bin:/bin:/usr/bin"'),
        ("unset LITTLE_CPUS KYRO_FOREGROUND SYSROOT","unset LITTLE_CPUS KYRO_FOREGROUND"),
        ("BB=/data/adb/ksu/bin/busybox",'BB="$SYSROOT/bin/busybox"'),
        ("MODULES=/data/adb/modules",'MODULES="$SYSROOT/data/adb/modules"'),
        ("STATE=/data/adb/kyroo_13t",'STATE="$SYSROOT/state"'),
        ("SYSROOT=''","[ -f \"$SYSROOT/fixture-only\" ] || exit 1"),
        ('[ "$(id -u)" = 0 ] && [ "$(getprop ro.product.device)" = aristotle ]','[ -f "$SYSROOT/fixture-only" ]'),
    ]:
        assert before in original,before
        original=original.replace(before,after)
    script.write_text(original)
    for n,data in {
       "busybox":'exec "$@"',
       "timeout":'shift; exec "$@"',
       "settings":"""case "$2:$3" in
system:thermal_limit_refresh_rate|secure:miui_refresh_rate|system:peak_refresh_rate|system:min_refresh_rate) ;;
*) exit 2 ;;
esac
case "$1" in
get) cat "$SYSROOT/$3" 2>/dev/null || echo null ;;
put) echo "$4" > "$SYSROOT/$3" ;;
delete) rm -f "$SYSROOT/$3" ;;
*) exit 2 ;;
esac""",
       "dumpsys":"""case "$1" in
display) cat "$SYSROOT/fixtures/panel" ;;
thermalservice) cat "$SYSROOT/fixtures/thermal" ;;
SurfaceFlinger) cat "$SYSROOT/fixtures/surface" ;;
activity) cat "$SYSROOT/fixtures/top" ;;
power) echo "mWakefulness=Awake" ;;
*) exit 1 ;;
esac""",
       "pm":"echo 'package:com.example.arcade'",
       "cmd":"""case "$1:$2" in
activity:get-current-user) echo 0 ;;
game:list-modes) echo "$3 current mode: $(cat "$SYSROOT/game"), available game modes: [standard,performance,custom]" ;;
game:mode) echo "$5" > "$SYSROOT/game" ;;
notification:post) exit 0 ;;
*) exit 1 ;;
esac""",
    }.items():
        put(root,"bin/"+n,"#!/bin/sh\n"+data).chmod(0o700)
    put(root,"bin/flock","#!"+sys.executable+"\n"+"""import fcntl,sys
try:
    fcntl.flock(int(sys.argv[-1]),fcntl.LOCK_EX | (fcntl.LOCK_NB if '-n' in sys.argv else 0))
except BlockingIOError:
    sys.exit(1)
""").chmod(0o700)
    for path,val in {
        "fixtures/panel":'DisplayDeviceInfo{"Built-in Screen": x, modeId 3, supportedModes [{id=1,fps=60.0},{id=2,fps=90.0},{id=3,fps=120.0},{id=4,fps=144.0}]}',
        "fixtures/thermal":"Thermal Status: 0\nHAL Ready: true\nIsStatusOverride: false\nCurrent temperatures from HAL:\n Temperature{mValue=35.5, mType=3, mName=skin, mStatus=0}",
        "fixtures/surface":"Display 4\n    connectionType=Internal\n    activeMode={id=1, hwcId=0, vsyncRate=120.00 Hz, group=0}",
        "fixtures/top":"topResumedActivity=ActivityRecord{aa u0 com.example.arcade/.Play}",
        "miui_refresh_rate":"120", "game":"standard",
        "proc/sys/net/ipv4/tcp_congestion_control":"cubic",
        "proc/sys/net/ipv4/tcp_available_congestion_control":"reno cubic bbr",
        "proc/meminfo":"MemTotal: 11728120 kB\nMemAvailable: 4800000 kB\nSwapTotal: 8388604 kB\nSwapFree: 6388604 kB",
        "proc/swaps":"Filename Type Size Used Priority\n/dev/block/zram0 partition 8388604 2000000 -2",
        "proc/sys/vm/page-cluster":"3",
        "proc/pressure/memory":"some avg10=0.25 avg60=0.00 avg300=0.00 total=1\nfull avg10=0.05 avg60=0.00 avg300=0.00 total=1",
        "sys/block/zram0/mm_stat":"123456 11111 524288000 0 0",
        "sys/block/zram0/comp_algorithm":"[lz4] lz4k zstd",
        "sys/class/devfreq/13000000.mali/cur_freq":"538000000",
        "sys/class/devfreq/mtk-dvfsrc-devfreq/cur_freq":"3200000000",
        "sys/kernel/ged/hal/gpu_utilization":"38 0 62",
        "sys/devices/system/cpu/online":"0-7",
        "sys/class/power_supply/battery/temp":"354",
        "sys/class/power_supply/battery/status":"Charging",
        "sys/class/power_supply/battery/capacity":"75",
        "sys/class/power_supply/battery/current_now":"1200000",
        "sys/class/power_supply/battery/voltage_now":"4000000",
        "sys/class/power_supply/battery/cycle_count":"300",
        "sys/class/power_supply/bms/soh":"95",
        "sys/devices/platform/goodix_ts.0/switch_report_rate":"touch report rate::240HZ",
        "sys/devices/platform/goodix_ts.0/driver_info":"DriverVersion:v1.2.2",
        "sys/devices/platform/goodix_ts.0/chip_info":"patch_pid:9916R",
    }.items():
        put(root,path,val)
    for i,name in enumerate(("cpu0","gpu","skin")):
        for key,val in [("type",name),("temp",str(40000+1000*i)),("mode","enabled")]:
            put(root,f"sys/class/thermal/thermal_zone{i}/{key}",val)
    for idx,cpus,high in [(0,"0 1 2 3","2000000"),(4,"4 5 6","3000000"),(7,"7","3100000")]:
        path=f"sys/devices/system/cpu/cpufreq/policy{idx}/"
        for k,v in [("related_cpus",cpus),("cpuinfo_max_freq",high),("scaling_max_freq",high),
                    ("scaling_available_frequencies","400000 800000 1000000 1400000 1600000 2000000 "+high)]:
            put(root,path+k,v)
    for i in range(8):
        put(root,f"sys/devices/system/cpu/cpu{i}/cpufreq/scaling_cur_freq",1000000+i*100000)
    ticks(root,1)


def ticks(root,n):
    put(root,"proc/stat","\n".join(f"cpu{i} {(90-10*i)*n} 0 0 {(10+10*i)*n} 0 0 0 0" for i in range(8)))


def bridge(root,*args,error=False):
    result=subprocess.run(["/bin/sh",str(root/"data/adb/modules/kyroo_13t/kyroo.sh"),*args],
        env={"SYSROOT":str(root),"PATH":"/bin:/usr/bin"},capture_output=True,text=True,timeout=12)
    if error:
        assert result.returncode!=0,(result.stdout,result.stderr)
        return None
    if result.returncode:
        raise RuntimeError((args,result.returncode,result.stderr[:150]))
    return json.loads(result.stdout) if result.stdout.strip() else None


def check():
    with tempfile.TemporaryDirectory(prefix="kyro-app-",dir="/tmp") as temp:
        root=Path(temp)
        install(root)
        try:
            f=lambda *args:bridge(root,*args)
            f("boot")
            a=f("status")
            assert a["perf"]["hz"]==[60,90,120,144] and a["mem"]["tcp"]=="bbr",a
            first=f("pulse","brief","-")
            assert first["cpu"] and len(first["cpu"])==8,first
            assert first["usage"]==[None]*8
            ticks(root,2)
            b=f("pulse","full",",".join(f"{i}:{t}" for i,t,_ in first["cpu"]))
            assert b["usage"]==[90,80,70,60,50,40,30,20],b
            assert b["ramTotal"]==11728120 and b["zramUsed"]==2000000 and b["zramAlgo"]=="lz4"
            assert b["batteryWatts"]==4.8 and b["cpuTemp"]==40 and b["gpuTemp"]==41 and b["gpu"]==38,b
            assert b["ddrRaw"]==3200000000 and b["touchHz"]==240
            panel=f("panel","brief")
            assert panel["surfaceHz"]==120
            assert set(panel["data"])=={"time"} and abs(time.time()*1000-panel["data"]["time"])<10000
            assert f("sample","brief")["data"]["ramTotal"]==11728120
            assert f("generate")["customLimits"]["compatible"]
            assert f("packages")==["com.example.arcade"]
            assert f("modes","com.example.arcade")["current"]=="standard"
            assert f("game","com.example.arcade","performance")["current"]=="performance"
            cfg=f("apply","balanced","144","0","0","0","0","1","-","com.example.arcade:performance:120","0")
            assert cfg["config"]["profile"]=="balanced"
            assert (root/"state/effective").read_text().strip()=="performance:120"
            assert f("studio","set","global","swap","60","0")["profiles"]["global"]["swap"]=="60"
            assert f("toggle","guard","1")["config"]["guard"]==1
            assert f("studio","status")["revision"]>=1
            item=f("save","1")[0]
            f("delete","1",str(item["time"]))
            bridge(root,"studio","set","global","../../bad","1","0",error=True)
            bridge(root,"import","xx",error=True)
            bridge(root,"pulse","full","bad",error=True)
            assert len(f("import","com.test.game=balanced".encode().hex())["entries"])==1
            f("reset")
            assert (root/"proc/sys/vm/swappiness").read_text().strip()=="80"
            assert (root/"proc/sys/net/ipv4/tcp_congestion_control").read_text().strip()=="cubic"
            assert (root/"miui_refresh_rate").read_text().strip()=="120", (root/"miui_refresh_rate").read_text()
            f("uninstall")
            for _ in range(40):
                if not (root/"state/wake.sock").exists():break
                time.sleep(.1)
            assert not (root/"state/wake.sock").exists(),"watcher did not stop"
            assert not list(root.rglob("*.log"))
            print("Fixture bridge PASS: profile, watcher, Rust pulse, settings, TCP, restore, app modes, import, cleanup")
        finally:
            put(root,"data/adb/modules/kyroo_13t/disable","")

if __name__=="__main__":
    if len(sys.argv)==1:check()
    elif len(sys.argv)==2 and sys.argv[1]=="fixture":
        root=Path(tempfile.mkdtemp(prefix="kyro-ui-",dir="/tmp"))
        install(root)
        print(root)
    else:raise SystemExit(2)
