// Integration tests: real department events against a throwaway database.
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
async function login(t, username) {
    const socket = connect(baseUrl, {
        transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false
    });
    t.after(() => socket.close());
    const connected = once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    socket.connect();
    await connected;
    const result = await request(socket, 'authenticate', { username, password: 'diamond539' }, 'authenticated');
    assert.equal(result.success, true, result.error);
    return socket;
}

async function departmentRequest(socket, action, data) {
    const result = await request(socket, action, data, 'admin_result');
    assert.equal(result.action, action);
    return result;
}

// Each test uses its own department so it does not depend on another test's changes.
async function createDepartment(admin, name) {
    const result = await departmentRequest(admin, 'create_department', { name });
    assert.equal(result.success, true, result.error);
    return result.department;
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

test('an admin can rename a department and keep its ID', async (t) => {
    const admin = await login(t, 'System Admin');
    const department = await createDepartment(admin, 'Rename test');
    const renamed = { id: department.id, name: 'Renamed department' };

    const result = await departmentRequest(admin, 'update_department', renamed);
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.department, renamed);
    assert.deepEqual(await dbGet('SELECT id, name FROM departments WHERE id = ?', [department.id]), renamed);
    assert.equal(await dbGet('SELECT id FROM departments WHERE name = ?', [department.name]), undefined);
});

test('an admin can delete an empty department', async (t) => {
    const admin = await login(t, 'System Admin');
    const department = await createDepartment(admin, 'Empty department');
    assert.equal((await dbGet('SELECT COUNT(*) AS n FROM users WHERE department_id = ?', [department.id])).n, 0);

    const result = await departmentRequest(admin, 'delete_department', { id: department.id });
    assert.equal(result.success, true, result.error);
    assert.equal(result.department.id, department.id);
    assert.equal(await dbGet('SELECT id FROM departments WHERE id = ?', [department.id]), undefined);
});

test('an admin cannot delete a department that still has users', async (t) => {
    const admin = await login(t, 'System Admin');
    const department = await dbGet('SELECT id, name FROM departments WHERE name = ?', ['Pharmacy']);
    const before = await dbGet('SELECT COUNT(*) AS n FROM users WHERE department_id = ?', [department.id]);
    assert.ok(before.n > 0, 'the department must have assigned users');

    const result = await departmentRequest(admin, 'delete_department', { id: department.id });
    assert.equal(result.success, false);
    assert.equal(result.error, 'Move users to another department before deleting this one.');
    assert.deepEqual(await dbGet('SELECT id, name FROM departments WHERE id = ?', [department.id]), department);
    assert.deepEqual(await dbGet('SELECT COUNT(*) AS n FROM users WHERE department_id = ?', [department.id]), before);
});

test('a non-admin cannot rename or delete a department', async (t) => {
    const admin = await login(t, 'System Admin');
    const department = await createDepartment(admin, 'Restricted department');
    const staff = await login(t, 'Staff');

    const renamed = await departmentRequest(staff, 'update_department', {
        id: department.id, name: 'Unauthorized rename'
    });
    assert.equal(renamed.success, false);
    assert.equal(renamed.error, 'Only admins can do this.');
    assert.deepEqual(await dbGet('SELECT id, name FROM departments WHERE id = ?', [department.id]), department);

    // The department is empty, so refusal must come from the admin permission check.
    const deleted = await departmentRequest(staff, 'delete_department', { id: department.id });
    assert.equal(deleted.success, false);
    assert.equal(deleted.error, 'Only admins can do this.');
    assert.deepEqual(await dbGet('SELECT id, name FROM departments WHERE id = ?', [department.id]), department);
});
