"""Host integration tests for the private Rust sampler and policy helpers."""
from pathlib import Path
import os
import subprocess
import tempfile
import time
import json
import unittest
from studio import BIN, populate, put

class Runtime(unittest.TestCase):
    def setUp(self):
        work=tempfile.TemporaryDirectory(prefix="kyro-",dir="/tmp")
        self.addCleanup(work.cleanup)
        self.base=Path(work.name)
        self.env=dict(SYSROOT=work.name,PATH="/bin:/usr/bin")
        populate(self.base)
        self.state=self.base/"state"
        self.app="com.test.game"
        put(self.state,"config","stock stock 0 0 0 0 1 - 8 auto 0 com.test.game:performance:120 0 0,0,0,0")
        put(self.base,"fixtures/top","topResumedActivity=ActivityRecord{abc u0 com.test.game/.Play}")
        put(self.base,"fixtures/layers","wallpaper\nSurfaceView[com.test.game/.Play](BLAST)#89")
    def call(self,*args,fail=False,stdin=""):
        result=subprocess.run([BIN,*args],env=self.env,input=stdin,capture_output=True,text=True,timeout=7)
        self.assertEqual(bool(result.returncode),fail,(args,result))
        return result.stderr.strip() if fail else result.stdout.strip()
    def invoke(self,*args):
        return json.loads(self.call(*args))
    def worker(self,*args):
        child=subprocess.Popen([BIN,*args],env=self.env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        def close():
            if child.poll() is None:child.terminate()
            child.wait(timeout=4)
            child.stderr.close()
        self.addCleanup(close)
        return child
    def frames(self,fps=60,stale=0):
        now=time.clock_gettime_ns(time.CLOCK_MONOTONIC)-20_000_000-stale
        data="6944444\n"+"".join(f"{n-3000} {n} {n+1000}\n" for n in
                    [now-i*(10**9//fps) for i in reversed(range(fps+1))])
        put(self.base,"fixtures/times",data)
    def test_stream_switch_and_expiry(self):
        put(self.base,"proc/stat","cpu0 50 0 0 50 0 0 0 0")
        put(self.base,"sys/class/thermal/thermal_zone0/type","cpu0")
        put(self.base,"sys/class/thermal/thermal_zone0/temp","41000")
        key="12345678901234"
        proc=subprocess.Popen([BIN,"stream",key,"brief"],env=self.env,stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL,text=True)
        try:
            def line():
                import select
                self.assertTrue(select.select([proc.stdout],[],[],4)[0])
                return json.loads(proc.stdout.readline())
            self.assertEqual(line()["temps"],[])
            put(self.base,"proc/stat","cpu0 75 0 0 125 0 0 0 0")
            self.assertTrue(self.invoke("lease",key,"full"))
            sample=line()
            self.assertEqual(sample["usage"],[25])
            self.assertEqual(sample["cpuTemp"],41)
            self.assertEqual(sample["temps"],[["cpu0",41]])
            self.assertTrue(self.invoke("lease",key,"brief"))
            self.assertEqual(line()["temps"],[])
            self.assertTrue(self.invoke("lease",key,"end"))
            self.assertEqual(proc.wait(timeout=3),0)
            self.assertFalse((self.state/f"view-{key}.sock").exists())
        finally:
            if proc.poll() is None:proc.terminate()
            proc.wait(timeout=2)
            proc.stdout.close()
        self.call("stream","../../secret","full",fail=True)
        self.call("lease",key,"invalid",fail=True)
        with subprocess.Popen([BIN,"stream",key,"brief"],env=self.env,stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL) as abandoned:
            self.assertEqual(abandoned.wait(timeout=16),0)
        self.assertFalse((self.state/f"view-{key}.sock").exists())

    def test_frame_filter(self):
        for fps in [30,60,90,120,144]:
            self.frames(fps)
            result=self.invoke("frames")
            self.assertEqual(result["fps"],fps)
            self.assertEqual(result["samples"],fps+1)
            self.assertLessEqual(len(result["deltas"]),24)
        self.frames(stale=2_000_000_000)
        self.assertIsNone(self.invoke("frames"))
        self.frames()
        put(self.base,"fixtures/layers","SurfaceView[com.test.gameX/.Play]\nSurfaceView[other.com.test.game/.Main]")
        self.assertIsNone(self.invoke("frames"))
        put(self.base,"fixtures/layers","SurfaceView[com.test.game/.One]\nSurfaceView[com.test.game/.Two]")
        self.assertIsNone(self.invoke("frames"))
    def test_private_session(self):
        self.assertIsNone(self.invoke("session","get"))
        self.assertIn("rule",self.call("session","record","unlisted.app",fail=True))
        child=self.worker("session","record",self.app)
        sock=self.state/"game.sock"
        for _ in range(40):
            if sock.exists():break
            time.sleep(.035)
        self.assertTrue(sock.is_socket())
        self.assertEqual(sock.stat().st_mode&0o777,0o600)
        self.assertIn("busy",self.call("session","record",self.app,fail=True))
        self.assertEqual(self.invoke("session","get")["phase"],"active")
        stop=time.monotonic()+4.25
        while time.monotonic()<stop:
            self.frames(60)
            time.sleep(.12)
        live=self.invoke("session","get")
        self.assertGreater(live["count"],0)
        self.assertEqual(live["fps"],60)
        ended=self.invoke("session","finish")
        self.assertEqual(ended["phase"],"ready")
        self.assertEqual(ended["fps"],60)
        self.assertIsNone(self.invoke("session","clear"))
        self.assertEqual(child.wait(timeout=3),0)
        self.assertFalse(sock.exists())
        self.assertEqual(sorted(p.name for p in self.state.iterdir()),["config","game.lock"])
    def test_no_other_surface(self):
        put(self.base,"fixtures/top","topResumedActivity=ActivityRecord{abc u0 com.other.app/.Play}")
        put(self.base,"fixtures/layers","SurfaceView[com.other.app/.Play]")
        child=self.worker("session","record",self.app)
        for _ in range(29):
            self.frames(90)
            time.sleep(.125)
        out=self.invoke("session","finish")
        self.assertEqual(out["count"],0)
        self.assertIsNone(out["fps"])
        self.assertIsNone(self.invoke("session","clear"))
        self.assertEqual(child.wait(timeout=3),0)
    def test_inputs(self):
        for report in ("Thermal Status: 0\nThermal Status: 3","foo","Thermal Status: 9",
                       "Thermal HAL Ready: false\nThermal Status: 0","Thermal Status: 0\nIsStatusOverride: true"):
            self.assertEqual(self.call("thermal",stdin=report),"unknown")
        for bad in (["watch","extra"],["notify","x"],["session","delete"],["frames","*"],["studio","eval","rm"]):
            self.call(*bad,fail=True)
    def test_watcher_singleton_event_and_exit(self):
        path="data/adb/modules/kyroo_13t/kyroo.sh"
        put(self.base,path,"""#!/bin/sh
        [ "$1" = tick ] || exit 2
        printf '%s\\n' "$2" >> "$SYSROOT/fixtures/calls"
        [ -e "$SYSROOT/fixtures/stop" ] && exit 3
        exit 0""")
        put(self.state,"watch.request","")
        self.call("studio","timing","2000","0")
        child=self.worker("watch")
        for _ in range(80):
            if (self.state/"wake.sock").is_socket():break
            time.sleep(.025)
        self.assertTrue((self.state/"wake.sock").is_socket())
        self.assertEqual(self.worker("watch").wait(timeout=3),0)
        self.assertIsNone(child.poll())
        self.call("notify")
        for _ in range(80):
            if (self.base/"fixtures/calls").exists():break
            time.sleep(.025)
        self.assertEqual((self.base/"fixtures/calls").read_text().splitlines()[0],self.app)
        put(self.base,"fixtures/stop","1")
        self.call("notify")
        time.sleep(.4)
        self.assertIsNone(child.poll(),"Handoff dropped an active request")
        (self.state/"watch.request").unlink()
        self.call("notify")
        self.assertEqual(child.wait(timeout=3),0)
        self.assertFalse((self.state/"wake.sock").exists())
    def test_app_import(self):
        content="DEFAULT_PROFILE=balanced\ncom.example.demo=powersave+;touch=game;fps=120;render_boost=1;unknown=1"
        preview=self.invoke("import",content.encode().hex())
        self.assertEqual(preview["skipped"],1)
        self.assertEqual(preview["entries"],[dict(package="com.example.demo",mode="eco",touch=True,hz="120",render=True,ignored=1)])
        self.call("import",(content+"\n"+content).encode().hex(),fail=True)
        self.call("import","aa"*4097,fail=True)
        source=Path(__file__).resolve().parents[2]/"references/study-20261221/extracted/p/app_profiles.conf"
        if source.exists():
            data=self.invoke("import",source.read_bytes().hex())
            self.assertEqual(len(data["entries"]),15)
            self.assertEqual(data["skipped"],3)
            self.assertEqual(sum(e["ignored"] for e in data["entries"]),19)
    def test_stale_lock(self):
        item=put(self.state,"game.lock","")
        item.unlink();item.symlink_to(self.base/"fixture-only")
        self.call("session","record",self.app,fail=True)
        self.assertFalse((self.state/"game.sock").exists())
    def test_sensor_stdout(self):
        result=self.invoke("brief","-")
        self.assertEqual(result["temps"],[])
        self.assertIn("usage",result)
        self.assertIn("batteryWatts",result)
        self.assertEqual(self.invoke("brief","invalid")["usage"],[None]*len(result["cpu"] or []))
    def test_estimate_requires_discharge_and_sensible_inputs(self):
        folder=self.base/"sys/class/power_supply/battery"
        put(folder,"status","Charging")
        put(folder,"charge_counter",2500000)
        put(folder,"charge_full",5000000)
        put(folder,"current_avg",-500000)
        self.assertIsNone(self.invoke("brief","-")["remainingMinutes"])
        put(folder,"status","Discharging")
        self.assertEqual(self.invoke("brief","-")["remainingMinutes"],300)
        put(folder,"time_to_empty_avg",7200)
        self.assertEqual(self.invoke("brief","-")["remainingMinutes"],120)
        put(folder,"time_to_empty_avg",-1)
        put(folder,"current_avg",0)
        self.assertIsNone(self.invoke("brief","-")["remainingMinutes"])

if __name__=="__main__":unittest.main()
