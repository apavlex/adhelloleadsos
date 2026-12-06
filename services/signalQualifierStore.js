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
  websiteUrl,
  googleMapsHref,
  contactValue,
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

function resolveCell(lead, storedCell, id) {
  const fromLead = cellFromStoredLead(lead, id);
  if (!storedCell || !storedCell.status || storedCell.status === 'pending') return fromLead;
  // Replace vague "Stack found" placeholders when the lead now has real tech tags.
  if (
    id === 'builtWith' &&
    fromLead.status === 'pass' &&
    (/stack found/i.test(String(storedCell.label || '')) || !String(storedCell.detail || '').trim())
  ) {
    return fromLead;
  }
  return storedCell;
}

function presentRow(lead, board) {
  const key = String((lead && lead.key) || '');
  const enabled = enabledCriteriaIds(board.criteria);
  const stored = (board.cells && board.cells[key]) || {};
  const cells = {};
  for (const id of enabled) {
    cells[id] = resolveCell(lead, stored[id], id);
  }
  const passCount = enabled.filter((id) => cells[id] && cells[id].status === 'pass').length;
  const site = websiteUrl(lead) || contactValue(lead && lead.website);
  const phone = contactValue(lead && lead.phone);
  const email = contactValue(lead && lead.email);
  const googleHref = googleMapsHref(lead);
  const builtWithUrl = contactValue(lead && lead.builtWithUrl);
  return {
    key,
    title: (lead && (lead.title || lead.name)) || 'Lead',
    city: contactValue(lead && lead.city),
    state: contactValue(lead && lead.state),
    address: contactValue(lead && lead.address),
    website: site,
    websiteHref: site,
    phone,
    email,
    googleHref,
    googleUrl: googleHref,
    builtWithUrl,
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
