# GramLedger Design System (Teal Digital Bahi-Khata)

**Project:** GramLedger — Offline-First Rural Micro-Credit & UPI Sync Ledger (Hack Uttar Pradesh 2026)  
**Aesthetic Direction:** High-contrast Indian *Bahi-Khata* digital ledger using Deep Forest Teal (`#0B4F4A`), Marigold Gold (`#FFB000`), and Mint Cream (`#EAF7F0`).

---

## 1. Brand Assets & Principles

1. **Brand Mark & Wordmark:** Uses [`assets/gramledger-icon-teal.svg`](./assets/gramledger-icon-teal.svg) (favicon, manifest, confirmation header) and [`assets/gramledger-logo-teal.svg`](./assets/gramledger-logo-teal.svg) (header wordmark on high-contrast `#EAF7F0` plate and README).
2. **Deep Teal Header (`header.instrument-bar`):** `#0B4F4A` woven band framed with a `#FFB000` marigold highlight strip and `#EAF7F0` controls.
3. **Mint-Cream & White Ruled Ledger:** `#EAF7F0` canvas, `#FFFFFF` ruled ledger rows (`#C8E0D4` horizontal rules), double vertical `#0B4F4A` right amount column divider, and deep `#0B4F4A` ledger ink (`9.41:1` contrast).
4. **Name Left, Amount Right Column:** Borrower identity and status stamps appear on the left; rupee amounts align right inside the ruled right column in `tabular-nums` monospace.
5. **Ink-Stamped Confirmations:** `CONFIRMED` uses a green ink rubber stamp (`#166534` on `#F0FDF4`); `UNCONFIRMED` uses an amber stamp (`#7C4A00` ink on `#FFFBEB` with `#8A5A00` dashed border).
6. **Bottom Thumb Dock (`khata-bottom-dock`):** Fixed `54px` buttons (**उधार दें / Give Credit** in `#0B4F4A`/`#EAF7F0` and **पैसे मिले / Got Payment** in `#FFB000`/`#073834`) open the existing voucher form.

---

## 2. Color Tokens & Verified WCAG Contrast

| Token / Purpose | Hex | Contrast Pairing |
| :--- | :--- | :--- |
| `--bg-canvas` | `#EAF7F0` | Mint cream background canvas |
| `--bg-surface` | `#FFFFFF` | Clean ledger paper (`#0B4F4A` ink = `9.41:1`) |
| `--brand-teal` / `--ink-primary` | `#0B4F4A` | `#0B4F4A` on `#EAF7F0` (`8.54:1`), on `#FFB000` (`5.14:1`) |
| `--accent-gold` | `#FFB000` | `#073834` ink on `#FFB000` (`7.06:1`) |
| `--accent-emerald` | `#166534` | `CONFIRMED` green ink stamp on `#F0FDF4` (`6.81:1`) |
| `--accent-amber` | `#7C4A00` | `UNCONFIRMED` amber stamp on `#FFFBEB` (`7.14:1`) |

---

## 3. Touch Targets, Hindi Readability & Book-Page Signing

- **Minimum Target Height:** All buttons, header controls, language switches (`EN | हिं`), filter tabs, interactive chips, and inputs maintain `min-height: 44px` (`54px` bottom dock).
- **Devanagari Typography:** `html[lang="hi"]` enforces `line-height: 1.65` with unclipped label wrapping.
- **Book-Page Signature Screen:** `#customer-confirm-screen` frames `#confirm-sig-pad` with `#0B4F4A` double left margins and `#CBE3D7` ruled ink lines, capturing `#073330` teal pen strokes.
