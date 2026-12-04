// Keep the production GLB decoder, index ranges, and instancing authoritative.
// Repack its mixed-stride attributes into two homogeneous WebGL vertex buffers
// on the worker so the Three.js render loop never unpacks a city sector.
const publish = self.postMessage.bind(self);
self.postMessage = (message) => {
  if (!message.groups) {
    publish(message);
    return;
  }
  const transfer = [];
  for (const group of message.groups) {
    const source = new Float32Array(group.vertex);
    const signed = new Int8Array(group.vertex);
    const unsigned = new Uint8Array(group.vertex);
    const count = source.length / 8;
    const geometry = new Float32Array(count * 6);
    const features = new Uint8Array(count * 8);
    for (let v = 0; v < count; v++) {
      const f = v * 8;
      const d = v * 6;
      geometry[d] = source[f];
      geometry[d + 1] = source[f + 1];
      geometry[d + 2] = source[f + 2];
      geometry[d + 3] = source[f + 5];
      geometry[d + 4] = source[f + 6];
      geometry[d + 5] = source[f + 7];
      const b = v * 32;
      features[f] = signed[b + 12] + 127;
      features[f + 1] = signed[b + 13] + 127;
      features[f + 2] = signed[b + 14] + 127;
      features[f + 3] = unsigned[b + 16];
      features[f + 4] = unsigned[b + 17];
      features[f + 5] = unsigned[b + 18];
      features[f + 6] = unsigned[b + 15];
      features[f + 7] = unsigned[b + 19];
    }
    delete group.vertex;
    group.geometry = geometry.buffer;
    group.features = features.buffer;
    transfer.push(group.geometry, group.features, group.index);
    if (group.inst) transfer.push(group.inst);
  }
  publish(message, transfer);
};
importScripts('decoder-worker.js');
