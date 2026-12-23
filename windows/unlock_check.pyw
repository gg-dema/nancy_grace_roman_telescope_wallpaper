"""Windows counterpart of hidamari-watch.sh, run by a scheduled task at every unlock.

The desktop sometimes leaves a wallpaper window frozen after unlocking. Give it
time to resume by itself, then ask the server whether a page stopped drawing,
and if so restart Lively Wallpaper, which restores the wallpaper at start.
Standard library only; .pyw so pythonw runs it without a console window.
"""
import argparse
import json
import logging
import subprocess
import time
import urllib.request

NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW
DETACHED = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP


def lively_running():
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq Lively.exe", "/FO", "CSV", "/NH"],
                         capture_output=True, text=True, creationflags=NO_WINDOW).stdout
    return "Lively.exe" in out


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--server", default="http://127.0.0.1:8765")
    ap.add_argument("--lively", required=True, help="path of Lively.exe")
    ap.add_argument("--delay", type=float, default=15, help="seconds to wait after unlocking")
    ap.add_argument("--log")
    a = ap.parse_args()
    logging.basicConfig(filename=a.log, level=logging.INFO, encoding="utf-8",
                        format="%(asctime)s %(levelname)s %(message)s")
    time.sleep(a.delay)  # time to resume by itself
    try:
        with urllib.request.urlopen(a.server + "/api/stalled", timeout=5) as r:
            stalled = json.load(r)
    except Exception as e:
        logging.warning("server did not answer: %s", e)
        return
    if not stalled:
        logging.info("unlocked: all screens drawing")
        return
    if not lively_running():
        logging.info("unlocked: a screen is frozen, but Lively is not running")
        return
    logging.info("a screen is frozen after unlocking: restarting Lively")
    subprocess.run([a.lively, "app", "--shutdown", "true"], timeout=30, creationflags=NO_WINDOW)
    for _ in range(30):
        if not lively_running():
            break
        time.sleep(1)
    subprocess.Popen([a.lively], creationflags=DETACHED, close_fds=True)


if __name__ == "__main__":
    main()
