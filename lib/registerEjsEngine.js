'use strict';

const ejs = require('ejs');

/**
 * Express's default EJS engine reads include root from `settings['view options']`.
 * Reviews, Directory, and Q&A pass their own `settings` local, which replaces that
 * object. `include('/partials/...')` then opens `/partials/...` on the filesystem
 * and the page 500s. With view cache on, the first broken compile of footer.ejs is
 * reused by every later page (Folders, Prospecting, and the rest of the shell).
 *
 * Pass `root` as a render option so a template local cannot wipe it.
 */
function registerEjsEngine(app) {
  app.engine('ejs', function renderAdhelloEjs(filePath, options, callback) {
    const views = app.get('views');
    const root = Array.isArray(views) ? views[0] : views;
    const viewList = Array.isArray(views) ? views : (views ? [views] : []);
    ejs.renderFile(filePath, options, {
      root,
      views: viewList,
      cache: !!(options && options.cache),
    }, callback);
  });
  app.set('view engine', 'ejs');
  return app;
}

module.exports = { registerEjsEngine };
