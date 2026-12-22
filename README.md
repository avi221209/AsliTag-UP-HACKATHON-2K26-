# GramLedger — Offline-First Rural Micro-Credit & UPI Sync Ledger

Built for **Hack Uttar Pradesh 2026** using strictly vanilla HTML5, CSS3, and modular ES6+ JavaScript—zero UI frameworks, zero external icon packs, and zero CDN dependencies.

## Architecture Note

GramLedger operates completely backend-less in the browser via an append-only local-first ledger pipeline:

1. **IndexedDB Persistence (`db.js` — `gramledger-v1`)**
   - `merchants`: Borrower / rural khata accounts with live outstanding, credit, and repayment balances derived from non-voided transactions.
   - `ledger_txns`: Append-only micro-credit (`CREDIT`) and settlement (`REPAYMENT`) blocks indexed by sequence number, merchant, reference, sync status, and SHA-256 hash.
   - `sync_queue`: Outbound queue holding `PENDING_SYNC` items created offline and `CONFLICT` items awaiting operator resolution.
2. **Tamper-Evident SHA-256 Hash Chain (`sync.js`)**
   - Every local entry computes `SHA-256(previousHash + "|" + canonicalPayload + "|" + timestamp)` via the native Web Crypto API (`crypto.subtle.digest`), anchored to a 64-zero genesis hash.
   - `verifyHashChain()` re-computes and validates every block from genesis to head so any out-of-band IndexedDB modification is flagged immediately.
3. **Offline Mode, Auto-Reconnect & Deterministic Conflict Resolution (`app.js`, `sync.js`)**
   - Tracks real browser `navigator.onLine` / `online` / `offline` events alongside a manual **Offline Mode** header switch for live demos.
   - While offline, entries commit immediately to IndexedDB, enqueue in `sync_queue` as `PENDING_SYNC`, and issue an 8-character cryptographic receipt hash.
   - On reconnect or **Sync Now**, the queue checks for duplicate UPI UTR / voucher collisions. Use **Inject Conflict** to stage a colliding UTR entry and resolve it deterministically via **Keep Local** or **Void Duplicate** without breaking historical chain hashes.

## Project Structure

- `DESIGN_SYSTEM.md` — Sunlit utilitarian palette tokens, tabular monospace rules, and layout standards.
- `index.html` — Mobile-first operational ledger workspace with inline geometric SVGs.
- `styles.css` — CSS design tokens, `1px` hairline layout primitives, and responsive passbook breakpoints.
- `db.js` — IndexedDB wrapper and atomic multi-store transaction helpers.
- `sync.js` — Web Crypto SHA-256 chaining, integrity verifier, sync queue processor, and conflict injector/resolver.
- `app.js` — Reactive UI state, connectivity handlers, and keyboard shortcuts (`/` search, `N` new entry).

## Running Locally

Serve the project directory over a local static HTTP server (required for ES modules and Web Crypto / IndexedDB origin scoping):

```bash
npx serve .
# or
python -m http.server 8080
```
