"""DieDaily 本地验证：headless Chromium(真 GPU) 打开 dist，等待截图/自测通道完成。

用法:
  python3 checks/probe.py shot   app/shots/now.png
  python3 checks/probe.py selftest
"""
import asyncio
import base64
import functools
import json
import os
import subprocess
import sys
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "app", "dist")


def serve():
    handler = functools.partial(SimpleHTTPRequestHandler, directory=DIST)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


async def main():
    mode = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else ""
    extra = sys.argv[3] if len(sys.argv) > 3 else ""  # 例如 "scene=death"
    httpd, port = serve()
    try:
        from playwright.async_api import async_playwright

        async with async_playwright() as p:
            browser = await p.chromium.launch(
                args=["--use-angle=metal", "--enable-unsafe-webgpu"]
            )
            page = await browser.new_page(viewport={"width": 1280, "height": 720})
            page.on("console", lambda m: print("[console]", m.text[:400]))
            if mode == "shot":
                q = f"--screenshot={out}"
                if extra:
                    q += f"&{extra}"
                url = f"http://127.0.0.1:{port}/index.html?{q}"
                key = "__dieDailyScreenshotDone"
            else:
                url = f"http://127.0.0.1:{port}/index.html?--self-test={out}"
                key = "__dieDailySelfTestDone"
            await page.goto(url)
            t0 = time.time()
            await page.wait_for_function(f"window.{key} === true", timeout=40000)
            print(f"[probe] ready after {time.time()-t0:.1f}s")
            if mode == "shot":
                dataurl = await page.evaluate("window.__dieDailyScreenshotDataUrl")
                os.makedirs(os.path.dirname(out), exist_ok=True)
                with open(out, "wb") as f:
                    f.write(base64.b64decode(dataurl.split(",", 1)[1]))
                print(f"[probe] wrote {out} ({os.path.getsize(out)} bytes)")
            else:
                result = await page.evaluate("window.__dieDailySelfTest")
                print(json.dumps(result, indent=2, ensure_ascii=False))
            await browser.close()
    finally:
        httpd.shutdown()


asyncio.run(main())
