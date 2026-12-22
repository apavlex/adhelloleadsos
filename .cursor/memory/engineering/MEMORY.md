## 2026-11-15 — CANONICAL: Reviews/Q&A hydrate after Directory scrape (1.0.782)

### Symptom
- Reviews + Q&A open to shell then stay on “Loading…” / feel stuck (health green). Worse right after Directory Pull reviews.

### Cause (on top of 781)
- `inbox.json` used **failFast only** (no `preferCache`), while scrape **invalidated** the workspace doc cache then started deferred `updateLead`s → cold SQLite reads 503-looped.
- Client abort was 10s × 8 with no early Retry — looked permanently stuck.

### Locked-in fix
- Inbox hydrate shares **`preferCache + failFast`** with light HTML.
- After directory save: **`primeWorkspaceDocCache`** (do not invalidate into a write storm).
- Deferred lead writes: small gap between updates.
- Business Reviews: short TTL in-memory store/settings cache for hydrate retries.
- Client: 5s abort, faster backoff, early Retry after 3 attempts.

### Do not
- Invalidate workspace cache immediately before a burst of lead KV writes.
- Make inbox.json cold-only while HTML is cache-warm.

## 2026-12-05 — Q&A connection URLs stuck on “Creating…” (1.0.904)

### Symptom
- Website secrets stayed on **Creating connection URL…**; KPIs often stayed on **…**.

### Cause
- Shell paints without a token; `/connection.json` minted via `ensurePublicToken`, but warm `req.workspace` without a token skipped a fresh DB read, and `save()` ignored `failFast` so mint hung under Directory scrape.
- Inbox hydrate also minted (double write). Client gave up after 6 silent retries.

### Fix
- Mint only on `/connection.json` / Save / import; fresh failFast read before mint; propagate failFast through save; longer client retries with status text; cache prime after mint.

### Key files
- `routes/seoQa.js`, `services/seoQaStore.js`, `services/seoQaImport.js`, `views/seo_qa.ejs`, `middleware/withWorkspace.js`

## 2026-11-19 — Dual sidebar locals fix (1.0.807)

### What
- Dual sidebar never appeared: pages set `var contextSidebar = …` but EJS includes only see `locals`.
- Pipeline / leads / outreach / sales now set `locals.contextSidebar` so the 2nd menu + Search & Refine render.
- Regression test documents the `var` trap.

### Key files
- `views/prospecting.ejs`, `views/leads.ejs`, `views/outreach.ejs`, `views/sales-*.ejs`
- `views/partials/navbar.ejs`, `views/partials/app_context_sidebar.ejs`
- `tests/contextSidebarLocals.test.js`

## 2026-11-19 — Fix crushed layout without context sidebar (1.0.806)

### What
- Dual-sidebar FOUC CSS placed `.app-shell-content` in grid column 2 when `has-context-sidebar` was absent.
- Column 2 is the 0-width context slot, so Engagement / Today / Focus (and any page without the 2nd menu) crushed into a thin vertical strip.
- Content always stays in column 3; empty context column collapses to 0.

### Key files
- `public/css/custom.css`, `views/partials/app_shell_styles.ejs`

## 2026-11-19 — Per-workspace goals / CCB+COI scoring (1.0.805)

### What
- Workspace goal (`prospecting.roiProfile`) is set in Workspace → Pipeline and on create-workspace step 4.
- Goals: `agency_gap` (no website / SEO — AdHello), `partner_fit` (reviews — flooring), `license_renewal` (CCB & COI expiry — HomeElk).
- Opportunity score, Today queue, Money Mode, and pipeline badges follow the goal. HomeElk uses soonest of CCB license vs COI.
- Oregon CCB import now stores `ins_exp_date` as `contractorCoiExpires`.

### Key files
- `services/workspaceRoiProfile.js`, `services/localProspectScore.js`, `services/opportunityScore.js`, `services/focusQueue.js`, `services/contractorRegistry.js`, `services/prospectGapLabels.js`, `views/workspace/sections/pipeline.ejs`, `views/workspaces-wizard.ejs`

## 2026-11-19 — Dual sidebar menus (1.0.804)

### What
- Instantly-style 2nd left panel (`#appContextSidebar`) for page menus + Search & Refine.
- Pipeline / leads / outreach / sales pages move center Cadences·Queue·Team links and refine forms into that panel.
- Primary nav still shows menu names when expanded; with a context panel open it prefers the icon rail so labels live in the 2nd menu.
- Mobile: “Menu & refine” opens the context drawer.

### Key files
- `views/partials/app_context_sidebar.ejs`, `context_refine_*.ejs`
- `public/css/custom.css`, `public/js/sidebarShell.js`, `views/partials/navbar.ejs`
- `views/prospecting.ejs`, `views/partials/prospecting_board.ejs`, `views/leads.ejs`, `views/outreach.ejs`, `views/sales-*.ejs`


## 2026-11-19 — Select-all performance (1.0.802)

### What
- Selecting ~1k+ leads no longer checks every loaded row or rebuilds softphone/focus URLs with the full key list.
- Folder-wide keys stay in memory; only the visible page is painted. Call/email assume contacts exist; softphone sync skips heavy selections.

### Key files
- `public/js/pipeline-bulk-select.js`, `public/js/app.js`, `public/js/navbar-shell.js`

## 2026-11-19 — Bulk bar Share/Delete + select all in list (1.0.800)

### What
- Share and Delete sit under Cancel on the floating bulk menu (not in the Call/SMS primary row).
- "Select all N" on the paging bar / bulk menu selects every lead in the current folder via `/folders/lead-keys.json?purpose=select` (up to 10k) without Load more.
- Folder-wide keys feed move/export; export auto-loads remaining rows when needed.

### Key files
- `views/partials/bulk_action_bar.ejs`, `views/partials/leads_pipeline_core.ejs`, `public/js/pipeline-bulk-select.js`, `public/js/app.js`, `routes/folders.js`, `services/leadWorkspaceShare.js`

## 2026-11-19 — Alex delete leads with no email (1.0.799)

### What
- "remove all contacts that dont have an email" is a direct CRM shortcut: previews matching leads, then deletes after `confirm delete leads with no email`.
- Empty-folder confirm now requires the word "folders" so it does not steal lead-delete confirmations.

### Key files
- `services/pavlex/pavlexCrmDirect.js`, `services/pavlex/pavlexConstants.js`

## 2026-11-19 — Import/export % progress (1.0.798)

### What
- Pipeline Import/Export chip shows percent, row counts, ETA, and a progress bar.
- CSV / Drive imports run async with `GET /leads/import/status/:jobId` polling.
- Computer CSV export and Drive save use the same chip while building/uploading.

### Key files
- `services/csvImportJobs.js`, `routes/leads.js`, `public/js/pipeline-import-export-menus.js`, `public/js/app.js`, `views/partials/pipeline_import_export_menus.ejs`

## 2026-11-19 — Alex delete empty folders (1.0.797)

### What
- "remove all folders" / "delete empty folders" is a direct CRM shortcut: lists empty non-system folders, then deletes after "confirm delete empty folders".
- "delete the Electrical folder" deletes that one folder without the LLM.
- Anthropic/OpenRouter "message too long" refusals are treated as errors, not as Alex’s reply.

### Key files
- `services/pavlex/pavlexCrmDirect.js`, `services/llmClient.js`, `services/pavlex/pavlexCrmIntent.js`

## 2026-11-19 — FMCSA carrier CSV import (1.0.795)

### What
- A carrier list like `TX - December cleaned.csv` imports without renaming columns.
- `St` is the state, `Company Rep` is the contact, `MC` / `FF` / `MX` become Motor carrier / Freight forwarder / Mexico carrier.
- Same MC number collapses to one lead and keeps both coverage lines. A ZIP sitting in the City column is not used as the city.

### Key files
- `services/csvLeadImport.js`

## 2026-11-19 — Instantly reply sync + 2-way (1.0.803)

### What
- Instantly webhooks (`POST /api/webhooks/instantly`) map `reply_received` → Engagement inbox, nav notifications / push, cadence pause (same path as GHL inbound).
- Opens / email clicks also land as engagement signals.
- Workspace → Integrations → Instantly: Copy webhook URL (per-workspace `instantlyWebhookSecret`). Paste into Instantly → Settings → Webhooks.
- Two-way: Engagement shows **Open Instantly** (Unibox) and **Reply in Instantly** (`POST /leads/instantly/reply` → Instantly `/api/v2/emails/reply`) when email id + sending account were stored from the webhook.

### Key files
- `services/instantlyInbound.js`, `services/instantlyClient.js` (`replyToEmail`)
- `routes/api.js` webhook, `routes/instantly.js` reply, `routes/workspace.js` webhook URL
- `views/engagement.ejs`, `views/workspace/sections/integrations.ejs`

## 2026-12-22 — Pipeline columns can show insurance effective date (1.0.960)

### Symptom
- Alex could list leads by effective date, but the pipeline Columns menu had no Effective date option, so those dates were not visible on the table.

### Fix
- Add an Effective date column, hidden until it is checked in Columns. The cell reads the lead field, import EffDate, and notes labeled Effective.
- Carriers / trucking workspace defaults turn the column on. Sort uses the parsed date.

### Key files
- `views/partials/pipeline_lead_rows.ejs`, `views/partials/leads_pipeline_core.ejs`, `public/js/app.js`, `services/leadPanelNormalize.js`, `services/pipelineColumnPresets.js`

## 2026-12-22 — Bell Mark all reviewed left inbound count (1.0.959)

### Symptom
- Mark all reviewed showed the caught-up toast, but the bell badge stayed at 15 and the inbound email list stayed open.
- The bell stacked Inbound and Recent instead of channel tabs.

### Fix
- Inbound items at or before the review time stay hidden until a newer email, text, or call arrives.
- The bell and Notifications page use Email, SMS, Calls, Forms, Searches, and Other tabs for the types that are present.

### Key files
- `routes/notifications.js`, `public/js/nav-inbound.js`, `views/partials/navbar.ejs`, `views/notifications.ejs`

## 2026-12-22 — Alex can find leads by insurance effective date (1.0.958)

### Symptom
- Asking Alex to review leads and find effective dates for next month returned that there was no tool for policy dates. search_leads does not return effective dates, and get_lead drops import notes.

### Fix
- `find_leads_by_effective_date` scans CRM leads for insurance effective dates on the lead, import fields, and notes labeled Effective.
- Next month / a named month matches that month in any year unless the user names a year, because carrier EffDate is often the original policy year.

### Key files
- `services/leadEffectiveDates.js`, `services/mcp/mcpCrmService.js`, `services/pavlex/pavlexConstants.js`

## 2026-12-20 — Instantly Send uploaded 0 / stuck at 0 (1.0.957)

### Symptom
- Pipeline Instantly send of 2491 leads sat at 0, then **Sent 0 to Instantly · 97 skipped (no email)**.

### Cause
- `skip_if_in_campaign` skipped leads already in any Instantly campaign; UI only showed `leads_uploaded`.
- A stale tab still ran the pre-1.0.952 client, which sent the whole selection in one request and looked up leads one key at a time.

### Fix
- Add to the chosen campaign/list without the workspace-wide skip flags.
- Count Instantly `skipped_count` + `duplicated_leads` as already in Instantly; show uploaded/invalid/blocklist.
- Load selected leads in one KV batch. Progress shows transferred and uploaded on the modal and bulk bar.

### Key files
- `public/js/instantly-export.js`, `routes/instantly.js`, `services/instantlyExport.js`, `services/instantlyClient.js`, `services/database.js`

## 2026-12-20 — Carrier import collapsed different USDOT rows (1.0.956)

### Symptom
- NC carrier CSV had 634 rows. Folder **North Carolina Truckers** showed 631 leads after import.

### Cause
- Carrier rows were merged by MC number. ALL-STAR HAULING (DOT 3615409) and CRADDOCKS TRANSPORTATION (DOT 3046872) share MC 48229, so one carrier was dropped. Two REPL brokerage rows with different DOTs were also merged. Save then matched remaining rows by phone even when USDOT differed.

### Fix
- Collapse carrier rows only when the USDOT matches. If both leads have a USDOT and the numbers differ, phone/email/name matches do not merge them.
- Same USDOT with two insurance rows still becomes one lead.

### Key files
- `services/csvLeadImport.js`, `services/leadDedupe.js`

## 2026-12-20 — CSV import files leads into a folder (1.0.955)

### Symptom
- Folder manager showed **North Carolina Truckers** and **South Carolina** at 0 leads after CSV import, while the pipeline still listed the imported rows.

### Cause
- `/leads/import` saved each row with no `folderKey`. Folder counts only include leads filed in that folder.

### Fix
- Import files leads into the open folder, or the chosen upload folder, or Businesses when none is selected.
- Re-importing the same file into a folder moves those leads there.

### Key files
- `services/leadImportFolder.js`, `routes/leads.js`, `public/js/pipeline-import-export-menus.js`, `public/js/navbar-shell.js`

## 2026-12-19 — Export names Title Case, not ALL CAPS (1.0.953)

### What
- CSV / Drive export title-cases **Company** and **Contact name** (`SCM TRANSPORTATION INC` → `Scm Transportation INC`).
- Instantly re-export recases existing ALL CAPS first/last/company without overwriting mixed-case Instantly values.
- Hyphenated names: `ARDON-LOBOS` → `Ardon-Lobos`. LLC / INC stay uppercase.

### Key files
- `utils/nameCleaner.js`, `public/js/app.js`, `services/instantlyExport.js`

## 2026-12-19 — Instantly Send progress + batches (1.0.952)

### What
- Send 100 leads per request so 2,000+ selections (e.g. 2491) finish without the 90s client timeout.
- Modal status: **Transferred N of TOTAL** plus a progress bar.

### Key files
- `public/js/instantly-export.js`, `views/partials/bulk_action_bar.ejs`

## 2026-12-19 — Instantly Send stuck then “export failed” (1.0.951)

### Symptom
- Pipeline Instantly modal: Send looked stuck (no loading), then generic **Instantly export failed.**

### Cause
- Export loaded **all** workspace leads, then Instantly add + fill-missing with **no Instantly timeout**.
- Proxy/gateway timeout returned non-JSON; client parse failed → generic error. Send stayed disabled with no status text.

### Fix
- Resolve only selected lead keys. Instantly HTTP 25s timeout. Fill-missing budget 8s so Send returns after upload.
- Modal: Loading campaigns… / Sending… + status line; timeout/502 copy; Send re-enables on failure.

### Key files
- `public/js/instantly-export.js`, `routes/instantly.js`, `services/instantlyClient.js`, `services/instantlyExport.js`
- `views/partials/bulk_action_bar.ejs`, `tests/instantlyExport.test.js`

## 2026-12-18 — MCP Marketing designs + GHL media sync (1.0.950)

### What
- MCP tools: `save_marketing_design`, `list_marketing_designs`, `get_marketing_design`, `delete_marketing_design`, `list_ghl_media_folders`, `sync_marketing_design_to_ghl`.
- Designs persist under workspace creative disk + KV `mkt_design:{wid}:{id}`.
- GHL sync uses Media Storage (`/medias/folder`, `/medias/upload-file`); default folder `AdHello Designs`. Needs `medias.write`.
- MCP manifest version **1.12.0**. Lob send + AI image gen still UI-only.

### Key files
- `services/marketingDesignStorage.js`, `services/ghlMedia.js`, `services/mcp/mcpMarketing.js`
- `tests/mcpMarketingSocialSops.test.js`, `tests/ghlMedia.test.js`

## 2026-12-18 — Shared Lob + Instantly (1.0.949)

### What
- `SHARED_GROUPS` now includes Lob (key + from address) and Instantly API key, same owner-sibling + agency pool as scrapers/AI.
- GHL/SMS/email, Lob design URLs, and Instantly webhook secrets stay per-workspace.
- Trial workspaces still cannot borrow shared messaging keys (`own` checked, not pooled).

### Key files
- `services/workspaceIntegrations.js`, `tests/sharedIntegrations.test.js`, `views/workspace/sections/integrations.ejs`

## 2026-11-19 — Instantly export (1.0.794)

### What
- Workspace → Integrations stores `instantlyApiKey` (`INSTANTLY_API_KEY`).
- Pipeline and search bulk bars send the selection to an Instantly campaign or lead list (`POST /api/v2/leads/add`).
- Campaigns skip leads with no email. Lists accept a business name. Re-exports skip addresses already in a campaign or list. Verification on import stays off.
- 1.0.796: payloads use Instantly’s template only — email, first_name, last_name, job_title, company_name, personalization, phone, website. City/state/ZIP go in `Location`. A LinkedIn URL goes in `LinkedIn`. Trade, license, and source are not sent.

### Key files
- `services/instantlyClient.js`, `services/instantlyExport.js`, `routes/instantly.js`
- `public/js/instantly-export.js`

## 2026-11-19 — Licensed contractors lead source (1.0.793)

### What
- Find Leads → Licenses imports WA L&I (active, ZIP 986/985) and Oregon CCB (Multnomah, Washington, Clackamas).
- Tags the 11 HomeElk trades, dedupes by phone, and files each trade into the matching trade folder (Auto). An explicit folder keeps the run together.
- Optional Google Places on the first 25 (`GOOGLE_PLACES_API_KEY`). Registries themselves need no key.
- Same path from `search_lead_source` / `schedule_search` with source `contractors`.

### Key files
- `services/contractorRegistry.js`, `services/contractorLeadPersist.js`, `routes/contractors.js`
- `views/partials/find_panel_contractors.ejs`

## 2026-11-18 — CANONICAL: Alex merges same names across locations (1.0.786)

### Symptom
- "merge duplicates" returned nothing because strict dedupe requires phone/website/name+city — multi-location businesses (Precision Garage Door Service in Vancouver + Hillsboro) were missed.

### Locked-in fix
- `find_duplicate_leads` `match_by: "name"` (default) groups by normalized name, stripping city suffixes.
- Alex "merge duplicates" / "merge locations" uses `match_by: "name"`.
- `merge_leads` already folds location snapshots into the primary.

## 2026-11-18 — CANONICAL: Alex duplicate scan ignores bogus folder_id (1.0.785)

### Symptom
- "merge duplicates" failed: CRM couldn't find folder ID for "Vancouver WA 98682" (place name from prior chat treated as folder_id).

### Locked-in fix
- `find_duplicate_leads`: unknown folder_id/folder_name → whole-workspace scan + note (no hard fail).
- `resolveFolderRef`: try folder_id as a display name when key miss.
- Direct CRM: "merge/find duplicates" → `find_duplicate_leads` with empty args.

## 2026-11-18 — CANONICAL: Alex page + folder awareness (1.0.784)

### Symptom
- Alex could not act on “these / this folder / leads in Vancouver…” because SESSION only had a bare URL path and `list_folders` cold-scanned all leads.

### Locked-in fix
- Chat clients send `ui` (open folder, tab, selected leads) via `pavlex-ui-context.js`.
- `buildPavlexContext` injects Looking-at page lines + full folder catalog (`listFoldersLite`).
- `list_folders` / folder counts use `countLeadsByFolderKey` (no `getAllLeads`).
- Direct CRM: `leads in <place>` → `search_leads`.

## 2026-11-15 — CANONICAL: Folders shell-first (1.0.783)

### Symptom
- Folders still slow / never opens (even after skipping COUNT on HTML). Live stayed on 1.0.781 until this ships.

### Cause
- `listFoldersLite` is still a sync SQLite `.all()` with `busy_timeout=5000`. Under Directory/lead writers the HTML hop itself hung.
- Pipeline warm-cache miss still claimed empty without `/table-rows`.

### Locked-in fix
- Folders HTML is a **true empty shell** (no folder SQLite).
- Tree hydrates from `/prospecting/folders-inbox.json` (`listFoldersLite` + `failFast`).
- Counts from `/prospecting/folder-counts.json` (pending retries).
- Warm-empty Pipeline: `pipelinePaintPending` + auto `/table-rows`.

### Do not
- Await `listFoldersLite` / lead COUNT on Folders HTML.
- Treat warm-empty Pipeline as a definitive empty folder.

## 2026-11-15 — CANONICAL: Reviews/Q&A stay open during Directory scrape (1.0.781)

### Symptom
- After Pull reviews / row Reviews, Reviews + Q&A menu pages freeze or never open (health still green).

### Cause
- Single better-sqlite3 connection: sync `updateLead` + `saveWorkspace` during scrape block the event loop. Session/failFast cannot interleave mid-write.

### Locked-in fix
- Directory scrape: **no AI summary** in the loop (`skipAiSummary`); **no `updateLead` in the loop** — patch listings in memory, one `directoryStore.save`, defer lead KV writes after job done.
- Light HTML hops (`business-reviews`, `seo-qa`, …): **prefer warm/stale workspace cache** (`lightHtmlPreferCache`) — never invent stub workspaces.
- `updateLead`: yield around `kvSet`; optional `_skipPhoneLineRefresh`.

### Do not
- Call `updateLead` / AI summary inside the Outscraper listing loop.
- Reintroduce HTML workspace stubs.

## 2026-11-15 — CANONICAL: mobile Reviews/Q&A menu open (1.0.776–778)

### Symptom
- Phone menu → Reviews / Q&A “doesn’t load”. Desktop often OK. Health can stay green.

### Root causes (stack — do not regress)
1. **iOS drawer hide cancels `<a>` navigation** (decisive for mobile):
   - `clearNavOverlaysForLeave` hides the drawer mid-click → Safari drops default nav.
   - **Required pattern:** mobile menu link click → `preventDefault` + **immediate** `window.location.assign(abs)` after close.
   - **Never** rely on delayed `location.assign` (~5s) — iOS keeps the old URL until HTML arrives, so a delayed assign aborts the in-flight hop and loops.
   - **Never** remove assign entirely after hide (1.0.777 regression) — hop never starts.
2. **False SQLITE_BUSY** (1.0.775): `/busy|locked/i` matched “blocked” / `ENOTLOCKED` → false 503 / stub workspaces.
   - Use `lib/isSqliteBusyError.js` only (`SQLITE_BUSY` / `database is locked`).
3. **HTML failFast + stub workspace** (1.0.775): brittle shells. Keep failFast for `inbox.json` only; HTML uses real workspace + shell-first paint.
4. **Session store**: `busy_timeout=0` + short retries (`lib/sqliteSessionStore.js`) — do not wait 5s×N on menu hops.

### Locked-in code
- `public/js/navbar-shell.js` — mobile menu leaving links: preventDefault + immediate assign; progress Retry only (no delayed assign watchdog).
- `lib/isSqliteBusyError.js` — shared narrow busy helper.
- `lib/sqliteSessionStore.js` — fail-fast busy retries.
- `middleware/withWorkspace.js` — `inboxHydrateFailFast` for inbox.json only (no `lightHtmlFailFast` stub).

### Do not
- Hide `#mobileMenu` / panel and expect default `<a>` navigation on iOS.
- Reintroduce `/busy|locked/i` or HTML workspace stubs on “busy”.
- Auto `location.assign` on a timer while an HTML hop may still be in flight.

## 2026-11-14 — Reviews/Q&A still won’t open: session busy + HTML failFast (1.0.775) — SUPERSEDED by 776–778

### What / why (historical)
- Sync SQLite writers made session `get` / workspace HTML reads fail or wait 5s — nav spinner never cleared (“doesn’t open”).
- 775 added session busy retry + HTML failFast/stub; stub + over-broad busy matching made pages look down — fixed in 776; mobile assign pattern locked in 778.

### Key files
- `lib/sqliteSessionStore.js`, `middleware/withWorkspace.js`, `lib/isSqliteBusyError.js`

## 2026-11-14 — Unstick Reviews/Q&A after Directory (1.0.774)

### What / why
- Directory HTML still deferred category repair (saveWorkspace) and inbox re-normalized every listing — blocked SQLite / event loop so Reviews/Q&A hydrate failed.
- Stop repair on HTML hops; directory inbox uses light listing projection; Reviews/Q&A hydrateMax 8.

### Key files
- `routes/directory.js`, `services/directoryStore.js`, `views/seo_qa.ejs`, `views/business_reviews.ejs`

## 2026-11-14 — Directory listing hydrate crash harden (1.0.773)

### What / why
- After 772, Directory “crashed / doesn’t load”. Shell stays empty; hydrate renderRow is the only paint path.
- Hardened renderRow (no EJS `//` regex landmines, finite ratings, per-row try/catch), slim inbox JSON, tolerate bad listing rows in listListings.

### Key files
- `views/directory.ejs`, `routes/directory.js`, `services/directoryStore.js`

## 2026-11-14 — Directory listing rows: address/phone/web/rating/summary (1.0.772)

### What
- Dashboard listing cards show address, phone, website, review score, and review summary (not city/blurb only).
- Drop bogus AI placeholder “paragraph text” from public summaries.

### Key files
- `views/directory.ejs`, `services/reviewIntel.js`

## 2026-11-14 — Directory review summary customer-facing (1.0.771)

### What / why
- Review hunt AI prompt was written for sales reps and ended with a “sales angle”; that same text fed the public directory.
- Prompt is now Google-Maps-style for shoppers; `toPublicReviewSummary` / `toPublicReviewSnippet` strip sales coaching and hunt labels on publish + public API.

### Key files
- `services/reviewIntel.js`, `services/directoryStore.js`, `services/directoryPublic.js`, `services/directoryPagePrompt.js`

## 2026-11-14 — Directory scrape batch save (unstick Reviews/Q&A) (1.0.770)

### What / why
- 769 background scrape still called per-listing directory save (full workspace rewrite) → SQLite writer locked Reviews/Q&A hydrate.
- Fix: mutate listings in memory via `applyLeadToBundle`, one `directoryStore.save` at end; Q&A inbox + middleware failFast → 503 pending.

### Key files
- `routes/directory.js`, `services/directoryStore.js`, `routes/seoQa.js`, `middleware/withWorkspace.js`

## 2026-11-14 — Directory scrape background (unstick app) (1.0.769)

### What / why
- 768 ran Outscraper+saveWorkspace inline on POST and froze authenticated hops (health stayed green).
- Scrape now returns 202 + background job; UI polls status. Menu nav watchdog 5s (was 1.8s).

### Key files
- `routes/directory.js`, `views/directory.ejs`, `public/js/navbar-shell.js`

## 2026-11-14 — Directory Pull reviews (Outscraper) (1.0.768)

### What
- `POST /directory/listings/scrape-reviews` — selected listings → `runReviewHuntForLead` → update lead → refresh listing (public API fields already exist).
- Cap 15/run; UI checkboxes + Pull reviews + per-row Reviews.

### Key files
- `routes/directory.js`, `views/directory.ejs`

## 2026-11-14 — Menu tap freeze: backdrop-only swipe + Marketing Studio warm (1.0.767)

### Evidence
- User screenshot: drawer open, Reviews stuck :active, Marketing Studio behind — tap did not navigate.
- Cause: swipe-close drag started on panel padding and preventDefault’d the link; Marketing Studio HTML also awaited getAllLeads (SQLite lock).

### Fix
- Open drawer: swipe-close only from dimmed backdrop; 1.8s menu-nav watchdog assign if URL unchanged.
- `/direct-mail` warm-only leads (no await getAllLeads / Drive on paint).

## 2026-11-14 — Nav timing evidence (1.0.766)

### What / why
- Stop claiming “fixed” from code review alone. Client posts click→pageshow / hydrate to `/nav-timing.json`; owners read `/nav-timing/recent.json`. Pass: pageshow < 1.5s, hydrate < 4s.

### Key files
- `lib/navTimingStore.js`, `routes/navTiming.js`, `public/js/navbar-shell.js`

## 2026-11-14 — Shell-first Activity/Cadences + Pipeline no-302 (1.0.765)

### What / why
- 764 throttled session touch but Activity/Cadences/Pipeline still awaited fat lead scans before paint — user still felt “not fixed.”
- Activity HTML shells + `/activity/api` hydrate; Cadences warm-or-shell + `/sequences/extras.json`; Pipeline nav goes straight to `/prospecting?tab=pipeline` and uses warm leads + lite folders (no `listLeadsByFolderKeys` on paint).

### Key files
- `routes/activity.js`, `public/js/activity-page.js`, `routes/sequences.js`, `routes/prospecting.js`, `views/partials/app_nav_items.ejs`

## 2026-11-14 — App-wide loading: SQLite session + deferred scans (1.0.764)

### What / why
- App still felt stuck after 763 because every hop `touch()`ed http_sessions on the same SQLite as leads, and Today/Pipeline scheduled cold `getAllLeads` 4s after paint.
- Throttle session touch 5m; remove deferred paint scans; gate switch/open warm; progress (not frost) on all in-app hops; short workspace doc cache; no HTML switcher/seed kicks.

### Key files
- `lib/sqliteSessionStore.js`, `server.js`, `routes/today.js`, `routes/prospecting.js`, `routes/workspaces.js`, `middleware/withWorkspace.js`, `public/js/navbar-shell.js`

## 2026-11-14 — Durable Reviews/Q&A open path (1.0.763)

### What / why
- Kept bouncing: full-screen frost trapped taps (760) ↔ silent white void (761) while every hop dirtied the SQLite session and hydrate retried for minutes.
- Durable fix: thin `pointer-events:none` top progress (not frost); only write session workspace ids when changed; hydrate max 5 + Retry button.

### Key files
- `public/js/navbar-shell.js`, `public/css/custom.css`, `middleware/withWorkspace.js`, Reviews/Q&A views

## 2026-11-14 — Mobile menu would not open (1.0.762)

### What / why
- Hamburger sits in the left 30px edge strip. Swipe handler `preventDefault`’d those touches; any finger wobble skipped the click replay → menu dead.
- Also cleared stuck frost on open and stale `overflow-hidden` when the drawer was already closed.
- Fix: never claim touches that start on `button`/`a`/controls (open or closed).

### Key files
- `public/js/navbar-shell.js`

## 2026-11-14 — Drop iOS frost on Reviews/Q&A hops (1.0.761)

### What / why
- 760 re-enabled untilPageShow frost on iPhone for SEO hops; users sat behind the AdHello spinner on every Reviews/Q&A tap (“loading too slow”).
- Keep the open-menu tap-steal fix; skip frost again for common menu hops on phone and desktop.

### Key files
- `public/js/navbar-shell.js`

## 2026-11-14 — iOS menu tap to Reviews froze (1.0.760)

### What / why
- Screenshot: Directory still showing, menu open, Reviews `:active` — tap never navigated.
- Open-menu swipe-close claimed touches on nav links (slight wobble → preventDefault → no click).
- skipFrost on iOS also hid the hop behind a silent white void when HTML was slow.
- Fix: don’t start swipe-drag when menu is open and target is a link/button; desktop-only skipFrost; iOS keeps light frost + Retry.

### Key files
- `public/js/navbar-shell.js`, `tests/navLoadingOverlay.test.js`

## 2026-11-14 — Reviews/Q&A shell-first; Directory repair cache-only (1.0.759)

### What / why
- Directory fixed (758), but Reviews/Q&A stayed on Loading. Prefer-SSR still did sync store reads on HTML; Directory background repair’s N×getLead contended SQLite with fail-fast hydrate.
- Fix: shell-first HTML for Reviews + Q&A (hydrate `/inbox.json`); repair warm-cache only unless `allowGetLead`; more hydrate retries.

### Key files
- `routes/businessReviews.js`, `routes/seoQa.js`, `services/directoryStore.js`, views

## 2026-11-13 — Directory EJS crash: `<%= ` in JS comment (1.0.758)

### What / why
- `views/directory.ejs` had a script comment containing literal `<%=`. EJS treated it as an open tag → "Could not find matching close tag" → every `/directory` HTML render 500'd (crash / not loading). Prior 756/757 work never reached a successful paint for that reason.
- Fix: rewrite the comment without `<%=`; test asserts the view compiles and has no `<%= ` inside `//` comments.

### Key files
- `views/directory.ejs`, `tests/directoryPublic.test.js`

## 2026-11-13 — Directory still blocked after 756 (1.0.757)

### What / why
- 756 deferred repair but kicked it in the same tick as `res.render` and dirtied `req.session`. Sessions share the app SQLite file — N×getLead/saveWorkspace starved session save / HTML flush so Directory still never painted.
- Fix: shell-first + `/inbox.json` hydrate; schedule repair only on `res.finish` (+2.5s delay); in-memory inflight guard (no session flag); yield every 5 getLeads; fire `adhello:inbox-hydrated`.

### Key files
- `routes/directory.js`, `services/directoryStore.js`, `views/directory.ejs`

## 2026-11-13 — Directory stuck on Loading (1.0.756)

### What / why
- `/directory` shell+hydrate awaited `repairJobTypeCategories` on every `/inbox.json` (N×getLead + saveWorkspace). Under load that hung past the 12s abort with no retries.
- Fix: SSR listings from workspace.directory; category repair is background once/session; hydrate retries + SQLITE_BUSY pending.

### Key files
- `routes/directory.js`, `views/directory.ejs`

## 2026-11-13 — Notifications + Today extras warm-only (1.0.755)

### What / why
- Follow-up to 754: Notifications HTML still cold-scanned inbound/searches; Today `extras.json` awaited full `getAllLeads` and contended the next menu hop.
- Fix: Notifications paint warm-only; extras soft-busy until lead cache is warm + client retries.

### Key files
- `routes/notifications.js`, `routes/today.js`, `views/today.ejs`

## 2026-11-13 — Site-wide menu hops: no frost abort, no cold paint scan (1.0.754)

### What / why
- User: whole site slow; half of menu items need manual refresh.
- Frost auto-`location.assign` on stall aborted in-flight HTML for Today/Pipeline/Folders.
- Today/Pipeline still *started* cold `getAllLeads` on cache miss (raced 1.5s) — scan kept SQLite locked for the next hop.
- Fix: skip frost on common menu paths; stall shows Retry only (no auto-assign); warm-only paint + deferred cold scan; skip `ensureWorkspaceAndMember` on all navFastPath hops.

### Key files
- `public/js/navbar-shell.js`, `routes/today.js`, `routes/prospecting.js`, `middleware/withWorkspace.js`

## 2026-11-13 — Reviews/Q&A false busy on lead scans (1.0.753)

### What / why
- `/inbox.json` returned soft-busy whenever *any* lead list scan or switcher build was inflight. Reviews/Q&A do not need leads — that gate left Loading stuck during folder searches / warm scans while MCP still read the store fine.
- Fix: remove lead/switcher soft-busy; SSR inbox with fail-fast KV (shell+hydrate only on real SQLITE_BUSY).

### Key files
- `routes/businessReviews.js`, `routes/seoQa.js`

## 2026-11-13 — Stop light-hop frost assign loop + fix SW syntax (1.0.752)

### What / why
- Leave-nav frost auto-`location.assign` on Reviews/Q&A aborted the in-flight HTML document and looped; 751’s shorter stall made it worse.
- `public/sw.js` had `CACHE_VERSION = '…',` (comma) since 742 — SyntaxError, clients stuck on last good SW.
- Fix: skip untilPageShow frost for light SEO hops; semicolon in SW; bump to 752.

### Key files
- `public/js/navbar-shell.js`, `public/sw.js`

## 2026-11-13 — Fail-fast hydrate + short light frost (1.0.751)

### What / why
- Soft-busy retries still left Reviews/Q&A looking dead: sync KV waited full `busy_timeout=5000`, and light-hop frost sat 6–14s.
- Fix: `tryGetKvSync` (busy_timeout 0) for inbox reads → immediate `pending`; skip member ensure on light HTML; shorten Reviews/Q&A frost + tap-dismiss.

### Key files
- `services/database.js`, `services/businessReviews.js`, `routes/businessReviews.js`, `middleware/withWorkspace.js`, `public/js/navbar-shell.js`

## 2026-11-13 — Inbox JSON skip member ensure + bell searches (1.0.750)

### What / why
- After 749, `/inbox.json` still awaited `ensureWorkspaceAndMember` (extra sync getWorkspace) and bell polls still ran `getAllSearches` (kvList + N parses), racing Reviews/Q&A hydrate.
- Fix: skip member ensure on `appJsonFastPath`; bell polls use logged notifications only (full Notifications page still loads searches).

### Key files
- `middleware/withWorkspace.js`, `routes/notifications.js`

## 2026-11-13 — Bell idle boot still frosted hydrate (1.0.749)

### What / why
- `_deferNavExtras` used `requestIdleCallback(boot, {timeout:12000})`. Idle often fires right after paint — not after 12s — so bell/inbound raced Reviews/Q&A `/inbox.json`.
- Fix: absolute `setTimeout(boot, 15000)` only; skip script-seed on light inbox hops; inbox soft-busy while switcher inflight; longer hydrate abort/retries.

### Key files
- `views/partials/navbar_scripts.ejs`, `middleware/withWorkspace.js`, `routes/businessReviews.js`, `routes/seoQa.js`

## 2026-11-13 — Unstick switcher race that froze Reviews/Q&A (1.0.748)

### What / why
- 1.0.747 raced a 400ms switcher build on cold HTML hops. better-sqlite3 KV is sync — `setTimeout` cannot cancel it — so Reviews/Q&A `/inbox.json` hydrate stayed busy.
- Fix: cache-only on nav/inbox hops; warm only on non-inbox HTML; no idle switcher prefetch; `switcher.json` shares inflight + soft-busy when lead scan owns SQLite; more hydrate retries.

### Key files
- `middleware/withWorkspace.js`, `routes/workspaces.js`, `public/js/sidebarShell.js`, `views/business_reviews.ejs`, `views/seo_qa.ejs`

## 2026-11-13 — Workspace switcher missing workspaces (1.0.747)

### What / why
- HTML nav fast-path on switcher cache miss painted only the active workspace. Background warm filled the cache too late for the already-rendered menu, so users saw a single workspace (e.g. Flooring) until a lucky later hop.
- Fix: race the switcher build ~400ms on miss; `GET /workspaces/switcher.json`; sidebarShell hydrates the full list on idle + menu open.

### Key files
- `middleware/withWorkspace.js`, `routes/workspaces.js`, `public/js/sidebarShell.js`

## 2026-11-13 — iOS blank white after stalled hop (1.0.746)

### What / why
- Absolute frost clear after Retry grace called `hideNavLoading()` only. On iOS the outgoing page is already discarded, so peeling frost revealed a pure white void when the next HTML never arrived.
- Fix: after stall grace, `location.assign(pendingHref)` or `reload()` (same as Retry). Directory edit drawer also starts `hidden` (not translate-only) and drops the SSR JSON seed that HTML-escaped into broken JS.

### Key files
- `public/js/navbar-shell.js`, `views/directory.ejs`

## 2026-11-13 — Reviews/Q&A still stuck: bell cold scan (1.0.744)

### What / why
- 740’s “warm-first 800ms race” still **started** `listLeadsWithInboundEvents` on cache miss. better-sqlite3 `.all()` is sync — that scan locked SQLite and frosted Reviews/Q&A `/inbox.json` hydrate.
- Fix: bell/inbound polls are **warm-only** (never start a cold scan). Full Notifications page may cold-scan. Keyset-page inbound list like `getAllLeads`. Defer bell scripts until `adhello:inbox-hydrated` (12s fallback). Inbox returns `pending` while `countLeadsListInflight() > 0`.

### Key files
- `routes/notifications.js`, `services/database.js`, `routes/businessReviews.js`, `routes/seoQa.js`
- `views/partials/navbar_scripts.ejs`, `views/business_reviews.ejs`, `views/seo_qa.ejs`

## 2026-11-13 — Frost must not brick the app (1.0.741)

### What / why
- After 740, leave-nav frost stayed forever once stalled (Retry only, no absolute clear). Full-screen `pointer-events:auto` overlay made the whole app look “not loading.”
- Fix: stall → show Retry → absolute clear after 5s desktop / 10s mobile so hops cannot trap the UI.

### Key files
- `public/js/navbar-shell.js`

## 2026-11-13 — Remembered frost/SQLite fix reapplied (1.0.740)

### What / why
- User: still broken on 739 — “remember the fix” (1.0.726 rule: never cold `getAllLeads` on hot paths; frost must not lie).
- Regressions: (1) leave-nav frost peeled early on desktop → hops looked like “nothing opens”; (2) bell `/notifications` cold `listLeadsWithInboundEvents` contended with SEO hydrate; (3) Pipeline still awaited full `getAllLeads`; (4) scheduler startup unscoped scans at 8–13s post-deploy.
- Fix: keep frost until pageshow + Retry; bell warm-first 800ms race; Pipeline `leadsForPipelinePaint`; defer Engagement/etc. bell scripts; delay startup unscoped scans to 90s+.

### Key files
- `public/js/navbar-shell.js`, `routes/notifications.js`, `routes/prospecting.js`
- `views/partials/navbar_scripts.ejs`, `services/scheduler.js`, `services/database.js`

## 2026-11-13 — Engagement / Reviews / Q&A / Links still stuck (1.0.739)

### What / why
- 1.0.738 PR never merged — production stayed on **1.0.737**.
- Same freeze class also hit Engagement (fragment hydrate) and Backlinks (HTML awaited agency DFS resolve + localSeo load).
- Fix on top of 738: Backlinks `pageLocalsLight` (req.workspace only) + `/status.json` DFS upgrade; Engagement fragment retries + busy 503; yield while parsing engagement/activity lead filters; Engagement in light frost destinations; ship **1.0.739** to main.

### Key files
- `routes/backlinks.js`, `views/backlinks.ejs`, `routes/engagement.js`, `views/engagement.ejs`
- `services/database.js`, `public/js/navbar-shell.js`, plus 738 Review/Q&A/Today files

## 2026-11-12 — Reviews/Q&A still stuck after 737 (1.0.738)

### What / why
- 1.0.737 stopped Reports cold scans, but Reviews/Q&A still failed to hydrate for some users.
- Root causes left: (1) `getAllLeadsUnscoped` still did one monolithic `SELECT … .all()` (scheduler sequences every 15m + startup referral), locking SQLite; (2) `/today` awaited a cold `getAllLeads` on first paint; (3) client hydrate aborted at **5s** (same as `busy_timeout`) with no retry; (4) shell never applied settings from `/inbox.json`; (5) SW cache version stuck at 1.0.717.
- Fix: keyset-page `getAllLeadsUnscoped`; Today warm-first with 1.5s race then paint; inbox.json returns `pending: true` on SQLITE_BUSY; hydrate retries (12s, up to 3); apply settings on hydrate; bump PWA cache to 1.0.738.

### Key files
- `services/database.js`, `routes/today.js`, `routes/businessReviews.js`, `routes/seoQa.js`
- `views/business_reviews.ejs`, `views/seo_qa.ejs`, `public/sw.js`

## 2026-11-11 — Public business Directory (1.0.727–729)

### What shipped
- SEO → **Directory** dashboard (`/directory`): curate Pipeline leads → published listings with slugs.
- Public APIs (CORS open, no session): `/api/public/directory/:token/feed.json` + `/businesses/:slug.json` with `item_list_schema` / `local_business_schema`.
- AI Studio page-builder prompt at `/directory/page-prompt.txt` — index + per-slug detail, SSR/JSON-LD.
- Pipeline float bar **More → Directory** bulk-adds selected leads into **this workspace’s** directory (`POST /directory/listings/bulk`).
- **Per-workspace custom domain**: Live directory URL (e.g. `https://flooringquote.com/directory`) drives the prompt. Never default the public site to AdHello.io — AdHello only hosts the JSON feeds.
- Pattern mirrors Q&A: Leads OS owns curation/APIs; the brand’s AI Studio owns design/SSR pages. Do **not** call `ensurePublicToken` on GET (mint on Save settings only).

### Key files
- `services/directoryStore.js`, `directoryPublic.js`, `directoryPagePrompt.js`
- `routes/directory.js`, `routes/directoryPublic.js`, `views/directory.ejs`
- `views/partials/bulk_action_bar.ejs` — `#bulkAddDirectoryBtn`

## 2026-11-12 — Reports still kicked cold scans (1.0.737)

### What / why
- 1.0.736 was live but Reviews/Q&A still frosted: Reports `void getAllLeads` (fire-and-forget) still ran sync SQLite on the event loop.
- Fix: **no cold lead scan from Reports at all**; skip outreach coach when cache cold; Reports in `_lightChrome`; shorter frost failsafe on SEO/Reports hops; inbox hydrate abort 5s.

### Key files
- `services/salesTrackerLocals.js`, `routes/analytics.js`, `views/partials/head.ejs`, `public/js/navbar-shell.js`

## 2026-11-12 — Reports froze Reviews / Q&A (1.0.736)

### What / why
- `/reports` always ran `loadSalesTrackerLocals` → cold `getAllLeads` (+ outreach coach could scan again). That held SQLite and frosted Business Reviews / Q&A hops.
- Fix: Reports uses warm `peekCachedLeads` only (`allowColdScan: false`); background warm; light chrome for reports; Reviews shell skips settings/store KV reads.

### Key files
- `routes/analytics.js`, `services/salesTrackerLocals.js`, `routes/businessReviews.js`, `views/partials/navbar_scripts.ejs`

## 2026-11-12 — Bad Gateway from OFFSET lead paging (1.0.735)

### What / why
- `getAllLeads` OFFSET chunks (1.0.733) re-scanned earlier rows → long SQLite holds → Render **502 Bad Gateway** while other hops waited on `busy_timeout`.
- Fix: **keyset** paging (`key < cursor`) + denser yields; unscoped scan also yields while parsing.

### Key files
- `services/database.js` — `getAllLeads` / `getAllLeadsUnscoped`

## 2026-11-12 — Directory shell-first paint (1.0.734)

### What / why
- SEO → **Directory** was SSR-blocking on first paint while background lead scans held SQLite — same frost class as Reviews/Q&A.
- Fix: HTML shell (`shell: true`) + hydrate listings/KPIs from `/directory/inbox.json` (mirrors Business Reviews / Q&A).

### Key files
- `routes/directory.js`, `views/directory.ejs`

## 2026-11-11 — Reviews-app / lead scans must not freeze Agency OS (1.0.725–733)

### Symptom
- Reviews (member) app showed **Link unavailable** / “Something went wrong…”
- After that was fixed, Agency OS **Folders**, **Business Reviews**, and **Q&A** stopped loading (nav frost / hang). Same class of “old” menu-hop failures.
- Recurred across **lots of pages** after deploys: cold **`getAllLeads`** on 2k+ lead workspaces blocked the Node process; form-sync + Customers touch-sort made it worse.

### Root causes
1. **1.0.722 shared team book** used `ctx.bookMemberId` on Home/Customers but `loadContext()` never set it → `memberWork` threw `invalid scope` → invalid-link screen. Fixed in **1.0.725** by always setting `bookMemberId = work.teamBookMemberId(...)` in `loadContext`.
2. Once the app loaded again, every Home/Customers/Referrals hop **awaited** `repairCallSmsContactLeads` → full **`getAllLeads`**, locking SQLite (`busy_timeout = 5000`) and starving Folders / Reviews / Q&A. Fixed in **1.0.726** (inbound-only list inside repair).
3. **1.0.732**: Customers touch-sort still called `getAllLeads`; Home/Customers/Referrals still **awaited** repair. Fixed by fire-and-forget repair + `listLeadsWithInboundEvents` for the touch index.
4. **1.0.733**: Bell `listPendingForMember` awaited `syncRecentFormLeads` → cold `getAllLeads`; giant single `.all()` froze the event loop. Fixed: fire-and-forget form sync (unless `forceFormSync`), form sync uses warm cache / inbound-only, `getAllLeads` pages in chunks with yields.

### Durable rules
- Never await a full workspace `getAllLeads` on member-app request paths (Home, Customers, bell). Prefer `listLeadsWithInboundEvents` / `peekCachedLeads`.
- Do **not** `await` `repairCallSmsContactLeads` / website-form repair / form sync on HTML or bell hops — `void …catch` (tests may `forceFormSync`).
- Cold `getAllLeads` must page + yield so other menu hops stay responsive after deploys clear the cache.
- Folders lite + SEO/Reviews/Q&A pages stay on light chrome (skip softphone / heavy nav extras on first paint).
- If menu hops “look like old frost bugs” again, check for a new hot-path `getAllLeads` / awaited repair/sync before rewriting nav frost.

### Key files
- `routes/memberApp.js` — `loadContext` must set `bookMemberId`; no awaited repair / getAllLeads on list hops
- `services/memberGhlAlerts.js` — repair + pending lists; throttle + inbound-only; form sync fire-and-forget
- `services/ghlFormLeadSync.js` — no cold getAllLeads
- `services/database.js` — `peekCachedLeads`, chunked `getAllLeads`
- `services/memberCustomerGhl.js` — post-sync repair with `force: true`
- `views/partials/navbar_scripts.ejs` — Folders lite skips softphone
