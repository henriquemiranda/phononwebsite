import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  loadPhononClasses,
  setupLegacyTestEnv,
  teardownLegacyTestEnv,
} from './helpers/legacy-test-env.mjs';

describe('Legacy compatibility: UI wiring', () => {
  let dom;
  let PhononWebpage;

  beforeEach(async () => {
    ({ dom } = setupLegacyTestEnv());
    ({ PhononWebpage } = await loadPhononClasses());
  });

  afterEach(() => {
    teardownLegacyTestEnv(dom);
  });

  it('updateMenu populates materials and references', () => {
    const visualizer = { update() {} };
    const dispersion = { setClickEvent() {}, update() {} };
    const p = new PhononWebpage(visualizer, dispersion);
    p.setMaterialsList(global.$('#mat'));
    p.setReferencesList(global.$('#ref'));

    p.updateMenu();

    assert.ok(global.$('#mat').children().length > 0, 'materials list should not be empty');
    assert.ok(global.$('#ref').children().length > 0, 'references list should not be empty');
  });

  it('keeps the materials section of phonon.html collapsed when the list changes', () => {
    const html = fs.readFileSync(new URL('../phonon.html', import.meta.url), 'utf8');
    document.body.innerHTML = new dom.window.DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const section = document.querySelector('details#material-list');
    assert.ok(section.open, 'the section should start open');
    for (const id of ['materials_filter', 'mat', 'ref']) {
      assert.ok(section.querySelector(`#${id}`), `#${id} should collapse with the section`);
    }
    assert.equal(section.querySelector('#options-list'), null, 'the other options should stay visible');

    const p = new PhononWebpage({ update() {} }, { setClickEvent() {}, update() {} });
    p.setMaterialsList(global.$('#mat'));
    p.setReferencesList(global.$('#ref'));
    section.open = false;
    p.updateMenu();

    assert.equal(section.open, false);
    assert.match(section.querySelector('summary').textContent, /^Materials \([1-9]\d*\):$/);
  });
});
