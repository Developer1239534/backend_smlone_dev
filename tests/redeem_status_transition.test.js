const test = require('node:test');
const assert = require('node:assert/strict');
const { planRedeemTransition } = require('../src/portal/myby_coin/redeemStatusTransition');

test('ke rejected dari status aktif -> refund', () => {
  for (const prev of ['pending', 'approved', 'completed']) {
    assert.equal(planRedeemTransition(prev, 'rejected').coinAction, 'refund');
  }
});

test('dari rejected ke status aktif -> charge ulang', () => {
  for (const next of ['pending', 'approved', 'completed']) {
    assert.equal(planRedeemTransition('rejected', next).coinAction, 'charge');
  }
});

test('status sama / tanpa status -> tidak ada mutasi koin', () => {
  assert.equal(planRedeemTransition('rejected', 'rejected').coinAction, 'none');
  assert.equal(planRedeemTransition('pending', 'approved').coinAction, 'none');
  assert.equal(planRedeemTransition('rejected', undefined).coinAction, 'none');
  assert.equal(planRedeemTransition('rejected', null).coinAction, 'none');
});

test('scanned_at: set saat completed, reset saat keluar dari completed', () => {
  assert.equal(planRedeemTransition('approved', 'completed').scan, 'set');
  assert.equal(planRedeemTransition('completed', 'approved').scan, 'clear');
  assert.equal(planRedeemTransition('completed', 'rejected').scan, 'clear');
  assert.equal(planRedeemTransition('pending', 'approved').scan, 'keep');
  assert.equal(planRedeemTransition('completed', 'completed').scan, 'keep');
});

test('bolak-balik tidak menghasilkan refund ganda', () => {
  const seq = ['pending', 'rejected', 'approved', 'rejected', 'pending'];
  let net = 0;
  for (let i = 1; i < seq.length; i++) {
    const a = planRedeemTransition(seq[i - 1], seq[i]).coinAction;
    if (a === 'refund') net += 1;
    if (a === 'charge') net -= 1;
  }
  assert.equal(net, 0 + 0); // pending->rejected(+1) ->approved(-1) ->rejected(+1) ->pending(-1)
});
