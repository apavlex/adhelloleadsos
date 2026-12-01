/**
 * Existing-folder picker shared by the popup and options page.
 * Selecting a folder reuses it. "Create new folder…" reveals a name field.
 */
(function (global) {
  const NEW_FOLDER = '__new__';

  function uniqueNames(folders) {
    const seen = new Set();
    const names = [];
    (folders || []).forEach((folder) => {
      const name = String(folder && folder.name ? folder.name : '').trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return;
      seen.add(key);
      names.push(name);
    });
    names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return names;
  }

  function render(select, folders, opts) {
    if (!select) return;
    const options = opts || {};
    const names = uniqueNames(folders);
    const preferred = String(options.preferredName || '').trim();
    const match = names.find((name) => name.toLowerCase() === preferred.toLowerCase()) || '';
    select.replaceChildren();

    if (options.allowDefault) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = options.defaultLabel || 'Default folder';
      select.appendChild(opt);
    } else if (!names.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.disabled = true;
      opt.textContent = 'No folders yet';
      select.appendChild(opt);
    }

    names.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    });

    const create = document.createElement('option');
    create.value = NEW_FOLDER;
    create.textContent = 'Create new folder…';
    select.appendChild(create);

    if (match) select.value = match;
    else if (options.allowDefault) select.value = '';
    else if (names.length) select.value = names[0];
    else select.value = NEW_FOLDER;

    syncNew(select, options.wrap, options.input);
  }

  function syncNew(select, wrap, input) {
    const creating = !!(select && select.value === NEW_FOLDER);
    if (wrap) wrap.classList.toggle('hidden', !creating);
    if (input) input.required = creating && !input.disabled;
  }

  function chosenName(select, input) {
    if (!select || select.value === NEW_FOLDER) return String(input && input.value ? input.value : '').trim();
    return String(select.value || '').trim();
  }

  function selectionError(select, input, opts) {
    const options = opts || {};
    if (select && select.value === NEW_FOLDER && !chosenName(select, input)) {
      return 'Enter a name for the new folder.';
    }
    if (!options.allowDefault && !chosenName(select, input)) {
      return 'Choose a folder.';
    }
    return '';
  }

  global.AdHelloFolderPicker = {
    NEW_FOLDER,
    render,
    syncNew,
    chosenName,
    selectionError,
  };
})(typeof window !== 'undefined' ? window : self);
