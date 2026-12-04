import test from 'node:test';
import assert from 'node:assert/strict';
import { WantedSystem } from './wantedSystem';

test('police response caps at six levels and counts separate incidents', () => {
  const wanted = new WantedSystem();
  assert.equal(wanted.level, 0);
  wanted.report('traffic collision');
  assert.equal(wanted.level, 2);
  wanted.report('police collision');
  assert.equal(wanted.level, 2, 'A sustained collision must not escalate on every physics tick');
  for (let incident = 0; incident < 8; incident++) {
    wanted.update(2, true, false, 30, false);
    wanted.report('police collision');
  }
  assert.equal(wanted.level, 6);
});

test('only sustained dangerous driving witnessed by police raises its first level', () => {
  const wanted = new WantedSystem();
  wanted.update(5, false, false, 80, true);
  assert.equal(wanted.level, 0);
  wanted.update(3, true, false, 80, true);
  assert.equal(wanted.level, 0);
  wanted.update(1, true, false, 80, true);
  assert.equal(wanted.level, 1);
});

test('losing sight starts a search and reacquisition cancels it', () => {
  const wanted = new WantedSystem();
  wanted.report('dangerous driving');
  wanted.update(7, false, false, 26, false);
  assert.equal(wanted.status().phase, 'search');
  assert.equal(wanted.status().remaining, 12);
  wanted.update(1, true, false, 26, false);
  assert.equal(wanted.status().phase, 'pursuit');
  wanted.update(19, false, false, 26, false);
  assert.equal(wanted.status().phase, 'clear');
});

test('detention requires stopping near a unit and eventually releases the player', () => {
  const wanted = new WantedSystem();
  wanted.report('police collision');
  wanted.update(3, true, true, 25, false);
  assert.equal(wanted.status().phase, 'pursuit');
  wanted.update(2.6, true, true, 0, false);
  assert.equal(wanted.status().phase, 'detained');
  assert.equal(wanted.update(2.1, true, true, 0, true), true);
  assert.equal(wanted.status().level, 0);
});

test('escaping the marked area clears wanted only after a minimum unseen time', () => {
  const wanted = new WantedSystem();
  wanted.report('dangerous driving');
  wanted.update(5, false, false, 26, false, true);
  assert.equal(wanted.status().phase, 'search');
  wanted.update(2.5, false, false, 26, false, true);
  assert.equal(wanted.status().phase, 'clear');
  wanted.report('police collision');
  wanted.update(8, false, false, 26, false, false);
  assert.equal(wanted.status().phase, 'search');
  wanted.update(1, true, false, 26, false, true);
  assert.equal(wanted.status().phase, 'pursuit');
});

test('a confirmed road lead holds the search while it remains credible', () => {
  const wanted = new WantedSystem();
  wanted.report('vehicle theft');
  wanted.update(8, false, false, 100, false, true, true);
  assert.equal(wanted.status().phase, 'search');
  wanted.update(.1, false, false, 100, false, true, false);
  assert.equal(wanted.status().phase, 'clear');
});
