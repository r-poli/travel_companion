"""Start Photo Atlas: the desktop shortcut runs `pythonw -m photoatlas`.

Starts the local server, opens the app in its own window and stops again once the window is closed.
If the app is already running, it only opens another window.
"""
import argparse
import json
import logging
import logging.handlers
import os
import subprocess
import sys
import threading
import urllib.request
import webbrowser
from pathlib import Path

from . import APP_ID, __version__, settings, shortcut
from .server import App, make_server, watch_for_closed_window

log = logging.getLogger("photoatlas")


def setup_logging(data: Path) -> None:
    handlers = [logging.handlers.RotatingFileHandler(data / "photoatlas.log", maxBytes=1_000_000, backupCount=2,
                                                     encoding="utf-8")]
    if sys.stderr is not None:                             # None under pythonw (no console)
        handlers.append(logging.StreamHandler())
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s",
                        handlers=handlers)


def already_running(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=1.5) as r:
            return json.load(r).get("app") == APP_ID
    except Exception:
        return False


def open_window(url: str) -> None:
    """Open the app in its own window (Edge or Chrome 'app' mode); fall back to a normal browser tab."""
    roots = [os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")]
    for tail in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
        for root in roots:
            exe = Path(root) / tail if root else None
            if exe and exe.exists():
                try:
                    subprocess.Popen([str(exe), f"--app={url}", "--window-size=1240,900"])
                    return
                except OSError as e:
                    log.warning("could not start %s: %s", exe, e)
    webbrowser.open(url)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="photoatlas", description="Photo Atlas " + __version__)
    ap.add_argument("--no-window", action="store_true", help="start the server only and keep it running")
    ap.add_argument("--port", type=int, help="use this port instead of the one in Settings")
    ap.add_argument("--make-shortcut", action="store_true", help="create the desktop shortcut and exit")
    ap.add_argument("--shortcut-dir", help="folder for the shortcut (default: the Desktop)")
    ap.add_argument("--data", help="folder for settings, catalog, thumbnails and log (default: %%LOCALAPPDATA%%\\PhotoAtlas)")
    ap.add_argument("--remind", action="store_true",
                    help="show the backup reminder if one is due, and exit (run by the daily task)")
    args = ap.parse_args(argv)

    if args.data:
        os.environ["PHOTOATLAS_DATA"] = os.path.abspath(args.data)
    data = settings.data_dir()
    setup_logging(data)
    if args.make_shortcut:
        path = shortcut.create(args.shortcut_dir)
        print("Shortcut created:", path)
        return 0
    if args.remind:
        from . import reminder
        log.info("reminder shown" if reminder.run(data) else "no reminder due")
        return 0

    app = App(data)
    port = args.port or app.settings["port"]
    if already_running(port):
        log.info("already running on port %s, opening a window", port)
        if not args.no_window:
            open_window(f"http://127.0.0.1:{port}/")
        return 0
    try:
        server = make_server(app, port)
    except OSError as e:
        log.error("cannot start: %s", e)
        return 1
    url = f"http://127.0.0.1:{app.port}/"
    log.info("Photo Atlas %s on %s, data in %s", __version__, url, data)
    if not args.no_window:
        threading.Thread(target=watch_for_closed_window, args=(app, server), daemon=True).start()
        open_window(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        app.scan.cancel()
        app.thumbs.cancel()
        app.lookup.cancel()
        app.dups.cancel()
        app.exports.cancel()
        app.cancel_backup()
        app.scan.wait(10)
        app.thumbs.wait(10)
        app.imports.wait(30)                               # let the file being copied finish cleanly
        app.mirror.wait(30)
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
