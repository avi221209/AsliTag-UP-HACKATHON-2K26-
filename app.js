/**
 * GramLedger — Operational Ledger Application Controller
 *
 * Wires IndexedDB (`db.js`) and SHA-256 cryptographic sync (`sync.js`) to the
 * sunlit utilitarian passbook UI, including the slide-over hash/payload
 * Inspector Drawer, keyboard shortcuts, and mobile-first passbook rows.
 */

import { listLedgerEntries, listMerchants, listSyncQueue, openLedgerDB } from './db.js';
import {
  buildCanonicalPayload,
  computeEntryHash,
  ensureInitialSeed,
  flushSyncQueue,
  GENESIS_HASH,
  injectMockConflict,
  recordTransaction,
  resolveConflict,
  verifyHashChain,
} from './sync.js';

const OFFLINE_PREF_KEY = 'gramledger:manualOffline';

function readManualOfflinePref() {
  try {
    return window.sessionStorage.getItem(OFFLINE_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeManualOfflinePref(value) {
  try {
    window.sessionStorage.setItem(OFFLINE_PREF_KEY, String(Boolean(value)));
  } catch {
    // Ignore storage restriction errors in sandboxed contexts
  }
}

const state = {
  browserOnline: navigator.onLine,
  manualOffline: readManualOfflinePref(),
  isSubmitting: false,
  filter: 'ALL',
  search: '',
  selectedTxnId: null,
  txns: [],
  merchants: [],
  queue: [],
  chainStatus: {
    valid: true,
    verifiedCount: 0,
    totalCount: 0,
    brokenAtSeq: null,
    headHash: GENESIS_HASH,
  },
};

const el = {
  networkPill: document.getElementById('network-status-pill'),
  networkLabel: document.getElementById('network-status-label'),
  toggleOfflineBtn: document.getElementById('toggle-offline-btn'),
  toggleOfflineLabel: document.getElementById('toggle-offline-label'),
  syncNowBtn: document.getElementById('sync-now-btn'),
  headerPendingCount: document.getElementById('header-pending-count'),

  kpiOutstanding: document.getElementById('kpi-outstanding'),
  kpiRepaid: document.getElementById('kpi-repaid'),
  kpiPending: document.getElementById('kpi-pending'),
  kpiChainHead: document.getElementById('kpi-chain-head'),

  entryForm: document.getElementById('ledger-entry-form'),
  borrowerInput: document.getElementById('borrower-name'),
  merchantSuggestions: document.getElementById('merchant-suggestions'),
  amountInput: document.getElementById('entry-amount'),
  railSelect: document.getElementById('entry-rail'),
  refInput: document.getElementById('entry-ref'),

  receiptBanner: document.getElementById('receipt-banner'),
  receiptMessage: document.getElementById('receipt-message'),
  receiptHash: document.getElementById('receipt-hash'),

  ledgerRowCount: document.getElementById('ledger-row-count'),
  ledgerTbody: document.getElementById('ledger-tbody'),
  ledgerSearch: document.getElementById('ledger-search'),
  filterTabs: document.querySelectorAll('.tab-btn'),

  injectConflictBtn: document.getElementById('inject-conflict-btn'),
  queueBadge: document.getElementById('queue-badge'),
  syncQueueList: document.getElementById('sync-queue-list'),

  verifyChainBtn: document.getElementById('verify-chain-btn'),
  chainIntegrityBadge: document.getElementById('chain-integrity-badge'),
  chainIntegrityLabel: document.getElementById('chain-integrity-label'),
  inspectorLatestHash: document.getElementById('inspector-latest-hash'),
  chainBlockCount: document.getElementById('chain-block-count'),

  merchantCountBadge: document.getElementById('merchant-count-badge'),
  merchantList: document.getElementById('merchant-list'),

  drawerBackdrop: document.getElementById('drawer-backdrop'),
  drawer: document.getElementById('inspector-drawer'),
  drawerTitle: document.getElementById('drawer-title'),
  drawerStatusSlot: document.getElementById('drawer-status-slot'),
  drawerBody: document.getElementById('drawer-body'),
  drawerCloseBtn: document.getElementById('drawer-close-btn'),
  drawerPrevBtn: document.getElementById('drawer-prev-btn'),
  drawerNextBtn: document.getElementById('drawer-next-btn'),
  drawerCopyJsonBtn: document.getElementById('drawer-copy-json-btn'),
};

function isEffectivelyOnline() {
  return state.browserOnline && !state.manualOffline;
}

function formatINR(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatTimestamp(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function mapStatusMeta(syncStatus) {
  if (syncStatus === 'VERIFIED') return { label: 'SYNCED', tone: 'emerald' };
  if (syncStatus === 'CONFLICT') return { label: 'CONFLICT', tone: 'amber' };
  if (syncStatus === 'VOIDED') return { label: 'VOIDED', tone: 'muted' };
  return { label: 'PENDING', tone: 'amber' };
}

function createStatusBadge(label, tone) {
  const badge = document.createElement('span');
  badge.className = `status-badge status-badge--${tone}`;

  const dot = document.createElement('span');
  dot.className = 'status-dot';
  dot.setAttribute('aria-hidden', 'true');

  const text = document.createElement('span');
  text.textContent = label;

  badge.append(dot, text);
  return badge;
}

function createEmptyIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('empty-state__icon');

  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('x', '3');
  rect.setAttribute('y', '3');
  rect.setAttribute('width', '14');
  rect.setAttribute('height', '14');
  rect.setAttribute('rx', '2');
  rect.setAttribute('stroke', 'currentColor');
  rect.setAttribute('stroke-width', '1.5');

  const line1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  line1.setAttribute('x1', '6');
  line1.setAttribute('y1', '8');
  line1.setAttribute('x2', '14');
  line1.setAttribute('y2', '8');
  line1.setAttribute('stroke', 'currentColor');
  line1.setAttribute('stroke-width', '1.5');

  const line2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  line2.setAttribute('x1', '6');
  line2.setAttribute('y1', '12');
  line2.setAttribute('x2', '11');
  line2.setAttribute('y2', '12');
  line2.setAttribute('stroke', 'currentColor');
  line2.setAttribute('stroke-width', '1.5');

  svg.append(rect, line1, line2);
  return svg;
}

function showReceiptBanner(message, shortHash, tone = 'amber') {
  el.receiptBanner.hidden = false;
  el.receiptBanner.className = `receipt-banner receipt-banner--${tone}`;
  el.receiptMessage.textContent = message;
  el.receiptHash.textContent = shortHash ? `SHA256: ${shortHash}` : '';
  el.receiptHash.hidden = !shortHash;
}

async function runSafely(contextLabel, task) {
  try {
    return await task();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[GramLedger] ${contextLabel}:`, error);
    showReceiptBanner(`${contextLabel}: ${detail}`, '', 'amber');
    return undefined;
  }
}

function renderNetworkStatus() {
  const online = isEffectivelyOnline();

  el.networkPill.className = `status-badge ${online ? 'status-badge--emerald' : 'status-badge--amber'}`;
  el.networkLabel.textContent = online ? 'ONLINE' : 'OFFLINE';
  el.networkPill.title = online
    ? 'Connected'
    : !state.browserOnline
      ? 'Browser network offline'
      : 'Simulated offline mode active';

  el.toggleOfflineBtn.setAttribute('aria-pressed', String(state.manualOffline));
  el.toggleOfflineLabel.textContent = state.manualOffline ? 'Go Online' : 'Offline Mode';
}

function renderTelemetry() {
  let totalCredit = 0;
  let totalRepaid = 0;
  for (const merchant of state.merchants) {
    totalCredit += Number(merchant.totalCredit || 0);
    totalRepaid += Number(merchant.totalRepaid || 0);
  }
  const outstanding = Math.max(0, totalCredit - totalRepaid);
  const queueCount = state.queue.length;

  el.kpiOutstanding.textContent = formatINR(outstanding);
  el.kpiRepaid.textContent = formatINR(totalRepaid);
  el.kpiPending.textContent = String(queueCount);
  el.headerPendingCount.textContent = `(${queueCount})`;

  const head = state.chainStatus.headHash || GENESIS_HASH;
  el.kpiChainHead.textContent = head.slice(0, 8);
  el.inspectorLatestHash.textContent = head.slice(0, 16);
  el.chainBlockCount.textContent = `${state.chainStatus.verifiedCount} / ${state.chainStatus.totalCount}`;

  if (state.chainStatus.valid) {
    el.chainIntegrityBadge.className = 'status-badge status-badge--emerald';
    el.chainIntegrityLabel.textContent = 'VALID';
  } else {
    el.chainIntegrityBadge.className = 'status-badge status-badge--amber';
    el.chainIntegrityLabel.textContent = 'TAMPERED';
  }
}

function getFilteredTxns() {
  const query = state.search.trim().toLowerCase();

  return [...state.txns]
    .sort((a, b) => b.seq - a.seq)
    .filter((txn) => {
      if (state.filter === 'PENDING' && txn.syncStatus !== 'PENDING_SYNC') return false;
      if (state.filter === 'CONFLICT' && txn.syncStatus !== 'CONFLICT') return false;
      if (state.filter === 'VERIFIED' && txn.syncStatus !== 'VERIFIED') return false;

      if (!query) return true;
      const haystack = [
        txn.id,
        txn.borrowerName,
        txn.khataCode,
        txn.reference,
        txn.rail,
        txn.hash,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
}

function renderLedgerTable() {
  const filtered = getFilteredTxns();
  el.ledgerRowCount.textContent = `${filtered.length} ${filtered.length === 1 ? 'ENTRY' : 'ENTRIES'}`;
  el.ledgerTbody.replaceChildren();

  if (!filtered.length) {
    const emptyRow = document.createElement('tr');
    const emptyCell = document.createElement('td');
    emptyCell.colSpan = 6;

    const box = document.createElement('div');
    box.className = 'empty-state';

    const title = document.createElement('p');
    title.className = 'empty-state__title';
    title.textContent = state.txns.length
      ? 'No matching ledger entries'
      : 'No transactions recorded yet';

    const desc = document.createElement('p');
    desc.className = 'empty-state__desc';
    desc.textContent = state.txns.length
      ? 'Adjust the active status filter or search query.'
      : 'Use New Transaction above to issue credit or record a repayment.';

    box.append(createEmptyIcon(), title, desc);

    if (state.filter !== 'ALL' || state.search.trim() !== '') {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn--sm';
      resetBtn.textContent = 'Clear Filters';
      resetBtn.addEventListener('click', () => {
        state.filter = 'ALL';
        state.search = '';
        el.ledgerSearch.value = '';
        el.filterTabs.forEach((t) => {
          t.setAttribute('aria-selected', String(t.dataset.filter === 'ALL'));
        });
        renderLedgerTable();
      });
      box.appendChild(resetBtn);
    }

    emptyCell.appendChild(box);
    emptyRow.appendChild(emptyCell);
    el.ledgerTbody.appendChild(emptyRow);
    return;
  }

  for (const txn of filtered) {
    const tr = document.createElement('tr');
    tr.className = `ledger-row${state.selectedTxnId === txn.id ? ' is-selected' : ''}`;
    tr.tabIndex = 0;
    tr.setAttribute('aria-label', `Inspect ${txn.id} for ${txn.borrowerName}`);

    tr.addEventListener('click', () => {
      void runSafely('Inspect block', () => openInspector(txn.id));
    });
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void runSafely('Inspect block', () => openInspector(txn.id));
      }
    });

    const tdTime = document.createElement('td');
    tdTime.className = 'col-time mono cell-meta';
    tdTime.textContent = formatTimestamp(txn.timestamp);

    const tdBorrower = document.createElement('td');
    tdBorrower.className = 'col-borrower';
    const nameEl = document.createElement('strong');
    nameEl.textContent = txn.borrowerName;
    if (txn.syncStatus === 'VOIDED') nameEl.className = 'cell-voided';
    const metaEl = document.createElement('div');
    metaEl.className = 'cell-meta mono';
    metaEl.textContent = `${txn.id} · ${txn.khataCode}`;
    tdBorrower.append(nameEl, metaEl);

    const tdRef = document.createElement('td');
    tdRef.className = 'col-ref mono cell-meta';
    tdRef.textContent = `${txn.rail} · ${txn.reference}`;

    const tdStatus = document.createElement('td');
    tdStatus.className = 'col-status';
    const statusMeta = mapStatusMeta(txn.syncStatus);
    tdStatus.appendChild(createStatusBadge(statusMeta.label, statusMeta.tone));

    const tdHash = document.createElement('td');
    tdHash.className = 'col-hash';
    const hashChip = document.createElement('span');
    hashChip.className = 'hash-chip mono';
    hashChip.title = txn.hash;
    hashChip.textContent = txn.shortHash;
    tdHash.appendChild(hashChip);

    const tdAmount = document.createElement('td');
    const isRepay = txn.type === 'REPAYMENT';
    tdAmount.className = `col-amount mono ${isRepay ? 'cell-amount--repay' : 'cell-amount--credit'}${txn.syncStatus === 'VOIDED' ? ' cell-voided' : ''}`;
    tdAmount.textContent = `${isRepay ? '+' : '-'} ${formatINR(txn.amount)}`;

    tr.append(tdTime, tdBorrower, tdRef, tdStatus, tdHash, tdAmount);
    el.ledgerTbody.appendChild(tr);
  }
}

function renderSyncQueue() {
  const count = state.queue.length;
  const conflictCount = state.queue.filter((q) => q.status === 'CONFLICT').length;

  el.queueBadge.replaceChildren();
  const dot = document.createElement('span');
  dot.className = 'status-dot';
  dot.setAttribute('aria-hidden', 'true');
  const badgeText = document.createElement('span');

  if (count === 0) {
    el.queueBadge.className = 'status-badge status-badge--emerald';
    badgeText.textContent = 'CLEAR';
  } else if (conflictCount > 0) {
    el.queueBadge.className = 'status-badge status-badge--amber';
    badgeText.textContent = 'CONFLICT';
  } else {
    el.queueBadge.className = 'status-badge status-badge--amber';
    badgeText.textContent = 'PENDING';
  }
  el.queueBadge.append(dot, badgeText);

  el.syncQueueList.replaceChildren();

  if (!count) {
    const li = document.createElement('li');
    const box = document.createElement('div');
    box.className = 'empty-state';
    const title = document.createElement('p');
    title.className = 'empty-state__title';
    title.textContent = 'Queue clear';
    const desc = document.createElement('p');
    desc.className = 'empty-state__desc';
    desc.textContent = 'All local entries are verified and synced.';
    box.append(createEmptyIcon(), title, desc);
    li.appendChild(box);
    el.syncQueueList.appendChild(li);
    return;
  }

  for (const item of state.queue) {
    const li = document.createElement('li');
    li.className = 'queue-item';

    const top = document.createElement('div');
    top.className = 'queue-item__top';

    const title = document.createElement('strong');
    title.className = 'mono';
    title.textContent = `${item.txnId} · ${item.borrowerName}`;

    const metaBadge = mapStatusMeta(item.status);
    top.append(title, createStatusBadge(metaBadge.label, metaBadge.tone));

    const meta = document.createElement('div');
    meta.className = 'queue-item__meta';
    const leftText = document.createElement('span');
    leftText.className = 'mono';
    leftText.textContent = `${item.rail} · ${formatINR(item.amount)}`;
    const hashChip = document.createElement('span');
    hashChip.className = 'hash-chip mono';
    hashChip.textContent = item.shortHash;
    meta.append(leftText, hashChip);

    li.append(top, meta);

    if (item.status === 'CONFLICT') {
      const reason = document.createElement('div');
      reason.className = 'conflict-reason';
      reason.textContent = item.conflictReason || 'Duplicate UTR collision detected.';

      const actions = document.createElement('div');
      actions.className = 'queue-item__actions';

      const keepBtn = document.createElement('button');
      keepBtn.type = 'button';
      keepBtn.className = 'btn btn--sm btn--emerald';
      keepBtn.textContent = 'Keep Local';
      keepBtn.addEventListener('click', () => {
        void runSafely('Resolve conflict', () => handleResolveConflict(item.id, 'KEEP_LOCAL'));
      });

      const voidBtn = document.createElement('button');
      voidBtn.type = 'button';
      voidBtn.className = 'btn btn--sm';
      voidBtn.textContent = 'Void Duplicate';
      voidBtn.addEventListener('click', () => {
        void runSafely('Resolve conflict', () => handleResolveConflict(item.id, 'VOID_DUPLICATE'));
      });

      const inspectBtn = document.createElement('button');
      inspectBtn.type = 'button';
      inspectBtn.className = 'btn btn--sm';
      inspectBtn.textContent = 'Inspect Diff';
      inspectBtn.addEventListener('click', () => {
        void runSafely('Inspect conflict', () => openInspector(item.txnId));
      });

      actions.append(keepBtn, voidBtn, inspectBtn);
      li.append(reason, actions);
    }

    el.syncQueueList.appendChild(li);
  }
}

function renderMerchants() {
  el.merchantCountBadge.textContent = `${state.merchants.length} ${state.merchants.length === 1 ? 'KHATA' : 'KHATAS'}`;
  el.merchantList.replaceChildren();
  el.merchantSuggestions.replaceChildren();

  if (!state.merchants.length) {
    const li = document.createElement('li');
    const box = document.createElement('div');
    box.className = 'empty-state';
    const title = document.createElement('p');
    title.className = 'empty-state__title';
    title.textContent = 'No khata accounts';
    box.append(createEmptyIcon(), title);
    li.appendChild(box);
    el.merchantList.appendChild(li);
    return;
  }

  for (const merchant of state.merchants) {
    const opt = document.createElement('option');
    opt.value = merchant.name;
    el.merchantSuggestions.appendChild(opt);

    const li = document.createElement('li');
    li.className = 'merchant-row';

    const left = document.createElement('div');
    const nameEl = document.createElement('strong');
    nameEl.textContent = merchant.name;
    const subEl = document.createElement('div');
    subEl.className = 'cell-meta mono';
    subEl.textContent = `${merchant.khataCode} · Repaid ${formatINR(merchant.totalRepaid)}`;
    left.append(nameEl, subEl);

    const bal = document.createElement('span');
    bal.className = `merchant-balance mono ${merchant.outstanding > 0 ? 'cell-amount--credit' : 'cell-amount--repay'}`;
    bal.textContent = formatINR(merchant.outstanding);

    li.append(left, bal);
    el.merchantList.appendChild(li);
  }
}

function buildDrawerSection(titleText, rightEl = null) {
  const section = document.createElement('section');
  section.className = 'drawer__section';

  const head = document.createElement('div');
  head.className = 'drawer__section-head';
  const titleSpan = document.createElement('span');
  titleSpan.textContent = titleText;
  head.appendChild(titleSpan);
  if (rightEl) head.appendChild(rightEl);

  const body = document.createElement('div');
  body.className = 'drawer__section-body';

  section.append(head, body);
  return { section, body };
}

function createKvRow(label, value, mono = false) {
  const row = document.createElement('div');
  row.className = 'kv-row';
  const k = document.createElement('span');
  k.className = 'kv-label';
  k.textContent = label;
  const v = document.createElement('span');
  v.className = `kv-value${mono ? ' mono' : ''}`;
  v.textContent = value;
  row.append(k, v);
  return row;
}

function createHashBlock(label, value) {
  const wrap = document.createElement('div');
  wrap.className = 'hash-block';
  const lbl = document.createElement('span');
  lbl.className = 'kv-label';
  lbl.textContent = label;
  const code = document.createElement('code');
  code.className = 'hash-code mono';
  code.textContent = value;
  wrap.append(lbl, code);
  return wrap;
}

function findCollidingTxn(txn) {
  const token = String(txn.reference || '').trim().toUpperCase().split(/\s+/)[0];
  if (!token) return null;
  return state.txns.find(
    (other) =>
      other.id !== txn.id &&
      other.syncStatus === 'VERIFIED' &&
      String(other.reference || '').trim().toUpperCase().split(/\s+/)[0] === token
  );
}

function buildSyncPayload(txn, queueItem) {
  return {
    txnId: txn.id,
    seq: txn.seq,
    originNode: txn.originNode,
    merchant: {
      id: txn.merchantId,
      khataCode: txn.khataCode,
      name: txn.borrowerName,
    },
    entry: {
      type: txn.type,
      amountINR: Number(txn.amount).toFixed(2),
      rail: txn.rail,
      reference: txn.reference,
      timestamp: txn.timestamp,
    },
    chain: {
      previousHash: txn.previousHash,
      hash: txn.hash,
    },
    sync: {
      status: txn.syncStatus,
      queueId: queueItem?.id || null,
      attempts: queueItem?.attempts || 0,
      conflictReason: txn.conflictReason || null,
      syncedAt: txn.syncedAt || null,
    },
  };
}

async function openInspector(txnId) {
  const txnIndex = state.txns.findIndex((t) => t.id === txnId);
  if (txnIndex === -1) return;

  const txn = state.txns[txnIndex];
  const queueItem = state.queue.find((q) => q.txnId === txn.id) || null;
  state.selectedTxnId = txn.id;
  renderLedgerTable();

  el.drawerTitle.textContent = `${txn.id} · SEQ #${String(txn.seq).padStart(3, '0')}`;
  const statusMeta = mapStatusMeta(txn.syncStatus);
  el.drawerStatusSlot.replaceChildren(createStatusBadge(statusMeta.label, statusMeta.tone));

  el.drawerBody.replaceChildren();

  // 1. Entry Summary
  const summary = buildDrawerSection('Ledger Entry');
  summary.body.append(
    createKvRow('Borrower', `${txn.borrowerName} (${txn.khataCode})`),
    createKvRow('Type', txn.type, true),
    createKvRow('Amount', `${txn.type === 'REPAYMENT' ? '+' : '-'} ${formatINR(txn.amount)}`, true),
    createKvRow('Rail & Ref', `${txn.rail} · ${txn.reference}`, true),
    createKvRow('Timestamp', formatTimestamp(txn.timestamp), true),
    createKvRow('Origin Node', txn.originNode, true)
  );
  el.drawerBody.appendChild(summary.section);

  // 2. Cryptographic Hash Chain Verification
  const recomputed = await computeEntryHash(
    {
      seq: txn.seq,
      id: txn.id,
      merchantId: txn.merchantId,
      type: txn.type,
      amount: txn.amount,
      rail: txn.rail,
      reference: txn.reference,
    },
    txn.previousHash,
    txn.timestamp
  );
  const expectedPrev = txnIndex === 0 ? GENESIS_HASH : state.txns[txnIndex - 1].hash;
  const blockValid = recomputed === txn.hash && txn.previousHash === expectedPrev;

  const chainBadge = createStatusBadge(blockValid ? 'VALID' : 'MISMATCH', blockValid ? 'emerald' : 'amber');
  const chainSec = buildDrawerSection('SHA-256 Hash Chain', chainBadge);
  const preImage = `${txn.previousHash}|${buildCanonicalPayload(txn)}|${txn.timestamp}`;
  chainSec.body.append(
    createHashBlock('Previous Block Hash', txn.previousHash),
    createHashBlock('Current Block Hash', txn.hash),
    createHashBlock('Canonical Pre-Image', preImage)
  );
  el.drawerBody.appendChild(chainSec.section);

  // 3. Conflict Resolution Diff (if conflict or resolved conflict note present)
  if (txn.syncStatus === 'CONFLICT' || txn.conflictReason) {
    const colliding = findCollidingTxn(txn);
    const diffBadge = createStatusBadge(txn.syncStatus === 'CONFLICT' ? 'CONFLICT' : 'RESOLVED', txn.syncStatus === 'CONFLICT' ? 'amber' : 'emerald');
    const diffSec = buildDrawerSection('Conflict Resolution Diff', diffBadge);

    if (txn.conflictReason) {
      const reason = document.createElement('div');
      reason.className = 'conflict-reason';
      reason.textContent = txn.conflictReason;
      diffSec.body.appendChild(reason);
    }

    const diffGrid = document.createElement('div');
    diffGrid.className = 'diff-grid';

    const localCard = document.createElement('div');
    localCard.className = 'diff-card diff-card--conflict';
    const localHead = document.createElement('strong');
    localHead.className = 'mono';
    localHead.textContent = `QUEUED (${txn.originNode})`;
    const localMeta = document.createElement('span');
    localMeta.className = 'mono';
    localMeta.textContent = `${txn.id} · ${formatINR(txn.amount)}`;
    const localRef = document.createElement('span');
    localRef.className = 'cell-meta mono';
    localRef.textContent = txn.reference;
    localCard.append(localHead, localMeta, localRef);

    const canonCard = document.createElement('div');
    canonCard.className = 'diff-card';
    const canonHead = document.createElement('strong');
    canonHead.className = 'mono';
    canonHead.textContent = colliding ? `CANONICAL (${colliding.originNode})` : 'CANONICAL RECORD';
    const canonMeta = document.createElement('span');
    canonMeta.className = 'mono';
    canonMeta.textContent = colliding ? `${colliding.id} · ${formatINR(colliding.amount)}` : 'Matched verified UTR';
    const canonRef = document.createElement('span');
    canonRef.className = 'cell-meta mono';
    canonRef.textContent = colliding ? colliding.reference : txn.reference;
    canonCard.append(canonHead, canonMeta, canonRef);

    diffGrid.append(localCard, canonCard);
    diffSec.body.appendChild(diffGrid);

    if (txn.syncStatus === 'CONFLICT' && queueItem) {
      const actionBar = document.createElement('div');
      actionBar.className = 'queue-item__actions';

      const keepBtn = document.createElement('button');
      keepBtn.type = 'button';
      keepBtn.className = 'btn btn--sm btn--emerald';
      keepBtn.textContent = 'Keep Local';
      keepBtn.addEventListener('click', () => {
        void runSafely('Resolve conflict', () => handleResolveConflict(queueItem.id, 'KEEP_LOCAL'));
      });

      const voidBtn = document.createElement('button');
      voidBtn.type = 'button';
      voidBtn.className = 'btn btn--sm';
      voidBtn.textContent = 'Void Duplicate';
      voidBtn.addEventListener('click', () => {
        void runSafely('Resolve conflict', () => handleResolveConflict(queueItem.id, 'VOID_DUPLICATE'));
      });

      actionBar.append(keepBtn, voidBtn);
      diffSec.body.appendChild(actionBar);
    }

    el.drawerBody.appendChild(diffSec.section);
  }

  // 4. Sync Payload JSON
  const payloadObj = buildSyncPayload(txn, queueItem);
  const jsonSec = buildDrawerSection('Sync Payload JSON');
  const pre = document.createElement('pre');
  pre.className = 'json-pre';
  pre.textContent = JSON.stringify(payloadObj, null, 2);
  jsonSec.body.appendChild(pre);
  el.drawerBody.appendChild(jsonSec.section);

  el.drawerPrevBtn.disabled = txnIndex <= 0;
  el.drawerNextBtn.disabled = txnIndex >= state.txns.length - 1;
  el.drawerCopyJsonBtn.textContent = 'Copy JSON';
  el.drawerCopyJsonBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent);
      el.drawerCopyJsonBtn.textContent = 'Copied';
      setTimeout(() => {
        el.drawerCopyJsonBtn.textContent = 'Copy JSON';
      }, 1200);
    } catch {
      el.drawerCopyJsonBtn.textContent = 'Copy N/A';
    }
  };

  el.drawerBackdrop.hidden = false;
  requestAnimationFrame(() => {
    el.drawerBackdrop.classList.add('is-open');
    el.drawer.classList.add('is-open');
    el.drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
  });
}

function closeInspector() {
  if (!state.selectedTxnId) return;
  state.selectedTxnId = null;
  el.drawerBackdrop.classList.remove('is-open');
  el.drawer.classList.remove('is-open');
  el.drawer.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('drawer-open');
  renderLedgerTable();
  setTimeout(() => {
    if (!state.selectedTxnId) el.drawerBackdrop.hidden = true;
  }, 125);
}

async function refreshAllState() {
  const [txns, merchants, queue] = await Promise.all([
    listLedgerEntries(),
    listMerchants(),
    listSyncQueue(),
  ]);

  state.txns = txns;
  state.merchants = merchants;
  state.queue = queue;
  state.chainStatus = await verifyHashChain(txns);

  renderNetworkStatus();
  renderTelemetry();
  renderLedgerTable();
  renderSyncQueue();
  renderMerchants();

  if (state.selectedTxnId) {
    const stillExists = state.txns.some((t) => t.id === state.selectedTxnId);
    if (stillExists) {
      await openInspector(state.selectedTxnId);
    } else {
      closeInspector();
    }
  }
}

function toggleOfflineMode() {
  state.manualOffline = !state.manualOffline;
  writeManualOfflinePref(state.manualOffline);
  renderNetworkStatus();
  if (isEffectivelyOnline()) {
    void runSafely('Reconnect sync', () => handleSyncNow({ silentIfEmpty: true }));
  } else {
    showReceiptBanner(
      'Offline Mode active — entries save to IndexedDB and queue as PENDING.',
      '',
      'amber'
    );
  }
}

async function handleSyncNow({ silentIfEmpty = false } = {}) {
  if (!isEffectivelyOnline()) {
    const pendingCount = state.queue.filter((q) => q.status === 'PENDING_SYNC').length;
    showReceiptBanner(
      `Offline mode active — ${pendingCount} item(s) queued in IndexedDB.`,
      '',
      'amber'
    );
    return;
  }

  const result = await flushSyncQueue();
  await refreshAllState();

  if (silentIfEmpty && result.synced === 0 && result.conflicts === 0) return;

  if (result.conflicts > 0) {
    showReceiptBanner(
      `Sync processed: ${result.synced} synced, ${result.conflicts} conflict(s) flagged.`,
      state.chainStatus.headHash.slice(0, 8),
      'amber'
    );
  } else if (result.synced > 0) {
    showReceiptBanner(
      `Synced ${result.synced} queued transaction(s) cleanly.`,
      state.chainStatus.headHash.slice(0, 8),
      'emerald'
    );
  } else {
    showReceiptBanner('Sync queue is clear. All entries verified.', '', 'emerald');
  }
}

async function handleResolveConflict(queueId, strategy) {
  await resolveConflict(queueId, strategy);
  await refreshAllState();
  const label = strategy === 'KEEP_LOCAL' ? 'Local entry synced' : 'Duplicate voided (chain preserved)';
  showReceiptBanner(`Conflict resolved: ${label}.`, state.chainStatus.headHash.slice(0, 8), 'emerald');
}

async function handleFormSubmit(event) {
  event.preventDefault();
  if (state.isSubmitting) return;

  const submitter = event.submitter;
  const txType = submitter?.dataset?.txType === 'REPAYMENT' ? 'REPAYMENT' : 'CREDIT';
  const borrowerName = el.borrowerInput.value.trim();
  const amount = Number(el.amountInput.value);
  const rail = el.railSelect.value === 'UPI' ? 'UPI' : 'CASH';
  const reference = el.refInput.value.trim();

  if (!borrowerName || !Number.isFinite(amount) || amount <= 0) {
    return;
  }

  state.isSubmitting = true;
  try {
    const online = isEffectivelyOnline();
    const { txn } = await recordTransaction({
      borrowerName,
      type: txType,
      amount,
      rail,
      reference,
    });

    if (online) {
      const syncResult = await flushSyncQueue();
      await refreshAllState();

      if (syncResult.conflicts > 0) {
        showReceiptBanner(
          `${txn.id} flagged as CONFLICT (duplicate reference).`,
          txn.shortHash,
          'amber'
        );
      } else {
        showReceiptBanner(
          `Synced ${txn.id} · ${txType} ${formatINR(txn.amount)}`,
          txn.shortHash,
          'emerald'
        );
      }
    } else {
      await refreshAllState();
      showReceiptBanner(
        `Queued offline (PENDING) · ${txn.id}`,
        txn.shortHash,
        'amber'
      );
    }

    el.amountInput.value = '';
    el.refInput.value = '';
    el.borrowerInput.focus();
  } finally {
    state.isSubmitting = false;
  }
}

function bindEvents() {
  el.entryForm.addEventListener('submit', (e) => {
    void runSafely('Record transaction', () => handleFormSubmit(e));
  });

  el.toggleOfflineBtn.addEventListener('click', toggleOfflineMode);

  el.syncNowBtn.addEventListener('click', () => {
    void runSafely('Sync queue', () => handleSyncNow());
  });

  el.injectConflictBtn.addEventListener('click', () => {
    void runSafely('Inject conflict', async () => {
      const res = await injectMockConflict(isEffectivelyOnline());
      await refreshAllState();
      if (res.detectedImmediately) {
        showReceiptBanner(
          `Conflict detected on ${res.txn.id} — click row or use Sync Queue to resolve.`,
          res.txn.shortHash,
          'amber'
        );
      } else {
        showReceiptBanner(
          `Conflicting entry ${res.txn.id} queued offline — sync to trigger detection.`,
          res.txn.shortHash,
          'amber'
        );
      }
    });
  });

  el.verifyChainBtn.addEventListener('click', () => {
    void runSafely('Verify chain', async () => {
      await refreshAllState();
      if (state.chainStatus.valid) {
        showReceiptBanner(
          `SHA-256 chain intact: ${state.chainStatus.verifiedCount}/${state.chainStatus.totalCount} blocks verified.`,
          state.chainStatus.headHash.slice(0, 8),
          'emerald'
        );
      } else {
        showReceiptBanner(
          `Chain tamper alert at SEQ #${state.chainStatus.brokenAtSeq}.`,
          state.chainStatus.headHash.slice(0, 8),
          'amber'
        );
      }
    });
  });

  el.filterTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      el.filterTabs.forEach((t) => t.setAttribute('aria-selected', 'false'));
      tab.setAttribute('aria-selected', 'true');
      state.filter = tab.dataset.filter || 'ALL';
      renderLedgerTable();
    });
  });

  el.ledgerSearch.addEventListener('input', () => {
    state.search = el.ledgerSearch.value;
    renderLedgerTable();
  });

  // Inspector Drawer controls
  el.drawerCloseBtn.addEventListener('click', closeInspector);
  el.drawerBackdrop.addEventListener('click', closeInspector);

  el.drawerPrevBtn.addEventListener('click', () => {
    const idx = state.txns.findIndex((t) => t.id === state.selectedTxnId);
    if (idx > 0) void runSafely('Inspect previous block', () => openInspector(state.txns[idx - 1].id));
  });

  el.drawerNextBtn.addEventListener('click', () => {
    const idx = state.txns.findIndex((t) => t.id === state.selectedTxnId);
    if (idx !== -1 && idx < state.txns.length - 1) {
      void runSafely('Inspect next block', () => openInspector(state.txns[idx + 1].id));
    }
  });

  // Real browser connectivity events
  window.addEventListener('online', () => {
    state.browserOnline = true;
    renderNetworkStatus();
    if (isEffectivelyOnline()) {
      void runSafely('Auto-sync on reconnect', () => handleSyncNow({ silentIfEmpty: true }));
    }
  });

  window.addEventListener('offline', () => {
    state.browserOnline = false;
    renderNetworkStatus();
    showReceiptBanner(
      'Network lost — operating offline on IndexedDB.',
      '',
      'amber'
    );
  });

  // Keyboard shortcuts: N (New), S (Sync), O (Offline), / (Search), Esc (Close)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (state.selectedTxnId) {
        event.preventDefault();
        closeInspector();
        return;
      }
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (event.key === '/') {
      event.preventDefault();
      el.ledgerSearch.focus();
    } else if (event.key === 'n' || event.key === 'N') {
      event.preventDefault();
      el.borrowerInput.focus();
    } else if (event.key === 's' || event.key === 'S') {
      event.preventDefault();
      void runSafely('Sync queue', () => handleSyncNow());
    } else if (event.key === 'o' || event.key === 'O') {
      event.preventDefault();
      toggleOfflineMode();
    }
  });
}

async function bootstrap() {
  await openLedgerDB();
  await ensureInitialSeed();
  bindEvents();
  await refreshAllState();
}

document.addEventListener('DOMContentLoaded', () => {
  void runSafely('Initialize GramLedger', bootstrap);
});
