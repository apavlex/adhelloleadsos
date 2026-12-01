'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function runPicker(script) {
  const code = `${read('chrome-extension/src/folder-picker.js')}\n${script}`;
  const sandbox = {
    document: {
      createElement(tag) {
        const node = {
          tag,
          value: '',
          textContent: '',
          disabled: false,
          required: false,
          className: '',
          children: [],
          appendChild(child) {
            this.children.push(child);
            return child;
          },
          replaceChildren() {
            this.children = [];
          },
        };
        node.classList = {
          toggle(name, on) {
            const parts = new Set(node.className.split(/\s+/).filter(Boolean));
            if (on) parts.add(name);
            else parts.delete(name);
            node.className = [...parts].join(' ');
          },
        };
        return node;
      },
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  return vm.runInContext(code, sandbox);
}

test('folder picker lists existing folders and can still create one', () => {
  const result = runPicker(`
    const wrap = document.createElement('label');
    wrap.className = 'folder-new-wrap hidden';
    const input = document.createElement('input');
    const select = document.createElement('select');
    AdHelloFolderPicker.render(select, [
      { name: 'Alarm & security' },
      { name: 'Air duct cleaning' },
      { name: '  alarm & security  ' },
    ], { preferredName: 'air duct cleaning', allowDefault: false, wrap, input });
    const names = select.children
      .filter((child) => child.value && child.value !== AdHelloFolderPicker.NEW_FOLDER)
      .map((child) => child.textContent);
    ({
      value: select.value,
      names,
      hidden: wrap.className,
      newError: AdHelloFolderPicker.selectionError(
        Object.assign(select, { value: AdHelloFolderPicker.NEW_FOLDER }),
        input,
        { allowDefault: false },
      ),
    });
  `);

  assert.equal(result.value, 'Air duct cleaning');
  assert.deepEqual(result.names, ['Air duct cleaning', 'Alarm & security']);
  assert.match(result.hidden, /hidden/);
  assert.equal(result.newError, 'Enter a name for the new folder.');
});

test('bulk folder picker selects an existing folder when none is remembered', () => {
  const result = runPicker(`
    const wrap = document.createElement('label');
    const input = document.createElement('input');
    const select = document.createElement('select');
    AdHelloFolderPicker.render(select, [
      { name: 'Irrigation' },
      { name: 'Handyman' },
      { name: 'Electrical' },
    ], { preferredName: '', allowDefault: false, wrap, input });
    ({
      value: select.value,
      error: AdHelloFolderPicker.selectionError(select, input, { allowDefault: false }),
      chosen: AdHelloFolderPicker.chosenName(select, input),
    });
  `);

  assert.equal(result.value, 'Electrical');
  assert.equal(result.chosen, 'Electrical');
  assert.equal(result.error, '');
});

test('extension popup and API expose an existing-folder picker', () => {
  const popupHtml = read('chrome-extension/src/popup.html');
  const popupJs = read('chrome-extension/src/popup.js');
  const background = read('chrome-extension/src/background.js');
  const route = read('routes/autonomous.js');
  assert.match(popupHtml, /id="bulkFolderSelect"/);
  assert.match(popupHtml, /src="folder-picker\.js"/);
  assert.doesNotMatch(popupHtml, /name="bulkFolderName" required/);
  assert.match(popupJs, /GET_FOLDERS/);
  assert.match(popupJs, /AdHelloFolderPicker/);
  assert.match(background, /type === 'GET_FOLDERS'/);
  assert.match(background, /\/autonomous\/folders/);
  assert.match(route, /router\.get\('\/folders'/);
  assert.match(route, /listFoldersLite/);
});
