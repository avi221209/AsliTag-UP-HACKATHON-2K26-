/**
 * GramLedger — Operational Ledger Application Controller
 *
 * Wires IndexedDB (`db.js`) and SHA-256 cryptographic sync (`sync.js`) to the
 * sunlit utilitarian passbook UI, including the slide-over hash/payload
 * Inspector Drawer, keyboard shortcuts, and mobile-first passbook rows.
 */

import { listConfirmations, listLedgerEntries, listMerchants, listSyncQueue, openLedgerDB } from './db.js';
import {
  answerOfflineQuery,
  hasOnlineAgentConfig,
  readCopilotConfig,
  runAgentGoal,
  runCopilotQuery,
  writeCopilotConfig,
} from './agent.js';
import {
  buildCanonicalPayload,
  buildSignedReceiptToken,
  computeEntryHash,
  confirmCreditEntry,
  ensureInitialSeed,
  escapeCsvCell,
  evaluateOfflineUpiPolicy,
  exportLedgerSnapshot,
  findDuplicateUtr,
  flushSyncQueue,
  GENESIS_HASH,
  getDeviceKeyFingerprint,
  getLastCommitSignLatencyMs,
  importLedgerSnapshot,
  injectMockConflict,
  markTransactionQueueForOnlineUpi,
  OFFLINE_UPI_POLICY,
  recordTransaction,
  resetDemoLedger,
  resolveConflict,
  restoreTamperedRecord,
  simulateTamperRecord,
  skipCreditConfirmation,
  verifyCustomerConfirmation,
  verifyHashChain,
  verifyHashSignature,
  verifySignedReceiptToken,
} from './sync.js';

const OFFLINE_PREF_KEY = 'gramledger:manualOffline';
const LANG_PREF_KEY = 'gramledger:lang';

const I18N = {
  en: {
    'btn.sync': 'Sync',
    'btn.offlineMode': 'Offline Mode',
    'btn.goOnline': 'Go Online',
    'btn.exportJson': 'Export JSON',
    'btn.exportCsv': 'Export CSV',
    'btn.importJson': 'Import JSON',
    'btn.verifyReceipt': 'Verify Receipt',
    'btn.print': 'Print',
    'btn.diagnostics': 'Diagnostics',
    'btn.injectConflict': 'Inject Conflict',
    'btn.verify': 'Verify',
    'btn.close': 'Close',
    'btn.prevBlock': 'Prev Block',
    'btn.nextBlock': 'Next Block',
    'btn.copyJson': 'Copy JSON',
    'btn.copyReceipt': 'Copy Signed Receipt',
    'btn.receiptCopied': 'Receipt Copied',
    'btn.verifySignature': 'Verify Signature',
    'btn.clear': 'Clear',
    'btn.copied': 'Copied',
    'btn.confirmNow': 'Confirm Customer',
    'btn.clearFilters': 'Clear Filters',
    'btn.keepLocal': 'Keep Local',
    'btn.voidDup': 'Void Duplicate',
    'btn.inspectDiff': 'Inspect Diff',
    'btn.simTamper': 'Simulate Tamper',
    'btn.restoreRecord': 'Restore Record',
    'btn.resetDemo': 'Reset Demo Data',
    'btn.confirmReset': 'Confirm Reset?',
    'btn.cancel': 'Cancel',
    'btn.copilot': 'Copilot',
    'nav.howItWorks': 'How it works',
    'status.resolved': 'RESOLVED',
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
    'copilot.chipHealth': 'Health Check',
    'copilot.chipBigPending': 'Find Big Pending',
    'copilot.promptLabel': 'Transaction note or ledger question',
    'copilot.promptPlaceholder': 'e.g. Asha Devi 1500 upi UTR998811',
    'copilot.run': 'Run',
    'copilot.fillForm': 'Fill Entry Form',
    'copilot.txChipsLabel': 'Inspect Referenced Blocks',
    'copilot.toolTrace': 'Execution Trace',
    'copilot.agentResult': 'Agent Goal Result',
    'copilot.approvalTitle': 'Approval Required',
    'copilot.approveExecute': 'Approve & Execute',
    'copilot.dismiss': 'Dismiss',
    'copilot.approvalNotice': 'Requires explicit approval before changing ledger state.',
    'copilot.readyTitle': 'Offline Agent Ready',
    'copilot.readySummary': 'Parse English/Hinglish transactions or ask about balances, pending queue, chain integrity, and >2.5x anomalies.',
    'copilot.listening': 'Listening…',
    'copilot.filledBanner': 'Filled entry form from Copilot — review and click Issue Credit or Record Repayment.',
    'banner.offlineMode': 'Offline Mode active — entries save to IndexedDB and queue as PENDING.',
    'banner.offlineSyncBlocked': 'Offline mode active — {count} item(s) queued in IndexedDB.',
    'banner.networkLost': 'Network lost — operating offline on IndexedDB.',
    'banner.syncProcessed': 'Simulated sync: {synced} reconciled locally, {conflicts} conflict(s) flagged.',
    'banner.syncedClean': 'Simulated sync reconciled {synced} queued transaction(s) locally.',
    'banner.syncClear': 'Simulated sync queue clear. All local entries verified.',
    'banner.conflictResolved': 'Conflict resolved locally: {detail}.',
    'banner.conflictLocal': 'Local entry marked synced (simulated)',
    'banner.conflictVoided': 'Duplicate voided (chain preserved)',
    'banner.txConflict': '{id} flagged as CONFLICT (duplicate reference).',
    'banner.txSynced': 'Simulated sync {id} · {type} {amount}',
    'banner.txPending': 'Queued offline (PENDING) · {id}',
    'banner.conflictInjectedNow': 'Conflict detected on {id} — click row or use Sync Queue to resolve.',
    'banner.conflictInjectedOffline': 'Conflicting entry {id} queued offline — sync to trigger detection.',
    'banner.chainValid': 'SHA-256 chain intact: {verified}/{total} blocks verified.',
    'banner.chainBroken': 'Chain broken at {target}.',
    'banner.exported': 'Exported {count} transaction(s) ({status}).',
    'banner.exportedCsv': 'Exported {count} entry(ies) as UTF-8 BOM CSV.',
    'dup.alertTitle': 'DUPLICATE UTR GUARD',
    'dup.logAnyway': 'Log Anyway',
    'dup.dismiss': 'Dismiss',
    'dup.detectedMsg': 'Duplicate UTR detected — already logged in {id}',
    'banner.imported': 'Imported {count} verified transaction(s) cleanly.',
    'banner.malformedJson': 'Malformed JSON file — unable to parse.',
    'banner.tamperSimulated': 'Tamper simulated on {id} (+₹1 without re-hashing) — chain BROKEN AT {id}.',
    'banner.tamperRestored': 'Restored {id} — SHA-256 chain integrity VALID.',
    'banner.resetComplete': 'Demo ledger reset to initial UP records.',
    'banner.error': '{context}: {detail}',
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
    'entry.modeCredit': 'GIVE CREDIT',
    'entry.modeRepay': 'GOT PAYMENT',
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
    'status.signedP256': 'SIGNED · ECDSA-P256',
    'status.sigInvalid': 'SIG INVALID',
    'status.unsigned': 'UNSIGNED',
    'status.authenticSig': 'AUTHENTIC SIGNATURE',
    'status.forgedSig': 'FORGED / TAMPERED',
    'status.confirmed': 'CONFIRMED',
    'status.unconfirmed': 'UNCONFIRMED',
    'status.confirmTampered': 'CONFIRM INVALID',
    'banner.confirmed': 'Customer confirmed {id} offline (device-signed).',
    'banner.unconfirmed': '{id} marked UNCONFIRMED (signature skipped).',
    'confirm.sigRequired': 'कृपया पहले हस्ताक्षर करें · Draw a non-empty signature before agreeing.',
    'modal.verifyTitle': 'Verify Signed Receipt',
    'modal.verifyLabel': 'Paste Base64 signed receipt token (offline ECDSA P-256)',
    'modal.verifyPlaceholder': 'eyJ2IjoxLCJhbGciOiJFQ0RTQS1QMjU2LVNIQTI1NiIs...',
    'modal.verifyValidReason': 'Canonical SHA-256 digest and ECDSA P-256 device signature verified offline.',
    'modal.verifyHashMismatch': 'Payload digest mismatch: receipt fields were altered after hashing.',
    'modal.verifySigInvalid': 'ECDSA P-256 signature verification failed for this payload hash and public key.',
    'modal.verifyMalformed': 'Malformed receipt token: unable to decode base64 JSON proof.',
    'modal.verifyEmpty': 'Paste a signed receipt token before running verification.',
    'modal.verifyAlg': 'Algorithm',
    'modal.verifyHashCheck': 'SHA-256 Digest',
    'modal.verifySigCheck': 'ECDSA P-256 Sig',
    'modal.pass': 'PASS',
    'modal.fail': 'FAIL',
    'banner.receiptCopied': 'Copied signed ECDSA-P256 receipt token for {id}.',
    'policy.alertTitle': 'OFFLINE UPI CAP GUARD',
    'policy.switchCash': 'Switch to CASH',
    'policy.queueOnline': 'Queue for Online UPI',
    'policy.queuedMarked': 'Marked: QUEUE_FOR_ONLINE_UPI',
    'policy.capLabel': 'Offline UPI Cap',
    'policy.perTxnHint': 'Max ₹500/txn',
    'policy.dailyPrefix': 'Daily',
    'policy.perTxnBreach': 'exceeds ₹500/txn offline limit',
    'policy.pendingBreach': 'exceeds ₹2,000 pending offline UPI cap',
    'policy.dailyBreach': 'exceeds ₹4,000 daily offline UPI cap',
    'policy.alertDetail': 'Amount {amount} {reasons}. Switch to CASH or queue for online UPI.',
    'policy.postSubmitDetail': '{id} ({amount}) saved offline above local offline UPI caps ({reasons}).',
    'policy.armedDetail': 'Entry marked as QUEUE_FOR_ONLINE_UPI — excluded from local offline UPI cap.',
    'policy.bannerQueuedOnline': '{id} marked as QUEUE_FOR_ONLINE_UPI.',
    'policy.railSwitchedCash': 'Switched payment rail to CASH for local recording.',
    'empty.noMatchTitle': 'No matching ledger entries',
    'empty.noMatchDesc': 'Adjust the active status filter or search query.',
    'empty.noTxTitle': 'No transactions recorded yet',
    'empty.noTxDesc': 'Use New Transaction above to issue credit or record a repayment.',
    'empty.queueTitle': 'Queue clear',
    'empty.queueDesc': 'All local entries are reconciled in simulated sync.',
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
    'drawer.signature': 'Device Signature (ECDSA P-256)',
    'drawer.pubKey': 'Device Public Key (JWK)',
    'drawer.idempotencyKey': 'Idempotency Key',
    'drawer.confirmation': 'Customer Confirmation',
    'drawer.confHash': 'Confirmation Hash (SHA-256)',
    'drawer.sigHash': 'Signature Hash (SHA-256)',
    'drawer.confDeviceSig': 'Confirmation Device Signature',
    'drawer.confThumb': 'Captured Signature',
    'drawer.localDevice': 'Local Device',
    'drawer.remoteState': 'Remote State',
    'drawer.fieldTxn': 'TX',
    'drawer.fieldNode': 'Node',
    'drawer.fieldBorrower': 'Borrower',
    'drawer.fieldAmount': 'Amount',
    'drawer.fieldRef': 'UTR / Ref',
    'drawer.fieldIdem': 'Idem Key',
    'drawer.fieldStatus': 'Status',
    'diag.title': 'System & Crypto Diagnostics',
    'diag.sectionCrypto': 'ECDSA P-256 Identity & Latency',
    'diag.sectionStorage': 'IndexedDB Storage & PWA Cache',
    'diag.fingerprint': 'Public Key Fingerprint (SHA-256)',
    'diag.latency': 'Last Commit + ECDSA Sign',
    'diag.storage': 'IndexedDB Usage / Quota',
    'diag.swVersion': 'Service Worker Cache',
    'diag.netState': 'Connectivity Mode',
    'diag.latencyNone': 'Pending first commit',
    'diag.storageUnsupported': 'Storage estimate unavailable',
  },
  hi: {
    'btn.sync': 'सिंक',
    'btn.offlineMode': 'ऑफ़लाइन मोड',
    'btn.goOnline': 'ऑनलाइन हों',
    'btn.exportJson': 'निर्यात JSON',
    'btn.exportCsv': 'निर्यात CSV',
    'btn.importJson': 'आयात JSON',
    'btn.verifyReceipt': 'रसीद जाँचें',
    'btn.print': 'प्रिंट',
    'btn.diagnostics': 'सिस्टम जाँच',
    'btn.injectConflict': 'टकराव जोड़ें',
    'btn.verify': 'जाँचें',
    'btn.close': 'बंद करें',
    'btn.prevBlock': 'पिछला ब्लॉक',
    'btn.nextBlock': 'अगला ब्लॉक',
    'btn.copyJson': 'JSON कॉपी',
    'btn.copyReceipt': 'हस्ताक्षरित रसीद कॉपी',
    'btn.receiptCopied': 'रसीद कॉपी हुई',
    'btn.verifySignature': 'हस्ताक्षर जाँचें',
    'btn.clear': 'साफ़ करें',
    'btn.copied': 'कॉपी हुआ',
    'btn.confirmNow': 'ग्राहक पुष्टि करें',
    'btn.clearFilters': 'फ़िल्टर हटाएँ',
    'btn.keepLocal': 'स्थानीय रखें',
    'btn.voidDup': 'डुप्लिकेट रद्द',
    'btn.inspectDiff': 'अंतर देखें',
    'btn.simTamper': 'छेड़छाड़ जाँच',
    'btn.restoreRecord': 'रिकॉर्ड बहाल',
    'btn.resetDemo': 'डेमो रीसेट',
    'btn.confirmReset': 'रीसेट पक्का करें?',
    'btn.cancel': 'रद्द करें',
    'btn.copilot': 'कोपायलट',
    'nav.howItWorks': 'यह कैसे काम करता है',
    'status.resolved': 'निपटारा',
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
    'copilot.chipHealth': 'स्वास्थ्य जाँच',
    'copilot.chipBigPending': 'बड़े बकाया खोजें',
    'copilot.promptLabel': 'लेनदेन नोट या बहीखाता प्रश्न लिखें',
    'copilot.promptPlaceholder': 'जैसे Asha Devi 1500 upi UTR998811',
    'copilot.run': 'चलाएँ',
    'copilot.fillForm': 'फॉर्म भरें',
    'copilot.txChipsLabel': 'संबंधित ब्लॉक खोलें',
    'copilot.toolTrace': 'निष्पादन ट्रेस',
    'copilot.agentResult': 'एजेंट परिणाम',
    'copilot.approvalTitle': 'स्वीकृति आवश्यक',
    'copilot.approveExecute': 'स्वीकृत कर चलाएँ',
    'copilot.dismiss': 'ख़ारिज',
    'copilot.approvalNotice': 'बहीखाता बदलने से पहले स्पष्ट स्वीकृति आवश्यक है।',
    'copilot.readyTitle': 'ऑफ़लाइन एजेंट तैयार',
    'copilot.readySummary': 'अंग्रेजी/हिंग्लिश लेनदेन पार्स करें या बकाया, लंबित कतार, चेन अखंडता व >2.5x असामान्य प्रविष्टि पूछें।',
    'copilot.listening': 'सुन रहा है…',
    'copilot.filledBanner': 'कोपायलट से फॉर्म भरा गया — जाँचकर उधार दें या भुगतान दर्ज चुनें।',
    'banner.offlineMode': 'ऑफ़लाइन मोड सक्रिय — प्रविष्टियाँ IndexedDB में बकाया के रूप में सहेजी जाएँगी।',
    'banner.offlineSyncBlocked': 'ऑफ़लाइन मोड सक्रिय — {count} प्रविष्टि(याँ) IndexedDB कतार में सुरक्षित हैं।',
    'banner.networkLost': 'नेटवर्क बंद — स्थानीय IndexedDB पर ऑफ़लाइन कार्य जारी है।',
    'banner.syncProcessed': 'सिम्युलेटेड सिंक पूर्ण: {synced} स्थानीय रूप से सिंक, {conflicts} टकराव चिह्नित।',
    'banner.syncedClean': 'सिम्युलेटेड सिंक द्वारा {synced} लंबित लेनदेन स्थानीय रूप से सत्यापित हुए।',
    'banner.syncClear': 'सिम्युलेटेड सिंक कतार खाली है। सभी स्थानीय प्रविष्टियाँ सत्यापित हैं।',
    'banner.conflictResolved': 'टकराव सुलझाया गया: {detail}।',
    'banner.conflictLocal': 'स्थानीय प्रविष्टि सिंक चिह्नित (सिम्युलेटेड)',
    'banner.conflictVoided': 'डुप्लिकेट रद्द (चेन सुरक्षित)',
    'banner.txConflict': '{id} में टकराव पाया गया (डुप्लिकेट संदर्भ)।',
    'banner.txSynced': 'सिम्युलेटेड सिंक {id} · {type} {amount}',
    'banner.txPending': 'ऑफ़लाइन कतारबद्ध (बकाया) · {id}',
    'banner.conflictInjectedNow': '{id} पर टकराव मिला — पंक्ति खोलें या सिंक कतार से सुलझाएँ।',
    'banner.conflictInjectedOffline': 'टकराव प्रविष्टि {id} ऑफ़लाइन कतारबद्ध — जाँच के लिए सिंक करें।',
    'banner.chainValid': 'SHA-256 चेन वैध है: {verified}/{total} ब्लॉक सत्यापित।',
    'banner.chainBroken': '{target} पर चेन अखंडता भंग पाई गई।',
    'banner.exported': '{count} लेनदेन निर्यात किए गए ({status})।',
    'banner.exportedCsv': '{count} प्रविष्टि(याँ) UTF-8 BOM CSV के रूप में निर्यात हुईं।',
    'dup.alertTitle': 'डुप्लिकेट UTR सुरक्षा',
    'dup.logAnyway': 'फिर भी दर्ज करें',
    'dup.dismiss': 'ख़ारिज',
    'dup.detectedMsg': 'डुप्लिकेट UTR मिला — {id} में पहले से दर्ज है',
    'banner.imported': '{count} सत्यापित लेनदेन सफलतापूर्वक आयात हुए।',
    'banner.malformedJson': 'अमान्य JSON फ़ाइल — पढ़ा नहीं जा सका।',
    'banner.tamperSimulated': '{id} पर छेड़छाड़ की गई (+₹1 बिना री-हैश) — चेन {id} पर भंग।',
    'banner.tamperRestored': '{id} बहाल किया गया — SHA-256 चेन वैध है।',
    'banner.resetComplete': 'डेमो बहीखाता प्रारंभिक UP रिकॉर्ड पर रीसेट हो गया।',
    'banner.error': '{context}: {detail}',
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
    'entry.modeCredit': 'उधार दें',
    'entry.modeRepay': 'पैसे मिले',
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
    'status.signedP256': 'हस्ताक्षरित · ECDSA-P256',
    'status.sigInvalid': 'अमान्य हस्ताक्षर',
    'status.unsigned': 'बिना हस्ताक्षर',
    'status.authenticSig': 'प्रामाणिक हस्ताक्षर',
    'status.forgedSig': 'जाली / छेड़छाड़',
    'status.confirmed': 'पुष्ट',
    'status.unconfirmed': 'अपुष्ट',
    'status.confirmTampered': 'पुष्टि अमान्य',
    'banner.confirmed': '{id} पर ग्राहक पुष्टि ऑफ़लाइन सहेजी गई।',
    'banner.unconfirmed': '{id} को अपुष्ट (हस्ताक्षर छोड़ा गया) चिह्नित किया गया।',
    'confirm.sigRequired': 'कृपया पहले हस्ताक्षर करें · Draw a non-empty signature before agreeing.',
    'modal.verifyTitle': 'हस्ताक्षरित रसीद सत्यापन',
    'modal.verifyLabel': 'Base64 हस्ताक्षरित रसीद टोकन पेस्ट करें (ऑफ़लाइन ECDSA P-256)',
    'modal.verifyPlaceholder': 'eyJ2IjoxLCJhbGciOiJFQ0RTQS1QMjU2LVNIQTI1NiIs...',
    'modal.verifyValidReason': 'SHA-256 डाइजेस्ट और ECDSA P-256 डिवाइस हस्ताक्षर ऑफ़लाइन सत्यापित हुए।',
    'modal.verifyHashMismatch': 'पेलोड डाइजेस्ट असंगति: हैशिंग के बाद रसीद विवरण बदला गया है।',
    'modal.verifySigInvalid': 'इस हैश और पब्लिक कुंजी के लिए ECDSA P-256 हस्ताक्षर अमान्य है।',
    'modal.verifyMalformed': 'अमान्य रसीद टोकन: Base64 JSON पढ़ा नहीं जा सका।',
    'modal.verifyEmpty': 'जाँचने से पहले हस्ताक्षरित रसीद टोकन पेस्ट करें।',
    'modal.verifyAlg': 'एल्गोरिदम',
    'modal.verifyHashCheck': 'SHA-256 डाइजेस्ट',
    'modal.verifySigCheck': 'ECDSA P-256 हस्ताक्षर',
    'modal.pass': 'सफल',
    'modal.fail': 'विफल',
    'banner.receiptCopied': '{id} का हस्ताक्षरित ECDSA-P256 रसीद टोकन कॉपी हुआ।',
    'policy.alertTitle': 'ऑफ़लाइन UPI सीमा चेतावनी',
    'policy.switchCash': 'CASH में बदलें',
    'policy.queueOnline': 'ऑनलाइन UPI हेतु कतारबद्ध',
    'policy.queuedMarked': 'चिह्नित: QUEUE_FOR_ONLINE_UPI',
    'policy.capLabel': 'ऑफ़लाइन UPI सीमा',
    'policy.perTxnHint': 'अधिकतम ₹500/लेनदेन',
    'policy.dailyPrefix': 'दैनिक',
    'policy.perTxnBreach': '₹500/लेनदेन सीमा से अधिक',
    'policy.pendingBreach': '₹2,000 लंबित ऑफ़लाइन UPI सीमा से अधिक',
    'policy.dailyBreach': '₹4,000 दैनिक ऑफ़लाइन UPI सीमा से अधिक',
    'policy.alertDetail': 'राशि {amount} {reasons}। CASH चुनें या ऑनलाइन UPI हेतु कतारबद्ध करें।',
    'policy.postSubmitDetail': '{id} ({amount}) स्थानीय ऑफ़लाइन UPI सीमा से ऊपर सहेजा गया ({reasons})।',
    'policy.armedDetail': 'प्रविष्टि QUEUE_FOR_ONLINE_UPI चिह्नित — स्थानीय ऑफ़लाइन UPI सीमा से बाहर।',
    'policy.bannerQueuedOnline': '{id} को QUEUE_FOR_ONLINE_UPI के रूप में चिह्नित किया गया।',
    'policy.railSwitchedCash': 'स्थानीय रिकॉर्डिंग हेतु माध्यम CASH में बदला गया।',
    'empty.noMatchTitle': 'कोई मिलान प्रविष्टि नहीं',
    'empty.noMatchDesc': 'स्थिति फ़िल्टर या खोज शब्द बदलकर देखें।',
    'empty.noTxTitle': 'अभी कोई लेनदेन दर्ज नहीं',
    'empty.noTxDesc': 'उधार देने या भुगतान दर्ज करने के लिए ऊपर नया लेनदेन भरें।',
    'empty.queueTitle': 'कतार खाली है',
    'empty.queueDesc': 'सभी स्थानीय प्रविष्टियाँ सिम्युलेटेड सिंक में अद्यतन हैं।',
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
    'drawer.signature': 'डिवाइस हस्ताक्षर (ECDSA P-256)',
    'drawer.pubKey': 'डिवाइस पब्लिक कुंजी (JWK)',
    'drawer.idempotencyKey': 'आइडेम्पोटेंसी कुंजी',
    'drawer.confirmation': 'ग्राहक पुष्टि',
    'drawer.confHash': 'पुष्टि हैश (SHA-256)',
    'drawer.sigHash': 'हस्ताक्षर हैश (SHA-256)',
    'drawer.confDeviceSig': 'पुष्टि डिवाइस हस्ताक्षर',
    'drawer.confThumb': 'दर्ज हस्ताक्षर',
    'drawer.localDevice': 'स्थानीय डिवाइस',
    'drawer.remoteState': 'रिमोट स्थिति',
    'drawer.fieldTxn': 'TX',
    'drawer.fieldNode': 'नोड',
    'drawer.fieldBorrower': 'ग्राहक',
    'drawer.fieldAmount': 'राशि',
    'drawer.fieldRef': 'UTR / संदर्भ',
    'drawer.fieldIdem': 'कुंजी',
    'drawer.fieldStatus': 'स्थिति',
    'diag.title': 'सिस्टम और क्रिप्टो निदान',
    'diag.sectionCrypto': 'ECDSA P-256 पहचान व गति',
    'diag.sectionStorage': 'IndexedDB संग्रहण व PWA कैश',
    'diag.fingerprint': 'पब्लिक कुंजी फ़िंगरप्रिंट (SHA-256)',
    'diag.latency': 'अंतिम कमिट + ECDSA हस्ताक्षर',
    'diag.storage': 'IndexedDB उपयोग / कोटा',
    'diag.swVersion': 'सर्विस वर्कर कैश',
    'diag.netState': 'कनेक्टिविटी स्थिति',
    'diag.latencyNone': 'पहली प्रविष्टि प्रतीक्षित',
    'diag.storageUnsupported': 'स्टोरेज अनुमान अनुपलब्ध',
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

function t(key, vars = {}) {
  let template = I18N[state.lang]?.[key] ?? I18N.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    template = template.replaceAll(`{${k}}`, String(v));
  }
  return template;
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
  queueForOnlineUpi: false,
  lastBreachedTxnId: null,
  duplicateUtrGuard: null,
  filter: 'ALL',
  search: '',
  selectedTxnId: null,
  entrySheetOpen: false,
  activeEntryType: 'CREDIT',
  lastEntryOpener: null,
  copilotOpen: false,
  verifyModalOpen: false,
  diagnosticsModalOpen: false,
  confirmScreenTxnId: null,
  confirmHasInk: false,
  confirmPointCount: 0,
  lastVerifyResult: null,
  lastCopilotResult: null,
  lastCopilotAction: '',
  lastCopilotGoal: '',
  lastBanner: null,
  pwaStatusKey: 'status.localOnly',
  pwaStatusTone: 'muted',
  txns: [],
  merchants: [],
  queue: [],
  confirmationsMap: new Map(),
  confirmVerificationMap: new Map(),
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

  entryFormPanel: document.getElementById('entry-form-panel'),
  entrySheetBackdrop: document.getElementById('entry-sheet-backdrop'),
  entryCloseBtn: document.getElementById('entry-close-btn'),
  entryModeTag: document.getElementById('entry-mode-tag'),
  openCreditFormBtn: document.getElementById('open-credit-form-btn'),
  openRepayFormBtn: document.getElementById('open-repay-form-btn'),
  entrySubmitCreditBtn: document.querySelector('#ledger-entry-form [data-tx-type="CREDIT"]'),
  entrySubmitRepayBtn: document.querySelector('#ledger-entry-form [data-tx-type="REPAYMENT"]'),
  entryForm: document.getElementById('ledger-entry-form'),
  borrowerInput: document.getElementById('borrower-name'),
  merchantSuggestions: document.getElementById('merchant-suggestions'),
  amountInput: document.getElementById('entry-amount'),
  railSelect: document.getElementById('entry-rail'),
  refInput: document.getElementById('entry-ref'),

  receiptBanner: document.getElementById('receipt-banner'),
  receiptMessage: document.getElementById('receipt-message'),
  receiptHash: document.getElementById('receipt-hash'),

  rbiPolicyAlert: document.getElementById('rbi-policy-alert'),
  rbiPolicyMessage: document.getElementById('rbi-policy-message'),
  policySwitchCashBtn: document.getElementById('policy-switch-cash-btn'),
  policyQueueOnlineBtn: document.getElementById('policy-queue-online-btn'),
  dupUtrAlert: document.getElementById('dup-utr-alert'),
  dupUtrMessage: document.getElementById('dup-utr-message'),
  dupUtrLogAnywayBtn: document.getElementById('dup-utr-log-anyway-btn'),
  dupUtrDismissBtn: document.getElementById('dup-utr-dismiss-btn'),
  policyCapValue: document.getElementById('policy-cap-value'),
  policyCapBarWrap: document.getElementById('policy-cap-bar-wrap'),
  policyCapFill: document.getElementById('policy-cap-fill'),
  policyDailyValue: document.getElementById('policy-daily-value'),

  ledgerRowCount: document.getElementById('ledger-row-count'),
  exportJsonBtn: document.getElementById('export-json-btn'),
  exportCsvBtn: document.getElementById('export-csv-btn'),
  importJsonBtn: document.getElementById('import-json-btn'),
  importJsonInput: document.getElementById('import-json-input'),
  verifyReceiptBtn: document.getElementById('verify-receipt-btn'),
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
  diagnosticsBtn: document.getElementById('diagnostics-btn'),
  resetDemoBtn: document.getElementById('reset-demo-btn'),
  resetConfirmGroup: document.getElementById('reset-confirm-group'),
  resetConfirmBtn: document.getElementById('reset-confirm-btn'),
  resetCancelBtn: document.getElementById('reset-cancel-btn'),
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

  verifyModalBackdrop: document.getElementById('verify-modal-backdrop'),
  verifyModal: document.getElementById('verify-modal'),
  verifyModalCloseBtn: document.getElementById('verify-modal-close-btn'),
  verifyReceiptForm: document.getElementById('verify-receipt-form'),
  verifyReceiptInput: document.getElementById('verify-receipt-input'),
  verifyReceiptClearBtn: document.getElementById('verify-receipt-clear-btn'),
  verifyReceiptResult: document.getElementById('verify-receipt-result'),

  diagnosticsModalBackdrop: document.getElementById('diagnostics-modal-backdrop'),
  diagnosticsModal: document.getElementById('diagnostics-modal'),
  diagnosticsModalCloseBtn: document.getElementById('diagnostics-modal-close-btn'),
  diagnosticsModalBody: document.getElementById('diagnostics-modal-body'),

  confirmScreen: document.getElementById('customer-confirm-screen'),
  confirmEntryId: document.getElementById('confirm-entry-id'),
  confirmStatusBadge: document.getElementById('confirm-status-badge'),
  confirmStatusLabel: document.getElementById('confirm-status-label'),
  confirmRailRef: document.getElementById('confirm-rail-ref'),
  confirmBorrower: document.getElementById('confirm-borrower'),
  confirmAmount: document.getElementById('confirm-amount'),
  confirmDate: document.getElementById('confirm-date'),
  confirmTxnCode: document.getElementById('confirm-txn-code'),
  confirmSigPad: document.getElementById('confirm-sig-pad'),
  confirmClearSigBtn: document.getElementById('confirm-clear-sig-btn'),
  confirmSigState: document.getElementById('confirm-sig-state'),
  confirmSigError: document.getElementById('confirm-sig-error'),
  confirmAgreeBtn: document.getElementById('confirm-agree-btn'),
  confirmSkipBtn: document.getElementById('confirm-skip-btn'),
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

function getConfirmationStatusMeta(txn) {
  if (!txn || txn.type !== 'CREDIT') return null;
  const conf = state.confirmationsMap.get(txn.id);
  if (!conf) {
    return { label: t('status.unconfirmed'), tone: 'amber', variant: 'stamp', conf: null, check: null };
  }
  const check = state.confirmVerificationMap.get(txn.id);
  if (check && check.valid) {
    return { label: t('status.confirmed'), tone: 'emerald', variant: 'stamp', conf, check };
  }
  return { label: t('status.confirmTampered'), tone: 'amber', variant: 'stamp', conf, check };
}

function createStatusBadge(label, tone, variant = 'pill') {
  const badge = document.createElement('span');
  const stampClass = variant === 'stamp' ? ` status-stamp status-stamp--${tone}` : '';
  badge.className = `status-badge status-badge--${tone}${stampClass}`;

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

function showBannerKey(key, vars = {}, shortHash = '', tone = 'amber') {
  state.lastBanner = { key, vars, shortHash, tone };
  const resolvedVars = { ...vars };
  if (resolvedVars.detailKey) {
    resolvedVars.detail = t(resolvedVars.detailKey);
  }
  if (resolvedVars.statusKey) {
    resolvedVars.status = t(resolvedVars.statusKey);
  }
  showReceiptBanner(t(key, resolvedVars), shortHash, tone);
}

async function runSafely(contextLabel, task) {
  try {
    return await task();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[GramLedger] ${contextLabel}:`, error);
    showBannerKey('banner.error', { context: contextLabel, detail }, '', 'amber');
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

  if (state.lastBanner && !el.receiptBanner.hidden) {
    showBannerKey(
      state.lastBanner.key,
      state.lastBanner.vars,
      state.lastBanner.shortHash,
      state.lastBanner.tone
    );
  }

  setPwaStatus(state.pwaStatusKey, state.pwaStatusTone);
  updateEntryModeUI();
  renderPolicyMeter();
  evaluateFormPolicyAlert();
  renderDuplicateUtrGuard();
  if (state.diagnosticsModalOpen) {
    void runSafely('Refresh diagnostics', renderDiagnosticsModal);
  }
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
    tdRef.textContent = `${txn.rail} · ${txn.reference}${txn.policyTag === 'QUEUE_FOR_ONLINE_UPI' ? ' · [QUEUE_FOR_ONLINE_UPI]' : ''}`;

    const tdStatus = document.createElement('td');
    tdStatus.className = 'col-status';
    const statusStack = document.createElement('div');
    statusStack.className = 'status-stack';
    const statusMeta = mapStatusMeta(txn.syncStatus);
    statusStack.appendChild(createStatusBadge(statusMeta.label, statusMeta.tone));
    const confMeta = getConfirmationStatusMeta(txn);
    if (confMeta) {
      statusStack.appendChild(createStatusBadge(confMeta.label, confMeta.tone, confMeta.variant));
    }
    tdStatus.appendChild(statusStack);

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
    leftText.textContent = `${item.rail} · ${formatINR(item.amount)}${item.policyTag === 'QUEUE_FOR_ONLINE_UPI' ? ' · [ONLINE UPI]' : ''}`;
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
    idempotencyKey: txn.idempotencyKey || null,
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
      policyTag: txn.policyTag || null,
      queueId: queueItem?.id || null,
      attempts: queueItem?.attempts || 0,
      conflictReason: txn.conflictReason || null,
      syncedAt: txn.syncedAt || null,
    },
  };
}

function createDiffFieldRow(label, value, changed = false) {
  const row = document.createElement('div');
  row.className = `diff-field${changed ? ' diff-field--changed' : ''}`;
  const k = document.createElement('span');
  k.className = 'kv-label';
  k.textContent = label;
  const v = document.createElement('span');
  v.className = 'mono';
  v.textContent = value;
  row.append(k, v);
  return row;
}

async function openInspector(txnId) {
  if (state.entrySheetOpen) closeEntrySheet({ restoreFocus: false });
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
    createKvRow(t('drawer.node'), txn.originNode, true),
    createKvRow(t('drawer.idempotencyKey'), txn.idempotencyKey || '--', true)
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
  const hasSignature = Boolean(txn.signatureB64 || txn.devicePubKeyJwk);
  const sigOk =
    Boolean(txn.signatureB64 && txn.devicePubKeyJwk) &&
    (await verifyHashSignature(txn.hash, txn.signatureB64, txn.devicePubKeyJwk));
  const blockValid =
    recomputed === txn.hash && txn.previousHash === expectedPrev && (!hasSignature || sigOk);

  const badgeCluster = document.createElement('div');
  badgeCluster.className = 'panel__actions';
  const sigBadge = createStatusBadge(
    !hasSignature
      ? t('status.unsigned')
      : sigOk
        ? t('status.signedP256')
        : t('status.sigInvalid'),
    !hasSignature ? 'muted' : sigOk ? 'emerald' : 'amber'
  );
  const chainBadge = createStatusBadge(blockValid ? t('status.valid') : t('status.mismatch'), blockValid ? 'emerald' : 'amber');
  badgeCluster.append(sigBadge, chainBadge);

  const chainSec = buildDrawerSection(t('drawer.chain'), badgeCluster);
  const preImage = `${txn.previousHash}|${buildCanonicalPayload(txn)}|${txn.timestamp}`;
  chainSec.body.append(
    createHashBlock(t('drawer.prevHash'), txn.previousHash),
    createHashBlock(t('drawer.currHash'), txn.hash),
    createHashBlock(t('drawer.preImage'), preImage)
  );

  if (hasSignature) {
    chainSec.body.append(
      createHashBlock(t('drawer.signature'), txn.signatureB64 || '--'),
      createHashBlock(
        t('drawer.pubKey'),
        txn.devicePubKeyJwk ? JSON.stringify(txn.devicePubKeyJwk) : '--'
      )
    );
  }

  const backupAmount =
    tamperBackups.get(txn.id) ??
    (typeof txn._tamperOriginalAmount === 'number' ? txn._tamperOriginalAmount : null);
  const isTampered = backupAmount !== null;

  const tamperActions = document.createElement('div');
  tamperActions.className = 'queue-item__actions';

  const copyReceiptBtn = document.createElement('button');
  copyReceiptBtn.type = 'button';
  copyReceiptBtn.id = 'drawer-copy-receipt-btn';
  copyReceiptBtn.className = 'btn btn--sm btn--emerald';
  copyReceiptBtn.textContent = t('btn.copyReceipt');
  copyReceiptBtn.disabled = !(txn.signatureB64 && txn.devicePubKeyJwk);
  copyReceiptBtn.addEventListener('click', () => {
    void runSafely('Copy signed receipt', async () => {
      const token = buildSignedReceiptToken(txn);
      await copyTextWithFallback(token);
      copyReceiptBtn.textContent = t('btn.receiptCopied');
      showBannerKey('banner.receiptCopied', { id: txn.id }, txn.shortHash, 'emerald');
      setTimeout(() => {
        copyReceiptBtn.textContent = t('btn.copyReceipt');
      }, 1500);
    });
  });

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
        showBannerKey('banner.tamperRestored', { id: txn.id }, txn.shortHash, 'emerald');
      } else {
        tamperBackups.set(txn.id, Number(txn.amount));
        await simulateTamperRecord(txn.id, Number(txn.amount));
        await refreshAllState();
        showBannerKey('banner.tamperSimulated', { id: txn.id }, txn.shortHash, 'amber');
      }
    });
  });
  tamperActions.append(copyReceiptBtn, tamperBtn);
  chainSec.body.appendChild(tamperActions);

  el.drawerBody.appendChild(chainSec.section);

  // 2b. Offline Customer Confirmation (for CREDIT entries)
  if (txn.type === 'CREDIT') {
    const confMeta = getConfirmationStatusMeta(txn);
    const confBadge = createStatusBadge(confMeta.label, confMeta.tone, confMeta.variant);
    const confSec = buildDrawerSection(t('drawer.confirmation'), confBadge);

    if (confMeta.conf) {
      confSec.body.append(
        createHashBlock(t('drawer.confHash'), confMeta.conf.confirmationHash || '--'),
        createHashBlock(t('drawer.sigHash'), confMeta.conf.signatureHash || '--'),
        createHashBlock(t('drawer.confDeviceSig'), confMeta.conf.deviceSignatureB64 || '--')
      );
      if (confMeta.conf.signatureDataUrl) {
        const thumbWrap = document.createElement('div');
        thumbWrap.className = 'hash-block';
        const thumbLabel = document.createElement('span');
        thumbLabel.className = 'kv-label';
        thumbLabel.textContent = t('drawer.confThumb');
        const img = document.createElement('img');
        img.className = 'confirm-sig-thumb';
        img.alt = `Signature for ${txn.id}`;
        img.src = confMeta.conf.signatureDataUrl;
        thumbWrap.append(thumbLabel, img);
        confSec.body.appendChild(thumbWrap);
      }
      if (confMeta.check && !confMeta.check.valid) {
        const reasonBox = document.createElement('div');
        reasonBox.className = 'conflict-reason';
        reasonBox.textContent = `Verification failed: ${confMeta.check.reason}`;
        confSec.body.appendChild(reasonBox);
      }
    } else {
      const confirmActions = document.createElement('div');
      confirmActions.className = 'queue-item__actions';
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.id = 'drawer-confirm-customer-btn';
      confirmBtn.className = 'btn btn--sm btn--emerald';
      confirmBtn.textContent = t('btn.confirmNow');
      confirmBtn.addEventListener('click', () => {
        closeInspector();
        openCustomerConfirmScreen(txn);
      });
      confirmActions.appendChild(confirmBtn);
      confSec.body.appendChild(confirmActions);
    }

    el.drawerBody.appendChild(confSec.section);
  }

  // 3. Conflict Resolution Diff (if conflict or resolved conflict note present)
  if (txn.syncStatus === 'CONFLICT' || txn.conflictReason) {
    const colliding = findCollidingTxn(txn);
    const diffBadge = createStatusBadge(
      txn.syncStatus === 'CONFLICT' ? t('status.conflict') : t('status.resolved'),
      txn.syncStatus === 'CONFLICT' ? 'amber' : 'emerald'
    );
    const diffSec = buildDrawerSection(t('drawer.diff'), diffBadge);

    if (txn.conflictReason) {
      const reason = document.createElement('div');
      reason.className = 'conflict-reason';
      reason.textContent = txn.conflictReason;
      diffSec.body.appendChild(reason);
    }

    const diffGrid = document.createElement('div');
    diffGrid.className = 'diff-grid';

    const localData = {
      txId: txn.id,
      node: txn.originNode,
      borrower: txn.borrowerName,
      amount: formatINR(txn.amount),
      ref: txn.reference,
      idem: String(txn.idempotencyKey || '--').slice(0, 13),
      status: txn.syncStatus,
    };

    const remoteData = {
      txId: colliding?.id || 'REMOTE-TX',
      node: colliding?.originNode || 'HUB-SYNC',
      borrower: colliding?.borrowerName || txn.borrowerName,
      amount: formatINR(colliding ? colliding.amount : txn.amount),
      ref: colliding?.reference || txn.reference,
      idem: String(colliding?.idempotencyKey || 'REMOTE-KEY').slice(0, 13),
      status: colliding?.syncStatus || 'VERIFIED',
    };

    const localCard = document.createElement('div');
    localCard.className = 'diff-card diff-card--conflict';
    const localHead = document.createElement('strong');
    localHead.className = 'mono';
    localHead.textContent = t('drawer.localDevice');
    localCard.append(
      localHead,
      createDiffFieldRow(t('drawer.fieldTxn'), localData.txId, localData.txId !== remoteData.txId),
      createDiffFieldRow(t('drawer.fieldNode'), localData.node, localData.node !== remoteData.node),
      createDiffFieldRow(t('drawer.fieldBorrower'), localData.borrower, localData.borrower !== remoteData.borrower),
      createDiffFieldRow(t('drawer.fieldAmount'), localData.amount, localData.amount !== remoteData.amount),
      createDiffFieldRow(t('drawer.fieldRef'), localData.ref, localData.ref !== remoteData.ref),
      createDiffFieldRow(t('drawer.fieldIdem'), localData.idem, localData.idem !== remoteData.idem),
      createDiffFieldRow(t('drawer.fieldStatus'), localData.status, localData.status !== remoteData.status)
    );

    const canonCard = document.createElement('div');
    canonCard.className = 'diff-card';
    const canonHead = document.createElement('strong');
    canonHead.className = 'mono';
    canonHead.textContent = t('drawer.remoteState');
    canonCard.append(
      canonHead,
      createDiffFieldRow(t('drawer.fieldTxn'), remoteData.txId, localData.txId !== remoteData.txId),
      createDiffFieldRow(t('drawer.fieldNode'), remoteData.node, localData.node !== remoteData.node),
      createDiffFieldRow(t('drawer.fieldBorrower'), remoteData.borrower, localData.borrower !== remoteData.borrower),
      createDiffFieldRow(t('drawer.fieldAmount'), remoteData.amount, localData.amount !== remoteData.amount),
      createDiffFieldRow(t('drawer.fieldRef'), remoteData.ref, localData.ref !== remoteData.ref),
      createDiffFieldRow(t('drawer.fieldIdem'), remoteData.idem, localData.idem !== remoteData.idem),
      createDiffFieldRow(t('drawer.fieldStatus'), remoteData.status, localData.status !== remoteData.status)
    );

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
  el.drawer.inert = false;
  requestAnimationFrame(() => {
    if (state.copilotOpen) closeCopilotDrawer();
    el.drawerBackdrop.classList.add('is-open');
    el.drawer.classList.add('is-open');
    el.drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('drawer-open');
    el.drawerCloseBtn?.focus();
  });
}

function closeInspector() {
  if (!state.selectedTxnId) return;
  if (document.activeElement instanceof HTMLElement && el.drawer.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  state.selectedTxnId = null;
  el.drawer.classList.remove('is-open');
  el.drawer.setAttribute('aria-hidden', 'true');
  el.drawer.inert = true;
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

function formatStepCall(step) {
  const args = step.args || {};
  const parts = [];
  if (args.status) parts.push(`status=${args.status}`);
  if (args.merchant) parts.push(`merchant=${args.merchant}`);
  if (args.minAmount !== undefined && args.minAmount !== null) {
    parts.push(`min=₹${Number(args.minAmount).toLocaleString('en-IN')}`);
  }
  if (args.txnId) parts.push(`tx=${args.txnId}`);
  return parts.length ? `${step.tool}(${parts.join(', ')})` : step.tool;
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

  if (Array.isArray(data.steps) && data.steps.length > 0) {
    const details = document.createElement('details');
    details.className = 'agent-trace-details';
    details.open = true;

    const summaryEl = document.createElement('summary');
    summaryEl.className = 'agent-trace-details__summary';
    const labelSpan = document.createElement('span');
    labelSpan.textContent = t('copilot.toolTrace');
    const countSpan = document.createElement('span');
    countSpan.className = 'mono';
    countSpan.textContent = `${data.steps.length}`;
    summaryEl.append(labelSpan, countSpan);

    const traceList = document.createElement('ol');
    traceList.className = 'agent-trace';
    data.steps.forEach((step, idx) => {
      const li = document.createElement('li');
      li.className = 'agent-trace__step';

      const line = document.createElement('p');
      line.className = 'agent-trace-line';

      const head = document.createElement('span');
      head.className = 'mono';
      const ms = Math.max(1, Math.round(Number(step.durationMs || 0)));
      head.textContent = `${idx + 1}. ${formatStepCall(step)} · ${ms}ms`;

      const sep = document.createTextNode(` — ${step.summary}`);
      line.append(head, sep);
      li.appendChild(line);
      traceList.appendChild(li);
    });

    details.append(summaryEl, traceList);
    sec.body.appendChild(details);
  }

  if (data.summary) {
    const p = document.createElement('p');
    p.className = 'copilot-summary';
    p.textContent = data.summary;
    sec.body.appendChild(p);
  }

  for (const row of data.rows || []) {
    sec.body.appendChild(createKvRow(row.label, row.value, Boolean(row.mono)));
  }

  if (Array.isArray(data.txChips) && data.txChips.length > 0) {
    const chipLabel = document.createElement('span');
    chipLabel.className = 'kv-label';
    chipLabel.textContent = t('copilot.txChipsLabel');

    const chipRow = document.createElement('div');
    chipRow.className = 'tx-chip-row';
    for (const chip of data.txChips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hash-chip hash-chip--interactive mono';
      btn.textContent = `${chip.txnId} · ${chip.borrowerName}`;
      btn.addEventListener('click', () => {
        closeCopilotDrawer();
        void runSafely('Inspect block', () => openInspector(chip.txnId));
      });
      chipRow.appendChild(btn);
    }
    sec.body.append(chipLabel, chipRow);
  }

  if (data.pendingApproval) {
    const approval = data.pendingApproval;
    const card = document.createElement('div');
    card.className = 'approval-card';

    const head = document.createElement('div');
    head.className = 'approval-card__head';
    const headTitle = document.createElement('span');
    headTitle.textContent = t('copilot.approvalTitle');
    const headTool = document.createElement('span');
    headTool.className = 'mono';
    headTool.textContent = approval.tool || 'action';
    head.append(headTitle, headTool);

    const desc = document.createElement('p');
    desc.className = 'approval-card__desc';
    desc.textContent = `${t('copilot.approvalNotice')} (${approval.reason})`;

    const actions = document.createElement('div');
    actions.className = 'queue-item__actions';

    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.id = 'copilot-approve-btn';
    approveBtn.className = 'btn btn--sm btn--emerald';
    approveBtn.textContent = t('copilot.approveExecute');
    approveBtn.addEventListener('click', () => {
      void runSafely('Execute approved action', async () => {
        if (approval.type === 'RESOLVE_CONFLICT') {
          await handleResolveConflict(approval.queueId, approval.strategy);
          renderCopilotResult({ ...data, pendingApproval: null });
          closeCopilotDrawer();
          return;
        }

        if (approval.type === 'CREATE_ENTRY') {
          const online = isEffectivelyOnline();
          const { txn } = await recordTransaction({
            borrowerName: approval.borrowerName,
            type: approval.txType,
            amount: approval.amount,
            rail: approval.rail,
            reference: approval.reference,
            createdOffline: !online,
          });
          if (online) {
            const syncResult = await flushSyncQueue();
            await refreshAllState();
            if (syncResult.conflicts > 0) {
              showBannerKey('banner.txConflict', { id: txn.id }, txn.shortHash, 'amber');
            } else {
              showBannerKey(
                'banner.txSynced',
                { id: txn.id, type: approval.txType, amount: formatINR(txn.amount) },
                txn.shortHash,
                'emerald'
              );
            }
          } else {
            await refreshAllState();
            showBannerKey('banner.txPending', { id: txn.id }, txn.shortHash, 'amber');
          }
          renderCopilotResult({ ...data, pendingApproval: null });
          closeCopilotDrawer();
          if (approval.txType === 'CREDIT') {
            openCustomerConfirmScreen(txn);
          }
        }
      });
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.id = 'copilot-dismiss-btn';
    dismissBtn.className = 'btn btn--sm';
    dismissBtn.textContent = t('copilot.dismiss');
    dismissBtn.addEventListener('click', () => {
      renderCopilotResult({ ...data, pendingApproval: null });
    });

    actions.append(approveBtn, dismissBtn);
    card.append(head, desc, actions);
    sec.body.appendChild(card);
  }

  if (data.kind === 'PARSED_TX' && data.parsed) {
    const actions = document.createElement('div');
    actions.className = 'queue-item__actions';
    const fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.id = 'copilot-fill-btn';
    fillBtn.className = 'btn btn--sm';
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
  openEntrySheet(parsed.type === 'REPAYMENT' ? 'REPAYMENT' : 'CREDIT', {
    focusAmount: Boolean(parsed.borrowerName),
  });
  evaluateFormPolicyAlert();
  showBannerKey('copilot.filledBanner', {}, '', 'emerald');
}

function openCopilotDrawer() {
  if (state.entrySheetOpen) closeEntrySheet({ restoreFocus: false });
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
  el.copilotDrawer.inert = false;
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
  if (
    document.activeElement instanceof HTMLElement &&
    el.copilotDrawer.contains(document.activeElement)
  ) {
    document.activeElement.blur();
  }
  state.copilotOpen = false;
  el.copilotToggleBtn?.setAttribute('aria-expanded', 'false');
  el.copilotDrawer.classList.remove('is-open');
  el.copilotDrawer.setAttribute('aria-hidden', 'true');
  el.copilotDrawer.inert = true;
  if (!state.selectedTxnId) {
    el.drawerBackdrop.classList.remove('is-open');
    document.body.classList.remove('drawer-open');
    setTimeout(() => {
      if (!state.selectedTxnId && !state.copilotOpen) el.drawerBackdrop.hidden = true;
    }, 125);
    el.copilotToggleBtn?.focus();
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
  state.lastCopilotAction = forcedAction;
  state.lastCopilotGoal = !forcedAction ? String(query || '').trim() : '';
  const ctx = {
    txns: state.txns,
    merchants: state.merchants,
    queue: state.queue,
    chainStatus: state.chainStatus,
    lang: state.lang,
    isOnline: isEffectivelyOnline(),
  };

  if (!forcedAction && state.lastCopilotGoal) {
    const goalResult = await runAgentGoal(state.lastCopilotGoal, ctx);
    renderCopilotResult({
      mode: goalResult.mode,
      kind: goalResult.parsedDraft ? 'PARSED_TX' : 'INFO',
      title: t('copilot.agentResult'),
      summary: goalResult.answer,
      rows: [],
      steps: goalResult.steps,
      txChips: goalResult.txChips,
      pendingApproval: goalResult.pendingApproval,
      parsed: goalResult.parsedDraft,
      fallbackNotice: goalResult.fallbackNotice,
    });
    return;
  }

  const result = await runCopilotQuery({
    query,
    forcedAction,
    snapshot: ctx,
    isOnline: ctx.isOnline,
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
  const [txns, merchants, queue, confirmations] = await Promise.all([
    listLedgerEntries(),
    listMerchants(),
    listSyncQueue(),
    listConfirmations(),
  ]);

  state.txns = txns;
  state.merchants = merchants;
  state.queue = queue;
  state.confirmationsMap = new Map(confirmations.map((c) => [c.entryId, c]));

  const txnMap = new Map(txns.map((t) => [t.id, t]));
  const verifications = await Promise.all(
    confirmations.map(async (c) => [c.entryId, await verifyCustomerConfirmation(c, txnMap.get(c.entryId) || null)])
  );
  state.confirmVerificationMap = new Map(verifications);
  state.chainStatus = await verifyHashChain(txns);

  renderNetworkStatus();
  renderTelemetry();
  renderPolicyMeter();
  renderLedgerTable();
  renderSyncQueue();
  renderMerchants();
  evaluateFormPolicyAlert();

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
  evaluateFormPolicyAlert();
  if (isEffectivelyOnline()) {
    void runSafely('Reconnect sync', () => handleSyncNow({ silentIfEmpty: true }));
  } else {
    showBannerKey('banner.offlineMode', {}, '', 'amber');
  }
}

async function handleSyncNow({ silentIfEmpty = false } = {}) {
  if (!isEffectivelyOnline()) {
    const pendingCount = state.queue.filter((q) => q.status === 'PENDING_SYNC').length;
    showBannerKey('banner.offlineSyncBlocked', { count: pendingCount }, '', 'amber');
    return;
  }

  const result = await flushSyncQueue();
  await refreshAllState();

  if (silentIfEmpty && result.synced === 0 && result.conflicts === 0) return;

  if (result.conflicts > 0) {
    showBannerKey(
      'banner.syncProcessed',
      { synced: result.synced, conflicts: result.conflicts },
      state.chainStatus.headHash.slice(0, 8),
      'amber'
    );
  } else if (result.synced > 0) {
    showBannerKey(
      'banner.syncedClean',
      { synced: result.synced },
      state.chainStatus.headHash.slice(0, 8),
      'emerald'
    );
  } else {
    showBannerKey('banner.syncClear', {}, '', 'emerald');
  }
}

async function handleResolveConflict(queueId, strategy) {
  await resolveConflict(queueId, strategy);
  await refreshAllState();
  showBannerKey(
    'banner.conflictResolved',
    { detailKey: strategy === 'KEEP_LOCAL' ? 'banner.conflictLocal' : 'banner.conflictVoided' },
    state.chainStatus.headHash.slice(0, 8),
    'emerald'
  );
}

function clearDuplicateUtrGuard() {
  state.duplicateUtrGuard = null;
  if (el.dupUtrAlert) el.dupUtrAlert.hidden = true;
}

function renderDuplicateUtrGuard() {
  if (!el.dupUtrAlert || !el.dupUtrMessage) return;
  if (!state.duplicateUtrGuard) {
    el.dupUtrAlert.hidden = true;
    return;
  }
  el.dupUtrAlert.hidden = false;
  el.dupUtrMessage.textContent = t('dup.detectedMsg', {
    id: state.duplicateUtrGuard.dupTxn.id,
  });
}

async function commitEntryRecord({
  borrowerName,
  txType,
  amount,
  rail,
  reference,
  allowDuplicateUtr = false,
}) {
  if (state.isSubmitting) return;

  if (!allowDuplicateUtr && rail === 'UPI' && reference) {
    const dupTxn = findDuplicateUtr(state.txns, reference, rail);
    if (dupTxn) {
      state.duplicateUtrGuard = { dupTxn, txType, borrowerName, amount, rail, reference };
      renderDuplicateUtrGuard();
      return;
    }
  }

  clearDuplicateUtrGuard();
  state.isSubmitting = true;
  try {
    const online = isEffectivelyOnline();
    const policyTag =
      !online && rail === 'UPI' && state.queueForOnlineUpi ? 'QUEUE_FOR_ONLINE_UPI' : null;
    const preCheck = evaluateOfflineUpiPolicy(
      state.txns,
      { amount, rail, policyTag },
      !online
    );

    const { txn } = await recordTransaction({
      borrowerName,
      type: txType,
      amount,
      rail,
      reference,
      createdOffline: !online,
      policyTag,
    });

    state.queueForOnlineUpi = false;
    state.lastBreachedTxnId = !online && rail === 'UPI' && preCheck.hasBreach ? txn.id : null;

    if (online) {
      const syncResult = await flushSyncQueue();
      await refreshAllState();

      if (syncResult.conflicts > 0) {
        showBannerKey('banner.txConflict', { id: txn.id }, txn.shortHash, 'amber');
      } else {
        showBannerKey(
          'banner.txSynced',
          { id: txn.id, type: txType, amount: formatINR(txn.amount) },
          txn.shortHash,
          'emerald'
        );
      }
    } else {
      await refreshAllState();
      showBannerKey('banner.txPending', { id: txn.id }, txn.shortHash, 'amber');
    }

    el.amountInput.value = '';
    el.refInput.value = '';
    evaluateFormPolicyAlert();
    closeEntrySheet({ restoreFocus: txType !== 'CREDIT' });
    if (txType === 'CREDIT') {
      openCustomerConfirmScreen(txn);
    }
  } finally {
    state.isSubmitting = false;
  }
}

function updateEntryModeUI() {
  const isRepay = state.activeEntryType === 'REPAYMENT';
  if (el.entryModeTag) {
    el.entryModeTag.textContent = isRepay ? t('entry.modeRepay') : t('entry.modeCredit');
    el.entryModeTag.className = `entry-mode-tag mono ${isRepay ? 'entry-mode-tag--repay' : 'entry-mode-tag--credit'}`;
  }
  el.entrySubmitCreditBtn?.classList.toggle('is-active-mode', !isRepay);
  el.entrySubmitRepayBtn?.classList.toggle('is-active-mode', isRepay);
}

function openEntrySheet(txType = 'CREDIT', { focusAmount = false, opener = null } = {}) {
  if (!el.entryFormPanel) return;
  if (state.selectedTxnId) closeInspector();
  if (state.copilotOpen) closeCopilotDrawer();
  if (state.verifyModalOpen) closeVerifyModal();
  if (state.diagnosticsModalOpen) closeDiagnosticsModal();

  state.activeEntryType = txType === 'REPAYMENT' ? 'REPAYMENT' : 'CREDIT';
  state.lastEntryOpener = opener || (state.activeEntryType === 'REPAYMENT' ? el.openRepayFormBtn : el.openCreditFormBtn);
  state.entrySheetOpen = true;
  updateEntryModeUI();

  if (el.entrySheetBackdrop) el.entrySheetBackdrop.hidden = false;
  el.entryFormPanel.hidden = false;
  document.body.classList.add('drawer-open');
  evaluateFormPolicyAlert();

  if (focusAmount) {
    el.amountInput?.focus();
  } else {
    el.borrowerInput?.focus();
  }
}

function closeEntrySheet({ restoreFocus = true } = {}) {
  if (!state.entrySheetOpen || !el.entryFormPanel) return;
  if (document.activeElement instanceof HTMLElement && el.entryFormPanel.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  state.entrySheetOpen = false;
  el.entryFormPanel.hidden = true;
  if (el.entrySheetBackdrop) el.entrySheetBackdrop.hidden = true;
  if (
    !state.selectedTxnId &&
    !state.copilotOpen &&
    !state.verifyModalOpen &&
    !state.diagnosticsModalOpen &&
    !state.confirmScreenTxnId
  ) {
    document.body.classList.remove('drawer-open');
    if (restoreFocus && state.lastEntryOpener instanceof HTMLElement) {
      state.lastEntryOpener.focus();
    }
  }
}

async function handleFormSubmit(event) {
  event.preventDefault();
  if (state.isSubmitting) return;

  const submitter = event.submitter;
  const txType = submitter?.dataset?.txType
    ? (submitter.dataset.txType === 'REPAYMENT' ? 'REPAYMENT' : 'CREDIT')
    : state.activeEntryType || 'CREDIT';
  const borrowerName = el.borrowerInput.value.trim();
  const amount = Number(el.amountInput.value);
  const rail = el.railSelect.value === 'UPI' ? 'UPI' : 'CASH';
  const reference = el.refInput.value.trim();

  if (!borrowerName || !Number.isFinite(amount) || amount <= 0) {
    return;
  }

  await commitEntryRecord({
    borrowerName,
    txType,
    amount,
    rail,
    reference,
    allowDuplicateUtr: false,
  });
}

function bindEvents() {
  el.openCreditFormBtn?.addEventListener('click', () => {
    openEntrySheet('CREDIT', { opener: el.openCreditFormBtn });
  });
  el.openRepayFormBtn?.addEventListener('click', () => {
    openEntrySheet('REPAYMENT', { opener: el.openRepayFormBtn });
  });
  el.entryCloseBtn?.addEventListener('click', () => closeEntrySheet());
  el.entrySheetBackdrop?.addEventListener('click', () => closeEntrySheet());

  el.entryForm.addEventListener('submit', (e) => {
    void runSafely('Record transaction', () => handleFormSubmit(e));
  });

  el.borrowerInput.addEventListener('input', clearDuplicateUtrGuard);

  el.amountInput.addEventListener('input', () => {
    state.lastBreachedTxnId = null;
    clearDuplicateUtrGuard();
    evaluateFormPolicyAlert();
  });

  el.refInput.addEventListener('input', clearDuplicateUtrGuard);

  el.railSelect.addEventListener('change', () => {
    state.lastBreachedTxnId = null;
    clearDuplicateUtrGuard();
    if (el.railSelect.value !== 'UPI') {
      state.queueForOnlineUpi = false;
    }
    evaluateFormPolicyAlert();
  });

  el.dupUtrLogAnywayBtn?.addEventListener('click', () => {
    if (!state.duplicateUtrGuard) return;
    const payload = state.duplicateUtrGuard;
    void runSafely('Force duplicate UTR commit', () =>
      commitEntryRecord({
        borrowerName: payload.borrowerName,
        txType: payload.txType,
        amount: payload.amount,
        rail: payload.rail,
        reference: payload.reference,
        allowDuplicateUtr: true,
      })
    );
  });

  el.dupUtrDismissBtn?.addEventListener('click', clearDuplicateUtrGuard);

  el.policySwitchCashBtn?.addEventListener('click', () => {
    el.railSelect.value = 'CASH';
    state.queueForOnlineUpi = false;
    state.lastBreachedTxnId = null;
    evaluateFormPolicyAlert();
    showBannerKey('policy.railSwitchedCash', {}, '', 'emerald');
  });

  el.policyQueueOnlineBtn?.addEventListener('click', () => {
    if (state.lastBreachedTxnId) {
      const targetId = state.lastBreachedTxnId;
      void runSafely('Queue for Online UPI', async () => {
        await markTransactionQueueForOnlineUpi(targetId);
        state.lastBreachedTxnId = null;
        await refreshAllState();
        showBannerKey('policy.bannerQueuedOnline', { id: targetId }, '', 'emerald');
      });
      return;
    }
    state.queueForOnlineUpi = !state.queueForOnlineUpi;
    evaluateFormPolicyAlert();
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
        showBannerKey('banner.conflictInjectedNow', { id: res.txn.id }, res.txn.shortHash, 'amber');
      } else {
        showBannerKey('banner.conflictInjectedOffline', { id: res.txn.id }, res.txn.shortHash, 'amber');
      }
    });
  });

  el.verifyChainBtn.addEventListener('click', () => {
    void runSafely('Verify chain', async () => {
      await refreshAllState();
      if (state.chainStatus.valid) {
        showBannerKey(
          'banner.chainValid',
          {
            verified: state.chainStatus.verifiedCount,
            total: state.chainStatus.totalCount,
          },
          state.chainStatus.headHash.slice(0, 8),
          'emerald'
        );
      } else {
        showBannerKey(
          'banner.chainBroken',
          { target: state.chainStatus.brokenAtId || `SEQ #${state.chainStatus.brokenAtSeq}` },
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
      showBannerKey(
        'banner.exported',
        {
          count: snapshot.ledger_txns.length,
          statusKey: snapshot.chainValid ? 'status.valid' : 'status.brokenAt',
        },
        snapshot.headHash.slice(0, 8),
        snapshot.chainValid ? 'emerald' : 'amber'
      );
    });
  });

  el.exportCsvBtn?.addEventListener('click', () => {
    void runSafely('Export CSV', async () => {
      const csvText = buildLedgerCsv(state.txns);
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `gramledger-export-${stamp}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showBannerKey(
        'banner.exportedCsv',
        { count: state.txns.length },
        state.chainStatus.headHash.slice(0, 8),
        'emerald'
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
        throw new Error(t('banner.malformedJson'));
      }

      const result = await importLedgerSnapshot(parsed);
      tamperBackups.clear();
      closeInspector();
      await refreshAllState();
      showBannerKey(
        'banner.imported',
        { count: result.importedCount },
        result.headHash.slice(0, 8),
        'emerald'
      );
    });
  });

  el.printPassbookBtn.addEventListener('click', () => {
    renderTelemetry();
    window.print();
  });

  el.verifyReceiptBtn?.addEventListener('click', openVerifyModal);
  el.verifyModalCloseBtn?.addEventListener('click', closeVerifyModal);
  el.verifyModalBackdrop?.addEventListener('click', closeVerifyModal);

  el.diagnosticsBtn?.addEventListener('click', () => {
    void runSafely('Open diagnostics', openDiagnosticsModal);
  });
  el.diagnosticsModalCloseBtn?.addEventListener('click', closeDiagnosticsModal);
  el.diagnosticsModalBackdrop?.addEventListener('click', closeDiagnosticsModal);

  el.verifyReceiptClearBtn?.addEventListener('click', () => {
    if (el.verifyReceiptInput) el.verifyReceiptInput.value = '';
    state.lastVerifyResult = null;
    if (el.verifyReceiptResult) {
      el.verifyReceiptResult.hidden = true;
      el.verifyReceiptResult.replaceChildren();
    }
    el.verifyReceiptInput?.focus();
  });

  el.verifyReceiptForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    void runSafely('Verify receipt token', async () => {
      const result = await verifySignedReceiptToken(el.verifyReceiptInput?.value || '');
      state.lastVerifyResult = result;
      renderVerifyResult(result);
    });
  });

  let resetConfirmTimer = null;
  function hideResetConfirm() {
    if (resetConfirmTimer) {
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
    if (el.resetDemoBtn) el.resetDemoBtn.hidden = false;
    if (el.resetConfirmGroup) el.resetConfirmGroup.hidden = true;
  }

  el.resetDemoBtn?.addEventListener('click', () => {
    el.resetDemoBtn.hidden = true;
    if (el.resetConfirmGroup) el.resetConfirmGroup.hidden = false;
    resetConfirmTimer = setTimeout(hideResetConfirm, 10000);
  });

  el.resetCancelBtn?.addEventListener('click', hideResetConfirm);

  el.resetConfirmBtn?.addEventListener('click', () => {
    hideResetConfirm();
    void runSafely('Reset demo data', async () => {
      await resetDemoLedger();
      tamperBackups.clear();
      state.queueForOnlineUpi = false;
      state.lastBreachedTxnId = null;
      clearDuplicateUtrGuard();
      state.filter = 'ALL';
      state.search = '';
      state.lastCopilotResult = null;
      state.lastCopilotAction = '';
      if (el.ledgerSearch) el.ledgerSearch.value = '';
      el.filterTabs.forEach((tab) => {
        tab.setAttribute('aria-selected', String(tab.dataset.filter === 'ALL'));
      });
      closeInspector();
      closeCopilotDrawer();
      await refreshAllState();
      showBannerKey('banner.resetComplete', {}, state.chainStatus.headHash.slice(0, 8), 'emerald');
    });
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
      if (state.lastVerifyResult) {
        renderVerifyResult(state.lastVerifyResult);
      }
      if (state.copilotOpen) {
        renderCopilotStatus();
        if (state.lastCopilotGoal) {
          void runSafely('Refresh copilot', () => executeCopilotQuery(state.lastCopilotGoal));
        } else {
          renderCopilotResult(
            state.lastCopilotResult
              ? answerOfflineQuery(
                  el.copilotInput?.value || '',
                  {
                    txns: state.txns,
                    merchants: state.merchants,
                    queue: state.queue,
                    chainStatus: state.chainStatus,
                    lang: state.lang,
                  },
                  state.lastCopilotAction
                )
              : null
          );
        }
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
      const goal = chip.dataset.goal || '';
      if (goal) {
        void runSafely('Copilot goal', () => executeCopilotQuery(goal));
        return;
      }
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
    showBannerKey('banner.networkLost', {}, '', 'amber');
  });

  // Keyboard shortcuts: A (Copilot), N (New), S (Sync), O (Offline), / (Search), Esc (Close/Clear/Blur)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (state.confirmScreenTxnId) {
        event.preventDefault();
        void runSafely('Skip customer confirmation', handleSkipConfirmation);
        return;
      }
      if (state.diagnosticsModalOpen) {
        event.preventDefault();
        closeDiagnosticsModal();
        return;
      }
      if (state.verifyModalOpen) {
        event.preventDefault();
        closeVerifyModal();
        return;
      }
      if (state.entrySheetOpen) {
        event.preventDefault();
        closeEntrySheet();
        return;
      }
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
      openEntrySheet('CREDIT');
    } else if (event.key === 's' || event.key === 'S') {
      event.preventDefault();
      void runSafely('Sync queue', () => handleSyncNow());
    } else if (event.key === 'o' || event.key === 'O') {
      event.preventDefault();
      toggleOfflineMode();
    }
  });
}

function openVerifyModal() {
  if (!el.verifyModal || !el.verifyModalBackdrop) return;
  if (state.entrySheetOpen) closeEntrySheet({ restoreFocus: false });
  if (state.selectedTxnId) closeInspector();
  if (state.copilotOpen) closeCopilotDrawer();
  if (state.diagnosticsModalOpen) closeDiagnosticsModal();
  state.verifyModalOpen = true;
  if (state.lastVerifyResult) {
    renderVerifyResult(state.lastVerifyResult);
  }
  el.verifyModalBackdrop.hidden = false;
  el.verifyModal.hidden = false;
  document.body.classList.add('drawer-open');
  el.verifyReceiptInput?.focus();
}

function closeVerifyModal() {
  if (!state.verifyModalOpen || !el.verifyModal || !el.verifyModalBackdrop) return;
  if (document.activeElement instanceof HTMLElement && el.verifyModal.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  state.verifyModalOpen = false;
  el.verifyModal.hidden = true;
  el.verifyModalBackdrop.hidden = true;
  if (!state.selectedTxnId && !state.copilotOpen && !state.diagnosticsModalOpen) {
    document.body.classList.remove('drawer-open');
    el.verifyReceiptBtn?.focus();
  }
}

function buildLedgerCsv(txns = []) {
  const headers = [
    'TX_ID',
    'Timestamp',
    'Borrower',
    'Type',
    'Rail',
    'Amount_INR',
    'UTR_Ref',
    'Status',
    'Policy_Tag',
    'Idempotency_Key',
    'SHA256_Hash',
    'ECDSA_Signed',
  ];

  const rows = [...txns]
    .sort((a, b) => a.seq - b.seq)
    .map((txn) => [
      txn.id,
      txn.timestamp,
      txn.borrowerName,
      txn.type,
      txn.rail,
      Number(Number(txn.amount || 0).toFixed(2)),
      txn.reference || '',
      txn.syncStatus,
      txn.policyTag || '',
      txn.idempotencyKey || '',
      txn.hash || '',
      txn.signatureB64 && txn.devicePubKeyJwk ? 'YES' : 'NO',
    ]);

  const lines = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}`;
}

function formatStorageBytes(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 KB';
  if (num >= 1024 * 1024 * 1024) return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (num >= 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(num / 1024))} KB`;
}

async function resolveActiveSwCacheLabel() {
  if (typeof caches?.keys === 'function') {
    try {
      const keys = await caches.keys();
      const gramKeys = keys.filter((k) => k.startsWith('gramledger-cache-')).sort();
      if (gramKeys.length) return gramKeys[gramKeys.length - 1];
    } catch {
      // Ignore restricted cache storage access
    }
  }
  return 'gramledger-cache-v20';
}

function getSigCanvasContext() {
  const canvas = el.confirmSigPad;
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return { canvas, ctx };
}

function resetSignaturePadCanvas() {
  const target = getSigCanvasContext();
  if (!target) return;
  const { canvas, ctx } = target;
  const rect = canvas.getBoundingClientRect();
  const cssWidth = Math.max(240, Math.round(rect.width || canvas.clientWidth || 480));
  const cssHeight = Math.max(140, Math.round(rect.height || canvas.clientHeight || 180));
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  // Teal & mint ruled ledger paper lines + double vertical khata margin rule
  ctx.save();
  ctx.strokeStyle = '#CBE3D7';
  ctx.lineWidth = 1;
  for (let y = 28; y < cssHeight - 12; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(cssWidth, y);
    ctx.stroke();
  }

  ctx.strokeStyle = '#0B4F4A';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(22, 0);
  ctx.lineTo(22, cssHeight);
  ctx.moveTo(26, 0);
  ctx.lineTo(26, cssHeight);
  ctx.stroke();

  // Signature baseline guide
  ctx.strokeStyle = 'rgba(11, 79, 74, 0.45)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(36, cssHeight - 32);
  ctx.lineTo(cssWidth - 16, cssHeight - 32);
  ctx.stroke();
  ctx.restore();

  state.confirmHasInk = false;
  state.confirmPointCount = 0;
  if (el.confirmSigState) el.confirmSigState.textContent = 'EMPTY';
  if (el.confirmAgreeBtn) el.confirmAgreeBtn.disabled = true;
  if (el.confirmSigError) el.confirmSigError.hidden = true;
}

function setupSignaturePad() {
  const target = getSigCanvasContext();
  if (!target) return;
  const { canvas, ctx } = target;

  let drawing = false;
  let lastX = 0;
  let lastY = 0;

  function getPoint(event) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? 1 : canvas.width / 480;
    const scaleY = rect.height ? 1 : canvas.height / 180;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  function startDraw(event) {
    if (!state.confirmScreenTxnId) return;
    event.preventDefault();
    canvas.setPointerCapture?.(event.pointerId);
    const pt = getPoint(event);
    drawing = true;
    lastX = pt.x;
    lastY = pt.y;
    ctx.strokeStyle = '#073330';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    state.confirmPointCount += 1;
  }

  function moveDraw(event) {
    if (!drawing || !state.confirmScreenTxnId) return;
    event.preventDefault();
    const pt = getPoint(event);
    const dx = pt.x - lastX;
    const dy = pt.y - lastY;
    if (dx * dx + dy * dy < 0.5) return;

    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();

    lastX = pt.x;
    lastY = pt.y;
    state.confirmPointCount += 1;
    if (!state.confirmHasInk && state.confirmPointCount >= 2) {
      state.confirmHasInk = true;
      if (el.confirmSigState) el.confirmSigState.textContent = 'SIGNED';
      if (el.confirmAgreeBtn) el.confirmAgreeBtn.disabled = false;
      if (el.confirmSigError) el.confirmSigError.hidden = true;
    }
  }

  function endDraw(event) {
    if (!drawing) return;
    drawing = false;
    try {
      canvas.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore if pointer capture wasn't set
    }
  }

  canvas.addEventListener('pointerdown', startDraw);
  canvas.addEventListener('pointermove', moveDraw);
  canvas.addEventListener('pointerup', endDraw);
  canvas.addEventListener('pointercancel', endDraw);

  el.confirmClearSigBtn?.addEventListener('click', resetSignaturePadCanvas);

  el.confirmAgreeBtn?.addEventListener('click', () => {
    void runSafely('Save customer confirmation', handleAgreeConfirmation);
  });

  el.confirmSkipBtn?.addEventListener('click', () => {
    void runSafely('Skip customer confirmation', handleSkipConfirmation);
  });
}

function openCustomerConfirmScreen(txn) {
  if (!el.confirmScreen || !txn) return;
  if (state.confirmationsMap.has(txn.id) || txn.confirmationStatus === 'CONFIRMED') {
    return;
  }
  closeEntrySheet({ restoreFocus: false });
  closeInspector();
  closeCopilotDrawer();
  closeVerifyModal();
  closeDiagnosticsModal();

  state.confirmScreenTxnId = txn.id;
  if (el.confirmEntryId) el.confirmEntryId.textContent = `${txn.id} · SEQ #${String(txn.seq).padStart(3, '0')}`;
  if (el.confirmStatusBadge) el.confirmStatusBadge.className = 'status-badge status-badge--amber status-stamp status-stamp--amber';
  if (el.confirmStatusLabel) el.confirmStatusLabel.textContent = t('status.unconfirmed');
  if (el.confirmRailRef) el.confirmRailRef.textContent = `${txn.rail} · ${txn.reference}`;
  if (el.confirmBorrower) el.confirmBorrower.textContent = `${txn.borrowerName} (${txn.khataCode})`;
  if (el.confirmAmount) el.confirmAmount.textContent = formatINR(txn.amount);
  if (el.confirmDate) el.confirmDate.textContent = formatTimestamp(txn.timestamp);
  if (el.confirmTxnCode) el.confirmTxnCode.textContent = txn.id;

  el.confirmScreen.hidden = false;
  document.body.classList.add('drawer-open');
  resetSignaturePadCanvas();
  el.confirmClearSigBtn?.focus();
}

function closeCustomerConfirmScreen() {
  if (!state.confirmScreenTxnId || !el.confirmScreen) return;
  state.confirmScreenTxnId = null;
  el.confirmScreen.hidden = true;
  if (!state.selectedTxnId && !state.copilotOpen && !state.verifyModalOpen && !state.diagnosticsModalOpen) {
    document.body.classList.remove('drawer-open');
  }
}

async function handleAgreeConfirmation() {
  const txnId = state.confirmScreenTxnId;
  if (!txnId) return;
  if (!state.confirmHasInk || state.confirmPointCount < 2 || !el.confirmSigPad) {
    if (el.confirmSigError) {
      el.confirmSigError.hidden = false;
      el.confirmSigError.textContent = t('confirm.sigRequired');
    }
    return;
  }

  const txn = state.txns.find((item) => item.id === txnId);
  if (!txn) {
    closeCustomerConfirmScreen();
    return;
  }

  const signatureDataUrl = el.confirmSigPad.toDataURL('image/png');
  const record = await confirmCreditEntry({ txn, signatureDataUrl });
  closeCustomerConfirmScreen();
  await refreshAllState();
  showBannerKey('banner.confirmed', { id: txn.id }, String(record.confirmationHash || '').slice(0, 8), 'emerald');
}

async function handleSkipConfirmation() {
  const txnId = state.confirmScreenTxnId;
  if (!txnId) return;
  await skipCreditConfirmation(txnId);
  closeCustomerConfirmScreen();
  await refreshAllState();
  const txn = state.txns.find((item) => item.id === txnId);
  showBannerKey('banner.unconfirmed', { id: txnId }, txn?.shortHash || '', 'amber');
}

async function renderDiagnosticsModal() {
  if (!el.diagnosticsModalBody) return;

  const [fingerprint, swCacheName, storageEstimate] = await Promise.all([
    getDeviceKeyFingerprint(),
    resolveActiveSwCacheLabel(),
    typeof navigator.storage?.estimate === 'function'
      ? navigator.storage.estimate().catch(() => null)
      : Promise.resolve(null),
  ]);

  const latencyMs = getLastCommitSignLatencyMs();
  const storageText =
    storageEstimate && typeof storageEstimate.usage === 'number' && typeof storageEstimate.quota === 'number'
      ? `${formatStorageBytes(storageEstimate.usage)} / ${formatStorageBytes(storageEstimate.quota)} (${((storageEstimate.usage / Math.max(1, storageEstimate.quota)) * 100).toFixed(3)}%)`
      : t('diag.storageUnsupported');

  const cryptoSec = buildDrawerSection(t('diag.sectionCrypto'));
  cryptoSec.body.append(
    createKvRow(t('diag.fingerprint'), fingerprint, true),
    createKvRow(
      t('diag.latency'),
      latencyMs !== null ? `${latencyMs.toFixed(2)} ms` : t('diag.latencyNone'),
      true
    )
  );

  const storageSec = buildDrawerSection(t('diag.sectionStorage'));
  storageSec.body.append(
    createKvRow(t('diag.storage'), storageText, true),
    createKvRow(t('diag.swVersion'), `${swCacheName} · ${t(state.pwaStatusKey)}`, true),
    createKvRow(
      t('diag.netState'),
      isEffectivelyOnline() ? t('status.online') : t('status.offline'),
      true
    )
  );

  el.diagnosticsModalBody.replaceChildren(cryptoSec.section, storageSec.section);
}

async function openDiagnosticsModal() {
  if (!el.diagnosticsModal || !el.diagnosticsModalBackdrop) return;
  if (state.entrySheetOpen) closeEntrySheet({ restoreFocus: false });
  if (state.selectedTxnId) closeInspector();
  if (state.copilotOpen) closeCopilotDrawer();
  if (state.verifyModalOpen) closeVerifyModal();
  state.diagnosticsModalOpen = true;
  await renderDiagnosticsModal();
  el.diagnosticsModalBackdrop.hidden = false;
  el.diagnosticsModal.hidden = false;
  document.body.classList.add('drawer-open');
  el.diagnosticsModalCloseBtn?.focus();
}

function closeDiagnosticsModal() {
  if (!state.diagnosticsModalOpen || !el.diagnosticsModal || !el.diagnosticsModalBackdrop) return;
  if (
    document.activeElement instanceof HTMLElement &&
    el.diagnosticsModal.contains(document.activeElement)
  ) {
    document.activeElement.blur();
  }
  state.diagnosticsModalOpen = false;
  el.diagnosticsModal.hidden = true;
  el.diagnosticsModalBackdrop.hidden = true;
  if (!state.selectedTxnId && !state.copilotOpen && !state.verifyModalOpen) {
    document.body.classList.remove('drawer-open');
    el.diagnosticsBtn?.focus();
  }
}

function renderVerifyResult(result) {
  if (!el.verifyReceiptResult) return;
  el.verifyReceiptResult.replaceChildren();
  el.verifyReceiptResult.hidden = false;
  el.verifyReceiptResult.className = `verify-result ${result.valid ? 'verify-result--emerald' : 'verify-result--amber'}`;

  const head = document.createElement('div');
  head.className = 'verify-result__head';
  head.appendChild(
    createStatusBadge(
      result.valid ? t('status.authenticSig') : t('status.forgedSig'),
      result.valid ? 'emerald' : 'amber'
    )
  );
  if (result.receipt?.payload?.id) {
    const idChip = document.createElement('code');
    idChip.className = 'hash-chip mono';
    idChip.textContent = result.receipt.payload.id;
    head.appendChild(idChip);
  }
  el.verifyReceiptResult.appendChild(head);

  let reasonKey = 'modal.verifyMalformed';
  if (result.valid) reasonKey = 'modal.verifyValidReason';
  else if (result.reason === 'EMPTY_TOKEN') reasonKey = 'modal.verifyEmpty';
  else if (result.reason === 'PAYLOAD_HASH_MISMATCH') reasonKey = 'modal.verifyHashMismatch';
  else if (result.reason === 'ECDSA_SIGNATURE_INVALID') reasonKey = 'modal.verifySigInvalid';

  const reasonEl = document.createElement('p');
  reasonEl.className = 'verify-result__reason';
  reasonEl.textContent = t(reasonKey);
  el.verifyReceiptResult.appendChild(reasonEl);

  if (result.receipt?.payload) {
    const p = result.receipt.payload;
    el.verifyReceiptResult.append(
      createKvRow(t('modal.verifyAlg'), 'ECDSA-P256-SHA256', true),
      createKvRow(t('modal.verifyHashCheck'), result.hashMatch ? t('modal.pass') : t('modal.fail'), true),
      createKvRow(t('modal.verifySigCheck'), result.sigOk ? t('modal.pass') : t('modal.fail'), true),
      createKvRow(t('drawer.borrower'), `${p.borrowerName || '--'} (${p.khataCode || '--'})`),
      createKvRow(t('drawer.amount'), `${p.type === 'REPAYMENT' ? '+' : '-'} ${formatINR(p.amount)}`, true),
      createKvRow(t('drawer.railRef'), `${p.rail} · ${p.reference || '--'}`, true),
      createKvRow(t('drawer.currHash'), String(result.receipt.hash || '').slice(0, 24), true)
    );
  }
}

async function copyTextWithFallback(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback below
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  textarea.remove();
}

function formatPolicyReasons(breaches) {
  return breaches
    .map((code) => {
      if (code === 'PER_TXN_CAP') return t('policy.perTxnBreach');
      if (code === 'PENDING_EXPOSURE_CAP') return t('policy.pendingBreach');
      return t('policy.dailyBreach');
    })
    .join(' · ');
}

function renderPolicyMeter() {
  if (!el.policyCapValue || !el.policyCapFill || !el.policyCapBarWrap || !el.policyDailyValue) return;
  const policy = evaluateOfflineUpiPolicy(state.txns, {}, true);
  const pct = Math.min(100, Math.round((policy.pendingExposure / OFFLINE_UPI_POLICY.PENDING_EXPOSURE_MAX) * 100));

  el.policyCapValue.textContent = `${formatINR(policy.pendingExposure)} / ₹2,000`;
  el.policyCapFill.style.width = `${pct}%`;
  el.policyCapFill.className = `policy-meter__fill${policy.pendingExposure >= OFFLINE_UPI_POLICY.PENDING_EXPOSURE_MAX || policy.hasBreach ? ' policy-meter__fill--amber' : ''}`;
  el.policyCapBarWrap.setAttribute('aria-valuenow', String(Math.round(policy.pendingExposure)));
  el.policyDailyValue.textContent = `${t('policy.dailyPrefix')} ${formatINR(policy.dailyOfflineTotal)} / ₹4,000`;
}

function evaluateFormPolicyAlert() {
  if (!el.rbiPolicyAlert || !el.rbiPolicyMessage || !el.policyQueueOnlineBtn) return;

  const offline = !isEffectivelyOnline();
  const rail = el.railSelect?.value === 'UPI' ? 'UPI' : 'CASH';
  const amount = Number(el.amountInput?.value || 0);

  if (offline && rail === 'UPI' && Number.isFinite(amount) && amount > 0) {
    const check = evaluateOfflineUpiPolicy(
      state.txns,
      { amount, rail, policyTag: null },
      true
    );

    if (check.hasBreach || state.queueForOnlineUpi) {
      el.rbiPolicyAlert.hidden = false;
      el.rbiPolicyMessage.textContent = state.queueForOnlineUpi
        ? t('policy.armedDetail')
        : t('policy.alertDetail', {
            amount: formatINR(amount),
            reasons: formatPolicyReasons(check.breaches),
          });
      el.policyQueueOnlineBtn.textContent = state.queueForOnlineUpi
        ? t('policy.queuedMarked')
        : t('policy.queueOnline');
      el.policyQueueOnlineBtn.setAttribute('aria-pressed', String(state.queueForOnlineUpi));
      return;
    }
  }

  if (state.lastBreachedTxnId) {
    const txn = state.txns.find((item) => item.id === state.lastBreachedTxnId);
    if (txn && txn.rail === 'UPI' && txn.policyTag !== 'QUEUE_FOR_ONLINE_UPI') {
      const check = evaluateOfflineUpiPolicy(
        state.txns.filter((item) => item.id !== txn.id),
        { amount: txn.amount, rail: 'UPI', policyTag: null },
        true
      );
      if (check.hasBreach) {
        el.rbiPolicyAlert.hidden = false;
        el.rbiPolicyMessage.textContent = t('policy.postSubmitDetail', {
          id: txn.id,
          amount: formatINR(txn.amount),
          reasons: formatPolicyReasons(check.breaches),
        });
        el.policyQueueOnlineBtn.textContent = t('policy.queueOnline');
        el.policyQueueOnlineBtn.setAttribute('aria-pressed', 'false');
        return;
      }
    }
    state.lastBreachedTxnId = null;
  }

  el.rbiPolicyAlert.hidden = true;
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
  setupSignaturePad();
  bindEvents();
  await refreshAllState();

  void runSafely('Persistent storage', requestPersistentStorage);
  void runSafely('Service worker registration', registerServiceWorker);
}

document.addEventListener('DOMContentLoaded', () => {
  void runSafely('Initialize GramLedger', bootstrap);
});
