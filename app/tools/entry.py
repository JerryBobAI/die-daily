"""DieDaily 程序入口（app/exec 调用）：
把 web 单页封装成可执行程序 —— 起临时静态服务 + headless Chromium（真 GPU）
打开 dist 页面，等页面把 PNG/JSON 写到 window 变量，落盘到 argv 路径后退出。

  entry.py --screenshot <file.png>   渲染约 120 帧，保存画面 PNG，退出
  entry.py --self-test <file.json>   脚本输入驱动核心循环，保存结果 JSON，退出
"""
import asyncio
import base64
import functools
import json
import os
import sys
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, "..", "dist")


def serve():
    handler = functools.partial(SimpleHTTPRequestHandler, directory=DIST)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


async def main():
    argv = sys.argv[1:]
    mode = "shot"
    out = os.path.join(ROOT, "shots", "now.png")
    extra = ""
    if "--self-test" in argv:
        mode = "selftest"
        i = argv.index("--self-test")
        if i + 1 < len(argv):
            out = argv[i + 1]
    elif "--screenshot" in argv:
        i = argv.index("--screenshot")
        if i + 1 < len(argv):
            out = argv[i + 1]
        extra = os.environ.get("DIEDAILY_SHOT_ARGS", "")

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    httpd, port = serve()
    try:
        from playwright.async_api import async_playwright

        async with async_playwright() as p:
            browser = await p.chromium.launch(
                args=["--use-angle=metal", "--enable-unsafe-webgpu"]
            )
            page = await browser.new_page(viewport={"width": 1280, "height": 720})
            q = f"--{'self-test' if mode == 'selftest' else 'screenshot'}={out}"
            if extra:
                q += f"&{extra}"
            await page.goto(f"http://127.0.0.1:{port}/index.html?{q}")
            key = "__dieDailySelfTestDone" if mode == "selftest" else "__dieDailyScreenshotDone"
            await page.wait_for_function(f"window.{key} === true", timeout=40000)
            if mode == "selftest":
                result = await page.evaluate("window.__dieDailySelfTest")
                with open(out, "w") as f:
                    json.dump(result, f, ensure_ascii=False, indent=2)
                print(json.dumps(result, ensure_ascii=False))
            else:
                dataurl = await page.evaluate("window.__dieDailyScreenshotDataUrl")
                with open(out, "wb") as f:
                    f.write(base64.b64decode(dataurl.split(",", 1)[1]))
                print(f"[diedaily] wrote {out} ({os.path.getsize(out)} bytes)")
            await browser.close()
    finally:
        httpd.shutdown()


asyncio.run(main())
