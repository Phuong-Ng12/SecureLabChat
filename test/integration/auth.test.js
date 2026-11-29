// Integration tests: a real server, a real (in-memory) database and real Socket.IO clients.
process.env.DB_PATH = ':memory:';
// force plain http even if a certs/ folder exists on this computer
process.env.TLS_CERT = '/nonexistent/server.crt';
process.env.TLS_KEY = '/nonexistent/server.key';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { io: connect } = require('socket.io-client');

const db = require('../../database');
const { server, io } = require('../../server');
const { hashPassword, verifyPassword, isLegacyHash } = require('../../lib/passwords');

let baseUrl;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dbGet = (sql, params = []) => new Promise((resolve, reject) =>
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));
const dbRun = (sql, params = []) => new Promise((resolve, reject) =>
    db.run(sql, params, (err) => (err ? reject(err) : resolve())));

// Try to log in once over a real socket and return what the server answered
function login(username, password) {
    return new Promise((resolve, reject) => {
        const socket = connect(baseUrl, { transports: ['websocket'], forceNew: true });
        const timer = setTimeout(() => { socket.close(); reject(new Error('login timed out')); }, 5000);
        socket.on('connect_error', reject);
        socket.on('connect', () => socket.emit('authenticate', { username, password }));
        socket.on('authenticated', (result) => {
            clearTimeout(timer);
            socket.close();
            resolve(result);
        });
    });
}

// Keep checking until the condition is true (the hash upgrade is saved a moment after login)
async function waitFor(check, message) {
    for (let i = 0; i < 40; i++) {
        if (await check()) return;
        await sleep(50);
    }
    assert.fail(message);
}

test.before(async () => {
    // wait until the database has created its tables and seeded the sample accounts
    await waitFor(async () => {
        try { return (await dbGet('SELECT COUNT(*) AS n FROM users')).n > 0; } catch { return false; }
    }, 'database was not ready');

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    await new Promise((resolve) => io.close(resolve));
    await new Promise((resolve) => db.close(resolve));
});

test('5 wrong passwords lock the account, even for the correct password', async () => {
    await dbRun('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
        ['locktest', hashPassword('correct-password'), 'Manager']);
    await dbRun('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
        ['bystander', hashPassword('other-password'), 'Manager']);

    // 4 wrong passwords are refused but do not lock the account
    for (let i = 1; i <= 4; i++) {
        const wrong = await login('locktest', `wrong-${i}`);
        assert.equal(wrong.success, false, `wrong attempt ${i} should fail`);
    }
    const stillOpen = await login('locktest', 'correct-password');
    assert.equal(stillOpen.success, true, 'the account must still work after 4 failures');

    // that successful login reset the counter: 4 more failures (8 in total) must still not lock it
    for (let i = 1; i <= 4; i++) {
        assert.equal((await login('locktest', `wrong-again-${i}`)).success, false);
    }
    const afterReset = await login('locktest', 'correct-password');
    assert.equal(afterReset.success, true, 'a successful login must reset the failure count');

    // 5 wrong passwords in a row lock the account
    for (let i = 1; i <= 5; i++) {
        const wrong = await login('locktest', `wrong-final-${i}`);
        assert.equal(wrong.success, false);
        assert.equal(wrong.error, 'Access Denied: Invalid credentials.');
    }

    // now locked: the CORRECT password is refused, with the same generic message
    const locked = await login('locktest', 'correct-password');
    assert.equal(locked.success, false, 'the correct password must be refused while locked');
    assert.equal(locked.error, 'Access Denied: Invalid credentials.');

    // another account is not affected
    const other = await login('bystander', 'other-password');
    assert.equal(other.success, true, 'locking one account must not lock another');
});

test('an account with an old SHA-256 hash can log in and is upgraded to scrypt', async () => {
    const oldHash = crypto.createHash('sha256').update('old-password-1').digest('hex');
    await dbRun('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
        ['legacyuser', oldHash, 'Supervisor']);
    assert.equal(isLegacyHash(oldHash), true);

    // a wrong password must not upgrade (or change) anything
    const wrong = await login('legacyuser', 'not-the-password');
    assert.equal(wrong.success, false);
    assert.equal((await dbGet('SELECT password_hash FROM users WHERE username = ?', ['legacyuser'])).password_hash, oldHash);

    // the right password logs in
    const result = await login('legacyuser', 'old-password-1');
    assert.equal(result.success, true, 'an old-hash account must still be able to log in');

    // the right password logs in and the stored hash is replaced by a salted scrypt hash
    await waitFor(async () => {
        const row = await dbGet('SELECT password_hash FROM users WHERE username = ?', ['legacyuser']);
        return row.password_hash !== oldHash;
    }, 'the old hash was not upgraded after login');

    const upgraded = (await dbGet('SELECT password_hash FROM users WHERE username = ?', ['legacyuser'])).password_hash;
    assert.equal(isLegacyHash(upgraded), false, 'the new hash must not be a plain SHA-256');
    assert.match(upgraded, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
    assert.equal(verifyPassword('old-password-1', upgraded), true, 'the same password must still match');

    // and the user can log in again with the upgraded hash
    const again = await login('legacyuser', 'old-password-1');
    assert.equal(again.success, true);
});