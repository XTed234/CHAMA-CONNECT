import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSettlement, describeSettlement } from '../utils/settlement';

test('group owes the member when they have paid in more than they received', () => {
  const s = computeSettlement({ totalContributed: 24000, payoutsReceived: 16000, outstandingFine: 500 });
  assert.equal(s.net, 7500);
  assert.equal(s.amount, 7500);
  assert.equal(s.direction, 'group_owes_member');
});

test('member owes the group when they already received more than they paid in', () => {
  const s = computeSettlement({ totalContributed: 10000, payoutsReceived: 30000, outstandingFine: 0 });
  assert.equal(s.net, -20000);
  assert.equal(s.amount, 20000);
  assert.equal(s.direction, 'member_owes_group');
});

test('nothing is owed when the numbers cancel out exactly', () => {
  const s = computeSettlement({ totalContributed: 5000, payoutsReceived: 4500, outstandingFine: 500 });
  assert.equal(s.net, 0);
  assert.equal(s.direction, 'settled');
});

test('unpaid fines reduce what the member is refunded', () => {
  const withFine = computeSettlement({ totalContributed: 5000, payoutsReceived: 0, outstandingFine: 200 });
  const withoutFine = computeSettlement({ totalContributed: 5000, payoutsReceived: 0, outstandingFine: 0 });
  assert.equal(withoutFine.net - withFine.net, 200);
});

test('negative, missing or NaN inputs are treated as zero', () => {
  const s = computeSettlement({ totalContributed: -50, payoutsReceived: NaN, outstandingFine: undefined as unknown as number });
  assert.equal(s.net, 0);
  assert.equal(s.direction, 'settled');
});

test('description says who pays whom, with formatted amounts', () => {
  const s = computeSettlement({ totalContributed: 24000, payoutsReceived: 16000, outstandingFine: 500 });
  assert.match(describeSettlement(s), /the group pays you KES 7,500/);
  assert.match(describeSettlement(s, { viewer: 'chairperson', name: 'David' }), /David: the group pays KES 7,500/);
  const owes = computeSettlement({ totalContributed: 10000, payoutsReceived: 30000, outstandingFine: 0 });
  assert.match(describeSettlement(owes), /you owe the group KES 20,000/);
});
