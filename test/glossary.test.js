'use strict';
// Issue #92: ensartede danske UI-termer (ordliste) – ingen forbudte varianter i synlig tekst i public/app.js og public/index.html.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const PUBLIC = path.join(__dirname, '..', 'public');

// Fjerner hele kommentarlinjer (// …, /* … */-linjer, * …, <!-- … -->), så kommentarer ikke tæller som synlig tekst.
// Kommentarer sidst på en kodelinje fjernes bevidst ikke (en simpel //-fjerner ville også ramme URL'er i strenge):
// skriv derfor ikke de gamle varianter i en kommentar efter kode.
function stripComments(src) {
  return src
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      return !(t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('<!--'));
    })
    .join('\n');
}

const FORBIDDEN = [
  [/\bPRs\b/, 'PRs (brug "PR\'er" eller "pull requests")'],
  [/ændr\./, 'ændr. (brug "N ændringer")'],
  [/Review-composer/, 'Review-composer (brug "Review")'],
  [/◫ Split/, '◫ Split (brug "◫ Del skærm")'],
  [/Luk split/, 'Luk split (brug "Luk delt skærm")'],
  [/ændret fil/, 'ændret fil (brug "N ændringer")'],
  [/Ingen docs-mappe/, 'Ingen docs-mappe (brug "Ingen hjerne")'],
  [/\$\{[\w.]+\} ændringer/, '${n} ændringer uden plural() (giver "1 ændringer" – brug plural(n, \'ændring\', \'ændringer\'))'],
];

test('synlig tekst i app.js og index.html indeholder ingen forbudte ordlistevarianter (#92)', () => {
  const files = ['app.js', 'index.html'];
  const problems = [];
  for (const f of files) {
    const text = stripComments(fs.readFileSync(path.join(PUBLIC, f), 'utf8'));
    text.split('\n').forEach((line, i) => {
      for (const [re, label] of FORBIDDEN) {
        if (re.test(line)) problems.push(`${f}:~${i + 1} → ${label}: ${line.trim().slice(0, 140)}`);
      }
    });
  }
  assert.deepEqual(problems, [], `forbudte varianter fundet:\n${problems.join('\n')}`);
});

function sess(id, name, status) {
  const now = Date.now();
  return { id, name, kind: 'agent', agentId: 'claude', repo: 'alpha', status, startedAt: now - 5000, lastOutputAt: now - 500, exitCode: null };
}

async function openAlpha(sessions, repoPatch) {
  const st = baseState();
  st.sessions = sessions;
  st.repos[0] = Object.assign({}, st.repos[0], repoPatch || {});
  const ok = (d) => ({ ok: true, status: 200, json: async () => structuredClone(d), text: async () => JSON.stringify(d) });
  const h = createHarness(st, {
    fetch: async (url) => {
      if (url.startsWith('/api/state')) return ok(st);
      if (url.startsWith('/api/roles')) return ok({ stacks: [], roles: [], reports: [] });
      return null;
    },
  });
  h.cur = st;
  await h.flush();
  h.doc.querySelector('[data-key="repo:alpha"]').click();
  await h.flush();
  return h;
}

test('repo med ændringer viser "N ændringer" i repolisten og i Overblik (#92)', async () => {
  const h = await openAlpha([], { changed: 3, untracked: 0 });
  try {
    const dirty = h.doc.querySelector('[data-key="repo:alpha"]').querySelector('.dirty');
    assert.ok(dirty, 'repolisten skal vise ændringsbadge');
    assert.equal(dirty.textContent, '3 ændringer');
    const facts = [...h.doc.querySelector('.facts').querySelectorAll('.fact')];
    const changesFact = facts.find((f) => f.querySelector('dt').textContent === 'Ændringer');
    assert.ok(changesFact, 'Overblik skal have fact "Ændringer"');
    assert.equal(changesFact.querySelector('dd').textContent, '3 ændringer');
  } finally { h.cleanup(); }
});

test('repo med ≥2 sessioner har fanen "◫ Del skærm (N)" (#92)', async () => {
  const h = await openAlpha([sess('s1', 'Claude Code', 'arbejder'), sess('s2', 'Gemini', 'arbejder')]);
  try {
    const tab = h.doc.querySelector('[data-key="tab:grid"]');
    assert.ok(tab, 'fanen tab:grid skal findes');
    assert.equal(tab.textContent, '◫ Del skærm (2)');
  } finally { h.cleanup(); }
});
