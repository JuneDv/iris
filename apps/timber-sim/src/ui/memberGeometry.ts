/**
 * 부재 3D 형상 — 직육면체와 **재단된** 부재
 *
 * 재단이 없는 부재는 단위 정육면체를 단면·길이로 늘려 쓴다 (인스턴스 하나당
 * 행렬 하나라 수천 본도 가볍다). 비스듬히 자르거나 따낸 부재는 윤곽을
 * 압출해 전용 형상을 만들고, 같은 윤곽끼리 묶어 다시 인스턴스로 그린다 —
 * 한쪽 경사면 서까래는 모두 같은 윤곽이라 형상 하나로 끝난다.
 *
 * 부재 지역좌표를 기하 좌표에 그대로 맞춘다.
 *   기하 X = faceNormal (두께 u)
 *   기하 Y = axis × faceNormal (춤 v)
 *   기하 Z = axis (길이 x)
 * `memberMatrix` 의 basis 와 같은 순서다. (fn × third = axis 이므로 오른손계다
 *  — 거울반사가 없어 삼각형 감김이 세계좌표에서도 그대로 보존된다.)
 */

import * as THREE from 'three';

import { SECTIONS } from '../core/lumber';
import type { Member } from '../core/model/types';
import {
  ccw,
  extrudeWidth,
  memberEdges,
  memberProfile,
  tidyPoly,
  triangulate,
} from '../core/framing/profile';

/** mm → scene 단위 (1 scene unit = 1 m) */
export const S = 0.001;

function basisOf(m: Member): THREE.Quaternion {
  const axis = new THREE.Vector3(m.axis.x, m.axis.y, m.axis.z).normalize();
  const fn = new THREE.Vector3(m.faceNormal.x, m.faceNormal.y, m.faceNormal.z).normalize();
  const third = new THREE.Vector3().crossVectors(axis, fn).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(fn, third, axis),
  );
}

/** 단위 정육면체를 단면·길이로 늘리는 행렬 — 재단 없는 부재용 */
export function memberMatrix(m: Member): THREE.Matrix4 {
  const axis = new THREE.Vector3(m.axis.x, m.axis.y, m.axis.z).normalize();
  const sec = SECTIONS[m.section]!;
  const pos = new THREE.Vector3(
    (m.origin.x + axis.x * (m.length / 2)) * S,
    (m.origin.y + axis.y * (m.length / 2)) * S,
    (m.origin.z + axis.z * (m.length / 2)) * S,
  );
  return new THREE.Matrix4().compose(
    pos,
    basisOf(m),
    new THREE.Vector3(sec.b * S, sec.d * S, m.length * S),
  );
}

/** 윤곽 형상을 제자리에 놓는 행렬 — 형상이 이미 실치수라 늘리지 않는다 */
export function originMatrix(m: Member, grow = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(m.origin.x * S, m.origin.y * S, m.origin.z * S),
    basisOf(m),
    new THREE.Vector3(grow, grow, grow),
  );
}

const gPos = new THREE.Vector3();
const gQuat = new THREE.Quaternion();
const gScl = new THREE.Vector3();

/**
 * 강조용으로 부재를 아주 살짝 부풀린다.
 *
 * 비율로 키우면 긴 부재가 길이방향으로도 그만큼 늘어난다.
 * 8m 깔도리를 2.5% 키우면 양 끝이 100mm 씩 삐져나와, 벽에 커서만 올려도
 * 깔도리가 벽 밖으로 튀어나온 것처럼 보였다.
 * 그래서 비율이 아니라 **일정한 두께(mm)** 만 사방으로 더한다.
 */
export function grownMatrix(m: Member, padMm: number): THREE.Matrix4 {
  const mm = memberMatrix(m);
  if (padMm <= 0) return mm;
  mm.decompose(gPos, gQuat, gScl);
  const pad = padMm * S * 2; // 양쪽으로 더해지므로 2배
  gScl.set(
    gScl.x + Math.sign(gScl.x || 1) * pad,
    gScl.y + Math.sign(gScl.y || 1) * pad,
    gScl.z + Math.sign(gScl.z || 1) * pad,
  );
  return mm.compose(gPos, gQuat, gScl);
}

// ─────────────────────────────────────────────────────────────
// 윤곽 압출 형상
// ─────────────────────────────────────────────────────────────

/** 같은 형상으로 묶는 열쇠 — 같은 단면·같은 윤곽이면 형상을 함께 쓴다 */
export function profileKey(m: Member): string {
  const pr = m.profile;
  if (!pr) return '';
  const pts = pr.outline.map((q) => `${Math.round(q.x * 8)},${Math.round(q.y * 8)}`).join(' ');
  return `${m.section}|${pr.extrude}|${pts}`;
}

/**
 * 형상 보관함.
 *
 * 평면을 고칠 때마다 길이가 달라져 새 윤곽이 생기므로 무한정 쌓이게 두면
 * GPU 버퍼가 샌다. 오래된 것부터 버린다 (Map 은 넣은 순서를 지킨다).
 */
const CACHE_MAX = 160;
const cache = new Map<string, THREE.BufferGeometry>();

export function geometryFor(m: Member): THREE.BufferGeometry {
  const key = profileKey(m);
  const hit = cache.get(key);
  if (hit) {
    // 최근 쓴 것으로 올린다
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const geom = buildProfileGeometry(m);
  cache.set(key, geom);
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.get(oldest)?.dispose();
    cache.delete(oldest);
  }
  return geom;
}

function buildProfileGeometry(m: Member): THREE.BufferGeometry {
  const pr = memberProfile(m);
  const poly = tidyPoly(ccw(pr.outline));
  const half = extrudeWidth(m) / 2;
  const alongB = pr.extrude === 'B';
  /** 윤곽 좌표 (x 축방향, y 남은 단면축) + 압출 좌표 w → 기하 좌표 */
  const g = (x: number, y: number, w: number): THREE.Vector3 =>
    alongB
      ? new THREE.Vector3(w * S, y * S, x * S)
      : new THREE.Vector3(y * S, w * S, x * S);
  /** 윤곽 평면의 2D 방향 → 기하 방향 */
  const gDir = (dx: number, dy: number): THREE.Vector3 =>
    alongB ? new THREE.Vector3(0, dy, dx) : new THREE.Vector3(dy, 0, dx);

  const pos: number[] = [];
  const nrm = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  /**
   * 삼각형 하나 — 바깥을 가리키는 기준방향 `out` 과 어긋나면 감김을 뒤집는다.
   *
   * 감김 부호를 머리로 따지다 틀리면 면이 안쪽을 보고 부재가 뚫린 것처럼
   * 보인다. 기준방향과 견줘 그 자리에서 고치는 쪽이 확실하다.
   */
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, out: THREE.Vector3): void => {
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    nrm.crossVectors(ab, ac);
    const flip = nrm.dot(out) < 0;
    const p = flip ? [a, c, b] : [a, b, c];
    for (const v of p) pos.push(v.x, v.y, v.z);
  };

  // 양쪽 끝면 (윤곽을 삼각분할)
  const capOut = alongB ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  for (const t of triangulate(poly)) {
    for (const w of [half, -half]) {
      const out = w > 0 ? capOut : capOut.clone().negate();
      tri(g(t[0]!.x, t[0]!.y, w), g(t[1]!.x, t[1]!.y, w), g(t[2]!.x, t[2]!.y, w), out);
    }
  }

  // 측면 — 윤곽의 변마다 네모 하나
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // 반시계 윤곽에서 변 (dx, dy) 의 바깥 법선은 (dy, −dx)
    const out = gDir(dy, -dx).normalize();
    const a0 = g(a.x, a.y, -half);
    const a1 = g(a.x, a.y, half);
    const b0 = g(b.x, b.y, -half);
    const b1 = g(b.x, b.y, half);
    tri(a0, b0, b1, out);
    tri(a0, b1, a1, out);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

// ─────────────────────────────────────────────────────────────
// 부재 경계선
// ─────────────────────────────────────────────────────────────

/**
 * 보이는 부재 전부의 경계선을 선분 하나로 모은다.
 *
 * 자재끼리 맞닿으면 색만으로는 어디서 끊기는지 알 수 없다 — 깔도리 두 겹,
 * 모서리에 몰린 스터드, 장선과 테두리장선이 모두 한 덩어리로 보였다.
 * 부재마다 선 객체를 두면 수천 개가 되므로 한 덩어리로 합쳐 그린다
 * (직육면체 12 선, 버드마우스가 있는 서까래 21 선).
 */
export function edgeGeometry(members: Member[]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const m of members) {
    for (const [a, b] of memberEdges(m)) {
      pos.push(a.x * S, a.y * S, a.z * S, b.x * S, b.y * S, b.z * S);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.computeBoundingSphere();
  return geom;
}
