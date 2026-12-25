# GramLedger Design System (Digital Bahi-Khata)

**Project:** GramLedger — Offline-First Rural Micro-Credit & UPI Sync Ledger (Hack Uttar Pradesh 2026)  
**Aesthetic Direction:** Traditional Indian *Bahi-Khata* ledger cover & ruled khata paper rendered as a crisp, high-contrast, utilitarian mobile-first financial register.

---

## 1. Visual Principles & Constraints

1. **Deep Red Cloth Cover Header (`header.instrument-bar`):** Deep crimson woven cloth aesthetic (`#7A161E`) bound with a cream/gold stitched hem (`#E6C16E`) and crisp parchment header controls (`#FFF8EC`).
2. **Cream Ruled-Paper Ledger & Navy Fountain Ink:** Warm desk canvas (`#F3E9D2`), cream ruled ledger sheets (`#FFFDF5`), subtle horizontal ink rulings (`#D3DFEE`), crimson double column dividers (`#B8423F`), and high-contrast deep navy ink (`#14224A`).
3. **Name Left, Amount Right Column:** Every passbook line renders borrower identity and status on the left side and rupee figures right-aligned inside a red-ruled right column using `tabular-nums` monospace.
4. **Ink-Stamped Customer Confirmations:** `CONFIRMED` credit entries carry a green ink rubber stamp (`#166534`), and `UNCONFIRMED` entries carry a dashed amber ink stamp (`#92400E` / `#B45309`).
5. **Bottom Thumb Dock (`khata-bottom-dock`):** Persistent dual `54px` (`>=44px`) bottom buttons (**उधार दें / Give Credit** and **पैसे मिले / Got Payment**) open the existing voucher entry form (`#ledger-entry-form`).
6. **Zero Dependencies:** Pure CSS and minimal inline `<svg>` only — zero external icon fonts, CDNs, raster images, glassmorphism, or dark glowing cards.

---

## 2. Color Tokens

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F3E9D2` | Warm desk surface behind ledger book |
| `--bg-surface` | `#FFFDF5` | Cream ruled ledger paper panels & rows |
| `--bg-subtle` | `#F4EAD2` | Summary header bands & dock background |
| `--cloth-red` | `#7A161E` | Deep red cloth-style top bar & Give Credit CTA |
| `--cloth-thread` | `#E6C16E` | Stitched brass/gold book-binding edge |
| `--paper-rule` | `#D3DFEE` | Ruled horizontal ledger ink lines |
| `--khata-rule-red` | `#B8423F` | Vertical khata margin & right amount column rule |
| `--ink-primary` | `#14224A` | Deep navy primary fountain ink (names & amounts) |
| `--ink-secondary` | `#2B3E6B` | Secondary navy metadata & column labels |
| `--accent-emerald` | `#166534` | `CONFIRMED` green ink stamp & Online/Synced status |
| `--accent-amber` | `#92400E` | `UNCONFIRMED` amber ink stamp & Offline/Pending status |
| `--status-red` | `#991B1B` | Conflict diffs & verification failure alerts |

---

## 3. Touch Targets, Typography & Book-Page Signing

- **Minimum Interactive Size:** All buttons, header controls, language toggles (`EN | हिं`), filter tabs, interactive chips, and inputs maintain `min-height: 44px` (`54px` on the primary bottom action dock).
- **Devanagari Readability:** `html[lang="hi"]` applies `line-height: 1.65` with unclipped label wrapping and `0` letter-spacing distortion.
- **Rupee & Hash Precision:** Strict `tabular-nums` monospace (`--font-mono`) on all currency amounts, TX IDs, timestamps, and cryptographic digests.
- **Signature Screen (`#customer-confirm-screen`):** Styled like signing an open page in the physical ledger—red cloth header, crimson margin line, ruled summary rows, and a ruled cream `<canvas>` signature pad capturing navy ink strokes.
