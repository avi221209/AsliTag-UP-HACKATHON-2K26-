# GramLedger Design System

**Project:** GramLedger — Offline-First Rural Micro-Credit & UPI Sync Ledger (Hack Uttar Pradesh 2026)  
**Aesthetic Direction:** Sunlit utilitarian field instrument meets a physical banking passbook. High contrast, zero visual noise, deterministic numeric alignment, and crisp `1px` structural hairlines.

---

## 1. Visual Principles & Anti-Patterns

### Core Principles
1. **Immediate Operational Utility:** The application opens directly into the working ledger workspace—no marketing hero, splash banner, or decorative filler.
2. **Passbook Density & Scannability:** Every row, balance readout, and sync token is structured for rapid field verification under bright outdoor sunlight.
3. **Zero-Jitter Numeric Precision:** Every currency amount (`₹`), timestamp, cryptographic hash, and sync token uses `tabular-nums` monospace typography so columns never shift when values update.
4. **Hairline Structure over Depth:** Spatial hierarchy is achieved through `1px` solid borders (`#E2E2DE`) and subtle surface shifts (`#F7F7F5` canvas vs. `#FFFFFF` ledger rows), never heavy drop shadows.
5. **Keyboard & Touch Ready:** Primary ledger actions have generous padding and clear focus rings (`2px solid #18181B`), supporting rapid field entry on mobile touchscreens and desktop keyboards (`/` search, `N` new entry).

### Strictly Prohibited
- **No** purple, indigo, or blue neon gradients.
- **No** glassmorphism (`backdrop-filter: blur`), translucent overlays, or glowing borders.
- **No** dark-mode floating rounded cards.
- **No** external icon fonts, CDNs, or third-party UI CSS frameworks (all icons are minimal inline `<svg>` primitives on a `16px`/`20px` grid).

---

## 2. Color Tokens

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F7F7F5` | Warm sunlit paper workspace background |
| `--bg-surface` | `#FFFFFF` | Pure white ledger rows, inputs, and active panels |
| `--bg-subtle` | `#EFEFEA` | Table header bands, inactive tabs, keyboard hint badges |
| `--border-hairline` | `#E2E2DE` | Primary `1px` structural dividers and cell borders |
| `--border-strong` | `#C8C8C2` | Interactive control borders and hover dividers |
| `--ink-primary` | `#18181B` | Deep charcoal primary text, headings, and primary CTA fill |
| `--ink-secondary` | `#52525B` | Muted slate labels, column headers, and metadata |
| `--ink-muted` | `#71717A` | Placeholders and secondary timestamps |
| `--accent-emerald` | `#0F766E` | Verified / Synced / Credit Repaid / Hash-Valid state |
| `--accent-emerald-bg` | `#F0FDFA` | Subtle tint for verified status badges |
| `--accent-emerald-border` | `#99F6E4` | Hairline border for verified status badges |
| `--accent-amber` | `#B45309` | Offline / Pending Sync / Unverified / Conflict state |
| `--accent-amber-bg` | `#FFFBEB` | Subtle tint for pending/offline status badges |
| `--accent-amber-border` | `#FDE68A` | Hairline border for pending/offline status badges |

> **Color Discipline:** Only **Verified Emerald (`#0F766E`)** and **Pending/Offline Amber (`#B45309`)** are permitted as chromatic accents across the entire application.

---

## 3. Typography Scale

### Font Stacks
- **Sans-Serif (`--font-sans`):** `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` — used for navigation, labels, customer names, and buttons.
- **Monospace (`--font-mono`):** `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace` — **mandatory** for all `₹` amounts, balances, UPI references, timestamps, SHA-256 hash slices, and sync sequence numbers.

### Numeric Rules
```css
font-family: var(--font-mono);
font-variant-numeric: tabular-nums;
font-feature-settings: "tnum" 1, "zero" 1;
```

### Type Scale
| Role | Size | Weight | Line Height | Tracking |
| :--- | :--- | :--- | :--- | :--- |
| Instrument Title | `1rem` (`16px`) | `700` | `1.2` | `-0.015em` |
| KPI / Balance Readout | `1.375rem` (`22px`) | `600` | `1.15` | `-0.02em` |
| Section Header | `0.8125rem` (`13px`) | `600` | `1.3` | `0.02em` (uppercase labels: `0.06em`) |
| Ledger Cell / Body | `0.875rem` (`14px`) | `400–500` | `1.4` | `0` |
| Micro Label / Hash Token | `0.75rem` (`12px`) | `500` | `1.35` | `0.02em` |

---

## 4. Spacing, Radii & Elevation

- **Base Grid:** `4px` (`0.25rem`).
- **Spacing Scale:** `--space-1` (`4px`), `--space-2` (`8px`), `--space-3` (`12px`), `--space-4` (`16px`), `--space-5` (`20px`), `--space-6` (`24px`), `--space-8` (`32px`).
- **Border Radii:** Tight, utilitarian corners only:
  - `--radius-xs`: `2px` (hash tokens, keyboard shortcuts)
  - `--radius-sm`: `4px` (buttons, inputs, status badges, panels)
  - `--radius-md`: `6px` (workspace containers)
- **Elevation:** Flat `1px solid var(--border-hairline)` everywhere. Focus states use `outline: 2px solid var(--ink-primary); outline-offset: 2px;`.

---

## 5. Layout Architecture (Mobile-First)

1. **Top Instrument Bar (`header.instrument-bar`):** Sticky `48px`–`56px` utility bar containing the `GramLedger` mark, active branch/agent ID, live Online/Offline indicator pill, pending sync counter, and `Sync Now` action.
2. **Summary Telemetry Strip (`section.telemetry-strip`):** 4-column responsive grid (2x2 on mobile, 4x1 on desktop) showing:
   - Outstanding Credit (`₹`)
   - Collected Today (`₹`)
   - Pending Offline Queue (`count`)
   - Chain Head Hash (`8-char mono digest`)
3. **Operational Workspace (`main.workspace-grid`):**
   - **Primary Column (Ledger & Entry):**
     - **Quick Transaction Bar / Form (`section.entry-panel`):** Generous padding around primary actions (`+ Issue Credit`, `+ Record Repayment`), borrower selector/input, rupee amount, and payment rail (`Cash` / `UPI`).
     - **Ledger Filter & Search Toolbar:** Search by borrower/phone/UPI ref + filter tabs (`All`, `Pending Sync`, `Conflicts`, `Verified`).
     - **Passbook Ledger Table (`section.ledger-panel`):** Stacked passbook cards/rows on narrow mobile screens (`< 768px`) transitioning cleanly into a full hairline-bordered tabular ledger on tablet/desktop (`>= 768px`).
   - **Secondary Column (`aside.sync-inspector`):**
     - **Sync Queue & Cryptographic Chain:** Displays offline queue state, hash-chain verification status, and conflict resolution slot. Collapses below the ledger on mobile and docks as a `340px` right rail on wide desktop (`>= 1080px`).
