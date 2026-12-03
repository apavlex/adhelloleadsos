/**
 * Public feed + detail helpers for the business directory.
 */
const directoryStore = require('./directoryStore');
const directoryMemberLink = require('./directoryMemberLink');
const { toPublicReviewSummary, toPublicReviewSnippet } = require('./reviewIntel');
const { getPublicBaseUrl } = require('../lib/publicBaseUrl');

function leadFormUrl(origin, token, slug) {
  const base = String(origin || '').replace(/\/$/, '');
  const tok = directoryStore.clean(token, 120);
  const s = directoryStore.clean(slug, 120);
  if (!base || !tok || !s) return '';
  return `${base}/api/public/directory/${encodeURIComponent(tok)}/businesses/${encodeURIComponent(s)}/leads`;
}

function publicListingView(row, settings = {}) {
  const showPhone = settings.showPhone !== false;
  const showWebsite = settings.showWebsite !== false;
  const showAddress = settings.showAddress !== false;
  const showRating = settings.showRating !== false;
  const showReviews = settings.showReviews !== false;
  const showDescription = settings.showDescription !== false;
  const snippets = Array.isArray(row.reviewSnippets)
    ? row.reviewSnippets
        .map((s) => toPublicReviewSnippet(String(s || ''), 400))
        .filter(Boolean)
        .slice(0, 5)
    : [];
  return {
    id: row.id,
    slug: row.slug,
    name: directoryStore.humanizeListingName(row.name) || row.name || '',
    category: row.category || '',
    city: row.city || '',
    state: row.state || '',
    address: showAddress ? row.address || '' : '',
    phone: showPhone ? row.phone || '' : '',
    website: showWebsite ? row.website || '' : '',
    rating: showRating ? row.rating : null,
    review_count: showRating ? row.reviewCount : null,
    review_sentiment: showRating || showReviews ? row.reviewSentiment || '' : '',
    // Customer-facing only — strip leftover sales-coaching sentences from old hunts.
    review_summary: showReviews ? toPublicReviewSummary(row.reviewSummary || '', 800) : '',
    reviews: showReviews
      ? snippets.map((text) => ({ text }))
      : [],
    image_url: row.imageUrl || '',
    description: showDescription ? row.description || '' : '',
    blurb: showDescription ? row.blurb || '' : '',
    license_number: row.licenseNumber || '',
    license_label: row.licenseLabel || (row.licenseNumber ? 'License' : ''),
    published_at: row.publishedAt || null,
  };
}

function buildItemListSchema(listings, pageUrl, pageTitle) {
  const elements = (Array.isArray(listings) ? listings : []).map((row, idx) => {
    const path = row.slug ? String(row.slug) : '';
    const itemUrl =
      pageUrl && path
        ? `${String(pageUrl).replace(/\/$/, '')}/${encodeURIComponent(path)}`
        : undefined;
    return {
      '@type': 'ListItem',
      position: idx + 1,
      name: row.name,
      ...(itemUrl ? { url: itemUrl } : {}),
    };
  });
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: pageTitle || 'Local Business Directory',
    ...(pageUrl ? { url: pageUrl } : {}),
    numberOfItems: elements.length,
    itemListElement: elements,
  };
}

function buildLocalBusinessSchema(row, pageUrl) {
  const url =
    pageUrl && row.slug
      ? `${String(pageUrl).replace(/\/$/, '')}/${encodeURIComponent(row.slug)}`
      : pageUrl || undefined;
  const image = row.imageUrl || row.image_url || '';
  const reviewCount =
    row.reviewCount != null
      ? row.reviewCount
      : row.review_count != null
        ? row.review_count
        : null;
  const sameAs = [];
  if (row.website) sameAs.push(String(row.website));
  const reviewPage =
    row.review_page_url || row.reviewPageUrl || row.sameAsExtra || '';
  if (reviewPage && !sameAs.includes(String(reviewPage))) sameAs.push(String(reviewPage));
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: row.name,
    ...(url ? { url } : {}),
    ...(sameAs.length ? { sameAs } : {}),
    ...(row.phone ? { telephone: row.phone } : {}),
    ...(image ? { image } : {}),
    ...(row.description || row.blurb
      ? { description: row.blurb || row.description }
      : {}),
    ...(row.category ? { additionalType: row.category } : {}),
  };
  if (row.address || row.city || row.state) {
    schema.address = {
      '@type': 'PostalAddress',
      ...(row.address ? { streetAddress: row.address } : {}),
      ...(row.city ? { addressLocality: row.city } : {}),
      ...(row.state ? { addressRegion: row.state } : {}),
    };
  }
  const licenseNo = row.licenseNumber || row.license_number || '';
  const licenseLabel = row.licenseLabel || row.license_label || 'License';
  if (licenseNo) {
    schema.identifier = `${licenseLabel} ${licenseNo}`.trim();
    schema.hasCredential = {
      '@type': 'EducationalOccupationalCredential',
      credentialCategory: licenseLabel,
      identifier: String(licenseNo),
    };
  }
  if (row.rating != null && Number.isFinite(Number(row.rating))) {
    schema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(row.rating),
      ...(reviewCount != null ? { reviewCount: Number(reviewCount) } : {}),
    };
  }
  const reviewBodies = Array.isArray(row.reviews)
    ? row.reviews.map((r) => (r && r.text) || r).map((s) => String(s || '').trim()).filter(Boolean)
    : Array.isArray(row.reviewSnippets)
      ? row.reviewSnippets.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
  if (reviewBodies.length) {
    schema.review = reviewBodies.slice(0, 5).map((text) => ({
      '@type': 'Review',
      reviewBody: text,
    }));
  }
  return schema;
}

async function loadByToken(token) {
  const workspaceId = await directoryStore.resolveWorkspaceIdByToken(token);
  if (!workspaceId) return null;
  const bundle = await directoryStore.ensurePublicToken(workspaceId);
  if (directoryStore.clean(bundle.settings.publicToken, 80) !== directoryStore.clean(token, 80)) {
    return null;
  }
  return { workspaceId, bundle };
}

async function getPublicFeed(token) {
  const resolved = await loadByToken(token);
  if (!resolved) {
    const err = new Error('Invalid or unknown publish token.');
    err.code = 'UNAUTHORIZED';
    throw err;
  }
  const { workspaceId, bundle } = resolved;
  const published = directoryStore.listListings(bundle, { published: true });
  const pageUrl = bundle.settings.pageUrl || '';
  const reviewById = await directoryMemberLink.reviewFieldsByListingId(workspaceId, published);
  const views = published.map((row) => {
    const view = publicListingView(row, bundle.settings);
    const review = reviewById.get(row.id) || directoryMemberLink.publicReviewFields(null);
    return {
      ...view,
      review_page_url: review.review_page_url || '',
      review_link_count: review.review_link_count || 0,
      reviews_app_url: review.reviews_app_url || '',
      reviews_linked: !!review.reviews_linked,
    };
  });
  return {
    page: {
      title: bundle.settings.pageTitle || 'Local Business Directory',
      business_name: bundle.settings.businessName || '',
      page_url: pageUrl,
      path_prefix: bundle.settings.pathPrefix || '/directory',
    },
    businesses: views,
    item_list_schema: buildItemListSchema(views, pageUrl, bundle.settings.pageTitle),
    counts: {
      published: published.length,
      draft: directoryStore.inboxSummary(bundle).draft,
    },
    seo_note:
      'Render these businesses in HTML on your directory index and inject item_list_schema as JSON-LD. Each business detail page should load /businesses/{slug}.json and inject local_business_schema. When review_page_url is set, link “Leave a review” to that Reviews page. When reviews_app_url is set, use it only on that business’s private partner dashboard (Open Reviews app) — never on public shopper pages.',
  };
}

async function getPublicBusiness(token, slug, { origin } = {}) {
  const resolved = await loadByToken(token);
  if (!resolved) {
    const err = new Error('Invalid or unknown publish token.');
    err.code = 'UNAUTHORIZED';
    throw err;
  }
  const { workspaceId, bundle } = resolved;
  const row = directoryStore.findBySlug(bundle, slug);
  if (!row) {
    const err = new Error('Business not found.');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const pageUrl = bundle.settings.pageUrl || '';
  const view = publicListingView(row, bundle.settings);
  const apiOrigin = String(origin || getPublicBaseUrl() || '').replace(/\/$/, '');
  const formUrl = leadFormUrl(apiOrigin, token, row.slug);
  const review = await directoryMemberLink.publicReviewFieldsForListing(workspaceId, row);
  return {
    page: {
      title: bundle.settings.pageTitle || 'Local Business Directory',
      business_name: bundle.settings.businessName || '',
      page_url: pageUrl,
      path_prefix: bundle.settings.pathPrefix || '/directory',
    },
    business: {
      ...view,
      review_page_url: review.review_page_url || '',
      review_slug: review.review_slug || '',
      review_links: review.review_links || [],
      review_link_count: review.review_link_count || 0,
      reviews_app_url: review.reviews_app_url || '',
      reviews_linked: !!review.reviews_linked,
    },
    review_page_url: review.review_page_url || '',
    review_links: review.review_links || [],
    reviews_app_url: review.reviews_app_url || '',
    reviews_linked: !!review.reviews_linked,
    lead_form_url: formUrl,
    local_business_schema: buildLocalBusinessSchema(
      { ...view, review_page_url: review.review_page_url || '' },
      pageUrl,
    ),
    seo_note:
      'Render this business in HTML and inject local_business_schema as JSON-LD on the detail page. When review_page_url is set, show a “Leave a review” button that opens the Reviews page (star rating + Google/Yelp links from the Reviews app). When reviews_app_url is set, show “Open Reviews app” only on that business’s private partner/dashboard surface (unique login for this biz) — never on the public shopper profile. POST name/phone/email/message to lead_form_url for quote leads.',
  };
}

module.exports = {
  publicListingView,
  buildItemListSchema,
  buildLocalBusinessSchema,
  leadFormUrl,
  getPublicFeed,
  getPublicBusiness,
};
