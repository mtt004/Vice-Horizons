import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPersonModel } from './personModel';

function shoes(root: THREE.Group): THREE.Object3D[] {
  const results: THREE.Object3D[] = [];
  root.traverse(object => {
    if (object instanceof THREE.Mesh && object.name === 'shoe') results.push(object);
  });
  return results;
}

test('a walking character plants a shoe while the body moves over it', () => {
  const model = createPersonModel();
  try {
    const pose = { x: 0, y: 0, z: 0, yaw: 0, speed: 2.25 };
    const boots = shoes(model.root);
    assert.equal(boots.length, 2);
    const previous = [new THREE.Vector3(), new THREE.Vector3()];
    let plantedFrames = 0;
    for (let i = 0; i < 130; i++) {
      const dt = 1 / 60;
      pose.z -= pose.speed * dt;
      model.update(pose, pose.speed * dt, dt);
      const positions = boots.map(boot => boot.getWorldPosition(new THREE.Vector3()));
      if (i > 25 && positions.some((point, index) => point.distanceTo(previous[index]) < 0.001 && point.y < 0.09)) {
        plantedFrames++;
      }
      previous.forEach((point, index) => point.copy(positions[index]));
    }
    assert.ok(plantedFrames > 85, `Grounded frames: ${plantedFrames}`);
    pose.speed = 0;
    for (let i = 0; i < 60; i++) model.update(pose, 0, 1 / 60);
    for (const boot of boots) assert.ok(Math.abs(boot.getWorldPosition(new THREE.Vector3()).y - 0.06) < 0.003);
  } finally {
    model.dispose();
  }
});

test('a pursuing officer has stable sprint contacts and the response uniform', () => {
  const model = createPersonModel('response');
  try {
    assert.ok(model.root.getObjectByName('Response vest'));
    const pose = { x: 0, y: 4, z: 0, yaw: 0, speed: 5.15 };
    const boots = shoes(model.root);
    const points = boots.map(() => new THREE.Vector3());
    let contacts = 0;
    let swingHeight = 0;
    for (let i = 0; i < 150; i++) {
      const dt = 1 / 60;
      pose.z -= pose.speed * dt;
      model.update(pose, pose.speed * dt, dt);
      const next = boots.map(boot => boot.getWorldPosition(new THREE.Vector3()));
      if (i > 30 && next.some((point, index) =>
        point.distanceTo(points[index]) < 0.001 && Math.abs(point.y - 4.06) < 0.005)) contacts++;
      next.forEach((point, index) => {
        swingHeight = Math.max(swingHeight, point.y - pose.y);
        assert.ok(point.y >= 4.05);
        points[index].copy(point);
      });
    }
    assert.ok(contacts >= 95, `Grounded sprint frames: ${contacts}`);
    assert.ok(swingHeight > 0.27, `Sprint swing height: ${swingHeight}`);
  } finally {
    model.dispose();
  }
});
