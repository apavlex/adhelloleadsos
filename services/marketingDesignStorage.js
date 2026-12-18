/**
 * Workspace Marketing Studio design library — durable files + KV metadata.
 * Used by MCP (Grok / AI agents) and can mirror UI creative uploads.
 */
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const dbService = require('./database');
const { getCreativeStorageDir, creativePublicPath } = require('./marketingImageComposite');
const { safeImageFileName } = require('./googleDriveUpload');
const { DM_PLATFORMS } = require('./dmPlatforms');

const KV_PREFIX = 'mkt_design:';
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_LABEL = 160;

function designKvKey(workspaceId, designId) {
  return `${KV_PREFIX}${String(workspaceId || '').trim()}:${String(designId || '').trim()}`;
}

function sanitizeWid(workspaceId) {
  return String(workspaceId || 'default')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_') || 'default';
}

function newDesignId() {
  return `mds_${crypto.randomBytes(8).toString('hex')}`;
}

function detectImageKind(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return { ext: 'jpg', contentType: 'image/jpeg' };
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return { ext: 'gif', contentType: 'image/gif' };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

function parseStored(raw) {
  if (!raw) return null;
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object' || !obj.id) return null;
    return obj;
  } catch (_) {
    return null;
  }
}

function publicUrlForFilename(filename, preferApiRoute) {
  const name = path.basename(String(filename || ''));
  if (!name) return '';
  if (preferApiRoute) return creativePublicPath(name);
  return `/uploads/creative/${name}`;
}

function absoluteUrl(baseUrl, relativePath) {
  const rel = String(relativePath || '').trim();
  if (!rel) return '';
  if (/^https?:\/\//i.test(rel)) return rel;
  const base = String(baseUrl || process.env.BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (!base) return rel;
  return rel.startsWith('/') ? `${base}${rel}` : `${base}/${rel}`;
}

async function writeDesignBuffer(workspaceId, buffer, { ext, fileNameHint, prefix }) {
  if (!buffer || !buffer.length) throw new Error('Image buffer is empty.');
  if (buffer.length > MAX_BYTES) throw new Error('Image is too large (max 12 MB).');
  const kind = detectImageKind(buffer);
  if (!kind) throw new Error('File is not a valid JPEG, PNG, GIF, or WebP image.');
  const wid = sanitizeWid(workspaceId);
  const useExt = `.${ext || kind.ext}`;
  let filename;
  if (fileNameHint) {
    const safe = safeImageFileName(fileNameHint);
    const stem = path.basename(safe, path.extname(safe)).slice(0, 80) || 'design';
    filename = `${wid}_${stem}_${Date.now()}${useExt}`;
  } else {
    const stem = String(prefix || 'design')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40) || 'design';
    filename = `${wid}_${stem}_${Date.now()}${useExt}`;
  }

  const dirs = [
    { abs: getCreativeStorageDir(), relative: creativePublicPath(filename), preferApi: true },
    {
      abs: path.join(process.cwd(), 'public', 'uploads', 'creative'),
      relative: `/uploads/creative/${filename}`,
      preferApi: false,
    },
  ];
  let lastErr = null;
  for (const dir of dirs) {
    try {
      await fs.mkdir(dir.abs, { recursive: true });
      await fs.writeFile(path.join(dir.abs, filename), buffer);
      return {
        filename,
        relativePath: dir.relative,
        mimeType: kind.contentType,
        size: buffer.length,
        absPath: path.join(dir.abs, filename),
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Could not save design image.');
}

async function readLocalCreative(pathname, workspaceId) {
  const filename = path.basename(String(pathname || '').split('?')[0]);
  if (!filename || !/\.(jpe?g|png|gif|webp)$/i.test(filename)) {
    throw new Error('Invalid design filename.');
  }
  const wid = sanitizeWid(workspaceId);
  if (!filename.startsWith(`${wid}_`)) {
    throw new Error('Design file does not belong to this workspace.');
  }
  const candidates = [
    path.join(getCreativeStorageDir(), filename),
    path.join(process.cwd(), 'public', 'uploads', 'creative', filename),
  ];
  for (const abs of candidates) {
    try {
      const buffer = await fs.readFile(abs);
      if (!buffer.length) continue;
      const kind = detectImageKind(buffer);
      if (!kind) continue;
      return { buffer, contentType: kind.contentType, ext: kind.ext, filename, absPath: abs };
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
  throw new Error('Design file not found on disk.');
}

async function resolveImageBuffer(workspaceId, { imageUrl, imageBase64, mimeType }) {
  const b64 = String(imageBase64 || '').trim();
  if (b64) {
    const cleaned = b64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    let buffer;
    try {
      buffer = Buffer.from(cleaned, 'base64');
    } catch (_) {
      throw new Error('image_base64 is not valid base64.');
    }
    if (!buffer.length) throw new Error('image_base64 decoded empty.');
    if (buffer.length > MAX_BYTES) throw new Error('Image is too large (max 12 MB).');
    const kind = detectImageKind(buffer);
    if (!kind) throw new Error('image_base64 is not a valid image.');
    if (mimeType && !String(mimeType).startsWith('image/')) {
      throw new Error('mime_type must be an image/* type.');
    }
    return { buffer, contentType: kind.contentType, ext: kind.ext };
  }

  const raw = String(imageUrl || '').trim();
  if (!raw) throw new Error('Pass image_url or image_base64.');

  let pathname = '';
  try {
    if (/^https?:\/\//i.test(raw)) pathname = new URL(raw).pathname;
    else if (raw.startsWith('/')) pathname = raw.split('?')[0];
  } catch (_) {
    pathname = '';
  }

  if (
    pathname.startsWith('/uploads/creative/') ||
    pathname.startsWith('/direct-mail/api/creative/')
  ) {
    try {
      return await readLocalCreative(pathname, workspaceId);
    } catch (err) {
      if (!/^https?:\/\//i.test(raw)) throw err;
      // Fall through to HTTP for absolute URLs when local miss.
    }
  }

  if (!/^https?:\/\//i.test(raw)) {
    throw new Error('image_url must be an http(s) URL or a /uploads/creative/… path.');
  }

  const res = await fetch(raw, {
    redirect: 'follow',
    headers: { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
  });
  if (!res.ok) throw new Error(`Could not fetch image (${res.status}).`);
  const headerType = String(res.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (headerType && !/^image\//.test(headerType) && headerType !== 'application/octet-stream') {
    throw new Error(`URL did not return an image (got ${headerType}).`);
  }
  const ab = await res.arrayBuffer();
  const buffer = Buffer.from(ab);
  if (!buffer.length) throw new Error('Image download was empty.');
  if (buffer.length > MAX_BYTES) throw new Error('Image is too large (max 12 MB).');
  const kind = detectImageKind(buffer);
  if (!kind) throw new Error('Downloaded file is not a valid image.');
  return { buffer, contentType: kind.contentType, ext: kind.ext };
}

function normalizePlatform(platform) {
  const id = String(platform || '').trim();
  if (!id) return '';
  if (DM_PLATFORMS && DM_PLATFORMS[id]) return id;
  throw new Error(`Unknown platform "${id}". Use get_marketing_studio_status for ids.`);
}

function toPublicDesign(doc, baseUrl) {
  if (!doc) return null;
  const relativePath = doc.relativePath || publicUrlForFilename(doc.filename, true);
  return {
    id: doc.id,
    label: doc.label || '',
    platform: doc.platform || '',
    slot: doc.slot || 'front',
    file_name: doc.fileName || doc.filename || '',
    mime_type: doc.mimeType || 'image/jpeg',
    size: doc.size || 0,
    image_url: relativePath,
    image_absolute_url: absoluteUrl(baseUrl, relativePath),
    created_at: doc.createdAt || null,
    created_by: doc.createdBy || null,
    ghl: doc.ghl
      ? {
          file_id: doc.ghl.fileId || null,
          url: doc.ghl.url || null,
          folder_id: doc.ghl.folderId || null,
          folder_name: doc.ghl.folderName || null,
          synced_at: doc.ghl.syncedAt || null,
        }
      : null,
  };
}

async function saveDesign(workspaceId, opts = {}) {
  const wid = String(workspaceId || '').trim() || 'default';
  const resolved = await resolveImageBuffer(wid, {
    imageUrl: opts.imageUrl || opts.image_url,
    imageBase64: opts.imageBase64 || opts.image_base64,
    mimeType: opts.mimeType || opts.mime_type,
  });
  const platform = normalizePlatform(opts.platform);
  const slot = String(opts.slot || 'front').toLowerCase() === 'back' ? 'back' : 'front';
  const label = String(opts.label || opts.name || '')
    .trim()
    .slice(0, MAX_LABEL);
  const written = await writeDesignBuffer(wid, resolved.buffer, {
    ext: resolved.ext,
    fileNameHint: opts.fileName || opts.file_name,
    prefix: platform ? `design_${platform}` : 'design',
  });
  const id = newDesignId();
  const doc = {
    id,
    workspaceId: wid,
    filename: written.filename,
    fileName: written.filename,
    relativePath: written.relativePath,
    mimeType: written.mimeType,
    size: written.size,
    label,
    platform,
    slot,
    createdAt: new Date().toISOString(),
    createdBy: String(opts.createdBy || opts.userEmail || '').trim().toLowerCase() || null,
    ghl: null,
  };
  dbService.setKvSync(designKvKey(wid, id), doc);
  return doc;
}

async function getDesign(workspaceId, designId) {
  const wid = String(workspaceId || '').trim();
  const id = String(designId || '').trim();
  if (!wid || !id) return null;
  return parseStored(dbService.getKvSync(designKvKey(wid, id)));
}

async function listDesigns(workspaceId, { limit = 50 } = {}) {
  const wid = String(workspaceId || '').trim();
  const prefix = `${KV_PREFIX}${wid}:`;
  const keys = dbService.listKvKeysSync(prefix) || [];
  const rows = [];
  for (const key of keys) {
    const doc = parseStored(dbService.getKvSync(key));
    if (doc && doc.id) rows.push(doc);
  }
  rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const lim = Math.min(100, Math.max(1, Number(limit) || 50));
  return rows.slice(0, lim);
}

async function loadDesignBuffer(workspaceId, designId) {
  const doc = await getDesign(workspaceId, designId);
  if (!doc) throw new Error('Design not found.');
  const local = await readLocalCreative(doc.relativePath || doc.filename, workspaceId);
  return { doc, ...local };
}

async function patchDesignGhl(workspaceId, designId, ghlMeta) {
  const doc = await getDesign(workspaceId, designId);
  if (!doc) throw new Error('Design not found.');
  doc.ghl = {
    fileId: ghlMeta.fileId || null,
    url: ghlMeta.url || null,
    folderId: ghlMeta.folderId || null,
    folderName: ghlMeta.folderName || null,
    syncedAt: new Date().toISOString(),
  };
  dbService.setKvSync(designKvKey(workspaceId, designId), doc);
  return doc;
}

async function deleteDesign(workspaceId, designId) {
  const doc = await getDesign(workspaceId, designId);
  if (!doc) return { deleted: false };
  try {
    const local = await readLocalCreative(doc.relativePath || doc.filename, workspaceId);
    await fs.unlink(local.absPath).catch(() => {});
  } catch (_) {
    /* file may already be gone */
  }
  dbService.deleteKvSync(designKvKey(workspaceId, designId));
  return { deleted: true, id: designId };
}

module.exports = {
  MAX_BYTES,
  DEFAULT_GHL_FOLDER_NAME: 'AdHello Designs',
  saveDesign,
  getDesign,
  listDesigns,
  loadDesignBuffer,
  patchDesignGhl,
  deleteDesign,
  toPublicDesign,
  absoluteUrl,
  detectImageKind,
  resolveImageBuffer,
};
