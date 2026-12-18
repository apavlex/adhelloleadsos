/**
 * Marketing Studio (Direct Mail) tools for MCP clients and in-app Alex:
 * status, brand kit, playbooks, direct-mail queue, design library, and GHL media sync.
 * Physical Lob sends and AI image generation stay in the Marketing Studio UI.
 */
const { z } = require('zod/v3');
const { zodToJsonSchema } = require('zod-to-json-schema');
const dbService = require('../database');
const workspaceService = require('../workspaceService');
const workspaceIntegrations = require('../workspaceIntegrations');
const lobDirectMail = require('../lobDirectMail');
const directMailQueue = require('../directMailQueue');
const {
  listPlaybooks,
  getPlaybookById,
  suggestPlaybookForLead,
  normalizeContext,
} = require('../directMailPlaybooks');
const { DM_PLATFORMS } = require('../dmPlatforms');
const brandKitLogo = require('../brandKitLogo');
const notify = require('../networkNotify');
const marketingDesignStorage = require('../marketingDesignStorage');
const ghlMedia = require('../ghlMedia');
const ghlClient = require('../ghlClient');

function toolError(message, code = 'MARKETING_ERROR') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function pageUrl(ctx) {
  const base = (ctx && ctx.baseUrl) || notify.baseUrlFromReq(null) || '';
  return `${String(base).replace(/\/+$/, '')}/direct-mail`;
}

async function requireEditor(ctx) {
  if (ctx && (ctx.canManage === true || ctx.canAssignWork === true)) return;
  const ws = await dbService.getWorkspace(ctx.workspaceId);
  const role = workspaceService.roleForEmail(ws, ctx.userEmail || '');
  if (role === 'viewer') {
    throw toolError('Viewers can\'t change Marketing Studio data.', 'FORBIDDEN');
  }
}

function normalizeBrandKit(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    business_name: String(src.businessName || '').trim().slice(0, 120),
    address: String(src.address || '').trim().slice(0, 240),
    phone: String(src.phone || '').trim().slice(0, 40),
    hours: String(src.hours || '').trim().slice(0, 240),
    website: String(src.website || '').trim().slice(0, 240),
    email: String(src.email || '').trim().slice(0, 120),
    logo_url: String(src.logoUrl || '').trim().slice(0, 500),
    use_logo_in_design: src.useLogoInDesign !== false,
    updated_at: String(src.updatedAt || '').trim() || null,
  };
}

function brandKitFromWorkspace(ws) {
  const kit = normalizeBrandKit(ws && ws.brandKit);
  if (brandKitLogo.hasStoredLogo(ws)) {
    const stored = brandKitLogo.normalizeStoredLogo(ws.brandKitLogo);
    kit.logo_url = brandKitLogo.logoDisplayUrl(kit.updated_at || (stored && stored.updatedAt));
    kit.has_logo = true;
  } else {
    kit.has_logo = Boolean(kit.logo_url);
  }
  return kit;
}

async function getMarketingStudioStatus(ctx) {
  const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(ctx.workspaceId);
  const ready = lobDirectMail.directMailReady(integrationEnv);
  const ws = (await dbService.getWorkspace(ctx.workspaceId)) || { id: ctx.workspaceId };
  return {
    lob_configured: !!ready.configured,
    lob_test_mode: !!ready.testMode,
    has_custom_postcard: !!ready.hasCustomPostcard,
    has_letter_pdf: !!ready.hasLetterPdf,
    brand_kit: brandKitFromWorkspace(ws),
    design_platforms: Object.entries(DM_PLATFORMS || {}).map(([id, p]) => ({
      id,
      label: (p && p.label) || id,
      aspect_ratio: (p && p.aspectRatio) || null,
    })),
    note:
      'Save designs with save_marketing_design, list with list_marketing_designs, sync to GHL Media Library with sync_marketing_design_to_ghl. Physical postcard/letter sends and AI image generation stay in /direct-mail UI.',
    marketing_studio_page: pageUrl(ctx),
    designs_folder: 'workspace creative library (disk + metadata)',
    ghl_designs_folder: ghlMedia.DEFAULT_FOLDER_NAME,
  };
}

async function listDirectMailPlaybooks() {
  return { count: listPlaybooks().length, playbooks: listPlaybooks() };
}

async function getDirectMailPlaybook(_ctx, input) {
  const playbook = getPlaybookById(input.playbook_id);
  if (!playbook) throw toolError('Playbook not found.', 'NOT_FOUND');
  return { playbook };
}

async function suggestDirectMailPlaybook(ctx, input) {
  const lead = await dbService.getLead(input.lead_id, ctx.workspaceId);
  if (!lead) throw toolError('Lead not found.', 'NOT_FOUND');
  const context = normalizeContext(input.context);
  const result = suggestPlaybookForLead(lead, context);
  return {
    lead_id: lead.key,
    lead_title: lead.title || lead.company || '',
    context: context || null,
    playbook: result.playbook,
    alternatives: (result.alternatives || []).map(({ id, label, description }) => ({
      id,
      label,
      description,
    })),
  };
}

async function listDirectMailQueue(ctx, input) {
  const all = await dbService.getAllLeads(ctx.workspaceId);
  const queue = await directMailQueue.listDirectMailQueueLeads(ctx.workspaceId, all);
  const limit = Math.min(100, input.limit || 50);
  return {
    folder_key: queue.folderKey,
    folder_name: queue.folderName,
    tag_key: queue.tagKey,
    tag_name: queue.tagName,
    count: Math.min(queue.leads.length, limit),
    total: queue.leads.length,
    leads: queue.leads.slice(0, limit),
    marketing_studio_page: pageUrl(ctx),
  };
}

async function queueLeadsForDirectMail(ctx, input) {
  await requireEditor(ctx);
  const all = await dbService.getAllLeads(ctx.workspaceId);
  const result = await directMailQueue.addLeadsToDirectMailQueue(
    ctx.workspaceId,
    input.lead_ids,
    all,
  );
  return {
    message: `Queued ${result.added} lead(s) for direct mail (${result.skipped} skipped).`,
    added: result.added,
    skipped: result.skipped,
    folder_key: result.folderKey,
    tag_key: result.tagKey,
    leads: result.leads || [],
    marketing_studio_page: pageUrl(ctx),
  };
}

async function removeLeadsFromDirectMailQueue(ctx, input) {
  await requireEditor(ctx);
  const all = await dbService.getAllLeads(ctx.workspaceId);
  const result = await directMailQueue.removeLeadsFromDirectMailQueue(
    ctx.workspaceId,
    input.lead_ids,
    all,
  );
  return {
    message: `Removed ${result.removed || 0} lead(s) from the direct mail queue.`,
    ...result,
    marketing_studio_page: pageUrl(ctx),
  };
}

async function updateMarketingBrandKit(ctx, input) {
  await requireEditor(ctx);
  const ws = (await dbService.getWorkspace(ctx.workspaceId)) || { id: ctx.workspaceId };
  const prev = (ws.brandKit && typeof ws.brandKit === 'object' ? ws.brandKit : {}) || {};
  const next = {
    ...prev,
    businessName: input.business_name != null ? String(input.business_name).trim().slice(0, 120) : prev.businessName,
    address: input.address != null ? String(input.address).trim().slice(0, 240) : prev.address,
    phone: input.phone != null ? String(input.phone).trim().slice(0, 40) : prev.phone,
    hours: input.hours != null ? String(input.hours).trim().slice(0, 240) : prev.hours,
    website: input.website != null ? String(input.website).trim().slice(0, 240) : prev.website,
    email: input.email != null ? String(input.email).trim().slice(0, 120) : prev.email,
    useLogoInDesign:
      input.use_logo_in_design != null ? !!input.use_logo_in_design : prev.useLogoInDesign !== false,
    updatedAt: new Date().toISOString(),
  };
  await dbService.saveWorkspace(ctx.workspaceId, { ...ws, brandKit: next });
  const refreshed = await dbService.getWorkspace(ctx.workspaceId);
  return {
    message: 'Brand kit updated.',
    brand_kit: brandKitFromWorkspace(refreshed || { ...ws, brandKit: next }),
    marketing_studio_page: pageUrl(ctx),
  };
}

async function listMarketingDesigns(ctx, input) {
  const rows = await marketingDesignStorage.listDesigns(ctx.workspaceId, { limit: input.limit });
  return {
    count: rows.length,
    designs: rows.map((d) => marketingDesignStorage.toPublicDesign(d, ctx.baseUrl)),
    marketing_studio_page: pageUrl(ctx),
  };
}

async function getMarketingDesign(ctx, input) {
  const doc = await marketingDesignStorage.getDesign(ctx.workspaceId, input.design_id);
  if (!doc) throw toolError('Design not found.', 'NOT_FOUND');
  return {
    design: marketingDesignStorage.toPublicDesign(doc, ctx.baseUrl),
    marketing_studio_page: pageUrl(ctx),
  };
}

async function saveMarketingDesign(ctx, input) {
  await requireEditor(ctx);
  if (!input.image_url && !input.image_base64) {
    throw toolError('Pass image_url or image_base64.', 'INVALID_ARGUMENTS');
  }
  try {
    const doc = await marketingDesignStorage.saveDesign(ctx.workspaceId, {
      imageUrl: input.image_url,
      imageBase64: input.image_base64,
      mimeType: input.mime_type,
      fileName: input.file_name,
      label: input.label,
      platform: input.platform,
      slot: input.slot,
      userEmail: ctx.userEmail,
    });
    return {
      message: 'Design saved to the workspace Marketing Studio library.',
      design: marketingDesignStorage.toPublicDesign(doc, ctx.baseUrl),
      marketing_studio_page: pageUrl(ctx),
    };
  } catch (err) {
    throw toolError((err && err.message) || 'Could not save design.', 'SAVE_FAILED');
  }
}

async function deleteMarketingDesign(ctx, input) {
  await requireEditor(ctx);
  const result = await marketingDesignStorage.deleteDesign(ctx.workspaceId, input.design_id);
  if (!result.deleted) throw toolError('Design not found.', 'NOT_FOUND');
  return {
    message: 'Design deleted from the workspace library.',
    design_id: input.design_id,
    marketing_studio_page: pageUrl(ctx),
  };
}

async function listGhlMediaFolders(ctx, input) {
  const env = await workspaceIntegrations.getResolvedIntegrationEnv(ctx.workspaceId);
  if (!ghlClient.isConfigured(env)) {
    throw toolError(
      'GHL is not connected. Add API key + location ID under Workspace → Integrations.',
      'GHL_NOT_CONNECTED',
    );
  }
  try {
    const folders = await ghlMedia.listMediaFiles(env, {
      type: 'folder',
      parentId: input.parent_id || undefined,
      query: input.query || undefined,
      limit: input.limit || 50,
    });
    return {
      count: folders.length,
      folders: folders.map((f) => ({
        id: String(f.id || f._id || ''),
        name: String(f.name || f.fileName || ''),
        parent_id: f.parentId || f.parent_id || null,
        type: f.type || 'folder',
      })),
      default_designs_folder: ghlMedia.DEFAULT_FOLDER_NAME,
    };
  } catch (err) {
    throw toolError((err && err.message) || 'Could not list GHL media folders.', 'GHL_ERROR');
  }
}

async function syncMarketingDesignToGhl(ctx, input) {
  await requireEditor(ctx);
  const env = await workspaceIntegrations.getResolvedIntegrationEnv(ctx.workspaceId);
  if (!ghlClient.isConfigured(env)) {
    throw toolError(
      'GHL is not connected. Add API key + location ID under Workspace → Integrations.',
      'GHL_NOT_CONNECTED',
    );
  }

  let doc = null;
  let buffer = null;
  let mimeType = 'image/jpeg';
  let fileName = String(input.file_name || '').trim();
  let absoluteUrl = '';

  if (input.design_id) {
    try {
      const loaded = await marketingDesignStorage.loadDesignBuffer(ctx.workspaceId, input.design_id);
      doc = loaded.doc;
      buffer = loaded.buffer;
      mimeType = loaded.contentType || doc.mimeType || mimeType;
      if (!fileName) fileName = doc.fileName || doc.filename || `AdHello_${doc.id}.jpg`;
      absoluteUrl = marketingDesignStorage.toPublicDesign(doc, ctx.baseUrl).image_absolute_url;
    } catch (err) {
      throw toolError((err && err.message) || 'Design not found.', 'NOT_FOUND');
    }
  } else if (input.image_url || input.image_base64) {
    try {
      const resolved = await marketingDesignStorage.resolveImageBuffer(ctx.workspaceId, {
        imageUrl: input.image_url,
        imageBase64: input.image_base64,
        mimeType: input.mime_type,
      });
      buffer = resolved.buffer;
      mimeType = resolved.contentType;
      if (!fileName) {
        fileName = input.file_name || `AdHello_Design_${Date.now()}.${resolved.ext || 'jpg'}`;
      }
      if (input.image_url && /^https?:\/\//i.test(String(input.image_url))) {
        absoluteUrl = String(input.image_url).trim();
      }
    } catch (err) {
      throw toolError((err && err.message) || 'Could not load image.', 'INVALID_ARGUMENTS');
    }
  } else {
    throw toolError('Pass design_id, or image_url / image_base64.', 'INVALID_ARGUMENTS');
  }

  const folderName = String(input.folder_name || ghlMedia.DEFAULT_FOLDER_NAME).trim() || ghlMedia.DEFAULT_FOLDER_NAME;
  let folderId = String(input.folder_id || '').trim();
  let folderCreated = false;
  try {
    if (!folderId) {
      const folder = await ghlMedia.findOrCreateMediaFolder(env, folderName);
      folderId = folder.id;
      folderCreated = folder.created;
    }
    const preferHosted = Boolean(input.use_hosted_url && absoluteUrl && /^https?:\/\//i.test(absoluteUrl));
    const uploaded = await ghlMedia.uploadMediaFile(env, {
      buffer: preferHosted ? null : buffer,
      mimeType,
      fileName,
      parentId: folderId,
      fileUrl: preferHosted ? absoluteUrl : undefined,
      hosted: preferHosted,
    });
    if (doc && doc.id) {
      doc = await marketingDesignStorage.patchDesignGhl(ctx.workspaceId, doc.id, {
        fileId: uploaded.fileId,
        url: uploaded.url,
        folderId,
        folderName,
      });
    }
    return {
      message: `Synced design to GHL Media Library folder "${folderName}".`,
      ghl: {
        file_id: uploaded.fileId,
        url: uploaded.url,
        folder_id: folderId,
        folder_name: folderName,
        folder_created: folderCreated,
      },
      design: doc ? marketingDesignStorage.toPublicDesign(doc, ctx.baseUrl) : null,
      note:
        'File lands in the GHL sub-account Media Storage (drive). Token needs medias.write. Open Media Storage in that location to confirm.',
      marketing_studio_page: pageUrl(ctx),
    };
  } catch (err) {
    throw toolError((err && err.message) || 'GHL sync failed.', 'GHL_ERROR');
  }
}

const MARKETING_TOOLS = [
  {
    name: 'get_marketing_studio_status',
    description:
      'Marketing Studio readiness: Lob postcard config, brand kit, design platforms. ' +
      'Physical mail send and AI image generation stay in the /direct-mail UI.',
    schema: z.object({}),
    run: getMarketingStudioStatus,
  },
  {
    name: 'list_direct_mail_playbooks',
    description: 'List Marketing Studio direct-mail playbooks (postcard angles / contexts).',
    schema: z.object({}),
    run: listDirectMailPlaybooks,
  },
  {
    name: 'get_direct_mail_playbook',
    description: 'Get one direct-mail playbook in full (copy angles, contexts).',
    schema: z.object({ playbook_id: z.string().min(1) }),
    run: getDirectMailPlaybook,
  },
  {
    name: 'suggest_direct_mail_playbook',
    description: 'Suggest the best direct-mail playbook for a CRM lead (and alternatives).',
    schema: z.object({
      lead_id: z.string().min(1),
      context: z.string().optional().describe('Optional playbook context hint from list_direct_mail_playbooks.'),
    }),
    run: suggestDirectMailPlaybook,
  },
  {
    name: 'list_direct_mail_queue',
    description: 'List leads currently in the Direct Mail queue (folder + tag).',
    schema: z.object({ limit: z.number().int().min(1).max(100).optional() }),
    run: listDirectMailQueue,
  },
  {
    name: 'queue_leads_for_direct_mail',
    description:
      'Add CRM leads to the Direct Mail queue (moves into the Direct Mail folder and tags them). Viewers cannot queue.',
    schema: z.object({
      lead_ids: z.array(z.string().min(1)).min(1).max(100),
    }),
    run: queueLeadsForDirectMail,
  },
  {
    name: 'remove_leads_from_direct_mail_queue',
    description: 'Remove leads from the Direct Mail queue (clears the queue tag / filing).',
    schema: z.object({
      lead_ids: z.array(z.string().min(1)).min(1).max(100),
    }),
    run: removeLeadsFromDirectMailQueue,
  },
  {
    name: 'update_marketing_brand_kit',
    description:
      'Update Marketing Studio brand kit text fields (business name, phone, website, address, hours, email, logo overlay toggle). Logo upload stays in the UI.',
    schema: z.object({
      business_name: z.string().max(120).optional(),
      phone: z.string().max(40).optional(),
      email: z.string().max(120).optional(),
      website: z.string().max(240).optional(),
      address: z.string().max(240).optional(),
      hours: z.string().max(240).optional(),
      use_logo_in_design: z.boolean().optional(),
    }),
    run: updateMarketingBrandKit,
  },
  {
    name: 'list_marketing_designs',
    description:
      'List designs saved in this workspace Marketing Studio library (uploaded/saved creatives).',
    schema: z.object({
      limit: z.number().int().min(1).max(100).optional(),
    }),
    run: listMarketingDesigns,
  },
  {
    name: 'get_marketing_design',
    description: 'Get one saved Marketing Studio design by design_id (URL, platform, GHL sync state).',
    schema: z.object({
      design_id: z.string().min(1),
    }),
    run: getMarketingDesign,
  },
  {
    name: 'save_marketing_design',
    description:
      'Save an image into the workspace Marketing Studio design library (creative folder). ' +
      'Pass image_url (http(s) or /uploads/creative/…) or image_base64. Viewers cannot save.',
    schema: z.object({
      image_url: z.string().min(1).optional().describe('Public or workspace creative URL.'),
      image_base64: z
        .string()
        .min(1)
        .optional()
        .describe('Raw or data-URL base64 image bytes (max ~12 MB decoded).'),
      mime_type: z.string().max(80).optional(),
      file_name: z.string().max(120).optional(),
      label: z.string().max(160).optional().describe('Friendly name shown in the library.'),
      platform: z
        .string()
        .max(64)
        .optional()
        .describe('Format id from get_marketing_studio_status (postcard, instagram_feed, …).'),
      slot: z.enum(['front', 'back']).optional(),
    }),
    run: saveMarketingDesign,
  },
  {
    name: 'delete_marketing_design',
    description: 'Delete a design from the workspace Marketing Studio library (file + metadata).',
    schema: z.object({
      design_id: z.string().min(1),
    }),
    run: deleteMarketingDesign,
  },
  {
    name: 'list_ghl_media_folders',
    description:
      'List folders in the connected GHL sub-account Media Storage (drive). Needs medias.readonly.',
    schema: z.object({
      parent_id: z.string().optional().describe('Parent folder id; omit for root.'),
      query: z.string().max(120).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    run: listGhlMediaFolders,
  },
  {
    name: 'sync_marketing_design_to_ghl',
    description:
      'Upload a Marketing Studio design (or image_url / image_base64) into the GHL sub-account Media Storage folder. ' +
      `Creates "${ghlMedia.DEFAULT_FOLDER_NAME}" by default. Needs medias.write on the location token.`,
    schema: z.object({
      design_id: z.string().min(1).optional().describe('Saved design from list_marketing_designs / save_marketing_design.'),
      image_url: z.string().min(1).optional(),
      image_base64: z.string().min(1).optional(),
      mime_type: z.string().max(80).optional(),
      file_name: z.string().max(120).optional(),
      folder_name: z
        .string()
        .max(120)
        .optional()
        .describe(`GHL Media folder name (default ${ghlMedia.DEFAULT_FOLDER_NAME}).`),
      folder_id: z.string().optional().describe('Existing GHL media folder id (skips find/create).'),
      use_hosted_url: z
        .boolean()
        .optional()
        .describe('If true and image has a public http(s) URL, ask GHL to pull it (hosted=true). Default uploads bytes.'),
    }),
    run: syncMarketingDesignToGhl,
  },
];

const BY_NAME = Object.fromEntries(MARKETING_TOOLS.map((t) => [t.name, t]));
const MARKETING_TOOL_NAMES = MARKETING_TOOLS.map((t) => t.name);

async function executeMarketingTool(ctx, name, input) {
  const tool = BY_NAME[name];
  if (!tool) throw toolError(`Unknown tool: ${name}`, 'UNKNOWN_TOOL');
  const parsed = tool.schema.safeParse(input || {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw toolError(`${issue.path.join('.') || 'input'}: ${issue.message}`, 'INVALID_ARGUMENTS');
  }
  return tool.run(ctx, parsed.data);
}

function openAiFunctionTools() {
  return MARKETING_TOOLS.map((tool) => {
    const { $schema, ...parameters } = zodToJsonSchema(tool.schema, { target: 'openApi3' });
    return { type: 'function', function: { name: tool.name, description: tool.description, parameters } };
  });
}

module.exports = {
  MARKETING_TOOLS,
  MARKETING_TOOL_NAMES,
  READ_ONLY_MARKETING_TOOLS: [
    'get_marketing_studio_status',
    'list_direct_mail_playbooks',
    'get_direct_mail_playbook',
    'suggest_direct_mail_playbook',
    'list_direct_mail_queue',
    'list_marketing_designs',
    'get_marketing_design',
    'list_ghl_media_folders',
  ],
  DESTRUCTIVE_MARKETING_TOOLS: ['remove_leads_from_direct_mail_queue', 'delete_marketing_design'],
  executeMarketingTool,
  openAiFunctionTools,
};
