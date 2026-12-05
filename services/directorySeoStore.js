/**
 * Directory SEO projects on the workspace document.
 * Shape: workspace.directorySeo.projects[id]
 * Search Console tokens stay in this document and are stripped by toPublic.
 */

const crypto = require('crypto');
const dbService = require('./database');

function newId() {
  return `dseo_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function emptyBundle(workspaceId) {
  return {
    workspaceId: String(workspaceId || ''),
    projects: {},
    updatedAt: new Date().toISOString(),
  };
}

function emptyProject(workspaceId, patch) {
  const src = patch && typeof patch === 'object' ? patch : {};
  return {
    id: src.id || newId(),
    workspaceId: String(workspaceId || ''),
    domain: '',
    pageUrl: '',
    locationCode: 2840,
    languageCode: 'en',
    keywords: [],
    trackedKeywords: [],
    rankLatest: [],
    rankHistory: [],
    backlinksProjectId: '',
    backlinksSummary: null,
    referringDomains: [],
    anchors: [],
    competitors: [],
    competitorGaps: [],
    audit: null,
    gsc: null,
    gscReport: null,
    aiVisibility: null,
    promptResearch: [],
    promptResearchKeyword: '',
    promptExplorer: [],
    warnings: [],
    syncStatus: 'new',
    lastSyncedAt: null,
    reportAt: null,
  };
}

function publicGsc(gsc) {
  if (!gsc || typeof gsc !== 'object') return { connected: false, email: '', siteUrl: '', connectedAt: null };
  return {
    connected: !!(gsc.refreshToken || gsc.accessToken),
    email: gsc.email || '',
    siteUrl: gsc.siteUrl || '',
    connectedAt: gsc.connectedAt || null,
    sites: Array.isArray(gsc.sites)
      ? gsc.sites.map((s) => ({ siteUrl: s.siteUrl || '', permissionLevel: s.permissionLevel || '' }))
      : [],
  };
}

function visibleWarnings(warnings) {
  return (Array.isArray(warnings) ? warnings : []).filter((w) => {
    const text = String(w || '');
    return text && text.indexOf('the model returned an empty answer') === -1;
  });
}

function toPublic(project) {
  if (!project) return null;
  const { gsc, ...rest } = project;
  return { ...rest, warnings: visibleWarnings(rest.warnings), gsc: publicGsc(gsc) };
}

async function loadBundle(workspaceId) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return emptyBundle('');
  const ws = (await dbService.getWorkspace(wid)) || { id: wid };
  const bundle = ws.directorySeo && typeof ws.directorySeo === 'object' ? ws.directorySeo : emptyBundle(wid);
  return {
    workspaceId: wid,
    projects: bundle.projects && typeof bundle.projects === 'object' ? bundle.projects : {},
    updatedAt: bundle.updatedAt || null,
  };
}

async function saveBundle(workspaceId, bundle) {
  const wid = String(workspaceId || '').trim();
  const ws = (await dbService.getWorkspace(wid)) || { id: wid };
  const next = {
    workspaceId: wid,
    projects: (bundle && bundle.projects) || {},
    updatedAt: new Date().toISOString(),
  };
  await dbService.saveWorkspace(wid, { ...ws, id: wid, directorySeo: next });
  return next;
}

async function listProjects(workspaceId) {
  const bundle = await loadBundle(workspaceId);
  return Object.values(bundle.projects)
    .filter(Boolean)
    .map(toPublic)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

async function getProject(workspaceId, projectId) {
  const bundle = await loadBundle(workspaceId);
  return bundle.projects[String(projectId || '')] || null;
}

async function upsertProject(workspaceId, project) {
  const bundle = await loadBundle(workspaceId);
  const id = String((project && project.id) || newId());
  const prev = bundle.projects[id] || emptyProject(workspaceId, { id });
  const next = {
    ...prev,
    ...project,
    id,
    workspaceId: String(workspaceId),
    gsc: project && Object.prototype.hasOwnProperty.call(project, 'gsc') ? project.gsc : prev.gsc,
    updatedAt: new Date().toISOString(),
    createdAt: prev.createdAt || new Date().toISOString(),
  };
  bundle.projects[id] = next;
  await saveBundle(workspaceId, bundle);
  return next;
}

async function deleteProject(workspaceId, projectId) {
  const bundle = await loadBundle(workspaceId);
  const id = String(projectId || '');
  if (!bundle.projects[id]) return false;
  delete bundle.projects[id];
  await saveBundle(workspaceId, bundle);
  return true;
}

module.exports = {
  newId,
  emptyProject,
  publicGsc,
  toPublic,
  loadBundle,
  saveBundle,
  listProjects,
  getProject,
  upsertProject,
  deleteProject,
};
