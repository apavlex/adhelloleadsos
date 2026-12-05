/**
 * Copy-paste prompt so AI Studio can build index + per-business pages
 * against this workspace's public directory APIs.
 *
 * Site URL / brand come from the workspace Directory settings (custom domain).
 * Never default to AdHello.io — each workspace publishes on its own site.
 */
function clean(v, max) {
  return String(v == null ? '' : v)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || 400);
}

function originFromPageUrl(pageUrl) {
  const raw = clean(pageUrl, 400);
  if (!raw) return '';
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    return `${u.protocol}//${u.host}`;
  } catch {
    return raw
      .replace(/\/directory\/?$/i, '')
      .replace(/\/$/, '');
  }
}

function buildDirectoryPagePrompt({
  siteUrl,
  pathPrefix,
  businessName,
  pageTitle,
  feedUrl,
  detailUrlTemplate,
  leadFormUrlTemplate,
  eventsUrl,
  accentHint,
} = {}) {
  const site =
    clean(siteUrl, 200) ||
    '[SET LIVE DIRECTORY URL IN SEO → Directory — e.g. https://flooringquote.com]';
  const prefix = clean(pathPrefix, 80) || '/directory';
  const brand = clean(businessName, 120) || 'your brand';
  const title = clean(pageTitle, 160) || 'Local Business Directory';
  const feed = clean(feedUrl, 500);
  const detail =
    clean(detailUrlTemplate, 500) ||
    '[SAVE SETTINGS ON SEO → Directory TO GET DETAIL URL TEMPLATE]';
  const leadForm =
    clean(leadFormUrlTemplate, 500) ||
    '[SAVE SETTINGS ON SEO → Directory TO GET LEAD FORM URL TEMPLATE]';
  const events =
    clean(eventsUrl, 500) ||
    '[SAVE SETTINGS ON SEO → Directory TO GET EVENTS URL]';
  const accent =
    clean(accentHint, 80) ||
    'match the existing site; if starting fresh use warm gold / tan on off-white cream (not purple)';
  const missingSite = site.startsWith('[');
  const siteLabel = missingSite ? 'your custom domain' : site;

  return `Build a public Local Business Directory for ${site}${missingSite ? '' : prefix} that matches the design system of the existing ${brand} website / AI Studio project (reuse that site’s header, nav, footer, fonts, and colors — do not use AdHello branding).

## Hosting / brand (required)
- This directory is published on the customer’s own site / custom domain (${siteLabel}), not on AdHello.io.
- Reuse the live ${brand} chrome. AdHello Leads OS only supplies the JSON feeds below.

## Pages (required)
1) Index — ${missingSite ? `${siteLabel}${prefix}` : `${site}${prefix}`}
   - H1: “${title}” (or brand-appropriate equivalent)
   - Short intro under it
   - Search + category/city filters (client-side OK on top of SSR list)
   - Grid/list of business cards from the feed: name, category, city/state, rating, review sentiment, short blurb/description when the feed includes them, “View” link to ${prefix}/{slug}
   - Display business.name exactly as provided (words separated by spaces). Never show the slug as the title. If a name somehow has hyphens and no spaces (e.g. “4-Elements-Landscape-Design”), replace hyphens with spaces for display — do not title-case a slug while keeping the hyphens.
2) Detail — ${missingSite ? `${siteLabel}${prefix}/{slug}` : `${site}${prefix}/{slug}`}
   - One page per published business
   - Name as H1 (same spacing rules as the index — never a hyphenated slug), category, city/state, phone, website, rating + review_count, review_sentiment, description/blurb when present
   - Show review_summary when present as a customer-facing reputation blurb (like Google Maps) — never sales coaching, pitch angles, or “how to use reviews to sell”
   - Plus up to a few reviews[].text quotes from the feed (plain customer quotes only)
   - Keep the same site chrome as the index
   - 404 state when the slug is missing
   - Lead request form on the profile (required): name, phone, email, short project message. On submit POST JSON to lead_form_url from the detail feed (or ${leadForm} with {slug} replaced). CORS is open. Show a thank-you state on success. Do not invent a third-party form service — this posts into AdHello so the business gets a Reviews-app notification + deep link.
   - Leave a review CTA (required when review_page_url is present): prominent “Leave a review” / “Rate your experience” button linking to business.review_page_url (or top-level review_page_url). That opens the Reviews star-rating page with the Google/Yelp/etc. links the business set up in the Reviews app. Do not invent separate Google links — use review_page_url (and optional review_links[] for display only).
   - Partner / biz dashboard (when reviews_app_url is present): each business may have a private dashboard surface unique to that biz. There, show an “Open Reviews app” button linking to business.reviews_app_url (unique login for that contractor’s Reviews app). Do not put reviews_app_url on public shopper profile pages — shoppers use review_page_url / lead form only.

## Data: Leads OS Directory API (required)
This site is a frontend only. Content is curated per workspace in Leads OS → SEO → Directory (each workspace has its own directory + publish token).

1) Index feed
   GET ${feed || '[SAVE SETTINGS ON SEO → Directory TO GET FEED URL]'}
   CORS is open. Response includes:
   - page: { title, business_name, page_url, path_prefix }
   - businesses: [{ slug, name, category, city, state, address, phone, website, rating, review_count, review_sentiment, review_summary, reviews: [{ text }], image_url, description, blurb, review_page_url, review_link_count, reviews_app_url, reviews_linked, … }]
   - item_list_schema: ItemList JSON-LD object
   - counts, seo_note

2) Detail feed (per business)
   GET ${detail}
   Replace {slug} with the route param.
   Response includes:
   - business: { …same fields including category, description, review_sentiment, reviews, review_page_url, review_slug, review_links: [{ key, label, url }], review_link_count, reviews_app_url, reviews_linked… }
   - review_page_url: public Reviews page (https://reviews.adhello.io/rv/{slug}) — star rating + platform links from the Reviews app
   - review_links: platforms the business configured (Google, Yelp, …) — prefer linking shoppers to review_page_url so the Reviews flow runs
   - reviews_app_url: unique Reviews-app login for this business (https://reviews.adhello.io/m/…) — use on that biz’s private dashboard only (“Open Reviews app”). Empty when not linked in Leads OS Directory.
   - reviews_linked: true when reviews_app_url is present
   - lead_form_url: POST endpoint for the profile lead form
   - local_business_schema: LocalBusiness JSON-LD (may include aggregateRating + review[] + sameAs review page)

3) Profile lead form (per business)
   POST ${leadForm}
   Body JSON: { name, phone, email, message, page_url }
   At least one of name / phone / email is required.
   Success (201): { success, routed, app_url, review_page_url, message, business }
   - When routed is true, AdHello notified that business in their Reviews app (inbox + phone push) and app_url opens the lead there.
   - Show the visitor a thank-you; do not redirect them into the contractor’s private Reviews app.

4) Site activity — page visits and listing claims
   POST ${events}
   CORS is open. Body JSON:
   { "type": "page_view" | "listing_claim", "path": "/directory/acme", "slug": "acme", "title": "Acme Roofing" }
   - On each directory page load (index and each business page), POST type "page_view". path is the page path. slug is set on a business page.
   - When a business claims a listing, POST type "listing_claim" with that listing’s slug.
   Success (201): { success: true }. One page_view per real page load. Do not poll this URL.

## SEO (critical — AI Studio SSR)
- Use AI Studio SSR / server functions so HTML is rendered on the server (not client-only paint).
- Index: inject feed.item_list_schema as <script type="application/ld+json">…
- Detail: inject local_business_schema as <script type="application/ld+json">…
- Unique title/meta per detail page: “{name} · ${title}”.
- Enable Advanced SEO Support on the published AI Studio project with this workspace’s custom domain.
- Browser-only SPA rendering without HTML/JSON-LD will not rank well.

## Visual / UX
- Match the existing ${brand} site design; accent direction if starting fresh: ${accent}.
- Mobile-first cards, accessible links/buttons, no purple AI-slop theme unless the host brand already uses it.
- Do not hardcode sample businesses; always use the live feed.
- Do not brand the public pages as AdHello.

## Constraints
- Only show published businesses from the API.
- Do not invent phone, website, address, or business description when the API returns them empty. The workspace can turn each of those off in Directory settings.
- review_summary and reviews are for shoppers hiring the business — never frame them as internal sales intel.
- If feed URLs are missing, still build the UI with clear TODO comments for the endpoints.

Deliver production-ready AI Studio pages (index + dynamic {slug} detail) that work on ${siteLabel}.`;
}

module.exports = { buildDirectoryPagePrompt, originFromPageUrl };
