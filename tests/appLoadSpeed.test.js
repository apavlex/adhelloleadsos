const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');

test('mobile menu does not use full-screen backdrop-blur (kills mid-range phones)', () => {
  const html = fs.readFileSync(path.join(root, 'views/partials/navbar.ejs'), 'utf8');
  const menuAt = html.indexOf('id="mobileMenu"');
  assert.ok(menuAt > -1);
  const chunk = html.slice(menuAt, menuAt + 280);
  assert.match(chunk, /bg-black\/45|bg-black\/50/);
  assert.doesNotMatch(chunk, /backdrop-blur/);
});

test('nav shell closes menu instantly and shows progress on leave', () => {
  const js = fs.readFileSync(path.join(root, 'public/js/navbar-shell.js'), 'utf8');
  assert.match(js, /function clearNavOverlaysForLeave/);
  assert.match(js, /closeMobileMenu\(\{\s*instant:\s*true\s*\}\)/);
  assert.match(js, /showNavLoading/);
  assert.match(js, /window\.showNavLoading\s*=\s*showNavLoading/);
  assert.match(js, /window\.hideNavLoading\s*=\s*hideNavLoading/);
  assert.match(js, /failSafeMs/);
  assert.match(js, /adhelloNavLoading/);
  assert.match(js, /adhello-nav-loader/);
  assert.match(js, /app-body-portal/);
  assert.match(js, /NAV_LOADING_ICON_SRC\s*=\s*'data:image\/png;base64,/);
  // Data-URI icon — no network fetch mid-nav (remote <img> was aborted on iOS).
  assert.doesNotMatch(js, /function navLoadingLogoSrc/);
  assert.doesNotMatch(js, /NAV_LOADING_ICON_SVG/);
  assert.match(js, /backdrop-filter',\s*'none'/);
  // Never hijack link clicks or opaque-blank the page — that stuck iOS.
  // location.assign is OK only on the stalled Retry button (finish the pending hop).
  assert.doesNotMatch(js, /adhello-navigating/);
  assert.doesNotMatch(js, /function leaveToUrl/);
  assert.match(js, /location\.assign\(pending\)/);
  assert.doesNotMatch(js, /adhello-nav-radiant/);
  assert.doesNotMatch(js, /adhello-nav-bottom-bar/);
  const css = fs.readFileSync(path.join(root, 'public/css/custom.css'), 'utf8');
  assert.doesNotMatch(css, /adhello-navigating/);
  assert.doesNotMatch(css, /adhello-nav-radiant/);
  assert.doesNotMatch(css, /adhello-nav-bottom-bar/);
  assert.match(css, /#adhelloNavLoading/);
  assert.match(css, /backdrop-filter:\s*blur/);
  assert.match(css, /adhello-nav-loader/);
  assert.match(css, /adhello-nav-loader-spin/);
  assert.match(css, /adhello-nav-loader-icon/);
  // Desktop sidebar crush must not pin the spinner to the top of the page.
  assert.match(css, /body\.app-with-sidebar\s*>\s*#adhelloNavLoading/);
  assert.match(css, /height:\s*100dvh\s*!important/);
  assert.match(css, /translate\(-50%,\s*-50%\)/);
});

test('prospecting folders tab skips unused lead JSON and Drive OAuth', () => {
  const route = fs.readFileSync(path.join(root, 'routes/prospecting.js'), 'utf8');
  assert.match(route, /safeTab === 'queue'/);
  assert.match(route, /light:\s*true/);
  assert.match(route, /safeTab === 'folders'/);
  assert.match(route, /folders_manager_lite/);
  assert.match(route, /folders-inbox\.json/);
  assert.match(route, /folder-counts\.json/);
  assert.match(route, /listFoldersLite/);
  assert.match(route, /countLeadsByFolderKey/);
  assert.match(route, /listLeadsByFolderKeys/);
  assert.match(route, /openFolderScoped/);
  assert.match(route, /pipelinePaintPending/);
  {
    const start = route.indexOf("safeTab === 'folders'");
    const end = route.indexOf("return res.render('folders_manager_lite'", start);
    assert.ok(end > start);
    const foldersBlock = route.slice(start, end + 450);
    assert.doesNotMatch(foldersBlock, /await maybeMigrateLegacyFolders|await ensurePipelineFolders/);
    assert.doesNotMatch(foldersBlock, /getAllLeads|countLeadsByFolderKey|listFoldersLite/);
    assert.match(foldersBlock, /folderShell:\s*true/);
    assert.match(foldersBlock, /folderCountsPending:\s*true/);
  }
  assert.ok(fs.existsSync(path.join(root, 'views/folders_manager_lite.ejs')));
  const lite = fs.readFileSync(path.join(root, 'views/folders_manager_lite.ejs'), 'utf8');
  assert.match(lite, /folders-inbox\.json/);
  assert.match(lite, /folder-counts\.json/);
  assert.match(lite, /Loading folders/);
  assert.match(lite, /js-folder-row-count/);
  assert.match(lite, /folder-lite-rename/);
  assert.match(lite, /folder-lite-move/);
  assert.match(lite, /folder-lite-more-toggle/);
  assert.match(lite, /folder-lite-phonebar/);
  assert.match(lite, /folder-lite-maps/);
  assert.match(
    fs.readFileSync(path.join(root, 'routes/prospecting.js'), 'utf8'),
    /attachMapsSearchLinks/
  );
  assert.match(
    fs.readFileSync(path.join(root, 'services/folderSearchPreset.js'), 'utf8'),
    /google\.com\/maps\/search/
  );
  assert.match(lite, /is-more-open/);
  assert.match(lite, /\/folders\/rename/);
  assert.match(lite, /\/folders\/move/);
  assert.match(lite, /folderLiteRenameModal/);
  assert.match(lite, /folderLiteMoveModal/);
  assert.match(
    fs.readFileSync(path.join(root, 'public/css/custom.css'), 'utf8'),
    /\.folder-lite-row \.folder-lite-more/,
  );
  const db = fs.readFileSync(path.join(root, 'services/database.js'), 'utf8');
  assert.match(db, /async listFoldersLite/);
  assert.match(db, /failFast/);
  assert.match(db, /async countLeadsByFolderKey/);
  assert.match(
    fs.readFileSync(path.join(root, 'views/partials/head.ejs'), 'utf8'),
    /_foldersLite/,
  );
  assert.match(route, /needPipelineDecorate = safeTab === 'pipeline'/);
  assert.match(route, /folderListLeads = \[\]/);
  assert.match(route, /queueListLeads = \[\]/);
  assert.match(route, /needPipelineDecorate \? buildDriveImportBundle/);
  const appJs = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');
  assert.match(appJs, /hydratePendingFolderRows|paintPending/);
  assert.match(appJs, /fetchMorePipelineRows/);
  const core = fs.readFileSync(path.join(root, 'views/partials/leads_pipeline_core.ejs'), 'utf8');
  assert.match(core, /pipelinePaintPending/);
  assert.match(core, /Loading folder leads/);
});

test('light pages skip softphone helper scripts in head (lazy on dialer open)', () => {
  const head = fs.readFileSync(path.join(root, 'views/partials/head.ejs'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'public/js/navbar-shell.js'), 'utf8');
  const navScripts = fs.readFileSync(path.join(root, 'views/partials/navbar_scripts.ejs'), 'utf8');
  assert.match(head, /_lightChrome/);
  assert.match(head, /_needGcal = !_lightChrome/);
  assert.match(head, /_needDmQueue = !_lightChrome/);
  assert.match(head, /_needReviews = !_lightChrome/);
  /* Sales items after Opportunities must stay light — those hops felt starved. */
  assert.match(head, /_np === 'engagement'/);
  assert.match(head, /_np === 'opportunities'/);
  assert.match(head, /_rp\.startsWith\('\/engagement'\)/);
  assert.match(js, /function ensureSoftphoneHelperScripts/);
  assert.match(js, /ensureSoftphoneHelperScripts\(\)/);
  /* Reviews / Q&A / SEO defer bell until inbox hydrate (or long fallback). */
  assert.match(navScripts, /_deferNavExtras/);
  assert.match(navScripts, /business-reviews/);
  assert.match(navScripts, /adhello:inbox-hydrated/);
  // Absolute fallback only — idle callback was firing right after paint and frosting hydrate.
  assert.doesNotMatch(navScripts, /requestIdleCallback\(boot/);
  assert.match(navScripts, /setTimeout\(boot,\s*15000\)/);
  // A missing ">" on search-engine-toggle's </script made the deferred boot IIFE
  // parse as body text. The shell grid then painted it down the sidebar (Folders,
  // Reviews, SEO, Reports) — visible source on every workspace, including HomeElk.
  assert.match(
    navScripts,
    /search-engine-toggle\.js\?v=<%= typeof assetVersion !== 'undefined' \? assetVersion : '1' %>" defer><\/script>/,
  );
  assert.doesNotMatch(navScripts, /<\/script(?!\s*>)/);
});

test('opportunities board does not load maps scripts', () => {
  const head = fs.readFileSync(path.join(root, 'views/partials/head.ejs'), 'utf8');
  const needMapsAt = head.indexOf('const _needMaps');
  assert.ok(needMapsAt > -1);
  const chunk = head.slice(needMapsAt, needMapsAt + 450);
  assert.doesNotMatch(chunk, /\/opportunities/);
  assert.match(chunk, /\/pipeline/);
});

test('tasks page does not SSR every lead into the picker', () => {
  const route = fs.readFileSync(path.join(root, 'routes/tasks.js'), 'utf8');
  const page = fs.readFileSync(path.join(root, 'views/tasks.ejs'), 'utf8');
  assert.match(route, /getLeadTitlesByKeys/);
  assert.match(route, /leadChoices:\s*\[\]/);
  assert.doesNotMatch(route, /getAllLeads/);
  assert.match(page, /\/leads\/search\.json/);
  assert.doesNotMatch(page, /leadChoices\.forEach/);
});

test('engagement and activity skip full-workspace lead scans on first paint', () => {
  const eng = fs.readFileSync(path.join(root, 'routes/engagement.js'), 'utf8');
  const engView = fs.readFileSync(path.join(root, 'views/engagement.ejs'), 'utf8');
  const act = fs.readFileSync(path.join(root, 'routes/activity.js'), 'utf8');
  const actView = fs.readFileSync(path.join(root, 'views/activity.ejs'), 'utf8');
  const actJs = fs.readFileSync(path.join(root, 'public/js/activity-page.js'), 'utf8');
  const seq = fs.readFileSync(path.join(root, 'routes/sequences.js'), 'utf8');
  const ceo = fs.readFileSync(path.join(root, 'routes/ceo.js'), 'utf8');
  const db = fs.readFileSync(path.join(root, 'services/database.js'), 'utf8');
  const shellJs = fs.readFileSync(path.join(root, 'public/js/navbar-shell.js'), 'utf8');
  const nav = fs.readFileSync(path.join(root, 'views/partials/app_nav_items.ejs'), 'utf8');
  assert.match(db, /listLeadsForEngagementInbox/);
  assert.match(db, /listLeadsWithActivityTail/);
  assert.match(eng, /listLeadsForEngagementInbox/);
  assert.doesNotMatch(eng, /getAllLeads/);
  assert.match(eng, /pending:\s*true/);
  assert.match(engView, /runHydrate/);
  assert.match(shellJs, /engagement/);
  // Activity HTML is shell-first; heavy scan only on /activity/api.
  assert.match(act, /activityHydrate:\s*true/);
  assert.match(act, /Shell-first/);
  const actHtmlGet = act.slice(act.indexOf("router.get('/')"), act.indexOf("router.get('/api'"));
  assert.doesNotMatch(actHtmlGet, /loadActivityContext/);
  assert.match(actView, /activityHydrate/);
  assert.match(actJs, /cfg\.hydrate/);
  assert.match(act, /listLeadsWithActivityTail/);
  assert.doesNotMatch(act, /getAllLeads/);
  // Sequences never await getAllLeads on HTML (warm peek or extras.json only).
  assert.match(seq, /Never await getAllLeads on HTML/);
  assert.match(seq, /extras\.json/);
  assert.match(seq, /peekCachedLeads/);
  assert.match(seq, /sequencesHydrate/);
  // HTML GET must not await getAllLeads (POST handlers still may).
  assert.doesNotMatch(
    seq.slice(seq.indexOf('// Never await getAllLeads on HTML'), seq.indexOf("router.get('/extras.json'")),
    /await dbService\.getAllLeads/,
  );
  // Pipeline nav skips the /pipeline 302 hop.
  assert.match(nav, /href="\/prospecting\?tab=pipeline"/);
  assert.doesNotMatch(nav, /href="\/pipeline"/);
  assert.match(ceo, /light:\s*true/);
});

test('Reports HTML does not await cold getAllLeads (keeps Reviews/Q&A responsive)', () => {
  const analytics = fs.readFileSync(path.join(root, 'routes/analytics.js'), 'utf8');
  const tracker = fs.readFileSync(path.join(root, 'services/salesTrackerLocals.js'), 'utf8');
  const navScripts = fs.readFileSync(path.join(root, 'views/partials/navbar_scripts.ejs'), 'utf8');
  const head = fs.readFileSync(path.join(root, 'views/partials/head.ejs'), 'utf8');
  const reviews = fs.readFileSync(path.join(root, 'routes/businessReviews.js'), 'utf8');
  const shellJs = fs.readFileSync(path.join(root, 'public/js/navbar-shell.js'), 'utf8');
  assert.match(analytics, /allowColdScan:\s*false/);
  assert.match(analytics, /peekCachedLeads|peekWorkspaceLeads/);
  assert.doesNotMatch(analytics, /await dbService\.getAllLeads/);
  // Even fire-and-forget cold scans freeze the event loop — must not kick from Reports.
  assert.doesNotMatch(analytics, /void dbService\.getAllLeads/);
  assert.doesNotMatch(tracker, /void dbService\.getAllLeads/);
  assert.match(tracker, /allowColdScan/);
  assert.match(tracker, /peekCachedLeads/);
  assert.match(navScripts, /_npShell === 'reports'/);
  assert.match(head, /_np === 'reports'/);
  assert.match(shellJs, /lightDest/);
  // Reviews shell must not KV-read settings before paint.
  const shellIdx = reviews.indexOf('if (shell)');
  assert.ok(shellIdx > 0);
  const shellChunk = reviews.slice(shellIdx, shellIdx + 900);
  assert.doesNotMatch(shellChunk, /getSettings\(/);
  assert.doesNotMatch(shellChunk, /getStore\(/);
});

test('Today / unscoped lead scans do not frost Reviews/Q&A hydrate', () => {
  const today = fs.readFileSync(path.join(root, 'routes/today.js'), 'utf8');
  const prospecting = fs.readFileSync(path.join(root, 'routes/prospecting.js'), 'utf8');
  const db = fs.readFileSync(path.join(root, 'services/database.js'), 'utf8');
  const reviewsRoute = fs.readFileSync(path.join(root, 'routes/businessReviews.js'), 'utf8');
  const qaRoute = fs.readFileSync(path.join(root, 'routes/seoQa.js'), 'utf8');
  const reviewsView = fs.readFileSync(path.join(root, 'views/business_reviews.ejs'), 'utf8');
  const qaView = fs.readFileSync(path.join(root, 'views/seo_qa.ejs'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.match(today, /peekCachedLeads/);
  assert.match(today, /leadsForTodayPaint/);
  assert.match(today, /warm leads only/);
  assert.match(today, /Never schedule a deferred cold getAllLeads/);
  assert.doesNotMatch(today, /Promise\.race/);
  assert.match(prospecting, /Warm-only lead list/);
  assert.match(prospecting, /Do not schedule deferred getAllLeads/);
  assert.match(prospecting, /Warm cache only on HTML/);
  assert.match(prospecting, /never start a folder-key cold scan/);
  const pipelinePaint = prospecting.slice(
    prospecting.indexOf('async function leadsForPipelinePaint'),
    prospecting.indexOf('async function leadsForPipelinePaint') + 500,
  );
  assert.doesNotMatch(pipelinePaint, /Promise\.race/);
  assert.doesNotMatch(pipelinePaint, /setTimeout/);
  assert.doesNotMatch(pipelinePaint, /void dbService\.getAllLeads/);
  const openFolderChunk = prospecting.slice(
    prospecting.indexOf('if (openFolderScoped)'),
    prospecting.indexOf('if (openFolderScoped)') + 1200,
  );
  assert.doesNotMatch(openFolderChunk, /await dbService\.listLeadsByFolderKeys/);
  const unscopedStart = db.indexOf('async getAllLeadsUnscoped');
  assert.ok(unscopedStart > 0);
  const unscopedChunk = db.slice(unscopedStart, unscopedStart + 1600);
  assert.match(unscopedChunk, /ORDER BY key DESC/);
  assert.match(unscopedChunk, /LIMIT \?/);
  assert.match(unscopedChunk, /setImmediate/);
  assert.doesNotMatch(
    unscopedChunk,
    /SELECT key, value FROM kv WHERE key LIKE 'lead:%' ORDER BY key"\)\.all\(\)/,
  );
  assert.match(reviewsRoute, /pending:\s*true/);
  assert.match(qaRoute, /pending:\s*true/);
  assert.match(reviewsView, /runHydrate/);
  assert.match(reviewsView, /applySettingsForm/);
  assert.match(reviewsView, /hydrateMax = 8/);
  assert.match(reviewsView, /5000/);
  assert.match(reviewsView, /offerHydrateRetry/);
  assert.match(qaView, /runHydrate/);
  assert.match(qaView, /applySettingsForm/);
  assert.match(qaView, /hydrateMax = 8/);
  assert.match(qaView, /5000/);
  assert.match(qaView, /offerHydrateRetry/);
  assert.match(reviewsRoute, /failFast:\s*true/);
  assert.match(qaRoute, /failFast:\s*true/);
  // Must NOT soft-busy Reviews/Q&A just because a lead scan is running.
  assert.doesNotMatch(reviewsRoute, /countLeadsListInflight/);
  assert.doesNotMatch(qaRoute, /countLeadsListInflight/);
  assert.match(reviewsRoute, /Shell-first always/);
  assert.match(qaRoute, /Shell-first always/);
  assert.match(sw, /adhello-pwa-v1\.0\.846/);
  const mw = fs.readFileSync(path.join(root, 'middleware/withWorkspace.js'), 'utf8');
  assert.match(mw, /primeWorkspaceDocCache/);
  assert.match(mw, /inboxHydrateFailFast \|\| lightHtmlPreferCache/);
  const reviewsSvc = fs.readFileSync(path.join(root, 'services/businessReviews.js'), 'utf8');
  assert.match(reviewsSvc, /STORE_CACHE_TTL_MS/);
  assert.match(reviewsSvc, /_storeCache/);
});

test('Marketing Studio HTML never awaits getAllLeads (menu hops stay responsive)', () => {
  const dm = fs.readFileSync(path.join(root, 'routes/directMail.js'), 'utf8');
  assert.match(dm, /Warm leads only on HTML/);
  assert.match(dm, /peekCachedLeads/);
  const warmAt = dm.indexOf('Warm leads only on HTML');
  assert.ok(warmAt > 0);
  const htmlGet = dm.slice(warmAt, warmAt + 1800);
  assert.doesNotMatch(htmlGet, /await dbService\.getAllLeads/);
});

test('Backlinks HTML paints without awaiting agency DFS resolve', () => {
  const route = fs.readFileSync(path.join(root, 'routes/backlinks.js'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'views/backlinks.ejs'), 'utf8');
  assert.match(route, /pageLocalsLight/);
  assert.match(route, /status\.json/);
  assert.match(route, /projectsFromWorkspace/);
  assert.doesNotMatch(route, /res\.render\('backlinks', await pageLocals/);
  assert.match(view, /blDfsOffline/);
  assert.match(view, /\/backlinks\/status\.json/);
  assert.match(view, /loadDfsStatus/);
});

test('Remembered fix: menu hops never await cold getAllLeads / peel frost early', () => {
  const notifications = fs.readFileSync(path.join(root, 'routes/notifications.js'), 'utf8');
  const prospecting = fs.readFileSync(path.join(root, 'routes/prospecting.js'), 'utf8');
  const shellJs = fs.readFileSync(path.join(root, 'public/js/navbar-shell.js'), 'utf8');
  const navScripts = fs.readFileSync(path.join(root, 'views/partials/navbar_scripts.ejs'), 'utf8');
  const sched = fs.readFileSync(path.join(root, 'services/scheduler.js'), 'utf8');
  const db = fs.readFileSync(path.join(root, 'services/database.js'), 'utf8');
  const reviewsRoute = fs.readFileSync(path.join(root, 'routes/businessReviews.js'), 'utf8');
  const qaRoute = fs.readFileSync(path.join(root, 'routes/seoQa.js'), 'utf8');
  assert.match(notifications, /peekCachedLeads/);
  // Bell polls: warm-only. Never start cold listLeadsWithInboundEvents (locks SQLite).
  assert.match(notifications, /allowColdScan/);
  assert.match(notifications, /allowColdScan:\s*false/);
  assert.doesNotMatch(notifications, /Promise\.race/);
  // Notifications HTML is warm-only (no cold inbound/search scan on paint).
  assert.match(notifications, /Warm-only on HTML paint/);
  assert.doesNotMatch(notifications, /allowColdScan:\s*true/);
  assert.match(notifications, /if \(allowColdScan\)/);
  assert.match(notifications, /getAllSearches/);
  assert.match(prospecting, /leadsForPipelinePaint/);
  assert.match(prospecting, /peekCachedLeads/);
  assert.match(shellJs, /pure white void/);
  assert.match(navScripts, /_npShell === 'engagement'/);
  assert.match(sched, /90000/);
  assert.match(sched, /120000/);
  // Inbound cold path must keyset-page like getAllLeads (no one-shot .all()).
  const inboundChunk = db.slice(
    db.indexOf('async listLeadsWithInboundEvents'),
    db.indexOf('async listLeadsForEngagementInbox'),
  );
  assert.match(inboundChunk, /ORDER BY key DESC/);
  assert.match(inboundChunk, /LIMIT \?/);
  assert.match(inboundChunk, /cursorKey/);
  assert.doesNotMatch(reviewsRoute, /countLeadsListInflight/);
  assert.doesNotMatch(qaRoute, /countLeadsListInflight/);
});


test('reassignLeadsToFolder uses workspace-scoped getAllLeads', () => {
  const db = fs.readFileSync(path.join(root, 'services/database.js'), 'utf8');
  const start = db.indexOf('async reassignLeadsToFolder');
  assert.ok(start > 0);
  const chunk = db.slice(start, start + 900);
  assert.match(chunk, /getAllLeads\(/);
  assert.doesNotMatch(chunk, /const keys = kvList\('lead:'\)/);
});


test('folder_manager_section renders shell and tree', async () => {
  const express = require('express');
  const { buildFolderTree } = require('../services/folderTree');
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(root, 'views'));
  app.set('view options', { root: path.join(root, 'views') });
  const section = fs.readFileSync(
    path.join(root, 'views/partials/folder_manager_section.ejs'),
    'utf8',
  );
  // Nested partial includes are relative to partials/ — partials/help/... 404s the page.
  assert.match(section, /include\('help\/folder_manager_info'\)/);
  assert.doesNotMatch(section, /include\('partials\/help\/folder_manager_info'\)/);
  const render = (name, locals) =>
    new Promise((resolve, reject) => {
      app.render(name, { tradeFolderCount: 28, ...locals }, (err, html) =>
        err ? reject(err) : resolve(html),
      );
    });
  const shell = await render('partials/folder_manager_section', {
    foldersShell: true,
    folders: [],
    folderTree: { groups: [] },
    folderAggregateCounts: {},
    folderAggregateTags: {},
  });
  assert.match(shell, /Loading folders/);
  const folders = [
    { key: 'folder:ws:1', name: 'Businesses', jobType: 'maps_business', isPipelineDefault: true },
  ];
  const full = await render('partials/folder_manager_section', {
    foldersShell: false,
    folders,
    folderTree: buildFolderTree(folders),
    folderAggregateCounts: {},
    folderAggregateTags: {},
  });
  assert.match(full, /folderManagerSection/);
  assert.match(full, /Businesses/);
  assert.match(full, /folderManagerHydrateJson/);
});
