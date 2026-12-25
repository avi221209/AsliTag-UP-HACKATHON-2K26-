/**
 * GramLedger — Cryptographic Hash Chain & Offline Sync Engine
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
  getConfirmationByEntryId,
  getDeviceKeyRecord,
  listConfirmations,
  listLedgerEntries,
  listMerchants,
  listSyncQueue,
  normalizeMerchantId,
  putCustomerConfirmation,
  putDeviceKeyRecord,
  replaceLedgerSnapshot,
  setTransactionTamperAmount,
  updateQueueAndTransaction,
  updateTransactionConfirmationStatus,
  updateTransactionPolicyTag,
} from './db.js';

export const GENESIS_HASH = '0'.repeat(64);
export const DEVICE_KEY_ID = 'primary';
export const OFFLINE_UPI_POLICY = {
  PER_TXN_MAX: 500,
  PENDING_EXPOSURE_MAX: 2000,
  DAILY_CAP_MAX: 4000,
};

let engineQueue = Promise.resolve();
let deviceKeyPromise = null;
let lastCommitSignLatencyMs = null;

function generateIdempotencyKey() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bufferToHex(bytes.buffer);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Return the most recent transaction commit + ECDSA P-256 sign latency (ms).
 * @returns {number | null}
 */
export function getLastCommitSignLatencyMs() {
  return lastCommitSignLatencyMs;
}

/**
 * Compute first 16 hex chars of SHA-256 of the device's ECDSA P-256 public key JWK.
 * @returns {Promise<string>}
 */
export async function getDeviceKeyFingerprint() {
  const keyRecord = await ensureDeviceKeypair();
  const jwk = keyRecord?.publicKeyJwk;
  if (!jwk) return '0000000000000000';
  const canonicalJwk = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  });
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalJwk)
  );
  return bufferToHex(digest).slice(0, 16);
}

/**
 * Check existing non-voided ledger entries for a case-insensitive duplicate UPI UTR/reference.
 * @param {Array<Record<string, any>>} txns
 * @param {string} reference
 * @param {'CASH'|'UPI'} rail
 * @returns {Record<string, any> | null}
 */
export function findDuplicateUtr(txns = [], reference = '', rail = 'CASH') {
  if (rail !== 'UPI') return null;
  const trimmed = String(reference || '').trim();
  if (!trimmed) return null;
  const targetToken = trimmed.toLowerCase().split(/\s+/)[0];
  if (!targetToken) return null;

  for (const txn of txns) {
    if (!txn || txn.syncStatus === 'VOIDED' || txn.rail !== 'UPI') continue;
    const txnToken = String(txn.reference || '').trim().toLowerCase().split(/\s+/)[0];
    if (txnToken && txnToken === targetToken) {
      return txn;
    }
  }
  return null;
}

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

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const normalized = String(b64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeUtf8Base64(text) {
  return bytesToBase64(new TextEncoder().encode(text));
}

function decodeUtf8Base64(b64) {
  return new TextDecoder().decode(base64ToBytes(b64));
}

/**
 * Ensure a persistent, non-extractable ECDSA P-256 device keypair exists in `device_keys`.
 * @returns {Promise<{ id: string, algorithm: string, privateKey: CryptoKey, publicKey: CryptoKey, publicKeyJwk: JsonWebKey, createdAt: string }>}
 */
export async function ensureDeviceKeypair() {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is required for ECDSA P-256 device signing.');
  }

  if (!deviceKeyPromise) {
    deviceKeyPromise = (async () => {
      const existing = await getDeviceKeyRecord(DEVICE_KEY_ID);
      if (existing?.privateKey && existing?.publicKeyJwk?.kty === 'EC') {
        return existing;
      }

      const keyPair = await globalThis.crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign', 'verify']
      );

      const exportedJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
      const publicKeyJwk = {
        kty: exportedJwk.kty,
        crv: exportedJwk.crv,
        x: exportedJwk.x,
        y: exportedJwk.y,
        ext: true,
        key_ops: ['verify'],
      };

      const record = {
        id: DEVICE_KEY_ID,
        algorithm: 'ECDSA-P256',
        privateKey: keyPair.privateKey,
        publicKey: keyPair.publicKey,
        publicKeyJwk,
        createdAt: new Date().toISOString(),
      };

      await putDeviceKeyRecord(record);
      return record;
    })().catch((err) => {
      deviceKeyPromise = null;
      throw err;
    });
  }

  return deviceKeyPromise;
}

/**
 * Sign a transaction's SHA-256 hash using the device's ECDSA P-256 private key.
 * @param {string} hashHex
 * @param {CryptoKey} privateKey
 * @returns {Promise<string>}
 */
export async function signHashWithDeviceKey(hashHex, privateKey) {
  const encoded = new TextEncoder().encode(String(hashHex));
  const signature = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    encoded
  );
  return bytesToBase64(new Uint8Array(signature));
}

/**
 * Verify an ECDSA P-256 signature over a transaction hash against a public JWK.
 * @param {string} hashHex
 * @param {string} signatureB64
 * @param {JsonWebKey} publicKeyJwk
 * @returns {Promise<boolean>}
 */
export async function verifyHashSignature(hashHex, signatureB64, publicKeyJwk) {
  try {
    if (
      !globalThis.crypto?.subtle ||
      typeof hashHex !== 'string' ||
      !hashHex ||
      typeof signatureB64 !== 'string' ||
      !signatureB64 ||
      !publicKeyJwk ||
      publicKeyJwk.kty !== 'EC' ||
      publicKeyJwk.crv !== 'P-256' ||
      typeof publicKeyJwk.x !== 'string' ||
      typeof publicKeyJwk.y !== 'string'
    ) {
      return false;
    }

    const importJwk = {
      kty: 'EC',
      crv: 'P-256',
      x: publicKeyJwk.x,
      y: publicKeyJwk.y,
      ext: true,
    };

    const publicKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      importJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );

    const sigBytes = base64ToBytes(signatureB64);
    const dataBytes = new TextEncoder().encode(hashHex);

    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      sigBytes,
      dataBytes
    );
  } catch {
    return false;
  }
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
      signedCount: 0,
      totalCount: 0,
      brokenAtSeq: null,
      brokenAtId: null,
      reason: null,
      headHash: GENESIS_HASH,
    };
  }

  let expectedPrevHash = GENESIS_HASH;
  let verifiedCount = 0;
  let signedCount = 0;

  for (const txn of txns) {
    if (txn.previousHash !== expectedPrevHash) {
      return {
        valid: false,
        verifiedCount,
        signedCount,
        totalCount: txns.length,
        brokenAtSeq: txn.seq,
        brokenAtId: txn.id,
        reason: 'PREVIOUS_HASH_MISMATCH',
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
        signedCount,
        totalCount: txns.length,
        brokenAtSeq: txn.seq,
        brokenAtId: txn.id,
        reason: 'HASH_MISMATCH',
        headHash: txns[txns.length - 1].hash,
      };
    }

    if (txn.signatureB64 || txn.devicePubKeyJwk) {
      const sigValid =
        Boolean(txn.signatureB64 && txn.devicePubKeyJwk) &&
        (await verifyHashSignature(txn.hash, txn.signatureB64, txn.devicePubKeyJwk));
      if (!sigValid) {
        return {
          valid: false,
          verifiedCount,
          signedCount,
          totalCount: txns.length,
          brokenAtSeq: txn.seq,
          brokenAtId: txn.id,
          reason: 'SIGNATURE_INVALID',
          headHash: txns[txns.length - 1].hash,
        };
      }
      signedCount += 1;
    }

    expectedPrevHash = txn.hash;
    verifiedCount += 1;
  }

  return {
    valid: true,
    verifiedCount,
    signedCount,
    totalCount: txns.length,
    brokenAtSeq: null,
    brokenAtId: null,
    reason: null,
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
    const startMs = globalThis.performance?.now ? globalThis.performance.now() : Date.now();
    const existingTxns = await listLedgerEntries();
    const nextSeq = existingTxns.length ? existingTxns[existingTxns.length - 1].seq + 1 : 1;
    const previousHash = existingTxns.length
      ? existingTxns[existingTxns.length - 1].hash
      : GENESIS_HASH;

    const id = `TX-${String(nextSeq).padStart(4, '0')}`;
    const timestamp = new Date().toISOString();
    const merchantId = normalizeMerchantId(input.borrowerName);
    const idempotencyKey = input.idempotencyKey || generateIdempotencyKey();
    const reference =
      (input.reference || '').trim() ||
      (input.rail === 'UPI' ? `UTR${String(410000 + nextSeq)}` : `VCH-${String(nextSeq).padStart(3, '0')}`);

    const deviceKey = await ensureDeviceKeypair();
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
    const signatureB64 = await signHashWithDeviceKey(hash, deviceKey.privateKey);

    const committed = await commitLedgerTransaction({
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
      idempotencyKey,
      devicePubKeyJwk: deviceKey.publicKeyJwk,
      signatureB64,
      createdOffline: Boolean(input.createdOffline),
      policyTag: input.policyTag || null,
      syncStatus: 'PENDING_SYNC',
      originNode: input.originNode || 'UP-BLK-04',
      enqueueSync: true,
    });

    const endMs = globalThis.performance?.now ? globalThis.performance.now() : Date.now();
    lastCommitSignLatencyMs = Number(Math.max(0.1, endMs - startMs).toFixed(2));
    return committed;
  });
}

function isSameLocalDay(isoTimestamp, referenceDate = new Date()) {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return false;
  return (
    dt.getFullYear() === referenceDate.getFullYear() &&
    dt.getMonth() === referenceDate.getMonth() &&
    dt.getDate() === referenceDate.getDate()
  );
}

/**
 * Evaluate local demo offline UPI limits across the ledger and an optional candidate entry:
 *  - ₹500 max per offline UPI transaction
 *  - ₹2,000 max pending offline UPI exposure
 *  - ₹4,000 daily offline UPI cap
 * (Demo guardrail only; simulated locally without a banking backend.)
 *
 * @param {Array<Record<string, any>>} txns
 * @param {{ amount?: number, rail?: string, policyTag?: string | null }} [candidate]
 * @param {boolean} [isOffline]
 */
export function evaluateOfflineUpiPolicy(txns = [], candidate = {}, isOffline = true) {
  const now = new Date();
  let pendingExposure = 0;
  let dailyOfflineTotal = 0;
  const perTxnViolations = [];

  for (const txn of txns) {
    if (!txn || txn.syncStatus === 'VOIDED') continue;
    if (txn.rail !== 'UPI') continue;
    if (txn.policyTag === 'QUEUE_FOR_ONLINE_UPI') continue;

    const amt = Number(txn.amount || 0);
    const isPendingOffline = txn.syncStatus === 'PENDING_SYNC' || txn.syncStatus === 'CONFLICT';
    const isOfflineOrigin = Boolean(txn.createdOffline) || isPendingOffline;

    if (isPendingOffline) {
      pendingExposure += amt;
    }
    if (isOfflineOrigin && isSameLocalDay(txn.timestamp, now)) {
      dailyOfflineTotal += amt;
    }
    if (isOfflineOrigin && amt > OFFLINE_UPI_POLICY.PER_TXN_MAX) {
      perTxnViolations.push({
        txnId: txn.id,
        borrowerName: txn.borrowerName,
        amount: Number(amt.toFixed(2)),
      });
    }
  }

  pendingExposure = Number(pendingExposure.toFixed(2));
  dailyOfflineTotal = Number(dailyOfflineTotal.toFixed(2));

  const candAmount = Number(candidate?.amount || 0);
  const candActive =
    Boolean(isOffline) &&
    candidate?.rail === 'UPI' &&
    candidate?.policyTag !== 'QUEUE_FOR_ONLINE_UPI' &&
    Number.isFinite(candAmount) &&
    candAmount > 0;

  const projectedPending = Number((pendingExposure + (candActive ? candAmount : 0)).toFixed(2));
  const projectedDaily = Number((dailyOfflineTotal + (candActive ? candAmount : 0)).toFixed(2));

  const breaches = [];
  if (candActive) {
    if (candAmount > OFFLINE_UPI_POLICY.PER_TXN_MAX) breaches.push('PER_TXN_CAP');
    if (projectedPending > OFFLINE_UPI_POLICY.PENDING_EXPOSURE_MAX) {
      breaches.push('PENDING_EXPOSURE_CAP');
    }
    if (projectedDaily > OFFLINE_UPI_POLICY.DAILY_CAP_MAX) breaches.push('DAILY_CAP');
  } else {
    if (perTxnViolations.length > 0) breaches.push('PER_TXN_CAP');
    if (pendingExposure > OFFLINE_UPI_POLICY.PENDING_EXPOSURE_MAX) {
      breaches.push('PENDING_EXPOSURE_CAP');
    }
    if (dailyOfflineTotal > OFFLINE_UPI_POLICY.DAILY_CAP_MAX) breaches.push('DAILY_CAP');
  }

  return {
    limits: OFFLINE_UPI_POLICY,
    isOffline: Boolean(isOffline),
    pendingExposure,
    dailyOfflineTotal,
    projectedPending,
    projectedDaily,
    perTxnViolations,
    breaches,
    hasBreach: breaches.length > 0,
    txChips: perTxnViolations
      .slice(0, 6)
      .map((v) => ({ txnId: v.txnId, borrowerName: v.borrowerName })),
  };
}

/**
 * Mark an existing transaction as `QUEUE_FOR_ONLINE_UPI` so it is excluded from
 * local offline UPI exposure caps during simulated offline operation.
 * @param {string} txnId
 * @returns {Promise<Record<string, any> | null>}
 */
export function markTransactionQueueForOnlineUpi(txnId) {
  return withEngineLock(() => updateTransactionPolicyTag(txnId, 'QUEUE_FOR_ONLINE_UPI'));
}

/**
 * Format a single RFC-4180 CSV cell while defending against spreadsheet formula
 * injection: prefixes string values beginning with `=`, `+`, `-`, `@`, `\t`, or `\r`
 * with an apostrophe (`'`), while keeping numeric values unquoted and numeric.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeCsvCell(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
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

  const deviceKey = await ensureDeviceKeypair();
  let prevHash = GENESIS_HASH;
  let seq = 1;

  for (const item of seedEntries) {
    const startMs = globalThis.performance?.now ? globalThis.performance.now() : Date.now();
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
    const signatureB64 = await signHashWithDeviceKey(hash, deviceKey.privateKey);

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
      idempotencyKey: generateIdempotencyKey(),
      devicePubKeyJwk: deviceKey.publicKeyJwk,
      signatureB64,
      syncStatus: item.syncStatus,
      enqueueSync: item.syncStatus === 'PENDING_SYNC',
    });

    const endMs = globalThis.performance?.now ? globalThis.performance.now() : Date.now();
    lastCommitSignLatencyMs = Number(Math.max(0.1, endMs - startMs).toFixed(2));
    prevHash = hash;
    seq += 1;
  }
}

/**
 * Seed initial baseline records and device signing keypair on first run so
 * the ledger starts with a valid verifiable SHA-256 + ECDSA P-256 chain in IndexedDB.
 * @returns {Promise<void>}
 */
export function ensureInitialSeed() {
  return withEngineLock(async () => {
    await ensureDeviceKeypair();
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
 * Simulated sync flush across local IndexedDB `sync_queue` entries (no remote server):
 *  - Detects duplicate UPI UTR / voucher ID collisions against locally verified
 *    non-voided ledger entries (or earlier entries in the same simulated batch).
 *  - Marks clean items as `VERIFIED` locally and drains them from `sync_queue`.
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
  const [merchants, rawTxns, confirmations] = await Promise.all([
    listMerchants(),
    listLedgerEntries(),
    listConfirmations(),
  ]);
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
    confirmations,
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

    const { merchants, ledger_txns: txns, headHash, confirmations = [] } = payload;
    if (!Array.isArray(merchants) || !Array.isArray(txns)) {
      throw new Error('Invalid snapshot schema: missing "merchants" or "ledger_txns" array.');
    }

    if (!Array.isArray(confirmations)) {
      throw new Error('Invalid snapshot schema: "confirmations" must be an array.');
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

    const txnMap = new Map(sortedTxns.map((t) => [t.id, t]));
    for (const conf of confirmations) {
      const matchedTxn = txnMap.get(conf?.entryId) || null;
      if (!matchedTxn) {
        throw new Error(`Invalid confirmation record: missing entry ${conf?.entryId || 'unknown'}.`);
      }
      const confCheck = await verifyCustomerConfirmation(conf, matchedTxn);
      if (!confCheck.valid) {
        throw new Error(
          `Tampered customer confirmation rejected at ${conf.entryId} (${confCheck.reason}).`
        );
      }
    }

    await replaceLedgerSnapshot(merchants, sortedTxns, confirmations);
    return { importedCount: sortedTxns.length, headHash: chainCheck.headHash };
  });
}

/**
 * Compute deterministic SHA-256 hash of a drawn signature payload.
 * @param {string} signatureDataUrl
 * @returns {Promise<string>}
 */
export async function computeSignatureHash(signatureDataUrl) {
  if (typeof signatureDataUrl !== 'string' || !signatureDataUrl.trim()) {
    throw new Error('Non-empty signature data is required.');
  }
  const encoded = new TextEncoder().encode(signatureDataUrl);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return bufferToHex(digest);
}

/**
 * Compute canonical SHA-256 digest binding signatureHash, amount, borrower, date, and entryId.
 * @param {{ entryId: string, borrower: string, amount: number, date: string, signatureHash: string }} fields
 * @returns {Promise<string>}
 */
export async function computeConfirmationHash({ entryId, borrower, amount, date, signatureHash }) {
  const canonical = [
    String(entryId || ''),
    String(borrower || '').trim(),
    Number(amount).toFixed(2),
    String(date || ''),
    String(signatureHash || ''),
  ].join('|');
  const encoded = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return bufferToHex(digest);
}

/**
 * Build and device-sign a Customer Confirmation record binding signature hash,
 * amount, borrower, date, and entry ID using the device ECDSA P-256 private key.
 *
 * @param {{ entryId: string, borrower: string, amount: number, date: string, signatureDataUrl: string }} input
 * @param {{ privateKey: CryptoKey, publicKeyJwk: JsonWebKey }} deviceKey
 * @returns {Promise<Record<string, any>>}
 */
export async function buildSignedConfirmationRecord(input, deviceKey) {
  if (!input || typeof input.signatureDataUrl !== 'string' || !input.signatureDataUrl.trim()) {
    throw new Error('Non-empty customer signature is required.');
  }
  const entryId = String(input.entryId || '');
  const borrower = String(input.borrower || '').trim();
  const amount = Number(Number(input.amount).toFixed(2));
  const date = String(input.date || '');
  if (!entryId || !borrower || !Number.isFinite(amount) || amount <= 0 || !date) {
    throw new Error('Incomplete entry fields for customer confirmation.');
  }

  const signatureHash = await computeSignatureHash(input.signatureDataUrl);
  const confirmationHash = await computeConfirmationHash({
    entryId,
    borrower,
    amount,
    date,
    signatureHash,
  });
  const deviceSignatureB64 = await signHashWithDeviceKey(confirmationHash, deviceKey.privateKey);

  return {
    id: `CONF-${entryId}`,
    entryId,
    borrower,
    amount,
    date,
    signatureDataUrl: input.signatureDataUrl,
    signatureHash,
    confirmationHash,
    deviceSignatureB64,
    devicePubKeyJwk: deviceKey.publicKeyJwk,
    status: 'CONFIRMED',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Verify a persisted Customer Confirmation record against both its own fields/signature
 * and (when provided) the corresponding ledger entry's fields (`id`, `borrowerName`, `amount`, `timestamp`).
 * Any changed field causes verification to fail.
 *
 * @param {Record<string, any> | null | undefined} confirmation
 * @param {Record<string, any> | null} [txn]
 * @returns {Promise<{ valid: boolean, reason: string, entryMatch: boolean, sigHashMatch: boolean, confHashMatch: boolean, deviceSigOk: boolean }>}
 */
export async function verifyCustomerConfirmation(confirmation, txn = null) {
  if (
    !confirmation ||
    typeof confirmation !== 'object' ||
    typeof confirmation.entryId !== 'string' ||
    typeof confirmation.borrower !== 'string' ||
    typeof confirmation.amount !== 'number' ||
    !Number.isFinite(confirmation.amount) ||
    typeof confirmation.date !== 'string' ||
    typeof confirmation.signatureDataUrl !== 'string' ||
    !confirmation.signatureDataUrl.trim() ||
    typeof confirmation.signatureHash !== 'string' ||
    typeof confirmation.confirmationHash !== 'string' ||
    typeof confirmation.deviceSignatureB64 !== 'string' ||
    !confirmation.devicePubKeyJwk
  ) {
    return {
      valid: false,
      reason: 'INVALID_CONFIRMATION_SCHEMA',
      entryMatch: false,
      sigHashMatch: false,
      confHashMatch: false,
      deviceSigOk: false,
    };
  }

  let entryMatch = true;
  if (txn) {
    entryMatch =
      confirmation.entryId === txn.id &&
      confirmation.borrower.trim() === String(txn.borrowerName || '').trim() &&
      Number(confirmation.amount).toFixed(2) === Number(txn.amount).toFixed(2) &&
      confirmation.date === txn.timestamp;
  }

  const expectedSigHash = await computeSignatureHash(confirmation.signatureDataUrl);
  const sigHashMatch = expectedSigHash === confirmation.signatureHash;

  const expectedConfHash = await computeConfirmationHash({
    entryId: confirmation.entryId,
    borrower: confirmation.borrower,
    amount: confirmation.amount,
    date: confirmation.date,
    signatureHash: confirmation.signatureHash,
  });
  const confHashMatch = expectedConfHash === confirmation.confirmationHash;

  const deviceSigOk = await verifyHashSignature(
    confirmation.confirmationHash,
    confirmation.deviceSignatureB64,
    confirmation.devicePubKeyJwk
  );

  if (!entryMatch) {
    return {
      valid: false,
      reason: 'ENTRY_FIELD_MISMATCH',
      entryMatch: false,
      sigHashMatch,
      confHashMatch,
      deviceSigOk,
    };
  }
  if (!sigHashMatch) {
    return {
      valid: false,
      reason: 'SIGNATURE_HASH_MISMATCH',
      entryMatch,
      sigHashMatch: false,
      confHashMatch,
      deviceSigOk,
    };
  }
  if (!confHashMatch) {
    return {
      valid: false,
      reason: 'CONFIRMATION_HASH_MISMATCH',
      entryMatch,
      sigHashMatch,
      confHashMatch: false,
      deviceSigOk,
    };
  }
  if (!deviceSigOk) {
    return {
      valid: false,
      reason: 'DEVICE_SIGNATURE_INVALID',
      entryMatch,
      sigHashMatch,
      confHashMatch,
      deviceSigOk: false,
    };
  }

  return {
    valid: true,
    reason: 'CONFIRMED',
    entryMatch: true,
    sigHashMatch: true,
    confHashMatch: true,
    deviceSigOk: true,
  };
}

/**
 * Enforce single-confirmation immutability: rejects re-signing or overwriting an
 * already confirmed credit entry.
 *
 * @param {{ txn: Record<string, any>, signatureDataUrl: string }} params
 * @param {{ getExisting: (id: string) => Promise<any>, getDeviceKey: () => Promise<any>, saveRecord: (rec: any) => Promise<any> }} deps
 * @returns {Promise<Record<string, any>>}
 */
export async function applyCustomerConfirmationOnce(
  { txn, signatureDataUrl },
  { getExisting, getDeviceKey, saveRecord }
) {
  if (!txn || typeof txn.id !== 'string') {
    throw new Error('Transaction record is required for confirmation.');
  }

  const existing = await getExisting(txn.id);
  if (existing || txn.confirmationStatus === 'CONFIRMED') {
    throw new Error(
      `Entry ${txn.id} is already confirmed and cannot be re-signed or overwritten.`
    );
  }

  const deviceKey = await getDeviceKey();
  const record = await buildSignedConfirmationRecord(
    {
      entryId: txn.id,
      borrower: txn.borrowerName,
      amount: txn.amount,
      date: txn.timestamp,
      signatureDataUrl,
    },
    deviceKey
  );
  return saveRecord(record);
}

/**
 * Create, device-sign, and store an offline Customer Confirmation record in IndexedDB.
 * Rejects if the entry already has a confirmation record.
 * @param {{ txn: Record<string, any>, signatureDataUrl: string }} params
 * @returns {Promise<Record<string, any>>}
 */
export function confirmCreditEntry({ txn, signatureDataUrl }) {
  return withEngineLock(() =>
    applyCustomerConfirmationOnce(
      { txn, signatureDataUrl },
      {
        getExisting: (entryId) => getConfirmationByEntryId(entryId),
        getDeviceKey: () => ensureDeviceKeypair(),
        saveRecord: (record) => putCustomerConfirmation(record),
      }
    )
  );
}

/**
 * Explicitly mark a credit entry as Unconfirmed when the operator skips customer signing.
 * Refuses to downgrade an already confirmed entry.
 * @param {string} entryId
 * @returns {Promise<Record<string, any> | null>}
 */
export function skipCreditConfirmation(entryId) {
  return withEngineLock(async () => {
    const existing = await getConfirmationByEntryId(entryId);
    if (existing) {
      throw new Error(`Entry ${entryId} is already confirmed and cannot be marked UNCONFIRMED.`);
    }
    return updateTransactionConfirmationStatus(entryId, 'UNCONFIRMED');
  });
}

/**
 * Build a compact base64-encoded JSON proof containing payload, SHA-256 hash,
 * ECDSA P-256 signature, and device public key JWK.
 *
 * @param {Record<string, any>} txn
 * @returns {string}
 */
export function buildSignedReceiptToken(txn) {
  const proof = {
    v: 1,
    alg: 'ECDSA-P256-SHA256',
    payload: {
      seq: txn.seq,
      id: txn.id,
      merchantId: txn.merchantId,
      borrowerName: txn.borrowerName,
      khataCode: txn.khataCode,
      type: txn.type,
      amount: Number(Number(txn.amount).toFixed(2)),
      rail: txn.rail,
      reference: txn.reference,
      timestamp: txn.timestamp,
      previousHash: txn.previousHash,
    },
    hash: txn.hash,
    signatureB64: txn.signatureB64 || null,
    devicePubKeyJwk: txn.devicePubKeyJwk || null,
  };
  return encodeUtf8Base64(JSON.stringify(proof));
}

/**
 * Parse and offline-verify a pasted signed receipt token (base64 JSON or raw JSON).
 * Checks both canonical SHA-256 payload digest match and ECDSA P-256 signature.
 *
 * @param {string} rawInput
 * @returns {Promise<{ valid: boolean, hashMatch: boolean, sigOk: boolean, reason: string, receipt: Record<string, any> | null }>}
 */
export async function verifySignedReceiptToken(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      hashMatch: false,
      sigOk: false,
      reason: 'EMPTY_TOKEN',
      receipt: null,
    };
  }

  let receipt = null;
  try {
    const jsonText = trimmed.startsWith('{') ? trimmed : decodeUtf8Base64(trimmed);
    receipt = JSON.parse(jsonText);
  } catch {
    return {
      valid: false,
      hashMatch: false,
      sigOk: false,
      reason: 'MALFORMED_TOKEN',
      receipt: null,
    };
  }

  const p = receipt?.payload;
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    !p ||
    typeof p !== 'object' ||
    typeof p.id !== 'string' ||
    typeof p.seq !== 'number' ||
    typeof p.merchantId !== 'string' ||
    typeof p.type !== 'string' ||
    typeof p.amount !== 'number' ||
    !Number.isFinite(p.amount) ||
    typeof p.rail !== 'string' ||
    typeof p.timestamp !== 'string' ||
    typeof p.previousHash !== 'string' ||
    typeof receipt.hash !== 'string'
  ) {
    return {
      valid: false,
      hashMatch: false,
      sigOk: false,
      reason: 'INVALID_SCHEMA',
      receipt: receipt && typeof receipt === 'object' ? receipt : null,
    };
  }

  const expectedHash = await computeEntryHash(
    {
      seq: p.seq,
      id: p.id,
      merchantId: p.merchantId,
      type: p.type,
      amount: p.amount,
      rail: p.rail,
      reference: p.reference,
    },
    p.previousHash,
    p.timestamp
  );

  const hashMatch = expectedHash === receipt.hash;
  const sigOk =
    Boolean(receipt.signatureB64 && receipt.devicePubKeyJwk) &&
    (await verifyHashSignature(receipt.hash, receipt.signatureB64, receipt.devicePubKeyJwk));

  if (!hashMatch) {
    return {
      valid: false,
      hashMatch: false,
      sigOk,
      reason: 'PAYLOAD_HASH_MISMATCH',
      receipt,
    };
  }

  if (!sigOk) {
    return {
      valid: false,
      hashMatch: true,
      sigOk: false,
      reason: 'ECDSA_SIGNATURE_INVALID',
      receipt,
    };
  }

  return {
    valid: true,
    hashMatch: true,
    sigOk: true,
    reason: 'VERIFIED',
    receipt,
  };
}
