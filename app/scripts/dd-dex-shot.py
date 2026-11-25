"""DieDaily DEX gallery screenshot.

Mode A (default): inject demo death save + real SPIKED photos, screenshot both tabs
                  (clear tab shows injected static demo photo).
Mode B (--hop N): REALLY play level N full-throttle, sync-hop right before the flag
                  so the game's own captureClearShot() grabs a real mid-air finish
                  (HOP FINISH / FLYING FINISH). Falls back to plain run if hop misses.

Usage: python3 scripts/dd-dex-shot.py <out.png> [--hop <level>]
"""
import functools
import json
import os
import shutil
import sys
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
SRC_SHOTS = os.path.join(ROOT, "shots")
PORT = 8873

MIME = {
    ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
    ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
    ".json": "application/json", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json",
}


def serve():
    handler = functools.partial(SimpleHTTPRequestHandler, directory=DIST)
    ThreadingHTTPServer.log_message = lambda self, *a: None
    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


# Demo death save: real SPIKED photos compressed in-page, modest numbers (5/5 threshold,
# COLLECTED 1/5). Death dex visual only - no real-play claims.
INJECT_DEATH = """
async () => {
  const compress = async (url) => {
    const bmp = await createImageBitmap(await fetch(url).then(r => r.blob()));
    const c = document.createElement('canvas');
    c.width = 560;
    c.height = Math.max(1, Math.round(bmp.height * 560 / bmp.width));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.5);
  };
  const a = await compress('/cover-tmp-a.png');
  const b = await compress('/cover-tmp-b.png');
  localStorage.setItem('diedaily-progress-v1', JSON.stringify({ levels: {
    "2": { cleared: true,  bestDeaths: 2, bestTime: 11.4, zeroDone: false, parDone: false, attempts: 8,  deathsByReason: { spike: 5 } },
    "4": { cleared: false, bestDeaths: 3, bestTime: 0,    zeroDone: false, parDone: false, attempts: 11, deathsByReason: { head: 3 } },
    "18": { cleared: true, bestDeaths: 4, bestTime: 21.7, zeroDone: false, parDone: false, attempts: 14, deathsByReason: { flip: 4 } },
    "19": { cleared: false, bestDeaths: 2, bestTime: 0,   zeroDone: false, parDone: false, attempts: 9,  deathsByReason: { fall: 2 } },
  } }));
  localStorage.setItem('diedaily-shots-v1', JSON.stringify({
    spike: [ { img: a, speed: 11.2, level: 2 }, { img: b, speed: 9.6, level: 2 } ],
  }));
  return 'injected';
}
"""

# progress snapshot: per-level cleared / clearTypes
READ = """() => {
  const p = JSON.parse(localStorage.getItem('diedaily-progress-v1') || '{"levels":{}}');
  const out = {};
  for (const [k, v] of Object.entries(p.levels || {})) {
    out[k] = { cleared: !!v.cleared, bestTime: v.bestTime || 0,
               types: v.clearTypes ? Object.keys(v.clearTypes) : [] };
  }
  return out;
}"""

# Bump clearTypes to unlock threshold (3). Counters are demo, photos are real captures.
BUMP = """([lv, types]) => {
  const data = JSON.parse(localStorage.getItem('diedaily-progress-v1'));
  const cur = data.levels[String(lv)] || {};
  const ct = {};
  for (const t of types) ct[t] = 3;
  data.levels[String(lv)] = { ...cur, clearTypes: ct };
  localStorage.setItem('diedaily-progress-v1', JSON.stringify(data));
  return 'bumped';
}"""


def attempt(page, level, hop_at=None):
    """One clean attempt: reload -> full throttle -> optional sync-hop before flag.

    Returns dict: cleared(bool), T(float, time-to-flag), types(list).
    Hop timing: release RIGHT then press LEFT+RIGHT within ms (HOP = both-down sync).
    """
    page.reload()
    page.wait_for_timeout(2500)
    page.keyboard.down("ArrowRight")
    t0 = time.time()
    hop_done = False
    res = {"cleared": False, "T": 0.0, "types": []}
    limit = 25 if hop_at is None else hop_at + 6
    key = str(level - 1)  # URL level is 1-based; levelIndex (progress key) is 0-based
    while time.time() - t0 < limit:
        page.wait_for_timeout(120)
        lv = page.evaluate(READ).get(key, {})
        if hop_at is not None and not hop_done and time.time() - t0 >= hop_at:
            page.keyboard.up("ArrowRight")
            page.keyboard.down("ArrowLeft")
            page.keyboard.down("ArrowRight")
            page.wait_for_timeout(150)
            page.keyboard.up("ArrowLeft")
            hop_done = True
        if lv.get("cleared") and (hop_at is None or lv.get("types")):
            res["cleared"] = True
            res["T"] = time.time() - t0
            res["types"] = lv.get("types", [])
            # clearshot jpeg compression is fire-and-forget async - reload too
            # early kills it mid-flight (photos lost, cards show icon only)
            for _ in range(20):
                cs = page.evaluate(
                    "() => Object.keys(JSON.parse(localStorage.getItem('diedaily-clearshots-v1')||'{}'))")
                if res["types"] and all(t in cs for t in res["types"]):
                    break
                page.wait_for_timeout(200)
            break
        if hop_at is None and lv.get("cleared"):
            res["cleared"] = True
            res["T"] = time.time() - t0
            break
    page.keyboard.up("ArrowRight")
    page.keyboard.up("ArrowLeft")
    return res


def run_play_mode(page, level):
    """Measure plain-run T, then try sync-hop at T-lead for a few lead values."""
    page.goto(f"http://127.0.0.1:{PORT}/?level={level}&nosplash")
    page.wait_for_timeout(3000)
    assert page.evaluate(INJECT_DEATH) == "injected"

    print("round 1: plain full-throttle to measure T ...")
    r1 = attempt(page, level, hop_at=None)
    if not r1["cleared"]:
        print("plain run did not clear; abort")
        return None
    T = r1["T"]
    print(f"plain run cleared in {T:.2f}s, types={r1['types']}")

    for lead in (0.65, 0.85, 0.5, 1.0):
        hop_at = max(0.8, T - lead)
        print(f"round: hop at {hop_at:.2f}s (T-{lead:.2f}) ...")
        r = attempt(page, level, hop_at=hop_at)
        print(f"  -> cleared={r['cleared']} types={r['types']}")
        if r["types"]:
            return r["types"]
    return None


def open_dex_and_shoot(page, out, clear_out):
    page.reload()
    page.wait_for_timeout(2500)
    page.mouse.click(1280 - 26, 18)  # gear (top:2 right:10, 32px)
    page.wait_for_timeout(400)
    page.locator("[data-dex-entry]").dispatch_event("pointerdown")
    page.wait_for_timeout(800)
    page.screenshot(path=out)
    page.get_by_text("CLEAR DEX").dispatch_event("pointerdown")
    page.wait_for_timeout(600)
    page.screenshot(path=clear_out)
    print("saved", out, "and", clear_out)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/dd-dex.png"
    clear_out = os.path.join(os.path.dirname(out) or "/tmp", "dd-dex-clear.png")
    play_level = None
    if "--hop" in sys.argv:
        play_level = int(sys.argv[sys.argv.index("--hop") + 1])

    tmp_a = os.path.join(DIST, "cover-tmp-a.png")
    tmp_b = os.path.join(DIST, "cover-tmp-b.png")
    shutil.copy(os.path.join(SRC_SHOTS, "cover-death-30.png"), tmp_a)
    shutil.copy(os.path.join(SRC_SHOTS, "cover-death-clean.png"), tmp_b)
    httpd = serve()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1280, "height": 1100})
            if play_level is not None:
                types = run_play_mode(page, play_level)
                if not types:
                    print("no clear-type hit; keeping static screenshots only")
                else:
                    print("hit types:", types)
                    page.evaluate(BUMP, [play_level - 1, types])
            else:
                page.goto(f"http://127.0.0.1:{PORT}/?level=3")
                page.wait_for_timeout(3000)
                assert page.evaluate(INJECT_DEATH) == "injected"
            open_dex_and_shoot(page, out, clear_out)
            browser.close()
    finally:
        for t in (tmp_a, tmp_b):
            os.remove(t)
        httpd.shutdown()


if __name__ == "__main__":
    main()
