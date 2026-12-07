"""Create the 'Photo Atlas' desktop shortcut (Windows). Double-clicking it starts the app with no console."""
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ICON = Path(__file__).resolve().parent / "web" / "icon.ico"

# Values are passed through the environment, so spaces and commas in paths need no quoting.
_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
$dir = $env:PA_DIR
if (-not $dir) { $dir = [Environment]::GetFolderPath('Desktop') }
$path = Join-Path $dir 'Photo Atlas.lnk'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
$s.TargetPath = $env:PA_TARGET
$s.Arguments = '-m photoatlas'
$s.WorkingDirectory = $env:PA_ROOT
$s.IconLocation = $env:PA_ICON + ',0'    # explicit index: a comma in the folder name must not cut the path
$s.Description = 'Photo Atlas'
$s.Save()
Write-Output $path
"""


def windowless_python() -> str:
    """pythonw.exe (no console window) next to the running Python, else on PATH, else python itself."""
    beside = Path(sys.executable).with_name("pythonw.exe")
    if beside.exists():
        return str(beside)
    return shutil.which("pythonw") or sys.executable


def create(folder: str | None = None) -> str:
    if os.name != "nt":
        raise RuntimeError("The desktop shortcut is for Windows.")
    env = dict(os.environ, PA_DIR=folder or "", PA_TARGET=windowless_python(), PA_ROOT=str(ROOT), PA_ICON=str(ICON))
    done = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", _SCRIPT],
                          env=env, capture_output=True, text=True)
    if done.returncode != 0:
        raise RuntimeError("The shortcut could not be created: " + done.stderr.strip())
    return done.stdout.strip()
