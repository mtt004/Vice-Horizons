const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('v9 standalone uses locally bundled Three.js dependencies without network access', () => {
  const html = fs.readFileSync(path.join(root,'public','vice-horizons.html'),'utf8');
  assert.match(html,/"three"\s*:\s*"\.\/vendor\/three\.module\.js"/);
  assert.match(html,/"three\/addons\/"\s*:\s*"\.\/vendor\/jsm\/"/);
  assert.doesNotMatch(html,/https:\/\/cdn\.jsdelivr\.net\/npm\/three/);
  for(const name of ['three.module.js','three.core.js','jsm/environments/RoomEnvironment.js','THREE_LICENSE.txt']){
    assert.ok(fs.statSync(path.join(root,'public','vendor',name)).size>1000,`missing vendored ${name}`);
  }
});

test('root launcher resolves the public playable HTML with its own adjacent assets', () => {
  const html = fs.readFileSync(path.join(root,'vice-horizons.html'),'utf8');
  assert.match(html,/"three"\s*:\s*"\.\/public\/vendor\/three\.module\.js"/);
  assert.match(html,/"three\/addons\/"\s*:\s*"\.\/public\/vendor\/jsm\/"/);
  assert.match(html,/['"]\.\/public\/assets\/geo\/reference-land-mask\.png['"]/);
});
