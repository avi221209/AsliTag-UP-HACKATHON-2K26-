/**
 * Ledger Copilot — Hybrid Offline + Online AI Agent
 *
 * Offline Agent (default, always available):
 *  - Parses English & Hindi/Hinglish transaction strings into structured form fields
 *  - Answers local IndexedDB queries (balances, pending/synced/conflict counts,
 *    chain integrity, top khata, and >2.5x merchant-mean anomaly checks)
 *
 * Online Agent (optional when effectively online + endpoint/key in sessionStorage):
 *  - Sends a compact JSON ledger summary + user prompt via fetch() with timeout
 *  - Gracefully falls back to the Offline Agent on any network/API error
 */

export const SESSION_API_URL_KEY = 'gramledger:copilotApiUrl';
export const SESSION_API_KEY_KEY = 'gramledger:copilotApiKey';

const UPI_PATTERN = /\b(upi|gpay|phonepe|paytm|bhim|utr|यूपीआई)\b/i;
const UTR_TOKEN_PATTERN = /\b(UTR[-:]?[A-Z0-9]{4,})\b/i;
const VCH_TOKEN_PATTERN = /\b(VCH[-:]?[A-Z0-9]{2,})\b/i;
const CASH_PATTERN = /\b(cash|nakad|nagad|voucher|vch|नकद|कैश)\b/i;
const REPAY_PATTERN =
  /\b(repay|repayment|paid|pay|received|return|returned|jama|wapas|vapas|bhugtan|settle)\b|भुगतान|वापस|जमा|प्राप्त/i;
const CREDIT_PATTERN = /\b(credit|udhar|udhaar|loan|advance|diya)\b|उधार|दिया|कर्ज/i;

const NOISE_WORDS = new Set([
  'for',
  'via',
  'by',
  'to',
  'from',
  'in',
  'on',
  'at',
  'rs',
  'inr',
  'rupees',
  'rupee',
  'rupaye',
  'ka',
  'ke',
  'ki',
  'ko',
  'se',
  'me',
  'mein',
  'par',
  'upi',
  'gpay',
  'phonepe',
  'paytm',
  'bhim',
  'cash',
  'nakad',
  'nagad',
  'voucher',
  'repay',
  'repayment',
  'paid',
  'pay',
  'received',
  'return',
  'returned',
  'jama',
  'wapas',
  'vapas',
  'bhugtan',
  'settle',
  'credit',
  'udhar',
  'udhaar',
  'loan',
  'advance',
  'diya',
  'नकद',
  'कैश',
  'यूपीआई',
  'उधार',
  'दिया',
  'कर्ज',
  'भुगतान',
  'वापस',
  'जमा',
  'प्राप्त',
  'रुपये',
  'रुपए',
  'को',
  'से',
  'का',
  'के',
  'की',
  'में',
]);

export function readCopilotConfig() {
  try {
    return {
      endpoint: (window.sessionStorage.getItem(SESSION_API_URL_KEY) || '').trim(),
      apiKey: (window.sessionStorage.getItem(SESSION_API_KEY_KEY) || '').trim(),
    };
  } catch {
    return { endpoint: '', apiKey: '' };
  }
}

export function writeCopilotConfig({ endpoint, apiKey }) {
  try {
    const cleanUrl = String(endpoint || '').trim();
    const cleanKey = String(apiKey || '').trim();
    if (cleanUrl) {
      window.sessionStorage.setItem(SESSION_API_URL_KEY, cleanUrl);
    } else {
      window.sessionStorage.removeItem(SESSION_API_URL_KEY);
    }
    if (cleanKey) {
      window.sessionStorage.setItem(SESSION_API_KEY_KEY, cleanKey);
    } else {
      window.sessionStorage.removeItem(SESSION_API_KEY_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function hasOnlineAgentConfig(config = readCopilotConfig()) {
  return Boolean(config.endpoint && config.apiKey);
}

function formatINR(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanResidualTokens(text) {
  return text
    .split(/\s+/)
    .map((tok) => tok.replace(/^[,.;:]+|[,.;:]+$/g, ''))
    .filter((tok) => tok && !NOISE_WORDS.has(tok.toLowerCase()));
}

/**
 * Parse an English or Hindi/Hinglish transaction phrase into structured form values.
 * Example: "Asha Devi 1500 upi UTR998811", "₹2200 UPI UTR776655", "Asha Devi 1500 cash seed"
 *
 * @param {string} rawInput
 * @param {Array<{ name: string }>} merchants
 */
export function parseNaturalTransaction(rawInput, merchants = []) {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    return {
      ok: false,
      borrowerName: '',
      amount: null,
      rail: 'CASH',
      type: 'CREDIT',
      reference: '',
      matchedExistingMerchant: false,
    };
  }

  let working = raw;

  // 1. Extract explicit UTR or VCH token first so digits inside UTR aren't read as amount
  let explicitRefToken = '';
  const utrMatch = working.match(UTR_TOKEN_PATTERN);
  if (utrMatch) {
    explicitRefToken = utrMatch[1].toUpperCase();
    working = working.replace(utrMatch[0], ' ');
  } else {
    const vchMatch = working.match(VCH_TOKEN_PATTERN);
    if (vchMatch) {
      explicitRefToken = vchMatch[1].toUpperCase();
      working = working.replace(vchMatch[0], ' ');
    }
  }

  // 2. Detect rail and transaction type
  let rail = 'CASH';
  if (explicitRefToken.startsWith('UTR') || UPI_PATTERN.test(raw)) {
    rail = 'UPI';
  } else if (CASH_PATTERN.test(raw)) {
    rail = 'CASH';
  }

  let type = 'CREDIT';
  if (REPAY_PATTERN.test(raw) && !CREDIT_PATTERN.test(raw)) {
    type = 'REPAYMENT';
  }

  // 3. Match known merchant name (longest first)
  let borrowerName = '';
  let matchedExistingMerchant = false;
  const sortedMerchants = [...merchants].sort((a, b) => b.name.length - a.name.length);
  for (const m of sortedMerchants) {
    const nameRegex = new RegExp(`(^|\\s)${escapeRegExp(m.name)}($|\\s)`, 'i');
    if (nameRegex.test(working)) {
      borrowerName = m.name;
      matchedExistingMerchant = true;
      working = working.replace(nameRegex, ' ');
      break;
    }
  }

  // 4. Extract numeric rupee amount (splitting before/after text if borrower unknown)
  let amount = null;
  let beforeAmountText = working;
  let afterAmountText = '';

  const amountRegex = /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)/i;
  const amountMatch = working.match(amountRegex);
  if (amountMatch) {
    const parsedNum = Number(amountMatch[1].replace(/,/g, ''));
    if (Number.isFinite(parsedNum) && parsedNum > 0) {
      amount = Number(parsedNum.toFixed(2));
      const idx = amountMatch.index ?? 0;
      beforeAmountText = working.slice(0, idx);
      afterAmountText = working.slice(idx + amountMatch[0].length);
    }
  }

  // 5. Infer borrower name & residual note
  const beforeTokens = cleanResidualTokens(beforeAmountText);
  const afterTokens = cleanResidualTokens(afterAmountText);

  let noteTokens = [];
  if (borrowerName) {
    noteTokens = [...beforeTokens, ...afterTokens];
  } else if (beforeTokens.length > 0) {
    borrowerName = beforeTokens.join(' ');
    noteTokens = afterTokens;
  } else {
    noteTokens = afterTokens;
  }

  const noteText = noteTokens.join(' ').trim();
  let reference = '';
  if (explicitRefToken && noteText) {
    reference = `${explicitRefToken} · ${noteText}`;
  } else {
    reference = explicitRefToken || noteText;
  }

  const ok = Boolean(amount && (borrowerName || reference));
  return {
    ok,
    borrowerName,
    amount,
    rail,
    type,
    reference,
    matchedExistingMerchant,
  };
}

/**
 * Flag non-voided transactions exceeding 2.5x their merchant's mean transaction amount.
 * Requires at least 2 non-voided transactions for that merchant.
 *
 * @param {Array<Record<string, any>>} txns
 * @returns {Array<{ txnId: string, borrowerName: string, amount: number, mean: number, ratio: number }>}
 */
export function detectAnomalies(txns) {
  const byMerchant = new Map();
  for (const txn of txns) {
    if (txn.syncStatus === 'VOIDED') continue;
    const list = byMerchant.get(txn.merchantId) || [];
    list.push(txn);
    byMerchant.set(txn.merchantId, list);
  }

  const flagged = [];
  for (const list of byMerchant.values()) {
    if (list.length < 2) continue;
    const sum = list.reduce((acc, item) => acc + Number(item.amount || 0), 0);
    const mean = sum / list.length;
    if (mean <= 0) continue;

    for (const item of list) {
      const amt = Number(item.amount || 0);
      const ratio = amt / mean;
      if (ratio > 2.5) {
        flagged.push({
          txnId: item.id,
          borrowerName: item.borrowerName,
          amount: amt,
          mean: Number(mean.toFixed(2)),
          ratio: Number(ratio.toFixed(2)),
        });
      }
    }
  }

  return flagged.sort((a, b) => b.ratio - a.ratio);
}

/**
 * Build deterministic portfolio metrics from live IndexedDB arrays.
 */
export function computeLedgerMetrics(snapshot) {
  const txns = snapshot.txns || [];
  const merchants = snapshot.merchants || [];
  const queue = snapshot.queue || [];
  const chainStatus = snapshot.chainStatus || {
    valid: true,
    verifiedCount: 0,
    totalCount: 0,
    brokenAtId: null,
    headHash: '',
  };

  let syncedCount = 0;
  let syncedVolume = 0;
  let pendingCount = 0;
  let pendingVolume = 0;
  let conflictCount = 0;

  for (const txn of txns) {
    const amt = Number(txn.amount || 0);
    if (txn.syncStatus === 'VERIFIED') {
      syncedCount += 1;
      syncedVolume += amt;
    } else if (txn.syncStatus === 'PENDING_SYNC') {
      pendingCount += 1;
      pendingVolume += amt;
    } else if (txn.syncStatus === 'CONFLICT') {
      conflictCount += 1;
    }
  }

  let outstandingCredit = 0;
  let totalRepaid = 0;
  let topMerchant = null;

  for (const m of merchants) {
    const out = Number(m.outstanding || 0);
    const rep = Number(m.totalRepaid || 0);
    outstandingCredit += Math.max(0, Number(m.totalCredit || 0) - rep);
    totalRepaid += rep;
    if (!topMerchant || out > Number(topMerchant.outstanding || 0)) {
      topMerchant = m;
    }
  }

  const anomalies = detectAnomalies(txns);

  return {
    totalTxns: txns.length,
    syncedCount,
    syncedVolume: Number(syncedVolume.toFixed(2)),
    pendingCount,
    pendingVolume: Number(pendingVolume.toFixed(2)),
    conflictCount,
    queueLength: queue.length,
    outstandingCredit: Number(outstandingCredit.toFixed(2)),
    totalRepaid: Number(totalRepaid.toFixed(2)),
    topMerchant,
    chainStatus,
    anomalies,
  };
}

/**
 * Execute deterministic Offline Agent routing for quick actions or free-text queries.
 *
 * @param {string} rawQuery
 * @param {Object} snapshot
 * @param {string} [forcedAction]
 */
export function answerOfflineQuery(rawQuery, snapshot, forcedAction = '') {
  const lang = snapshot.lang === 'hi' ? 'hi' : 'en';
  const metrics = computeLedgerMetrics(snapshot);
  const query = String(rawQuery || '').trim();
  const lower = query.toLowerCase();

  // 1. Explicit or implicit transaction parse (never override explicit Audit/Pending/Anomalies chips)
  const looksLikeTx =
    forcedAction === 'PARSE' ||
    (!forcedAction &&
      /\d{2,}/.test(query) &&
      !/(2\.5x|sha-?256|anomaly|anomalies|audit|chain)/i.test(query));

  if (looksLikeTx) {
    const parsed = parseNaturalTransaction(query, snapshot.merchants || []);
    if (parsed.ok) {
      return {
        mode: 'OFFLINE',
        kind: 'PARSED_TX',
        title: lang === 'hi' ? 'लेनदेन पार्स किया गया' : 'Parsed Transaction',
        summary:
          lang === 'hi'
            ? `${parsed.borrowerName || 'अज्ञात खाता'} · ${formatINR(parsed.amount)} · ${parsed.rail}`
            : `${parsed.borrowerName || 'Unspecified borrower'} · ${formatINR(parsed.amount)} · ${parsed.rail}`,
        rows: [
          {
            label: lang === 'hi' ? 'ग्राहक' : 'Borrower',
            value: parsed.borrowerName || (lang === 'hi' ? 'फॉर्म में भरें' : 'Enter in form'),
            mono: false,
          },
          {
            label: lang === 'hi' ? 'राशि' : 'Amount',
            value: formatINR(parsed.amount),
            mono: true,
          },
          {
            label: lang === 'hi' ? 'माध्यम / प्रकार' : 'Rail / Type',
            value: `${parsed.rail} · ${parsed.type}`,
            mono: true,
          },
          {
            label: lang === 'hi' ? 'UTR / नोट' : 'Ref / Note',
            value: parsed.reference || '—',
            mono: true,
          },
        ],
        parsed,
      };
    }

    return {
      mode: 'OFFLINE',
      kind: 'INFO',
      title: lang === 'hi' ? 'पार्स करने के लिए उदाहरण' : 'Parse Guidance',
      summary:
        lang === 'hi'
          ? 'नाम, राशि और माध्यम लिखें — जैसे: "Asha Devi 1500 upi UTR998811"।'
          : 'Include borrower, amount, and rail — e.g. "Asha Devi 1500 upi UTR998811".',
      rows: [],
    };
  }

  // 2. Audit Chain
  if (
    forcedAction === 'AUDIT' ||
    /chain|hash|tamper|integrity|verify|चेन|हैश|अखंडता|जाँच/i.test(lower)
  ) {
    const cs = metrics.chainStatus;
    const txns = snapshot.txns || [];
    const chipMap = new Map();
    if (!cs.valid && cs.brokenAtId) {
      const brokenTxn = txns.find((t) => t.id === cs.brokenAtId);
      if (brokenTxn) chipMap.set(brokenTxn.id, { txnId: brokenTxn.id, borrowerName: brokenTxn.borrowerName });
    }
    for (const txn of [...txns].sort((a, b) => b.seq - a.seq)) {
      if (chipMap.size >= 4) break;
      if (!chipMap.has(txn.id)) {
        chipMap.set(txn.id, { txnId: txn.id, borrowerName: txn.borrowerName });
      }
    }

    return {
      mode: 'OFFLINE',
      kind: 'INFO',
      title: lang === 'hi' ? 'SHA-256 चेन ऑडिट' : 'SHA-256 Chain Audit',
      summary: cs.valid
        ? lang === 'hi'
          ? `सभी ${cs.verifiedCount}/${cs.totalCount} ब्लॉक क्रिप्टोग्राफ़िक रूप से वैध हैं।`
          : `All ${cs.verifiedCount}/${cs.totalCount} ledger blocks verified intact.`
        : lang === 'hi'
          ? `${cs.brokenAtId || `#${cs.brokenAtSeq}`} पर चेन भंग पाई गई।`
          : `Chain integrity broken at ${cs.brokenAtId || `SEQ #${cs.brokenAtSeq}`}.`,
      rows: [
        {
          label: lang === 'hi' ? 'स्थिति' : 'Status',
          value: cs.valid ? (lang === 'hi' ? 'वैध' : 'VALID') : `BROKEN AT ${cs.brokenAtId || cs.brokenAtSeq}`,
          mono: true,
        },
        {
          label: lang === 'hi' ? 'सत्यापित ब्लॉक' : 'Verified Blocks',
          value: `${cs.verifiedCount} / ${cs.totalCount}`,
          mono: true,
        },
        {
          label: lang === 'hi' ? 'चेन हेड' : 'Head Digest',
          value: (cs.headHash || '').slice(0, 16) || '0000000000000000',
          mono: true,
        },
        {
          label: lang === 'hi' ? 'असंगतियाँ' : 'Anomalies (>2.5x)',
          value: String(metrics.anomalies.length),
          mono: true,
        },
      ],
      txChips: [...chipMap.values()],
    };
  }

  // 3. Anomaly Check (>2.5x merchant mean)
  if (
    forcedAction === 'ANOMALIES' ||
    /anomal|outlier|unusual|spike|alert|असामान्य|विसंगति/i.test(lower)
  ) {
    const rows = metrics.anomalies.map((a) => ({
      label: `${a.txnId} · ${a.borrowerName}`,
      value: `${formatINR(a.amount)} (${a.ratio}x mean ${formatINR(a.mean)})`,
      mono: true,
    }));

    const txChips = metrics.anomalies.map((a) => ({
      txnId: a.txnId,
      borrowerName: a.borrowerName,
    }));

    if (!txChips.length && (snapshot.txns || []).length) {
      const largest = [...snapshot.txns]
        .filter((t) => t.syncStatus !== 'VOIDED')
        .sort((a, b) => Number(b.amount) - Number(a.amount))[0];
      if (largest) {
        txChips.push({ txnId: largest.id, borrowerName: largest.borrowerName });
      }
    }

    return {
      mode: 'OFFLINE',
      kind: 'INFO',
      title: lang === 'hi' ? 'असामान्य लेनदेन जाँच' : 'Anomaly Check (>2.5x Mean)',
      summary: metrics.anomalies.length
        ? lang === 'hi'
          ? `${metrics.anomalies.length} असामान्य प्रविष्टि(याँ) मिलीं (खाता औसत से >2.5x)।`
          : `Flagged ${metrics.anomalies.length} transaction(s) exceeding 2.5x merchant mean.`
        : lang === 'hi'
          ? 'कोई असामान्य लेनदेन (>2.5x औसत) नहीं मिला।'
          : 'No anomalies detected above 2.5x merchant mean.',
      rows,
      txChips,
    };
  }

  // 4. Pending / Synced / Conflict / Top Merchant Summary
  const topLabel = metrics.topMerchant
    ? `${metrics.topMerchant.name} (${formatINR(metrics.topMerchant.outstanding)})`
    : '—';

  const summaryChipMap = new Map();
  for (const txn of snapshot.txns || []) {
    if (txn.syncStatus === 'PENDING_SYNC' || txn.syncStatus === 'CONFLICT') {
      summaryChipMap.set(txn.id, { txnId: txn.id, borrowerName: txn.borrowerName });
    }
  }
  if (metrics.topMerchant) {
    const topTxn = [...(snapshot.txns || [])]
      .filter((t) => t.merchantId === metrics.topMerchant.id && t.syncStatus !== 'VOIDED')
      .sort((a, b) => b.seq - a.seq)[0];
    if (topTxn && !summaryChipMap.has(topTxn.id)) {
      summaryChipMap.set(topTxn.id, { txnId: topTxn.id, borrowerName: topTxn.borrowerName });
    }
  }

  return {
    mode: 'OFFLINE',
    kind: 'INFO',
    title: lang === 'hi' ? 'स्थानीय बहीखाता सारांश' : 'Local Ledger Summary',
    summary:
      lang === 'hi'
        ? `सिंक: ${metrics.syncedCount} (${formatINR(metrics.syncedVolume)}) · लंबित: ${metrics.pendingCount} (${formatINR(metrics.pendingVolume)}) · टकराव: ${metrics.conflictCount}`
        : `Synced: ${metrics.syncedCount} (${formatINR(metrics.syncedVolume)}) · Pending: ${metrics.pendingCount} (${formatINR(metrics.pendingVolume)}) · Conflicts: ${metrics.conflictCount}`,
    rows: [
      {
        label: lang === 'hi' ? 'बकाया उधार' : 'Outstanding Credit',
        value: formatINR(metrics.outstandingCredit),
        mono: true,
      },
      {
        label: lang === 'hi' ? 'प्राप्त भुगतान' : 'Repaid Total',
        value: formatINR(metrics.totalRepaid),
        mono: true,
      },
      {
        label: lang === 'hi' ? 'लंबित कतार' : 'Pending Sync',
        value: `${metrics.pendingCount} (${formatINR(metrics.pendingVolume)})`,
        mono: true,
      },
      {
        label: lang === 'hi' ? 'टकराव' : 'Conflicts',
        value: String(metrics.conflictCount),
        mono: true,
      },
      {
        label: lang === 'hi' ? 'शीर्ष खाता' : 'Top Merchant',
        value: topLabel,
        mono: true,
      },
    ],
    txChips: [...summaryChipMap.values()].slice(0, 6),
  };
}

/**
 * Route a Copilot prompt through Online Agent when online + configured,
 * falling back cleanly to the Offline Agent on any failure or timeout.
 */
export async function runCopilotQuery({ query, forcedAction = '', snapshot, isOnline }) {
  const config = readCopilotConfig();
  const canUseOnline =
    isOnline &&
    hasOnlineAgentConfig(config) &&
    forcedAction !== 'PARSE' &&
    !(/\d{2,}/.test(query) && forcedAction === '');

  if (!canUseOnline) {
    return answerOfflineQuery(query, snapshot, forcedAction);
  }

  const metrics = computeLedgerMetrics(snapshot);
  const compactSummary = {
    totalTxns: metrics.totalTxns,
    syncedCount: metrics.syncedCount,
    syncedVolumeINR: metrics.syncedVolume,
    pendingCount: metrics.pendingCount,
    pendingVolumeINR: metrics.pendingVolume,
    conflictCount: metrics.conflictCount,
    outstandingCreditINR: metrics.outstandingCredit,
    totalRepaidINR: metrics.totalRepaid,
    chainValid: metrics.chainStatus.valid,
    headHashPrefix: (metrics.chainStatus.headHash || '').slice(0, 8),
    topMerchant: metrics.topMerchant
      ? { name: metrics.topMerchant.name, outstandingINR: metrics.topMerchant.outstanding }
      : null,
    anomalies: metrics.anomalies,
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const isChatCompletions = /\/(chat\/completions|responses)\b/i.test(config.endpoint);
    const body = isChatCompletions
      ? {
          model: 'gpt-4o-mini',
          messages: [
            {
              role: 'system',
              content:
                'You are Ledger Copilot for a rural micro-credit ledger. Answer concisely in plain text using only the provided JSON ledger figures.',
            },
            {
              role: 'user',
              content: `Question: ${query || forcedAction}\nLedger JSON: ${JSON.stringify(compactSummary)}`,
            },
          ],
        }
      : {
          query: query || forcedAction,
          summary: compactSummary,
          lang: snapshot.lang || 'en',
        };

    const res = await fetch(config.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    const replyText =
      data?.choices?.[0]?.message?.content ||
      data?.output_text ||
      data?.answer ||
      data?.message;

    if (!replyText || typeof replyText !== 'string') {
      throw new Error('Unexpected response shape');
    }

    return {
      mode: 'ONLINE',
      kind: 'INFO',
      title: snapshot.lang === 'hi' ? 'ऑनलाइन एजेंट उत्तर' : 'Online Agent Response',
      summary: replyText.trim(),
      rows: [
        {
          label: snapshot.lang === 'hi' ? 'बकाया उधार' : 'Outstanding Credit',
          value: formatINR(metrics.outstandingCredit),
          mono: true,
        },
        {
          label: snapshot.lang === 'hi' ? 'लंबित कतार' : 'Pending Sync',
          value: String(metrics.pendingCount),
          mono: true,
        },
      ],
    };
  } catch (error) {
    const offlineFallback = answerOfflineQuery(query, snapshot, forcedAction);
    const isTimeout = error instanceof Error && error.name === 'AbortError';
    const detail = isTimeout
      ? snapshot.lang === 'hi'
        ? 'टाइमआउट'
        : 'timeout'
      : error instanceof Error && /^HTTP \d+/.test(error.message)
        ? error.message
        : snapshot.lang === 'hi'
          ? 'त्रुटि'
          : 'error';
    return {
      ...offlineFallback,
      fallbackNotice:
        snapshot.lang === 'hi'
          ? `ऑफ़लाइन एजेंट पर स्विच · ${detail}`
          : `Switched to Offline Agent · ${detail}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
