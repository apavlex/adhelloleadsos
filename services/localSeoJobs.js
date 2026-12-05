/**
 * One Local SEO background job per workspace.
 * The city rank check and the map grid share this lock.
 */
const running = new Set();

function tryStart(workspaceId) {
  const id = String(workspaceId || '').trim();
  if (!id || running.has(id)) return false;
  running.add(id);
  return true;
}

function finish(workspaceId) {
  running.delete(String(workspaceId || '').trim());
}

module.exports = {
  tryStart,
  finish,
};
