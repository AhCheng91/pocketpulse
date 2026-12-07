# PocketPulse

**Your Solana wallet, explained like a friend would.**

PocketPulse is a plain-English weekly check-up for any Solana wallet. Paste a public address and it tells you, in a few seconds:

- what the wallet is worth today, in **USD, CNY, EUR or GBP**;
- what moved your balance this week, and by how much;
- which coins you hold, including the long-tail tokens most apps ignore;
- **the hidden slippage in your swaps** — every trade compared with the market price in the exact minute it settled.

No wallet connection, no keys, no sign-up. Read-only, with one optional extra: a **Solana Blink** that stamps your check-up on-chain as a 0-value memo receipt.

Built for the **Long Tail: Consumer Apps with Coingecko Data** track of the Coingecko × Superteam Solana hackathon.

![PocketPulse home](screenshots/01-home.png)

---

## Demo video

An 88-second walkthrough, screen-recorded from the live app against a real Solana wallet — no mockups:

> [**Watch on YouTube →**](https://youtu.be/cPRUPkbczeg) · [on X →](https://x.com/jaycee9178/status/2129978986365399472) · [download the MP4](https://github.com/AhCheng91/pocketpulse/raw/main/pocketpulse-demo.mp4)
>
> 88 seconds · 1280×720 · English voice-over and subtitles

What it shows, in order: the one-paste start and the three example wallets · a real tokenized-stock
portfolio read out in plain English (total, weekly story, holdings by name) · the hidden-costs check
that prices every swap at the minute it settled · the same wallet in CNY · a memecoin trader where the
8%-a-minute guard refuses to call market movement "slippage" · and the Solana Blink that stamps the
check-up on-chain as a 0-value memo.

---

## Why it exists

DeFi dashboards are built for people who already speak DeFi. The hard question a normal person actually has is simpler:

> "I put some money into this wallet. Did I do okay, and did I get ripped off along the way?"

PocketPulse answers exactly that. Holdings are described by name, not mint address. A week is a paragraph, not a candlestick chart. And the part nobody shows you — what your swaps really cost versus the market — is the headline, not a footnote.

The track's lens is *"could someone new to crypto use it without help?"*. So there is one input, one answer per card, and no jargon anywhere in the interface.

---

## What you get

| Card | Question it answers |
| --- | --- |
| **Your wallet this week** | What is it worth, and did it go up or down? (with a 7-day sparkline) |
| **In plain English** | Why did it move? Which coin did the most? Did I lose anything to fees? |
| **Hidden costs check** | On every swap, what did I pay above the market price in that minute? |
| **Where your money sits** | What do I actually own, in plain names, with 7-day changes? |
| **This week's moves** | What came in and what went out? |
| **Keep the receipt** | A Solana Blink that lets you sign a 0-value memo of the check-up. |

### The slippage check

Most portfolio apps show you a P&L. PocketPulse shows you the **cost of getting there**.

For each swap in the last seven days, it:

1. reads the transaction from Solana and works out exactly what left the wallet and what came back;
2. asks CoinGecko for the pool's OHLCV candle covering that precise minute;
3. values both legs at that minute's market price;
4. reports the difference as a dollar amount and in basis points — for example *"you paid $1.24 more than the market rate — 0.4% of what you traded"*.

That difference includes the pool fee and the price impact of your own order, which is what you actually lost.

**Honesty guard:** if a token's price swung more than 8% inside a single minute, we refuse to call the difference "slippage" — the market moved, not your execution. Those trades are shown but excluded from the total, with the reason in plain words. A tool that pretends to measure the unmeasurable is worse than one that says so.

---

## Screenshots

| Home | Weekly digest + slippage check |
| --- | --- |
| ![Home](screenshots/01-home.png) | ![Digest](screenshots/02-digest.png) |

**Multi-currency**

![CNY view](screenshots/03-currency.png)

**The Blink receipt**

![Blink receipt](screenshots/04-blink.png)

**Mobile**

![Mobile](screenshots/05-mobile.png)

---

## Quick start

Requirements: Node.js 20+ (the workspace image bundles Node 22 at `/workspace/.local/node-v22.18.0-linux-x64/bin`), and a CoinGecko API key with onchain access (Pro or the hackathon's Analyst plan).

```bash
git clone <this repo> pocketpulse && cd pocketpulse
cp .env.example .env          # then put your key in .env
npm install
npm start                     # http://localhost:8790
```

One extra dependency for the end-to-end test only:

```bash
python3 -m pip install playwright && python3 -m playwright install chromium
python3 scripts/e2e.py        # assumes the server is already running
```

Every number in the UI comes from a live API call; the first load of a wallet takes about 2–5 seconds and is then cached for a minute.

### Environment

`.env` (never committed — see `.gitignore`):

```
COINGECKO_API_KEY=your-key-here
# optional
# COINGECKO_BASE_URL=https://pro-api.coingecko.com/api/v3
# SOLANA_RPC_URL=https://solana-rpc.publicnode.com
# SOLANA_RPC_FALLBACK=https://api.mainnet-beta.solana.com
# PORT=8790
```

`.env.example` is committed with placeholders only.

---

## How Coingecko API is used

CoinGecko is not decoration here — it is the pricing and history layer. Every dollar figure is derived from it.

| Endpoint | What PocketPulse does with it |
| --- | --- |
| `GET /simple/price?ids=solana&vs_currencies=usd,cny,eur,gbp` | Live SOL price and the fiat conversion factors for the USD / CNY / EUR / GBP toggle. |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Names, symbols, logos and USD prices for every SPL token in the wallet, including long-tail tokens with no CoinGecko "coin" page. Batched 25 mints per call. |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Finds the token's most liquid pool where the token is the **base**, so its price history can be read in USD. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=1&currency=usd` | The market price at the exact minute of each swap. Aggregate steps up (1m → 5m → 15m, then hourly) for trades further in the past, and the resolution used is recorded per swap. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | Seven-day price history for tokens that have a pool but no CoinGecko coin id — used for the weekly change and sparkline. |
| `GET /coins/{id}/market_chart?days=7` | Seven-day history for tokens with a CoinGecko coin page (SOL, USDC, and listed tokens). |

Pool choice is sanity-checked: the pool must be the token's base pair and its live USD price must agree with CoinGecko's canonical token price within 20%, which filters out look-alike spam pools. Stablecoins are valued at their quoted price (≈ $1) rather than through a noisy pool.

All calls send `x-cg-pro-api-key` from `.env`; the key is never logged, never returned to the browser and never written into the repo.

**Attribution:** "Data by Coingecko API" appears in the header, the footer and the receipt card, and every price/OHLCV section names CoinGecko in its footnote.

---

## How Solana is used

Solana is the source of truth for what the wallet actually holds and did. The app talks to mainnet over JSON-RPC:

| RPC method | Purpose |
| --- | --- |
| `getBalance` | Native SOL balance. |
| `getTokenAccountsByOwner` (SPL Token + Token-2022) | Every token balance, merged per mint; wrapped SOL is merged back into the native balance. |
| `getSignaturesForAddress` | The last 200 signatures, filtered to the 7-day window. |
| `getTransaction` (`jsonParsed`) | Pre/post token balances and pre/post SOL balances per transaction, plus the program IDs that tell us it was a DEX swap (Jupiter, Raydium, Orca, Meteora, Pump.fun/PumpSwap, Phoenix, OpenBook). |
| `getLatestBlockhash` | Builds the Blink receipt transaction. |

**Solana Action / Blink.** PocketPulse serves a spec-compliant Action:

- `GET /api/actions/digest` → Action metadata (`type: "action"`, absolute icon, `links.actions[]` with a `transaction` action);
- `POST /api/actions/digest` with `{ "account": "<wallet>" }` → a base64, unsigned transaction whose fee payer is that wallet and whose only instruction is a **0-value Memo** containing the check-up id, date and swap counts. It moves no funds; the user pays only the network fee. The response carries a human `message` and a `links.next`.
- `GET /actions.json` → the Actions registry mapping.

Any Blink-aware wallet can open `solana-action:https://<host>/api/actions/digest`.

The app never asks for a signature except this optional receipt, and never handles a private key.

Wallet addresses are validated as real base58 ed25519 public keys before any work is done.

---

## API

| Route | Description |
| --- | --- |
| `GET /api/health` | Service status, whether a CoinGecko key is configured, supported currencies. |
| `GET /api/fx` | USD→CNY/EUR/GBP factors and the live SOL price. |
| `GET /api/wallet/:address?currency=usd\|cny\|eur\|gbp` | The full digest (totals, story, holdings, activity, slippage, receipt id). |
| `GET /api/actions/digest` | Blink metadata. |
| `POST /api/actions/digest` | Builds the 0-value memo receipt transaction. |
| `GET /actions.json` | Blink actions registry. |

Errors are JSON: `{ "ok": false, "error": "…" }`, with 400 for an invalid address and 422 for exchange-sized wallets (thousands of token accounts) that are out of scope for a personal check-up.

---

## Design notes

- **One answer per screen.** Each card has a single headline sentence you could read out loud.
- **Warm, not neon.** Paper-cream background, white cards, a serif display face (Instrument Serif) and Inter for UI. Deliberately the opposite of a trading terminal.
- **No jargon.** "You paid $1.24 above the market rate", not "38 bps of adverse price impact". Basis points appear only as a secondary unit.
- **Graceful degradation.** A wallet with no swaps, no price history or only volatile memecoins still gets a useful, honest page.
- **Privacy.** The server is stateless; nothing about a queried address is written to disk or logs.

## Project layout

```
src/
  config.js               env, mints, currencies
  server.js               Express routes + static front-end
  lib/{cache,http}.js     TTL cache with in-flight de-dupe, polite HTTP client
  services/
    coingecko.js          prices, token info, pools, OHLCV, fiat snapshot
    solana.js             RPC with endpoint routing/failover, wallet snapshot
    activity.js           transaction → signed asset legs → swaps & transfers
    digest.js             holdings, 7-day change, slippage pricing, plain-English story
    action.js             Blink metadata + memo transaction builder
web/                      the whole front-end: index.html, styles.css, app.js, fonts
scripts/                  e2e.py (Playwright), screenshot.py, probes used during development
screenshots/              4 real screenshots referenced by this README
```

## Test results

`scripts/e2e.py` drives the real UI in Chromium at 1440px and 390px against two live wallets and a volatile-token wallet, checking:

- every API route returns 200 (and 400 for a bad wallet address, in the page and in the Blink URL);
- the Blink metadata is spec-shaped and the POST returns a decodable transaction whose fee payer is the requesting wallet and whose memo is present;
- the digest renders a total, story, slippage rows, holdings and a receipt id;
- currency switching renders ¥;
- zero console errors, zero failed requests, no horizontal overflow on mobile.

**Result: 41/41 checks pass** against live mainnet data (`scripts/e2e.py`, 2026-12-07). `npm run smoke` covers the API-only path.

## Limitations

- The public Solana RPC is rate-limited; set `SOLANA_RPC_URL` to a private endpoint (Helius, QuickNode, Triton) for heavier use. `getTokenAccountsByOwner` is routed to the fallback endpoint because some public providers block indexed calls.
- Slippage can only be as precise as CoinGecko's pool coverage. Tokens with no pool, or trades in extremely volatile minutes, are reported as unpriced rather than guessed.
- Exchange/treasury wallets with thousands of token accounts are intentionally refused with a friendly message.
- Prices refresh on a minute-level cache; this is a weekly check-up, not a trading terminal.

## License

MIT — see [LICENSE](LICENSE).

Market data by [CoinGecko API](https://www.coingecko.com/en/api). Built on Solana.
