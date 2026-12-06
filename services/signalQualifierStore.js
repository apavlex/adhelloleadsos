/**
 * Persist Signal Qualifier boards on the workspace document.
 */

const dbService = require('./database');
const {
  CRITERIA,
  normalizeCriteria,
  emptyCell,
  cellFromStoredLead,
  enabledCriteriaIds,
} = require('./signalQualifier');

const MAX_LEADS = 100;

function emptyJob() {
  return {
    active: false,
    index: 0,
    total: 0,
    label: '',
    error: '',
    startedAt: null,
    finishedAt: null,
  };
}

function emptyBoard(workspaceId) {
  return {
    workspaceId: String(workspaceId || ''),
    criteria: normalizeCriteria({}),
    folderKey: '',
    folderName: '',
    leadKeys: [],
    cells: {},
    job: emptyJob(),
    updatedAt: null,
  };
}

async function loadBoard(workspaceId) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return emptyBoard('');
  const ws = (await dbService.getWorkspace(wid)) || { id: wid };
  const raw = ws.signalQualifier && typeof ws.signalQualifier === 'object' ? ws.signalQualifier : {};
  return {
    ...emptyBoard(wid),
    ...raw,
    workspaceId: wid,
    criteria: normalizeCriteria(raw.criteria),
    folderKey: String(raw.folderKey || ''),
    folderName: String(raw.folderName || ''),
    leadKeys: Array.isArray(raw.leadKeys) ? raw.leadKeys.map(String).filter(Boolean).slice(0, MAX_LEADS) : [],
    cells: raw.cells && typeof raw.cells === 'object' ? raw.cells : {},
    job: { ...emptyJob(), ...(raw.job && typeof raw.job === 'object' ? raw.job : {}) },
    updatedAt: raw.updatedAt || null,
  };
}

async function saveBoard(workspaceId, board) {
  const wid = String(workspaceId || '').trim();
  const ws = (await dbService.getWorkspace(wid)) || { id: wid };
  const next = {
    workspaceId: wid,
    criteria: normalizeCriteria(board && board.criteria),
    folderKey: String((board && board.folderKey) || ''),
    folderName: String((board && board.folderName) || '').slice(0, 120),
    leadKeys: Array.isArray(board && board.leadKeys)
      ? board.leadKeys.map(String).filter(Boolean).slice(0, MAX_LEADS)
      : [],
    cells: (board && board.cells && typeof board.cells === 'object') ? board.cells : {},
    job: { ...emptyJob(), ...((board && board.job) || {}) },
    updatedAt: new Date().toISOString(),
  };
  await dbService.saveWorkspace(wid, { ...ws, id: wid, signalQualifier: next });
  return next;
}

function presentRow(lead, board) {
  const key = String((lead && lead.key) || '');
  const enabled = enabledCriteriaIds(board.criteria);
  const stored = (board.cells && board.cells[key]) || {};
  const cells = {};
  for (const id of enabled) {
    cells[id] = stored[id] && stored[id].status && stored[id].status !== 'pending'
      ? stored[id]
      : cellFromStoredLead(lead, id);
  }
  const passCount = enabled.filter((id) => cells[id] && cells[id].status === 'pass').length;
  return {
    key,
    title: (lead && (lead.title || lead.name)) || 'Lead',
    city: (lead && lead.city) || '',
    state: (lead && lead.state) || '',
    website: (lead && lead.website) || '',
    phone: (lead && lead.phone) || '',
    cells,
    passCount,
    total: enabled.length,
  };
}

function presentBoard(board, leadsByKey) {
  const enabled = enabledCriteriaIds(board.criteria);
  const columns = CRITERIA.filter((c) => enabled.includes(c.id));
  const rows = (board.leadKeys || [])
    .map((key) => presentRow(leadsByKey.get(String(key)) || { key }, board))
    .filter(Boolean);
  return {
    criteria: board.criteria,
    folderKey: board.folderKey,
    folderName: board.folderName,
    columns,
    allCriteria: CRITERIA,
    rows,
    job: board.job || emptyJob(),
    leadCount: rows.length,
    maxLeads: MAX_LEADS,
    updatedAt: board.updatedAt,
  };
}

module.exports = {
  MAX_LEADS,
  emptyBoard,
  emptyJob,
  loadBoard,
  saveBoard,
  presentBoard,
  presentRow,
};
