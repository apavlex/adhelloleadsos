/**
 * Signal Qualifier — pick criteria, load a folder, fill reviews / ads / BuiltWith / website live.
 */

const express = require('express');
const router = express.Router();
const dbService = require('../services/database');
const { CRITERIA } = require('../services/signalQualifier');
const { loadBoard, presentBoard, MAX_LEADS } = require('../services/signalQualifierStore');
const {
  runFill,
  stopFill,
  isRunning,
  healStaleJob,
  setCriteria,
  setFolder,
  loadFolderLeads,
} = require('../services/signalQualifierJob');
const { ensurePipelineFolders } = require('../services/pipelineFolders');
const { saveBoard } = require('../services/signalQualifierStore');

async function leadsMapForBoard(workspaceId, board) {
  const map = new Map();
  const keys = Array.isArray(board.leadKeys) ? board.leadKeys : [];
  if (!keys.length) return map;
  if (board.folderKey) {
    const { leads } = await loadFolderLeads(workspaceId, board.folderKey);
    leads.forEach((lead) => {
      if (lead && lead.key) map.set(String(lead.key), lead);
    });
  }
  for (const key of keys) {
    if (map.has(String(key))) continue;
    const full = String(key).startsWith('lead:') ? key : `lead:${key}`;
    const lead = (await dbService.getLead(full, workspaceId))
      || (await dbService.getLead(key, workspaceId));
    if (lead) map.set(String(lead.key || key), lead);
  }
  return map;
}

async function boardPayload(workspaceId) {
  let board = await loadBoard(workspaceId);
  const before = board.job && board.job.active;
  board = healStaleJob(board, workspaceId);
  if (before && board.job && !board.job.active) {
    try {
      await saveBoard(workspaceId, board);
    } catch (_) {
      /* ignore */
    }
  }
  const leadsByKey = await leadsMapForBoard(workspaceId, board);
  return presentBoard(board, leadsByKey);
}

router.get('/', async (req, res, next) => {
  try {
    await ensurePipelineFolders(req.workspaceId).catch(() => {});
    const folders = await dbService.listFolders(req.workspaceId);
    const board = await boardPayload(req.workspaceId);
    res.render('signal_qualifier', {
      title: 'Signal Qualifier',
      activePage: 'qualify',
      folders: Array.isArray(folders) ? folders : [],
      board,
      criteriaCatalog: CRITERIA,
      maxLeads: MAX_LEADS,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/board.json', async (req, res, next) => {
  try {
    const board = await boardPayload(req.workspaceId);
    res.json({ success: true, board, running: isRunning(req.workspaceId) });
  } catch (err) {
    next(err);
  }
});

router.post('/criteria', express.json(), async (req, res, next) => {
  try {
    if (isRunning(req.workspaceId)) {
      return res.status(409).json({ success: false, error: 'Wait for the current fill to finish.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    await setCriteria(req.workspaceId, body.criteria || body);
    const board = await boardPayload(req.workspaceId);
    res.json({ success: true, board });
  } catch (err) {
    next(err);
  }
});

router.post('/folder', express.json(), async (req, res, next) => {
  try {
    if (isRunning(req.workspaceId)) {
      return res.status(409).json({ success: false, error: 'Wait for the current fill to finish.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const folderKey = String(body.folderKey || body.folder || '').trim();
    if (!folderKey) {
      return res.status(400).json({ success: false, error: 'Pick a lead folder.' });
    }
    await setFolder(req.workspaceId, folderKey);
    const board = await boardPayload(req.workspaceId);
    res.json({ success: true, board });
  } catch (err) {
    next(err);
  }
});

router.post('/fill', express.json(), async (req, res, next) => {
  try {
    const started = await runFill(req.workspaceId);
    const board = await boardPayload(req.workspaceId);
    res.json({ success: true, ...started, board });
  } catch (err) {
    const status = err && (err.code === 'NO_LEADS' || err.code === 'NO_CRITERIA') ? 400 : 500;
    res.status(status).json({
      success: false,
      error: err && err.message ? err.message : 'Could not start fill.',
    });
  }
});

router.post('/stop', express.json(), async (req, res, next) => {
  try {
    await stopFill(req.workspaceId);
    res.json({ success: true, board: await boardPayload(req.workspaceId), running: false });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
