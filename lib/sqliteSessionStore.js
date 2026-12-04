/**
 * express-session store on the app's SQLite file (Render persistent disk), so sign-ins
 * survive deploys and restarts. The default MemoryStore logged everyone out on every deploy.
 *
 * touch() is throttled: express-session UPDATEs expires on every unmodified hop, and those
 * writes share the same SQLite connection as workspace/lead KV — starving menu navigation.
 *
 * Session get/set/touch use busy_timeout=0 + short retries so a contended Directory write
 * does not park every authenticated hop behind the default 5s busy_timeout (× retries).
 */
const session = require('express-session');
const { isSqliteBusyError } = require('./isSqliteBusyError');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TOUCH_AFTER_MS = 5 * 60 * 1000;
const BUSY_RETRY_MAX = 6;

class SqliteSessionStore extends session.Store {
  constructor({
    db,
    ttlMs = 7 * DAY_MS,
    pruneEveryMs = 60 * 60 * 1000,
    touchAfterMs = DEFAULT_TOUCH_AFTER_MS,
  } = {}) {
    super();
    this.db = db;
    this.ttlMs = ttlMs;
    this.touchAfterMs = Math.max(0, Number(touchAfterMs) || 0);
    this._lastTouchAt = new Map();
    db.exec(`
      CREATE TABLE IF NOT EXISTS http_sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS http_sessions_expires ON http_sessions (expires);
    `);
    this.stmt = {
      get: db.prepare('SELECT sess FROM http_sessions WHERE sid = ? AND expires > ?'),
      set: db.prepare('INSERT INTO http_sessions (sid, sess, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires'),
      touch: db.prepare('UPDATE http_sessions SET expires = ? WHERE sid = ?'),
      destroy: db.prepare('DELETE FROM http_sessions WHERE sid = ?'),
      prune: db.prepare('DELETE FROM http_sessions WHERE expires <= ?'),
      clear: db.prepare('DELETE FROM http_sessions'),
      count: db.prepare('SELECT COUNT(*) AS c FROM http_sessions WHERE expires > ?'),
    };
    this.prune();
    if (pruneEveryMs > 0) {
      this.pruneTimer = setInterval(() => this.prune(), pruneEveryMs);
      if (this.pruneTimer.unref) this.pruneTimer.unref();
    }
  }

  expiresAt(sess) {
    const at = sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : NaN;
    return Number.isFinite(at) ? at : Date.now() + this.ttlMs;
  }

  _isBusy(err) {
    return isSqliteBusyError(err);
  }

  /**
   * Run sync SQLite work with busy_timeout=0 so SQLITE_BUSY returns immediately.
   * Refcounted: express-session's get callback runs inside fn and can start
   * another statement. Restoring busy_timeout=5000 in the inner finally made
   * the outer statement park the event loop for 5s, so the page never opened.
   */
  _runFailFast(fn) {
    if (!this.db || typeof this.db.pragma !== 'function') return fn();
    this._failFastDepth = (this._failFastDepth || 0) + 1;
    try {
      if (this._failFastDepth === 1) this.db.pragma('busy_timeout = 0');
      return fn();
    } finally {
      this._failFastDepth -= 1;
      if (this._failFastDepth === 0) {
        try {
          this.db.pragma('busy_timeout = 5000');
        } catch (_) {
          /* restore best-effort */
        }
      }
    }
  }

  _once(cb) {
    let settled = false;
    return (err, val) => {
      if (settled) return;
      settled = true;
      if (typeof cb === 'function') cb(err, val);
    };
  }

  /**
   * Sync SQLite writers (saveWorkspace / updateLead) block the event loop AND
   * return SQLITE_BUSY to other statements. Retry briefly so Reviews/Q&A HTML
   * hops do not 500 / strand the nav spinner when Directory just wrote.
   */
  _withBusyRetry(fn, cb, attempt = 0) {
    try {
      return this._runFailFast(fn);
    } catch (err) {
      if (this._isBusy(err) && attempt < BUSY_RETRY_MAX) {
        setTimeout(() => {
          try {
            this._withBusyRetry(fn, cb, attempt + 1);
          } catch (e2) {
            cb(e2);
          }
        }, Math.min(100, 20 * (attempt + 1)));
        return undefined;
      }
      cb(err);
      return undefined;
    }
  }

  get(sid, cb) {
    // express-session turns a get error into next(err). That used to hit an
    // error page which never wrote a body, so Cloudflare returned 520 and the
    // login screen never arrived. A bad read is a signed-out request instead.
    const finish = this._once((err, val) => {
      if (err) {
        console.error('[session] read failed; continuing signed-out:', err.message);
        cb(null, null);
        return;
      }
      cb(null, val == null ? null : val);
    });
    this._withBusyRetry(() => {
      const row = this.stmt.get.get(sid, Date.now());
      let parsed = null;
      if (row && row.sess) {
        try {
          parsed = JSON.parse(row.sess);
        } catch (parseErr) {
          parsed = null;
        }
      }
      finish(null, parsed);
    }, finish);
  }

  set(sid, sess, cb = () => {}) {
    // Always finish the callback. express-session holds res.end until save
    // returns; a thrown write left the login response unfinished (520).
    const finish = this._once((err) => {
      if (err) console.error('[session] write failed:', err.message);
      cb(null);
    });
    this._withBusyRetry(() => {
      this.stmt.set.run(sid, JSON.stringify(sess), this.expiresAt(sess));
      this._lastTouchAt.set(String(sid), Date.now());
      finish(null);
    }, finish);
  }

  touch(sid, sess, cb = () => {}) {
    const key = String(sid || '');
    const now = Date.now();
    if (this.touchAfterMs > 0 && key) {
      const last = this._lastTouchAt.get(key) || 0;
      if (now - last < this.touchAfterMs) {
        cb(null);
        return;
      }
    }
    const finish = this._once((err) => {
      if (err) console.error('[session] touch failed:', err.message);
      cb(null);
    });
    this._withBusyRetry(() => {
      this.stmt.touch.run(this.expiresAt(sess), sid);
      if (key) this._lastTouchAt.set(key, now);
      finish(null);
    }, finish);
  }

  destroy(sid, cb = () => {}) {
    try {
      this._runFailFast(() => {
        this.stmt.destroy.run(sid);
      });
      this._lastTouchAt.delete(String(sid || ''));
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  clear(cb = () => {}) {
    try {
      this._runFailFast(() => {
        this.stmt.clear.run();
      });
      this._lastTouchAt.clear();
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  length(cb) {
    try {
      const c = this._runFailFast(() => this.stmt.count.get(Date.now()).c);
      cb(null, c);
    } catch (err) {
      cb(err);
    }
  }

  prune() {
    try {
      this._runFailFast(() => {
        this.stmt.prune.run(Date.now());
      });
    } catch (_) {
      /* pruning is best-effort */
    }
  }
}

module.exports = { SqliteSessionStore };
