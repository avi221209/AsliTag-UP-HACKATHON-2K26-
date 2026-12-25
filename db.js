/**
 * GramLedger — IndexedDB Persistence Engine
 *
 * Object Stores:
 *  - `merchants`:    Borrower / rural khata accounts with live outstanding balances.
 *  - `ledger_txns`:  Append-only, SHA-256 hash-chained & ECDSA P-256 signed records.
 *  - `sync_queue`:     Outbound offline queue & detected conflicts awaiting resolution.
 *  - `device_keys`:    Persistent non-extractable ECDSA P-256 device signing keypair.
 *  - `confirmations`:  Device-signed offline customer confirmation proofs for credit entries.
 */

export const DB_NAME = 'gramledger-v1';
export const DB_VERSION = 3;

export const STORES = {
  MERCHANTS: 'merchants',
  LEDGER_TXNS: 'ledger_txns',
  SYNC_QUEUE: 'sync_queue',
  DEVICE_KEYS: 'device_keys',
  CONFIRMATIONS: 'confirmations',
};

let dbPromise = null;

/**
 * Promisify a single IDBRequest.
 * @template T
 * @param {IDBRequest<T>} request
 * @returns {Promise<T>}
 */
function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

/**
 * Promisify an IDBTransaction completion.
 * @param {IDBTransaction} tx
 * @returns {Promise<void>}
 */
function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Open and upgrade the GramLedger IndexedDB database.
 * @returns {Promise<IDBDatabase>}
 */
export function openLedgerDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.MERCHANTS)) {
        const merchantStore = db.createObjectStore(STORES.MERCHANTS, { keyPath: 'id' });
        merchantStore.createIndex('name', 'name', { unique: false });
        merchantStore.createIndex('khataCode', 'khataCode', { unique: true });
      }

      if (!db.objectStoreNames.contains(STORES.LEDGER_TXNS)) {
        const txnStore = db.createObjectStore(STORES.LEDGER_TXNS, { keyPath: 'id' });
        txnStore.createIndex('seq', 'seq', { unique: true });
        txnStore.createIndex('merchantId', 'merchantId', { unique: false });
        txnStore.createIndex('syncStatus', 'syncStatus', { unique: false });
        txnStore.createIndex('reference', 'reference', { unique: false });
        txnStore.createIndex('hash', 'hash', { unique: true });
      }

      if (!db.objectStoreNames.contains(STORES.SYNC_QUEUE)) {
        const queueStore = db.createObjectStore(STORES.SYNC_QUEUE, { keyPath: 'id' });
        queueStore.createIndex('status', 'status', { unique: false });
        queueStore.createIndex('txnId', 'txnId', { unique: true });
        queueStore.createIndex('seq', 'seq', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.DEVICE_KEYS)) {
        db.createObjectStore(STORES.DEVICE_KEYS, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(STORES.CONFIRMATIONS)) {
        const confirmStore = db.createObjectStore(STORES.CONFIRMATIONS, { keyPath: 'id' });
        confirmStore.createIndex('entryId', 'entryId', { unique: true });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

/**
 * Normalize a borrower name into a deterministic merchant ID slug.
 * @param {string} name
 * @returns {string}
 */
export function normalizeMerchantId(name) {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `khata-${slug || 'unknown'}`;
}

/**
 * Generate a deterministic-looking KH code from merchant count.
 * @param {number} index
 * @returns {string}
 */
function formatKhataCode(index) {
  return `KH-${String(101 + index).padStart(3, '0')}`;
}

/**
 * Retrieve all records from an object store.
 * @param {string} storeName
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function getAllFromStore(storeName) {
  const db = await openLedgerDB();
  const tx = db.transaction(storeName, 'readonly');
  const store = tx.objectStore(storeName);
  const [results] = await Promise.all([reqToPromise(store.getAll()), txDone(tx)]);
  return results;
}

/**
 * Retrieve all ledger transactions sorted by ascending `seq`.
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function listLedgerEntries() {
  const txns = await getAllFromStore(STORES.LEDGER_TXNS);
  return txns.sort((a, b) => a.seq - b.seq);
}

/**
 * Retrieve all merchants sorted by outstanding balance descending.
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function listMerchants() {
  const merchants = await getAllFromStore(STORES.MERCHANTS);
  return merchants.sort((a, b) => b.outstanding - a.outstanding);
}

/**
 * Retrieve all items in `sync_queue` sorted by `seq` ascending.
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function listSyncQueue() {
  const items = await getAllFromStore(STORES.SYNC_QUEUE);
  return items.sort((a, b) => a.seq - b.seq);
}

/**
 * Retrieve a persisted device keypair record from `device_keys`.
 * @param {string} [keyId]
 * @returns {Promise<Record<string, any> | undefined>}
 */
export async function getDeviceKeyRecord(keyId = 'primary') {
  const db = await openLedgerDB();
  const tx = db.transaction(STORES.DEVICE_KEYS, 'readonly');
  const store = tx.objectStore(STORES.DEVICE_KEYS);
  const [record] = await Promise.all([reqToPromise(store.get(keyId)), txDone(tx)]);
  return record;
}

/**
 * Persist a device keypair record in `device_keys`.
 * @param {Record<string, any>} record
 * @returns {Promise<void>}
 */
export async function putDeviceKeyRecord(record) {
  const db = await openLedgerDB();
  const tx = db.transaction(STORES.DEVICE_KEYS, 'readwrite');
  const store = tx.objectStore(STORES.DEVICE_KEYS);
  await Promise.all([reqToPromise(store.put(record)), txDone(tx)]);
}

/**
 * Retrieve all persisted customer confirmation records.
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function listConfirmations() {
  return getAllFromStore(STORES.CONFIRMATIONS);
}

/**
 * Retrieve a customer confirmation record by ledger entry ID.
 * @param {string} entryId
 * @returns {Promise<Record<string, any> | undefined>}
 */
export async function getConfirmationByEntryId(entryId) {
  const db = await openLedgerDB();
  const tx = db.transaction(STORES.CONFIRMATIONS, 'readonly');
  const store = tx.objectStore(STORES.CONFIRMATIONS);
  const [record] = await Promise.all([reqToPromise(store.index('entryId').get(entryId)), txDone(tx)]);
  return record;
}

/**
 * Persist a device-signed customer confirmation record and mark the
 * corresponding ledger transaction `confirmationStatus = 'CONFIRMED'`.
 *
 * @param {Record<string, any>} confirmationRecord
 * @returns {Promise<Record<string, any>>}
 */
export async function putCustomerConfirmation(confirmationRecord) {
  const db = await openLedgerDB();
  const tx = db.transaction([STORES.CONFIRMATIONS, STORES.LEDGER_TXNS], 'readwrite');
  const confirmStore = tx.objectStore(STORES.CONFIRMATIONS);
  const txnStore = tx.objectStore(STORES.LEDGER_TXNS);

  const existingByEntry = await reqToPromise(confirmStore.index('entryId').get(confirmationRecord.entryId));
  const existingTxn = await reqToPromise(txnStore.get(confirmationRecord.entryId));
  if (existingByEntry || existingTxn?.confirmationStatus === 'CONFIRMED') {
    throw new Error(
      `Entry ${confirmationRecord.entryId} is already confirmed and cannot be re-signed or overwritten.`
    );
  }

  await reqToPromise(confirmStore.add(confirmationRecord));

  if (existingTxn) {
    await reqToPromise(
      txnStore.put({
        ...existingTxn,
        confirmationStatus: 'CONFIRMED',
        confirmationHash: confirmationRecord.confirmationHash,
      })
    );
  }

  await txDone(tx);
  return confirmationRecord;
}

/**
 * Explicitly mark a ledger transaction's confirmation status (e.g., `'UNCONFIRMED'`).
 * Refuses to downgrade or overwrite an already-confirmed entry.
 *
 * @param {string} entryId
 * @param {'CONFIRMED'|'UNCONFIRMED'} status
 * @returns {Promise<Record<string, any> | null>}
 */
export async function updateTransactionConfirmationStatus(entryId, status) {
  const db = await openLedgerDB();
  const tx = db.transaction([STORES.LEDGER_TXNS, STORES.CONFIRMATIONS], 'readwrite');
  const txnStore = tx.objectStore(STORES.LEDGER_TXNS);
  const confirmStore = tx.objectStore(STORES.CONFIRMATIONS);

  const existing = await reqToPromise(txnStore.get(entryId));
  if (!existing) {
    await txDone(tx);
    return null;
  }

  const existingConf = await reqToPromise(confirmStore.index('entryId').get(entryId));
  if (status === 'UNCONFIRMED' && (existingConf || existing.confirmationStatus === 'CONFIRMED')) {
    throw new Error(`Entry ${entryId} is already confirmed and cannot be marked UNCONFIRMED.`);
  }

  const updated = { ...existing, confirmationStatus: status };
  await reqToPromise(txnStore.put(updated));
  await txDone(tx);
  return updated;
}

/**
 * Recompute merchant balance fields from all non-voided transactions.
 * @param {Record<string, any>} merchant
 * @param {Array<Record<string, any>>} merchantTxns
 * @returns {Record<string, any>}
 */
function recomputeMerchantRecord(merchant, merchantTxns) {
  let totalCredit = 0;
  let totalRepaid = 0;
  let lastTxnHash = merchant.lastTxnHash || '';

  for (const txn of merchantTxns) {
    if (txn.syncStatus === 'VOIDED') continue;
    if (txn.type === 'CREDIT') {
      totalCredit += Number(txn.amount);
    } else if (txn.type === 'REPAYMENT') {
      totalRepaid += Number(txn.amount);
    }
    lastTxnHash = txn.hash;
  }

  return {
    ...merchant,
    totalCredit: Number(totalCredit.toFixed(2)),
    totalRepaid: Number(totalRepaid.toFixed(2)),
    outstanding: Number((totalCredit - totalRepaid).toFixed(2)),
    lastTxnHash,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Atomically persist a chained transaction, update/create its merchant khata,
 * and optionally enqueue it in `sync_queue`.
 *
 * @param {Object} params
 * @param {string} params.borrowerName
 * @param {'CREDIT'|'REPAYMENT'} params.type
 * @param {number} params.amount
 * @param {'CASH'|'UPI'} params.rail
 * @param {string} params.reference
 * @param {string} params.timestamp
 * @param {number} params.seq
 * @param {string} params.id
 * @param {string} params.previousHash
 * @param {string} params.hash
 * @param {'PENDING_SYNC'|'VERIFIED'|'CONFLICT'} params.syncStatus
 * @param {string} [params.originNode]
 * @param {string} [params.idempotencyKey]
 * @param {Record<string, any> | null} [params.devicePubKeyJwk]
 * @param {string | null} [params.signatureB64]
 * @param {boolean} [params.createdOffline]
 * @param {string | null} [params.policyTag]
 * @param {boolean} [params.enqueueSync]
 * @param {string} [params.conflictReason]
 * @returns {Promise<{ txn: Record<string, any>, merchant: Record<string, any>, queueItem: Record<string, any> | null }>}
 */
export async function commitLedgerTransaction(params) {
  const db = await openLedgerDB();
  const tx = db.transaction(
    [STORES.MERCHANTS, STORES.LEDGER_TXNS, STORES.SYNC_QUEUE],
    'readwrite'
  );

  const merchantStore = tx.objectStore(STORES.MERCHANTS);
  const txnStore = tx.objectStore(STORES.LEDGER_TXNS);
  const queueStore = tx.objectStore(STORES.SYNC_QUEUE);

  const merchantId = normalizeMerchantId(params.borrowerName);
  const existingMerchant = await reqToPromise(merchantStore.get(merchantId));
  const allMerchants = existingMerchant ? [] : await reqToPromise(merchantStore.getAll());

  const merchant = existingMerchant || {
    id: merchantId,
    name: params.borrowerName.trim(),
    khataCode: formatKhataCode(allMerchants.length),
    totalCredit: 0,
    totalRepaid: 0,
    outstanding: 0,
    lastTxnHash: '',
    createdAt: params.timestamp,
    updatedAt: params.timestamp,
  };

  const txnRecord = {
    id: params.id,
    seq: params.seq,
    merchantId: merchant.id,
    borrowerName: merchant.name,
    khataCode: merchant.khataCode,
    type: params.type,
    amount: Number(Number(params.amount).toFixed(2)),
    rail: params.rail,
    reference: (params.reference || '').trim() || `VCH-${String(params.seq).padStart(3, '0')}`,
    timestamp: params.timestamp,
    previousHash: params.previousHash,
    hash: params.hash,
    shortHash: params.hash.slice(0, 8),
    idempotencyKey: params.idempotencyKey || globalThis.crypto?.randomUUID?.() || `idem-${params.id}-${params.seq}`,
    devicePubKeyJwk: params.devicePubKeyJwk || null,
    signatureB64: params.signatureB64 || null,
    createdOffline: Boolean(params.createdOffline),
    policyTag: params.policyTag || null,
    confirmationStatus: params.confirmationStatus || (params.type === 'CREDIT' ? 'UNCONFIRMED' : null),
    syncStatus: params.syncStatus,
    originNode: params.originNode || 'UP-BLK-04',
    conflictReason: params.conflictReason || null,
    syncedAt: params.syncStatus === 'VERIFIED' ? params.timestamp : null,
  };

  await reqToPromise(txnStore.add(txnRecord));

  const merchantIndex = txnStore.index('merchantId');
  const merchantTxns = await reqToPromise(merchantIndex.getAll(merchant.id));
  merchantTxns.sort((a, b) => a.seq - b.seq);
  const updatedMerchant = recomputeMerchantRecord(merchant, merchantTxns);
  await reqToPromise(merchantStore.put(updatedMerchant));

  let queueItem = null;
  if (params.enqueueSync) {
    queueItem = {
      id: `Q-${String(params.seq).padStart(4, '0')}`,
      txnId: txnRecord.id,
      seq: txnRecord.seq,
      merchantId: merchant.id,
      borrowerName: merchant.name,
      reference: txnRecord.reference,
      shortHash: txnRecord.shortHash,
      idempotencyKey: txnRecord.idempotencyKey,
      amount: txnRecord.amount,
      type: txnRecord.type,
      rail: txnRecord.rail,
      policyTag: txnRecord.policyTag,
      status: params.syncStatus,
      conflictReason: params.conflictReason || null,
      createdAt: params.timestamp,
      attempts: 0,
    };
    await reqToPromise(queueStore.put(queueItem));
  }

  await txDone(tx);
  return { txn: txnRecord, merchant: updatedMerchant, queueItem };
}

/**
 * Update a queue item and its corresponding ledger transaction atomically,
 * removing resolved items from `sync_queue` when committed as VERIFIED or VOIDED.
 *
 * @param {string} queueId
 * @param {{ syncStatus: 'VERIFIED'|'CONFLICT'|'VOIDED', conflictReason?: string | null, syncedAt?: string | null, removeFromQueue?: boolean }} update
 * @returns {Promise<void>}
 */
export async function updateQueueAndTransaction(queueId, update) {
  const db = await openLedgerDB();
  const tx = db.transaction(
    [STORES.MERCHANTS, STORES.LEDGER_TXNS, STORES.SYNC_QUEUE],
    'readwrite'
  );

  const merchantStore = tx.objectStore(STORES.MERCHANTS);
  const txnStore = tx.objectStore(STORES.LEDGER_TXNS);
  const queueStore = tx.objectStore(STORES.SYNC_QUEUE);

  const queueItem = await reqToPromise(queueStore.get(queueId));
  if (!queueItem) {
    await txDone(tx);
    return;
  }

  const txn = await reqToPromise(txnStore.get(queueItem.txnId));
  if (txn) {
    const nextTxn = {
      ...txn,
      syncStatus: update.syncStatus,
      conflictReason: update.conflictReason !== undefined ? update.conflictReason : txn.conflictReason,
      syncedAt: update.syncedAt !== undefined ? update.syncedAt : txn.syncedAt,
    };
    await reqToPromise(txnStore.put(nextTxn));

    const merchant = await reqToPromise(merchantStore.get(txn.merchantId));
    if (merchant) {
      const merchantTxns = await reqToPromise(txnStore.index('merchantId').getAll(txn.merchantId));
      merchantTxns.sort((a, b) => a.seq - b.seq);
      await reqToPromise(merchantStore.put(recomputeMerchantRecord(merchant, merchantTxns)));
    }
  }

  if (update.removeFromQueue) {
    await reqToPromise(queueStore.delete(queueId));
  } else {
    await reqToPromise(
      queueStore.put({
        ...queueItem,
        status: update.syncStatus,
        conflictReason: update.conflictReason !== undefined ? update.conflictReason : queueItem.conflictReason,
        attempts: (queueItem.attempts || 0) + 1,
        lastAttemptAt: new Date().toISOString(),
      })
    );
  }

  await txDone(tx);
}

/**
 * Mutate a transaction's stored `amount` in IndexedDB without recomputing its hash
 * (or restore it back) for live tamper-detection demonstrations.
 *
 * @param {string} txnId
 * @param {number} nextAmount
 * @param {number | null} backupOriginalAmount - Pass original amount when tampering, or null when restoring.
 * @returns {Promise<Record<string, any> | null>}
 */
export async function setTransactionTamperAmount(txnId, nextAmount, backupOriginalAmount) {
  const db = await openLedgerDB();
  const tx = db.transaction(STORES.LEDGER_TXNS, 'readwrite');
  const txnStore = tx.objectStore(STORES.LEDGER_TXNS);

  const existing = await reqToPromise(txnStore.get(txnId));
  if (!existing) {
    await txDone(tx);
    return null;
  }

  const updated = { ...existing, amount: Number(Number(nextAmount).toFixed(2)) };
  if (backupOriginalAmount !== null) {
    updated._tamperOriginalAmount = Number(Number(backupOriginalAmount).toFixed(2));
  } else {
    delete updated._tamperOriginalAmount;
  }

  await reqToPromise(txnStore.put(updated));
  await txDone(tx);
  return updated;
}

/**
 * Tag a transaction and its queue entry with an offline policy directive
 * (e.g., `QUEUE_FOR_ONLINE_UPI`) without modifying hashed payload fields.
 *
 * @param {string} txnId
 * @param {string | null} policyTag
 * @returns {Promise<Record<string, any> | null>}
 */
export async function updateTransactionPolicyTag(txnId, policyTag) {
  const db = await openLedgerDB();
  const tx = db.transaction([STORES.LEDGER_TXNS, STORES.SYNC_QUEUE], 'readwrite');
  const txnStore = tx.objectStore(STORES.LEDGER_TXNS);
  const queueStore = tx.objectStore(STORES.SYNC_QUEUE);

  const existing = await reqToPromise(txnStore.get(txnId));
  if (!existing) {
    await txDone(tx);
    return null;
  }

  const updated = { ...existing, policyTag: policyTag || null };
  await reqToPromise(txnStore.put(updated));

  const qItem = await reqToPromise(queueStore.index('txnId').get(txnId));
  if (qItem) {
    await reqToPromise(queueStore.put({ ...qItem, policyTag: policyTag || null }));
  }

  await txDone(tx);
  return updated;
}

/**
 * Atomically replace all three IndexedDB object stores from a validated export snapshot,
 * rebuilding `sync_queue` entries for any non-verified/non-voided transactions.
 *
 * @param {Array<Record<string, any>>} merchants
 * @param {Array<Record<string, any>>} txns
 * @returns {Promise<void>}
 */
export async function replaceLedgerSnapshot(merchants, txns, confirmations = []) {
  const db = await openLedgerDB();
  const tx = db.transaction(
    [STORES.MERCHANTS, STORES.LEDGER_TXNS, STORES.SYNC_QUEUE, STORES.CONFIRMATIONS],
    'readwrite'
  );

  const merchantStore = tx.objectStore(STORES.MERCHANTS);
  const txnStore = tx.objectStore(STORES.LEDGER_TXNS);
  const queueStore = tx.objectStore(STORES.SYNC_QUEUE);
  const confirmStore = tx.objectStore(STORES.CONFIRMATIONS);

  await Promise.all([
    reqToPromise(merchantStore.clear()),
    reqToPromise(txnStore.clear()),
    reqToPromise(queueStore.clear()),
    reqToPromise(confirmStore.clear()),
  ]);

  const txnsByMerchant = new Map();
  const sortedTxns = [...txns].sort((a, b) => a.seq - b.seq);

  for (const txn of sortedTxns) {
    const cleanTxn = { ...txn };
    delete cleanTxn._tamperOriginalAmount;
    await reqToPromise(txnStore.put(cleanTxn));

    if (!txnsByMerchant.has(cleanTxn.merchantId)) {
      txnsByMerchant.set(cleanTxn.merchantId, []);
    }
    txnsByMerchant.get(cleanTxn.merchantId).push(cleanTxn);

    if (cleanTxn.syncStatus === 'PENDING_SYNC' || cleanTxn.syncStatus === 'CONFLICT') {
      await reqToPromise(
        queueStore.put({
          id: `Q-${String(cleanTxn.seq).padStart(4, '0')}`,
          txnId: cleanTxn.id,
          seq: cleanTxn.seq,
          merchantId: cleanTxn.merchantId,
          borrowerName: cleanTxn.borrowerName,
          reference: cleanTxn.reference,
          shortHash: cleanTxn.shortHash || String(cleanTxn.hash).slice(0, 8),
          amount: Number(cleanTxn.amount),
          type: cleanTxn.type,
          rail: cleanTxn.rail,
          status: cleanTxn.syncStatus,
          conflictReason: cleanTxn.conflictReason || null,
          createdAt: cleanTxn.timestamp,
          attempts: 0,
        })
      );
    }
  }

  for (const merchant of merchants) {
    const mTxns = txnsByMerchant.get(merchant.id) || [];
    await reqToPromise(merchantStore.put(recomputeMerchantRecord(merchant, mTxns)));
  }

  for (const conf of confirmations) {
    if (conf && typeof conf.entryId === 'string') {
      await reqToPromise(confirmStore.put(conf));
    }
  }

  await txDone(tx);
}

/**
 * Atomically clear all ledger object stores (preserving `device_keys`) for clean demo resets.
 * @returns {Promise<void>}
 */
export async function clearAllStores() {
  const db = await openLedgerDB();
  const tx = db.transaction(
    [STORES.MERCHANTS, STORES.LEDGER_TXNS, STORES.SYNC_QUEUE, STORES.CONFIRMATIONS],
    'readwrite'
  );

  await Promise.all([
    reqToPromise(tx.objectStore(STORES.MERCHANTS).clear()),
    reqToPromise(tx.objectStore(STORES.LEDGER_TXNS).clear()),
    reqToPromise(tx.objectStore(STORES.SYNC_QUEUE).clear()),
    reqToPromise(tx.objectStore(STORES.CONFIRMATIONS).clear()),
  ]);

  await txDone(tx);
}
