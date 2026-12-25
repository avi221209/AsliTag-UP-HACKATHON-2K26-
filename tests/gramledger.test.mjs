import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildOfflinePlan,
  detectAnomalies,
  parseNaturalTransaction,
  runAgentGoal,
} from '../agent.js';
import {
  applyCustomerConfirmationOnce,
  buildSignedConfirmationRecord,
  computeEntryHash,
  escapeCsvCell,
  evaluateOfflineUpiPolicy,
  GENESIS_HASH,
  OFFLINE_UPI_POLICY,
  verifyCustomerConfirmation,
} from '../sync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

test('Offline UPI caps: ₹500 passes and ₹501 triggers PER_TXN_CAP', () => {
  const pass500 = evaluateOfflineUpiPolicy([], { amount: 500, rail: 'UPI' }, true);
  assert.equal(pass500.hasBreach, false);
  assert.deepEqual(pass500.breaches, []);

  const fail501 = evaluateOfflineUpiPolicy([], { amount: 501, rail: 'UPI' }, true);
  assert.equal(fail501.hasBreach, true);
  assert.ok(fail501.breaches.includes('PER_TXN_CAP'));
  assert.equal(OFFLINE_UPI_POLICY.PER_TXN_MAX, 500);
});

test('Offline UPI caps: ₹2,000 pending passes and ₹2,001 triggers PENDING_EXPOSURE_CAP', () => {
  const todayIso = new Date().toISOString();
  const pendingSeed = [
    { id: 'TX-0001', rail: 'UPI', amount: 500, syncStatus: 'PENDING_SYNC', timestamp: todayIso },
    { id: 'TX-0002', rail: 'UPI', amount: 500, syncStatus: 'PENDING_SYNC', timestamp: todayIso },
    { id: 'TX-0003', rail: 'UPI', amount: 500, syncStatus: 'PENDING_SYNC', timestamp: todayIso },
  ];

  const pass2000 = evaluateOfflineUpiPolicy(pendingSeed, { amount: 500, rail: 'UPI' }, true);
  assert.equal(pass2000.projectedPending, 2000);
  assert.equal(pass2000.hasBreach, false);

  const pending1501 = [
    ...pendingSeed,
    { id: 'TX-0004', rail: 'UPI', amount: 1, syncStatus: 'PENDING_SYNC', timestamp: todayIso },
  ];
  const fail2001 = evaluateOfflineUpiPolicy(pending1501, { amount: 500, rail: 'UPI' }, true);
  assert.equal(fail2001.projectedPending, 2001);
  assert.equal(fail2001.hasBreach, true);
  assert.deepEqual(fail2001.breaches, ['PENDING_EXPOSURE_CAP']);
});

test('Offline UPI caps: ₹4,000 daily passes and ₹4,001 triggers DAILY_CAP', () => {
  const todayIso = new Date().toISOString();
  const settledToday3500 = [
    {
      id: 'TX-0001',
      rail: 'UPI',
      amount: 3500,
      syncStatus: 'VERIFIED',
      createdOffline: true,
      timestamp: todayIso,
    },
  ];

  const pass4000 = evaluateOfflineUpiPolicy(settledToday3500, { amount: 500, rail: 'UPI' }, true);
  assert.equal(pass4000.projectedDaily, 4000);
  assert.equal(pass4000.hasBreach, false);

  const settledToday3501 = [
    {
      id: 'TX-0001',
      rail: 'UPI',
      amount: 3501,
      syncStatus: 'VERIFIED',
      createdOffline: true,
      timestamp: todayIso,
    },
  ];
  const fail4001 = evaluateOfflineUpiPolicy(settledToday3501, { amount: 500, rail: 'UPI' }, true);
  assert.equal(fail4001.projectedDaily, 4001);
  assert.equal(fail4001.hasBreach, true);
  assert.deepEqual(fail4001.breaches, ['DAILY_CAP']);
});

test('parseNaturalTransaction handles English and Hindi/Hinglish phrases', () => {
  const merchants = [{ name: 'Asha Devi' }, { name: 'Kishan Lal' }, { name: 'Savitri Devi' }];

  const enCredit = parseNaturalTransaction('Asha Devi 1500 upi UTR998811', merchants);
  assert.equal(enCredit.ok, true);
  assert.equal(enCredit.borrowerName, 'Asha Devi');
  assert.equal(enCredit.amount, 1500);
  assert.equal(enCredit.rail, 'UPI');
  assert.equal(enCredit.type, 'CREDIT');
  assert.equal(enCredit.reference, 'UTR998811');

  const hiCashRepay = parseNaturalTransaction('Kishan Lal को ₹650 नकद वापस', merchants);
  assert.equal(hiCashRepay.ok, true);
  assert.equal(hiCashRepay.borrowerName, 'Kishan Lal');
  assert.equal(hiCashRepay.amount, 650);
  assert.equal(hiCashRepay.rail, 'CASH');
  assert.equal(hiCashRepay.type, 'REPAYMENT');

  const hinglishUpi = parseNaturalTransaction('Savitri Devi 750 rupaye upi UTR554433 jama', merchants);
  assert.equal(hinglishUpi.ok, true);
  assert.equal(hinglishUpi.borrowerName, 'Savitri Devi');
  assert.equal(hinglishUpi.amount, 750);
  assert.equal(hinglishUpi.rail, 'UPI');
  assert.equal(hinglishUpi.type, 'REPAYMENT');
  assert.equal(hinglishUpi.reference, 'UTR554433');
});

test('detectAnomalies flags >2.5x merchant mean outliers and ignores VOIDED txns', () => {
  const txns = [
    { id: 'TX-0001', merchantId: 'khata-asha', borrowerName: 'Asha Devi', amount: 500, syncStatus: 'VERIFIED' },
    { id: 'TX-0002', merchantId: 'khata-asha', borrowerName: 'Asha Devi', amount: 500, syncStatus: 'VERIFIED' },
    { id: 'TX-0003', merchantId: 'khata-asha', borrowerName: 'Asha Devi', amount: 500, syncStatus: 'VERIFIED' },
    { id: 'TX-0004', merchantId: 'khata-asha', borrowerName: 'Asha Devi', amount: 500, syncStatus: 'VERIFIED' },
    { id: 'TX-0005', merchantId: 'khata-asha', borrowerName: 'Asha Devi', amount: 4000, syncStatus: 'PENDING_SYNC' },
    { id: 'TX-0006', merchantId: 'khata-asha', borrowerName: 'Asha Devi', amount: 9000, syncStatus: 'VOIDED' },
  ];

  const anomalies = detectAnomalies(txns);
  assert.equal(anomalies.length, 1);
  assert.equal(anomalies[0].txnId, 'TX-0005');
  assert.equal(anomalies[0].amount, 4000);
  assert.ok(anomalies[0].ratio > 2.5);
});

test('buildOfflinePlan and runAgentGoal route Health Check and offline UPI cap queries', async () => {
  const healthPlan = buildOfflinePlan('HEALTH_CHECK');
  assert.deepEqual(
    healthPlan.map((s) => s.tool),
    ['get_sync_status', 'verify_chain', 'find_anomalies', 'check_offline_upi_caps']
  );

  const capPlan = buildOfflinePlan('Check offline UPI cap limit');
  assert.equal(capPlan[0].tool, 'check_offline_upi_caps');

  const ts1 = new Date().toISOString();
  const hash1 = await computeEntryHash(
    {
      seq: 1,
      id: 'TX-0001',
      merchantId: 'khata-asha-devi',
      type: 'CREDIT',
      amount: 800,
      rail: 'UPI',
      reference: 'UTR776655',
    },
    GENESIS_HASH,
    ts1
  );

  const txns = [
    {
      id: 'TX-0001',
      seq: 1,
      merchantId: 'khata-asha-devi',
      borrowerName: 'Asha Devi',
      type: 'CREDIT',
      amount: 800,
      rail: 'UPI',
      reference: 'UTR776655',
      timestamp: ts1,
      previousHash: GENESIS_HASH,
      hash: hash1,
      syncStatus: 'PENDING_SYNC',
    },
  ];
  const queue = [{ id: 'Q-0001', txnId: 'TX-0001', borrowerName: 'Asha Devi', status: 'PENDING_SYNC' }];
  const merchants = [{ id: 'khata-asha-devi', name: 'Asha Devi', outstanding: 800 }];

  const result = await runAgentGoal('HEALTH_CHECK', {
    txns,
    merchants,
    queue,
    lang: 'en',
    isOnline: false,
  });

  assert.equal(result.mode, 'OFFLINE');
  assert.equal(result.steps.length, 4);
  assert.equal(result.steps[3].tool, 'check_offline_upi_caps');
  assert.match(result.steps[3].summary, /exceeds ₹500\/txn cap/);
  assert.ok(result.txChips.some((c) => c.txnId === 'TX-0001'));
});

test('escapeCsvCell neutralizes leading formula characters while keeping numbers numeric', () => {
  assert.equal(escapeCsvCell(1250), '1250');
  assert.equal(escapeCsvCell(-42.5), '-42.5');
  assert.equal(escapeCsvCell(0), '0');

  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+1+1'), "'+1+1");
  assert.equal(escapeCsvCell('-100'), "'-100");
  assert.equal(escapeCsvCell('@CMD'), "'@CMD");
  assert.equal(escapeCsvCell('\tcmd'), "'\tcmd");
  assert.equal(escapeCsvCell('\rcmd'), '"\'\rcmd"');
  assert.equal(escapeCsvCell('=A1,"hi"'), '"\'=A1,""hi"""');
  assert.equal(escapeCsvCell('Asha Devi'), 'Asha Devi');
});

test('Customer Confirmation signs, verifies, and rejects any changed field', async () => {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  const publicKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const deviceKey = { privateKey: keyPair.privateKey, publicKeyJwk };

  const txn = {
    id: 'TX-0010',
    borrowerName: 'Asha Devi',
    amount: 1200,
    timestamp: '2026-12-25T02:00:00.000Z',
  };

  await assert.rejects(
    buildSignedConfirmationRecord(
      {
        entryId: txn.id,
        borrower: txn.borrowerName,
        amount: txn.amount,
        date: txn.timestamp,
        signatureDataUrl: '   ',
      },
      deviceKey
    ),
    /Non-empty/
  );

  const conf = await buildSignedConfirmationRecord(
    {
      entryId: txn.id,
      borrower: txn.borrowerName,
      amount: txn.amount,
      date: txn.timestamp,
      signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=',
    },
    deviceKey
  );

  const ok = await verifyCustomerConfirmation(conf, txn);
  assert.equal(ok.valid, true);
  assert.equal(ok.reason, 'CONFIRMED');

  // Mutating any bound field must fail verification
  assert.equal((await verifyCustomerConfirmation({ ...conf, amount: 1201 }, txn)).valid, false);
  assert.equal((await verifyCustomerConfirmation(conf, { ...txn, amount: 1201 })).valid, false);
  assert.equal((await verifyCustomerConfirmation({ ...conf, borrower: 'Other Name' }, txn)).valid, false);
  assert.equal((await verifyCustomerConfirmation({ ...conf, date: '2026-12-26T00:00:00.000Z' }, txn)).valid, false);
  assert.equal((await verifyCustomerConfirmation({ ...conf, entryId: 'TX-9999' }, txn)).valid, false);
  assert.equal(
    (await verifyCustomerConfirmation({ ...conf, signatureDataUrl: 'data:image/png;base64,AAAA' }, txn)).valid,
    false
  );
  const forgedSig = `${conf.deviceSignatureB64.slice(0, -2)}AA`;
  assert.equal(
    (await verifyCustomerConfirmation({ ...conf, deviceSignatureB64: forgedSig }, txn)).valid,
    false
  );
});

test('Already confirmed credit entry cannot be re-signed or overwritten', async () => {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  const publicKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const deviceKey = { privateKey: keyPair.privateKey, publicKeyJwk };

  const store = new Map();
  const txn = {
    id: 'TX-0011',
    borrowerName: 'Savitri Devi',
    amount: 950,
    timestamp: '2026-12-25T03:00:00.000Z',
    confirmationStatus: 'UNCONFIRMED',
  };

  const firstSig = 'data:image/png;base64,FIRSTSIGNATUREDATA';
  const saved = await applyCustomerConfirmationOnce(
    { txn, signatureDataUrl: firstSig },
    {
      getExisting: async (id) => store.get(id),
      getDeviceKey: async () => deviceKey,
      saveRecord: async (rec) => {
        if (store.has(rec.entryId)) throw new Error('Duplicate');
        store.set(rec.entryId, rec);
        return rec;
      },
    }
  );
  assert.equal(saved.status, 'CONFIRMED');

  // Re-signing / overwriting must reject and preserve original confirmation untouched
  await assert.rejects(
    applyCustomerConfirmationOnce(
      { txn, signatureDataUrl: 'data:image/png;base64,SECONDSIGNATUREDATA' },
      {
        getExisting: async (id) => store.get(id),
        getDeviceKey: async () => deviceKey,
        saveRecord: async (rec) => {
          store.set(rec.entryId, rec);
          return rec;
        },
      }
    ),
    /already confirmed/
  );
  assert.equal(store.get('TX-0011').signatureDataUrl, firstSig);

  // Even without a lookup hit, txn.confirmationStatus === 'CONFIRMED' rejects re-signing
  await assert.rejects(
    applyCustomerConfirmationOnce(
      { txn: { ...txn, confirmationStatus: 'CONFIRMED' }, signatureDataUrl: 'data:image/png;base64,THIRD' },
      {
        getExisting: async () => null,
        getDeviceKey: async () => deviceKey,
        saveRecord: async (rec) => rec,
      }
    ),
    /already confirmed/
  );
});

test('manifest.webmanifest and sw.js CORE_ASSETS match on disk', () => {
  const manifestPath = path.join(ROOT_DIR, 'manifest.webmanifest');
  const swPath = path.join(ROOT_DIR, 'sw.js');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.name, 'GramLedger');
  assert.equal(manifest.short_name, 'GramLedger');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.display, 'standalone');

  const swSource = fs.readFileSync(swPath, 'utf8');
  const cacheMatch = swSource.match(/const CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(cacheMatch && cacheMatch[1].startsWith('gramledger-cache-'));

  const assetsMatch = swSource.match(/const CORE_ASSETS\s*=\s*(\[[\s\S]*?\]);/);
  assert.ok(assetsMatch, 'CORE_ASSETS array must exist in sw.js');
  const coreAssets = eval(assetsMatch[1]);
  assert.ok(coreAssets.length >= 7);

  for (const relPath of coreAssets) {
    const resolved = relPath === './' ? path.join(ROOT_DIR, 'index.html') : path.join(ROOT_DIR, relPath);
    assert.equal(fs.existsSync(resolved), true, `Missing CORE_ASSETS file: ${relPath}`);
  }
});
