const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoginLimiter } = require('../../lib/loginLimiter');

const MINUTE = 60 * 1000;

// a fake clock so the tests do not have to wait five real minutes
function setup() {
    const clock = { time: Date.parse('2026-11-20T12:00:00.000Z') };
    const limiter = createLoginLimiter({ maxFailures: 5, lockMs: 5 * MINUTE, now: () => clock.time });
    const fail = (name, times) => { for (let i = 0; i < times; i++) limiter.recordFailure(name); };
    return { clock, limiter, fail };
}

test('a username is not locked before the limit', () => {
    const { limiter, fail } = setup();
    fail('staff', 4);
    assert.equal(limiter.isLocked('staff'), false);
});

test('the 5th failed login locks the username', () => {
    const { limiter, fail } = setup();
    fail('staff', 5);
    assert.equal(limiter.isLocked('staff'), true);
});

test('the lock ends after 5 minutes and the count starts again', () => {
    const { clock, limiter, fail } = setup();
    fail('staff', 5);
    clock.time += 5 * MINUTE - 1;
    assert.equal(limiter.isLocked('staff'), true);
    clock.time += 2;
    assert.equal(limiter.isLocked('staff'), false);
    fail('staff', 4);
    assert.equal(limiter.isLocked('staff'), false, 'old failures must not count again');
});

test('a successful login (reset) clears the failures', () => {
    const { limiter, fail } = setup();
    fail('staff', 4);
    limiter.reset('staff');
    fail('staff', 4);
    assert.equal(limiter.isLocked('staff'), false);
});

test('locking one username does not lock another', () => {
    const { limiter, fail } = setup();
    fail('staff', 5);
    assert.equal(limiter.isLocked('manager'), false);
});

test('capital letters and spaces do not give extra attempts', () => {
    const { limiter, fail } = setup();
    fail('Staff', 2);
    fail(' STAFF ', 2);
    fail('staff', 1);
    assert.equal(limiter.isLocked('sTaFf'), true);
});

test('failures from long ago do not add up with new ones', () => {
    const { clock, limiter, fail } = setup();
    fail('staff', 4);
    clock.time += 6 * MINUTE;
    fail('staff', 1);
    assert.equal(limiter.isLocked('staff'), false);
});

test('reset also lifts an active lock', () => {
    const { limiter, fail } = setup();
    fail('staff', 5);
    limiter.reset('staff');
    assert.equal(limiter.isLocked('staff'), false);
});