# GramLedger — Offline-First Rural Micro-Credit & UPI Sync Ledger

**Hack Uttar Pradesh 2026** submission (housed in the `AsliTag-UP-HACKATHON-2K26-` repository). Built strictly with vanilla HTML5, CSS3, and modular ES6+ JavaScript—zero UI frameworks, zero external icon packs, and zero CDN dependencies.

## Architecture

1. **Local-First IndexedDB Engine ([db.js](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/db.js)) — `gramledger-v1`**
   - `merchants`: Borrower / rural khata accounts with balances computed from non-voided ledger blocks.
   - `ledger_txns`: Append-only micro-credit (`CREDIT`) and repayment (`REPAYMENT`) entries indexed by `seq`, `merchantId`, `syncStatus`, `reference`, and `hash`.
   - `sync_queue`: Outbound queue holding `PENDING_SYNC` entries recorded offline and `CONFLICT` entries awaiting operator resolution.
2. **Cryptographic SHA-256 Chain & Sync Queue ([sync.js](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/sync.js))**
   - Deterministic Web Crypto API chaining (`SHA-256(previousHash | canonicalPayload | timestamp)`) anchored to a 64-zero genesis hash.
   - Serialized queue execution (`withEngineLock`), full-chain verification (`verifyHashChain`), 1-click tamper simulation & restore, duplicate-UTR conflict detection (`Keep Local` / `Void Duplicate` preserving historical hashes), and schema + chain-verified JSON export/import.
3. **Cache-First Offline PWA ([sw.js](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/sw.js), [manifest.webmanifest](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/manifest.webmanifest))**
   - Cache-first Service Worker (`gramledger-cache-v5`) pre-caching the full operational shell (`./`, `index.html`, `styles.css`, `app.js`, `agent.js`, `db.js`, `sync.js`, `manifest.webmanifest`) and requesting `navigator.storage.persist()`.
4. **Hybrid Offline + Online Ledger Copilot ([agent.js](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/agent.js))**
   - **Offline Agent (default):** English & Hindi/Hinglish natural-language transaction parser (`"Asha Devi 1500 upi UTR998811"` -> 1-click `Fill Entry Form`), live IndexedDB Q&A with clickable TX chips opening the Inspector Drawer, and `>2.5x` merchant-mean anomaly checks.
   - **Online Agent (optional):** Stores endpoint URL and API key strictly in `sessionStorage`, falling back automatically to the Offline Agent on timeout or error.
5. **Sunlit Utilitarian UI & `EN | हिं` i18n ([index.html](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/index.html), [styles.css](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/styles.css), [app.js](file:///e:/Plugins/Get%20Shit%20Done/UP%20HACKATHON%202K26/app.js))**
   - Tabular monospace Indian currency (`₹1,25,000.00`), slide-over SHA-256 Inspector Drawer, printable physical passbook (`@media print`), and persistent `EN | हिं` toggle.

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `N` | Focus New Transaction borrower input |
| `S` | Trigger Sync Now |
| `O` | Toggle Offline Mode simulator |
| `A` | Open / close Ledger Copilot drawer |
| `/` | Focus instant ledger search |
| `Esc` | Close active drawer, or clear & blur search |

## 60-Second Jury Demo Script

1. **Offline Entry via Copilot (`0:00–0:15`):** Press `O` to enter `OFFLINE` mode. Press `A` to open **Ledger Copilot**, enter `Asha Devi 1500 upi UTR998811`, click **Run**, then **Fill Entry Form** -> **+ Issue Credit**. Point out the `PENDING` badge and 8-char SHA-256 receipt hash.
2. **Offline Reload Proof (`0:15–0:25`):** Reload the page while still offline (`sw.js` serves the app shell from cache; `IndexedDB` retains the queued entry and `OFFLINE` mode).
3. **Reconnect & Deterministic Conflict (`0:25–0:40`):** Press `O` to return `ONLINE` and watch `PENDING` entries auto-sync to `SYNCED`. Click **Inject Conflict** to trigger a duplicate-UTR collision, click the `CONFLICT` row to inspect the diff in the drawer, and resolve cleanly with **Void Duplicate**.
4. **Tamper Detection & Reset (`0:40–0:55`):** Open any row in the Inspector Drawer, click **Simulate Tamper** (`Chain Integrity` flips to `BROKEN AT TX-xxxx`), then click **Restore Record** (`VALID`).
5. **Hindi & Print (`0:55–1:00`):** Click **हिं** in the header to demonstrate full Hindi UI/banner localization, and use **Reset Demo Data** in the ledger footer between jury runs.

## Running Locally

```bash
npx serve .
# or
python -m http.server 8080
```
