"""Read the photos on an Android phone (or a camera) plugged in with its cable. Read-only: nothing on the
device is changed.

Windows gives such a device no drive letter: it shows it under "This PC" as a portable device, once the
phone is unlocked and set to "File transfer". Python's standard library cannot read those, so this goes
through Windows' own shell, the way File Explorer does, by a small PowerShell helper (portable.ps1, in
this folder) that stays running for one import and answers one command at a time. No extra package.

Taken: everything in the DCIM folder (the camera's place) of the phone's memory and of its memory card.
Not taken: pictures other apps keep elsewhere (chat apps, screenshots on some phones, downloads).
Apple devices are left to iphone.py, which reads the original files.

Tried with a stand-in for the helper, and with the real helper against a made-up folder standing in for
"This PC". Not yet run against a real phone.
"""
import datetime as dt
import json
import logging
import os
import queue
import shutil
import subprocess
import threading
from pathlib import Path

from .importer import TEMP_PREFIX, ImportProblem, Item

log = logging.getLogger("photoatlas.portable")
SCRIPT = Path(__file__).with_name("portable.ps1")
SCRATCH = TEMP_PREFIX + "mtp-"             # one empty folder per file in <archive>/_incoming; the app's own
HELP = ("Plug the phone in with its cable, unlock it, and choose File transfer (not Charging only) "
        "in the USB message on the phone.")
QUIET = 300                                # seconds without a word from the helper while it lists: it hangs
SLOWEST = 300_000                          # bytes a second: a file gets at least this long to arrive


class NoDevice(ImportProblem):
    """No phone or camera is connected (as opposed to one that cannot be read)."""


def available() -> bool:
    """Can this PC read a phone through Windows at all?"""
    return os.name == "nt" and SCRIPT.is_file() and shutil.which("powershell") is not None


class Helper:
    """The PowerShell helper: one process, one command at a time, JSON lines both ways."""

    def __init__(self, root: str = ""):
        env = dict(os.environ, PA_PORTABLE_SCRIPT=str(SCRIPT))
        env.pop("PA_PORTABLE_ROOT", None)
        if root:                                           # tests only: a folder that stands in for "This PC"
            env["PA_PORTABLE_ROOT"] = root
        # the script is read as text and run: no script file is "executed", so no execution policy is touched
        boot = "& ([scriptblock]::Create([IO.File]::ReadAllText($env:PA_PORTABLE_SCRIPT)))"
        self._proc = subprocess.Popen(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", boot], env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="ascii",
            errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self._lines = queue.Queue()
        threading.Thread(target=self._read, name="portable-helper", daemon=True).start()

    def _read(self):
        try:
            for line in self._proc.stdout:
                self._lines.put(line)
        except (OSError, ValueError):
            pass
        self._lines.put(None)                              # the helper has gone

    def ask(self, command: dict, quiet: float, cancel=None):
        """Send one command and give its answers one by one; the last one has "ok". Raises OSError when
        the helper has gone or says nothing for `quiet` seconds, scanner.Cancelled when stopped."""
        from .scanner import Cancelled
        try:
            self._proc.stdin.write(json.dumps(command) + "\n")
            self._proc.stdin.flush()
        except (OSError, ValueError) as e:
            raise OSError("the reader for the phone has stopped") from e
        waited = 0.0
        while True:
            if cancel is not None and cancel.is_set():
                self.close()
                raise Cancelled
            try:
                line = self._lines.get(timeout=0.25)
            except queue.Empty:
                waited += 0.25
                if waited >= quiet:
                    self.close()
                    raise OSError("the phone did not answer")
                continue
            waited = 0.0
            if line is None:
                raise OSError("the reader for the phone has stopped")
            line = line.strip()
            if not line.startswith("{"):
                continue                                   # not ours (a stray line of PowerShell's)
            try:
                answer = json.loads(line)
            except ValueError:
                continue
            yield answer
            if "ok" in answer:
                return

    def close(self) -> None:
        proc = self._proc
        if proc.poll() is None:
            try:
                proc.stdin.write('{"do":"quit"}\n')
                proc.stdin.flush()
                proc.wait(2)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                pass
        if proc.poll() is None:
            proc.kill()
        for pipe in (proc.stdin, proc.stdout):
            try:
                pipe.close()
            except (OSError, ValueError):
                pass


def _epoch(text: str) -> int:
    """'2024-05-06T12:30:00' (the PC's local time) -> seconds; 0 when there is no usable date."""
    try:
        return int(dt.datetime.fromisoformat(text).timestamp())
    except (TypeError, ValueError, OverflowError, OSError):
        return 0


class PortableSource:
    """The camera folder of an Android phone (or a camera) on its cable, as a source for the import."""
    kind, fallback = "android", "android"

    def __init__(self, helper=None):
        self._make = helper or Helper                      # replaced in tests by a stand-in
        self._helper = None
        self._device = None                                # the helper's number for the device
        self._cancel = None
        self.origin = "Android phone"

    def _last(self, command: dict, quiet: float = 60) -> dict:
        """The final answer to a command that has only one."""
        answer = {}
        for answer in self._helper.ask(command, quiet):
            pass
        if not answer.get("ok"):
            raise OSError(answer.get("error") or "the phone could not be read")
        return answer

    def check(self, archive: str) -> None:
        """Find the phone. Called before a run is started, so a missing phone is said at once."""
        if self._device is not None:
            return
        if os.name != "nt":
            raise ImportProblem("Reading a phone over its cable needs Windows.")
        try:
            if self._helper is None:
                self._helper = self._make()
            found = self._last({"do": "devices"})["devices"]
        except (OSError, KeyError) as e:
            self.close()
            log.warning("portable devices cannot be listed: %s", e)
            raise ImportProblem("Windows could not look for the phone. Unplug it, plug it in again and try once more. "
                                "If that does not help, copy the photos off the phone with Windows and use "
                                "From a folder.") from e
        ready = [d for d in found if d.get("photos")]
        if len(ready) == 1:
            self._device, self.origin = ready[0]["n"], str(ready[0]["name"]) or "Android phone"
            return
        self.close()
        if len(ready) > 1:
            names = ", ".join(str(d["name"]) for d in ready)
            raise ImportProblem(f"More than one phone or camera with photos is connected ({names}). "
                                "Unplug all but the one to back up.")
        if found:                                          # it is there, but shows no photos
            name = str(found[0]["name"])
            if not any(d.get("storages") for d in found):
                raise ImportProblem(f"{name} is connected, but it does not show its photos. Unlock the phone and "
                                    "choose File transfer in the USB message on it, then try again.")
            raise ImportProblem(f"{name} is connected, but no camera folder (DCIM) was found on it.")
        raise NoDevice("No Android phone was found. " + HELP)

    def open(self) -> None:
        self.check("")

    def close(self) -> None:
        if self._helper is not None:
            try:
                self._helper.close()
            except Exception as e:
                log.debug("closing the phone reader: %s", e)
        self._helper = self._device = None

    def items(self, cancel):
        self._cancel = cancel
        for answer in self._helper.ask({"do": "list", "d": self._device}, QUIET, cancel):
            if "f" in answer:
                n, path, name, size, modified = answer["f"]
                known = isinstance(size, int) and size > 0
                yield Item(key=f"android|{self.origin}|{path}|{size if known else '?'}|{modified}", name=str(name),
                           size=size if known else 0, mtime=_epoch(modified),
                           group=f"{self.origin}|{path}".rsplit(".", 1)[0].lower(), ref=(n, known))
            elif not answer.get("ok"):
                raise ImportProblem(f"{self.origin} could not be read ({answer.get('error') or 'no reason given'}). "
                                    "Unlock the phone, check the cable and start again.")

    def fetch(self, item: Item, dest) -> None:
        """Have Windows copy one file into an empty folder of its own, then give it the name asked for."""
        dest = Path(dest)
        n, known = item.ref
        scratch = dest.parent / f"{SCRATCH}{os.getpid()}-{n}"
        if scratch.exists():
            shutil.rmtree(scratch, ignore_errors=True)     # left by a run that was cut off; the app's own
        scratch.mkdir()
        try:
            wait = 60 + item.size // SLOWEST
            done = self._last({"do": "fetch", "n": n, "to": str(scratch), "size": item.size if known else 0,
                               "wait": wait}, wait + 20)
            got = scratch / str(done["file"])
            if not known:                                  # the device did not say how big the file is
                item.size = got.stat().st_size
            os.replace(got, dest)
            if item.mtime:
                os.utime(dest, (item.mtime, item.mtime))
        finally:
            shutil.rmtree(scratch, ignore_errors=True)


def find(make=None) -> str:
    """The name of the one phone that can be backed up now; '' when none is connected.
    Raises ImportProblem when one is there but cannot be read, or when there are several."""
    source = PortableSource(make)
    try:
        source.check("")
        return source.origin
    except NoDevice:
        return ""
    finally:
        source.close()
