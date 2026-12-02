const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-rename-'));

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const dbService = require('../services/database');
const { ensurePipelineFolders } = require('../services/pipelineFolders');
const { buildFolderTree } = require('../services/folderTree');

const WID = 'ws_folder_rename';

describe('folder manager names', () => {
  it('renames a category and files a new folder under it', async () => {
    const seeded = await ensurePipelineFolders(WID);
    const biz = seeded.find((f) => f && f.jobType === 'maps_business' && f.isPipelineDefault);
    assert.ok(biz);

    const renamed = await dbService.renameFolder(WID, biz.key, 'Local businesses');
    assert.equal(renamed.name, 'Local businesses');
    assert.equal(renamed.isPipelineDefault, true);
    assert.equal(renamed.jobType, 'maps_business');

    const again = await ensurePipelineFolders(WID);
    const still = again.filter((f) => f && f.jobType === 'maps_business' && f.isPipelineDefault);
    assert.equal(still.length, 1);
    assert.equal(still[0].name, 'Local businesses');

    const created = await dbService.createFolder(WID, 'HVAC Phoenix', {
      parentFolderKey: biz.key,
      jobType: 'maps_business',
    });
    const named = await dbService.renameFolder(WID, created.key, 'HVAC — Phoenix');
    assert.equal(named.name, 'HVAC — Phoenix');

    const tree = buildFolderTree(await dbService.listFolders(WID));
    const group = tree.groups.find((g) => g.folder && g.folder.key === biz.key);
    assert.ok(group);
    assert.equal(group.name, 'Local businesses');
    assert.ok((group.childRows || []).some((row) => row.folder && row.folder.key === created.key && row.folder.name === 'HVAC — Phoenix'));
  });
});
