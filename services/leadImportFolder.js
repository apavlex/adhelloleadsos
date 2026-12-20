/**
 * CSV / Drive imports used to save leads with no folderKey, so Folder manager
 * stayed at 0 even after the pipeline showed the imported rows.
 */

const dbService = require('./database');
const { folderKeyForJobType } = require('./pipelineFolders');
const { JOB_TYPES } = require('./scrapeJobTypes');

function requestedImportFolderKey(req, extra) {
  const fromExtra = extra && extra.folderKey != null ? String(extra.folderKey).trim() : '';
  if (fromExtra) return fromExtra;
  const body = req && req.body && typeof req.body === 'object' ? req.body : {};
  const query = req && req.query && typeof req.query === 'object' ? req.query : {};
  return String(body.folderKey || query.folderKey || '').trim();
}

/**
 * @returns {Promise<{ folderKey: string, explicit: boolean }>}
 */
async function resolveLeadImportFolder(workspaceId, requestedKey) {
  const requested = String(requestedKey || '').trim();
  if (requested) {
    const folder = await dbService.getFolder(workspaceId, requested);
    if (folder) {
      return { folderKey: String(folder.key || requested).trim(), explicit: true };
    }
  }
  const fallback = await folderKeyForJobType(workspaceId, JOB_TYPES.MAPS_BUSINESS);
  return { folderKey: String(fallback || '').trim(), explicit: false };
}

function stampImportFolder(payload, destination) {
  const next = payload && typeof payload === 'object' ? payload : {};
  const folderKey = destination && destination.folderKey ? String(destination.folderKey).trim() : '';
  if (!folderKey) return next;
  next.folderKey = folderKey;
  if (destination.explicit) next.forceFolderKey = true;
  return next;
}

module.exports = {
  requestedImportFolderKey,
  resolveLeadImportFolder,
  stampImportFolder,
};
