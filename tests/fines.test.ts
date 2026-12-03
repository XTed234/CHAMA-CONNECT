import test from 'node:test';
import assert from 'node:assert/strict';
import { getDueDate, shouldFine } from '../utils/fines';

const base = { dueDay: 15, amountPaid: 0, amountRequired: 5000, alreadyFined: false };

test('due date is the end of the due day in the start month when it has not passed yet', () => {
  const due = getDueDate(new Date(2026, 10, 10, 9, 0), 15); // cycle starts 10 Nov
  assert.equal(due.getMonth(), 10);
  assert.equal(due.getDate(), 15);
  assert.equal(due.getHours(), 23);
});

test('due date moves to next month when the due day already passed at cycle start', () => {
  const due = getDueDate(new Date(2026, 10, 20, 9, 0), 15); // cycle starts 20 Nov
  assert.equal(due.getMonth(), 11);
  assert.equal(due.getDate(), 15);
});

test('due date rolls over into January in December', () => {
  const due = getDueDate(new Date(2026, 11, 20), 15);
  assert.equal(due.getFullYear(), 2027);
  assert.equal(due.getMonth(), 0);
});

test('a due day of 31 falls back to the last day of a shorter month', () => {
  const due = getDueDate(new Date(2027, 1, 1), 31); // February 2027 has 28 days
  assert.equal(due.getMonth(), 1);
  assert.equal(due.getDate(), 28);
});

test('nobody is fined on the due day itself, only after it', () => {
  const cycleStart = new Date(2026, 10, 10);
  assert.equal(shouldFine({ ...base, cycleStart, now: new Date(2026, 10, 15, 23, 0) }), false);
  assert.equal(shouldFine({ ...base, cycleStart, now: new Date(2026, 10, 16, 0, 1) }), true);
});

test('a member who paid in full is never fined', () => {
  const cycleStart = new Date(2026, 10, 10);
  assert.equal(shouldFine({ ...base, cycleStart, now: new Date(2026, 11, 1), amountPaid: 5000 }), false);
});

test('a partial payment still counts as short', () => {
  const cycleStart = new Date(2026, 10, 10);
  assert.equal(shouldFine({ ...base, cycleStart, now: new Date(2026, 11, 1), amountPaid: 2000 }), true);
});

test('a member is fined only once per cycle', () => {
  const cycleStart = new Date(2026, 10, 10);
  assert.equal(shouldFine({ ...base, cycleStart, now: new Date(2026, 11, 1), alreadyFined: true }), false);
});
