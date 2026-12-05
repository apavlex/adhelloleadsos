const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildSeoQaPagePrompt, targetFromPageUrl } = require('../services/seoQaPagePrompt');

describe('SEO Q&A page-builder prompt', () => {
  it('includes TPR reference, feed/submit URLs, and SEO rules', () => {
    const prompt = buildSeoQaPagePrompt({
      siteUrl: 'https://adhello.io',
      pagePath: '/questions',
      businessName: 'AdHello',
      pageTitle: 'Questions & Answers',
      categories: ['General', 'Pricing'],
      feedUrl: 'https://leads.adhello.io/api/public/seo-qa/tok/feed.json',
      submitUrl: 'https://leads.adhello.io/api/public/seo-qa/tok/questions',
    });
    assert.match(prompt, /tprflooring\.com\/flooring-questions/);
    assert.match(prompt, /adhello\.io/);
    assert.match(prompt, /AdHello/);
    assert.match(prompt, /feed\.json/);
    assert.match(prompt, /\/questions/);
    assert.match(prompt, /faq_schema/);
    assert.match(prompt, /JSON-LD/);
    assert.match(prompt, /Pricing/);
  });

  it('is the TPR flooring-questions layout by default for any workspace', () => {
    const prompt = buildSeoQaPagePrompt({
      businessName: 'Any Co',
      categories: ['General'],
      feedUrl: 'https://leads.adhello.io/api/public/seo-qa/tok/feed.json',
      submitUrl: 'https://leads.adhello.io/api/public/seo-qa/tok/questions',
    });
    assert.match(prompt, /https:\/\/tprflooring\.com\/flooring-questions/);
    assert.match(prompt, /Any Co/);
    assert.match(prompt, /THIS WORKSPACE/);
    assert.doesNotMatch(prompt, /https:\/\/adhello\.io\/questions/);
    assert.deepEqual(targetFromPageUrl('https://tprflooring.com/flooring-questions'), {
      siteUrl: 'https://tprflooring.com',
      pagePath: '/flooring-questions',
    });
    const targeted = buildSeoQaPagePrompt({
      ...targetFromPageUrl('https://tprflooring.com/flooring-questions'),
      businessName: 'TPR Flooring',
    });
    assert.match(targeted, /https:\/\/tprflooring\.com\/flooring-questions/);
  });

  it('is exposed on the Q&A dashboard with a copy control', () => {
    const route = fs.readFileSync(path.join(__dirname, '../routes/seoQa.js'), 'utf8');
    const view = fs.readFileSync(path.join(__dirname, '../views/seo_qa.ejs'), 'utf8');
    assert.match(route, /buildSeoQaPagePrompt/);
    assert.match(route, /page-prompt\.txt/);
    assert.match(route, /pageBuilderPromptUrl/);
    assert.match(route, /shell:\s*true/);
    assert.match(route, /inboxHydrate/);
    assert.match(route, /inboxPending/);
    assert.match(route, /seedName/);
    assert.match(view, /sqaCopyPromptBtn/);
    assert.match(view, /Page-builder prompt/);
    assert.match(view, /data-prompt-url/);
    assert.doesNotMatch(view, /sqaPromptRaw/);
    assert.match(view, /<details/);
    assert.match(view, /pageBuilderPrompt/);
    assert.match(view, /tprflooring\.com\/flooring-questions/);
    assert.match(route, /promptForSettings/);
    assert.match(route, /targetFromPageUrl/);
    assert.match(view, /fillPrompt/);
    assert.match(view, /shouldHydrate/);
    assert.match(view, /\/seo-qa\/inbox\.json/);
    assert.match(view, /AbortController/);
    assert.match(view, /runHydrate/);
    assert.match(view, /hydrateMax = 8/);
    assert.match(view, /showHydrateRetry/);
    assert.match(view, /applySettingsForm/);
    assert.match(view, /adhello:inbox-hydrated/);
    assert.match(route, /pending:\s*true/);
    assert.doesNotMatch(route, /countLeadsListInflight/);
    assert.match(route, /Shell-first always/);
  });
});
