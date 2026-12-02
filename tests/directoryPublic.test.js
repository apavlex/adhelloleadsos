/**
 * Public directory feed + detail + store publish flow.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-public-'));

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const dbService = require('../services/database');
const directoryStore = require('../services/directoryStore');
const directoryPublic = require('../services/directoryPublic');
const { buildDirectoryPagePrompt } = require('../services/directoryPagePrompt');

function ejsCompileOrThrow(src) {
  ejs.compile(src, { filename: 'directory.ejs' });
}

const WID = 'ws_directory_public';

describe('public business directory', () => {
  beforeEach(async () => {
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Directory Co',
      ownerUserId: 'owner@example.com',
      members: [{ email: 'owner@example.com', role: 'admin' }],
      directory: null,
    });
    await dbService.saveLead({
      key: 'lead:chimney_1',
      workspaceId: WID,
      title: 'Acme Chimney Sweep',
      categoryName: 'Chimney Sweep',
      city: 'Austin',
      state: 'TX',
      phone: '+15551234567',
      website: 'https://acmechimney.example',
      totalScore: 4.8,
      reviewsCount: 42,
      address: '100 Main St',
      contractorLicenseNumber: 'CCB-123456',
      contractorRegistry: 'OR_CCB',
      description: 'Family-owned chimney cleaning and repair across Austin.',
      reviewSnippets: [
        'They were on time and cleaned everything carefully.',
        'Great communication and fair pricing.',
      ],
      reviewIntel: {
        summary:
          'Customers praise punctuality and careful cleanup. A sales angle is review velocity.',
      },
    });
  });

  it('publishes a lead and serves index + slug detail with schema', async () => {
    const listing = await directoryStore.upsertFromLead(WID, 'lead:chimney_1', { published: true });
    assert.equal(listing.published, true);
    assert.equal(listing.slug, 'acme-chimney-sweep');
    assert.equal(listing.name, 'Acme Chimney Sweep');
    assert.equal(listing.category, 'Chimney Sweep');
    assert.equal(listing.licenseNumber, 'CCB-123456');
    assert.equal(listing.licenseLabel, 'CCB');
    assert.match(listing.description, /Family-owned/);
    assert.equal(listing.rating, 4.8);
    assert.equal(listing.reviewCount, 42);
    assert.equal(listing.reviewSentiment, 'positive');
    assert.equal(listing.reviewSnippets.length, 2);
    assert.match(listing.reviewSummary, /punctuality/i);
    assert.doesNotMatch(listing.reviewSummary, /sales angle/i);

    const bundle = await directoryStore.ensurePublicToken(WID);
    const token = bundle.settings.publicToken;
    assert.match(token, /^dir_/);

    const feed = await directoryPublic.getPublicFeed(token);
    assert.equal(feed.businesses.length, 1);
    assert.equal(feed.businesses[0].slug, 'acme-chimney-sweep');
    assert.equal(feed.businesses[0].category, 'Chimney Sweep');
    assert.equal(feed.businesses[0].license_number, 'CCB-123456');
    assert.equal(feed.businesses[0].license_label, 'CCB');
    assert.equal(feed.businesses[0].review_sentiment, 'positive');
    assert.equal(feed.businesses[0].reviews.length, 2);
    assert.match(feed.businesses[0].description, /Family-owned/);
    assert.equal(feed.item_list_schema['@type'], 'ItemList');
    assert.equal(feed.item_list_schema.numberOfItems, 1);

    const detail = await directoryPublic.getPublicBusiness(token, 'acme-chimney-sweep');
    assert.equal(detail.business.name, 'Acme Chimney Sweep');
    assert.equal(detail.local_business_schema['@type'], 'LocalBusiness');
    assert.equal(detail.local_business_schema.telephone, '+15551234567');
    assert.equal(detail.local_business_schema.aggregateRating.ratingValue, 4.8);
    assert.equal(detail.local_business_schema.review.length, 2);
    assert.equal(detail.local_business_schema.review[0]['@type'], 'Review');
  });

  it('hides unpublished listings from the public feed', async () => {
    await directoryStore.upsertFromLead(WID, 'lead:chimney_1', { published: false });
    const bundle = await directoryStore.ensurePublicToken(WID);
    const feed = await directoryPublic.getPublicFeed(bundle.settings.publicToken);
    assert.equal(feed.businesses.length, 0);
  });

  it('humanizes slug-style business names to spaces (keeps A-1 / 24/7)', () => {
    assert.equal(
      directoryStore.humanizeListingName('4-Elements-Landscape-Design'),
      '4 Elements Landscape Design',
    );
    assert.equal(
      directoryStore.humanizeListingName('A-1-Top-Notch-Roofing-INC'),
      'A-1 Top Notch Roofing INC',
    );
    assert.equal(directoryStore.humanizeListingName('24-7-Heating-Cooling'), '24/7 Heating Cooling');
    assert.equal(directoryStore.humanizeListingName('A-1'), 'A-1');
    assert.equal(directoryStore.humanizeListingName('Acme Chimney Sweep'), 'Acme Chimney Sweep');
  });

  it('serves humanized names on the public feed when stored names are slug-like', async () => {
    const bundle = await directoryStore.ensurePublicToken(WID);
    const id = 'dir_slug_name_1';
    bundle.listings[id] = {
      id,
      slug: '4-elements-landscape-design',
      name: '4-Elements-Landscape-Design',
      category: 'Landscaping',
      city: 'Portland',
      state: 'OR',
      published: true,
      publishedAt: new Date().toISOString(),
    };
    await directoryStore.save(WID, { listings: bundle.listings, settings: bundle.settings });

    const listed = directoryStore.listListings(await directoryStore.load(WID), { published: true });
    const row = listed.find((r) => r.id === id);
    assert.equal(row.name, '4 Elements Landscape Design');
    assert.equal(row.slug, '4-elements-landscape-design');

    const feed = await directoryPublic.getPublicFeed(bundle.settings.publicToken);
    const biz = feed.businesses.find((b) => b.slug === '4-elements-landscape-design');
    assert.ok(biz);
    assert.equal(biz.name, '4 Elements Landscape Design');
    const schemaItem = feed.item_list_schema.itemListElement.find(
      (el) => el.name === '4 Elements Landscape Design',
    );
    assert.ok(schemaItem);
  });

  it('uses Maps category, never pipeline jobType maps_business', async () => {
    await dbService.saveLead({
      key: 'lead:hvac_1',
      workspaceId: WID,
      title: 'Northside Air',
      jobType: 'maps_business',
      sourceType: 'maps_business',
      categoryName: 'HVAC contractor',
      city: 'Portland',
      state: 'OR',
    });
    const listing = await directoryStore.upsertFromLead(WID, 'lead:hvac_1', { published: true });
    assert.equal(listing.category, 'HVAC contractor');
    assert.notEqual(listing.category, 'maps_business');

    await dbService.saveLead({
      key: 'lead:jobtype_only',
      workspaceId: WID,
      title: 'Jobtype Only Co',
      jobType: 'maps_business',
      city: 'Tigard',
      state: 'OR',
    });
    const bare = await directoryStore.upsertFromLead(WID, 'lead:jobtype_only', { published: true });
    assert.equal(bare.category, '');

    // Stale rows that already stored maps_business get repaired from the lead.
    const bundle = await directoryStore.load(WID);
    const staleId = Object.keys(bundle.listings)[0];
    bundle.listings[staleId] = {
      ...bundle.listings[staleId],
      leadKey: 'lead:hvac_1',
      category: 'maps_business',
    };
    await directoryStore.save(WID, { listings: bundle.listings, settings: bundle.settings });
    const repaired = await directoryStore.repairJobTypeCategories(
      WID,
      await directoryStore.load(WID, { normalize: false }),
      { allowGetLead: true },
    );
    assert.ok(repaired.changed >= 1);
    const fixed = directoryStore.listListings(repaired.bundle).find((r) => r.leadKey === 'lead:hvac_1');
    assert.equal(fixed.category, 'HVAC contractor');
    assert.equal(directoryStore.isJobTypeCategorySlug('maps_business'), true);
    assert.equal(directoryStore.leadCategoryLabel({ jobType: 'maps_business' }), '');
    assert.equal(
      directoryStore.leadCategoryLabel({ jobType: 'maps_business', categoryName: 'Air duct cleaning' }),
      'Air duct cleaning',
    );
  });

  it('bulk-adds selected pipeline leads into the workspace directory only', async () => {
    await dbService.saveLead({
      key: 'lead:chimney_2',
      workspaceId: WID,
      title: 'Bee Cave Chimney',
      category: 'Chimney Sweep',
      city: 'Bee Cave',
      state: 'TX',
      phone: '+15559876543',
    });
    const result = await directoryStore.upsertManyFromLeads(
      WID,
      ['lead:chimney_1', 'lead:chimney_2', 'lead:missing'],
      { published: true },
    );
    assert.equal(result.added, 2);
    assert.equal(result.failed, 1);
    assert.equal(result.omitted, 0);
    const bundle = await directoryStore.load(WID);
    assert.equal(directoryStore.listListings(bundle, { published: true }).length, 2);
  });

  it('bulk publish can unpublish all except a keep set', async () => {
    await dbService.saveLead({
      key: 'lead:chimney_keep',
      workspaceId: WID,
      title: 'Keep Me Chimney',
      city: 'Austin',
      state: 'TX',
    });
    await dbService.saveLead({
      key: 'lead:chimney_drop',
      workspaceId: WID,
      title: 'Drop Me Chimney',
      city: 'Dallas',
      state: 'TX',
    });
    const keep = await directoryStore.upsertFromLead(WID, 'lead:chimney_keep', { published: true });
    const drop = await directoryStore.upsertFromLead(WID, 'lead:chimney_drop', { published: true });
    const result = await directoryStore.setPublishedBulk(WID, {
      listingIds: [keep.id],
      except: true,
    });
    assert.equal(result.changed, 1);
    assert.equal(result.kept, 1);
    assert.equal(result.except, true);
    const bundle = await directoryStore.load(WID);
    assert.equal(bundle.listings[keep.id].published, true);
    assert.equal(bundle.listings[drop.id].published, false);

    const republish = await directoryStore.setPublishedBulk(WID, {
      listingIds: [drop.id],
      published: true,
    });
    assert.equal(republish.changed, 1);
    const after = await directoryStore.load(WID);
    assert.equal(after.listings[drop.id].published, true);

    const unpubSel = await directoryStore.setPublishedBulk(WID, {
      listingIds: [keep.id, drop.id],
      published: false,
    });
    assert.equal(unpubSel.changed, 2);
  });

  it('bulk remove deletes only the selected directory listings', async () => {
    await dbService.saveLead({
      key: 'lead:dir_keep_bulk',
      workspaceId: WID,
      title: 'Keep This Listing',
      city: 'Vancouver',
      state: 'WA',
    });
    await dbService.saveLead({
      key: 'lead:dir_drop_a',
      workspaceId: WID,
      title: 'Drop A',
      city: 'Vancouver',
      state: 'WA',
    });
    await dbService.saveLead({
      key: 'lead:dir_drop_b',
      workspaceId: WID,
      title: 'Drop B',
      city: 'Camas',
      state: 'WA',
    });
    const keep = await directoryStore.upsertFromLead(WID, 'lead:dir_keep_bulk', { published: true });
    const dropA = await directoryStore.upsertFromLead(WID, 'lead:dir_drop_a', { published: false });
    const dropB = await directoryStore.upsertFromLead(WID, 'lead:dir_drop_b', { published: true });
    const result = await directoryStore.removeListingsBulk(WID, [dropA.id, dropB.id, 'missing-id', dropA.id]);
    assert.equal(result.removed, 2);
    assert.equal(result.missing, 1);
    const bundle = await directoryStore.load(WID);
    assert.ok(bundle.listings[keep.id]);
    assert.equal(bundle.listings[dropA.id], undefined);
    assert.equal(bundle.listings[dropB.id], undefined);
    const lead = await dbService.getLead('lead:dir_drop_a', WID);
    assert.ok(lead);
    assert.equal(lead.title, 'Drop A');
    await assert.rejects(
      () => directoryStore.removeListingsBulk(WID, []),
      (err) => err && err.code === 'BAD_REQUEST',
    );
  });

  it('updates listing fields from the edit drawer save path', async () => {
    const listing = await directoryStore.upsertFromLead(WID, 'lead:chimney_1', { published: true });
    const updated = await directoryStore.updateListing(WID, listing.id, {
      name: 'Acme Chimney Pros',
      category: 'Chimney sweep',
      description: 'Edited description for the website.',
      reviewSentiment: 'mostly_positive',
      reviewSnippets: 'On time and careful.\nFair pricing.',
      blurb: 'Trusted chimney crew',
      published: true,
    });
    assert.equal(updated.name, 'Acme Chimney Pros');
    assert.equal(updated.category, 'Chimney sweep');
    assert.match(updated.description, /Edited description/);
    assert.equal(updated.reviewSentiment, 'mostly_positive');
    assert.equal(updated.reviewSnippets.length, 2);
    assert.equal(updated.blurb, 'Trusted chimney crew');

    // maps_business cannot stick as a category via edit either.
    const cleared = await directoryStore.updateListing(WID, listing.id, { category: 'maps_business' });
    assert.equal(cleared.category, '');
  });

  it('page-builder prompt uses workspace custom domain, not AdHello.io', () => {
    const { originFromPageUrl } = require('../services/directoryPagePrompt');
    assert.equal(originFromPageUrl('https://flooringquote.com/directory'), 'https://flooringquote.com');

    const prompt = buildDirectoryPagePrompt({
      siteUrl: 'https://flooringquote.com',
      pathPrefix: '/directory',
      businessName: 'Flooring Quote',
      feedUrl: 'https://leads.example.com/api/public/directory/tok/feed.json',
      detailUrlTemplate: 'https://leads.example.com/api/public/directory/tok/businesses/{slug}.json',
      leadFormUrlTemplate: 'https://leads.example.com/api/public/directory/tok/businesses/{slug}/leads',
    });
    assert.match(prompt, /flooringquote\.com\/directory/);
    assert.match(prompt, /Flooring Quote/);
    assert.match(prompt, /feed\.json/);
    assert.match(prompt, /\{slug\}/);
    assert.match(prompt, /item_list_schema/);
    assert.match(prompt, /local_business_schema/);
    assert.match(prompt, /lead_form_url/);
    assert.match(prompt, /review_page_url/);
    assert.match(prompt, /Leave a review/i);
    assert.match(prompt, /\/leads/);
    assert.match(prompt, /Reviews app/i);
    assert.match(prompt, /review_sentiment/);
    assert.match(prompt, /reviews\[\]\.text|reviews:\s*\[\{\s*text/);
    assert.match(prompt, /do not use AdHello branding/i);
    assert.doesNotMatch(prompt, /https:\/\/adhello\.io\/directory/);

    const unset = buildDirectoryPagePrompt({ businessName: 'Flooring Quote' });
    assert.match(unset, /SET LIVE DIRECTORY URL/i);
    assert.doesNotMatch(unset, /https:\/\/adhello\.io/);
  });

  it('wires routes, nav, permissions, and pipeline More → Directory', () => {
    const root = path.join(__dirname, '..');
    const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
    const perms = fs.readFileSync(path.join(root, 'services/rolePermissions.js'), 'utf8');
    const nav = fs.readFileSync(path.join(root, 'views/partials/app_nav_items.ejs'), 'utf8');
    const seoNav = fs.readFileSync(path.join(root, 'views/partials/seo_local_rank_nav.ejs'), 'utf8');
    const routes = fs.readFileSync(path.join(root, 'routes/directory.js'), 'utf8');
    const view = fs.readFileSync(path.join(root, 'views/directory.ejs'), 'utf8');
    const bar = fs.readFileSync(path.join(root, 'views/partials/bulk_action_bar.ejs'), 'utf8');
    const moreIdx = bar.indexOf('id="bulkBarMore"');
    assert.match(server, /directoryPublicRoutes/);
    assert.match(server, /\/directory/);
    assert.match(perms, /id: 'directory'/);
    assert.match(nav, /href="\/directory"/);
    assert.match(seoNav, /href="\/directory"/);
    assert.match(routes, /\/listings\/bulk/);
    assert.match(routes, /upsertManyFromLeads/);
    assert.match(routes, /\/listings\/publish-bulk/);
    assert.match(routes, /setPublishedBulk/);
    assert.match(routes, /\/listings\/remove-bulk/);
    assert.match(routes, /removeListingsBulk/);
    const removeBulkAt = routes.indexOf("router.post('/listings/remove-bulk'");
    const removeOneAt = routes.indexOf("router.post('/listings/:id/remove'");
    assert.ok(removeBulkAt > 0 && removeOneAt > removeBulkAt);
    assert.match(view, /dirUnpublishOthersBtn/);
    assert.match(view, /dirRemoveSelectedBtn/);
    assert.match(view, /runRemoveBulk/);
    assert.match(view, /\/directory\/listings\/remove-bulk/);
    assert.match(view, /dirPublishSelectedBtn/);
    assert.match(view, /dirUnpublishSelectedBtn/);
    assert.match(view, /runPublishBulk/);
    const publishBulkAt = routes.indexOf("router.post('/listings/publish-bulk'");
    const publishOneAt = routes.indexOf("router.post('/listings/:id/publish'");
    assert.ok(publishBulkAt > 0 && publishOneAt > publishBulkAt);
    // Shell-first + hydrate; never kick category repair on HTML (locks Reviews/Q&A).
    assert.match(routes, /Shell-first always/);
    assert.match(routes, /Never schedule category repair on HTML hops/);
    assert.match(routes, /shell:\s*true/);
    assert.match(routes, /inboxHydrate/);
    assert.match(routes, /\/inbox\.json/);
    assert.match(routes, /light:\s*true/);
    assert.doesNotMatch(routes, /kickCategoryRepair\(/);
    const htmlGet = routes.slice(routes.indexOf("router.get('/',"), routes.indexOf("router.get('/page-prompt"));
    assert.doesNotMatch(htmlGet, /scheduleCategoryRepairAfterPaint\(/);
    assert.match(view, /\/directory\/inbox\.json/);
    assert.match(view, /runHydrate/);
    assert.match(view, /adhello:inbox-hydrated/);
    assert.match(view, /applyInbox/);
    // Large directories: unlock frost before chunked paint (not after sync map+innerHTML).
    assert.match(view, /CHUNK\s*=\s*48/);
    assert.match(view, /insertAdjacentHTML/);
    assert.match(view, /Inbox rows are slim/);
    assert.match(routes, /List rows only/);
    assert.doesNotMatch(
      routes.slice(routes.indexOf('function slimListingForInbox'), routes.indexOf('function slimNetworkMember')),
      /description:\s*row\.description/,
    );
    // A JS comment once contained literal "<%=" and EJS threw on every /directory render.
    assert.equal(
      view.split(/\n/).some((line) => /^\s*\/\//.test(line) && line.includes('<%=')),
      false,
    );
    ejsCompileOrThrow(view);
    assert.match(view, /showReviews/);
    assert.match(view, /reviewSentiment/);
    assert.match(view, /dirLeadFormUrl/);
    assert.match(view, /js-dir-open/);
    assert.match(view, /dirEditDrawer/);
    assert.match(view, /dirEditForm/);
    assert.match(view, /openEdit/);
    assert.match(view, /dirEditDrawer[\s\S]*\bhidden\b/);
    assert.doesNotMatch(view, /listings:\s*<%=\s*JSON\.stringify\(_listings\)/);
    assert.match(routes, /showReviews/);
    assert.match(routes, /updateListing/);
    assert.match(routes, /\/listings\/:id\.json/);
    assert.match(routes, /router\.post\('\/listings\/:id'/);
    assert.match(routes, /leadFormUrlTemplate/);
    const publicRoutes = fs.readFileSync(path.join(root, 'routes/directoryPublic.js'), 'utf8');
    assert.match(publicRoutes, /businesses\/:slug\/leads/);
    assert.ok(moreIdx >= 0);
    assert.ok(bar.indexOf('id="bulkAddDirectoryBtn"', moreIdx) > moreIdx);
    assert.match(bar, /\/directory\/listings\/bulk/);
    assert.match(bar, /__bulkDirectoryBound/);
    const selectedFn = bar.slice(bar.indexOf('function selectedKeys'), bar.indexOf('function say'));
    const earlyIdx = selectedFn.indexOf('__collectSelectedLeadKeysEarly');
    const checkboxIdx = selectedFn.indexOf('input.lead-checkbox:checked');
    assert.ok(earlyIdx >= 0 && earlyIdx < checkboxIdx, 'Select all keys are read before the visible page');
    assert.doesNotMatch(selectedFn, /if \(!out\.length && typeof window\.__collectSelectedLeadKeysEarly/);
    const dirClick = bar.slice(bar.indexOf("closest('#bulkAddDirectoryBtn')"));
    assert.match(dirClick, /BATCH = 200/);
    assert.match(dirClick, /function nextBatch/);
    const store = fs.readFileSync(path.join(root, 'services/directoryStore.js'), 'utf8');
    assert.match(store, /BULK_UPSERT_MAX = 200/);
    assert.match(store, /omitted/);
    assert.match(routes, /omitted: result\.omitted/);
  });

  it('keeps one directory listing per business', async () => {
    const wid = 'ws_directory_unique';
    await dbService.saveWorkspace(wid, {
      id: wid,
      name: 'Unique Directory',
      ownerUserId: 'owner@example.com',
      members: [{ email: 'owner@example.com', role: 'admin' }],
      directory: null,
    });
    const austinKey = await dbService.saveLead({
      workspaceId: wid,
      title: 'Acme Chimney Sweep',
      city: 'Austin',
      state: 'TX',
      phone: '(555) 123-4567',
      website: 'https://acmechimney.example',
    });
    // Saved as a different business, then edited to the Austin phone so the lead
    // store keeps two rows and the directory has to collapse them.
    const twinKey = await dbService.saveLead({
      workspaceId: wid,
      title: 'Totally Different Shop',
      city: 'Houston',
      state: 'TX',
      phone: '5552223333',
    });
    const dallasKey = await dbService.saveLead({
      workspaceId: wid,
      title: 'Acme Chimney Sweep',
      city: 'Dallas',
      state: 'TX',
      phone: '5559990000',
    });
    await dbService.updateLead(
      twinKey,
      {
        title: 'Acme Chimney Sweep',
        city: 'Austin',
        state: 'TX',
        phone: '5551234567',
        website: 'https://www.acmechimney.example/contact',
      },
      wid,
    );
    const result = await directoryStore.upsertManyFromLeads(
      wid,
      [austinKey, twinKey, dallasKey],
      { published: true },
    );
    assert.equal(result.added, 2);
    assert.equal(result.refreshed, 1);
    const bundle = await directoryStore.load(wid);
    const rows = directoryStore.listListings(bundle, { published: true });
    assert.equal(rows.length, 2);
    assert.equal(rows.filter((r) => /austin/i.test(r.city)).length, 1);

    await directoryStore.save(wid, {
      listings: {
        ...bundle.listings,
        dup_phone: {
          id: 'dup_phone',
          name: 'Acme Chimney Sweep',
          city: 'Austin',
          state: 'TX',
          phone: '555-123-4567',
          slug: 'acme-austin-copy',
          published: true,
          leadKey: 'lead:acme_extra',
        },
      },
    });
    const collapsed = await directoryStore.load(wid);
    assert.equal(directoryStore.listListings(collapsed, { published: true }).length, 2);
    assert.equal(Object.keys(collapsed.listings).length, 2);
    const austin = directoryStore.listListings(collapsed).find((r) => /austin/i.test(r.city));
    assert.ok(directoryStore.findBySlug(collapsed, austin.slug));
    assert.equal(directoryStore.findBySlug(collapsed, 'acme-austin-copy').id, austin.id);

    assert.equal(
      directoryStore.sameBusiness(
        {
          name: 'Acme Chimney Sweep',
          city: 'Austin',
          state: 'TX',
          phone: '5551234567',
          sourceUrl: 'https://www.yelp.com/biz/acme-austin',
        },
        {
          name: 'Acme Chimney Sweep',
          city: 'Austin',
          state: 'TX',
          phone: '5551234567',
          sourceUrl: 'https://www.angi.com/companylist/us/tx/austin/acme.htm',
        },
      ),
      true,
    );
    assert.equal(
      directoryStore.sameBusiness(
        {
          name: 'Acme Chimney Sweep',
          city: 'Austin',
          state: 'TX',
          sourceUrl: 'https://www.yelp.com/biz/acme-austin',
        },
        {
          name: 'Acme Chimney Sweep',
          city: 'Austin',
          state: 'TX',
          sourceUrl: 'https://www.yelp.com/biz/other-austin',
        },
      ),
      false,
    );
    assert.equal(
      directoryStore.sameBusiness(
        { name: 'Acme Chimney Sweep', city: 'Austin', state: 'TX', phone: '5551234567' },
        { name: 'Acme Chimney Sweep', city: 'Dallas', state: 'TX', phone: '5559990000' },
      ),
      false,
    );
  });
});
