import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { Worker } from 'node:worker_threads';

const root = new URL('../', import.meta.url);
const [manifest, production, adaptation] = await Promise.all([
  readFile(new URL('world-manifest.json', root), 'utf8').then(JSON.parse),
  readFile(new URL('runtime/decoder-worker.js', root), 'utf8'),
  readFile(new URL('runtime/three-decoder-worker.js', root), 'utf8'),
]);
const asset = manifest.assets.find(entry => entry.layer === 'fine' && entry.componentCount > 0);
assert.ok(asset);
const source = await readFile(new URL(asset.file, root));
const fixture = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
const sandbox = vm.createContext({ self: {}, ArrayBuffer, DataView, Float32Array, Int8Array, Uint8Array,
  Uint16Array, Uint32Array, Int32Array, TextDecoder, performance });
vm.runInContext(production, sandbox);
const original = sandbox.packModel(fixture, asset.id);
const worker = new Worker(`
  const { parentPort, workerData } = require('node:worker_threads');
  globalThis.self = { postMessage: (data, transfer) => parentPort.postMessage(data, transfer) };
  globalThis.importScripts = () => (0, eval)(workerData.production);
  (0, eval)(workerData.adaptation);
  parentPort.on('message', data => self.onmessage({ data }));
`, { eval: true, workerData: { production, adaptation } });
try {
  const decoded = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.postMessage({ id: 1, tag: asset.id, encoded: source.toString('base64') });
  });
  assert.equal(decoded.error, undefined);
  assert.equal(decoded.groups.length, original.length);
  let total = 0;
  let detail = 0;
  for (const [index, group] of decoded.groups.entries()) {
    const expected = original[index];
    assert.deepEqual(group.ranges, structuredClone(expected.ranges));
    assert.equal(group.index32, expected.index32);
    assert.deepEqual(group.index, expected.index);
    assert.deepEqual(group.inst, expected.inst);
    assert.equal(group.geometry.byteLength + group.features.byteLength, expected.vertex.byteLength);
    const originalFeatures = new Uint8Array(expected.vertex);
    const features = new Uint8Array(group.features);
    for (let i = 0, v = 0; i < features.length; i += 8, v += 32) {
      assert.equal(features[i + 6], originalFeatures[v + 15]);
      assert.equal(features[i + 7], originalFeatures[v + 19]);
      if (features[i + 6] > 0) detail++;
    }
    total += group.n / 3 * (group.instances || 1);
  }
  assert.equal(total, asset.triangles);
  assert.ok(detail > 0);
  console.log(JSON.stringify({ asset: asset.file, triangles: total, detailVertices: detail, batches: original.length }));
} finally {
  await worker.terminate();
}
