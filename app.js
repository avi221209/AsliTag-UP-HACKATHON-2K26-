/**
 * Aslitag — Operational Ledger Application Controller
 *
 * Wires IndexedDB (`db.js`) and SHA-256 cryptographic sync (`sync.js`) to the
 * sunlit utilitarian passbook UI, including the slide-over hash/payload
 * Inspector Drawer, keyboard shortcuts, and mobile-first passbook rows.
 */

import { listLedgerEntries, listMerchants, listSyncQueue, openLedgerDB } from './db.js';
import {
  answerOfflineQuery,
  hasOnlineAgentConfig,
  readCopilotConfig,
  runCopilotQuery,
  writeCopilotConfig,
} from './agent.js';
import {
  buildCanonicalPayload,
  computeEntryHash,
  ensureInitialSeed,
  exportLedgerSnapshot,
  flushSyncQueue,
  GENESIS_HASH,
  importLedgerSnapshot,
  injectMockConflict,
  recordTransaction,
  resolveConflict,
  restoreTamperedRecord,
  simulateTamperRecord,
  verifyHashChain,
} from './sync.js';

const OFFLINE_PREF_KEY = 'gramledger:manualOffline';
const LANG_PREF_KEY = 'gramledger:lang';

const I18N = {
  en: {
    'btn.sync': 'Sync',
    'btn.offlineMode': 'Offline Mode',
    'btn.goOnline': 'Go Online',
    'btn.exportJson': 'Export JSON',
    'btn.importJson': 'Import JSON',
    'btn.print': 'Print',
    'btn.injectConflict': 'Inject Conflict',
    'btn.verify': 'Verify',
    'btn.close': 'Close',
    'btn.prevBlock': 'Prev Block',
    'btn.nextBlock': 'Next Block',
    'btn.copyJson': 'Copy JSON',
    'btn.copied': 'Copied',
    'btn.clearFilters': 'Clear Filters',
    'btn.keepLocal': 'Keep Local',
    'btn.voidDup': 'Void Duplicate',
    'btn.inspectDiff': 'Inspect Diff',
    'btn.simTamper': 'Simulate Tamper',
    'btn.restoreRecord': 'Restore Record',
    'btn.copilot': 'Copilot',
    'copilot.title': 'Ledger Copilot',
    'copilot.offlineAgent': 'OFFLINE AGENT',
    'copilot.onlineAgent': 'ONLINE AGENT',
    'copilot.settingsTitle': 'Online Endpoint (Optional · Session Only)',
    'copilot.apiUrl': 'Endpoint URL',
    'copilot.apiKey': 'API Key (sessionStorage only)',
    'copilot.saveConfig': 'Save Session Key',
    'copilot.clearConfig': 'Clear',
    'copilot.configSaved': 'SESSION KEY SET',
    'copilot.configUnset': 'UNSET',
    'copilot.chipParse': 'Parse Entry',
    'copilot.chipAudit': 'Audit Chain',
    'copilot.chipPending': 'Pending Summary',
    'copilot.chipAnomalies': 'Check Anomalies',
    'copilot.promptLabel': 'Transaction note or ledger question',
    'copilot.promptPlaceholder': 'e.g. Asha Devi 1500 upi UTR998811',
    'copilot.run': 'Run',
    'copilot.fillForm': 'Fill Entry Form',
    'copilot.readyTitle': 'Offline Agent Ready',
    'copilot.readySummary': 'Parse English/Hinglish transactions or ask about balances, pending queue, chain integrity, and >2.5x anomalies.',
    'copilot.listening': 'Listening…',
    'copilot.filledBanner': 'Filled entry form from Copilot — review and click Issue Credit or Record Repayment.',
    'kpi.outstanding': 'Outstanding Credit',
    'kpi.repaid': 'Repaid',
    'kpi.pending': 'Pending Queue',
    'kpi.chainHead': 'Chain Head',
    'entry.title': 'New Transaction',
    'entry.borrower': 'Borrower / Khata',
    'entry.borrowerPlaceholder': 'e.g. Ramesh Verma',
    'entry.amount': 'Amount (₹)',
    'entry.rail': 'Payment Rail',
    'entry.railCash': 'Cash Voucher',
    'entry.railUpi': 'UPI Intent / Ref',
    'entry.ref': 'UTR / Note',
    'entry.refPlaceholder': 'UTR or voucher note',
    'entry.issueCredit': '+ Issue Credit',
    'entry.recordRepay': '+ Record Repayment',
    'shortcut.new': 'New',
    'shortcut.sync': 'Sync',
    'shortcut.offline': 'Offline',
    'shortcut.search': 'Search',
    'shortcut.close': 'Close',
    'ledger.title': 'Passbook Ledger',
    'ledger.footerHint': 'Click any ledger row to inspect its SHA-256 chain block, sync payload, or conflict diff.',
    'tab.all': 'ALL',
    'tab.synced': 'SYNCED',
    'tab.pending': 'PENDING',
    'tab.conflict': 'CONFLICT',
    'search.label': 'Search borrower, TX ID, UTR, or note',
    'search.placeholder': 'Search merchant, TX ID, UTR, note (/)',
    'th.timestamp': 'Timestamp',
    'th.borrower': 'Borrower',
    'th.railRef': 'Rail & Ref',
    'th.status': 'Status',
    'th.hash': 'Hash',
    'th.amount': 'Amount (₹)',
    'queue.title': 'Sync Queue',
    'chain.title': 'Chain Integrity',
    'chain.genesis': 'Genesis Anchor',
    'chain.head': 'Chain Head',
    'chain.blocks': 'Verified Blocks',
    'khata.title': 'Khata Accounts',
    'status.online': 'ONLINE',
    'status.offline': 'OFFLINE',
    'status.synced': 'SYNCED',
    'status.pending': 'PENDING',
    'status.conflict': 'CONFLICT',
    'status.voided': 'VOIDED',
    'status.valid': 'VALID',
    'status.mismatch': 'MISMATCH',
    'status.brokenAt': 'BROKEN AT',
    'status.clear': 'CLEAR',
    'status.offlineReady': 'OFFLINE READY',
    'status.caching': 'CACHING',
    'status.localOnly': 'LOCAL ONLY',
    'empty.noMatchTitle': 'No matching ledger entries',
    'empty.noMatchDesc': 'Adjust the active status filter or search query.',
    'empty.noTxTitle': 'No transactions recorded yet',
    'empty.noTxDesc': 'Use New Transaction above to issue credit or record a repayment.',
    'empty.queueTitle': 'Queue clear',
    'empty.queueDesc': 'All local entries are verified and synced.',
    'empty.khataTitle': 'No khata accounts',
    'meta.entry': 'ENTRY',
    'meta.entries': 'ENTRIES',
    'meta.khata': 'KHATA',
    'meta.khatas': 'KHATAS',
    'meta.repaid': 'Repaid',
    'drawer.entry': 'Ledger Entry',
    'drawer.chain': 'SHA-256 Hash Chain',
    'drawer.diff': 'Conflict Resolution Diff',
    'drawer.payload': 'Sync Payload JSON',
    'drawer.borrower': 'Borrower',
    'drawer.type': 'Type',
    'drawer.amount': 'Amount',
    'drawer.railRef': 'Rail & Ref',
    'drawer.timestamp': 'Timestamp',
    'drawer.node': 'Origin Node',
    'drawer.prevHash': 'Previous Block Hash',
    'drawer.currHash': 'Current Block Hash',
    'drawer.preImage': 'Canonical Pre-Image',
  },
  hi: {
    'btn.sync': 'सिंक',
    'btn.offlineMode': 'ऑफ़लाइन मोड',
    'btn.goOnline': 'ऑनलाइन हों',
    'btn.exportJson': 'निर्यात JSON',
    'btn.importJson': 'आयात JSON',
    'btn.print': 'प्रिंट',
    'btn.injectConflict': 'टकराव जोड़ें',
    'btn.verify': 'जाँचें',
    'btn.close': 'बंद करें',
    'btn.prevBlock': 'पिछला ब्लॉक',
    'btn.nextBlock': 'अगला ब्लॉक',
    'btn.copyJson': 'JSON कॉपी',
    'btn.copied': 'कॉपी हुआ',
    'btn.clearFilters': 'फ़िल्टर हटाएँ',
    'btn.keepLocal': 'स्थानीय रखें',
    'btn.voidDup': 'डुप्लिकेट रद्द',
    'btn.inspectDiff': 'अंतर देखें',
    'btn.simTamper': 'छेड़छाड़ जाँच',
    'btn.restoreRecord': 'रिकॉर्ड बहाल',
    'btn.copilot': 'कोपायलट',
    'copilot.title': 'लेजर कोपायलट',
    'copilot.offlineAgent': 'ऑफ़लाइन एजेंट',
    'copilot.onlineAgent': 'ऑनलाइन एजेंट',
    'copilot.settingsTitle': 'ऑनलाइन एंडपॉइंट (वैकल्पिक · केवल सत्र)',
    'copilot.apiUrl': 'एंडपॉइंट URL',
    'copilot.apiKey': 'API कुंजी (केवल sessionStorage)',
    'copilot.saveConfig': 'कुंजी सहेजें',
    'copilot.clearConfig': 'हटाएँ',
    'copilot.configSaved': 'कुंजी सक्रिय',
    'copilot.configUnset': 'सेट नहीं',
    'copilot.chipParse': 'प्रविष्टि पार्स',
    'copilot.chipAudit': 'चेन ऑडिट',
    'copilot.chipPending': 'बकाया सारांश',
    'copilot.chipAnomalies': 'असंगति जाँच',
    'copilot.promptLabel': 'लेनदेन नोट या बहीखाता प्रश्न लिखें',
    'copilot.promptPlaceholder': 'जैसे Asha Devi 1500 upi UTR998811',
    'copilot.run': 'चलाएँ',
    'copilot.fillForm': 'फॉर्म भरें',
    'copilot.readyTitle': 'ऑफ़लाइन एजेंट तैयार',
    'copilot.readySummary': 'अंग्रेजी/हिंग्लिश लेनदेन पार्स करें या बकाया, लंबित कतार, चेन अखंडता व >2.5x असामान्य प्रविष्टि पूछें।',
    'copilot.listening': 'सुन रहा है…',
    'copilot.filledBanner': 'कोपायलट से फॉर्म भरा गया — जाँचकर उधार दें या भुगतान दर्ज चुनें।',
    'kpi.outstanding': 'बकाया उधार',
    'kpi.repaid': 'प्राप्त भुगतान',
    'kpi.pending': 'लंबित कतार',
    'kpi.chainHead': 'चेन हेड',
    'entry.title': 'नया लेनदेन',
    'entry.borrower': 'ग्राहक / खाता',
    'entry.borrowerPlaceholder': 'जैसे रमेश वर्मा',
    'entry.amount': 'राशि (₹)',
    'entry.rail': 'माध्यम',
    'entry.railCash': 'नकद वाउचर',
    'entry.railUpi': 'UPI संदर्भ',
    'entry.ref': 'UTR / नोट',
    'entry.refPlaceholder': 'UTR या विवरण लिखें',
    'entry.issueCredit': '+ उधार दें',
    'entry.recordRepay': '+ भुगतान दर्ज',
    'shortcut.new': 'नया',
    'shortcut.sync': 'सिंक',
    'shortcut.offline': 'ऑफ़लाइन',
    'shortcut.search': 'खोजें',
    'shortcut.close': 'बंद',
    'ledger.title': 'पासबुक बहीखाता',
    'ledger.footerHint': 'SHA-256 चेन ब्लॉक, सिंक पेलोड या टकराव अंतर देखने के लिए किसी भी पंक्ति पर क्लिक करें।',
    'tab.all': 'सभी',
    'tab.synced': 'सिंक',
    'tab.pending': 'बकाया',
    'tab.conflict': 'टकराव',
    'search.label': 'ग्राहक, TX ID, UTR या नोट से खोजें',
    'search.placeholder': 'ग्राहक, TX ID, UTR, नोट खोजें (/)',
    'th.timestamp': 'समय',
    'th.borrower': 'ग्राहक',
    'th.railRef': 'माध्यम व संदर्भ',
    'th.status': 'स्थिति',
    'th.hash': 'हैश',
    'th.amount': 'राशि (₹)',
    'queue.title': 'सिंक कतार',
    'chain.title': 'चेन अखंडता',
    'chain.genesis': 'जेनेसिस आधार',
    'chain.head': 'चेन हेड',
    'chain.blocks': 'सत्यापित ब्लॉक',
    'khata.title': 'खाता बही',
    'status.online': 'ऑनलाइन',
    'status.offline': 'ऑफ़लाइन',
    'status.synced': 'सिंक',
    'status.pending': 'बकाया',
    'status.conflict': 'टकराव',
    'status.voided': 'रद्द',
    'status.valid': 'वैध',
    'status.mismatch': 'अंतर',
    'status.brokenAt': 'त्रुटि',
    'status.clear': 'खाली',
    'status.offlineReady': 'ऑफ़लाइन तैयार',
    'status.caching': 'कैश जारी',
    'status.localOnly': 'स्थानीय',
    'empty.noMatchTitle': 'कोई मिलान प्रविष्टि नहीं',
    'empty.noMatchDesc': 'स्थिति फ़िल्टर या खोज शब्द बदलकर देखें।',
    'empty.noTxTitle': 'अभी कोई लेनदेन दर्ज नहीं',
    'empty.noTxDesc': 'उधार देने या भुगतान दर्ज करने के लिए ऊपर नया लेनदेन भरें।',
    'empty.queueTitle': 'कतार खाली है',
    'empty.queueDesc': 'सभी स्थानीय प्रविष्टियाँ सत्यापित और सिंक हैं।',
    'empty.khataTitle': 'कोई खाता नहीं',
    'meta.entry': 'प्रविष्टि',
    'meta.entries': 'प्रविष्टियाँ',
    'meta.khata': 'खाता',
    'meta.khatas': 'खाते',
    'meta.repaid': 'भुगतान',
    'drawer.entry': 'लेनदेन विवरण',
    'drawer.chain': 'SHA-256 हैश चेन',
    'drawer.diff': 'टकराव अंतर विवरण',
    'drawer.payload': 'सिंक पेलोड JSON',
    'drawer.borrower': 'ग्राहक',
    'drawer.type': 'प्रकार',
    'drawer.amount': 'राशि',
    'drawer.railRef': 'माध्यम व संदर्भ',
    'drawer.timestamp': 'समय',
    'drawer.node': 'नोड',
    'drawer.prevHash': 'पिछला ब्लॉक हैश',
    'drawer.currHash': 'वर्तमान ब्लॉक हैश',
    'drawer.preImage': 'कैनोनिकल प्री-इमेज',
  },
};

function readLangPref() {
  try {
    return window.localStorage.getItem(LANG_PREF_KEY) === 'hi' ? 'hi' : 'en';
  } catch {
    return 'en';
  }
}

function writeLangPref(lang) {
  try {
    window.localStorage.setItem(LANG_PREF_KEY, lang);
  } catch {
    // Ignore storage restriction errors
  }
}

function t(key) {
  return I18N[state.lang]?.[key] ?? I18N.en[key] ?? key;
}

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

const tamperBackups = new Map();

const state = {
  lang: readLangPref(),
  browserOnline: navigator.onLine,
  manualOffline: readManualOfflinePref(),
  isSubmitting: false,
  filter: 'ALL',
  search: '',
  selectedTxnId: null,
  copilotOpen: false,
  lastCopilotResult: null,
  pwaStatusKey: 'status.localOnly',
  pwaStatusTone: 'muted',
  txns: [],
  merchants: [],
  queue: [],
  chainStatus: {
    valid: true,
    verifiedCount: 0,
    totalCount: 0,
    brokenAtSeq: null,
    brokenAtId: null,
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
  exportJsonBtn: document.getElementById('export-json-btn'),
  importJsonBtn: document.getElementById('import-json-btn'),
  importJsonInput: document.getElementById('import-json-input'),
  printPassbookBtn: document.getElementById('print-passbook-btn'),
  ledgerTbody: document.getElementById('ledger-tbody'),
  ledgerSearch: document.getElementById('ledger-search'),
  filterTabs: document.querySelectorAll('.tab-btn'),

  printTimestamp: document.getElementById('print-timestamp'),
  printHeadHash: document.getElementById('print-head-hash'),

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

  pwaStatusBadge: document.getElementById('pwa-status-badge'),
  pwaStatusLabel: document.getElementById('pwa-status-label'),
  langButtons: document.querySelectorAll('.lang-btn'),

  drawerBackdrop: document.getElementById('drawer-backdrop'),
  drawer: document.getElementById('inspector-drawer'),
  drawerTitle: document.getElementById('drawer-title'),
  drawerStatusSlot: document.getElementById('drawer-status-slot'),
  drawerBody: document.getElementById('drawer-body'),
  drawerCloseBtn: document.getElementById('drawer-close-btn'),
  drawerPrevBtn: document.getElementById('drawer-prev-btn'),
  drawerNextBtn: document.getElementById('drawer-next-btn'),
  drawerCopyJsonBtn: document.getElementById('drawer-copy-json-btn'),

  copilotToggleBtn: document.getElementById('copilot-toggle-btn'),
  copilotDrawer: document.getElementById('copilot-drawer'),
  copilotCloseBtn: document.getElementById('copilot-close-btn'),
  copilotModeBadge: document.getElementById('copilot-mode-badge'),
  copilotModeLabel: document.getElementById('copilot-mode-label'),
  copilotConfigState: document.getElementById('copilot-config-state'),
  copilotApiUrl: document.getElementById('copilot-api-url'),
  copilotApiKey: document.getElementById('copilot-api-key'),
  copilotSaveConfigBtn: document.getElementById('copilot-save-config-btn'),
  copilotClearConfigBtn: document.getElementById('copilot-clear-config-btn'),
  copilotChips: document.querySelectorAll('.copilot-chip'),
  copilotForm: document.getElementById('copilot-form'),
  copilotInput: document.getElementById('copilot-input'),
  copilotMicBtn: document.getElementById('copilot-mic-btn'),
  copilotOutput: document.getElementById('copilot-output'),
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
  if (syncStatus === 'VERIFIED') return { label: t('status.synced'), tone: 'emerald' };
  if (syncStatus === 'CONFLICT') return { label: t('status.conflict'), tone: 'amber' };
  if (syncStatus === 'VOIDED') return { label: t('status.voided'), tone: 'muted' };
  return { label: t('status.pending'), tone: 'amber' };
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
    console.error(`[Aslitag] ${contextLabel}:`, error);
    showReceiptBanner(`${contextLabel}: ${detail}`, '', 'amber');
    return undefined;
  }
}

function applyI18n() {
  document.documentElement.lang = state.lang;

  document.querySelectorAll('[data-i18n]').forEach((node) => {
    const key = node.getAttribute('data-i18n');
    if (key) node.textContent = t(key);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
    const key = node.getAttribute('data-i18n-placeholder');
    if (key) node.setAttribute('placeholder', t(key));
  });

  el.langButtons.forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.lang === state.lang));
  });

  setPwaStatus(state.pwaStatusKey, state.pwaStatusTone);
}

function renderNetworkStatus() {
  const online = isEffectivelyOnline();

  el.networkPill.className = `status-badge ${online ? 'status-badge--emerald' : 'status-badge--amber'}`;
  el.networkLabel.textContent = online ? t('status.online') : t('status.offline');
  el.networkPill.title = online
    ? 'Connected'
    : !state.browserOnline
      ? 'Browser network offline'
      : 'Simulated offline mode active';

  el.toggleOfflineBtn.setAttribute('aria-pressed', String(state.manualOffline));
  el.toggleOfflineLabel.textContent = state.manualOffline ? t('btn.goOnline') : t('btn.offlineMode');
  renderCopilotStatus();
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

  if (el.printHeadHash) {
    el.printHeadHash.textContent = `HEAD SHA-256: ${head}`;
  }
  if (el.printTimestamp) {
    el.printTimestamp.textContent = `PRINTED: ${formatTimestamp(new Date().toISOString())}`;
  }

  if (state.chainStatus.valid) {
    el.chainIntegrityBadge.className = 'status-badge status-badge--emerald';
    el.chainIntegrityLabel.textContent = t('status.valid');
  } else {
    el.chainIntegrityBadge.className = 'status-badge status-badge--amber';
    el.chainIntegrityLabel.textContent = `${t('status.brokenAt')} ${state.chainStatus.brokenAtId || `#${state.chainStatus.brokenAtSeq}`}`;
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
  el.ledgerRowCount.textContent = `${filtered.length} ${filtered.length === 1 ? t('meta.entry') : t('meta.entries')}`;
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
      ? t('empty.noMatchTitle')
      : t('empty.noTxTitle');

    const desc = document.createElement('p');
    desc.className = 'empty-state__desc';
    desc.textContent = state.txns.length
      ? t('empty.noMatchDesc')
      : t('empty.noTxDesc');

    box.append(createEmptyIcon(), title, desc);

    if (state.filter !== 'ALL' || state.search.trim() !== '') {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn--sm';
      resetBtn.textContent = t('btn.clearFilters');
      resetBtn.addEventListener('click', () => {
        state.filter = 'ALL';
        state.search = '';
        el.ledgerSearch.value = '';
        el.filterTabs.forEach((tab) => {
          tab.setAttribute('aria-selected', String(tab.dataset.filter === 'ALL'));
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
    badgeText.textContent = t('status.clear');
  } else if (conflictCount > 0) {
    el.queueBadge.className = 'status-badge status-badge--amber';
    badgeText.textContent = t('status.conflict');
  } else {
    el.queueBadge.className = 'status-badge status-badge--amber';
    badgeText.textContent = t('status.pending');
  }
  el.queueBadge.append(dot, badgeText);

  el.syncQueueList.replaceChildren();

  if (!count) {
    const li = document.createElement('li');
    const box = document.createElement('div');
    box.className = 'empty-state';
    const title = document.createElement('p');
    title.className = 'empty-state__title';
    title.textContent = t('empty.queueTitle');
    const desc = document.createElement('p');
    desc.className = 'empty-state__desc';
    desc.textContent = t('empty.queueDesc');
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
      keepBtn.textContent = t('btn.keepLocal');
      keepBtn.addEventListener('click', () => {
        void runSafely('Resolve conflict', () => handleResolveConflict(item.id, 'KEEP_LOCAL'));
      });

      const voidBtn = document.createElement('button');
      voidBtn.type = 'button';
      voidBtn.className = 'btn btn--sm';
      voidBtn.textContent = t('btn.voidDup');
      voidBtn.addEventListener('click', () => {
        void runSafely('Resolve conflict', () => handleResolveConflict(item.id, 'VOID_DUPLICATE'));
      });

      const inspectBtn = document.createElement('button');
      inspectBtn.type = 'button';
      inspectBtn.className = 'btn btn--sm';
      inspectBtn.textContent = t('btn.inspectDiff');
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
  el.merchantCountBadge.textContent = `${state.merchants.length} ${state.merchants.length === 1 ? t('meta.khata') : t('meta.khatas')}`;
  el.merchantList.replaceChildren();
  el.merchantSuggestions.replaceChildren();

  if (!state.merchants.length) {
    const li = document.createElement('li');
    const box = document.createElement('div');
    box.className = 'empty-state';
    const title = document.createElement('p');
    title.className = 'empty-state__title';
    title.textContent = t('empty.khataTitle');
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
    subEl.textContent = `${merchant.khataCode} · ${t('meta.repaid')} ${formatINR(merchant.totalRepaid)}`;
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
  const summary = buildDrawerSection(t('drawer.entry'));
  summary.body.append(
    createKvRow(t('drawer.borrower'), `${txn.borrowerName} (${txn.khataCode})`),
    createKvRow(t('drawer.type'), txn.type, true),
    createKvRow(t('drawer.amount'), `${txn.type === 'REPAYMENT' ? '+' : '-'} ${formatINR(txn.amount)}`, true),
    createKvRow(t('drawer.railRef'), `${txn.rail} · ${txn.reference}`, true),
    createKvRow(t('drawer.timestamp'), formatTimestamp(txn.timestamp), true),
    createKvRow(t('drawer.node'), txn.originNode, true)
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

  const chainBadge = createStatusBadge(blockValid ? t('status.valid') : t('status.mismatch'), blockValid ? 'emerald' : 'amber');
  const chainSec = buildDrawerSection(t('drawer.chain'), chainBadge);
  const preImage = `${txn.previousHash}|${buildCanonicalPayload(txn)}|${txn.timestamp}`;
  chainSec.body.append(
    createHashBlock(t('drawer.prevHash'), txn.previousHash),
    createHashBlock(t('drawer.currHash'), txn.hash),
    createHashBlock(t('drawer.preImage'), preImage)
  );

  const backupAmount =
    tamperBackups.get(txn.id) ??
    (typeof txn._tamperOriginalAmount === 'number' ? txn._tamperOriginalAmount : null);
  const isTampered = backupAmount !== null;

  const tamperActions = document.createElement('div');
  tamperActions.className = 'queue-item__actions';
  const tamperBtn = document.createElement('button');
  tamperBtn.type = 'button';
  tamperBtn.id = 'drawer-tamper-btn';
  tamperBtn.className = `btn btn--sm${isTampered ? ' btn--emerald' : ''}`;
  tamperBtn.textContent = isTampered ? t('btn.restoreRecord') : t('btn.simTamper');
  tamperBtn.addEventListener('click', () => {
    void runSafely(isTampered ? 'Restore record' : 'Simulate tamper', async () => {
      if (isTampered) {
        await restoreTamperedRecord(txn.id, backupAmount);
        tamperBackups.delete(txn.id);
        await refreshAllState();
        showReceiptBanner(`Restored ${txn.id} — SHA-256 chain integrity VALID.`, txn.shortHash, 'emerald');
      } else {
        tamperBackups.set(txn.id, Number(txn.amount));
        await simulateTamperRecord(txn.id, Number(txn.amount));
        await refreshAllState();
        showReceiptBanner(
          `Tamper simulated on ${txn.id} (+₹1 without re-hashing) — chain BROKEN AT ${txn.id}.`,
          txn.shortHash,
          'amber'
        );
      }
    });
  });
  tamperActions.appendChild(tamperBtn);
  chainSec.body.appendChild(tamperActions);

  el.drawerBody.appendChild(chainSec.section);

  // 3. Conflict Resolution Diff (if conflict or resolved conflict note present)
  if (txn.syncStatus === 'CONFLICT' || txn.conflictReason) {
    const colliding = findCollidingTxn(txn);
    const diffBadge = createStatusBadge(txn.syncStatus === 'CONFLICT' ? 'CONFLICT' : 'RESOLVED', txn.syncStatus === 'CONFLICT' ? 'amber' : 'emerald');
    const diffSec = buildDrawerSection(t('drawer.diff'), diffBadge);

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
      keepBtn.textContent = t('btn.keepLocal');
      keepBtn.addEventListener('click', () => {
        void runSafely('Resolve conflict', () => handleResolveConflict(queueItem.id, 'KEEP_LOCAL'));
      });

      const voidBtn = document.createElement('button');
      voidBtn.type = 'button';
      voidBtn.className = 'btn btn--sm';
      voidBtn.textContent = t('btn.voidDup');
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
  const jsonSec = buildDrawerSection(t('drawer.payload'));
  const pre = document.createElement('pre');
  pre.className = 'json-pre';
  pre.textContent = JSON.stringify(payloadObj, null, 2);
  jsonSec.body.appendChild(pre);
  el.drawerBody.appendChild(jsonSec.section);

  el.drawerPrevBtn.disabled = txnIndex <= 0;
  el.drawerNextBtn.disabled = txnIndex >= state.txns.length - 1;
  el.drawerCopyJsonBtn.textContent = t('btn.copyJson');
  el.drawerCopyJsonBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent);
      el.drawerCopyJsonBtn.textContent = t('btn.copied');
      setTimeout(() => {
        el.drawerCopyJsonBtn.textContent = t('btn.copyJson');
      }, 1200);
    } catch {
      el.drawerCopyJsonBtn.textContent = 'Copy N/A';
    }
  };

  el.drawerBackdrop.hidden = false;
  requestAnimationFrame(() => {
    if (state.copilotOpen) closeCopilotDrawer();
    el.drawerBackdrop.classList.add('is-open');
    el.drawer.classList.add('is-open');
    el.drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
  });
}

function closeInspector() {
  if (!state.selectedTxnId) return;
  state.selectedTxnId = null;
  el.drawer.classList.remove('is-open');
  el.drawer.setAttribute('aria-hidden', 'true');
  renderLedgerTable();
  if (!state.copilotOpen) {
    el.drawerBackdrop.classList.remove('is-open');
    document.body.classList.remove('drawer-open');
    setTimeout(() => {
      if (!state.selectedTxnId && !state.copilotOpen) el.drawerBackdrop.hidden = true;
    }, 125);
  }
}

function renderCopilotStatus() {
  if (!el.copilotModeBadge || !el.copilotModeLabel) return;
  const config = readCopilotConfig();
  const configured = hasOnlineAgentConfig(config);
  const onlineActive = isEffectivelyOnline() && configured;

  el.copilotModeBadge.className = `status-badge ${onlineActive ? 'status-badge--emerald' : 'status-badge--amber'}`;
  el.copilotModeLabel.textContent = onlineActive ? t('copilot.onlineAgent') : t('copilot.offlineAgent');
  if (el.copilotConfigState) {
    el.copilotConfigState.textContent = configured ? t('copilot.configSaved') : t('copilot.configUnset');
  }
}

function renderCopilotResult(result) {
  if (!el.copilotOutput) return;
  state.lastCopilotResult = result;
  el.copilotOutput.replaceChildren();

  const data = result || {
    mode: 'OFFLINE',
    kind: 'INFO',
    title: t('copilot.readyTitle'),
    summary: t('copilot.readySummary'),
    rows: [],
  };

  if (data.fallbackNotice) {
    const notice = document.createElement('div');
    notice.className = 'conflict-reason';
    notice.textContent = data.fallbackNotice;
    el.copilotOutput.appendChild(notice);
  }

  const badge = createStatusBadge(
    data.mode === 'ONLINE' ? t('copilot.onlineAgent') : t('copilot.offlineAgent'),
    data.mode === 'ONLINE' ? 'emerald' : 'amber'
  );
  const sec = buildDrawerSection(data.title, badge);

  if (data.summary) {
    const p = document.createElement('p');
    p.className = 'copilot-summary';
    p.textContent = data.summary;
    sec.body.appendChild(p);
  }

  for (const row of data.rows || []) {
    sec.body.appendChild(createKvRow(row.label, row.value, Boolean(row.mono)));
  }

  if (data.kind === 'PARSED_TX' && data.parsed) {
    const actions = document.createElement('div');
    actions.className = 'queue-item__actions';
    const fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.id = 'copilot-fill-btn';
    fillBtn.className = 'btn btn--sm btn--emerald';
    fillBtn.textContent = t('copilot.fillForm');
    fillBtn.addEventListener('click', () => {
      applyParsedToEntryForm(data.parsed);
    });
    actions.appendChild(fillBtn);
    sec.body.appendChild(actions);
  }

  el.copilotOutput.appendChild(sec.section);
}

function applyParsedToEntryForm(parsed) {
  if (!parsed) return;
  if (parsed.borrowerName) el.borrowerInput.value = parsed.borrowerName;
  if (parsed.amount) el.amountInput.value = String(parsed.amount);
  el.railSelect.value = parsed.rail === 'UPI' ? 'UPI' : 'CASH';
  el.refInput.value = parsed.reference || '';

  closeCopilotDrawer();
  showReceiptBanner(t('copilot.filledBanner'), '', 'emerald');
  if (!parsed.borrowerName) {
    el.borrowerInput.focus();
  } else {
    el.amountInput.focus();
  }
}

function openCopilotDrawer() {
  if (state.selectedTxnId) closeInspector();
  state.copilotOpen = true;
  el.copilotToggleBtn?.setAttribute('aria-expanded', 'true');

  const cfg = readCopilotConfig();
  if (el.copilotApiUrl && !el.copilotApiUrl.value) el.copilotApiUrl.value = cfg.endpoint;
  if (el.copilotApiKey && !el.copilotApiKey.value && cfg.apiKey) el.copilotApiKey.value = cfg.apiKey;

  renderCopilotStatus();
  if (!state.lastCopilotResult) {
    renderCopilotResult(null);
  }

  el.drawerBackdrop.hidden = false;
  requestAnimationFrame(() => {
    el.drawerBackdrop.classList.add('is-open');
    el.copilotDrawer.classList.add('is-open');
    el.copilotDrawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    el.copilotInput?.focus();
  });
}

function closeCopilotDrawer() {
  if (!state.copilotOpen) return;
  state.copilotOpen = false;
  el.copilotToggleBtn?.setAttribute('aria-expanded', 'false');
  el.copilotDrawer.classList.remove('is-open');
  el.copilotDrawer.setAttribute('aria-hidden', 'true');
  if (!state.selectedTxnId) {
    el.drawerBackdrop.classList.remove('is-open');
    document.body.classList.remove('drawer-open');
    setTimeout(() => {
      if (!state.selectedTxnId && !state.copilotOpen) el.drawerBackdrop.hidden = true;
    }, 125);
  }
}

function toggleCopilotDrawer() {
  if (state.copilotOpen) {
    closeCopilotDrawer();
  } else {
    openCopilotDrawer();
  }
}

async function executeCopilotQuery(query, forcedAction = '') {
  const result = await runCopilotQuery({
    query,
    forcedAction,
    snapshot: {
      txns: state.txns,
      merchants: state.merchants,
      queue: state.queue,
      chainStatus: state.chainStatus,
      lang: state.lang,
    },
    isOnline: isEffectivelyOnline(),
  });
  renderCopilotResult(result);
}

function setupCopilotVoiceInput() {
  if (!el.copilotMicBtn) return;
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (typeof SpeechRec !== 'function') {
    el.copilotMicBtn.hidden = true;
    return;
  }

  el.copilotMicBtn.hidden = false;
  let recognition = null;
  let listening = false;

  el.copilotMicBtn.addEventListener('click', () => {
    if (listening && recognition) {
      recognition.stop();
      return;
    }

    try {
      recognition = new SpeechRec();
      recognition.lang = state.lang === 'hi' ? 'hi-IN' : 'en-IN';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      listening = true;
      el.copilotMicBtn.setAttribute('aria-pressed', 'true');
      el.copilotInput.placeholder = t('copilot.listening');

      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          el.copilotInput.value = transcript;
          void runSafely('Copilot voice query', () => executeCopilotQuery(transcript));
        }
      };
      recognition.onerror = () => {
        listening = false;
        el.copilotMicBtn.setAttribute('aria-pressed', 'false');
        el.copilotInput.placeholder = t('copilot.promptPlaceholder');
      };
      recognition.onend = () => {
        listening = false;
        el.copilotMicBtn.setAttribute('aria-pressed', 'false');
        el.copilotInput.placeholder = t('copilot.promptPlaceholder');
      };

      recognition.start();
    } catch {
      listening = false;
      el.copilotMicBtn.setAttribute('aria-pressed', 'false');
    }
  });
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
          `Chain broken at ${state.chainStatus.brokenAtId || `SEQ #${state.chainStatus.brokenAtSeq}`}.`,
          state.chainStatus.headHash.slice(0, 8),
          'amber'
        );
      }
    });
  });

  el.exportJsonBtn.addEventListener('click', () => {
    void runSafely('Export JSON', async () => {
      const snapshot = await exportLedgerSnapshot();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const stamp = snapshot.exportedAt.slice(0, 10);
      link.href = url;
      link.download = `gramledger-export-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showReceiptBanner(
        `Exported ${snapshot.ledger_txns.length} transaction(s) (${snapshot.chainValid ? 'VALID' : 'BROKEN'}).`,
        snapshot.headHash.slice(0, 8),
        snapshot.chainValid ? 'emerald' : 'amber'
      );
    });
  });

  el.importJsonBtn.addEventListener('click', () => {
    el.importJsonInput.click();
  });

  el.importJsonInput.addEventListener('change', () => {
    const file = el.importJsonInput.files?.[0];
    el.importJsonInput.value = '';
    if (!file) return;

    void runSafely('Import JSON', async () => {
      const rawText = await file.text();
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new Error('Malformed JSON file — unable to parse.');
      }

      const result = await importLedgerSnapshot(parsed);
      tamperBackups.clear();
      closeInspector();
      await refreshAllState();
      showReceiptBanner(
        `Imported ${result.importedCount} verified transaction(s) cleanly.`,
        result.headHash.slice(0, 8),
        'emerald'
      );
    });
  });

  el.printPassbookBtn.addEventListener('click', () => {
    renderTelemetry();
    window.print();
  });

  el.langButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextLang = btn.dataset.lang === 'hi' ? 'hi' : 'en';
      if (state.lang === nextLang) return;
      state.lang = nextLang;
      writeLangPref(nextLang);
      applyI18n();
      renderNetworkStatus();
      renderTelemetry();
      renderLedgerTable();
      renderSyncQueue();
      renderMerchants();
      if (state.selectedTxnId) {
        void runSafely('Refresh inspector', () => openInspector(state.selectedTxnId));
      }
      if (state.copilotOpen) {
        renderCopilotStatus();
        renderCopilotResult(
          state.lastCopilotResult
            ? answerOfflineQuery(el.copilotInput?.value || '', {
                txns: state.txns,
                merchants: state.merchants,
                queue: state.queue,
                chainStatus: state.chainStatus,
                lang: state.lang,
              })
            : null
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

  // Inspector Drawer & Copilot Drawer controls
  el.drawerCloseBtn.addEventListener('click', closeInspector);
  el.drawerBackdrop.addEventListener('click', () => {
    closeInspector();
    closeCopilotDrawer();
  });

  el.copilotToggleBtn?.addEventListener('click', toggleCopilotDrawer);
  el.copilotCloseBtn?.addEventListener('click', closeCopilotDrawer);

  const copilotConfigForm = document.getElementById('copilot-config-form');
  copilotConfigForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    writeCopilotConfig({
      endpoint: el.copilotApiUrl?.value || '',
      apiKey: el.copilotApiKey?.value || '',
    });
    renderCopilotStatus();
  });

  el.copilotClearConfigBtn?.addEventListener('click', () => {
    writeCopilotConfig({ endpoint: '', apiKey: '' });
    if (el.copilotApiUrl) el.copilotApiUrl.value = '';
    if (el.copilotApiKey) el.copilotApiKey.value = '';
    renderCopilotStatus();
  });

  el.copilotChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const action = chip.dataset.action || '';
      const query = el.copilotInput?.value || '';
      void runSafely('Copilot action', () => executeCopilotQuery(query, action));
    });
  });

  el.copilotForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = el.copilotInput?.value || '';
    void runSafely('Copilot query', () => executeCopilotQuery(query));
  });

  setupCopilotVoiceInput();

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

  // Keyboard shortcuts: A (Copilot), N (New), S (Sync), O (Offline), / (Search), Esc (Close/Clear/Blur)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (state.copilotOpen) {
        event.preventDefault();
        closeCopilotDrawer();
        return;
      }
      if (state.selectedTxnId) {
        event.preventDefault();
        closeInspector();
        return;
      }
      if (document.activeElement === el.ledgerSearch) {
        event.preventDefault();
        if (state.search || el.ledgerSearch.value) {
          state.search = '';
          el.ledgerSearch.value = '';
          renderLedgerTable();
        }
        el.ledgerSearch.blur();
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
    } else if (event.key === 'a' || event.key === 'A') {
      event.preventDefault();
      toggleCopilotDrawer();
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

function setPwaStatus(statusKey, tone) {
  state.pwaStatusKey = statusKey;
  state.pwaStatusTone = tone;
  if (!el.pwaStatusBadge || !el.pwaStatusLabel) return;
  el.pwaStatusBadge.className = `status-badge status-badge--${tone}`;
  el.pwaStatusLabel.textContent = t(statusKey);
}

async function requestPersistentStorage() {
  if (typeof navigator.storage?.persist !== 'function') return false;
  const alreadyPersisted = await navigator.storage.persisted?.();
  if (alreadyPersisted) return true;
  return navigator.storage.persist();
}

async function registerServiceWorker() {
  const isSupportedContext =
    'serviceWorker' in navigator &&
    (window.location.protocol === 'https:' ||
      window.location.protocol === 'http:');

  if (!isSupportedContext) {
    setPwaStatus('status.localOnly', 'muted');
    return;
  }

  const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });

  if (registration.active) {
    setPwaStatus('status.offlineReady', 'emerald');
  } else {
    setPwaStatus('status.caching', 'amber');
  }

  await navigator.serviceWorker.ready;
  setPwaStatus('status.offlineReady', 'emerald');
}

async function bootstrap() {
  applyI18n();
  await openLedgerDB();
  await ensureInitialSeed();
  bindEvents();
  await refreshAllState();

  void runSafely('Persistent storage', requestPersistentStorage);
  void runSafely('Service worker registration', registerServiceWorker);
}

document.addEventListener('DOMContentLoaded', () => {
  void runSafely('Initialize Aslitag', bootstrap);
});
