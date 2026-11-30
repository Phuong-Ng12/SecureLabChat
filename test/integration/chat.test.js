// Integration tests: real Socket.IO events against a throwaway database.
process.env.DB_PATH = ':memory:';
// force plain http even if a certs/ folder exists on this computer
process.env.TLS_CERT = '/nonexistent/server.crt';
process.env.TLS_KEY = '/nonexistent/server.key';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io: connect } = require('socket.io-client');

const db = require('../../database');
const { server, io } = require('../../server');
const { verifyPassword } = require('../../lib/passwords');

let baseUrl;
let pharmacyId;
let emergencyId;
const password = 'diamond539';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dbGet = (sql, params = []) => new Promise((resolve, reject) =>
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));

async function waitFor(check, message) {
    for (let i = 0; i < 40; i++) {
        if (await check()) return;
        await sleep(50);
    }
    assert.fail(message);
}

// Register the reply listener before sending, so a fast response is never missed.
async function request(socket, event, data, reply) {
    const response = once(socket, reply, { signal: AbortSignal.timeout(5000) });
    socket.emit(event, data);
    return (await response)[0];
}

// Keep the socket open for the test's next action and close it even if an assertion fails.
async function login(t, username, loginPassword = password) {
    const socket = connect(baseUrl, {
        transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false
    });
    t.after(() => socket.close());
    const connected = once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    socket.connect();
    await connected;
    const result = await request(socket, 'authenticate', { username, password: loginPassword }, 'authenticated');
    return { socket, result };
}

async function adminRequest(socket, action, data) {
    const result = await request(socket, action, data, 'admin_result');
    assert.equal(result.action, action);
    assert.equal(result.success, true, result.error);
    return result;
}

// Use new accounts for edits and deletion so the seed accounts stay usable by other tests.
async function createUser(admin, username) {
    const result = await adminRequest(admin, 'create_user', {
        username, password, role: 'Staff', departmentId: pharmacyId
    });
    return result.user;
}

test.before(async () => {
    // The seed marker is written after all sample users and departments are ready.
    await waitFor(async () => {
        try { return !!(await dbGet("SELECT name FROM app_seed WHERE name = 'users'")); } catch { return false; }
    }, 'database was not ready');
    pharmacyId = (await dbGet('SELECT id FROM departments WHERE name = ?', ['Pharmacy'])).id;
    emergencyId = (await dbGet('SELECT id FROM departments WHERE name = ?', ['Emergency'])).id;

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    await new Promise((resolve) => io.close(resolve));
    await new Promise((resolve) => db.close(resolve));
});

test('a seed user can log in and receives their role, channels and session token', async (t) => {
    const { result } = await login(t, 'Staff');
    assert.equal(result.success, true);
    assert.equal(result.name, 'Staff');
    assert.equal(result.role, 'Staff');
    assert.equal(result.department, 'Pharmacy');
    assert.match(result.token, /^[0-9a-f]{64}$/);
    assert.ok(result.channels.some((channel) => channel.room === `#dept-${pharmacyId}`));
    assert.ok(!result.channels.some((channel) => channel.room === `#dept-${emergencyId}`));
});

test('a wrong password is refused without creating a session', async (t) => {
    const before = await dbGet('SELECT COUNT(*) AS n FROM sessions');
    const { result } = await login(t, 'Staff', 'wrong-password');
    assert.equal(result.success, false);
    assert.equal(result.error, 'Access Denied: Invalid credentials.');
    assert.equal(result.token, undefined);
    assert.equal((await dbGet('SELECT COUNT(*) AS n FROM sessions')).n, before.n);
});

test('Staff cannot post in #announcements', async (t) => {
    const { socket, result } = await login(t, 'Staff');
    assert.equal(result.success, true);
    const before = await dbGet('SELECT COUNT(*) AS n FROM messages WHERE room = ?', ['#announcements']);
    const error = await request(socket, 'chat_message', {
        room: '#announcements', text: 'Staff announcement attempt'
    }, 'security_alert');
    assert.equal(error, 'You do not have permission to post in this channel.');
    assert.equal((await dbGet('SELECT COUNT(*) AS n FROM messages WHERE room = ?', ['#announcements'])).n, before.n);
});

test('a Pharmacy nurse cannot join another department channel', async (t) => {
    // The seeded Supervisor represents a nurse who can post within their own department.
    const { socket, result } = await login(t, 'Supervisor');
    assert.equal(result.success, true);
    const error = await request(socket, 'join_room', `#dept-${emergencyId}`, 'security_alert');
    assert.equal(error, 'You do not have access to that channel.');
    assert.equal(io.sockets.sockets.get(socket.id).rooms.has(`#dept-${emergencyId}`), false);
});

test('a Pharmacy nurse can post in Pharmacy but cannot post in Emergency', async (t) => {
    const { socket, result } = await login(t, 'Supervisor');
    assert.equal(result.success, true);
    const ownRoom = `#dept-${pharmacyId}`;
    await request(socket, 'join_room', ownRoom, 'load_history');
    const message = await request(socket, 'chat_message', {
        room: ownRoom, text: 'Pharmacy nurse update'
    }, 'chat_message');
    assert.equal(message.room, ownRoom);
    assert.equal(message.user, 'Supervisor');
    assert.equal(message.encrypted_text, 'Pharmacy nurse update');
    assert.equal((await dbGet('SELECT room FROM messages WHERE id = ?', [message.id])).room, ownRoom);

    const otherRoom = `#dept-${emergencyId}`;
    const before = await dbGet('SELECT COUNT(*) AS n FROM messages WHERE room = ?', [otherRoom]);
    const error = await request(socket, 'chat_message', {
        room: otherRoom, text: 'Other department attempt'
    }, 'security_alert');
    assert.equal(error, 'You do not have access to that channel.');
    assert.equal((await dbGet('SELECT COUNT(*) AS n FROM messages WHERE room = ?', [otherRoom])).n, before.n);
});

test('an admin can change a user role and refresh their permissions', async (t) => {
    const admin = await login(t, 'System Admin');
    assert.equal(admin.result.success, true);
    const user = await createUser(admin.socket, 'role-test');
    await adminRequest(admin.socket, 'update_user', { id: user.id, role: 'Manager' });
    const saved = await dbGet('SELECT role, department_id FROM users WHERE id = ?', [user.id]);
    assert.equal(saved.role, 'Manager');
    assert.equal(saved.department_id, null);
    const { result } = await login(t, user.username);
    assert.equal(result.success, true);
    assert.equal(result.role, 'Manager');
    assert.ok(result.channels.every((channel) => channel.canPost));
});

test('an admin can change a user department and their channel access', async (t) => {
    const admin = await login(t, 'System Admin');
    assert.equal(admin.result.success, true);
    const user = await createUser(admin.socket, 'department-test');
    await adminRequest(admin.socket, 'update_user', { id: user.id, departmentId: emergencyId });
    assert.equal((await dbGet('SELECT department_id FROM users WHERE id = ?', [user.id])).department_id, emergencyId);
    const { result } = await login(t, user.username);
    assert.equal(result.success, true);
    assert.equal(result.department, 'Emergency');
    assert.ok(result.channels.some((channel) => channel.room === `#dept-${emergencyId}`));
    assert.ok(!result.channels.some((channel) => channel.room === `#dept-${pharmacyId}`));
});

test('an admin can change a password and only the new password logs in', async (t) => {
    const admin = await login(t, 'System Admin');
    assert.equal(admin.result.success, true);
    const user = await createUser(admin.socket, 'password-test');
    const newPassword = 'changed-password';
    await adminRequest(admin.socket, 'update_user', { id: user.id, password: newPassword });
    const saved = await dbGet('SELECT password_hash FROM users WHERE id = ?', [user.id]);
    assert.equal(verifyPassword(newPassword, saved.password_hash), true);
    assert.equal((await login(t, user.username)).result.success, false);
    assert.equal((await login(t, user.username, newPassword)).result.success, true);
});

test('an admin can delete a user, removing their sessions and disconnecting them', async (t) => {
    const admin = await login(t, 'System Admin');
    assert.equal(admin.result.success, true);
    const user = await createUser(admin.socket, 'delete-test');
    const signedIn = await login(t, user.username);
    assert.equal(signedIn.result.success, true);
    assert.equal((await dbGet('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [user.id])).n, 1);

    const kicked = once(signedIn.socket, 'authenticated', { signal: AbortSignal.timeout(5000) });
    const disconnected = once(signedIn.socket, 'disconnect', { signal: AbortSignal.timeout(5000) });
    await adminRequest(admin.socket, 'delete_user', { id: user.id });
    const [result] = await kicked;
    await disconnected;
    assert.equal(result.success, false);
    assert.equal(result.error, 'Your account was deleted.');
    assert.equal(await dbGet('SELECT id FROM users WHERE id = ?', [user.id]), undefined);
    assert.equal((await dbGet('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [user.id])).n, 0);
    assert.equal((await login(t, user.username)).result.success, false);
    const resumed = await request(admin.socket, 'resume_session', signedIn.result.token, 'authenticated');
    assert.equal(resumed.success, false);
});

test('a non-admin cannot edit or delete a user', async (t) => {
    const { socket, result } = await login(t, 'Staff');
    assert.equal(result.success, true);
    const target = await dbGet('SELECT id, role FROM users WHERE username = ?', ['Supervisor']);
    const edit = await request(socket, 'update_user', { id: target.id, role: 'Admin' }, 'admin_result');
    assert.equal(edit.action, 'update_user');
    assert.equal(edit.success, false);
    assert.equal(edit.error, 'Only admins can do this.');
    const deletion = await request(socket, 'delete_user', { id: target.id }, 'admin_result');
    assert.equal(deletion.action, 'delete_user');
    assert.equal(deletion.success, false);
    assert.equal(deletion.error, 'Only admins can do this.');
    assert.deepEqual(await dbGet('SELECT id, role FROM users WHERE id = ?', [target.id]), target);
});
