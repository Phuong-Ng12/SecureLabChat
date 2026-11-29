const test = require('node:test');
const assert = require('node:assert/strict');
const { RETENTION_HOURS, retentionCutoff } = require('../../lib/retention');

const HOUR = 60 * 60 * 1000;
const now = Date.parse('2026-11-20T12:00:00.000Z');

test('messages are kept for 72 hours', () => {
    assert.equal(RETENTION_HOURS, 72);
});

test('the cutoff is exactly 72 hours before now', () => {
    assert.equal(retentionCutoff(now), '2026-11-17T12:00:00.000Z');
});

test('a message just inside 72 hours is kept, one just outside is expired', () => {
    const cutoff = retentionCutoff(now);
    const inside = new Date(now - 71 * HOUR - 59 * 60 * 1000).toISOString();
    const outside = new Date(now - 72 * HOUR - 60 * 1000).toISOString();
    // the database compares these as text, so compare them as text here too
    assert.ok(inside >= cutoff, 'message from 71h59m ago should be kept');
    assert.ok(outside < cutoff, 'message from 72h01m ago should be deleted');
});

test('the cutoff moves forward as time passes', () => {
    assert.ok(retentionCutoff(now + HOUR) > retentionCutoff(now));
});

test('the number of hours can be changed', () => {
    assert.equal(retentionCutoff(now, 24), '2026-11-19T12:00:00.000Z');
});

test('with no arguments the cutoff is about 72 hours before the current time', () => {
    const diff = Date.now() - Date.parse(retentionCutoff());
    assert.ok(Math.abs(diff - 72 * HOUR) < 5000);
});