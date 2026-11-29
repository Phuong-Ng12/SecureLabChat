const test = require('node:test');
const assert = require('node:assert/strict');

test('deliberate failure to prove CI blocks merging', () => {
    assert.equal(1, 2);
});