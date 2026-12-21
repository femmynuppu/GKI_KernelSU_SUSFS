"""Print the synthetic Rust capability table for the offline WebUI tests."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import subprocess
from studio import BIN, populate

if __name__=="__main__":
    with TemporaryDirectory(prefix="kyro registry ") as temp:
        populate(Path(temp))
        data=json.loads(subprocess.check_output([BIN,"studio","status"],env={"SYSROOT":temp},timeout=5))
        fields=json.loads(subprocess.check_output([BIN,"preset-map"],env={"SYSROOT":temp},timeout=5))
        print(json.dumps({"controls":data["controls"],"fields":fields},separators=(",",":")))
