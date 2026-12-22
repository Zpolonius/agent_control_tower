'use strict';
// Issue #48: F7 (Regnskab Pr. dag a11y), F9 (Prøv igen ved API-fejl + race guards), F10 (Mission Control tom tilstand).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const okJson = (data) => ({
  ok: true,
  status: 200,
  json: async () => structuredClone(data),
  text: async () => JSON.stringify(data),
});

const errJson = (status = 500, error = 'Serverfejl') => ({
  ok: false,
  status,
  json: async () => ({ error }),
  text: async () => JSON.stringify({ error }),
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function findButton(root, label) {
  return root.querySelectorAll('button').find((b) => b.textContent.trim() === label) || null;
}

const tab = (h, id) => h.doc.querySelector(`[data-key="tab:${id}"]`);

test('F7: Pr. dag i Regnskab har procenttekst i Aktivitet-kolonnen og ingen NaN ved 0-forbrug', async () => {
  const tokenPayloads = [
    {
      totals: { total: 1500, input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, sessions: 2, turns: 4 },
      byAgent: [{ id: 'claude', name: 'Claude Code', sessions: 2, turns: 4, input: 1000, cacheRead: 0, cacheWrite: 0, output: 500, total: 1500 }],
      byRepo: [{ repo: 'alpha', inRoot: true, sessions: 2, input: 1000, cacheRead: 0, cacheWrite: 0, output: 500, total: 1500, byAgent: {} }],
      byModel: [{ model: 'claude-sonnet-4', agentName: 'Claude Code', turns: 4, input: 1000, cacheRead: 0, cacheWrite: 0, output: 500, total: 1500 }],
      byDay: [
        { date: '2026-12-15', turns: 3, input: 800, cacheRead: 0, cacheWrite: 0, output: 200, total: 1000 },
        { date: '2026-12-16', turns: 1, input: 200, cacheRead: 0, cacheWrite: 0, output: 50, total: 250 },
        { date: '2026-12-17', turns: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 },
      ],
      sessions: [],
      sources: {},
    },
    {
      totals: { total: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, sessions: 0, turns: 0 },
      byAgent: [],
      byRepo: [],
      byModel: [],
      byDay: [
        { date: '2026-12-17', turns: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 },
        { date: '2026-12-18', turns: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: undefined },
      ],
      sessions: [],
      sources: {},
    },
  ];
  let idx = 0;
  const h = createHarness(baseState(), {
    fetch: async (url) => {
      if (url.startsWith('/api/tokens')) return okJson(tokenPayloads[idx]);
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('tokensnav').click();
    await h.flush();

    const panel = h.doc.getElementById('panel');
    const headings = panel.querySelectorAll('h3');
    const tables = panel.querySelectorAll('table.toktable');
    const dayIdx = headings.findIndex((el) => el.textContent === 'Pr. dag');
    assert.ok(dayIdx !== -1, 'Pr. dag overskrift findes');
    const dayTable = tables[dayIdx];
    const dayRows = dayTable.querySelector('tbody').querySelectorAll('tr');
    assert.equal(dayRows.length, 3);
    const pcts = dayRows.map((tr) => {
      const bar = tr.querySelector('.tokbar');
      assert.equal(bar.getAttribute('aria-hidden'), 'true');
      const pct = tr.querySelector('.tokpct') || tr.querySelector('.sr');
      assert.ok(pct, 'Aktivitet-cellen skal have .tokpct eller .sr tekst til skærmlæsere');
      assert.doesNotMatch(pct.textContent, /NaN/);
      const sr = tr.querySelector('.sr');
      assert.ok(sr, 'Pr. dag skal have .sr-kontekst om topdag');
      assert.match(sr.textContent, /af topdag/);
      return pct.textContent.trim();
    });
    assert.deepEqual(pcts, ['100% af topdag', '25% af topdag', '0% af topdag']);

    // Edge case: alle dage har 0 / manglende forbrug
    idx = 1;
    findButton(panel, 'Opdater').click();
    await h.flush();
    const zeroRows = panel.querySelectorAll('table.toktable')[0].querySelector('tbody').querySelectorAll('tr');
    assert.equal(zeroRows.length, 2);
    for (const tr of zeroRows) {
      const pct = tr.querySelector('.tokpct') || tr.querySelector('.sr');
      assert.ok(pct);
      assert.equal(pct.textContent.trim(), '0% af topdag');
    }
  } finally {
    h.cleanup();
  }
});

test('F9: alle 7 paneler (inkl. repo/global Skills og fresh-kald) viser Prøv igen ved fejl og genindlæser ved klik', async () => {
  const mode = {
    brain: 'fail',
    skills: 'fail',
    roles: 'fail',
    reports: 'fail',
    issues: 'fail',
    prs: 'fail',
    tokens: 'fail',
  };
  const h = createHarness(baseState(), {
    fetch: async (url) => {
      if (url.startsWith('/api/brain?') && mode.brain === 'fail') return errJson(500, 'Hjerne-fejl');
      if (url.startsWith('/api/brain?')) return okJson({ files: [{ path: 'CLAUDE.md', mtime: Date.now() }] });
      if (url.startsWith('/api/brain/file')) return okJson({ path: 'CLAUDE.md', mtime: Date.now(), content: '# Hjerne OK' });

      if (url.startsWith('/api/skills?') && mode.skills === 'fail') return errJson(500, 'Repo-skills-fejl');
      if (url === '/api/skills' && mode.skills === 'fail') return errJson(500, 'Global-skills-fejl');
      if (url.startsWith('/api/skills')) {
        return okJson({
          project: [{ id: '1:demo', name: 'demo', description: 'Demo skill', scope: 'project', source: 'skill' }],
          personal: [{ id: '1:pers', name: 'pers', description: 'Personlig', scope: 'personal', source: 'skill' }],
          repos: [{ repo: 'alpha', skills: [{ id: '1:demo', name: 'demo', description: 'Demo skill', scope: 'project', source: 'skill' }] }],
        });
      }

      if (url.startsWith('/api/roles')) {
        // Både Roller og Rapporter henter /api/roles
        if (mode.roles === 'fail' && h.doc.querySelector('[data-key="tab:roles"][aria-current="page"]')) return errJson(500, 'Roller-fejl');
        if (mode.reports === 'fail' && h.doc.querySelector('[data-key="tab:reports"][aria-current="page"]')) return errJson(500, 'Rapporter-fejl');
        return okJson({
          stacks: ['typescript'],
          roles: [{ id: 'qa', name: 'QA-tester', icon: 'qa', mode: 'report', description: 'Tester' }],
          reports: [{ name: '2026-12-16-qa.md', roleId: 'qa', date: '2026-12-16', mtime: Date.now() }],
        });
      }
      if (url.startsWith('/api/reports/file')) {
        return okJson({ name: '2026-12-16-qa.md', content: 'Rapport OK', findings: [] });
      }

      if (url.startsWith('/api/issues?') && mode.issues === 'fail') return errJson(500, 'Issues-fejl');
      if (url.startsWith('/api/issues?')) {
        return okJson({
          available: true,
          issues: [{ number: 42, title: 'Issue virker', author: 'alice', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] }],
        });
      }

      if (url.startsWith('/api/prs?') && mode.prs === 'fail') return errJson(500, 'PR-fejl');
      if (url.startsWith('/api/prs?')) {
        return okJson({
          available: true,
          prs: [{ number: 7, title: 'PR virker', branch: 'feat/a', author: 'bob', updatedAt: new Date().toISOString(), draft: false, decision: 'APPROVED' }],
        });
      }

      if (url.startsWith('/api/tokens?') && mode.tokens === 'fail') return errJson(500, 'Regnskab-fejl');
      if (url.startsWith('/api/tokens?')) {
        return okJson({ totals: { total: 10, input: 6, output: 4, cacheRead: 0, cacheWrite: 0, sessions: 1, turns: 1 }, byAgent: [], byRepo: [], byModel: [], byDay: [], sessions: [], sources: {} });
      }
      return null;
    },
  });

  try {
    await h.flush();

    // 1. Global Skills (#page=skills)
    h.doc.getElementById('skillsnav').click();
    await h.flush();
    let panel = h.doc.getElementById('panel');
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Global-skills-fejl');
    let retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Global Skills skal vise Prøv igen');
    mode.skills = 'ok';
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /\/pers/);

    // 2. Regnskab (#page=tokens) + fresh retry
    h.doc.getElementById('tokensnav').click();
    await h.flush();
    panel = h.doc.getElementById('panel');
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Regnskab-fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Regnskab skal vise Prøv igen');
    mode.tokens = 'ok';
    retry.click();
    await h.flush();
    assert.ok(panel.querySelector('.tokgrid'));

    mode.tokens = 'fail';
    findButton(panel, 'Opdater').click();
    await h.flush();
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Regnskab fresh-fejl skal vise Prøv igen');
    mode.tokens = 'ok';
    const reqCountBeforeTokens = h.requests.length;
    retry.click();
    await h.flush();
    assert.ok(h.requests.slice(reqCountBeforeTokens).some((r) => r.url.includes('/api/tokens') && r.url.includes('fresh=1')));
    assert.ok(panel.querySelector('.tokgrid'));

    // Skift til repo alpha for resten
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    await h.flush();

    // 3. Hjerne
    tab(h, 'brain').click();
    await h.flush();
    panel = h.doc.getElementById('panel');
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Hjerne-fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Hjerne skal vise Prøv igen');
    mode.brain = 'ok';
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /# Hjerne OK/);

    // 4. Repo Skills
    mode.skills = 'fail';
    tab(h, 'skills').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Repo-skills-fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Repo Skills skal vise Prøv igen');
    mode.skills = 'ok';
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /\/demo/);

    // 5. Roller
    tab(h, 'roles').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Roller-fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Roller skal vise Prøv igen');
    mode.roles = 'ok';
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /QA-tester/);

    // 6. Rapporter
    tab(h, 'reports').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Rapporter-fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Rapporter skal vise Prøv igen');
    mode.reports = 'ok';
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /Rapport OK/);

    // 7. Issues + fresh retry
    tab(h, 'issues').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Issues-fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Issues skal vise Prøv igen');
    mode.issues = 'ok';
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /Issue virker/);

    mode.issues = 'fail';
    findButton(panel, 'Hent igen').click();
    await h.flush();
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Issues fresh-fejl skal vise Prøv igen');
    mode.issues = 'ok';
    const reqCountBeforeIssues = h.requests.length;
    retry.click();
    await h.flush();
    assert.ok(h.requests.slice(reqCountBeforeIssues).some((r) => r.url.includes('/api/issues') && r.url.includes('fresh=1')));
    assert.match(panel.textContent, /Issue virker/);

    // 8. Pull requests + fresh retry
    tab(h, 'prs').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'PR-fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Pull requests skal vise Prøv igen');
    mode.prs = 'ok';
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /PR virker/);

    mode.prs = 'fail';
    findButton(panel, 'Hent igen').click();
    await h.flush();
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'PR fresh-fejl skal vise Prøv igen');
    mode.prs = 'ok';
    const reqCountBeforePrs = h.requests.length;
    retry.click();
    await h.flush();
    assert.ok(h.requests.slice(reqCountBeforePrs).some((r) => r.url.includes('/api/prs') && r.url.includes('fresh=1')));
    assert.match(panel.textContent, /PR virker/);
  } finally {
    h.cleanup();
  }
});

test('F9: sub-fetches (brain file, skill detail, report file, issue detail, PR detail) viser Prøv igen og gendanner ved klik', async () => {
  const failSub = { brainFile: true, skillFile: true, reportFile: true, issueDetail: true, prDetail: true };
  const h = createHarness(baseState(), {
    issues: [{ number: 42, title: 'Issue 42', author: 'alice', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] }],
    prs: [{ number: 7, title: 'PR 7', branch: 'feat', author: 'bob', updatedAt: new Date().toISOString(), draft: false, decision: 'APPROVED' }],
    fetch: async (url) => {
      if (url.startsWith('/api/brain?')) return okJson({ files: [{ path: 'CLAUDE.md', mtime: Date.now() }] });
      if (url.startsWith('/api/brain/file')) return failSub.brainFile ? errJson(500, 'Brain-fil fejl') : okJson({ path: 'CLAUDE.md', mtime: Date.now(), content: 'Indhold i CLAUDE.md' });

      if (url.startsWith('/api/skills?')) return okJson({ project: [{ id: '1:s1', name: 's1', description: 'desc', scope: 'project', source: 'skill' }], personal: [], repos: [] });
      if (url.startsWith('/api/skills/file')) return failSub.skillFile ? errJson(500, 'Skill-fil fejl') : okJson({ id: '1:s1', name: 's1', description: 'desc', scope: 'project', mtime: Date.now(), content: 'Skill body' });

      if (url.startsWith('/api/roles')) return okJson({ stacks: [], roles: [], reports: [{ name: '2026-12-16-qa.md', roleId: 'qa', date: '2026-12-16', mtime: Date.now() }] });
      if (url.startsWith('/api/reports/file')) return failSub.reportFile ? errJson(500, 'Rapport-fil fejl') : okJson({ name: '2026-12-16-qa.md', content: 'Rapport body', findings: [] });

      if (url.startsWith('/api/issues/detail')) return failSub.issueDetail ? errJson(500, 'Issue-detalje fejl') : null;
      if (url.startsWith('/api/prs/detail')) return failSub.prDetail ? errJson(500, 'PR-detalje fejl') : null;
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    await h.flush();
    const panel = h.doc.getElementById('panel');

    // Brain file
    tab(h, 'brain').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Brain-fil fejl');
    let retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Brain file fejl skal vise Prøv igen');
    failSub.brainFile = false;
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /Indhold i CLAUDE\.md/);

    // Skill detail
    tab(h, 'skills').click();
    await h.flush();
    panel.querySelector('.skillrow').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Skill-fil fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Skill detail fejl skal vise Prøv igen');
    failSub.skillFile = false;
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /Skill body/);

    // Report file
    tab(h, 'reports').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Rapport-fil fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Report file fejl skal vise Prøv igen');
    failSub.reportFile = false;
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /Rapport body/);

    // Issue detail
    tab(h, 'issues').click();
    await h.flush();
    panel.querySelector('.prrow').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'Issue-detalje fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'Issue detail fejl skal vise Prøv igen');
    failSub.issueDetail = false;
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /#42 Fix login/);

    // PR detail
    tab(h, 'prs').click();
    await h.flush();
    panel.querySelector('.prrow').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'PR-detalje fejl');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'PR detail fejl skal vise Prøv igen');
    failSub.prDetail = false;
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /#7 Add palette/);
  } finally {
    h.cleanup();
  }
});

test('F9: issueDetail og prDetail med available=false viser back i .panelbar og Prøv igen som gendanner', async () => {
  let issueUnavailable = true;
  let prUnavailable = true;
  const h = createHarness(baseState(), {
    issues: [{ number: 42, title: 'Issue 42', author: 'alice', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] }],
    prs: [{ number: 7, title: 'PR 7', branch: 'feat', author: 'bob', updatedAt: new Date().toISOString(), draft: false, decision: 'APPROVED' }],
    fetch: async (url) => {
      if (url.startsWith('/api/issues/detail') && issueUnavailable) {
        return okJson({ available: false, reason: 'GitHub timeout ved issue' });
      }
      if (url.startsWith('/api/prs/detail') && prUnavailable) {
        return okJson({ available: false, reason: 'GitHub rate-limit ved PR' });
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    await h.flush();
    const panel = h.doc.getElementById('panel');

    tab(h, 'issues').click();
    await h.flush();
    panel.querySelector('.prrow').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'GitHub timeout ved issue');
    let bar = panel.querySelector('.panelbar');
    assert.ok(bar && findButton(bar, '← Alle issues'), 'Tilbage-knap skal ligge i .panelbar');
    let retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'issueDetail med available=false skal vise Prøv igen');
    issueUnavailable = false;
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /#42 Fix login/);

    tab(h, 'prs').click();
    await h.flush();
    panel.querySelector('.prrow').click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]').textContent, 'GitHub rate-limit ved PR');
    bar = panel.querySelector('.panelbar');
    assert.ok(bar && findButton(bar, '← Alle pull requests'), 'Tilbage-knap skal ligge i .panelbar');
    retry = findButton(panel, 'Prøv igen');
    assert.ok(retry, 'prDetail med available=false skal vise Prøv igen');
    prUnavailable = false;
    retry.click();
    await h.flush();
    assert.match(panel.textContent, /#7 Add palette/);
  } finally {
    h.cleanup();
  }
});

test('F9: Regnskab bevarer periodevælger-bar ved fejl så bruger kan skifte periode eller klikke Prøv igen', async () => {
  const h = createHarness(baseState(), {
    fetch: async (url) => {
      if (url.startsWith('/api/tokens?period=7d')) return errJson(500, '7d fejlede');
      if (url.startsWith('/api/tokens?period=all')) {
        return okJson({ totals: { total: 42, input: 30, output: 12, cacheRead: 0, cacheWrite: 0, sessions: 1, turns: 1 }, byAgent: [], byRepo: [], byModel: [], byDay: [], sessions: [], sources: {} });
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.getElementById('tokensnav').click();
    await h.flush();
    const panel = h.doc.getElementById('panel');
    findButton(panel, '7 dage').click();
    await h.flush();

    assert.equal(panel.querySelector('[role="alert"]').textContent, '7d fejlede');
    assert.ok(findButton(panel, 'Prøv igen'), 'Skal vise Prøv igen ved periodefejl');
    const altidBtn = findButton(panel, 'Altid');
    assert.ok(altidBtn, 'Periodevælgeren (Altid) skal stadig være tilgængelig ved fejl');
    assert.ok(findButton(panel, 'I dag'));
    assert.ok(findButton(panel, '30 dage'));

    altidBtn.click();
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]'), null);
    assert.ok(panel.querySelector('.tokgrid'));
  } finally {
    h.cleanup();
  }
});

test('F9: stale-render guards forhindrer at sene fejl/retries overskriver nyt panel og forhindrer dobbeltklik', async () => {
  const firstIssues = deferred();
  const retryIssues = deferred();
  let issuesCalls = 0;
  const h = createHarness(baseState(), {
    fetch: async (url) => {
      if (url.startsWith('/api/issues?')) {
        issuesCalls += 1;
        if (issuesCalls === 1) return firstIssues.promise;
        if (issuesCalls === 2) return errJson(500, 'Midlertidig fejl');
        return retryIssues.promise;
      }
      if (url.startsWith('/api/roles?')) {
        return okJson({ stacks: [], roles: [{ id: 'qa', name: 'QA-tester', icon: 'qa', mode: 'report', description: 'Tester' }], reports: [] });
      }
      return null;
    },
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    await h.flush();
    const panel = h.doc.getElementById('panel');

    // A: Første kald hænger, bruger skifter til Roller, derefter fejler første kald -> må ikke overskrive Roller
    tab(h, 'issues').click();
    tab(h, 'roles').click();
    await h.flush();
    assert.match(panel.textContent, /QA-tester/);
    firstIssues.resolve(errJson(500, 'Sent fejl-svar'));
    await h.flush();
    assert.equal(panel.querySelector('[role="alert"]'), null);
    assert.match(panel.textContent, /QA-tester/);

    // B: Gå til Issues (fejler med call #2), klik Prøv igen 2 gange hurtigt (call #3 starter, dobbeltklik ignoreres), skift væk før #3 svarer
    tab(h, 'issues').click();
    await h.flush();
    const retry = findButton(panel, 'Prøv igen');
    assert.ok(retry);
    const beforeRetry = issuesCalls;
    retry.click();
    retry.click();
    assert.equal(issuesCalls, beforeRetry + 1, 'Dobbeltklik på Prøv igen må kun sende ét kald');
    assert.equal(retry.hasAttribute('disabled'), true);

    tab(h, 'roles').click();
    await h.flush();
    retryIssues.resolve(okJson({ available: true, issues: [{ number: 99, title: 'Stale issue', author: 'x', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] }] }));
    await h.flush();
    assert.match(panel.textContent, /QA-tester/, 'Sent retry-svar må ikke overskrive det nye panel');

    // C: Skift Issues -> Roller -> Issues igen; første hængende kald må ikke overskrive andet Issues-kald
    const slowIssue = deferred();
    let stage = 'slow';
    const h2 = createHarness(baseState(), {
      fetch: async (url) => {
        if (url.startsWith('/api/issues?')) {
          if (stage === 'slow') return slowIssue.promise;
          return okJson({ available: true, issues: [{ number: 12, title: 'Frisk issue', author: 'bob', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] }] });
        }
        if (url.startsWith('/api/roles?')) return okJson({ stacks: [], roles: [], reports: [] });
        return null;
      },
    });
    try {
      await h2.flush();
      h2.doc.querySelector('[data-key="repo:alpha"]').click();
      await h2.flush();
      tab(h2, 'issues').click();
      tab(h2, 'roles').click();
      stage = 'fast';
      tab(h2, 'issues').click();
      await h2.flush();
      const p2 = h2.doc.getElementById('panel');
      assert.match(p2.textContent, /Frisk issue/);
      slowIssue.resolve(errJson(500, 'Gammel fejl'));
      await h2.flush();
      assert.equal(p2.querySelector('[role="alert"]'), null, 'Gammel fejl må ikke overskrive frisk Issues-visning');
      assert.match(p2.textContent, /Frisk issue/);
    } finally {
      h2.cleanup();
    }

    // D: Brain sub-fetch: klik fil A (fejler sent), klik straks fil B (lykkes) -> fil A må ikke overskrive fil B
    const slowFileA = deferred();
    const h3 = createHarness(baseState(), {
      fetch: async (url) => {
        if (url.startsWith('/api/brain?')) {
          return okJson({ files: [{ path: 'CLAUDE.md', mtime: Date.now() }, { path: 'AGENTS.md', mtime: Date.now() }] });
        }
        if (url.includes('path=CLAUDE.md')) return slowFileA.promise;
        if (url.includes('path=AGENTS.md')) return okJson({ path: 'AGENTS.md', mtime: Date.now(), content: 'Indhold B' });
        return null;
      },
    });
    try {
      await h3.flush();
      h3.doc.querySelector('[data-key="repo:alpha"]').click();
      await h3.flush();
      tab(h3, 'brain').click();
      await h3.flush();
      const p3 = h3.doc.getElementById('panel');
      const btnB = p3.querySelector('button[data-path="AGENTS.md"]');
      btnB.click();
      await h3.flush();
      assert.match(p3.textContent, /Indhold B/);
      slowFileA.resolve(errJson(500, 'Fil A fejl'));
      await h3.flush();
      assert.equal(p3.querySelector('[role="alert"]'), null, 'Sent fejl fra fil A må ikke overskrive fil B');
      assert.match(p3.textContent, /Indhold B/);
    } finally {
      h3.cleanup();
    }
  } finally {
    h.cleanup();
  }
});

test('F10: Mission Control tom tilstand har Gå til Overblik som vender tilbage til Overblik, og virker med aktive sessioner', async () => {
  // 0 sessioner
  const emptyState = baseState();
  emptyState.sessions = [];
  const hEmpty = createHarness(emptyState);
  try {
    await hEmpty.flush();
    hEmpty.doc.getElementById('missionnav').click();
    await hEmpty.flush();
    assert.equal(hEmpty.location.hash, '#page=mission');
    const panel = hEmpty.doc.getElementById('panel');
    assert.match(panel.textContent, /Der kører ingen terminaler eller agenter lige nu/);
    const btn = findButton(panel, 'Gå til Overblik');
    assert.ok(btn, 'Tom Mission Control skal have en Gå til Overblik-knap');
    btn.focus();
    hEmpty.doc.getElementById('refresh').click();
    await hEmpty.flush();
    const btnAfterPoll = findButton(panel, 'Gå til Overblik');
    assert.equal(btnAfterPoll, btn, 'Tom Mission Control må ikke genskabe DOM-noden ved live-poll når listen stadig er tom');
    assert.equal(hEmpty.doc.activeElement, btn, 'Fokus på Gå til Overblik skal bevares ved live-poll');
    btn.click();
    await hEmpty.flush();
    assert.equal(hEmpty.location.hash, '');
    assert.ok(hEmpty.doc.getElementById('dash'), 'Skal vise hoved-Overblik');

    // Repo ◫ Split (#repo=alpha&view=grid) med 0 sessioner falder pænt tilbage til repoets Overblik
    hEmpty.location.hash = '#repo=alpha&view=grid';
    hEmpty.win.listeners.get('hashchange').forEach((fn) => fn({}));
    await hEmpty.flush();
    assert.equal(hEmpty.location.hash, '#repo=alpha');
    assert.ok(tab(hEmpty, 'overview').getAttribute('aria-current') === 'page');
  } finally {
    hEmpty.cleanup();
  }

  // Kun afsluttede sessioner med missionOnlyActive = true -> missionSessions falder tilbage til at vise dem (ikke tom)
  const endedState = baseState();
  endedState.sessions = [{
    id: 'ended1', name: 'Claude Code', kind: 'agent', agentId: 'claude', repo: 'alpha',
    status: 'afsluttet', startedAt: Date.now() - 5000, lastOutputAt: Date.now() - 1000, exitCode: 0,
  }];
  const hEnded = createHarness(endedState);
  try {
    await hEnded.flush();
    hEnded.doc.getElementById('missionnav').click();
    await hEnded.flush();
    const panel = hEnded.doc.getElementById('panel');
    assert.ok(panel.querySelector('[data-missiongrid]'), 'Afsluttede sessioner vises stadig i Mission Control når ingen er aktive');
    assert.equal(findButton(panel, 'Gå til Overblik'), null);
  } finally {
    hEnded.cleanup();
  }

  // Aktive sessioner -> normal sti med grid
  const hActive = createHarness(baseState());
  try {
    await hActive.flush();
    hActive.doc.getElementById('missionnav').click();
    await hActive.flush();
    const panel = hActive.doc.getElementById('panel');
    assert.ok(panel.querySelector('[data-missiongrid]'));
    assert.equal(findButton(panel, 'Gå til Overblik'), null);
  } finally {
    hActive.cleanup();
  }
});

test('F10: overgang fra fokuseret terminal til tom Mission Control lander fokus på Gå til Overblik og bevarer F6-hint ved polls', async () => {
  const liveState = baseState();
  const h = createHarness(liveState, {
    fetch: async (url) => (url.startsWith('/api/state') ? okJson(liveState) : null),
  });
  try {
    await h.flush();
    h.doc.getElementById('missionnav').click();
    await h.flush();

    const panel = h.doc.getElementById('panel');
    const term = h.terminalInstances[0];
    assert.ok(term, 'terminal skal være oprettet i Mission Control');
    term.focus();
    assert.equal(h.doc.activeElement, term.textarea, 'terminal skal have fokus før sidste session forsvinder');
    assert.match(panel.querySelector('[data-missioncount]').textContent, /· F6 forlader terminalen/);

    liveState.sessions = [];
    h.doc.getElementById('refresh').click();
    await h.flush();

    assert.ok(panel.querySelector('[data-missionempty]'), 'tom tilstand skal vises når alle sessioner forsvinder');
    const btn = findButton(panel, 'Gå til Overblik');
    assert.ok(btn, 'Gå til Overblik skal vises');
    assert.equal(btn.getAttribute('type'), 'button');
    assert.equal(h.doc.activeElement, btn, 'fokus skal lande på Gå til Overblik når aktiv terminal forsvinder');
    assert.match(panel.querySelector('[data-missioncount]').textContent, /· F6 forlader terminalen/);

    h.doc.getElementById('refresh').click();
    await h.flush();
    assert.equal(findButton(panel, 'Gå til Overblik'), btn, 'Gå til Overblik-knappen må ikke genskabes ved tom poll');
    assert.equal(h.doc.activeElement, btn, 'fokus på Gå til Overblik skal bevares ved tom poll');
    assert.match(panel.querySelector('[data-missioncount]').textContent, /· F6 forlader terminalen/, 'F6-hint skal bevares ved efterfølgende tom poll');
  } finally {
    h.cleanup();
  }
});
