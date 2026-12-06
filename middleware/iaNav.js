/**
 * Phase 1 IA: sets res.locals.navPrimary for the top nav
 * (today | find | prospecting | reports).
 */
function iaNav(req, res, next) {
  const p = req.path || '';
  let navPrimary = '';
  if (p === '/engagement' || p.startsWith('/engagement/')) {
    navPrimary = 'engagement';
  } else if (p === '/business-reviews' || p.startsWith('/business-reviews/')) {
    navPrimary = 'business-reviews';
  } else if (p === '/messages' || p.startsWith('/messages/')) {
    navPrimary = 'messages';
  } else if (p === '/today' || p.startsWith('/today/') || p === '/focus' || p.startsWith('/focus/')) {
    navPrimary = 'today';
  } else if (
    p === '/' ||
    p.startsWith('/leads/find') ||
    p.startsWith('/search') ||
    p.startsWith('/history') ||
    p.startsWith('/schedules')
  ) {
    navPrimary = 'find';
  } else if (p.startsWith('/pipeline/stages')) {
    /* POST /pipeline/stages/explain — no primary nav */
  } else if (p.startsWith('/prospecting') || p === '/pipeline' || p.startsWith('/pipeline/') || p === '/qualify' || p.startsWith('/qualify/')) {
    navPrimary = 'prospecting';
  } else if (p.startsWith('/leads')) {
    navPrimary = 'prospecting';
  } else if (p.startsWith('/sales/personas')) {
    navPrimary = 'sales';
  } else if (p.startsWith('/sales/workflow')) {
    navPrimary = 'pipeline';
  } else if (p === '/sequences' || p.startsWith('/sequences/')) {
    navPrimary = 'sequences';
  } else if (p.startsWith('/sales/')) {
    navPrimary = 'sales';
  } else if (p === '/outreach' || p.startsWith('/outreach/')) {
    navPrimary = 'prospecting';
  } else if (p.startsWith('/coach')) {
    navPrimary = 'today';
  } else if (p.startsWith('/analytics') || p.startsWith('/insights') || p.startsWith('/reports')) {
    navPrimary = 'reports';
  } else if (p === '/seo-gap' || p.startsWith('/seo-gap/')) {
    navPrimary = 'seo-gap';
  } else if (p === '/backlinks' || p.startsWith('/backlinks/')) {
    navPrimary = 'backlinks';
  } else if (p === '/local-seo' || p.startsWith('/local-seo/')) {
    navPrimary = 'local-seo';
  } else if (p === '/seo-qa' || p.startsWith('/seo-qa/')) {
    navPrimary = 'seo-qa';
  } else if (p === '/directory-seo' || p.startsWith('/directory-seo/')) {
    navPrimary = 'directory-seo';
  } else if (p === '/directory' || p.startsWith('/directory/')) {
    navPrimary = 'directory';
  } else if (p === '/tasks' || p.startsWith('/tasks/')) {
    navPrimary = 'tasks';
  } else if (
    p === '/activity' ||
    p.startsWith('/activity/') ||
    p === '/team-history' ||
    p.startsWith('/team-history/')
  ) {
    navPrimary = 'activity';
  } else if (p === '/resources' || p.startsWith('/resources/')) {
    navPrimary = 'resources';
  } else if (p === '/fb-groups' || p.startsWith('/fb-groups/')) {
    navPrimary = 'fb-groups';
  } else if (p === '/sops' || p.startsWith('/sops/')) {
    navPrimary = 'sops';
  } else if (p === '/chat' || p.startsWith('/chat/')) {
    navPrimary = 'chat';
  } else if (p === '/ceo' || p.startsWith('/ceo/')) {
    navPrimary = 'ceo';
  } else if (p === '/direct-mail' || p.startsWith('/direct-mail/')) {
    navPrimary = 'direct-mail';
  } else if (p === '/social-posts' || p.startsWith('/social-posts/')) {
    navPrimary = 'social-posts';
  } else if (p === '/menu' || p.startsWith('/menu/')) {
    navPrimary = 'custom-menu';
  } else if (p === '/opportunities' || p.startsWith('/opportunities/')) {
    navPrimary = 'opportunities';
  } else if (p === '/referrals' || p.startsWith('/referrals/')) {
    navPrimary = 'referrals';
  } else if (p === '/appointments' || p.startsWith('/appointments/')) {
    navPrimary = 'appointments';
  } else if (p === '/network' || p.startsWith('/network/')) {
    navPrimary = 'network';
  }

  let navNetworkTab = '';
  if (navPrimary === 'network') {
    const networkTab = String(req.query.tab || '').toLowerCase();
    // Leads Network = teammates (field work / calendar).
    // Referral Network = seats, referrals, members, applications, branding, setup.
    if (networkTab === 'field-work' || networkTab === 'calendar') {
      navNetworkTab = 'leads';
    } else {
      navNetworkTab = 'referral';
    }
  }
  res.locals.navNetworkTab = navNetworkTab;

  res.locals.requestPath = p;
  res.locals.sidebarSettingsOpen =
    p.startsWith('/workspace') ||
    p === '/scripts' ||
    p.startsWith('/scripts/') ||
    p === '/sops' ||
    p.startsWith('/sops/') ||
    p.startsWith('/activation');

  let navLeadsTab = '';
  const leadsTab = String(req.query.tab || '').toLowerCase();
  if (
    p.startsWith('/leads/find') ||
    p === '/' ||
    p.startsWith('/search') ||
    p.startsWith('/results')
  ) {
    navLeadsTab = 'find';
  } else if (p.startsWith('/history')) {
    navLeadsTab = 'history';
  } else if (p.startsWith('/schedules')) {
    navLeadsTab = 'queue';
  } else if (p === '/qualify' || p.startsWith('/qualify/')) {
    navLeadsTab = 'qualify';
  } else if (p.startsWith('/prospecting') || p === '/pipeline' || p.startsWith('/pipeline/')) {
    if (leadsTab === 'queue') navLeadsTab = 'queue';
    else if (leadsTab === 'folders') navLeadsTab = 'folders';
    else navLeadsTab = 'pipeline';
  } else if (p.startsWith('/leads') || p.startsWith('/outreach')) {
    navLeadsTab = 'pipeline';
  }
  res.locals.navLeadsTab = navLeadsTab;

  res.locals.navPrimary = navPrimary;
  next();
}

module.exports = iaNav;
