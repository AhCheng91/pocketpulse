import asyncio
import sys
from playwright.async_api import async_playwright


async def main(url, out, width, height, full=True):
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=2)
        errors = []
        page.on("console", lambda m: errors.append(("console", m.type, m.text)) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(("pageerror", str(e))))
        failed = []
        page.on("requestfailed", lambda r: failed.append((r.url, r.failure)))
        await page.goto(url, wait_until="networkidle")
        await page.wait_for_timeout(1200)
        await page.screenshot(path=out, full_page=full)
        print("errors:", errors)
        print("failed requests:", failed[:8])
        await browser.close()


if __name__ == "__main__":
    url = sys.argv[1]
    out = sys.argv[2]
    width = int(sys.argv[3]) if len(sys.argv) > 3 else 1440
    height = int(sys.argv[4]) if len(sys.argv) > 4 else 1000
    full = (sys.argv[5] != "viewport") if len(sys.argv) > 5 else True
    asyncio.run(main(url, out, width, height, full))
