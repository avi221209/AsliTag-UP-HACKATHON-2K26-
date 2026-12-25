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

import { evaluateOfflineUpiPolicy, OFFLINE_UPI_POLICY, verifyHashChain } from './sync.js';

export const SESSION_API_URL_KEY = 'gramledger:copilotApiUrl';
export const SESSION_API_KEY_KEY = 'gramledger:copilotApiKey';
export const MAX_AGENT_STEPS = 4;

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

function normalizeStatusFilter(status) {
  const s = String(status || '').trim().toUpperCase();
  if (s === 'SYNCED' || s === 'VERIFIED') return 'VERIFIED';
  if (s === 'PENDING' || s === 'PENDING_SYNC') return 'PENDING_SYNC';
  if (s === 'CONFLICT') return 'CONFLICT';
  if (s === 'VOIDED') return 'VOIDED';
  return '';
}

function extractThresholdFromText(text) {
  const m = String(text || '').match(
    /(?:above|over|greater than|more than|exceeding|>|>=|से ऊपर|से अधिक|से ज्यादा)\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)/i
  );
  if (!m) return null;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) && val > 0 ? val : null;
}

function extractMerchantFromText(text, merchants = []) {
  const raw = String(text || '').trim();
  if (!raw) return '';

  const sorted = [...merchants].sort((a, b) => (b.name || '').length - (a.name || '').length);
  for (const m of sorted) {
    if (!m?.name) continue;
    const re = new RegExp(`(^|\\s)${escapeRegExp(m.name)}($|\\s|[,.?!])`, 'i');
    if (re.test(raw)) return m.name;
  }

  const forMatch = raw.match(/\bfor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})/i);
  if (forMatch) {
    return forMatch[1].trim();
  }
  return '';
}

/**
 * Structured tool registry for multi-step Ledger Copilot execution.
 */
export const AGENT_TOOLS = Object.freeze({
  query_ledger: {
    name: 'query_ledger',
    description:
      'Filter ledger_txns by status (SYNCED|PENDING|CONFLICT), merchant, mode (CASH|UPI), or minAmount/maxAmount.',
    mutatesState: false,
    async run(args = {}, ctx = {}) {
      const txns = Array.isArray(ctx.txns) ? ctx.txns : [];
      const targetStatus = normalizeStatusFilter(args.status);
      const merchantNeedle = String(args.merchant || '').trim().toLowerCase();
      const targetMode = String(args.mode || args.rail || '').trim().toUpperCase();
      const minAmount =
        args.minAmount !== undefined && args.minAmount !== null ? Number(args.minAmount) : null;
      const maxAmount =
        args.maxAmount !== undefined && args.maxAmount !== null ? Number(args.maxAmount) : null;
      const targetTxnId = String(args.txnId || '').trim().toUpperCase();

      const matches = txns
        .filter((txn) => {
          if (targetTxnId && String(txn.id || '').toUpperCase() !== targetTxnId) return false;
          if (targetStatus && txn.syncStatus !== targetStatus) return false;
          if (
            merchantNeedle &&
            !String(txn.borrowerName || '').toLowerCase().includes(merchantNeedle)
          ) {
            return false;
          }
          if (targetMode && (targetMode === 'CASH' || targetMode === 'UPI') && txn.rail !== targetMode) {
            return false;
          }
          const amt = Number(txn.amount || 0);
          if (minAmount !== null && Number.isFinite(minAmount) && amt <= minAmount) return false;
          if (maxAmount !== null && Number.isFinite(maxAmount) && amt > maxAmount) return false;
          return true;
        })
        .sort((a, b) => Number(b.seq || 0) - Number(a.seq || 0));

      const totalAmount = matches.reduce((sum, t) => sum + Number(t.amount || 0), 0);
      const isHi = ctx.lang === 'hi';
      return {
        matches,
        count: matches.length,
        totalAmount: Number(totalAmount.toFixed(2)),
        txChips: matches.slice(0, 6).map((t) => ({ txnId: t.id, borrowerName: t.borrowerName })),
        summary: isHi
          ? `${matches.length} प्रविष्टि(याँ) मिलीं (${formatINR(totalAmount)})।`
          : `Matched ${matches.length} transaction(s) (${formatINR(totalAmount)}).`,
      };
    },
  },

  verify_chain: {
    name: 'verify_chain',
    description: 'Run SHA-256 hash chain verification across ledger_txns and return valid/broken status.',
    mutatesState: false,
    async run(_args = {}, ctx = {}) {
      const txns = [...(Array.isArray(ctx.txns) ? ctx.txns : [])].sort(
        (a, b) => Number(a.seq || 0) - Number(b.seq || 0)
      );
      const verifier = typeof ctx.verifyHashChain === 'function' ? ctx.verifyHashChain : verifyHashChain;
      const result = await verifier(txns);

      const txChips = [];
      if (!result.valid && result.brokenAtId) {
        const broken = txns.find((t) => t.id === result.brokenAtId);
        if (broken) txChips.push({ txnId: broken.id, borrowerName: broken.borrowerName });
      }
      if (!txChips.length && txns.length) {
        const headTxn = txns[txns.length - 1];
        txChips.push({ txnId: headTxn.id, borrowerName: headTxn.borrowerName });
      }

      const isHi = ctx.lang === 'hi';
      return {
        ...result,
        txChips,
        summary: result.valid
          ? isHi
            ? `चेन वैध (${result.verifiedCount}/${result.totalCount} ब्लॉक, हेड ${(result.headHash || '').slice(0, 8)})।`
            : `Chain VALID (${result.verifiedCount}/${result.totalCount} blocks, head ${(result.headHash || '').slice(0, 8)}).`
          : isHi
            ? `${result.brokenAtId || `SEQ #${result.brokenAtSeq}`} पर चेन भंग (${result.verifiedCount}/${result.totalCount} सत्यापित)।`
            : `Chain BROKEN AT ${result.brokenAtId || `SEQ #${result.brokenAtSeq}`} (${result.verifiedCount}/${result.totalCount} verified).`,
      };
    },
  },

  find_anomalies: {
    name: 'find_anomalies',
    description:
      'Flag non-voided transactions exceeding 2.5x a merchant mean or exceeding a user-specified minAmount threshold.',
    mutatesState: false,
    async run(args = {}, ctx = {}) {
      const txns = Array.isArray(ctx.txns) ? ctx.txns : [];
      const merchantNeedle = String(args.merchant || '').trim().toLowerCase();
      const threshold =
        args.minAmount !== undefined && args.minAmount !== null
          ? Number(args.minAmount)
          : args.threshold !== undefined && args.threshold !== null
            ? Number(args.threshold)
            : null;

      const scopedTxns = merchantNeedle
        ? txns.filter((t) => String(t.borrowerName || '').toLowerCase().includes(merchantNeedle))
        : txns;

      const meanAnomalies = detectAnomalies(scopedTxns);
      const flaggedMap = new Map();

      for (const a of meanAnomalies) {
        flaggedMap.set(a.txnId, {
          ...a,
          reason: `${a.ratio}x mean ${formatINR(a.mean)}`,
        });
      }

      if (threshold !== null && Number.isFinite(threshold) && threshold > 0) {
        for (const t of scopedTxns) {
          if (t.syncStatus === 'VOIDED') continue;
          const amt = Number(t.amount || 0);
          if (amt > threshold && !flaggedMap.has(t.id)) {
            flaggedMap.set(t.id, {
              txnId: t.id,
              borrowerName: t.borrowerName,
              amount: amt,
              mean: amt,
              ratio: 1,
              reason: `> ${formatINR(threshold)} threshold`,
            });
          } else if (amt > threshold && flaggedMap.has(t.id)) {
            const prev = flaggedMap.get(t.id);
            flaggedMap.set(t.id, {
              ...prev,
              reason: `${prev.reason} & > ${formatINR(threshold)}`,
            });
          }
        }
      }

      const anomalies = [...flaggedMap.values()].sort((a, b) => b.amount - a.amount);
      const txChips = anomalies.slice(0, 6).map((a) => ({
        txnId: a.txnId,
        borrowerName: a.borrowerName,
      }));

      const isHi = ctx.lang === 'hi';
      const scopeLabel = args.merchant ? (isHi ? ` (${args.merchant})` : ` for ${args.merchant}`) : '';
      const threshLabel =
        threshold !== null && Number.isFinite(threshold)
          ? isHi
            ? ` (${formatINR(threshold)} से ऊपर)`
            : ` above ${formatINR(threshold)}`
          : '';

      return {
        anomalies,
        count: anomalies.length,
        txChips,
        summary: anomalies.length
          ? isHi
            ? `${anomalies.length} असामान्य प्रविष्टि(याँ) मिलीं${threshLabel}${scopeLabel}।`
            : `Flagged ${anomalies.length} outlier(s)${threshLabel}${scopeLabel}.`
          : isHi
            ? `0 असामान्य प्रविष्टियाँ${threshLabel}${scopeLabel}।`
            : `0 outliers${threshLabel}${scopeLabel} (>2.5x mean${threshLabel ? ' or threshold' : ''}).`,
      };
    },
  },

  prepare_entry: {
    name: 'prepare_entry',
    description:
      'Parse English/Hindi/Hinglish text into a read-only transaction draft without writing to IndexedDB.',
    mutatesState: false,
    async run(args = {}, ctx = {}) {
      const parsed = parseNaturalTransaction(args.text || '', ctx.merchants || []);
      const isHi = ctx.lang === 'hi';
      const pendingApproval =
        parsed.ok && parsed.borrowerName && parsed.amount
          ? {
              tool: 'prepare_entry',
              type: 'CREATE_ENTRY',
              borrowerName: parsed.borrowerName,
              amount: parsed.amount,
              rail: parsed.rail,
              txType: parsed.type,
              reference: parsed.reference,
              reason: `${parsed.borrowerName} · ${formatINR(parsed.amount)} · ${parsed.rail} (${parsed.type})`,
              requiresUserApproval: true,
            }
          : null;

      return {
        parsed,
        pendingApproval,
        summary: parsed.ok
          ? isHi
            ? `ड्राफ्ट तैयार: ${parsed.borrowerName || 'अज्ञात'} · ${formatINR(parsed.amount)} · ${parsed.rail} (${parsed.type})।`
            : `Draft ready: ${parsed.borrowerName || 'Unspecified'} · ${formatINR(parsed.amount)} · ${parsed.rail} (${parsed.type}).`
          : isHi
            ? 'पूर्ण लेनदेन ड्राफ्ट नहीं बन सका।'
            : 'Could not extract a complete transaction draft.',
      };
    },
  },

  get_sync_status: {
    name: 'get_sync_status',
    description: 'Inspect sync_queue, connectivity mode, and pending/conflict counts.',
    mutatesState: false,
    async run(_args = {}, ctx = {}) {
      const queue = Array.isArray(ctx.queue) ? ctx.queue : [];
      const txns = Array.isArray(ctx.txns) ? ctx.txns : [];
      const isOnline = Boolean(ctx.isOnline);
      const isHi = ctx.lang === 'hi';
      const pendingItems = queue.filter((q) => q.status === 'PENDING_SYNC');
      const conflictItems = queue.filter((q) => q.status === 'CONFLICT');
      const syncedCount = txns.filter((t) => t.syncStatus === 'VERIFIED').length;

      const txChips = [...conflictItems, ...pendingItems].slice(0, 6).map((q) => ({
        txnId: q.txnId,
        borrowerName: q.borrowerName,
      }));

      return {
        isOnline,
        queueLength: queue.length,
        pendingCount: pendingItems.length,
        conflictCount: conflictItems.length,
        syncedCount,
        pendingItems,
        conflictItems,
        txChips,
        summary: isHi
          ? `${isOnline ? 'ऑनलाइन' : 'ऑफ़लाइन'} · ${pendingItems.length} लंबित, ${conflictItems.length} टकराव`
          : `${pendingItems.length} pending, ${conflictItems.length} conflicts (${isOnline ? 'ONLINE' : 'OFFLINE'})`,
      };
    },
  },

  propose_resolve_conflict: {
    name: 'propose_resolve_conflict',
    description:
      'Return a pending approval proposal to resolve a specific conflict TX; never mutates IndexedDB automatically.',
    mutatesState: true,
    async run(args = {}, ctx = {}) {
      const queue = Array.isArray(ctx.queue) ? ctx.queue : [];
      const isHi = ctx.lang === 'hi';
      const conflictItems = queue.filter((q) => q.status === 'CONFLICT');
      const requestedTxnId = String(args.txnId || '').trim().toUpperCase();
      const target =
        (requestedTxnId && conflictItems.find((q) => String(q.txnId).toUpperCase() === requestedTxnId)) ||
        conflictItems[0] ||
        null;

      if (!target) {
        return {
          pendingApproval: null,
          summary: isHi ? 'कतार में कोई सक्रिय टकराव नहीं मिला।' : 'No active conflict found in sync_queue.',
        };
      }

      const strategy =
        String(args.strategy || '').toUpperCase() === 'KEEP_LOCAL' ? 'KEEP_LOCAL' : 'VOID_DUPLICATE';

      const pendingApproval = {
        tool: 'propose_resolve_conflict',
        type: 'RESOLVE_CONFLICT',
        queueId: target.id,
        txnId: target.txnId,
        borrowerName: target.borrowerName,
        amount: target.amount,
        strategy,
        reason: target.conflictReason || 'Duplicate UTR / reference collision',
        requiresUserApproval: true,
      };

      return {
        pendingApproval,
        txChips: [{ txnId: target.txnId, borrowerName: target.borrowerName }],
        summary: isHi
          ? `स्वीकृति आवश्यक: ${target.txnId} (${target.borrowerName}) पर ${strategy === 'KEEP_LOCAL' ? 'स्थानीय रखें' : 'डुप्लिकेट रद्द'}।`
          : `Approval required: ${strategy === 'KEEP_LOCAL' ? 'Keep Local' : 'Void Duplicate'} on ${target.txnId} (${target.borrowerName}).`,
      };
    },
  },

  check_offline_upi_caps: {
    name: 'check_offline_upi_caps',
    description:
      'Evaluate offline UPI transactions against local demo caps (₹500/txn, ₹2,000 pending exposure, ₹4,000 daily cap).',
    mutatesState: false,
    async run(args = {}, ctx = {}) {
      const txns = Array.isArray(ctx.txns) ? ctx.txns : [];
      const isHi = ctx.lang === 'hi';
      const candidate =
        args.amount !== undefined && args.amount !== null && Number(args.amount) > 0
          ? { amount: Number(args.amount), rail: args.rail || 'UPI' }
          : {};
      const report = evaluateOfflineUpiPolicy(txns, candidate, true);

      const breachText = report.breaches.map((code) => {
        if (code === 'PER_TXN_CAP') {
          return isHi
            ? `प्रति-लेनदेन सीमा ₹${OFFLINE_UPI_POLICY.PER_TXN_MAX} से अधिक`
            : `exceeds ₹${OFFLINE_UPI_POLICY.PER_TXN_MAX}/txn cap`;
        }
        if (code === 'PENDING_EXPOSURE_CAP') {
          return isHi
            ? `लंबित ऑफ़लाइन UPI सीमा ₹${OFFLINE_UPI_POLICY.PENDING_EXPOSURE_MAX.toLocaleString('en-IN')} से अधिक`
            : `exceeds ₹${OFFLINE_UPI_POLICY.PENDING_EXPOSURE_MAX.toLocaleString('en-IN')} pending exposure`;
        }
        return isHi
          ? `दैनिक ऑफ़लाइन UPI सीमा ₹${OFFLINE_UPI_POLICY.DAILY_CAP_MAX.toLocaleString('en-IN')} से अधिक`
          : `exceeds ₹${OFFLINE_UPI_POLICY.DAILY_CAP_MAX.toLocaleString('en-IN')} daily cap`;
      });

      const pendingStr = `${formatINR(report.pendingExposure)}/${formatINR(OFFLINE_UPI_POLICY.PENDING_EXPOSURE_MAX)}`;
      const dailyStr = `${formatINR(report.dailyOfflineTotal)}/${formatINR(OFFLINE_UPI_POLICY.DAILY_CAP_MAX)}`;

      return {
        ...report,
        txChips: report.txChips,
        summary: report.hasBreach
          ? isHi
            ? `ऑफ़लाइन UPI सीमा उल्लंघन (${breachText.join(', ')}): बकाया ${pendingStr}, दैनिक ${dailyStr}। CASH पर बदलें या QUEUE_FOR_ONLINE_UPI चिह्नित करें।`
            : `Offline UPI Cap breach (${breachText.join(', ')}): Pending ${pendingStr}, Daily ${dailyStr}. Switch to CASH or QUEUE_FOR_ONLINE_UPI.`
          : isHi
            ? `ऑफ़लाइन UPI सीमा वैध: बकाया ${pendingStr}, दैनिक ${dailyStr} (सीमा ₹500/लेनदेन)।`
            : `Offline UPI Cap OK: Pending ${pendingStr}, Daily ${dailyStr} (₹500/txn cap).`,
      };
    },
  },
});

/**
 * Deterministic offline multi-step planner (1–3 tool calls, capped by MAX_AGENT_STEPS).
 * @param {string} goalText
 * @param {Object} ctx
 */
export function buildOfflinePlan(goalText, ctx = {}) {
  const goal = String(goalText || '').trim();
  const lower = goal.toLowerCase();
  const merchants = Array.isArray(ctx.merchants) ? ctx.merchants : [];

  if (goal === 'HEALTH_CHECK' || /health check|स्वास्थ्य जाँच/i.test(lower)) {
    return [
      { tool: 'get_sync_status', args: {} },
      { tool: 'verify_chain', args: {} },
      { tool: 'find_anomalies', args: {} },
      { tool: 'check_offline_upi_caps', args: {} },
    ];
  }

  if (goal === 'BIG_PENDING' || /big pending|बड़े बकाया/i.test(lower)) {
    return [
      { tool: 'get_sync_status', args: {} },
      { tool: 'query_ledger', args: { status: 'PENDING', minAmount: 1000 } },
      { tool: 'find_anomalies', args: { minAmount: 1000 } },
    ];
  }

  const mentionsAnomalies =
    /anomal|outlier|unusual|spike|above|over|threshold|2\.5x|असामान्य|विसंगति/i.test(lower);
  const mentionsChain = /chain|hash|tamper|integrity|verify|चेन|हैश|अखंडता|जाँच/i.test(lower);
  const mentionsSyncOrConflict =
    /conflict|pending|sync|queue|टकराव|बकाया|लंबित|कतार|सिंक/i.test(lower);
  const mentionsResolve = /resolve|void|keep local|fix conflict|सुलझा|रद्द/i.test(lower);
  const mentionsCaps = /policy|cap|limit|exposure|नीति|सीमा/i.test(lower);

  const threshold = extractThresholdFromText(goal);
  const merchant = extractMerchantFromText(goal, merchants);
  const statusFilter = /conflict|टकराव/i.test(lower)
    ? 'CONFLICT'
    : /pending|बकाया|लंबित/i.test(lower)
      ? 'PENDING'
      : /synced|verified|सिंक/i.test(lower)
        ? 'SYNCED'
        : '';

  const looksLikeTxDraft =
    /\d{2,}/.test(goal) &&
    !mentionsAnomalies &&
    !mentionsChain &&
    !mentionsSyncOrConflict &&
    !mentionsResolve &&
    !mentionsCaps &&
    threshold === null;

  if (looksLikeTxDraft) {
    return [{ tool: 'prepare_entry', args: { text: goal } }];
  }

  const plan = [];

  if (mentionsCaps) {
    plan.push({ tool: 'check_offline_upi_caps', args: {} });
  }

  if (mentionsSyncOrConflict || mentionsResolve) {
    plan.push({ tool: 'get_sync_status', args: {} });
  }

  if (mentionsAnomalies || threshold !== null) {
    const anomalyArgs = {};
    if (merchant) anomalyArgs.merchant = merchant;
    if (threshold !== null) anomalyArgs.minAmount = threshold;
    plan.push({ tool: 'find_anomalies', args: anomalyArgs });
  }

  if (mentionsChain) {
    plan.push({ tool: 'verify_chain', args: {} });
  }

  if (statusFilter || (merchant && !mentionsChain && !mentionsResolve)) {
    const queryArgs = {};
    if (statusFilter) queryArgs.status = statusFilter;
    if (merchant) queryArgs.merchant = merchant;
    if (threshold !== null) queryArgs.minAmount = threshold;
    plan.push({ tool: 'query_ledger', args: queryArgs });
  }

  if (mentionsResolve) {
    const txMatch = goal.match(/\b(TX-\d+)\b/i);
    const strategy = /keep/i.test(lower) ? 'KEEP_LOCAL' : 'VOID_DUPLICATE';
    plan.push({
      tool: 'propose_resolve_conflict',
      args: { txnId: txMatch ? txMatch[1].toUpperCase() : '', strategy },
    });
  }

  if (!plan.length) {
    plan.push({ tool: 'get_sync_status', args: {} });
    plan.push({ tool: 'verify_chain', args: {} });
    plan.push({ tool: 'find_anomalies', args: {} });
    plan.push({ tool: 'check_offline_upi_caps', args: {} });
  }

  return plan.slice(0, MAX_AGENT_STEPS);
}

async function fetchOnlineToolPlan(goalText, ctx, config) {
  const toolCatalog = Object.values(AGENT_TOOLS).map((tool) => ({
    name: tool.name,
    description: tool.description,
    mutatesState: tool.mutatesState,
  }));

  const ledgerSchema = {
    txnCount: (ctx.txns || []).length,
    merchantNames: (ctx.merchants || []).map((m) => m.name).slice(0, 25),
    queueLength: (ctx.queue || []).length,
    isOnline: Boolean(ctx.isOnline),
    fields: ['id', 'seq', 'borrowerName', 'type', 'amount', 'rail', 'reference', 'syncStatus'],
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const isChatCompletions = /\/(chat\/completions|responses)\b/i.test(config.endpoint);
    const promptPayload = {
      goal: goalText,
      ledgerSchema,
      tools: toolCatalog,
      instruction: 'Return strict JSON: {"plan":[{"tool":"<name>","args":{...}}]} with at most 4 steps.',
    };

    const body = isChatCompletions
      ? {
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are a tool-calling planner for GramLedger. Reply strictly with valid JSON {"plan":[{"tool":string,"args":object}]} choosing only from the provided tools.',
            },
            { role: 'user', content: JSON.stringify(promptPayload) },
          ],
        }
      : promptPayload;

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
    let parsedPlanObj = data;
    const rawContent = data?.choices?.[0]?.message?.content || data?.output_text;
    if (typeof rawContent === 'string') {
      parsedPlanObj = JSON.parse(rawContent);
    }

    const planList = Array.isArray(parsedPlanObj?.plan) ? parsedPlanObj.plan : null;
    if (!planList || !planList.length) {
      throw new Error('Empty or invalid tool plan');
    }

    const validated = planList
      .filter((step) => step && typeof step.tool === 'string' && Object.hasOwn(AGENT_TOOLS, step.tool))
      .slice(0, MAX_AGENT_STEPS)
      .map((step) => ({
        tool: step.tool,
        args: step.args && typeof step.args === 'object' ? step.args : {},
      }));

    if (!validated.length) {
      throw new Error('No valid tools in plan');
    }

    return {
      plan: validated,
      onlineAnswer: typeof parsedPlanObj?.answer === 'string' ? parsedPlanObj.answer.trim() : '',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Execute a multi-step Tool-Calling Agent goal (bounded to MAX_AGENT_STEPS = 4).
 *
 * @param {string} goalText
 * @param {Object} ctx
 * @returns {Promise<{
 *   mode: 'OFFLINE'|'ONLINE',
 *   fallbackReason: string|null,
 *   fallbackNotice: string|null,
 *   steps: Array<{ tool: string, args: Record<string, any>, summary: string, durationMs: number }>,
 *   answer: string,
 *   txChips: Array<{ txnId: string, borrowerName: string }>,
 *   pendingApproval: Record<string, any>|null,
 *   parsedDraft: Record<string, any>|null
 * }>}
 */
export async function runAgentGoal(goalText, ctx = {}) {
  const goal = String(goalText || '').trim();
  const lang = ctx.lang === 'hi' ? 'hi' : 'en';
  const config = readCopilotConfig();
  const canUseOnline = Boolean(ctx.isOnline) && hasOnlineAgentConfig(config);

  let mode = 'OFFLINE';
  let fallbackReason = null;
  let fallbackNotice = null;
  let onlineAnswer = '';
  let plan = null;

  if (canUseOnline && goal) {
    try {
      const remote = await fetchOnlineToolPlan(goal, ctx, config);
      plan = remote.plan;
      onlineAnswer = remote.onlineAnswer;
      mode = 'ONLINE';
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      fallbackReason = isTimeout
        ? 'timeout'
        : error instanceof Error && /^HTTP \d+/.test(error.message)
          ? error.message
          : 'error';
      const detailHi = isTimeout ? 'टाइमआउट' : fallbackReason === 'error' ? 'त्रुटि' : fallbackReason;
      fallbackNotice =
        lang === 'hi'
          ? `ऑफ़लाइन एजेंट पर स्विच · ${detailHi}`
          : `Switched to Offline Agent · ${fallbackReason}`;
      plan = buildOfflinePlan(goal, ctx);
    }
  } else {
    plan = buildOfflinePlan(goal, ctx);
  }

  const steps = [];
  const chipMap = new Map();
  let pendingApproval = null;
  let parsedDraft = null;

  for (const call of plan.slice(0, MAX_AGENT_STEPS)) {
    const toolDef = AGENT_TOOLS[call.tool];
    if (!toolDef) continue;

    const t0 = globalThis.performance?.now ? performance.now() : Date.now();
    const output = await toolDef.run(call.args || {}, ctx);
    const t1 = globalThis.performance?.now ? performance.now() : Date.now();
    const durationMs = Number(Math.max(0, t1 - t0).toFixed(2));

    steps.push({
      tool: toolDef.name,
      args: call.args || {},
      summary: output.summary || 'Completed',
      durationMs,
    });

    for (const chip of output.txChips || []) {
      if (chip?.txnId && !chipMap.has(chip.txnId)) {
        chipMap.set(chip.txnId, chip);
      }
    }

    if (output.pendingApproval) {
      pendingApproval = output.pendingApproval;
    }
    if (output.parsed && output.parsed.ok) {
      parsedDraft = output.parsed;
    }
  }

  const answer =
    onlineAnswer ||
    steps.map((s) => s.summary).join(' ') ||
    (lang === 'hi' ? 'कोई चरण निष्पादित नहीं हुआ।' : 'No steps executed.');

  return {
    mode,
    fallbackReason,
    fallbackNotice,
    steps,
    answer,
    txChips: [...chipMap.values()].slice(0, 6),
    pendingApproval,
    parsedDraft,
  };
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
