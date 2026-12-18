const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const ghlMedia = require('../services/ghlMedia');
const ghlClient = require('../services/ghlClient');

describe('ghlMedia', () => {
  it('findOrCreateMediaFolder reuses an existing folder name', async () => {
    const prevConfigured = ghlClient.isConfigured;
    const prevRequest = ghlClient.ghlRequest;
    const prevResolve = ghlClient.resolveConfig;
    ghlClient.isConfigured = () => true;
    ghlClient.resolveConfig = () => ({ apiKey: 'k', locationId: 'loc_1' });
    let posts = 0;
    ghlClient.ghlRequest = async (method, path) => {
      if (method === 'GET' && path === '/medias/files') {
        return { files: [{ id: 'f1', name: 'AdHello Designs', type: 'folder' }] };
      }
      if (method === 'POST' && path === '/medias/folder') {
        posts += 1;
        return { id: 'new' };
      }
      throw new Error(`unexpected ${method} ${path}`);
    };
    try {
      const folder = await ghlMedia.findOrCreateMediaFolder(
        { GHL_API_KEY: 'k', GHL_LOCATION_ID: 'loc_1' },
        'AdHello Designs',
      );
      assert.equal(folder.id, 'f1');
      assert.equal(folder.created, false);
      assert.equal(posts, 0);
    } finally {
      ghlClient.isConfigured = prevConfigured;
      ghlClient.ghlRequest = prevRequest;
      ghlClient.resolveConfig = prevResolve;
    }
  });

  it('uploadMediaFile posts multipart with file bytes', async () => {
    const prevConfigured = ghlClient.isConfigured;
    const prevResolve = ghlClient.resolveConfig;
    const prevFetch = global.fetch;
    ghlClient.isConfigured = () => true;
    ghlClient.resolveConfig = () => ({ apiKey: 'secret', locationId: 'loc_1' });
    let sawAuth = false;
    let sawMultipart = false;
    global.fetch = async (url, opts) => {
      assert.match(String(url), /medias\/upload-file/);
      sawAuth = String(opts.headers.Authorization || '').includes('secret');
      sawMultipart = opts.body && typeof opts.body.append === 'function';
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ fileId: 'fid_1', url: 'https://cdn.example/a.jpg' });
        },
      };
    };
    try {
      const out = await ghlMedia.uploadMediaFile(
        { GHL_API_KEY: 'secret', GHL_LOCATION_ID: 'loc_1' },
        {
          buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
          mimeType: 'image/jpeg',
          fileName: 'test.jpg',
          parentId: 'folder_1',
        },
      );
      assert.equal(out.fileId, 'fid_1');
      assert.equal(out.url, 'https://cdn.example/a.jpg');
      assert.equal(sawAuth, true);
      assert.equal(sawMultipart, true);
    } finally {
      ghlClient.isConfigured = prevConfigured;
      ghlClient.resolveConfig = prevResolve;
      global.fetch = prevFetch;
    }
  });
});
