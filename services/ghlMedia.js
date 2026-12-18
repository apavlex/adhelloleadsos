/**
 * Go High Level Media Library helpers (sub-account drive / media storage).
 * Requires medias.readonly / medias.write on the location token.
 */
const ghlClient = require('./ghlClient');

const DEFAULT_FOLDER_NAME = 'AdHello Designs';
const GHL_MEDIA_VERSION = '2021-07-28';

function locationIdFrom(env) {
  const cfg = ghlClient.resolveConfig(env);
  return String(cfg.locationId || '').trim();
}

/**
 * List media files or folders.
 * @param {object} integrationEnv
 * @param {{ type?: 'file'|'folder', parentId?: string, query?: string, limit?: number }} [opts]
 */
async function listMediaFiles(integrationEnv, opts = {}) {
  if (!ghlClient.isConfigured(integrationEnv)) {
    throw new Error('GHL is not connected. Add API key + location ID under Workspace → Integrations.');
  }
  const query = {
    type: opts.type || undefined,
    parentId: opts.parentId || undefined,
    query: opts.query || undefined,
    limit: opts.limit != null ? String(opts.limit) : undefined,
    sortBy: opts.sortBy || undefined,
    sortOrder: opts.sortOrder || undefined,
  };
  const data = await ghlClient.ghlRequest('GET', '/medias/files', {
    integrationEnv,
    query,
    apiVersion: GHL_MEDIA_VERSION,
  });
  const files = (data && (data.files || data.medias || data.data)) || [];
  return Array.isArray(files) ? files : [];
}

/**
 * Find a root (or parent) folder by exact name, or create it.
 * @returns {Promise<{ id: string, name: string, created: boolean }>}
 */
async function findOrCreateMediaFolder(integrationEnv, folderName, { parentId } = {}) {
  if (!ghlClient.isConfigured(integrationEnv)) {
    throw new Error('GHL is not connected. Add API key + location ID under Workspace → Integrations.');
  }
  const name = String(folderName || DEFAULT_FOLDER_NAME).trim() || DEFAULT_FOLDER_NAME;
  const loc = locationIdFrom(integrationEnv);
  if (!loc) throw new Error('GHL location ID is not configured.');

  const files = await listMediaFiles(integrationEnv, {
    type: 'folder',
    parentId: parentId || undefined,
    query: name,
    limit: 100,
  });
  const hit = files.find((f) => {
    const n = String((f && (f.name || f.fileName)) || '').trim();
    const type = String((f && f.type) || '').toLowerCase();
    const isFolder = !type || type === 'folder';
    const sameParent =
      !parentId ||
      String(f.parentId || f.parent_id || '') === String(parentId) ||
      f.parentId == null;
    return isFolder && n.toLowerCase() === name.toLowerCase() && sameParent;
  });
  if (hit && (hit.id || hit._id)) {
    return { id: String(hit.id || hit._id), name: String(hit.name || name), created: false };
  }

  const created = await ghlClient.ghlRequest('POST', '/medias/folder', {
    integrationEnv,
    apiVersion: GHL_MEDIA_VERSION,
    body: {
      altId: loc,
      altType: 'location',
      name,
      ...(parentId ? { parentId: String(parentId) } : {}),
    },
  });
  const id = String((created && (created.id || created._id || created.folderId)) || '').trim();
  if (!id) throw new Error('GHL created a folder but returned no id.');
  return { id, name, created: true };
}

/**
 * Upload a file into Media Library via multipart (binary) or hosted URL.
 * Prefer buffer when the creative is only on this host; use hosted+fileUrl when public.
 */
async function uploadMediaFile(
  integrationEnv,
  { buffer, mimeType, fileName, parentId, fileUrl, hosted = false } = {},
) {
  if (!ghlClient.isConfigured(integrationEnv)) {
    throw new Error('GHL is not connected. Add API key + location ID under Workspace → Integrations.');
  }
  const cfg = ghlClient.resolveConfig(integrationEnv);
  const apiKey = cfg.apiKey;
  if (!apiKey || apiKey === 'trial-disabled') {
    throw new Error('GHL API key is not configured.');
  }

  const name = String(fileName || 'AdHello_Design.jpg').trim() || 'AdHello_Design.jpg';
  const useHosted = !!hosted && !!String(fileUrl || '').trim();
  if (!useHosted && (!buffer || !buffer.length)) {
    throw new Error('Pass a file buffer or hosted fileUrl.');
  }
  if (buffer && buffer.length > 25 * 1024 * 1024) {
    throw new Error('GHL media uploads are limited to 25 MB for non-video files.');
  }

  const form = new FormData();
  form.append('name', name);
  if (parentId) form.append('parentId', String(parentId));
  if (useHosted) {
    form.append('hosted', 'true');
    form.append('fileUrl', String(fileUrl).trim());
  } else {
    const type = String(mimeType || 'image/jpeg').trim() || 'image/jpeg';
    const blob = new Blob([buffer], { type });
    form.append('file', blob, name);
  }

  const url = 'https://services.leadconnectorhq.com/medias/upload-file';
  const maxAttempts = 4;
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let res;
    try {
      // eslint-disable-next-line no-await-in-loop
      res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Version: GHL_MEDIA_VERSION,
          Accept: 'application/json',
        },
        body: form,
      });
    } catch (err) {
      lastErr = err;
      break;
    }
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      data = { raw: text };
    }
    if (res.ok) {
      return {
        fileId: String(data.fileId || data.id || data._id || '').trim() || null,
        url: String(data.url || data.fileUrl || '').trim() || null,
        raw: data,
      };
    }
    if (res.status === 429 && attempt < maxAttempts - 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      continue;
    }
    const msg =
      (data && (data.message || data.error || data.msg)) || `GHL media upload failed (${res.status})`;
    let errText = typeof msg === 'string' ? msg : JSON.stringify(msg);
    if (/scope|unauthorized|forbidden|medias\.write/i.test(errText) || res.status === 401 || res.status === 403) {
      errText =
        'GHL media upload needs medias.write on this sub-account token. ' +
        'Update the Private Integration scopes (medias.readonly + medias.write), then retry.';
    }
    const err = new Error(errText);
    err.status = res.status;
    throw err;
  }
  throw lastErr || new Error('GHL media upload failed.');
}

module.exports = {
  DEFAULT_FOLDER_NAME,
  listMediaFiles,
  findOrCreateMediaFolder,
  uploadMediaFile,
};
