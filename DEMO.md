# PocketPulse — 3-minute demo script

A tight, honest walkthrough for the Coingecko × Superteam Long Tail submission video.
Everything shown is a live API call; nothing is mocked.

## Before you hit record

1. `cp .env.example .env` and add your CoinGecko key.
2. `npm install && npm start` → open `http://localhost:8790`.
3. Pre-warm the two demo wallets once so the minute-long cache is hot (each takes 2–5 s cold):
   - `http://localhost:8790/?address=CJLfxQxrbsExRwWKv7GPZ3g8h1wTDHDoY47xSt7NJzHY`
   - `http://localhost:8790/?address=9bYsnCgaM7gC9y5hs8XYF8CTzWNpX2CAs9SLsBPaZhfz`
4. Browser at 1440×900, 100% zoom, clean profile. Close other tabs.
5. Have the Blink receipt and a second currency ready in another tab.

## Demo wallets

| Wallet | Why it is a good example |
| --- | --- |
| `CJLfxQxrbsExRwWKv7GPZ3g8h1wTDHDoY47xSt7NJzHY` | ~$180k portfolio of **tokenized stocks** (SpaceX, NVDA, TSLA, QQQ…) plus ANT and USDC. 28 coins, a dozen swaps a week, clean 0.2–0.8% slippage. Shows off the long tail. |
| `GJvewfRjqTUPtx6WsBSUnaFbdgXwgXnWfpDyLm65T4YA` | A larger, diversified wallet: 30+ coins across stocks, gold and memecoins. Good for the "plain English" story. |
| `9bYsnCgaM7gC9y5hs8XYF8CTzWNpX2CAs9SLsBPaZhfz` | A quiet holder: ~$900, 100% SOL, no swaps. Shows the honest empty state. |
| `2vc381p8uPdHZeFTt7GQjy84ZgAQwYjhcmGzQDptt57a` | An active memecoin trader. Demonstrates the volatility guard: prices swinging >8% a minute are refused, not faked. |

## 0:00–0:25 — The problem

> "Most crypto apps are built for people who already speak crypto. But the real question is simpler: what is my wallet worth, did it go up, and did I get a bad deal when I swapped? PocketPulse answers that in one page, for any Solana wallet."

Show the home screen. Point at the single input, the four currencies, the three example wallets, and the "Read-only. No wallet connection, no keys" line.

## 0:25–0:50 — One paste, one answer

Click **Tokenized stocks**. Let the loading steps run (they name the real work: balances → prices → swaps).

> "No sign-up, no wallet connect. It reads the public chain, then asks CoinGecko to price every coin — including the long tail most apps skip."

Land on the total card: **$185,000-ish, +1.1% this week**, sparkline.

> "That is the whole week in one number, and one sentence: a quiet week."

## 0:50–1:40 — The part nobody shows you: hidden slippage

Scroll to **Hidden costs check**.

> "Every swap in the last seven days is compared with the market price in the exact minute it settled — CoinGecko's minute-level pool candles. Not today's price. The price when you traded."

Read one row out loud:

> "89 USDC bought 0.680 SpaceX tokens. At the market price that minute it should have been 0.676. You paid 44 cents more — about half a percent. That is the pool fee plus your own price impact."

Then the total:

> "Across twelve trades, about $8.68 above the market — 0.23% of what moved. That is a good week, and now you know why."

Mention the guard:

> "If a token swings more than eight percent inside a minute, we don't call it slippage — we say the market moved and leave it out of the total."

## 1:40–2:10 — Plain English holdings and movement

Scroll to **Where your money sits** and **In plain English**.

> "No mint addresses. 'SpaceX', 'Nvidia', 'USD Coin'. The story says the biggest part is USDC, and ANT moved the balance most this week: plus $2,564, up 18%."

Click **Show all 28 holdings** to show the long tail is really there.

## 2:10–2:40 — Currency + Blink

Switch the toggle to **CNY**.

> "Same wallet, same data, in yuan — the FX comes from CoinGecko's simple price endpoint."

Scroll to **Keep the receipt**.

> "It is also a Solana Blink. Sign once and it writes a 0-value memo on-chain with your check-up id — no funds move, just the network fee. Any Blink-aware wallet can open it."

Click **Copy Blink link**, show the `solana-action:` URL.

## 2:40–3:00 — Close

> "CoinGecko prices the long tail and the exact minute of every trade. Solana says what you actually own and did. PocketPulse turns both into one plain-English page anyone can read. That is the whole idea."

## Notes for the recording

- Don't hide the loading time — it is only a few seconds and the step labels explain the work.
- Numbers move because the wallets are live. Say "about" when reading totals.
- If the public RPC rate-limits, wait two seconds and retry; or set `SOLANA_RPC_URL` to a private endpoint before recording.
- Keep the mouse slow and the scroll deliberate; each card gets one sentence.

## Shot list

1. Home, full screen, cursor on the input.
2. Loading steps.
3. Total card + story card.
4. Slippage card, one row highlighted, then the total.
5. Holdings with names and 7-day deltas.
6. Currency toggle to CNY.
7. Blink card + receipt.
8. Final wide shot of the whole page.
