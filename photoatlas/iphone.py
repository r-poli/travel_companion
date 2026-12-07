"""Read the photos on an iPhone plugged in with its cable. Read-only: nothing on the phone is changed.

Uses the pymobiledevice3 package (pinned in requirements.txt; its functions are asynchronous and
changed between versions) and, on Windows, the driver that comes with the free "Apple Devices" app.
The phone must be unlocked and "Trust this computer" accepted.

Checked against the source of pymobiledevice3 11.69.1: create_using_usbmux() and every AfcService
call are coroutines; stat() gives st_size, st_ifmt and st_mtime (a datetime); pull() writes one file
and sets its modified time. Not yet run against a real phone.
"""
import asyncio
import datetime as dt
import importlib.util
import logging
import os
import sqlite3

from .importer import ImportProblem, Item

log = logging.getLogger("photoatlas.iphone")
PHOTO_ROOT = "/DCIM"
PHOTO_DB = "/PhotoData/Photos.sqlite"      # where the Photos app keeps its hearts (see favourites())
HELP = ("Plug the iPhone in with its cable, unlock it and tap Trust when it asks. "
        "On this PC the free Apple Devices app must be installed.")
REASONS = {                                # pymobiledevice3 error name -> what to tell the user
    "NoDeviceConnectedError": "No iPhone was found.",
    "DeviceNotFoundError": "No iPhone was found.",
    "ConnectionFailedToUsbmuxdError": "This PC has no iPhone driver yet.",
    "PasswordRequiredError": "The iPhone is locked.",
    "PairingDialogResponsePendingError": "The iPhone is waiting for you to tap Trust.",
    "UserDeniedPairingError": "Trust was refused on the iPhone. Unplug it, plug it in again and tap Trust.",
    "NotTrustedError": "The iPhone does not trust this PC yet.",
    "NotPairedError": "The iPhone does not trust this PC yet.",
}


def available() -> bool:
    """Is the package that talks to the iPhone installed?"""
    try:
        return importlib.util.find_spec("pymobiledevice3") is not None
    except (ImportError, ValueError):
        return False


async def _connect_usb():
    """-> (file service, lockdown client) for the first iPhone on the cable."""
    try:
        from pymobiledevice3.lockdown import create_using_usbmux
        from pymobiledevice3.services.afc import AfcService
    except ImportError as e:
        raise ImportProblem("The iPhone reader is not installed on this PC. Run Setup.bat again, "
                            "or copy the photos off the phone and use Import from a folder.") from e
    lockdown = await create_using_usbmux()
    afc = AfcService(lockdown)
    await afc.__aenter__()
    return afc, lockdown


class PhoneSource:
    """The iPhone's camera roll, as a source for the import."""
    kind, fallback, origin = "iphone", "iphone", "iPhone"

    def __init__(self, connect=None):
        self._connect = connect or _connect_usb             # replaced in tests by a stand-in phone
        self._loop = self._afc = self._lockdown = None

    def check(self, archive: str) -> None:
        pass

    def _wait(self, coro):
        return self._loop.run_until_complete(coro)

    def open(self) -> None:
        self._loop = asyncio.new_event_loop()
        try:
            self._afc, self._lockdown = self._wait(self._connect())
        except ImportProblem:
            self.close()
            raise
        except Exception as e:
            self.close()
            log.warning("iPhone not reachable: %s: %s", type(e).__name__, e)
            reason = REASONS.get(type(e).__name__, "The iPhone could not be read.")
            raise ImportProblem(f"{reason} {HELP}") from e

    def close(self) -> None:
        if self._loop is None:
            return
        for thing, method in ((self._afc, "aclose"), (self._lockdown, "close")):
            try:
                if thing is not None and hasattr(thing, method):
                    self._wait(getattr(thing, method)())
            except Exception as e:
                log.debug("closing the iPhone connection: %s", e)
        self._loop.close()
        self._loop = self._afc = self._lockdown = None

    def items(self, cancel):
        from .scanner import Cancelled
        afc = self._afc
        for folder in sorted(self._wait(afc.listdir(PHOTO_ROOT))):
            remote_dir = f"{PHOTO_ROOT}/{folder}"
            if folder.startswith(".") or not self._wait(afc.isdir(remote_dir)):
                continue
            for name in sorted(self._wait(afc.listdir(remote_dir))):
                if cancel.is_set():
                    raise Cancelled
                remote = f"{remote_dir}/{name}"
                try:
                    st = self._wait(afc.stat(remote))
                except Exception as e:
                    log.warning("cannot look at %s: %s", remote, e)
                    continue
                if st.get("st_ifmt") == "S_IFDIR" or name.startswith("."):
                    continue
                modified = st["st_mtime"]
                mtime = int(modified.timestamp()) if isinstance(modified, dt.datetime) else int(modified)
                yield Item(key=f"iphone|{remote}|{st['st_size']}|{mtime}", name=name, size=int(st["st_size"]),
                           mtime=mtime, group=remote.rsplit(".", 1)[0].lower(), ref=remote)

    def fetch(self, item: Item, dest) -> None:
        self._wait(self._afc.pull(item.ref, str(dest), progress_bar=False))
        os.utime(dest, (item.mtime, item.mtime))

    def favourites(self, workdir) -> set | None:
        """The photos that have a heart in the iPhone's Photos app, as lower-case paths such as
        /dcim/100apple/img_0001.heic; None when that cannot be found out.

        The heart is not stored in the photo file. It is in the phone's own photo database, which is
        copied into `workdir` (the caller removes it again) and only read. Apple does not document that
        database, so anything unexpected means "not known", never an error.
        Not yet run against a real phone."""
        local = os.path.join(str(workdir), "Photos.sqlite")
        try:
            self._wait(self._afc.pull(PHOTO_DB, local, progress_bar=False))
        except Exception as e:
            log.info("the iPhone's photo database could not be read: %s: %s", type(e).__name__, e)
            return None
        try:                                               # the newest changes wait in these two files
            for tail in ("-wal", "-shm"):
                self._wait(self._afc.pull(PHOTO_DB + tail, local + tail, progress_bar=False))
        except Exception:
            for tail in ("-wal", "-shm"):                  # both or neither
                if os.path.exists(local + tail):
                    os.remove(local + tail)
        return read_hearts(local)


def read_hearts(db) -> set | None:
    """Photos marked as Favourite in a copy of the iPhone's photo database -> lower-case paths, or None
    when the database does not look as expected (the table and column names are Apple's own)."""
    try:
        con = sqlite3.connect(str(db))
        try:
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
            table = next((t for t in ("ZASSET", "ZGENERICASSET") if t in tables), None)   # iOS 14 and later; before
            if table is None:
                return None
            columns = {r[1] for r in con.execute(f"PRAGMA table_info({table})")}
            if not {"ZFAVORITE", "ZDIRECTORY", "ZFILENAME"} <= columns:
                return None
            rows = con.execute(f"""SELECT ZDIRECTORY, ZFILENAME FROM {table}
                                   WHERE ZFAVORITE = 1 AND ZDIRECTORY IS NOT NULL AND ZFILENAME IS NOT NULL""").fetchall()
        finally:
            con.close()
    except sqlite3.Error as e:
        log.info("the iPhone's photo database could not be understood: %s", e)
        return None
    return {("/" + str(folder).strip("/") + "/" + str(name)).lower() for folder, name in rows}
