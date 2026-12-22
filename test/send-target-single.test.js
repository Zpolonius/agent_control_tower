'use strict';
// Issue #81: "Send til" og "Rolle" skal kun vises én gang i Issue- og PR-detaljen (i .sendbox / .composer).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const ISSUES = [
  { number: 42, title: 'Fix login', author: 'alice', updatedAt: new Date().toISOString(), comments: 0, assignees: [], labels: [] },
];
const PRS = [
  { number: 7, title: 'Add palette', branch: 'feat', author: 'bob', updatedAt: new Date().toISOString(), decision: null, draft: false },
];
const ROLES = { roles: [{ id: 'reviewer', name: 'Reviewer', source: 'repo' }], reports: [] };

const fetchWithRoles = async (url) => (url.startsWith('/api/roles')
  ? { ok: true, status: 200, json: async () => structuredClone(ROLES), text: async () => JSON.stringify(ROLES) }
  : null);

async function openRepoTab(h, tab) {
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  h.doc.querySelector(`[data-key="tab:${tab}"]`).click();
  await h.flush();
}

const panelSelects = (h) => h.doc.getElementById('panel').querySelectorAll('select');
const targetSelects = (h) => panelSelects(h).filter((s) => s.id.includes('target-'));
const roleSelects = (h) => panelSelects(h).filter((s) => s.id.includes('role-'));

test('issue-detalje: præcis én "Send til"- og én "Rolle"-vælger, og de sidder i .sendbox', async () => {
  const h = createHarness(baseState(), { issues: ISSUES, fetch: fetchWithRoles });
  try {
    await openRepoTab(h, 'issues');
    h.doc.querySelectorAll('.prrow').find((b) => b.textContent.startsWith('#42')).click();
    await h.flush();

    assert.equal(targetSelects(h).length, 1, 'der skal kun være én "Send til"-vælger');
    assert.equal(roleSelects(h).length, 1, 'der skal kun være én "Rolle"-vælger');
    const sendbox = h.doc.querySelector('.sendbox');
    assert.ok(sendbox, '.sendbox skal findes');
    assert.ok(sendbox.contains(targetSelects(h)[0]), '"Send til" skal ligge i .sendbox');
    assert.ok(sendbox.contains(roleSelects(h)[0]), '"Rolle" skal ligge i .sendbox');
    assert.ok(!h.doc.querySelector('.panelbar').contains(targetSelects(h)[0]), '.panelbar må ikke indeholde "Send til"');
  } finally {
    h.cleanup();
  }
});

test('PR-detalje: præcis én "Send til"- og én "Rolle"-vælger, og de sidder i .composer', async () => {
  const h = createHarness(baseState(), { prs: PRS, fetch: fetchWithRoles });
  try {
    await openRepoTab(h, 'prs');
    h.doc.querySelector('.prrow').click();
    await h.flush();

    assert.equal(targetSelects(h).length, 1, 'der skal kun være én "Send til"-vælger');
    assert.equal(roleSelects(h).length, 1, 'der skal kun være én "Rolle"-vælger');
    const composer = h.doc.querySelector('.composer');
    assert.ok(composer, '.composer skal findes');
    assert.ok(composer.contains(targetSelects(h)[0]), '"Send til" skal ligge i .composer');
    assert.ok(composer.contains(roleSelects(h)[0]), '"Rolle" skal ligge i .composer');
    assert.ok(!h.doc.querySelector('.panelbar').contains(targetSelects(h)[0]), '.panelbar må ikke indeholde "Send til"');
  } finally {
    h.cleanup();
  }
});

test('issue-detalje: rolle valgt i den ene vælger sendes med, og .panelbar beholder tilbage-knappen', async () => {
  const h = createHarness(baseState(), { issues: ISSUES, fetch: fetchWithRoles });
  try {
    await openRepoTab(h, 'issues');
    h.doc.querySelectorAll('.prrow').find((b) => b.textContent.startsWith('#42')).click();
    await h.flush();

    const role = roleSelects(h)[0];
    role.value = 'reviewer';
    role.dispatchEvent(h.makeEvent('change', { target: role }));
    await h.flush();

    const sendBtn = h.doc.querySelectorAll('button').find((b) => b.textContent === 'Send til agent');
    assert.ok(sendBtn, 'knappen "Send til agent" skal findes');
    h.requests.length = 0;
    sendBtn.click();
    await h.flush();

    const paste = h.requests.find((r) => r.method === 'POST' && r.url.startsWith('/api/sessions/') && r.url.endsWith('/paste'));
    assert.ok(paste, 'der skal sendes til den kørende agent via /paste');
    assert.equal(paste.body.roleId, 'reviewer', 'den valgte rolle skal følge med i afsendelsen');
    assert.ok(typeof paste.body.text === 'string' && paste.body.text.length > 0, 'teksten skal følge med');

    const bar = h.doc.querySelector('.panelbar');
    const back = bar && bar.querySelectorAll('button').find((b) => b.textContent.startsWith('← Alle'));
    assert.ok(back, '.panelbar skal stadig have tilbage-knappen');
  } finally {
    h.cleanup();
  }
});
