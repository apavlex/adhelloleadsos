/**
 * Go High Level sync — authenticated UI routes for push/pull.
 */

const express = require('express');
const router = express.Router();
const dbService = require('../services/database');
const workspaceIntegrations = require('../services/workspaceIntegrations');
const ghlSync = require('../services/ghlSync');
const ghlClient = require('../services/ghlClient');
const {
  getWorkspaceGhlSyncDirection,
  normalizeGhlSyncDirection,
} = require('../services/ghlSyncDirection');
const { patchLeadDispositionForGhlPush, appendPanelNoteBeforeGhlPush } = require('../services/ghlProspectSync');
const ghlSubaccounts = require('../services/ghlSubaccounts');
const teamActivity = require('../services/teamActivity');

async function saveWorkspaceGhlSyncDirection(workspaceId, direction) {
  const wid = workspaceId || 'default';
  const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
  const next = normalizeGhlSyncDirection(direction);
  await dbService.saveWorkspace(wid, {
    ...ws,
    ghlSyncDirection: next,
    ghlSyncDirectionUpdatedAt: new Date().toISOString(),
  });
  return next;
}

router.get('/status', async (req, res) => {
  try {
    const wid = req.workspaceId || 'default';
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
    const ws = await dbService.getWorkspace(wid);
    const status = ghlSync.statusFromEnv(integrationEnv);
    status.syncDirection = getWorkspaceGhlSyncDirection(ws);
    const verify = String(req.query.verify || '').trim() === '1';
    if (verify && status.configured) {
      try {
        const test = await ghlClient.testConnection(integrationEnv);
        status.connected = true;
        status.connectionMessage = test.message || 'Connected';
      } catch (e) {
        status.connected = false;
        status.connectionError = e && e.message ? e.message : 'Connection test failed';
      }
    }
    return res.json({
      success: true,
      workspaceId: wid,
      ...status,
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: e.message || 'status_failed' });
  }
});

router.post('/push', express.json(), async (req, res, next) => {
  try {
    const wid = req.workspaceId || 'default';
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
    if (!ghlClient.isConfigured(integrationEnv)) {
      return res.status(400).json({
        success: false,
        error:
          'GHL is not configured. Add API key and Location ID in Workspace → Integrations, then try Sync GHL again.',
      });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const disposition = String(body.disposition || '').trim().toLowerCase();
    const dispositionNotes = String(body.dispositionNotes || body.notes || '').trim();
    const pendingNote = String(body.pendingNote || body.syncNote || '').trim();
    const leadKeys = Array.isArray(body.leadKeys) ? body.leadKeys : [];
    let extraTagNames = Array.isArray(body.extraTagNames)
      ? body.extraTagNames.map((t) => String(t || '').trim()).filter(Boolean)
      : [];
    const focusMode =
      body.focusMode === true ||
      body.focusMode === '1' ||
      String(body.source || '').trim().toLowerCase() === 'focus';
    if (focusMode) {
      const focusTags = ghlClient.focusModeSyncTags();
      const seen = new Set(extraTagNames.map((t) => t.toLowerCase()));
      focusTags.forEach((t) => {
        if (!seen.has(String(t).toLowerCase())) {
          extraTagNames.push(t);
          seen.add(String(t).toLowerCase());
        }
      });
    }
    if (disposition && leadKeys.length) {
      for (const leadKey of leadKeys) {
        // eslint-disable-next-line no-await-in-loop
        await patchLeadDispositionForGhlPush({
          leadKey,
          code: disposition,
          notes: dispositionNotes,
          workspaceId: wid,
        });
      }
    } else if (pendingNote && leadKeys.length) {
      for (const leadKey of leadKeys) {
        // eslint-disable-next-line no-await-in-loop
        await appendPanelNoteBeforeGhlPush({
          leadKey,
          content: pendingNote,
          workspaceId: wid,
          by: teamActivity.authorLabel(req),
        });
      }
    }
    const result = await ghlSync.pushLeads({
      workspaceId: wid,
      integrationEnv,
      leadKeys: body.leadKeys,
      limit: body.limit,
      tagNoWebsite: body.tagNoWebsite === true || body.tagNoWebsite === '1',
      extraTagNames,
      syncedBy: teamActivity.authorLabel(req),
      // Opt-in only: single-lead Sync GHL still pushes notes, fields, and follow-up tasks.
      listSyncFast:
        body.listSyncFast === true ||
        body.listSyncFast === '1' ||
        body.focusListFast === true ||
        body.focusListFast === '1',
    });
    const { locationId } = ghlClient.resolveConfig(integrationEnv);
    const { ghlContactAppUrl, leadConnectorAppBaseUrl } = require('../services/ghlDeepLinks');
    const results = (Array.isArray(result.results) ? result.results : []).map((row) => {
      if (!row || !row.ok || !row.ghlContactId) return row;
      const openHref = ghlContactAppUrl({ locationId, contactId: row.ghlContactId }) || '';
      return openHref ? { ...row, openHref } : row;
    });
    const firstDial = results.find((row) => row && row.ok && row.openHref);
    const openHref =
      (firstDial && firstDial.openHref) ||
      (locationId ? `${leadConnectorAppBaseUrl()}/v2/location/${encodeURIComponent(locationId)}` : '') ||
      '';
    const requested = Array.isArray(body.leadKeys) ? body.leadKeys.filter(Boolean).length : 0;
    if (requested > 0 && result.pushed === 0) {
      const firstErr = results.find((r) => r && r.ok === false);
      return res.status(422).json({
        success: false,
        error: (firstErr && firstErr.error) || 'GHL sync failed for the requested lead.',
        locationId: locationId || '',
        openHref,
        ...result,
        results,
      });
    }
    return res.json({
      success: true,
      focusTagsApplied: extraTagNames,
      locationId: locationId || '',
      openHref,
      ...result,
      results,
    });
  } catch (e) {
    next(e);
  }
});

router.post('/pull', express.json(), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only workspace admins can sync from GHL.' });
    }
    const wid = req.workspaceId || 'default';
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await ghlSync.pullContacts({
      workspaceId: wid,
      integrationEnv,
      limit: body.limit,
      maxPages: body.maxPages,
      startAfterId: body.startAfterId,
    });
    return res.json({ success: true, ...result });
  } catch (e) {
    next(e);
  }
});

router.post('/sync', express.json(), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only workspace admins can sync with GHL.' });
    }
    const wid = req.workspaceId || 'default';
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const ws = await dbService.getWorkspace(wid);
    let direction = String(body.direction || '').trim().toLowerCase();
    if (!direction || direction === 'default') {
      direction = getWorkspaceGhlSyncDirection(ws);
    } else {
      direction = normalizeGhlSyncDirection(direction);
    }
    if (body.saveDirection === true || body.saveDirection === '1') {
      await saveWorkspaceGhlSyncDirection(wid, direction);
    }
    const opts = {
      workspaceId: wid,
      integrationEnv,
      direction,
      leadKeys: body.leadKeys,
      limit: body.limit,
      maxPages: body.maxPages,
      pushLimit: body.pushLimit,
      pullMaxPages: body.pullMaxPages,
    };
    const result = await ghlSync.runDirectionalSync(opts);
    return res.json({ success: true, syncDirection: direction, ...result });
  } catch (e) {
    next(e);
  }
});

router.post('/subaccounts', express.json(), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({
        success: false,
        error: 'Only workspace admins can create GHL sub-accounts.',
      });
    }
    const wid = req.workspaceId || 'default';
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const leadKeys = Array.isArray(body.leadKeys) ? body.leadKeys : [];
    if (!leadKeys.length) {
      return res.status(400).json({ success: false, error: 'Select at least one lead.' });
    }
    const result = await ghlSubaccounts.createSubaccountsForLeads({
      workspaceId: wid,
      integrationEnv,
      leadKeys,
    });
    const firstErr = (result.results || []).find((r) => r && r.ok === false);
    if (result.created === 0 && result.skipped === 0 && result.failed > 0) {
      return res.status(422).json({
        success: false,
        error: (firstErr && firstErr.error) || 'Could not create GHL sub-accounts.',
        ...result,
      });
    }
    return res.json({ success: true, ...result });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
