import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TrafficModels, TRAFFIC_VEHICLE_SPECS } from './trafficModels';

test('each vehicle class draws its own shaped body, glazing and wheel openings', () => {
  const models = new TrafficModels(4);
  try {
    const classes = ['car', 'suv', 'van', 'bus'] as const;
    for (const kind of classes) {
      const spec = TRAFFIC_VEHICLE_SPECS[kind];
      const paint = models.group.getObjectByName(`traffic-${kind}-paint`) as THREE.InstancedMesh;
      const glass = models.group.getObjectByName(`traffic-${kind}-glass`) as THREE.InstancedMesh;
      assert.ok(paint?.isInstancedMesh && glass?.isInstancedMesh);
      paint.geometry.computeBoundingBox();
      assert.ok(Math.abs(paint.geometry.boundingBox!.max.y - spec.height) < 0.10);
      assert.ok(paint.geometry.getAttribute('position').count > 42);
      const ray = new THREE.Raycaster(new THREE.Vector3(-4, spec.wheelRadius * 1.15, spec.frontAxle), new THREE.Vector3(1, 0, 0));
      const body = new THREE.Mesh(paint.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      try {
        assert.equal(ray.intersectObject(body).length, 0, `${kind} shell does not cover its wheels`);
      } finally {
        body.material.dispose();
      }
    }
    assert.ok(new Set(classes.map(kind => (models.group.getObjectByName(`traffic-${kind}-paint`) as THREE.InstancedMesh)
      .geometry.getAttribute('position').count)).size >= 3);
  } finally {
    models.dispose();
  }
});

test('the renderer batches mixed vehicles, aligns tyres to the road and clears stale instances', () => {
  const models = new TrafficModels(4);
  try {
    const made = (kind: 'car' | 'bus', x: number) => ({
      ...TRAFFIC_VEHICLE_SPECS[kind], kind, x, y: 32, z: 0, yaw: 0, pitch: 0, steer: 0.18, roll: 1,
      color: new THREE.Color(0x3a5c78), braking: false, indicating: 0 as const,
    });
    models.beginFrame(true, 0);
    models.draw(made('car', 0));
    models.draw(made('bus', 5));
    models.endFrame();
    const car = models.group.getObjectByName('traffic-car-paint') as THREE.InstancedMesh;
    const bus = models.group.getObjectByName('traffic-bus-paint') as THREE.InstancedMesh;
    const wheels = models.group.getObjectByName('traffic-wheels') as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    assert.equal(car.count, 1);
    assert.equal(bus.count, 1);
    assert.equal(wheels.count, 8);
    wheels.getMatrixAt(0, matrix);
    assert.ok(Math.abs(matrix.elements[13] - 32 - TRAFFIC_VEHICLE_SPECS.car.wheelRadius) < 0.001);
    models.beginFrame(false, 0);
    models.draw(made('car', 0));
    models.endFrame();
    assert.equal(bus.count, 0);
    assert.equal(wheels.count, 4);
  } finally {
    models.dispose();
  }
});

test('the estate body varies nearby passenger cars and distant wheels stay out of the detail batch', () => {
  const models = new TrafficModels(4);
  try {
    const car = { ...TRAFFIC_VEHICLE_SPECS.car, kind: 'car' as const, id: 2,
      x: 0, y: 10, z: 0, yaw: 0, pitch: 0, steer: 0, roll: 0,
      color: new THREE.Color(0x506266), braking: false, indicating: 0 as const };
    const mesh = (name: string) => models.group.getObjectByName(name) as THREE.InstancedMesh;
    models.beginFrame(false, 0);
    models.draw({ ...car, distance: 50 });
    models.draw({ ...car, distance: 360, x: 360 });
    models.endFrame();
    assert.equal(mesh('traffic-wagon-paint').count, 1);
    assert.equal(mesh('traffic-distance-car').count, 1);
    assert.equal(mesh('traffic-wheels').count, 4);
    const glazed = mesh('traffic-wagon-glass').geometry;
    glazed.computeBoundingBox();
    assert.ok(glazed.boundingBox!.max.z > 1.7, 'estate glazing occupies the extended rear body');
  } finally { models.dispose(); }
});
