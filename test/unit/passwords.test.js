const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { hashPassword, verifyPassword, isLegacyHash, hashToken } = require('../../lib/passwords');

test('hashPassword stores "salt:hash" in hex', () => {
    assert.match(hashPassword('diamond539'), /^[0-9a-f]{32}:[0-9a-f]{128}$/);
});

test('the same password gets a different stored value each time (random salt)', () => {
    assert.notEqual(hashPassword('diamond539'), hashPassword('diamond539'));
});

test('verifyPassword accepts the right password', () => {
    assert.equal(verifyPassword('diamond539', hashPassword('diamond539')), true);
});

test('verifyPassword rejects a wrong password', () => {
    assert.equal(verifyPassword('diamond540', hashPassword('diamond539')), false);
    assert.equal(verifyPassword('', hashPassword('diamond539')), false);
});

test('a salted hash is not mistaken for a legacy hash', () => {
    assert.equal(isLegacyHash(hashPassword('diamond539')), false);
});

test('an old unsalted SHA-256 hash is detected and still verifies', () => {
    const legacy = crypto.createHash('sha256').update('diamond539').digest('hex');
    assert.equal(isLegacyHash(legacy), true);
    assert.equal(verifyPassword('diamond539', legacy), true);
    assert.equal(verifyPassword('wrong-password', legacy), false);
});

test('verifyPassword returns false for broken stored values instead of throwing', () => {
    assert.equal(verifyPassword('x', ''), false);
    assert.equal(verifyPassword('x', 'not-a-hash'), false);
    assert.equal(verifyPassword('x', 'abcd:'), false);
    assert.equal(verifyPassword('x', null), false);
});

test('verifyPassword returns false when the password is not a string', () => {
    assert.equal(verifyPassword(undefined, hashPassword('x')), false);
    assert.equal(verifyPassword(12345678, hashPassword('12345678')), false);
});

test('hashToken is a repeatable SHA-256 hex string', () => {
    assert.match(hashToken('abc'), /^[0-9a-f]{64}$/);
    assert.equal(hashToken('abc'), hashToken('abc'));
    assert.notEqual(hashToken('abc'), hashToken('abd'));
});