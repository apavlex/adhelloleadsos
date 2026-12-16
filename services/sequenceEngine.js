const crypto = require('crypto');
const dbService = require('./database');
const { getTemplate, dueAtIso } = require('./sequenceTemplates');
const { createAuditReportToken } = require('./auditReportSign');
const { expandCadenceText } = require('./cadenceTokens');
const { upsertOpenTaskForLead } = require('./userTasks');
const { resolveTaskOwnerEmail } = require('./dispositionFollowUp');
const {
  AUDIT_CADENCE_FORBIDDEN_MSG,
  isAuditCadenceTemplate,
  workspaceAllowsAuditCadence,
} = require('./auditCadenceGuard');
const {
  workspaceSequencesPaused,
  clearPausedWorkspaceCache,
} = require('./workspaceCadenceSettings');

const SEND_CLAIM_TTL_MS = 10 * 60 * 1000;

function fullLeadKey(key) {
  return key.startsWith('lead:') ? key : `lead:${key}`;
}

/**
 * True when this lead already has an outbound cadence send for the same template + step.
 */
function cadenceStepAlreadySent(lead, templateId, stepIndex, channel) {
  const tid = String(templateId || '');
  const idx = Number(stepIndex);
  const ch = String(channel || '').toLowerCase();
  const wantType = ch === 'email' ? 'email_outbound' : ch === 'sms' ? 'sms_outbound' : '';
  const updates = Array.isArray(lead && lead.updates) ? lead.updates : [];
  for (const u of updates) {
    if (!u || typeof u !== 'object') continue;
    const uTid = String(u.templateId || (u.meta && u.meta.templateId) || '');
    const uIdx = Number(
      u.cadenceStep != null
        ? u.cadenceStep
        : u.meta && u.meta.stepIndex != null
          ? u.meta.stepIndex
          : NaN,
    );
    if (uTid !== tid || uIdx !== idx) continue;
    if (wantType && u.type === wantType) return true;
    if (
      u.type === 'sequence_step' &&
      u.meta &&
      u.meta.send &&
      u.meta.send.executed &&
      String(u.meta.channel || '').toLowerCase() === ch
    ) {
      return true;
    }
  }
  return false;
}

function hasActiveSendClaim(st, stepIndex) {
  if (!st || Number(st.sendClaimStep) !== Number(stepIndex)) return false;
  const at = Date.parse(st.sendClaimAt || '');
  if (!Number.isFinite(at)) return false;
  return Date.now() - at < SEND_CLAIM_TTL_MS;
}

/**
 * Attach sequence + first due time (step 0 fires when due).
 */
async function startSequence(leadKey, templateId, options = {}) {
  const tpl = getTemplate(templateId);
  if (!tpl || !tpl.steps.length) {
    throw new Error(`Unknown sequence template: ${templateId}`);
  }

  const key = fullLeadKey(leadKey);
  const lead = await dbService.getLead(key);
  if (!lead) throw new Error('Lead not found');
  if (lead.ghlCadence && lead.ghlCadence.status === 'active') {
    throw new Error(`This lead is on the GHL cadence "${lead.ghlCadence.name}". Stop it on the Cadences page first.`);
  }

  if (isAuditCadenceTemplate(templateId) && lead.workspaceId) {
    const ws = await dbService.getWorkspace(lead.workspaceId);
    if (!workspaceAllowsAuditCadence(ws)) {
      throw new Error(AUDIT_CADENCE_FORBIDDEN_MSG);
    }
  }

  const anchorTime = options.anchorTime || new Date().toISOString();
  const stepIndex = 0;
  const nextDueAt = dueAtIso(anchorTime, tpl.steps[stepIndex].dayOffset);

  const sequenceState = {
    templateId,
    anchorTime,
    stepIndex,
    nextDueAt,
    status: 'active',
    startedAt: new Date().toISOString(),
  };

  if (/^(audit_|auto_outreach)/i.test(String(templateId)) && lead.workspaceId) {
    try {
      sequenceState.publicAuditToken = createAuditReportToken({
        leadKey: key,
        workspaceId: lead.workspaceId,
      });
    } catch (e) {
      console.warn('[sequenceEngine] audit token skipped:', e && e.message);
    }
  }

  await dbService.updateLead(key, {
    sequenceState,
    logs: [
      {
        type: 'sequence_start',
        message: `Cadence started: ${tpl.name} (${tpl.steps.length} steps)`,
        timestamp: new Date().toISOString(),
      },
    ],
  });

  return { key, sequenceState, template: tpl };
}

async function pauseSequence(leadKey) {
  const key = fullLeadKey(leadKey);
  const lead = await dbService.getLead(key);
  if (!lead || !lead.sequenceState) return null;
  if (lead.sequenceState.status === 'paused') return true;
  if (lead.sequenceState.status === 'completed') {
    throw new Error('Cadence is already completed');
  }
  await dbService.updateLead(key, {
    sequenceState: {
      ...lead.sequenceState,
      status: 'paused',
      pausedAt: new Date().toISOString(),
    },
    logs: [
      {
        type: 'sequence_pause',
        message: 'Cadence paused',
        timestamp: new Date().toISOString(),
      },
    ],
  });
  return true;
}

/**
 * Resume a paused in-app cadence. Does not restart completed sequences.
 */
async function resumeSequence(leadKey) {
  const key = fullLeadKey(leadKey);
  const lead = await dbService.getLead(key);
  if (!lead || !lead.sequenceState) return null;
  const st = lead.sequenceState;
  if (st.status === 'active') return true;
  if (st.status === 'completed') {
    throw new Error('Cadence is already completed — start a new one instead of resuming');
  }
  if (lead.ghlCadence && lead.ghlCadence.status === 'active') {
    throw new Error(`This lead is on the GHL cadence "${lead.ghlCadence.name}". Stop it on the Cadences page first.`);
  }

  const tpl = getTemplate(st.templateId);
  const idx = typeof st.stepIndex === 'number' ? st.stepIndex : 0;
  let nextDueAt = st.nextDueAt;
  if (!nextDueAt && tpl && tpl.steps[idx] && st.anchorTime) {
    nextDueAt = dueAtIso(st.anchorTime, tpl.steps[idx].dayOffset);
  }
  if (!nextDueAt) nextDueAt = new Date().toISOString();

  const sequenceState = {
    ...st,
    status: 'active',
    nextDueAt,
    resumedAt: new Date().toISOString(),
  };
  delete sequenceState.pausedAt;
  delete sequenceState.pauseReason;
  delete sequenceState.sendClaimId;
  delete sequenceState.sendClaimStep;
  delete sequenceState.sendClaimAt;

  await dbService.updateLead(key, {
    sequenceState,
    logs: [
      {
        type: 'sequence_resume',
        message: 'Cadence resumed',
        timestamp: new Date().toISOString(),
      },
    ],
  });
  return true;
}

/**
 * Pause every active cadence in a workspace so due steps stop recreating Today tasks.
 */
async function pauseActiveSequencesForWorkspace(workspaceId) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return { paused: 0 };
  const leads = await dbService.getAllLeads(wid);
  let paused = 0;
  for (const lead of leads) {
    const st = lead && lead.sequenceState;
    if (!st || st.status !== 'active') continue;
    // eslint-disable-next-line no-await-in-loop
    const ok = await pauseSequence(lead.key);
    if (ok) paused += 1;
  }
  return { paused };
}

function formatStepMessage(step, tplName, lead, baseUrl) {
  const ch = (step.channel || 'task').toUpperCase();
  const title = expandCadenceText(step.title || '', lead, { baseUrl });
  const hint = expandCadenceText(step.hint || '', lead, { baseUrl });
  return `[${ch}] ${title}${hint ? ` — ${hint}` : ''}`;
}

function buildAdvancedSequenceState(st, tpl, idx) {
  const nextIdx = idx + 1;
  if (nextIdx >= tpl.steps.length) {
    return {
      templateId: st.templateId,
      status: 'completed',
      completedAt: new Date().toISOString(),
      anchorTime: st.anchorTime,
    };
  }
  const next = {
    ...st,
    stepIndex: nextIdx,
    nextDueAt: dueAtIso(st.anchorTime, tpl.steps[nextIdx].dayOffset),
    status: 'active',
  };
  delete next.sendClaimId;
  delete next.sendClaimStep;
  delete next.sendClaimAt;
  return next;
}

/**
 * Fire one due step and advance; called by scheduler.
 */
async function processLeadSequence(lead) {
  let st = lead.sequenceState;
  if (!st || st.status !== 'active' || !st.nextDueAt) return false;

  if (lead.workspaceId && (await workspaceSequencesPaused(lead.workspaceId))) {
    return false;
  }

  const tpl = getTemplate(st.templateId);
  if (!tpl || !tpl.steps.length) {
    await dbService.updateLead(lead.key, {
      sequenceState: null,
      logs: [
        {
          type: 'sequence_error',
          message: 'Cadence stopped — template missing',
          timestamp: new Date().toISOString(),
        },
      ],
    });
    return false;
  }

  if (isAuditCadenceTemplate(st.templateId) && lead.workspaceId) {
    const ws = await dbService.getWorkspace(lead.workspaceId);
    if (!workspaceAllowsAuditCadence(ws)) {
      await dbService.updateLead(lead.key, {
        sequenceState: {
          ...st,
          status: 'paused',
          pausedAt: new Date().toISOString(),
          pauseReason: 'audit_cadence_non_agency',
        },
        logs: [
          {
            type: 'sequence_pause',
            message: 'Audit cadence paused — agency sales workspace only',
            timestamp: new Date().toISOString(),
          },
        ],
      });
      return true;
    }
  }

  const now = Date.now();
  if (Date.parse(st.nextDueAt) > now) return false;

  const idx = typeof st.stepIndex === 'number' ? st.stepIndex : 0;
  if (idx >= tpl.steps.length) {
    await dbService.updateLead(lead.key, {
      sequenceState: {
        templateId: st.templateId,
        status: 'completed',
        completedAt: new Date().toISOString(),
      },
      logs: [
        {
          type: 'sequence_complete',
          message: `Cadence completed: ${tpl.name}`,
          timestamp: new Date().toISOString(),
        },
      ],
    });
    return true;
  }

  // Re-read before claiming so concurrent scheduler ticks cannot double-send.
  const fresh = await dbService.getLead(lead.key);
  if (!fresh || !fresh.sequenceState || fresh.sequenceState.status !== 'active') return false;
  st = fresh.sequenceState;
  if (typeof st.stepIndex === 'number' && st.stepIndex !== idx) return false;
  if (!st.nextDueAt || Date.parse(st.nextDueAt) > Date.now()) return false;
  if (fresh.workspaceId && (await workspaceSequencesPaused(fresh.workspaceId))) return false;

  const step = tpl.steps[idx];
  const baseUrl = String(process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  const msg = formatStepMessage(step, tpl.name, fresh, baseUrl);
  const { executeSequenceStep, isAutoChannel } = require('./sequenceStepExecutor');
  const auto = isAutoChannel(step.channel);

  if (auto && cadenceStepAlreadySent(fresh, st.templateId, idx, step.channel)) {
    console.warn(
      `[sequenceEngine] skip duplicate ${step.channel} step ${idx} for ${fresh.key} (${st.templateId})`,
    );
    await dbService.updateLead(fresh.key, {
      sequenceState: buildAdvancedSequenceState(st, tpl, idx),
      logs: [
        {
          type: 'sequence_step',
          message: `${msg} · Send skipped (already_sent)`,
          timestamp: new Date().toISOString(),
          meta: {
            templateId: st.templateId,
            stepIndex: idx,
            channel: step.channel,
            send: { executed: false, reason: 'already_sent' },
          },
        },
      ],
    });
    return true;
  }

  if (auto && hasActiveSendClaim(st, idx)) {
    return false;
  }

  let claimId = null;
  if (auto) {
    claimId = crypto.randomBytes(8).toString('hex');
    await dbService.updateLead(fresh.key, {
      sequenceState: {
        ...st,
        sendClaimId: claimId,
        sendClaimStep: idx,
        sendClaimAt: new Date().toISOString(),
      },
    });
    const claimed = await dbService.getLead(fresh.key);
    const cst = claimed && claimed.sequenceState;
    if (!cst || cst.sendClaimId !== claimId || Number(cst.sendClaimStep) !== idx) {
      return false;
    }
    st = cst;
    lead = claimed;
  } else {
    lead = fresh;
  }

  let sendResult = null;
  if (auto) {
    try {
      sendResult = await executeSequenceStep({
        lead,
        step,
        workspaceId: lead.workspaceId,
      });
    } catch (e) {
      sendResult = { executed: false, reason: 'send_failed', error: e && e.message };
    }
    if (sendResult && sendResult.reason === 'no_real_body') {
      console.warn(
        `[sequenceEngine] skipped ${step.channel} step without real body lead=${lead.key} template=${st.templateId} step=${idx}`,
      );
    }
  }

  // Re-check after send in case another worker wrote an outbound for this step.
  if (auto && sendResult && sendResult.executed) {
    const afterSend = await dbService.getLead(lead.key);
    if (afterSend && cadenceStepAlreadySent(afterSend, st.templateId, idx, step.channel)) {
      // Another worker already recorded this send — drop our duplicate outbound log,
      // but still advance if we still hold the claim.
      sendResult = { executed: false, reason: 'already_sent', channel: step.channel };
      console.warn(
        `[sequenceEngine] suppressed duplicate outbound log for ${lead.key} step ${idx}`,
      );
    }
  }

  const sequenceState = buildAdvancedSequenceState(st, tpl, idx);

  const logMeta = {
    templateId: st.templateId,
    stepIndex: idx,
    channel: step.channel,
  };
  if (sendResult) {
    logMeta.send = {
      executed: !!sendResult.executed,
      reason: sendResult.reason || null,
      provider: sendResult.provider || null,
      messageId: sendResult.messageId || null,
    };
  }

  let sendNote = '';
  if (sendResult && sendResult.executed) {
    sendNote = ` · Sent via ${sendResult.provider || 'GHL'}`;
  } else if (sendResult && sendResult.reason === 'send_failed') {
    sendNote = ` · Send failed: ${(sendResult.error || 'unknown').slice(0, 80)}`;
  } else if (sendResult && sendResult.reason === 'no_real_body') {
    sendNote = ' · Send skipped (no_real_body)';
  } else if (sendResult && auto) {
    sendNote = ` · Send skipped (${sendResult.reason || 'not ready'})`;
  }

  const latest = await dbService.getLead(lead.key);
  const existingUpdates = Array.isArray(latest && latest.updates) ? latest.updates : Array.isArray(lead.updates) ? lead.updates : [];

  const stepUpdates = [
    {
      type: 'sequence_step',
      value: msg,
      timestamp: new Date().toISOString(),
      meta: logMeta,
    },
  ];
  if (sendResult && sendResult.executed) {
    // Final guard: never append a second outbound for the same step.
    if (!cadenceStepAlreadySent({ updates: existingUpdates }, st.templateId, idx, step.channel)) {
      stepUpdates.push({
        type: sendResult.channel === 'email' ? 'email_outbound' : 'sms_outbound',
        value:
          sendResult.channel === 'email'
            ? `Cadence email: ${msg.slice(0, 200)}`
            : `Cadence SMS: ${msg.slice(0, 200)}`,
        timestamp: new Date().toISOString(),
        provider: sendResult.provider || 'ghl',
        ghlMessageId: sendResult.messageId || '',
        cadenceStep: idx,
        templateId: st.templateId,
      });
    }
  }

  await dbService.updateLead(lead.key, {
    sequenceState,
    updates: [...existingUpdates, ...stepUpdates],
    logs: [
      {
        type: 'sequence_step',
        message: `${msg}${sendNote}`,
        timestamp: new Date().toISOString(),
        meta: logMeta,
      },
    ],
  });

  const workspaceId = lead.workspaceId;
  if (workspaceId) {
    try {
      const ws = await dbService.getWorkspace(workspaceId);
      const email = resolveTaskOwnerEmail(lead, ws);
      if (email) {
        const dueIso = st.nextDueAt || new Date().toISOString();
        await upsertOpenTaskForLead(workspaceId, email, {
          title: msg.slice(0, 200),
          column: 'todo',
          scheduledAt: dueIso,
          leadKey: lead.key,
          source: 'cadence',
        });
      }
    } catch (e) {
      console.warn('[sequenceEngine] cadence task skipped:', e && e.message);
    }
  }

  return true;
}

async function runDueSequenceSteps() {
  clearPausedWorkspaceCache();
  const leads = await dbService.getAllLeadsUnscoped();
  let n = 0;
  for (const lead of leads) {
    const st = lead.sequenceState;
    if (!st || st.status !== 'active' || lead.isDemo) continue;
    if (!st.nextDueAt || Date.parse(st.nextDueAt) > Date.now()) continue;
    if (lead.workspaceId && (await workspaceSequencesPaused(lead.workspaceId))) continue;
    const ran = await processLeadSequence(lead);
    if (ran) n += 1;
  }
  return n;
}

module.exports = {
  startSequence,
  pauseSequence,
  resumeSequence,
  pauseActiveSequencesForWorkspace,
  processLeadSequence,
  runDueSequenceSteps,
  cadenceStepAlreadySent,
  clearPausedWorkspaceCache,
  listTemplates: require('./sequenceTemplates').listTemplates,
};
