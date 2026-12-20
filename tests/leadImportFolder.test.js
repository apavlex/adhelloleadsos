const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-import-folder-'));
process.env.APP_DATA_DIR = tmpDataDir;

const test = require('node:test');
const assert = require('node:assert/strict');
const dbService = require('../services/database');
const { ensurePipelineFolders } = require('../services/pipelineFolders');
const {
  resolveLeadImportFolder,
  stampImportFolder,
  requestedImportFolderKey,
} = require('../services/leadImportFolder');

const WS = 'ws_import_folder';

test('CSV import files a lead into the chosen folder so folder counts include it', async () => {
  await ensurePipelineFolders(WS);
  const folder = await dbService.createFolder(WS, 'North Carolina Truckers', {
    parentFolderKey: '',
  });
  const destination = await resolveLeadImportFolder(WS, folder.key);
  assert.equal(destination.explicit, true);
  assert.equal(destination.folderKey, folder.key);

  const payload = stampImportFolder(
    { title: 'DMD Logistics LLC', workspaceId: WS, email: 'ops@dmd.example' },
    destination,
  );
  assert.equal(payload.folderKey, folder.key);
  assert.equal(payload.forceFolderKey, true);

  const saved = await dbService.saveLeadWithMeta(payload);
  const lead = await dbService.getLead(saved.key, WS);
  assert.equal(lead.folderKey, folder.key);

  const counts = await dbService.countLeadsByFolderKey(WS);
  assert.equal(counts[folder.key], 1);
});

test('import with no folder still files into Businesses', async () => {
  const destination = await resolveLeadImportFolder(WS, '');
  assert.equal(destination.explicit, false);
  assert.ok(destination.folderKey);
  const folder = await dbService.getFolder(WS, destination.folderKey);
  assert.equal(folder && folder.name, 'Businesses');
});

test('requested folder key comes from the upload body', () => {
  assert.equal(
    requestedImportFolderKey({ body: { folderKey: 'folder:nc' }, query: {} }),
    'folder:nc',
  );
});
