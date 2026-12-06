/**
 * Built-in SOP seeds + normalize helpers.
 * Workspace copies live in KV (see database list/save/delete WorkspaceSop).
 */

const BUILTIN_SOPS = [
  {
    id: 'inbound-new-leads',
    title: 'Responding to New Inbound Leads',
    purpose: 'Contact qualified inbound leads quickly and consistently.',
    owner: 'Sales Development Representative (SDR)',
    trigger: 'A new lead is assigned in the CRM.',
    successMeasure: 'First response time under 15 minutes; all activities logged in CRM.',
    relatedPaths: [
      { href: '/leads?source=inbound', label: 'Inbound leads' },
      { href: '/focus?channel=call', label: 'Money · Call' },
      { href: '/sequences', label: 'Cadence playbooks' },
      { href: '/scripts', label: 'Script library' },
    ],
    steps: [
      'Review the lead’s company, role, source, and submitted information.',
      'Contact the lead within 15 minutes during business hours.',
      'Make one call and send a personalized email.',
      'Log all activity in the CRM.',
      'If there is no response, follow the approved 7-day follow-up cadence.',
      'Qualify interested leads using the discovery checklist.',
      'Book a meeting with an Account Executive or mark the lead as not qualified.',
    ],
  },
  {
    id: 'rea-seo-treg',
    title: 'Reverse Engineer Company SEO & AI Answers (Treg)',
    purpose:
      'Use Treg to reverse engineer how a company wins Google traffic and AI answers, then turn it into a copy-ready playbook.',
    owner: 'SEO / Growth',
    trigger:
      'Someone asks to reverse engineer a company’s SEO, tear down competitor search, or learn why AI recommends a brand.',
    successMeasure:
      'A dated seo-playbook.html covering Google traffic layers and AI answer visibility, with honest labels and copy-ready moves.',
    relatedPaths: [
      { href: '/local-seo', label: 'Local SEO' },
      { href: '/directory-seo', label: 'Directory SEO' },
      { href: '/seo-gap', label: 'SEO Gap' },
      { href: '/backlinks', label: 'Backlinks' },
      { href: '/workspace/integrations#integration-treg', label: 'Treg API key' },
      { href: 'https://treg.to/llms.txt', label: 'treg.to/llms.txt' },
      { href: 'https://treg.to/skills/rea-seo/SKILL.md', label: 'REA SEO skill' },
    ],
    steps: [
      'Set up treg with https://treg.to/llms.txt (install and sign in for your environment — hosted MCP connector, local CLI, or sandboxed agent). Confirm the workspace Treg key under Workspace → Integrations if AdHello search/chat should use it.',
      'Confirm treg works (CLI `treg` / MCP catalog_search). Agree a budget cap before paid calls (REA SEO skill default is $8).',
      'Follow https://treg.to/skills/rea-seo/SKILL.md to reverse engineer [company]’s SEO and AI answers: ask for mode (full / seo / aeo / gap), target domain, optional own domain for gap mode, country + language, then run Part 0 Stage → Part A Google SEO → Part B AI answers → Part C Playbook.',
      'Prefer free pulls first (sitemap, robots, curl page reads). Use treg catalog tools for keywords, backlinks, and AI answers; label every finding as we saw this, our guess, or not checked. Deliver one seo-playbook.html report — never invent volumes, ranks, or visit counts.',
    ],
  },
];

function slugifySopId(title) {
  const base = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `sop-${Date.now().toString(36)}`;
}

function newSopId(title) {
  const slug = slugifySopId(title);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${slug}-${suffix}`;
}

function normalizeRelatedPaths(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const href = String(item.href || '').trim();
      const label = String(item.label || '').trim();
      if (!href || !label) return null;
      if (!href.startsWith('/') && !/^https?:\/\//i.test(href)) return null;
      return { href: href.slice(0, 500), label: label.slice(0, 80) };
    })
    .filter(Boolean)
    .slice(0, 12);
}

function normalizeSteps(raw) {
  let lines = [];
  if (Array.isArray(raw)) {
    lines = raw.map((s) => String(s || '').trim());
  } else {
    lines = String(raw || '')
      .split(/\r?\n/)
      .map((s) => s.replace(/^\s*\d+[.)]\s*/, '').trim());
  }
  return lines.filter(Boolean).slice(0, 40);
}

const ARTICLE_MAX = 80000;
const NOTES_MAX = 20000;

function normalizeLongText(raw, max) {
  return String(raw == null ? '' : raw)
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);
}

function normalizeSop(input, opts) {
  opts = opts || {};
  const now = new Date().toISOString();
  const title = String((input && input.title) || '')
    .trim()
    .slice(0, 160);
  if (!title) throw new Error('Title is required.');
  let id = String((input && input.id) || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!id) id = newSopId(title);
  const steps = normalizeSteps(input && input.steps);
  const article = normalizeLongText(input && input.article, ARTICLE_MAX);
  const notes = normalizeLongText(input && input.notes, NOTES_MAX);
  if (!steps.length && !article) {
    throw new Error('Add at least one step or a full article.');
  }
  return {
    id,
    title,
    purpose: String((input && input.purpose) || '')
      .trim()
      .slice(0, 400),
    owner: String((input && input.owner) || '')
      .trim()
      .slice(0, 120),
    trigger: String((input && input.trigger) || '')
      .trim()
      .slice(0, 400),
    successMeasure: String((input && input.successMeasure) || '')
      .trim()
      .slice(0, 400),
    relatedPaths: normalizeRelatedPaths(input && input.relatedPaths),
    steps,
    article,
    notes,
    builtin: !!(input && input.builtin),
    createdAt: (input && input.createdAt) || now,
    updatedAt: now,
    updatedBy: opts.updatedBy ? String(opts.updatedBy).trim().slice(0, 320) : undefined,
  };
}

function listBuiltinSops() {
  return BUILTIN_SOPS.map((s) => normalizeSop({ ...s, builtin: true }));
}

function getBuiltinSopById(id) {
  const key = String(id || '')
    .trim()
    .toLowerCase();
  const hit = BUILTIN_SOPS.find((s) => s.id === key);
  return hit ? normalizeSop({ ...hit, builtin: true }) : null;
}

module.exports = {
  BUILTIN_SOPS,
  listBuiltinSops,
  getBuiltinSopById,
  normalizeSop,
  normalizeSteps,
  normalizeLongText,
  ARTICLE_MAX,
  NOTES_MAX,
  newSopId,
  slugifySopId,
};
