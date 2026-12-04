const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const express = require('express');
const session = require('express-session');
const { SqliteSessionStore } = require('../lib/sqliteSessionStore');

const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sessions-')), 'app.db');

function startApp() {
  const db = new Database(dbFile);
  const store = new SqliteSessionStore({ db, pruneEveryMs: 0 });
  const app = express();
  app.use(session({ secret: 'test', store, resave: false, saveUninitialized: false }));
  app.get('/login', (req, res) => { req.session.user = { email: 'owner@example.com' }; res.send('ok'); });
  app.get('/me', (req, res) => res.json({ user: req.session.user || null }));
  app.get('/logout', (req, res) => req.session.destroy(() => res.send('bye')));
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ db, store, server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function stop({ server, db }) {
  await new Promise((r) => server.close(r));
  db.close();
}

test('a sign-in survives a server restart', async () => {
  const first = await startApp();
  const login = await fetch(`${first.base}/login`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  await stop(first);

  const second = await startApp();
  const me = await (await fetch(`${second.base}/me`, { headers: { cookie } })).json();
  assert.deepEqual(me.user, { email: 'owner@example.com' });

  await fetch(`${second.base}/logout`, { headers: { cookie } });
  const after = await (await fetch(`${second.base}/me`, { headers: { cookie } })).json();
  assert.equal(after.user, null);
  await stop(second);
});

test('expired sessions are not returned and get pruned', async () => {
  const db = new Database(dbFile);
  const store = new SqliteSessionStore({ db, pruneEveryMs: 0, touchAfterMs: 0 });
  const past = new Date(Date.now() - 1000).toISOString();
  await new Promise((r) => store.set('old', { cookie: { expires: past }, user: 'x' }, r));
  await new Promise((r) => store.set('new', { cookie: { expires: new Date(Date.now() + 60000).toISOString() } }, r));

  const got = await new Promise((r) => store.get('old', (err, s) => r(s)));
  assert.equal(got, null);
  store.prune();
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM http_sessions WHERE sid = 'old'").get().c, 0);

  await new Promise((r) => store.touch('new', { cookie: { expires: past } }, r));
  assert.equal(await new Promise((r) => store.get('new', (err, s) => r(s))), null);
  db.close();
});

test('session store retries SQLITE_BUSY instead of failing the hop', async () => {
  const db = new Database(':memory:');
  const store = new SqliteSessionStore({ db, pruneEveryMs: 0, touchAfterMs: 0 });
  assert.equal(typeof store._withBusyRetry, 'function');
  assert.equal(typeof store._runFailFast, 'function');
  assert.equal(store._isBusy({ message: 'SQLITE_BUSY: database is locked', code: 'SQLITE_BUSY' }), true);
  // Over-broad /busy|locked/i must not treat unrelated errors as busy.
  assert.equal(store._isBusy({ code: 'ENOTLOCKED', message: 'not locked' }), false);
  assert.equal(store._isBusy({ message: 'Something blocked the request' }), false);
  let attempts = 0;
  const value = await new Promise((resolve, reject) => {
    store._withBusyRetry(
      () => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error('SQLITE_BUSY: database is locked');
          err.code = 'SQLITE_BUSY';
          throw err;
        }
        resolve('ok');
      },
      reject,
    );
  });
  assert.equal(value, 'ok');
  assert.ok(attempts >= 3);
  db.close();
});

test('a thrown session callback is not invoked a second time', async () => {
  const db = new Database(':memory:');
  const store = new SqliteSessionStore({ db, pruneEveryMs: 0, touchAfterMs: 0 });
  let calls = 0;
  await new Promise((resolve) => {
    store.set('once', { cookie: { expires: new Date(Date.now() + 60000).toISOString() } }, () => {
      calls += 1;
      throw new Error('session callback blew up');
    });
    setTimeout(resolve, 30);
  });
  assert.equal(calls, 1);
  db.close();
});

test('nested fail-fast session reads keep busy_timeout at 0 until the outer call ends', () => {
  const db = new Database(':memory:');
  const store = new SqliteSessionStore({ db, pruneEveryMs: 0 });
  let innerTimeout = null;
  store._runFailFast(() => {
    store._runFailFast(() => {
      innerTimeout = db.pragma('busy_timeout', { simple: true });
    });
    assert.equal(db.pragma('busy_timeout', { simple: true }), 0);
  });
  assert.equal(innerTimeout, 0);
  assert.equal(db.pragma('busy_timeout', { simple: true }), 5000);
  db.close();
});

test('a failed or corrupt session read still returns null so login can render', async () => {
  const db = new Database(':memory:');
  const store = new SqliteSessionStore({ db, pruneEveryMs: 0, touchAfterMs: 0 });
  store.stmt.get.get = () => {
    const err = new Error('SQLITE_BUSY: database is locked');
    err.code = 'SQLITE_BUSY';
    throw err;
  };
  const busy = await new Promise((resolve) => {
    store.get('missing', (err, sess) => resolve({ err, sess }));
  });
  assert.equal(busy.err, null);
  assert.equal(busy.sess, null);

  store.stmt.get.get = () => ({ sess: '{not-json' });
  const corrupt = await new Promise((resolve) => {
    store.get('bad', (err, sess) => resolve({ err, sess }));
  });
  assert.equal(corrupt.err, null);
  assert.equal(corrupt.sess, null);

  store.stmt.set.run = () => {
    const err = new Error('SQLITE_FULL: database or disk is full');
    err.code = 'SQLITE_FULL';
    throw err;
  };
  const wrote = await new Promise((resolve) => {
    store.set('x', { cookie: { expires: new Date(Date.now() + 60000).toISOString() } }, (err) => resolve(err));
  });
  assert.equal(wrote, null);
  db.close();
});

test('touch is throttled so menu hops do not rewrite expires every request', async () => {
  const db = new Database(':memory:');
  const store = new SqliteSessionStore({ db, pruneEveryMs: 0, touchAfterMs: 60_000 });
  const far = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await new Promise((r) => store.set('s1', { cookie: { expires: far }, user: 'a' }, r));
  const before = db.prepare('SELECT expires FROM http_sessions WHERE sid = ?').get('s1').expires;
  await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => store.touch('s1', { cookie: { expires: new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString() } }, r));
  const after = db.prepare('SELECT expires FROM http_sessions WHERE sid = ?').get('s1').expires;
  assert.equal(after, before);
  db.close();
});
