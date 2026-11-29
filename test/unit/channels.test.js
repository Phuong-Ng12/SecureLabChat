const test = require('node:test');
const assert = require('node:assert/strict');
const { buildChannels } = require('../../lib/permissions');

const pharmacy = { id: 1, name: 'Pharmacy' };
const emergency = { id: 2, name: 'Emergency' };
const allDepartments = [pharmacy, emergency];

const byRoom = (channels) => Object.fromEntries(channels.map((c) => [c.room, c]));

test('Admin sees every channel and can post in all of them', () => {
    const channels = buildChannels('Admin', null, allDepartments);
    assert.deepEqual(channels.map((c) => c.room), ['#general', '#announcements', '#dept-1', '#dept-2']);
    assert.ok(channels.every((c) => c.canPost));
});

test('Manager sees every department and can post in all of them', () => {
    const channels = buildChannels('Manager', null, allDepartments);
    assert.equal(channels.length, 4);
    assert.ok(channels.every((c) => c.canPost));
});

test('Supervisor sees only their own department and cannot post in #announcements', () => {
    const rooms = byRoom(buildChannels('Supervisor', 1, [pharmacy]));
    assert.deepEqual(Object.keys(rooms), ['#general', '#announcements', '#dept-1']);
    assert.equal(rooms['#general'].canPost, true);
    assert.equal(rooms['#announcements'].canPost, false);
    assert.equal(rooms['#dept-1'].canPost, true);
});

test('Supervisor cannot post in a department that is not theirs', () => {
    const rooms = byRoom(buildChannels('Supervisor', 1, [pharmacy, emergency]));
    assert.equal(rooms['#dept-1'].canPost, true);
    assert.equal(rooms['#dept-2'].canPost, false);
});

test('Staff can read their department but cannot post anywhere', () => {
    const channels = buildChannels('Staff', 2, [emergency]);
    assert.deepEqual(channels.map((c) => c.room), ['#general', '#announcements', '#dept-2']);
    assert.ok(channels.every((c) => c.canPost === false));
});

test('a user with no department only gets the shared channels', () => {
    const channels = buildChannels('Staff', null, []);
    assert.deepEqual(channels.map((c) => c.room), ['#general', '#announcements']);
});

test('department channels are labelled with the department name', () => {
    const rooms = byRoom(buildChannels('Admin', null, allDepartments));
    assert.equal(rooms['#dept-1'].label, '#Pharmacy');
    assert.equal(rooms['#dept-2'].label, '#Emergency');
});

test('an unknown role gets no posting rights', () => {
    const channels = buildChannels('Visitor', null, [pharmacy]);
    assert.ok(channels.every((c) => c.canPost === false));
});