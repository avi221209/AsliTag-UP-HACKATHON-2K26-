# GramLedger — Offline-First Rural Micro-Credit & UPI Sync Ledger

[![GramLedger CI](https://github.com/avi221209/AsliTag-UP-HACKATHON-2K26-/actions/workflows/ci.yml/badge.svg)](https://github.com/avi221209/AsliTag-UP-HACKATHON-2K26-/actions/workflows/ci.yml)

**Live Demo:** https://gramledger.netlify.app/

**Hack Uttar Pradesh 2026** submission (housed in the `AsliTag-UP-HACKATHON-2K26-` repository). Built strictly with vanilla HTML5, CSS3, and modular ES6+ JavaScript—zero UI frameworks, zero external icon packs, and zero CDN dependencies.

## Architecture

1. **Local-First IndexedDB Engine ([db.js](./db.js)) — `gramledger-v1`**
   - `merchants`: Borrower / rural khata accounts with balances computed from non-voided ledger blocks.
   - `ledger_txns`: Append-only micro-credit (`CREDIT`) and repayment (`REPAYMENT`) entries indexed by `seq`, `merchantId`, `syncStatus`, `reference`, and `hash`.
   - `sync_queue`: Outbound queue holding `PENDING_SYNC` entries recorded offline and `CONFLICT` entries awaiting operator resolution.
2. **Cryptographic SHA-256 Chain, ECDSA Signing & Simulated Sync Queue ([sync.js](./sync.js))**
   - Deterministic Web Crypto API chaining (`SHA-256(previousHash | canonicalPayload | timestamp)`) anchored to a 64-zero genesis hash, plus ECDSA P-256 device keypair signing.
   - **Simulated local sync (`flushSyncQueue`):** Reconciles `sync_queue` locally inside IndexedDB (using the `Online / Offline Mode` simulator and duplicate-UTR conflict detection (`Keep Local` / `Void Duplicate`)—there is no live bank hub, NPCI settlement, or remote ledger server).
   - **Offline UPI Cap Guardrails (demo limits):** Enforces configurable local demo caps (`₹500/txn`, `₹2,000` pending exposure, `₹4,000` daily limit) in the UI for demonstration only (not a regulated banking or NPCI settlement system).
3. **Cache-First Offline PWA ([sw.js](./sw.js), [manifest.webmanifest](./manifest.webmanifest))**
   - Cache-first Service Worker (`gramledger-cache-v10`) pre-caching the full operational shell (`./`, `index.html`, `styles.css`, `app.js`, `agent.js`, `db.js`, `sync.js`, `manifest.webmanifest`) and requesting `navigator.storage.persist()`.
4. **Hybrid Offline + Online Ledger Copilot ([agent.js](./agent.js))**
   - **Offline Agent (default):** English & Hindi/Hinglish natural-language transaction parser (`"Asha Devi 1500 upi UTR998811"` -> 1-click `Fill Entry Form`), live IndexedDB Q&A with clickable TX chips opening the Inspector Drawer, and `>2.5x` merchant-mean anomaly checks.
   - **Online Agent (optional):** Stores endpoint URL and API key strictly in `sessionStorage`, falling back automatically to the Offline Agent on timeout or error.
5. **Sunlit Utilitarian UI & `EN | हिं` i18n ([index.html](./index.html), [styles.css](./styles.css), [app.js](./app.js))**
   - Tabular monospace Indian currency (`₹1,25,000.00`), slide-over SHA-256 Inspector Drawer, UTF-8 BOM CSV & JSON exports, printable physical passbook (`@media print`), and persistent `EN | हिं` toggle.
6. **Customer Confirmation for Credit Entries ([index.html](./index.html), [db.js](./db.js), [sync.js](./sync.js), [app.js](./app.js))**
   - Full-screen Hindi/English summary with a touch signature pad requiring a non-empty signature and an explicit **I Agree** button (or explicit **Skip**, marking the entry `UNCONFIRMED`).
   - Stores an offline IndexedDB `confirmations` record binding SHA-256 of the drawn signature, amount, borrower, date, and entry ID signed with the device's ECDSA P-256 key (`CONFIRMED` / `UNCONFIRMED`, immutable once confirmed; any modified field fails verification).
   - **Limit:** The device signature proves the confirmation record was signed on that device and binds the drawn signature to the entry fields—it does **not** prove the customer's identity.

## Agentic Tool Loop

`runAgentGoal()` in `agent.js` executes a bounded multi-step tool loop (up to 4 steps) using the local offline planner by default or an optional `sessionStorage`-configured online planner (with automatic offline fallback). Execution steps render in a collapsible trace panel inside the Copilot drawer alongside clickable transaction chips.

**Registered `AGENT_TOOLS`:**
1. `query_ledger` (read-only) — Filters `ledger_txns` by status (`SYNCED`/`PENDING`/`CONFLICT`), merchant, payment rail (`CASH`/`UPI`), or amount bounds.
2. `verify_chain` (read-only) — Runs `verifyHashChain()` across `ledger_txns` and reports `VALID` or `BROKEN AT <TX-ID>`.
3. `find_anomalies` (read-only) — Flags non-voided transactions exceeding `2.5x` a merchant's mean or a user-specified amount threshold.
4. `prepare_entry` (read-only) — Parses English, Hindi, or Hinglish text into a transaction draft (`pendingApproval`) without writing to IndexedDB.
5. `get_sync_status` (read-only) — Inspects `sync_queue`, current online/offline mode, and pending/conflict counts.
6. `propose_resolve_conflict` (`mutatesState: true`) — Builds a conflict resolution proposal (`VOID_DUPLICATE` or `KEEP_LOCAL`) as a `pendingApproval` payload.
7. `check_offline_upi_caps` (read-only) — Evaluates offline UPI entries against configurable local demo caps (`₹500/txn`, `₹2,000` pending exposure, `₹4,000` daily cap).

**Human-in-the-Loop Approval Rule:** Any state-changing draft (`CREATE_ENTRY` from `prepare_entry` or `RESOLVE_CONFLICT` from `propose_resolve_conflict`) never auto-writes to IndexedDB inside the agent loop. It surfaces an explicit approval card in the Copilot drawer requiring the operator to click **Approve & Execute** (or **Dismiss**).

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
3. **Reconnect & Simulated Conflict Sync (`0:25–0:40`):** Press `O` to return `ONLINE` and watch `PENDING` entries run simulated local reconciliation to `SYNCED`. Click **Inject Conflict** to trigger a duplicate-UTR collision, click the `CONFLICT` row to inspect the diff in the drawer, and resolve cleanly with **Void Duplicate**.
4. **Tamper Detection & Reset (`0:40–0:55`):** Open any row in the Inspector Drawer, click **Simulate Tamper** (`Chain Integrity` flips to `BROKEN AT TX-xxxx`), then click **Restore Record** (`VALID`).
5. **Hindi & Print (`0:55–1:00`):** Click **हिं** in the header to demonstrate full Hindi UI/banner localization, and use **Reset Demo Data** in the ledger footer between jury runs.

## Running Locally & Testing

```bash
npx serve .
# or
python -m http.server 8080

# Syntax & zero-dependency unit tests
node --check db.js && node --check sync.js && node --check agent.js && node --check app.js && node --check sw.js
node --test tests/gramledger.test.mjs
```
