// 평면 기하 계산. 모든 길이는 mm, 사각형은 {x, y, w, h}이며 +x가 동쪽, +y가 북쪽이다.
// 사각형들의 모서리 좌표만으로 격자를 만들어(좌표 압축) 면적, 외곽선, 인접 관계를 오차 없이 구한다.

export const SIDES = ['N', 'E', 'S', 'W'];

export const uniqSorted = (values) => [...new Set(values)].sort((a, b) => a - b);

export function buildGrid(rects, extraX = [], extraY = []) {
  const xs = uniqSorted([...rects.flatMap((r) => [r.x, r.x + r.w]), ...extraX]);
  const ys = uniqSorted([...rects.flatMap((r) => [r.y, r.y + r.h]), ...extraY]);
  const nx = Math.max(xs.length - 1, 0);
  const ny = Math.max(ys.length - 1, 0);
  const owners = Array.from({ length: ny }, () => Array.from({ length: nx }, () => []));
  rects.forEach((r, index) => {
    for (let j = 0; j < ny; j++) {
      if (ys[j] < r.y || ys[j + 1] > r.y + r.h) continue;
      for (let i = 0; i < nx; i++) {
        if (xs[i] >= r.x && xs[i + 1] <= r.x + r.w) owners[j][i].push(index);
      }
    }
  });
  return { xs, ys, nx, ny, owners };
}

const covered = (grid, i, j) => i >= 0 && j >= 0 && i < grid.nx && j < grid.ny && grid.owners[j][i].length > 0;

const cellArea = (grid, i, j) => (grid.xs[i + 1] - grid.xs[i]) * (grid.ys[j + 1] - grid.ys[j]);

export function unionArea(grid) {
  let area = 0;
  for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) if (covered(grid, i, j)) area += cellArea(grid, i, j);
  return area;
}

/** 서로 겹치는 사각형 쌍과 겹친 면적. */
export function overlapPairs(grid) {
  const pairs = new Map();
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      const own = grid.owners[j][i];
      for (let a = 0; a < own.length; a++) {
        for (let b = a + 1; b < own.length; b++) {
          const key = `${own[a]}:${own[b]}`;
          pairs.set(key, (pairs.get(key) || 0) + cellArea(grid, i, j));
        }
      }
    }
  }
  return [...pairs].map(([key, area]) => {
    const [a, b] = key.split(':').map(Number);
    return { a, b, area };
  });
}

export function mergeRanges(ranges) {
  const sorted = ranges.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** 구간 목록의 합집합이 [a, b] 안에서 차지하는 길이. */
export function coverLength(ranges, a, b) {
  return mergeRanges(ranges.map(([p, q]) => [Math.max(p, a), Math.min(q, b)])).reduce((sum, [p, q]) => sum + (q - p), 0);
}

/**
 * 합집합 도형의 외곽 선분. side는 바깥을 향하는 방향이다.
 * N/S 선분은 at이 y좌표이고 from~to가 x범위, E/W 선분은 at이 x좌표이고 from~to가 y범위다.
 * byOwner가 참이면 선분을 그 면을 가진 사각형별로 나눈다.
 */
export function boundarySegments(grid, { byOwner = false } = {}) {
  const groups = new Map();
  const add = (side, at, from, to, owner) => {
    const key = `${side}|${at}|${byOwner ? owner : ''}`;
    if (!groups.has(key)) groups.set(key, { side, at, owner: byOwner ? owner : undefined, ranges: [] });
    groups.get(key).ranges.push([from, to]);
  };
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      if (!covered(grid, i, j)) continue;
      const owner = grid.owners[j][i][0];
      if (!covered(grid, i, j + 1)) add('N', grid.ys[j + 1], grid.xs[i], grid.xs[i + 1], owner);
      if (!covered(grid, i, j - 1)) add('S', grid.ys[j], grid.xs[i], grid.xs[i + 1], owner);
      if (!covered(grid, i + 1, j)) add('E', grid.xs[i + 1], grid.ys[j], grid.ys[j + 1], owner);
      if (!covered(grid, i - 1, j)) add('W', grid.xs[i], grid.ys[j], grid.ys[j + 1], owner);
    }
  }
  const segments = [];
  for (const group of groups.values()) {
    for (const [from, to] of mergeRanges(group.ranges)) {
      segments.push({ side: group.side, at: group.at, from, to, owner: group.owner });
    }
  }
  return segments;
}

/** 서로 다른 사각형이 맞닿은 변. orient 'V'는 x=at인 세로선, 'H'는 y=at인 가로선이다. */
export function sharedEdges(grid) {
  const groups = new Map();
  const add = (a, b, orient, at, from, to) => {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const key = `${lo}:${hi}|${orient}|${at}`;
    if (!groups.has(key)) groups.set(key, { a: lo, b: hi, orient, at, ranges: [] });
    groups.get(key).ranges.push([from, to]);
  };
  for (let j = 0; j < grid.ny; j++) {
    for (let i = 0; i < grid.nx; i++) {
      if (!covered(grid, i, j)) continue;
      const here = grid.owners[j][i][0];
      if (covered(grid, i + 1, j)) {
        const there = grid.owners[j][i + 1][0];
        if (there !== here) add(here, there, 'V', grid.xs[i + 1], grid.ys[j], grid.ys[j + 1]);
      }
      if (covered(grid, i, j + 1)) {
        const there = grid.owners[j + 1][i][0];
        if (there !== here) add(here, there, 'H', grid.ys[j + 1], grid.xs[i], grid.xs[i + 1]);
      }
    }
  }
  const edges = [];
  for (const group of groups.values()) {
    for (const [from, to] of mergeRanges(group.ranges)) {
      edges.push({ a: group.a, b: group.b, orient: group.orient, at: group.at, from, to, length: to - from });
    }
  }
  return edges;
}

export function isConnected(grid) {
  let start = null;
  let total = 0;
  for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) if (covered(grid, i, j)) { total++; start ??= [i, j]; }
  if (!start) return true;
  const seen = new Set([`${start[0]},${start[1]}`]);
  const queue = [start];
  while (queue.length) {
    const [i, j] = queue.pop();
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const key = `${i + di},${j + dj}`;
      if (covered(grid, i + di, j + dj) && !seen.has(key)) { seen.add(key); queue.push([i + di, j + dj]); }
    }
  }
  return seen.size === total;
}

/** 합집합 도형 외곽의 꼭짓점 수. 직사각형은 4, ㄱ자는 6이다. */
export function cornerCount(grid) {
  let corners = 0;
  for (let j = 0; j <= grid.ny; j++) {
    for (let i = 0; i <= grid.nx; i++) {
      const sw = covered(grid, i - 1, j - 1);
      const se = covered(grid, i, j - 1);
      const nw = covered(grid, i - 1, j);
      const ne = covered(grid, i, j);
      const n = sw + se + nw + ne;
      if (n === 1 || n === 3) corners += 1;
      else if (n === 2 && sw === ne) corners += 2;
    }
  }
  return corners;
}

export function perimeter(grid) {
  return boundarySegments(grid).reduce((sum, s) => sum + (s.to - s.from), 0);
}

export function bbox(rects) {
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w));
  const y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const pointInRects = (rects, x, y) => rects.some((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h);

export const rectInside = (inner, outer) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export function intersectionArea(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** rectsA 합집합 중 rectsB 합집합에 덮이지 않은 면적. */
export function areaOutside(rectsA, rectsB) {
  const gridA = buildGrid(rectsA, rectsB.flatMap((r) => [r.x, r.x + r.w]), rectsB.flatMap((r) => [r.y, r.y + r.h]));
  let area = 0;
  for (let j = 0; j < gridA.ny; j++) {
    for (let i = 0; i < gridA.nx; i++) {
      if (!covered(gridA, i, j)) continue;
      const cx = (gridA.xs[i] + gridA.xs[i + 1]) / 2;
      const cy = (gridA.ys[j] + gridA.ys[j + 1]) / 2;
      if (!pointInRects(rectsB, cx, cy)) area += cellArea(gridA, i, j);
    }
  }
  return area;
}

export const m2 = (mm2) => Math.round(mm2 / 10000) / 100;
