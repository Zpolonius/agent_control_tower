'use strict';
// Issue #45: PR Review-composer skal have accessible label på tekstfeltet og bevare :focus-visible-rammen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, baseState } = require('../test-fixtures/ui-harness');

const STYLES_CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

test('PR Review-composer tekstfelt har et tilknyttet <label> eller aria-label', async () => {
  const h = createHarness(baseState(), {
    prs: [{ number: 7, title: 'Add palette', branch: 'feat', author: 'bob', updatedAt: new Date().toISOString() }],
  });
  try {
    await h.flush();
    h.doc.querySelector('[data-key="repo:alpha"]').click();
    h.doc.querySelector('[data-key="tab:prs"]').click();
    await h.flush();
    const prBtn = h.doc.querySelector('.prrow');
    assert.ok(prBtn, 'PR-listen skal vise PR #7');
    prBtn.click();
    await h.flush();

    const composer = h.doc.querySelector('.composer');
    assert.ok(composer, 'Review-composer skal findes');
    const textarea = composer.querySelector('textarea');
    assert.ok(textarea, 'Review-composer textarea skal findes');

    const labelFor = textarea.id ? h.doc.querySelector(`label[for="${textarea.id}"]`) : null;
    const wrappingLabel = textarea.closest('label');
    const ariaLabel = textarea.getAttribute('aria-label');
    const labelledBy = textarea.getAttribute('aria-labelledby');
    const labelledByEl = labelledBy ? h.doc.getElementById(labelledBy) : null;

    const accessibleName = (
      (labelFor && labelFor.textContent) ||
      (wrappingLabel && wrappingLabel.textContent) ||
      ariaLabel ||
      (labelledByEl && labelledByEl.textContent) ||
      ''
    ).trim();

    assert.ok(accessibleName.length > 0, 'tekstfeltet i PR Review-composeren mangler label eller aria-label');
  } finally {
    h.cleanup();
  }
});

test('PR Review-composer textarea fjerner ikke :focus-visible outline i styles.css', () => {
  const focusVisibleMatch = STYLES_CSS.match(/:focus-visible\s*\{([^}]*)\}/);
  assert.ok(focusVisibleMatch && /outline\s*:\s*2px\s+solid/i.test(focusVisibleMatch[1]), 'global :focus-visible skal definere en tydelig outline');

  const composerFocusRules = [...STYLES_CSS.matchAll(/\.composer[^{]*textarea[^{]*:focus[^{]*\{([^}]*)\}/g)];
  assert.ok(composerFocusRules.length > 0, '.composer textarea:focus-reglen skal findes');
  for (const [, body] of composerFocusRules) {
    assert.ok(!/outline\s*:\s*(none|0)\b/i.test(body), '.composer textarea:focus må ikke sætte outline: none eller outline: 0');
  }
});
