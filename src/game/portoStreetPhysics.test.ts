import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getVehicleCollision, type WorldCollider } from './collisions';
import { portoToWorld, worldToPorto } from './portoPlacement';
import { PortoStreetPhysics, type PortoNavigation } from './portoStreetPhysics';

function loadPorto() {
  const root = 'public/porto-ventura';
  const { createNavigation } = require('../../public/porto-ventura/runtime/navigation.mjs') as {
    createNavigation(roads: unknown, collisions: unknown, rooms: unknown): PortoNavigation;
  };
  const read = (relative: string) => JSON.parse(readFileSync(`${root}/${relative}`, 'utf8'));
  const rooms = read('navigation/interiors.json') as Array<{
    name: string; door: [number, number]; roadPoint: [number, number]; roadY: number; multistorey?: boolean;
  }>;
  const buildings = read('collision/buildings.json') as PortoNavigation['collision'];
  return { rooms, buildings, navigation: createNavigation(read('navigation/roads.json'), buildings, rooms) };
}

test('production building walls constrain a real chassis independently of streamed LOD', () => {
  const porto = loadPorto();
  const physics = new PortoStreetPhysics(porto.navigation);
  const building = porto.buildings.buildings[0];
  const a = portoToWorld(building.p[0][0], building.bottom, building.p[0][1]);
  const b = portoToWorld(building.p[1][0], building.bottom, building.p[1][1]);
  const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
  const walls: WorldCollider[] = [];
  physics.appendColliders(x, z, walls);
  assert.ok(walls.length > 0);
  assert.ok(walls.length < 1400, 'local query should remain spatially bounded');
  assert.ok(walls.some(wall => !!getVehicleCollision(x, z, 0, 0.98, 2.24, wall)));
  assert.equal(new Set(walls).size, walls.length);
  const remote: WorldCollider[] = [];
  physics.appendColliders(-6600, 3600, remote);
  assert.equal(remote.length, 0);
});

test('a walking player approaches a supplied doorway and enters after the furniture geometry is ready', () => {
  const porto = loadPorto();
  const room = porto.rooms.find(candidate => !candidate.multistorey)!;
  const physics = new PortoStreetPhysics(porto.navigation);
  const start = portoToWorld(room.roadPoint[0], room.roadY, room.roadPoint[1]);
  const door = portoToWorld(room.door[0], room.roadY, room.door[1]);
  const yaw = Math.atan2(start.x - door.x, start.z - door.z);
  const pose = { ...start, yaw, speed: 0 };
  const walls: WorldCollider[] = [];
  physics.appendColliders(pose.x, pose.z, walls);
  let readyRequests = 0;
  const input = { forward: 1, sideways: 0, sprint: false };
  for (let i = 0; i < 250; i++) {
    physics.step(pose, input, yaw, 1 / 60, walls, () => { readyRequests++; return false; });
  }
  assert.ok(readyRequests > 0, 'must reach the door rather than collide with the exterior prism');
  const atDoor = { ...pose };
  const requested = new Set<string>();
  for (let i = 0; i < 24; i++) {
    physics.step(pose, input, yaw, 1 / 60, walls, name => { requested.add(name); return true; });
  }
  assert.ok(requested.has(room.name));
  assert.ok(Math.hypot(pose.x - atDoor.x, pose.z - atDoor.z) > 0.15);
  const local = worldToPorto(pose.x, pose.y, pose.z);
  const interior = porto.navigation.interiors.find(candidate => candidate.name === room.name)!;
  assert.ok(Math.abs(local.y - interior.floor) < 0.02);
});

test('all 42 authored doorways are reachable from their supplied approach with normal walking steps', () => {
  const porto = loadPorto();
  const physics = new PortoStreetPhysics(porto.navigation);
  assert.equal(porto.rooms.length, 42);
  for (const room of porto.rooms) {
    physics.resetWalking();
    const start = portoToWorld(room.roadPoint[0], room.roadY, room.roadPoint[1]);
    const door = portoToWorld(room.door[0], room.roadY, room.door[1]);
    const yaw = Math.atan2(start.x - door.x, start.z - door.z);
    const pose = { ...start, yaw, speed: 0 };
    let entered = false;
    for (let i = 0; i < 440 && !entered; i++) {
      physics.step(pose, { forward: 1, sideways: 0, sprint: false }, yaw, 1 / 60, [], name => {
        entered ||= name === room.name;
        return true;
      });
    }
    assert.ok(entered, `${room.name} remains inaccessible`);
  }
});
