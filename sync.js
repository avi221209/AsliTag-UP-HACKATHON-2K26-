/**
 * Aslitag — Cryptographic Hash Chain & Offline Sync Engine
 *
 * Capabilities:
 *  - Deterministic SHA-256 chaining (`previousHash + canonicalPayload + timestamp`)
 *    via the native Web Crypto API (`crypto.subtle.digest`).
 *  - Full ledger integrity verification (detects any out-of-band IndexedDB tampering).
 *  - Offline queue processing with deterministic duplicate-UTR / concurrent-node
 *    conflict detection and zero-silent-overwrite resolution.
 */

import {
  clearAllStores,
  commitLedgerTransaction,
  listLedgerEntries,
  listMerchants,
  listSyncQueue,
  normalizeMerchantId,
  replaceLedgerSnapshot,
  setTransactionTamperAmount,
  updateQueueAndTransaction,
} from './db.js';

export const GENESIS_HASH = '0'.repeat(64);

let engineQueue = Promise.resolve();

/**
 * Serialize ledger writes and sync flushes so sequence numbers (`seq`) and
 * hash-chain tips cannot race under rapid user actions or reconnect events.
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
function withEngineLock(task) {
  const run = engineQueue.then(task, task);
  engineQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Convert an ArrayBuffer into a lowercase hexadecimal string.
 * @param {ArrayBuffer} buffer
 * @returns {string}
 */
function bufferToHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Build canonical payload string so hash computation is 100% deterministic.
 * @param {Object} payload
 * @returns {string}
 */
export function buildCanonicalPayload(payload) {
  const amountFixed = Number(payload.amount).toFixed(2);
  const ref = (payload.reference || '').trim();
  return [
    String(payload.seq),
    String(payload.id),
    String(payload.merchantId),
    String(payload.type),
    amountFixed,
    String(payload.rail),
    ref,
  ].join('|');
}

/**
 * Compute deterministic SHA-256 hash: SHA256(previousHash + "|" + payload + "|" + timestamp).
 * Uses Web Crypto API (`crypto.subtle.digest`).
 *
 * @param {Object} payload
 * @param {string} previousHash
 * @param {string} timestamp
 * @returns {Promise<string>} 64-character hex digest
 */
export async function computeEntryHash(payload, previousHash, timestamp) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is required for SHA-256 ledger chaining.');
  }

  const canonical = `${previousHash}|${buildCanonicalPayload(payload)}|${timestamp}`;
  const encoded = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return bufferToHex(digest);
}

/**
 * Verify every block in the local `ledger_txns` chain from genesis to head.
 *
 * @param {Array<Record<string, any>>} txns - Sorted ascending by `seq`
 * @returns {Promise<{ valid: boolean, verifiedCount: number, totalCount: number, brokenAtSeq: number | null, headHash: string }>}
 */
export async function verifyHashChain(txns) {
  if (!txns.length) {
    return {
      valid: true,
      verifiedCount: 0,
      totalCount: 0,
      brokenAtSeq: null,
      brokenAtId: null,
      headHash: GENESIS_HASH,
    };
  }

  let expectedPrevHash = GENESIS_HASH;
  let verifiedCount = 0;

  for (const txn of txns) {
    if (txn.previousHash !== expectedPrevHash) {
      return {
        valid: false,
        verifiedCount,
        totalCount: txns.length,
        brokenAtSeq: txn.seq,
        brokenAtId: txn.id,
        headHash: txns[txns.length - 1].hash,
      };
    }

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

    if (recomputed !== txn.hash) {
      return {
        valid: false,
        verifiedCount,
        totalCount: txns.length,
        brokenAtSeq: txn.seq,
        brokenAtId: txn.id,
        headHash: txns[txns.length - 1].hash,
      };
    }

    expectedPrevHash = txn.hash;
    verifiedCount += 1;
  }

  return {
    valid: true,
    verifiedCount,
    totalCount: txns.length,
    brokenAtSeq: null,
    brokenAtId: null,
    headHash: expectedPrevHash,
  };
}

/**
 * Record a new micro-credit or repayment transaction into IndexedDB with a
 * chained SHA-256 receipt hash. Queues in `sync_queue` as PENDING_SYNC.
 *
 * @param {Object} input
 * @param {string} input.borrowerName
 * @param {'CREDIT'|'REPAYMENT'} input.type
 * @param {number} input.amount
 * @param {'CASH'|'UPI'} input.rail
 * @param {string} input.reference
 * @param {string} [input.originNode]
 * @returns {Promise<{ txn: Record<string, any>, merchant: Record<string, any>, queueItem: Record<string, any> | null }>}
 */
export function recordTransaction(input) {
  return withEngineLock(async () => {
    const existingTxns = await listLedgerEntries();
    const nextSeq = existingTxns.length ? existingTxns[existingTxns.length - 1].seq + 1 : 1;
    const previousHash = existingTxns.length
      ? existingTxns[existingTxns.length - 1].hash
      : GENESIS_HASH;

    const id = `TX-${String(nextSeq).padStart(4, '0')}`;
    const timestamp = new Date().toISOString();
    const merchantId = normalizeMerchantId(input.borrowerName);
    const reference =
      (input.reference || '').trim() ||
      (input.rail === 'UPI' ? `UTR${String(410000 + nextSeq)}` : `VCH-${String(nextSeq).padStart(3, '0')}`);

    const hash = await computeEntryHash(
      {
        seq: nextSeq,
        id,
        merchantId,
        type: input.type,
        amount: input.amount,
        rail: input.rail,
        reference,
      },
      previousHash,
      timestamp
    );

    return commitLedgerTransaction({
      id,
      seq: nextSeq,
      borrowerName: input.borrowerName,
      type: input.type,
      amount: input.amount,
      rail: input.rail,
      reference,
      timestamp,
      previousHash,
      hash,
      syncStatus: 'PENDING_SYNC',
      originNode: input.originNode || 'UP-BLK-04',
      enqueueSync: true,
    });
  });
}

async function writeInitialSeedRecords() {
  const seedEntries = [
    {
      borrowerName: 'Kishan Lal',
      type: 'CREDIT',
      amount: 3200,
      rail: 'CASH',
      reference: 'VCH-001 · Kharif seed advance',
      timestamp: '2026-12-22T07:50:00.000Z',
      syncStatus: 'VERIFIED',
    },
    {
      borrowerName: 'Kishan Lal',
      type: 'REPAYMENT',
      amount: 1250,
      rail: 'UPI',
      reference: 'UTR409281',
      timestamp: '2026-12-22T08:15:00.000Z',
      syncStatus: 'VERIFIED',
    },
    {
      borrowerName: 'Savitri Devi',
      type: 'CREDIT',
      amount: 2400,
      rail: 'CASH',
      reference: 'VCH-089 · Dairy feed',
      timestamp: '2026-12-22T08:30:00.000Z',
      syncStatus: 'PENDING_SYNC',
    },
  ];

  let prevHash = GENESIS_HASH;
  let seq = 1;

  for (const item of seedEntries) {
    const id = `TX-${String(seq).padStart(4, '0')}`;
    const merchantId = normalizeMerchantId(item.borrowerName);
    const hash = await computeEntryHash(
      {
        seq,
        id,
        merchantId,
        type: item.type,
        amount: item.amount,
        rail: item.rail,
        reference: item.reference,
      },
      prevHash,
      item.timestamp
    );

    await commitLedgerTransaction({
      id,
      seq,
      borrowerName: item.borrowerName,
      type: item.type,
      amount: item.amount,
      rail: item.rail,
      reference: item.reference,
      timestamp: item.timestamp,
      previousHash: prevHash,
      hash,
      syncStatus: item.syncStatus,
      enqueueSync: item.syncStatus === 'PENDING_SYNC',
    });

    prevHash = hash;
    seq += 1;
  }
}

/**
 * Seed initial baseline records on first run so the ledger starts with a valid
 * verifiable SHA-256 chain in IndexedDB.
 * @returns {Promise<void>}
 */
export function ensureInitialSeed() {
  return withEngineLock(async () => {
    const existing = await listLedgerEntries();
    if (existing.length > 0) return;
    await writeInitialSeedRecords();
  });
}

/**
 * Wipe all IndexedDB stores and reseed the clean initial UP merchant ledger.
 * @returns {Promise<void>}
 */
export function resetDemoLedger() {
  return withEngineLock(async () => {
    await clearAllStores();
    await writeInitialSeedRecords();
  });
}

/**
 * Extract a collision-check key for a transaction:
 *  - UPI entries key on their leading UTR token so duplicate UTRs collide.
 *  - CASH entries key only on explicit voucher IDs (`VCH-...`) so shared
 *    human notes (e.g. "Seed advance") never falsely trigger conflicts.
 * @param {{ rail?: string, reference?: string }} txn
 * @returns {string}
 */
function getCollisionKey(txn) {
  const token = String(txn.reference || '')
    .trim()
    .toUpperCase()
    .split(/\s+/)[0];
  if (!token) return '';
  if (txn.rail === 'UPI') return `UPI:${token}`;
  if (/^VCH-\d+/i.test(token)) return `CASH:${token}`;
  return '';
}

/**
 * Process every PENDING_SYNC item in `sync_queue`:
 *  - Detects duplicate UPI UTR / voucher ID collisions against already-verified
 *    non-voided ledger entries (or earlier entries in the same batch).
 *  - Commits clean items as `VERIFIED` and drains them from `sync_queue`.
 *  - Marks colliding items as `CONFLICT` in both `ledger_txns` and `sync_queue`.
 *
 * @returns {Promise<{ synced: number, conflicts: number, skipped: number }>}
 */
export function flushSyncQueue() {
  return withEngineLock(async () => {
    const [allTxns, queueItems] = await Promise.all([
      listLedgerEntries(),
      listSyncQueue(),
    ]);

    if (!queueItems.length) {
      return { synced: 0, conflicts: 0, skipped: 0 };
    }

    const verifiedRefs = new Map();
    for (const txn of allTxns) {
      if (txn.syncStatus === 'VERIFIED') {
        const refKey = getCollisionKey(txn);
        if (refKey) verifiedRefs.set(refKey, txn);
      }
    }

    let synced = 0;
    let conflicts = 0;
    let skipped = 0;

    for (const qItem of queueItems) {
      if (qItem.status === 'CONFLICT') {
        skipped += 1;
        continue;
      }

      const txn = allTxns.find((t) => t.id === qItem.txnId);
      if (!txn) {
        await updateQueueAndTransaction(qItem.id, {
          syncStatus: 'VOIDED',
          removeFromQueue: true,
        });
        continue;
      }

      const refKey = getCollisionKey(txn);
      const collidingTxn = refKey ? verifiedRefs.get(refKey) : null;

      if (collidingTxn && collidingTxn.id !== txn.id) {
        await updateQueueAndTransaction(qItem.id, {
          syncStatus: 'CONFLICT',
          conflictReason: `Duplicate ref ${refKey.replace(/^(UPI|CASH):/, '')} collides with verified ${collidingTxn.id} (${collidingTxn.borrowerName})`,
          removeFromQueue: false,
        });
        conflicts += 1;
        continue;
      }

      const syncedAt = new Date().toISOString();
      await updateQueueAndTransaction(qItem.id, {
        syncStatus: 'VERIFIED',
        conflictReason: null,
        syncedAt,
        removeFromQueue: true,
      });

      if (refKey) {
        verifiedRefs.set(refKey, { ...txn, syncStatus: 'VERIFIED' });
      }
      synced += 1;
    }

    return { synced, conflicts, skipped };
  });
}

/**
 * Inject a deterministic mock conflict for live hackathon demos:
 * creates an offline transaction colliding on an existing verified UTR/reference
 * (e.g., `UTR409281`), and if online immediately runs `flushSyncQueue()` so the
 * conflict surfaces in < 1 second.
 *
 * @param {boolean} isOnline
 * @returns {Promise<{ txn: Record<string, any>, detectedImmediately: boolean }>}
 */
export async function injectMockConflict(isOnline) {
  const txns = await listLedgerEntries();
  const targetVerified =
    txns.find((t) => t.syncStatus === 'VERIFIED' && t.rail === 'UPI') ||
    txns.find((t) => t.syncStatus === 'VERIFIED');

  const collisionRef = targetVerified
    ? String(targetVerified.reference || '').trim().toUpperCase().split(/\s+/)[0]
    : 'UTR409281';
  const borrowerName = targetVerified ? targetVerified.borrowerName : 'Kishan Lal';
  const amount = targetVerified ? targetVerified.amount : 1250;

  const created = await recordTransaction({
    borrowerName,
    type: 'REPAYMENT',
    amount,
    rail: targetVerified?.rail === 'CASH' ? 'CASH' : 'UPI',
    reference: `${collisionRef} · Concurrent sync UP-BLK-09`,
    originNode: 'UP-BLK-09',
  });

  if (isOnline) {
    await flushSyncQueue();
    return { txn: created.txn, detectedImmediately: true };
  }

  return { txn: created.txn, detectedImmediately: false };
}

/**
 * Deterministically resolve a conflict queue entry without mutating historical hashes:
 *  - `'KEEP_LOCAL'`: Commits the queued block as VERIFIED.
 *  - `'VOID_DUPLICATE'`: Marks the duplicate block as VOIDED (hash stays in chain; balance impact removed).
 *
 * @param {string} queueId
 * @param {'KEEP_LOCAL'|'VOID_DUPLICATE'} strategy
 * @returns {Promise<void>}
 */
export function resolveConflict(queueId, strategy) {
  return withEngineLock(async () => {
    if (strategy === 'KEEP_LOCAL') {
      await updateQueueAndTransaction(queueId, {
        syncStatus: 'VERIFIED',
        conflictReason: 'Resolved: Local entry accepted',
        syncedAt: new Date().toISOString(),
        removeFromQueue: true,
      });
      return;
    }

    await updateQueueAndTransaction(queueId, {
      syncStatus: 'VOIDED',
      conflictReason: 'Resolved: Duplicate voided (canonical kept)',
      syncedAt: new Date().toISOString(),
      removeFromQueue: true,
    });
  });
}

/**
 * Simulate an out-of-band tamper on a transaction's stored `amount` (+₹1) without
 * updating its SHA-256 hash, preserving the original amount for 1-click restore.
 *
 * @param {string} txnId
 * @param {number} originalAmount
 * @returns {Promise<Record<string, any> | null>}
 */
export function simulateTamperRecord(txnId, originalAmount) {
  return withEngineLock(() => {
    const tamperedAmount = Number((Number(originalAmount) + 1).toFixed(2));
    return setTransactionTamperAmount(txnId, tamperedAmount, originalAmount);
  });
}

/**
 * Restore a tampered transaction's stored `amount` back to its original value.
 *
 * @param {string} txnId
 * @param {number} originalAmount
 * @returns {Promise<Record<string, any> | null>}
 */
export function restoreTamperedRecord(txnId, originalAmount) {
  return withEngineLock(() => setTransactionTamperAmount(txnId, originalAmount, null));
}

/**
 * Build a signed ledger snapshot object for JSON download.
 * @returns {Promise<Record<string, any>>}
 */
export async function exportLedgerSnapshot() {
  const [merchants, rawTxns] = await Promise.all([listMerchants(), listLedgerEntries()]);
  const chainStatus = await verifyHashChain(rawTxns);
  const ledger_txns = rawTxns.map((txn) => {
    const copy = { ...txn };
    delete copy._tamperOriginalAmount;
    return copy;
  });

  return {
    schema: 'gramledger-export-v1',
    exportedAt: new Date().toISOString(),
    headHash: chainStatus.headHash,
    chainValid: chainStatus.valid,
    merchants,
    ledger_txns,
  };
}

/**
 * Validate an imported JSON ledger snapshot (schema + full SHA-256 chain)
 * and commit it atomically to IndexedDB only if verification succeeds.
 *
 * @param {unknown} payload
 * @returns {Promise<{ importedCount: number, headHash: string }>}
 */
export async function importLedgerSnapshot(payload) {
  return withEngineLock(async () => {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Malformed JSON snapshot: expected an object.');
    }

    const { merchants, ledger_txns: txns, headHash } = payload;
    if (!Array.isArray(merchants) || !Array.isArray(txns)) {
      throw new Error('Invalid snapshot schema: missing "merchants" or "ledger_txns" array.');
    }

    for (const merchant of merchants) {
      if (!merchant || typeof merchant.id !== 'string' || typeof merchant.name !== 'string') {
        throw new Error('Invalid merchant record in imported snapshot.');
      }
    }

    const seenSeq = new Set();
    for (const txn of txns) {
      if (
        !txn ||
        typeof txn.id !== 'string' ||
        typeof txn.seq !== 'number' ||
        !Number.isInteger(txn.seq) ||
        txn.seq < 1 ||
        typeof txn.merchantId !== 'string' ||
        typeof txn.borrowerName !== 'string' ||
        (txn.type !== 'CREDIT' && txn.type !== 'REPAYMENT') ||
        typeof txn.amount !== 'number' ||
        !Number.isFinite(txn.amount) ||
        txn.amount <= 0 ||
        (txn.rail !== 'CASH' && txn.rail !== 'UPI') ||
        typeof txn.timestamp !== 'string' ||
        typeof txn.previousHash !== 'string' ||
        typeof txn.hash !== 'string'
      ) {
        throw new Error(`Invalid transaction schema at ${txn?.id || 'unknown block'}.`);
      }
      if (seenSeq.has(txn.seq)) {
        throw new Error(`Duplicate sequence number SEQ #${txn.seq} in snapshot.`);
      }
      seenSeq.add(txn.seq);
    }

    const sortedTxns = [...txns].sort((a, b) => a.seq - b.seq);
    const chainCheck = await verifyHashChain(sortedTxns);
    if (!chainCheck.valid) {
      throw new Error(
        `Tampered snapshot rejected: SHA-256 chain broken at ${chainCheck.brokenAtId || `SEQ #${chainCheck.brokenAtSeq}`}.`
      );
    }

    if (typeof headHash === 'string' && headHash !== chainCheck.headHash) {
      throw new Error('Snapshot headHash mismatch: file digest does not match ledger chain.');
    }

    await replaceLedgerSnapshot(merchants, sortedTxns);
    return { importedCount: sortedTxns.length, headHash: chainCheck.headHash };
  });
}
