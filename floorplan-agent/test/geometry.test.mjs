import assert from 'node:assert/strict';
import test from 'node:test';
import { areaOutside, boundarySegments, buildGrid, cornerCount, coverLength, isConnected, overlapPairs, perimeter, sharedEdges, unionArea } from '../src/geometry.mjs';

const L = [{ x: 0, y: 0, w: 4000, h: 2000 }, { x: 0, y: 2000, w: 2000, h: 2000 }];

test('합집합 면적과 둘레, 꼭짓점 수', () => {
  const grid = buildGrid(L);
  assert.equal(unionArea(grid), 12_000_000);
  assert.equal(perimeter(grid), 16000);
  assert.equal(cornerCount(grid), 6);
  assert.equal(cornerCount(buildGrid([{ x: 0, y: 0, w: 10, h: 10 }])), 4);
});

test('겹침과 끊김을 찾는다', () => {
  const grid = buildGrid([{ x: 0, y: 0, w: 3000, h: 3000 }, { x: 2000, y: 1000, w: 3000, h: 3000 }]);
  assert.deepEqual(overlapPairs(grid), [{ a: 0, b: 1, area: 2_000_000 }]);
  assert.equal(overlapPairs(buildGrid(L)).length, 0);
  assert.equal(isConnected(buildGrid(L)), true);
  assert.equal(isConnected(buildGrid([{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }])), false);
  // 모서리만 닿은 두 실은 이어진 것으로 보지 않는다.
  assert.equal(isConnected(buildGrid([{ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 10, w: 10, h: 10 }])), false);
});

test('외곽 선분은 바깥 방향별로 합쳐진다', () => {
  const segments = boundarySegments(buildGrid(L));
  const south = segments.filter((s) => s.side === 'S');
  assert.deepEqual(south, [{ side: 'S', at: 0, from: 0, to: 4000, owner: undefined }]);
  const north = segments.filter((s) => s.side === 'N').sort((a, b) => a.at - b.at);
  assert.deepEqual(north.map((s) => [s.at, s.from, s.to]), [[2000, 2000, 4000], [4000, 0, 2000]]);
  const west = boundarySegments(buildGrid(L), { byOwner: true }).filter((s) => s.side === 'W');
  assert.equal(west.length, 2);
});

test('맞닿은 변과 구간 길이', () => {
  const edges = sharedEdges(buildGrid(L));
  assert.deepEqual(edges, [{ a: 0, b: 1, orient: 'H', at: 2000, from: 0, to: 2000, length: 2000 }]);
  assert.equal(coverLength([[0, 5], [3, 8], [20, 30]], 4, 25), 9);
});

test('다른 도형 밖으로 나간 면적', () => {
  assert.equal(areaOutside([{ x: 0, y: 0, w: 4000, h: 4000 }], L), 4_000_000);
  assert.equal(areaOutside(L, [{ x: 0, y: 0, w: 4000, h: 4000 }]), 0);
});
