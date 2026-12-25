<p>
  <img src="./assets/gramledger-logo-teal.svg" alt="GramLedger — हर उधार का साफ़ हिसाब" width="320">
</p>

# GramLedger

[![GramLedger CI](https://github.com/avi221209/GramLedger-UP-HACKATHON-2026-/actions/workflows/ci.yml/badge.svg)](https://github.com/avi221209/GramLedger-UP-HACKATHON-2026-/actions/workflows/ci.yml)

Offline-first rural micro-credit and UPI passbook ledger with tamper-evident SHA-256 chaining, device ECDSA P-256 signatures, and bilingual Hindi/English customer confirmations — **Live Demo:** https://gramledger.netlify.app/ (brand icon: [`assets/gramledger-icon-teal.svg`](./assets/gramledger-icon-teal.svg), full wordmark: [`assets/gramledger-logo-teal.svg`](./assets/gramledger-logo-teal.svg)).

---

## Problem & Intended User

- **Intended Users:** Rural micro-credit shopkeepers, dairy/input vendors, village field agents, and small-ticket borrowers working in low- or zero-connectivity areas (Hack Uttar Pradesh 2026 submission).
- **Problem:** When mobile data drops mid-transaction, paper khatas invite silent post-entry disputes, duplicate UPI reference entries, and zero cryptographic proof that an entry or customer confirmation existed untouched when connectivity returns. GramLedger opens directly into a high-contrast digital Bahi-Khata passbook (`#EAF7F0` mint-cream canvas, `#0B4F4A` forest-teal header/ink, `#FFB000` marigold highlights, `tabular-nums` monospace figures) that operates entirely offline in browser `IndexedDB` and Web Crypto with zero external libraries or CDNs.

---

## Screenshots (`375×812` Mobile)

| Workspace & KPIs | Offline UPI + Queue | Customer Confirmation Pad | Tamper Detected |
| :---: | :---: | :---: | :---: |
| ![Operational workspace at 375x812](./docs/screenshots/dashboard.png) | ![Offline entry queued with confirmation badge](./docs/screenshots/offline-entry.png) | ![Full-screen bilingual credit summary and touch signature pad](./docs/screenshots/customer-confirm.png) | ![SHA-256 mismatch and ENTRY_FIELD_MISMATCH after +₹1 tamper](./docs/screenshots/tamper-detected.png) |
| Initial passbook workspace (`ONLINE`), live khata totals, and entry form. | `OFFLINE` entry (`TX-0004`) queued with `PENDING` & `CONFIRMED` status. | Hindi/English credit summary, touch signature canvas, and `I Agree`. | Out-of-band `+₹1` edit triggers `MISMATCH` and `CONFIRM INVALID`. |

---

## Architecture

```mermaid
flowchart TD
    UI["Passbook UI (index.html, styles.css, app.js)"] --> SW["Cache-First PWA Shell (sw.js · gramledger-cache-v20)"]
    UI --> Form["Entry Form & Duplicate UTR / Offline UPI Cap Guards"]
    UI --> Confirm["Full-Screen Customer Confirmation & Canvas Pad"]
    UI --> CopilotUI["Ledger Copilot Drawer (EN / हिं)"]

    Form --> Sync["Crypto & Simulated Sync Engine (sync.js)"]
    Confirm --> Sync
    CopilotUI --> Agent["Tool-Calling Agent (agent.js · AGENT_TOOLS)"]
    Agent --> Sync

    Sync --> WebCrypto["Web Crypto API (SHA-256 Chain + ECDSA P-256 Device Key)"]
    Sync --> IDB["IndexedDB Persistence (db.js · gramledger-v1)"]

    IDB --> Merchants[("merchants")]
    IDB --> Txns[("ledger_txns")]
    IDB --> Queue[("sync_queue (simulated local sync)")]
    IDB --> Keys[("device_keys (non-extractable privateKey)")]
    IDB --> ConfirmStore[("confirmations (signed signature + entry hash)")]

    Agent -. "Optional sessionStorage endpoint (falls back offline)" .-> RemoteAPI["External LLM Endpoint"]
```

---

## 2-Minute Jury Demo Script

1. **Offline Entry & Demo Cap Guard (`0:00–0:25`):** Press `O` to switch to `OFFLINE`. Tap **उधार दें / Give Credit**, enter `Asha Devi`, `800`, `UPI`, `UTR776655`, and observe the non-blocking offline UPI cap alert (`₹500/txn` local demo guardrail) plus `Offline UPI Cap: ₹X / ₹2,000` meter in the Sync Queue rail; mark `Queue for Online UPI` or record a `₹400` credit to see the meter update cleanly.
2. **Customer Confirmation (`0:25–0:50`):** Every credit entry opens the full-screen Hindi/English confirmation page. Confirm **I Agree** stays disabled until a non-empty signature is drawn on the pad (or click **Skip** to mark `UNCONFIRMED`), then sign and press **मैं सहमत हूँ · I Agree & Confirm** to store the device-signed `confirmations` record offline.
3. **Offline Reload Proof (`0:50–1:05`):** Reload the page while offline. [sw.js](./sw.js) serves the cached app shell, `IndexedDB` retains all blocks and confirmations, and [app.js](./app.js) re-verifies every hash and signature on load.
4. **Simulated Sync & Conflict Diff (`1:05–1:25`):** Press `O` to return `ONLINE` and watch `PENDING` entries reconcile locally via simulated sync. Click **Inject Conflict** to trigger a duplicate-UTR collision, click **Inspect Diff** to view the 2-column `Local Device` vs `Remote State` comparison, and resolve via **Void Duplicate**.
5. **Tamper Detection, Receipt Verifier & Copilot (`1:25–1:50`):** Open `TX-0004` in `#inspector-drawer`, click **Copy Signed Receipt**, verify it offline in **Verify Receipt** (`AUTHENTIC SIGNATURE` vs 1-char edit `FORGED / TAMPERED`), then click **Simulate Tamper** (`BROKEN AT TX-0004` / `CONFIRM INVALID`) and **Restore Record** (`VALID` / `CONFIRMED`). Press `A` for **Ledger Copilot** (`Health Check` 4-step tool trace) and toggle **हिं** for full Hindi localization.
6. **CSV/JSON Export & Clean Reset (`1:50–2:00`):** Click **Export CSV** (UTF-8 BOM for Excel/Tally with formula neutralization) or **Diagnostics**, then click **Reset Demo Data** -> **Confirm Reset?**.

---

## Tech Stack & How to Run

- **Frontend & Storage:** Vanilla HTML5, CSS3, ES6+ JavaScript modules ([index.html](./index.html), [styles.css](./styles.css), [app.js](./app.js), [db.js](./db.js), [sync.js](./sync.js), [agent.js](./agent.js)) — zero UI frameworks, zero external icon packs, zero CDN dependencies.
- **Cryptography & Offline PWA:** Native Web Crypto API (`SHA-256` hash chaining + non-extractable `ECDSA P-256` device keys), `IndexedDB` (`gramledger-v1`), Cache-First Service Worker ([sw.js](./sw.js)), [manifest.webmanifest](./manifest.webmanifest).
- **Automated Checks & CI:** Node built-in `node:test` + `node:assert/strict` ([tests/gramledger.test.mjs](./tests/gramledger.test.mjs)) and GitHub Actions ([.github/workflows/ci.yml](./.github/workflows/ci.yml)).

```bash
# Serve locally (ES modules + Service Worker require HTTP/HTTPS)
python -m http.server 8080
# or
npx serve .

# Run syntax checks & zero-dependency test suite
node --check db.js && node --check sync.js && node --check agent.js && node --check app.js && node --check sw.js
node --test tests/gramledger.test.mjs
```

---

## Limits

- **Sync is simulated locally:** `flushSyncQueue()` in [sync.js](./sync.js) simulates queue reconciliation and duplicate-UTR conflict detection inside browser `IndexedDB`. There is no backend database, banking server, or NPCI/UPI integration.
- **A signature does not prove identity:** The ECDSA P-256 device signature proves that a transaction or confirmation record was signed on that browser/device and binds the drawn signature image to `entryId`, `borrower`, `amount`, and `date`. It does **not** prove the physical customer's identity or prevent a device holder from drawing a signature themselves.
- **Local demo UPI caps:** The `₹500/txn`, `₹2,000` pending, and `₹4,000` daily offline UPI guardrails are configurable demonstration limits, not a regulatory or certified payment implementation.
- **Device-bound storage:** Clearing browser site data removes `IndexedDB` and non-extractable `device_keys` unless exported beforehand via JSON/CSV.
