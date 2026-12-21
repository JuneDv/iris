// 경량목구조 관점의 평면 점검: 장선과 트러스 스팬, 위아래 내력벽 정렬.
import { coverLength, mergeRanges, pointInRects, uniqSorted } from './geometry.mjs';

/**
 * 내력선 사이의 스팬 목록. dir이 "y"면 장선이 y방향으로 걸리고 가로 내력선(y 고정)이 받친다.
 * 위층이 덮은 구간은 바닥 장선(floor), 덮지 않은 구간은 지붕 트러스(roof)로 본다.
 */
export function spanGaps(level, upperRects) {
  const dir = level.source.span_dir;
  const alongY = dir === 'y';
  const start = (r) => (alongY ? r.y : r.x);
  const end = (r) => (alongY ? r.y + r.h : r.x + r.w);
  const crossStart = (r) => (alongY ? r.x : r.y);
  const crossEnd = (r) => (alongY ? r.x + r.w : r.y + r.h);
  const supports = level.bearing.filter((s) => !s.exterior && s.orient === (alongY ? 'H' : 'V'));

  const cuts = uniqSorted([
    ...level.rects.flatMap((r) => [crossStart(r), crossEnd(r)]),
    ...upperRects.flatMap((r) => [crossStart(r), crossEnd(r)]),
    ...supports.flatMap((s) => [s.from, s.to]),
  ]);
  const cutsAlong = uniqSorted(upperRects.flatMap((r) => [start(r), end(r)]));

  const gaps = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const c0 = cuts[i];
    const c1 = cuts[i + 1];
    const mid = (c0 + c1) / 2;
    const intervals = mergeRanges(level.rects.filter((r) => crossStart(r) <= c0 && crossEnd(r) >= c1).map((r) => [start(r), end(r)]));
    for (const [a, b] of intervals) {
      const points = uniqSorted([a, b, ...supports.filter((s) => s.from <= c0 && s.to >= c1 && s.at > a && s.at < b).map((s) => s.at)]);
      for (let k = 0; k + 1 < points.length; k++) {
        const g0 = points[k];
        const g1 = points[k + 1];
        // 스팬 일부라도 위층 아래에 있으면 바닥 장선으로 본다.
        const samples = uniqSorted([g0, g1, ...cutsAlong.filter((v) => v > g0 && v < g1)]);
        let floor = false;
        for (let s = 0; s + 1 < samples.length; s++) {
          const p = (samples[s] + samples[s + 1]) / 2;
          if (pointInRects(upperRects, alongY ? mid : p, alongY ? p : mid)) floor = true;
        }
        gaps.push({ kind: floor ? 'floor' : 'roof', length: g1 - g0, from: g0, to: g1, strip: [c0, c1], dir });
      }
    }
  }
  return gaps;
}

export function maxSpan(gaps, kind) {
  return gaps.filter((g) => g.kind === kind).reduce((best, g) => (!best || g.length > best.length ? g : best), null);
}

/** 위층 내력선(외벽과 내부 내력벽) 중 아래층 내력선이 받치지 않는 구간. */
export function unsupportedBearing(upper, lower, tolerance) {
  const out = [];
  for (const seg of upper.bearing) {
    const below = lower.bearing.filter((s) => s.orient === seg.orient && Math.abs(s.at - seg.at) <= tolerance).map((s) => [s.from, s.to]);
    const length = seg.to - seg.from;
    const unsupported = length - coverLength(below, seg.from, seg.to);
    if (unsupported > 0) out.push({ ...seg, length, unsupported });
  }
  return out;
}
