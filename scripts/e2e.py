#!/usr/bin/env python3
"""PocketPulse end-to-end check.

Starts nothing itself: run `npm start` first (or use ./start.sh in another shell).
It exercises every HTTP endpoint and drives the real UI in Chromium at desktop
and mobile sizes, asserting there are no console errors, no failed requests and
no horizontal overflow. Screenshots land in screenshots/.

    python3 scripts/e2e.py            # expects http://localhost:8790
    BASE_URL=... python3 scripts/e2e.py
"""
import base64
import json
import os
import struct
import sys
import urllib.error
import urllib.request

from playwright.async_api import async_playwright

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:8790").rstrip("/")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "screenshots")

WALLET_A = "CJLfxQxrbsExRwWKv7GPZ3g8h1wTDHDoY47xSt7NJzHY"
WALLET_B = "9bYsnCgaM7gC9y5hs8XYF8CTzWNpX2CAs9SLsBPaZhfz"
WALLET_VOLATILE = "2vc381p8uPdHZeFTt7GQjy84ZgAQwYjhcmGzQDptt57a"

failures = []
checks = []


def check(name, condition, detail=""):
    checks.append((name, bool(condition), detail))
    if not condition:
        failures.append(f"{name}: {detail}")


def http(path, method="GET", body=None, timeout=90):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    if data:
        req.add_header("content-type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            raw = res.read()
            return res.status, dict(res.headers), raw
    except urllib.error.HTTPError as err:
        return err.code, dict(err.headers), err.read()


async def run():
    os.makedirs(SHOTS, exist_ok=True)
    print("→ API checks")

    status, _, raw = http("/api/health")
    health = json.loads(raw)
    check("GET /api/health 200", status == 200, str(status))
    check("health reports CoinGecko key", health.get("hasCoingeckoKey") is True, str(health))

    status, _, raw = http(f"/api/wallet/{WALLET_A}")
    digest = json.loads(raw)["data"]
    check("wallet A digest 200", status == 200, str(status))
    check("wallet A has a positive total", digest["total"]["value"] > 0, str(digest["total"]["value"]))
    check("wallet A has swaps priced", digest["slippage"]["priced"] > 0, str(digest["slippage"]))
    check("wallet A has holdings", len(digest["holdings"]) > 0, str(len(digest["holdings"])))
    check("wallet A has a story", bool(digest["story"]["headline"]), digest["story"]["headline"])

    status, _, raw = http(f"/api/wallet/{WALLET_B}?currency=cny")
    digest_b = json.loads(raw)["data"]
    check("wallet B digest 200", status == 200, str(status))
    check("currency conversion applied", digest_b["currency"]["code"] == "CNY" and digest_b["currency"]["factor"] > 1,
          str(digest_b["currency"]))

    status, _, raw = http("/api/wallet/not-a-wallet")
    check("invalid address rejected", status == 400, str(status))

    status, headers, raw = http("/api/actions/digest")
    action = json.loads(raw)
    check("Blink metadata 200", status == 200, str(status))
    check("Blink type=action", action.get("type") == "action", str(action.get("type")))
    check("Blink icon is absolute", str(action.get("icon", "")).startswith("http"), str(action.get("icon")))
    check("Blink has transaction link", any(a.get("type") == "transaction" for a in action.get("links", {}).get("actions", [])),
          str(action.get("links")))

    status, _, raw = http("/api/actions/digest", method="POST", body={"account": WALLET_B})
    receipt = json.loads(raw)
    check("Blink POST 200", status == 200, str(status))
    check("Blink POST returns a transaction", bool(receipt.get("transaction")), str(receipt)[:200])
    if receipt.get("transaction"):
        tx = base64.b64decode(receipt["transaction"])
        check("transaction is a valid Solana message", len(tx) > 100 and tx[0] == 1, f"{len(tx)} bytes")
        # layout: compact-u16 signature count, N×64-byte signatures, 3-byte message
        # header, compact-u16 account-key count, then the keys — the first is the payer.
        sig_count, sig_len = compact_u16(tx, 0)
        msg_start = sig_len + sig_count * 64
        key_count, key_count_len = compact_u16(tx, msg_start + 3)
        payer = base58(tx[msg_start + 3 + key_count_len: msg_start + 3 + key_count_len + 32])
        check("transaction fee payer is the wallet", payer == WALLET_B, payer)
        memo = b"PocketPulse check-up"
        check("transaction carries the memo", memo in tx, "memo missing")

    status, _, _ = http("/api/actions/digest?address=not-a-wallet")
    check("Blink rejects an invalid address", status == 400, str(status))

    status, headers, raw = http("/actions.json")
    check("actions.json 200", status == 200, str(status))
    check("actions.json has rules", bool(json.loads(raw).get("rules")), raw[:120])

    status, headers, raw = http("/icon.png")
    check("icon.png 200", status == 200, str(status))
    check("icon.png is a PNG", raw[:8] == b"\x89PNG\r\n\x1a\n", raw[:8])

    print("→ Browser checks")

    async with async_playwright() as pw:
        browser = await pw.chromium.launch()

        # ---- desktop: home ----
        page = await browser.new_page(viewport={"width": 1440, "height": 960}, device_scale_factor=2)
        errors, failed = [], []
        page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.on("requestfailed", lambda r: failed.append(f"{r.url} {r.failure}"))
        await page.goto(BASE + "/", wait_until="networkidle")
        await page.wait_for_timeout(800)
        check("home title", "PocketPulse" in await page.title(), await page.title())
        check("home has search input", await page.locator("#address").count() == 1)
        check("home has attribution", await page.locator(".cg-badge").first.is_visible())
        await page.screenshot(path=os.path.join(SHOTS, "01-home.png"), full_page=True)

        # ---- desktop: wallet digest ----
        await page.fill("#address", WALLET_A)
        await page.click("#submit-btn")
        await page.wait_for_selector("#results:not([hidden])", timeout=90000)
        await page.wait_for_timeout(1200)
        total_text = await page.locator("#total-value").inner_text()
        check("total rendered", any(ch.isdigit() for ch in total_text), total_text)
        check("story rendered", len(await page.locator("#story-list li").all_inner_texts()) >= 2)
        swap_rows = await page.locator("#swap-list .swap-row").count()
        check("slippage rows rendered", swap_rows >= 3, str(swap_rows))
        holding_rows = await page.locator("#holding-list .holding-row").count()
        check("holding rows rendered", holding_rows >= 3, str(holding_rows))
        check("receipt has an id", len(await page.locator("#receipt-id").inner_text()) >= 6)
        check("no console errors (desktop)", not errors, "; ".join(errors[:3]))
        check("no failed requests (desktop)", not failed, "; ".join(failed[:3]))
        await page.screenshot(path=os.path.join(SHOTS, "02-digest.png"), full_page=True)

        # ---- multi-currency + Blink view ----
        await page.click(".results-actions .currency-toggle button[data-currency='cny']")
        await page.wait_for_timeout(2500)
        cny_total = await page.locator("#total-value").inner_text()
        check("CNY symbol in total", "¥" in cny_total, cny_total)
        await page.evaluate("window.scrollTo({ top: 0 })")
        await page.wait_for_timeout(500)
        await page.screenshot(path=os.path.join(SHOTS, "03-currency.png"), full_page=False)
        await page.locator(".blink-card").scroll_into_view_if_needed()
        await page.wait_for_timeout(500)
        await page.screenshot(path=os.path.join(SHOTS, "04-blink.png"), full_page=False)

        # ---- volatile-token wallet shows the honesty guard ----
        await page.click("#new-wallet")
        await page.wait_for_selector("#hero:not([hidden])", timeout=10000)
        await page.fill("#address", WALLET_VOLATILE)
        await page.click("#submit-btn")
        await page.wait_for_selector("#results:not([hidden])", timeout=90000)
        await page.wait_for_timeout(800)
        slip_title = await page.locator("#slip-amount").inner_text()
        check("volatile wallet renders", len(slip_title) > 0, slip_title)
        check("no console errors (volatile)", not errors, "; ".join(errors[:3]))

        # ---- mobile ----
        mobile = await browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True)
        mobile_errors, mobile_failed = [], []
        mobile.on("console", lambda m: mobile_errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
        mobile.on("pageerror", lambda e: mobile_errors.append(f"pageerror: {e}"))
        mobile.on("requestfailed", lambda r: mobile_failed.append(f"{r.url} {r.failure}"))
        await mobile.goto(f"{BASE}/?address={WALLET_A}", wait_until="networkidle")
        await mobile.wait_for_selector("#results:not([hidden])", timeout=90000)
        await mobile.wait_for_timeout(1000)
        overflow = await mobile.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check("no horizontal overflow on mobile", overflow <= 1, f"{overflow}px")
        check("no console errors (mobile)", not mobile_errors, "; ".join(mobile_errors[:3]))
        check("no failed requests (mobile)", not mobile_failed, "; ".join(mobile_failed[:3]))
        await mobile.screenshot(path=os.path.join(SHOTS, "05-mobile.png"), full_page=True)

        # ---- empty / error state ----
        bad = await browser.new_page(viewport={"width": 1200, "height": 800})
        await bad.goto(f"{BASE}/?address=not-a-wallet", wait_until="networkidle")
        await bad.wait_for_selector("#error:not([hidden])", timeout=20000)
        check("bad address shows error card", await bad.locator("#error-message").is_visible())

        await browser.close()

    print()
    for name, ok, detail in checks:
        print(("  ✓ " if ok else "  ✗ ") + name + (f"  [{detail}]" if detail and not ok else ""))
    print(f"\n{sum(1 for _, ok, _ in checks if ok)}/{len(checks)} checks passed")
    if failures:
        print("FAILURES:")
        for f in failures:
            print(" -", f)
        sys.exit(1)


def compact_u16(buf, offset):
    value = 0
    size = 0
    while True:
        byte = buf[offset + size]
        value |= (byte & 0x7F) << (7 * size)
        size += 1
        if not byte & 0x80:
            return value, size


def base58(raw):
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    n = int.from_bytes(raw, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = alphabet[r] + out
    pad = len(raw) - len(raw.lstrip(b"\x00"))
    return "1" * pad + out


if __name__ == "__main__":
    import asyncio

    asyncio.run(run())
