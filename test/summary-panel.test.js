'use strict';
// Issue #71: resumé-panelet over terminalen åbner kun, når brugeren selv åbner det.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

function state(status) {
  const st = baseState();
  st.sessions[0].id = 'a1a1';
  st.sessions[0].status = status;
  st.sessions[1].id = 'b2b2';
  st.sessions[1].repo = 'alpha';
  return st;
}
const tab = (h, id) => h.doc.querySelector(`[data-key="tab:${id}"]`);
const isOpen = (det) => !!(det.open || det.hasAttribute('open'));
const sumReqs = (h, id) => h.requests.filter((r) => r.url === `/api/sessions/${id}/summary`);
const summary = { fileCount: 1, commits: [], uncommitted: false, files: [] };
let live = null;
const opts = { fetch: async (url, o, cur) => { live = cur; return (/\/summary$/.test(url) ? { ok: true, status: 200, json: async () => summary, text: async () => '{}' } : null); } };

async function openTerm(h, id) {
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  tab(h, `term:${id}`).click();
  await h.flush();
  return h.doc.getElementById('sumdetails');
}
// Simulerer brugerens klik på <summary>: den native details skifter open og sender toggle.
function userToggle(h, det, open) {
  det.open = open;
  if (open) det.setAttribute('open', ''); else det.removeAttribute('open');
  det.dispatchEvent(h.makeEvent('toggle', { bubbles: false }));
  return h.flush();
}

for (const status of ['venter', 'afsluttet', 'arbejder', 'afventer']) {
  test(`1: panelet er lukket når terminalen åbnes (status ${status}), og der hentes intet`, async () => {
    const h = createHarness(state(status), opts);
    try {
      const det = await openTerm(h, 'a1a1');
      assert.ok(det, 'panelet findes');
      assert.equal(isOpen(det), false);
      const before = sumReqs(h, 'a1a1').length;
      await h.flush();
      assert.equal(sumReqs(h, 'a1a1').length, before, 'ingen ekstra resumé-hentning fra terminalvisningen');
    } finally { h.cleanup(); }
  });
}

test('2: panelet åbner ikke af sig selv når status skifter fra arbejder/afventer til venter/færdig', async () => {
  const h = createHarness(state('arbejder'), opts);
  try {
    const det = await openTerm(h, 'a1a1');
    assert.equal(isOpen(det), false);
    for (const next of ['venter', 'arbejder', 'afsluttet']) {
      live.sessions.find((x) => x.id === 'a1a1').status = next;
      h.doc.dispatchEvent(h.makeEvent('visibilitychange', { bubbles: false }));
      await h.flush();
      assert.equal(isOpen(h.doc.getElementById('sumdetails')), false, `lukket efter skift til ${next}`);
    }
  } finally { h.cleanup(); }
});

test('3: klik åbner panelet og henter resuméet først da', async () => {
  const h = createHarness(state('venter'), opts);
  try {
    const det = await openTerm(h, 'a1a1');
    const before = sumReqs(h, 'a1a1').length;
    await userToggle(h, det, true);
    assert.equal(sumReqs(h, 'a1a1').length, before + 1, 'resumé hentes ved åbning');
  } finally { h.cleanup(); }
});

test('4: brugerens valg huskes pr. session indtil de lukker det igen (kun i hukommelsen)', async () => {
  const h = createHarness(state('venter'), opts);
  try {
    let det = await openTerm(h, 'a1a1');
    await userToggle(h, det, true);
    // væk og tilbage
    tab(h, 'overview').click();
    tab(h, 'term:a1a1').click();
    await h.flush();
    det = h.doc.getElementById('sumdetails');
    assert.equal(isOpen(det), true, 'forbliver åbent efter fanevalg væk og tilbage');
    // anden session er upåvirket
    tab(h, 'term:b2b2').click();
    await h.flush();
    assert.equal(isOpen(h.doc.getElementById('sumdetails')), false, 'anden session er lukket');
    // luk igen
    tab(h, 'term:a1a1').click();
    await h.flush();
    det = h.doc.getElementById('sumdetails');
    await userToggle(h, det, false);
    tab(h, 'overview').click();
    tab(h, 'term:a1a1').click();
    await h.flush();
    assert.equal(isOpen(h.doc.getElementById('sumdetails')), false, 'lukket igen når brugeren lukkede det');
  } finally { h.cleanup(); }
});
