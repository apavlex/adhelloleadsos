const express = require('express');
const router = express.Router();

const dbService = require('../services/database');
const { isSqliteBusyError } = require('../lib/isSqliteBusyError');
const pipelineStagesService = require('../services/pipelineStagesService');
const { filterLeadsForRequest, userEmail } = require('../services/workspaceService');
const { buildDriveImportBundle } = require('../services/googleDriveAccess');
const {
  displayStatus,
  applyLeadListFilters,
  mapLeadPipelineBootstrap,
  normalizeLeadListFilters,
  leadListFilterQuerySuffix,
  excludeOutreachFolderLeads,
  isCsvImported,
  hasUsableWebsite,
  buildLeadSearchContext,
  buildPipelineCategoryOptions,
} = require('../services/leadListFilters');
const { normalizeProspectingSettings } = require('../services/prospectGapLabels');
const teamActivity = require('../services/teamActivity');
const { listAutomationsForWorkspace } = require('../services/automationsRegistry');
const {
  ensurePipelineFolders,
  maybeMigrateLegacyFolders,
} = require('../services/pipelineFolders');
const { TRADE_FOLDERS } = require('../services/tradeFoldersCatalog');
const { attachMapsSearchLinks } = require('../services/folderSearchPreset');
const { getWorkspaceIcp } = require('../services/workspaceIcp');
const {
  buildFolderTree,
  buildFolderPickerTree,
  folderKeysIncludingDescendants,
  buildFolderAggregateCounts,
  buildFolderAggregateTags,
  sortFolderTreeByLeadCount,
} = require('../services/folderTree');
const { SCRIPT_LIBRARY, SCRIPT_LIBRARY_KEYS } = require('../services/salesConstants');
const salesScriptsStorage = require('../services/salesScriptsStorage');
const { buildOutreachLibrary } = require('../services/outreachChannelScripts');
const { resolveScriptSignOffProfile, applySenderPlaceholdersDeep } = require('../services/scriptPlaceholders');
const { normalizeLeadForPanel } = require('../services/leadPanelNormalize');
const { LMV_PROSPECTING_METHODS } = require('../config/lmvProspectingMethods');
const { normalizeBoards, cardSummaryLines } = require('../services/opportunityBoards');

/** Same ordering as localeCompare(b, undefined, { sensitivity: 'base' }) without a new collator per compare. */
const TITLE_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' });

/** First-paint HTML rows — remaining rows load via /prospecting/table-rows. */
const PIPELINE_SSR_ROW_CAP = Math.min(
  200,
  Math.max(25, parseInt(process.env.PIPELINE_SSR_ROW_CAP || '50', 10) || 50),
);

/** Warm-only lead list for Pipeline HTML — never start a cold scan on paint. */
async function leadsForPipelinePaint(wid) {
  const warm =
    typeof dbService.peekCachedLeads === 'function' ? dbService.peekCachedLeads(wid) : null;
  // Do not schedule deferred getAllLeads — it contended with the next menu hop.
  return warm || [];
}

/**
 * Max leads embedded as window.INITIAL_SAVED_LEADS.
 * Includes the SSR table slice plus on-board leads (kanban), hard-capped for HTML size.
 */
const PIPELINE_BOOTSTRAP_CAP = Math.min(
  800,
  Math.max(
    PIPELINE_SSR_ROW_CAP,
    parseInt(process.env.PIPELINE_BOOTSTRAP_CAP || '150', 10) || 150,
  ),
);

router.get('/', async (req, res, next) => {
  try {
    const tab = String(req.query.tab || 'pipeline').toLowerCase();
    if (tab === 'touches') {
      return res.redirect(302, '/reports?tab=tracker');
    }
    const safeTab = ['queue', 'pipeline', 'folders'].includes(tab) ? tab : 'pipeline';
    const wid = req.workspaceId;

    // Queue does not need every lead. A cold getAllLeads held the server and left
    // this page (and the next menu taps) on the full-screen spinner.
    if (safeTab === 'queue') {
      const scheduleSuccess = req.query.scheduleSuccess === 'true';
      const allSchedules = await dbService.listSchedules();
      const schedulesSorted = allSchedules
        .filter((s) => (s.workspaceId || 'default') === wid)
        .sort((a, b) => {
          const t = (s) => {
            const x = Date.parse(String(s.scheduledRunAt || ''));
            return Number.isFinite(x) ? x : Infinity;
          };
          const cmp = t(a) - t(b);
          if (cmp !== 0) return cmp;
          return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
        });
      const { automations, summary } = await listAutomationsForWorkspace(wid, { light: true });
      const queueOutreachAutomations = automations.filter((a) => a.type === 'outreach');
      return res.render('prospecting', {
        title: 'Prospecting | Agency OS',
        activePage: 'prospecting',
        tab: 'queue',
        schedules: schedulesSorted,
        scheduleSuccess,
        queueOutreachAutomations,
        queueOutreachSummary: {
          running: queueOutreachAutomations.filter((a) => a.status === 'running').length,
          paused: queueOutreachAutomations.filter((a) => a.status === 'paused').length,
          enrolled: summary && summary.enrolled ? summary.enrolled : queueOutreachAutomations.reduce(
            (sum, a) => sum + (Number(a.leadsEnrolled) || 0),
            0,
          ),
        },
        canManageWorkspace: req.canManageWorkspace,
      });
    }

    // Folders: true shell-first (same pattern as Reviews/Q&A). Even listFoldersLite is a
    // sync SQLite .all() — under Directory/lead writers it parked the HTML hop behind
    // busy_timeout=5s and Folders never opened. Paint chrome now; hydrate from
    // /prospecting/folders-inbox.json (+ counts.json).
    if (safeTab === 'folders') {
      res.set('Cache-Control', 'private, no-store');
      res.set('Server-Timing', 'folders;dur=0');
      return res.render('folders_manager_lite', {
        title: 'Folders | Agency OS',
        activePage: 'prospecting',
        tab: 'folders',
        foldersManagerPage: true,
        folders: [],
        folderTree: { groups: [] },
        folderAggregateCounts: {},
        folderShell: true,
        folderCountsPending: true,
        canManageWorkspace: req.canManageWorkspace,
      });
    }

    // Pipeline folder views (Folders → Open, or default Businesses) load leads by folderKey
    // in SQL — never wait on a full getAllLeads scan that leaves the folder looking empty.
    const folderKeyFromQuery = String(req.query.folderKey || '').trim();
    const pipelineWantsFullScan =
      !!String(req.query.q || '').trim() ||
      !!String(req.query.workedBy || '').trim() ||
      req.query.includeFoldered === '1' ||
      req.query.includeFoldered === 'true' ||
      String(req.query.origin || '').trim().toLowerCase() === 'csv';
    const openFolderScoped =
      safeTab === 'pipeline' &&
      !pipelineWantsFullScan &&
      typeof dbService.listLeadsByFolderKeys === 'function';

    let all;
    let foldersInitial;
    let tags;
    let wsRaw;
    let folders;
    let folderTree;
    let scopedFolderKey = folderKeyFromQuery;
    /** Warm cache miss — HTML must not claim empty; client hydrates /table-rows. */
    let pipelinePaintPending = false;
    if (openFolderScoped) {
      // Prefer lite folders + warm leads on first paint. listLeadsByFolderKeys parses
      // every lead in the Businesses tree and froze menu hops when the folder was large.
      // Remaining rows still load via /prospecting/table-rows.
      const foldersPromise =
        typeof dbService.listFoldersLite === 'function'
          ? dbService.listFoldersLite(wid)
          : dbService.listFolders(wid);
      [foldersInitial, tags, wsRaw] = await Promise.all([
        foldersPromise,
        dbService.listTags(wid),
        Promise.resolve(req.workspace || null).then((cached) =>
          cached || dbService.getWorkspace(wid),
        ),
      ]);
      folders = Array.isArray(foldersInitial) ? foldersInitial : [];
      folderTree = buildFolderTree(folders);
      if (!scopedFolderKey) {
        const bizFolder = folders.find(
          (f) => f && f.jobType === 'maps_business' && f.isPipelineDefault,
        );
        if (bizFolder && bizFolder.key) scopedFolderKey = String(bizFolder.key);
      }
      // Warm cache only on HTML — never start a folder-key cold scan on menu paint.
      // If warm is empty, mark paint pending so the client hydrates via /table-rows
      // instead of showing a false “No leads in folder” empty state.
      all = await leadsForPipelinePaint(wid);
      if (scopedFolderKey && Array.isArray(all) && all.length) {
        const scopedKeys =
          folderKeysIncludingDescendants(folderTree, scopedFolderKey) ||
          new Set([scopedFolderKey]);
        all = all.filter((l) => l && scopedKeys.has(String(l.folderKey || '')));
      }
      if (!Array.isArray(all) || !all.length) pipelinePaintPending = true;
    } else {
      const [warmOrCold, foldersInitialRows, tagsRows, wsDoc] = await Promise.all([
        leadsForPipelinePaint(wid),
        ensurePipelineFolders(wid),
        dbService.listTags(wid),
        dbService.getWorkspace(wid),
      ]);
      all = warmOrCold;
      if (!Array.isArray(all) || !all.length) pipelinePaintPending = true;
      foldersInitial = foldersInitialRows;
      tags = tagsRows;
      wsRaw = wsDoc;
      folders = foldersInitial;
      const migrated = await maybeMigrateLegacyFolders(wid, folders);
      folders = migrated.folders;
      folderTree = buildFolderTree(folders);
    }
    const visible = filterLeadsForRequest(req, all);
    const pipelineVisible = excludeOutreachFolderLeads(visible);
    const folderPickerTree = buildFolderPickerTree(
      folderTree,
      folderKeyFromQuery || scopedFolderKey || '',
    );
    const ws = wsRaw;
    const workspaceProspecting = normalizeProspectingSettings(ws && ws.prospecting);
    const opportunityNormalized = normalizeBoards(ws && ws.opportunityBoards);
    if (ws && opportunityNormalized.created) {
      ws.opportunityBoards = opportunityNormalized.boards;
      await dbService.saveWorkspace(wid, ws);
    }
    const opportunityBoards = opportunityNormalized.boards;

    const scheduleSuccess = req.query.scheduleSuccess === 'true';
    let schedulesSorted = [];
    let queueOutreachAutomations = [];
    let queueOutreachSummary = { running: 0, paused: 0, enrolled: 0 };
    if (safeTab === 'queue') {
      const allSchedules = await dbService.listSchedules();
      const schedules = allSchedules.filter((s) => (s.workspaceId || 'default') === wid);
      schedulesSorted = [...schedules].sort((a, b) => {
        const t = (s) => {
          const x = Date.parse(String(s.scheduledRunAt || ''));
          return Number.isFinite(x) ? x : Infinity;
        };
        const cmp = t(a) - t(b);
        if (cmp !== 0) return cmp;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });

      const { automations, summary } = await listAutomationsForWorkspace(wid);
      queueOutreachAutomations = automations.filter((a) => a.type === 'outreach');
      queueOutreachSummary = {
        running: queueOutreachAutomations.filter((a) => a.status === 'running').length,
        paused: queueOutreachAutomations.filter((a) => a.status === 'paused').length,
        enrolled: queueOutreachAutomations.reduce(
          (sum, a) => sum + (Number(a.leadsEnrolled) || 0),
          0,
        ),
      };
    }

    const leadListFilters = normalizeLeadListFilters(req.query);
    const hasGlobalSearch = !!String(leadListFilters.q || '').trim();
    const hasWorkedBy = !!String(leadListFilters.workedBy || '').trim();
    teamActivity.attachWorkedByKeys(leadListFilters, wid);
    // Apply default Businesses folder in-process — avoid a second full page load via redirect.
    if (
      safeTab === 'pipeline' &&
      !String(leadListFilters.folderKey || '').trim() &&
      !String(leadListFilters.origin || '').trim() &&
      !hasGlobalSearch &&
      !hasWorkedBy &&
      req.query.includeFoldered !== '1' &&
      req.query.includeFoldered !== 'true'
    ) {
      const bizFolder = folders.find(
        (f) => f && f.jobType === 'maps_business' && f.isPipelineDefault,
      );
      if (bizFolder && bizFolder.key) {
        leadListFilters.folderKey = String(bizFolder.key);
      }
    }
    const originIsCsv =
      String(leadListFilters.origin || '').trim().toLowerCase() === 'csv';
    // CSV imports are usually unfiled (or outside maps Businesses). ANDing the
    // default Businesses folder with origin=csv falsely empties the list.
    if (originIsCsv && String(leadListFilters.folderKey || '').trim()) {
      const folderForCsv = folders.find(
        (f) => f && String(f.key) === String(leadListFilters.folderKey).trim(),
      );
      if (
        !folderForCsv ||
        folderForCsv.isPipelineDefault ||
        folderForCsv.jobType === 'maps_business'
      ) {
        delete leadListFilters.folderKey;
      }
    }
    const includeFoldered =
      req.query.includeFoldered === '1' ||
      req.query.includeFoldered === 'true' ||
      hasGlobalSearch ||
      hasWorkedBy ||
      originIsCsv;
    const activeFolderKey = String(leadListFilters.folderKey || '').trim();
    const folderKeys = activeFolderKey
      ? folderKeysIncludingDescendants(folderTree, activeFolderKey)
      : null;
    if (folderKeys) leadListFilters.folderKeys = folderKeys;
    if (hasGlobalSearch) {
      leadListFilters.searchContext = buildLeadSearchContext(tags, folders, { workspace: ws });
    }
    const folderMembers = folderKeys
      ? visible.filter((l) => folderKeys.has(String(l.folderKey || '').trim()))
      : null;
    const pipelineBase =
      folderMembers != null
        ? folderMembers
        : includeFoldered
          ? visible
          : pipelineVisible;

    const sourceFilter = String(req.query.source || 'all').toLowerCase();
    let leads = pipelineBase;
    if (sourceFilter === 'inbound') {
      leads = pipelineBase.filter((l) => l.source && l.source.startsWith('adhello_'));
    } else if (sourceFilter === 'cold') {
      leads = pipelineBase.filter((l) => !l.source || !l.source.startsWith('adhello_'));
    }

    leads = applyLeadListFilters(leads, leadListFilters);

    const activeFolder = folders.find((f) => f && String(f.key) === activeFolderKey);
    const originFilter = String(leadListFilters.origin || '').trim().toLowerCase();
    const isBusinessesView =
      (activeFolder && activeFolder.jobType === 'maps_business') ||
      originFilter === 'maps_business' ||
      originFilter === 'maps' ||
      originFilter === 'business';
    const isPermitsView =
      (activeFolder && activeFolder.jobType === 'permits') ||
      originFilter === 'permits' ||
      originFilter === 'permit_stack' ||
      String(req.query.preset || '').trim().toLowerCase() === 'permits';
    if (isBusinessesView) {
      leads.sort((a, b) => {
        const ha = hasUsableWebsite(a) ? 1 : 0;
        const hb = hasUsableWebsite(b) ? 1 : 0;
        if (ha !== hb) return ha - hb;
        return TITLE_COLLATOR.compare(String(a.title || ''), String(b.title || ''));
      });
    }

    const leadsFilterSuffix = leadListFilterQuerySuffix(leadListFilters);

    const statusUniq = new Map();
    pipelineBase.forEach((l) => {
      const d = displayStatus(l.status);
      statusUniq.set(String(d).toLowerCase(), d);
    });
    const pipelineStatusOptions = Array.from(statusUniq.values()).sort((a, b) => a.localeCompare(b));
    const pipelineCategoryOptions = buildPipelineCategoryOptions(pipelineBase);

    const leadSourceCounts = {
      all: pipelineBase.length,
      cold: pipelineBase.filter((l) => !l.source || !l.source.startsWith('adhello_')).length,
      inbound: pipelineBase.filter((l) => l.source && l.source.startsWith('adhello_')).length,
    };

    const email = userEmail(req);
    // Folders/queue don't need Drive picker OAuth or full stage decoration — skip for faster first paint.
    const needPipelineDecorate = safeTab === 'pipeline';
    const [stageRows, driveImport] = await Promise.all([
      needPipelineDecorate
        ? pipelineStagesService.ensureWorkspaceStagesSeeded(wid)
        : Promise.resolve([]),
      needPipelineDecorate ? buildDriveImportBundle(req, email) : Promise.resolve(null),
    ]);
    const pipelineStages = pipelineStagesService.stagesForKanban(stageRows);

    const pipelineLeadsTotal = leads.length;
    const ssrCap = needPipelineDecorate
      ? Math.min(PIPELINE_SSR_ROW_CAP, pipelineLeadsTotal)
      : 0;
    // Normalize + stage-resolve only what we ship in HTML / bootstrap paths that need it.
    const decorateLead = (l) => {
      const normalized = normalizeLeadForPanel(l);
      const sid = pipelineStagesService.resolveStageIdForLead(normalized, stageRows);
      return {
        ...normalized,
        stageId: sid,
        pipelineStage: pipelineStagesService.stageIndex1Based(stageRows, sid),
      };
    };
    const ssrLeads = needPipelineDecorate ? leads.slice(0, ssrCap).map(decorateLead) : [];
    // Cap bootstrap: SSR slice + on-board leads (for kanban), not the entire filtered folder.
    let bootstrapSource = [];
    if (needPipelineDecorate) {
      const byKey = new Map();
      const addBootstrap = (l) => {
        if (!l || !l.key || byKey.has(l.key)) return;
        const sid = pipelineStagesService.resolveStageIdForLead(l, stageRows);
        byKey.set(l.key, {
          ...l,
          stageId: sid,
          pipelineStage: pipelineStagesService.stageIndex1Based(stageRows, sid),
        });
      };
      leads.slice(0, ssrCap).forEach(addBootstrap);
      for (const l of leads) {
        if (byKey.size >= PIPELINE_BOOTSTRAP_CAP) break;
        if (l && l.onPipelineBoard) addBootstrap(l);
      }
      // Prefer keeping SSR order first, then extra board leads.
      bootstrapSource = Array.from(byKey.values()).slice(0, PIPELINE_BOOTSTRAP_CAP);
    }
    leads = ssrLeads;

    let importNotice = null;
    if (
      ['imported', 'skipped', 'failed', 'rows', 'created', 'updated', 'rawRows', 'rejected'].some(
        (k) => req.query[k] != null && req.query[k] !== ''
      )
    ) {
      const rowsQ = parseInt(req.query.rows, 10);
      const createdQ = parseInt(req.query.created, 10);
      const updatedQ = parseInt(req.query.updated, 10);
      const rawRowsQ = parseInt(req.query.rawRows, 10);
      const rejectedQ = parseInt(req.query.rejected, 10);
      importNotice = {
        imported: Math.max(0, parseInt(req.query.imported, 10) || 0),
        skipped: Math.max(0, parseInt(req.query.skipped, 10) || 0),
        failed: Math.max(0, parseInt(req.query.failed, 10) || 0),
        rows: Number.isNaN(rowsQ) ? null : rowsQ,
        created: Number.isNaN(createdQ) ? null : createdQ,
        updated: Number.isNaN(updatedQ) ? null : updatedQ,
        rawRows: Number.isNaN(rawRowsQ) ? null : rawRowsQ,
        rejected: Number.isNaN(rejectedQ) ? null : rejectedQ,
      };
    }

    const importError =
      typeof req.query.importError === 'string' && req.query.importError.trim()
        ? req.query.importError.trim()
        : null;

    let pipelineMigrateNotice = null;
    if (req.query.pipelineMigrate === '1') {
      pipelineMigrateNotice = {
        total: Math.max(0, parseInt(req.query.migrated, 10) || 0),
        maps: Math.max(0, parseInt(req.query.maps, 10) || 0),
        mobileHomes: Math.max(0, parseInt(req.query.mh, 10) || 0),
        realEstate: Math.max(0, parseInt(req.query.re, 10) || 0),
        skipped: Math.max(0, parseInt(req.query.skipped, 10) || 0),
      };
    }

    // queueListLeads / folderListLeads are only consumed by outreach.ejs — not prospecting.
    // Building them here bloated Folder manager HTML with every lead in the workspace.
    const queueListLeads = [];
    const folderListLeads = [];
    const leadBootstrapLeads =
      safeTab === 'pipeline' ? bootstrapSource.map(mapLeadPipelineBootstrap) : [];
    const opportunityBoardLeads =
      safeTab === 'pipeline'
        ? visible
            .filter((lead) => lead && String(lead.opportunityPipelineId || '').trim())
            .slice(0, PIPELINE_BOOTSTRAP_CAP)
            .map((lead) => {
              const sid = pipelineStagesService.resolveStageIdForLead(lead, stageRows);
              const staged = {
                ...lead,
                stageId: sid,
                pipelineStage: pipelineStagesService.stageIndex1Based(stageRows, sid),
              };
              return { ...mapLeadPipelineBootstrap(staged), oppCard: cardSummaryLines(lead) };
            })
        : [];

    const directFolderCounts = {};
    if (safeTab === 'folders') {
      for (const lead of visible) {
        const fk = String(lead.folderKey || '').trim();
        if (!fk) continue;
        directFolderCounts[fk] = (directFolderCounts[fk] || 0) + 1;
      }
    }
    const folderAggregateCounts =
      safeTab === 'folders' ? buildFolderAggregateCounts(folderTree, directFolderCounts) : {};
    // Keep name order from buildFolderTree — client "Organize by leads" toggles lead-count sort.

    const activeTagCatalog = tags.filter((t) => t && t.isActive !== false);
    const tagCatalogByKey = Object.fromEntries(
      activeTagCatalog.map((t) => [
        t.key,
        { key: t.key, name: t.name, color: t.color || '#94a3b8' },
      ])
    );
    const tagLookup = { ...tagCatalogByKey };
    for (const t of activeTagCatalog) {
      const suffix = String(t.key || '').replace(/^tag:[^:]+:/, '');
      if (suffix && !tagLookup[suffix]) {
        tagLookup[suffix] = tagCatalogByKey[t.key];
      }
    }
    const directFolderTagKeys = {};
    if (safeTab === 'folders') {
      for (const lead of visible) {
        const fk = String(lead.folderKey || '').trim();
        if (!fk) continue;
        for (const tk of dbService.normalizeTagKeys(lead.tags)) {
          const hit = tagLookup[tk] || tagLookup[String(tk).replace(/^tag:[^:]+:/, '')];
          if (!hit) continue;
          if (!directFolderTagKeys[fk]) directFolderTagKeys[fk] = new Set();
          directFolderTagKeys[fk].add(hit.key);
        }
      }
    }
    const folderAggregateTags =
      safeTab === 'folders'
        ? buildFolderAggregateTags(folderTree, directFolderTagKeys, tagCatalogByKey)
        : {};

    const mergedScriptLibrary = salesScriptsStorage.buildMergedScriptLibrary(ws, SCRIPT_LIBRARY);
    const offerKeys = salesScriptsStorage.getWorkspaceScriptKeys(ws, SCRIPT_LIBRARY);
    const scriptLibraryOfferPicklist = offerKeys.map((k) => ({
      key: k,
      label: (mergedScriptLibrary[k] && mergedScriptLibrary[k].label) || k,
    }));
    const outreachChannelLibrary = applySenderPlaceholdersDeep(
      buildOutreachLibrary(mergedScriptLibrary, offerKeys),
      resolveScriptSignOffProfile({ user: req.user, workspace: ws }),
    );

    const folderedLeadCount = visible.filter((l) => String(l.folderKey || '').trim()).length;
    const totalVisibleLeadCount = visible.length;
    const csvImportLeadCount = visible.filter(isCsvImported).length;
    const unfiledLeadCount = pipelineVisible.length;

    res.render('prospecting', {
      title: 'Prospecting | Agency OS',
      activePage: 'prospecting',
      tab: safeTab,
      leadCount: unfiledLeadCount,
      unfiledLeadCount,
      totalVisibleLeadCount,
      folderedLeadCount,
      csvImportLeadCount,
      includeFoldered,
      activeFolderKey,
      isBusinessesView,
      isPermitsView,
      folders,
      folderTree,
      folderAggregateCounts,
      folderAggregateTags,
      folderPickerTree,
      tradeFolderCount: TRADE_FOLDERS.length,
      tags,
      schedules: schedulesSorted,
      scheduleSuccess,
      queueOutreachAutomations,
      queueOutreachSummary,
      queueListLeads,
      folderListLeads,
      leads,
      leadBootstrapLeads,
      sourceFilter,
      leadSourceCounts,
      leadListFilters,
      leadsFilterSuffix,
      folderFromQuery: !!String(req.query.folderKey || '').trim(),
      teamMembers: teamActivity.memberDirectory(req.workspace, []).map((m) => ({
        email: m.email,
        label: m.email === String(email || '').toLowerCase() ? 'Me' : `${teamActivity.displayName(m)}${m.isBot ? ' (AI)' : ''}`,
      })),
      pipelineStatusOptions,
      pipelineCategoryOptions,
      importNotice,
      importError,
      pipelineMigrateNotice,
      pipelineStages,
      opportunityBoards,
      opportunityBoardLeads,
      scriptLibraryOfferPicklist,
      outreachChannelLibrary,
      lmvProspectingMethods: LMV_PROSPECTING_METHODS,
      sequenceTemplates: req.app.locals.sequenceTemplates || [],
      canManageWorkspace: req.canManageWorkspace,
      driveImport,
      workspaceProspecting,
      pipelineLeadsTotal: safeTab === 'pipeline' ? pipelineLeadsTotal : leads.length,
      pipelineSsrOffset: 0,
      // Warm-empty paint: force hasMore so Open folder hydrates instead of a false empty state.
      pipelineSsrHasMore:
        safeTab === 'pipeline' && (pipelinePaintPending || pipelineLeadsTotal > ssrCap),
      pipelinePaintPending: safeTab === 'pipeline' && pipelinePaintPending,
      pipelineRowsQuery:
        safeTab === 'pipeline'
          ? [
              'tab=pipeline',
              sourceFilter && sourceFilter !== 'all' ? `source=${encodeURIComponent(sourceFilter)}` : '',
              includeFoldered ? 'includeFoldered=1' : '',
              leadsFilterSuffix ? leadsFilterSuffix.replace(/^&/, '') : '',
            ]
              .filter(Boolean)
              .join('&')
          : '',
    });
  } catch (e) {
    next(e);
  }
});

function slimFoldersForInbox(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((f) => ({
      key: f && f.key,
      name: (f && f.name) || 'Folder',
      parentFolderKey: (f && f.parentFolderKey) || '',
      jobType: (f && f.jobType) || '',
      isPipelineDefault: !!(f && f.isPipelineDefault),
      isTradeFolder: !!(f && f.isTradeFolder),
      tradeSlug: (f && f.tradeSlug) || '',
      mapsQuery: (f && f.mapsQuery) || '',
      mapsUrl: (f && f.mapsUrl) || '',
    }))
    .filter((f) => f.key);
}

function slimFolderGroupsForInbox(folderTree) {
  return ((folderTree && folderTree.groups) || []).map((group) => ({
    key: group.key || '',
    name: group.name || 'Folders',
    jobType: group.jobType || '',
    isSystem: !!group.isSystem,
    folder: group.folder && group.folder.key
      ? {
          key: group.folder.key,
          name: group.folder.name || 'Folder',
          jobType: group.folder.jobType || '',
          isPipelineDefault: !!group.folder.isPipelineDefault,
          mapsQuery: group.folder.mapsQuery || '',
          mapsUrl: group.folder.mapsUrl || '',
        }
      : null,
    childRows: (group.childRows || [])
      .map((row) => {
        const f = row && row.folder;
        if (!f || !f.key) return null;
        return {
          depth: row.depth || 1,
          folder: {
            key: f.key,
            name: f.name || 'Folder',
            jobType: f.jobType || '',
            tradeSlug: f.tradeSlug || '',
            parentFolderKey: f.parentFolderKey || '',
            isPipelineDefault: !!f.isPipelineDefault,
            isTradeFolder: !!f.isTradeFolder,
            mapsQuery: f.mapsQuery || '',
            mapsUrl: f.mapsUrl || '',
          },
        };
      })
      .filter(Boolean),
  }));
}

/**
 * Folders tree hydrate — HTML is shell-only; this is the first SQLite hit.
 * failFast so a contended Directory write returns pending instead of hanging.
 */
router.get('/folders-inbox.json', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const wid = req.workspaceId;
    let folders = [];
    try {
      folders =
        typeof dbService.listFoldersLite === 'function'
          ? await dbService.listFoldersLite(wid, { failFast: true })
          : await dbService.listFolders(wid);
    } catch (err) {
      if (isSqliteBusyError(err)) {
        return res.status(503).json({
          success: false,
          pending: true,
          error: 'Folders temporarily busy — retrying…',
        });
      }
      console.warn('[prospecting] folders-inbox list failed:', err && err.message);
      folders = [];
    }
    folders = slimFoldersForInbox(
      attachMapsSearchLinks(folders, getWorkspaceIcp(req.workspace))
    );
    if (!folders.some((f) => f && f.isPipelineDefault)) {
      try {
        const seeded = await ensurePipelineFolders(wid);
        folders = slimFoldersForInbox(
          attachMapsSearchLinks(seeded, getWorkspaceIcp(req.workspace))
        );
      } catch (err) {
        if (isSqliteBusyError(err)) {
          return res.status(503).json({
            success: false,
            pending: true,
            error: 'Folders temporarily busy — retrying…',
          });
        }
        console.warn('[prospecting] folders-inbox seed failed:', err && err.message);
      }
    }
    let folderTree = { groups: [] };
    try {
      folderTree = buildFolderTree(folders);
    } catch (err) {
      console.warn('[prospecting] folders-inbox tree failed:', err && err.message);
    }
    return res.json({
      success: true,
      folders,
      groups: slimFolderGroupsForInbox(folderTree),
    });
  } catch (e) {
    if (isSqliteBusyError(e)) {
      return res.status(503).json({
        success: false,
        pending: true,
        error: 'Folders temporarily busy — retrying…',
      });
    }
    next(e);
  }
});

/**
 * Lead counts for Folders lite — separate from HTML/tree hydrate so the menu hop
 * never waits on a sync GROUP BY over every lead.
 */
router.get('/folder-counts.json', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const wid = req.workspaceId;
    let folders = [];
    try {
      folders =
        typeof dbService.listFoldersLite === 'function'
          ? await dbService.listFoldersLite(wid, { failFast: true })
          : await dbService.listFolders(wid);
    } catch (err) {
      if (isSqliteBusyError(err)) {
        return res.status(503).json({
          success: false,
          pending: true,
          error: 'Folder counts temporarily busy — retrying…',
        });
      }
      console.warn('[prospecting] folder-counts folders failed:', err && err.message);
      folders = [];
    }
    folders = slimFoldersForInbox(folders);
    let direct = {};
    try {
      if (typeof dbService.countLeadsByFolderKey === 'function') {
        direct = await dbService.countLeadsByFolderKey(wid);
      }
    } catch (err) {
      if (isSqliteBusyError(err)) {
        return res.status(503).json({
          success: false,
          pending: true,
          error: 'Folder counts temporarily busy — retrying…',
        });
      }
      console.warn('[prospecting] folder-counts count failed:', err && err.message);
      direct = {};
    }
    const folderTree = buildFolderTree(folders);
    const counts = buildFolderAggregateCounts(folderTree, direct && typeof direct === 'object' ? direct : {});
    return res.json({ success: true, counts, direct: direct && typeof direct === 'object' ? direct : {} });
  } catch (e) {
    if (isSqliteBusyError(e)) {
      return res.status(503).json({
        success: false,
        pending: true,
        error: 'Folder counts temporarily busy — retrying…',
      });
    }
    next(e);
  }
});

/**
 * Folder manager HTML fragment for shell hydrate.
 * listFolders only — no hygiene / lead scan (those blocked every menu hop).
 */
router.get('/folders-section', async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    const folders = await dbService.listFolders(wid);
    const folderTree = buildFolderTree(folders);
    const folderPickerTree = buildFolderPickerTree(
      folderTree,
      String(req.query.folderKey || '').trim(),
    );
    res.set('Cache-Control', 'no-store');
    return res.render('partials/folder_manager_section', {
      foldersShell: false,
      folders,
      folderTree,
      folderPickerTree,
      folderAggregateCounts: {},
      folderAggregateTags: {},
      tradeFolderCount: TRADE_FOLDERS.length,
      layout: false,
    });
  } catch (e) {
    next(e);
  }
});

/**
 * Resolve the same lead set the pipeline table / Load more uses.
 * Shared by /table-rows and /lead-keys.json so Select all matches the visible list.
 */
async function resolvePipelineListLeads(req) {
  const wid = req.workspaceId;
  const folderKeyFromQuery = String(req.query.folderKey || '').trim();
  const pipelineWantsFullScan =
    !!String(req.query.q || '').trim() ||
    !!String(req.query.workedBy || '').trim() ||
    req.query.includeFoldered === '1' ||
    req.query.includeFoldered === 'true' ||
    String(req.query.origin || '').trim().toLowerCase() === 'csv';
  const openFolderScoped =
    !pipelineWantsFullScan && typeof dbService.listLeadsByFolderKeys === 'function';

  let all;
  let folders;
  let folderTree;
  let tags;
  let stageRows;
  let ws;
  let scopedFolderKey = folderKeyFromQuery;
  if (openFolderScoped) {
    let foldersInitial;
    [foldersInitial, tags, stageRows, ws] = await Promise.all([
      dbService.listFolders(wid),
      dbService.listTags(wid),
      pipelineStagesService.ensureWorkspaceStagesSeeded(wid),
      dbService.getWorkspace(wid),
    ]);
    folders = Array.isArray(foldersInitial) ? foldersInitial : [];
    folderTree = buildFolderTree(folders);
    if (!scopedFolderKey) {
      const bizFolder = folders.find(
        (f) => f && f.jobType === 'maps_business' && f.isPipelineDefault,
      );
      if (bizFolder && bizFolder.key) scopedFolderKey = String(bizFolder.key);
    }
    if (scopedFolderKey) {
      const scopedKeys =
        folderKeysIncludingDescendants(folderTree, scopedFolderKey) ||
        new Set([scopedFolderKey]);
      all = await dbService.listLeadsByFolderKeys(wid, scopedKeys);
    } else {
      all = await dbService.getAllLeads(wid);
    }
  } else {
    let foldersInitial;
    [all, foldersInitial, tags, stageRows, ws] = await Promise.all([
      dbService.getAllLeads(wid),
      ensurePipelineFolders(wid),
      dbService.listTags(wid),
      pipelineStagesService.ensureWorkspaceStagesSeeded(wid),
      dbService.getWorkspace(wid),
    ]);
    const migrated = await maybeMigrateLegacyFolders(wid, foldersInitial);
    folders = migrated.folders;
    folderTree = buildFolderTree(folders);
  }
  const visible = filterLeadsForRequest(req, all);
  const pipelineVisible = excludeOutreachFolderLeads(visible);

  const leadListFilters = normalizeLeadListFilters(req.query);
  const hasGlobalSearch = !!String(leadListFilters.q || '').trim();
  const hasWorkedBy = !!String(leadListFilters.workedBy || '').trim();
  teamActivity.attachWorkedByKeys(leadListFilters, wid);
  if (!String(leadListFilters.folderKey || '').trim() && scopedFolderKey) {
    leadListFilters.folderKey = scopedFolderKey;
  } else if (
    !openFolderScoped &&
    !String(leadListFilters.folderKey || '').trim() &&
    !String(leadListFilters.origin || '').trim() &&
    !hasGlobalSearch &&
    !hasWorkedBy &&
    req.query.includeFoldered !== '1' &&
    req.query.includeFoldered !== 'true'
  ) {
    const bizFolder = folders.find(
      (f) => f && f.jobType === 'maps_business' && f.isPipelineDefault,
    );
    if (bizFolder && bizFolder.key) {
      leadListFilters.folderKey = String(bizFolder.key);
    }
  }
  const originIsCsv = String(leadListFilters.origin || '').trim().toLowerCase() === 'csv';
  // CSV imports are usually unfiled (or outside maps Businesses). ANDing the
  // default Businesses folder with origin=csv falsely empties the list.
  if (originIsCsv && String(leadListFilters.folderKey || '').trim()) {
    const folderForCsv = folders.find(
      (f) => f && String(f.key) === String(leadListFilters.folderKey).trim(),
    );
    if (
      !folderForCsv ||
      folderForCsv.isPipelineDefault ||
      folderForCsv.jobType === 'maps_business'
    ) {
      delete leadListFilters.folderKey;
    }
  }
  const includeFoldered =
    req.query.includeFoldered === '1' ||
    req.query.includeFoldered === 'true' ||
    hasGlobalSearch ||
    hasWorkedBy ||
    originIsCsv;
  const activeFolderKey = String(leadListFilters.folderKey || '').trim();
  const folderKeys = activeFolderKey
    ? folderKeysIncludingDescendants(folderTree, activeFolderKey)
    : null;
  if (folderKeys) leadListFilters.folderKeys = folderKeys;
  if (hasGlobalSearch) {
    leadListFilters.searchContext = buildLeadSearchContext(tags, folders, { workspace: ws });
  }
  const folderMembers = folderKeys
    ? visible.filter((l) => folderKeys.has(String(l.folderKey || '').trim()))
    : null;
  const pipelineBase =
    folderMembers != null ? folderMembers : includeFoldered ? visible : pipelineVisible;

  const sourceFilter = String(req.query.source || 'all').toLowerCase();
  let leads = pipelineBase;
  if (sourceFilter === 'inbound') {
    leads = pipelineBase.filter((l) => l.source && l.source.startsWith('adhello_'));
  } else if (sourceFilter === 'cold') {
    leads = pipelineBase.filter((l) => !l.source || !l.source.startsWith('adhello_'));
  }
  leads = applyLeadListFilters(leads, leadListFilters);

  const activeFolder = folders.find((f) => f && String(f.key) === activeFolderKey);
  const originFilter = String(leadListFilters.origin || '').trim().toLowerCase();
  const isBusinessesView =
    (activeFolder && activeFolder.jobType === 'maps_business') ||
    originFilter === 'maps_business' ||
    originFilter === 'maps' ||
    originFilter === 'business';
  if (isBusinessesView) {
    leads.sort((a, b) => {
      const ha = hasUsableWebsite(a) ? 1 : 0;
      const hb = hasUsableWebsite(b) ? 1 : 0;
      if (ha !== hb) return ha - hb;
      return TITLE_COLLATOR.compare(String(a.title || ''), String(b.title || ''));
    });
  }

  return { leads, folders, tags, stageRows, ws, activeFolderKey };
}

/**
 * HTML fragment of additional pipeline table rows (Load more).
 * Query: offset, limit, same filters as /prospecting?tab=pipeline.
 */
router.get('/table-rows', async (req, res, next) => {
  try {
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const limit = Math.min(
      200,
      Math.max(1, parseInt(req.query.limit, 10) || PIPELINE_SSR_ROW_CAP),
    );

    const { leads, tags, stageRows, ws } = await resolvePipelineListLeads(req);
    const total = leads.length;
    const slice = leads.slice(offset, offset + limit).map((l) => {
      const normalized = normalizeLeadForPanel(l);
      const sid = pipelineStagesService.resolveStageIdForLead(normalized, stageRows);
      return {
        ...normalized,
        stageId: sid,
        pipelineStage: pipelineStagesService.stageIndex1Based(stageRows, sid),
      };
    });
    const pipelineStages = pipelineStagesService.stagesForKanban(stageRows);
    const nextOffset = offset + slice.length;
    const hasMore = nextOffset < total;

    res.set({
      'Cache-Control': 'private, no-store',
      'X-Pipeline-Total': String(total),
      'X-Pipeline-Offset': String(offset),
      'X-Pipeline-Next-Offset': String(nextOffset),
      'X-Pipeline-Has-More': hasMore ? '1' : '0',
      'X-Pipeline-Count': String(slice.length),
    });
    res.render('partials/pipeline_lead_rows', {
      leads: slice,
      pipelineStages,
      tags,
      rowIndexOffset: offset,
      workspaceProspecting: normalizeProspectingSettings(ws && ws.prospecting),
    });
  } catch (e) {
    next(e);
  }
});

/**
 * JSON lead keys for the current pipeline list (Select all).
 * Same filters as /table-rows — includes folder descendants and list filters.
 */
router.get('/lead-keys.json', async (req, res, next) => {
  try {
    const maxLeads = Math.min(
      10000,
      Math.max(1, parseInt(req.query.max, 10) || 10000),
    );
    const { leads, activeFolderKey } = await resolvePipelineListLeads(req);
    const keys = [
      ...new Set(
        (Array.isArray(leads) ? leads : [])
          .map((l) => String((l && l.key) || '').trim())
          .filter(Boolean),
      ),
    ].slice(0, maxLeads);
    res.set({ 'Cache-Control': 'private, no-store' });
    res.json({
      success: true,
      folderKey: activeFolderKey || '',
      leadKeys: keys,
      leadCount: keys.length,
      total: Array.isArray(leads) ? leads.length : keys.length,
      capped: keys.length >= maxLeads && (Array.isArray(leads) ? leads.length : 0) > keys.length,
      maxLeads,
      purpose: 'select',
    });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
