"""The backup reminder: off unless the user switches it on in Settings.

Switching it on adds one Windows scheduled task for the current user (no administrator rights),
which once a day runs `pythonw -m photoatlas --remind`. That shows a message when the last iPhone
backup is older than the number of days chosen in Settings, at most once every few days, and offers
to open the app. Switching it off removes the task. Nothing else on the PC is changed.
"""
import datetime as dt
import json
import logging
import os
import subprocess
from pathlib import Path

from . import catalog, health, settings, shortcut

log = logging.getLogger("photoatlas.reminder")
TASK = "Photo Atlas reminder"
EVERY = 3                                  # days between two reminders

# Values are passed through the environment, so spaces and commas in paths need no quoting.
_INSTALL = r"""
$ErrorActionPreference = 'Stop'
$arg = '-m photoatlas --remind'
if ($env:PA_DATA) { $arg = $arg + ' --data "' + $env:PA_DATA + '"' }
$action = New-ScheduledTaskAction -Execute $env:PA_TARGET -Argument $arg -WorkingDirectory $env:PA_ROOT
$trigger = New-ScheduledTaskTrigger -Daily -At '19:00'
$options = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $env:PA_TASK -Action $action -Trigger $trigger -Settings $options `
    -Description 'Reminds you when the phone has not been backed up for a while.' -Force | Out-Null
"""
_REMOVE = r"""
$ErrorActionPreference = 'Stop'
if (Get-ScheduledTask -TaskName $env:PA_TASK -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $env:PA_TASK -Confirm:$false
}
"""


def _powershell(script: str, env: dict) -> str:
    """Run one script. -> '' when it worked, otherwise what went wrong."""
    try:
        done = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
                              env=dict(os.environ, **env), capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as e:
        return str(e)
    return "" if done.returncode == 0 else (done.stderr.strip().splitlines() or ["unknown error"])[0]


def schedule(on: bool, run=_powershell) -> str:
    """Add or remove the daily task. -> '' when it worked, otherwise a sentence for the Settings page."""
    if os.name != "nt":
        return "The reminder needs Windows."
    data = os.environ.get("PHOTOATLAS_DATA", "")           # a data folder chosen with --data must be passed on
    env = {"PA_TASK": TASK, "PA_TARGET": shortcut.windowless_python(), "PA_ROOT": str(shortcut.ROOT), "PA_DATA": data}
    problem = run(_INSTALL if on else _REMOVE, env)
    if problem:
        log.warning("reminder task: %s", problem)
        return ("The reminder could not be switched on" if on else "The reminder could not be switched off") \
            + f" ({problem})."
    return ""


def due(data: Path, now: dt.datetime | None = None) -> str | None:
    """The sentence to show now, or None: the reminder is off, the backup is recent, or it nagged lately."""
    now = now or dt.datetime.now()
    cfg = settings.load(data)
    if not cfg["remind"] or not cfg["archive"]:
        return None
    try:
        last = dt.datetime.fromisoformat(json.loads((data / "reminder.json").read_text(encoding="utf-8"))["last"])
        if (now - last).days < EVERY:
            return None
    except (OSError, ValueError, KeyError, TypeError):
        pass
    con = catalog.connect(data / "catalog.sqlite")
    try:
        return health.overdue(health.facts(con, now), cfg["remind_days"], now)
    finally:
        con.close()


def _ask(text: str) -> bool:
    """A plain Windows message with Yes and No. True for Yes."""
    import ctypes
    yes_no, information, foreground, yes = 0x4, 0x40, 0x10000, 6
    return ctypes.windll.user32.MessageBoxW(0, text, "Photo Atlas", yes_no | information | foreground) == yes


def _open_app() -> None:
    args = [shortcut.windowless_python(), "-m", "photoatlas"]
    if os.environ.get("PHOTOATLAS_DATA"):
        args += ["--data", os.environ["PHOTOATLAS_DATA"]]
    subprocess.Popen(args, cwd=str(shortcut.ROOT))


def run(data: Path, ask=_ask, open_app=_open_app, now: dt.datetime | None = None) -> bool:
    """What the daily task does. True when a reminder was shown."""
    now = now or dt.datetime.now()
    text = due(data, now)
    if not text:
        return False
    (data / "reminder.json").write_text(json.dumps({"last": now.isoformat(timespec="seconds")}), encoding="utf-8")
    if ask(text + "\n\nOpen Photo Atlas now?"):
        open_app()
    return True
