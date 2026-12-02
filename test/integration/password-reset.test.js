// Integration tests: an admin password reset ends the user's existing sessions.
process.env.DB_PATH = ':memory:';
// force plain http even if a certs/ folder exists on this computer
process.env.TLS_CERT = '/nonexistent/server.crt';
process.env.TLS_KEY = '/nonexistent/server.key';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io: connect } = require('socket.io-client');
const crypto = require('node:crypto');

const db = require('../../database');
const { server, io } = require('../../server');

let baseUrl;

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

// Close each client after its test, including when an assertion fails.
async function login(t, username, password = 'diamond539') {
    const socket = connect(baseUrl, {
        transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false
    });
    t.after(() => socket.close());
    const connected = once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    socket.connect();
    await connected;
    const result = await request(socket, 'authenticate', { username, password }, 'authenticated');
    assert.equal(result.success, true, result.error);
    socket.token = result.token;
    return socket;
}

test.before(async () => {
    // Wait until all sample users and departments have been seeded.
    await waitFor(async () => {
        try { return !!(await dbGet("SELECT name FROM app_seed WHERE name = 'users'")); } catch { return false; }
    }, 'database was not ready');

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    await new Promise((resolve) => io.close(resolve));
    await new Promise((resolve) => db.close(resolve));
});

const userId = async (name) => (await dbGet('SELECT id FROM users WHERE username = ?', [name])).id;

test('resetting a password ends the user\'s open sessions', async (t) => {
    const admin = await login(t, 'System Admin');
    const staff = await login(t, 'Staff');
    const staffId = await userId('Staff');
    const token = staff.token;
    assert.ok(token);

    const kicked = once(staff, 'authenticated', { signal: AbortSignal.timeout(5000) });
    const newPassword = crypto.randomBytes(12).toString('hex');
    const result = await request(admin, 'update_user', { id: staffId, password: newPassword }, 'admin_result');
    assert.equal(result.success, true, result.error);

    const message = (await kicked)[0];
    assert.equal(message.success, false);
    assert.equal(message.resume, true);
    assert.match(message.error, /password was changed/);
    await waitFor(async () => !(await dbGet('SELECT 1 AS x FROM sessions WHERE user_id = ?', [staffId])), 'sessions were not deleted');

    // the old token can no longer resume a session
    const again = connect(baseUrl, { transports: ['websocket'], forceNew: true, reconnection: false });
    t.after(() => again.close());
    await once(again, 'connect');
    const resumed = await request(again, 'resume_session', { token }, 'authenticated');
    assert.equal(resumed.success, false);
});

test('an admin who resets their own password keeps the current session', async (t) => {
    const admin = await login(t, 'System Admin');
    const adminId = await userId('System Admin');
    const before = await dbGet('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [adminId]);
    assert.ok(before.n >= 1);

    const newPassword = crypto.randomBytes(12).toString('hex');
    const result = await request(admin, 'update_user', { id: adminId, password: newPassword }, 'admin_result');
    assert.equal(result.success, true, result.error);
    await sleep(300);
    assert.equal(admin.connected, true);
    const after = await dbGet('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [adminId]);
    assert.ok(after.n >= 1, 'the current session must survive');
});