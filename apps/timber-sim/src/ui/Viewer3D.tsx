import { useEffect, useMemo, useRef, useState } from 'react';
import {
  nodePt,
  pushWall,
  sameSketch,
  snapAlongAxis,
  snapAnchorsCached,
  pinnedBlock,
  pinnedDisturbed,
  wallSnapPoints,
  wallThicknessOf,
  type Sketch,
} from '../core/sketch/sketch';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';

import { SECTIONS } from '../core/lumber';
import { JUNCTION_LABEL, MEMBER_LABEL, type Junction, type Member } from '../core/model/types';
import { useApp } from './store';
import type { Fixture } from '../core/framing/fixtures';
import { cutAngles, hasNotch } from '../core/framing/profile';
import {
  PART_LABEL,
  PART_SLOT,
  detailGroupOf,
  palette,
  partGroupOf,
  type Palette,
  type PartGroup,
} from './theme';

import {
  edgeGeometry,
  geometryFor,
  grownMatrix,
  memberMatrix,
  originMatrix,
  profileKey,
  S,
} from './memberGeometry';

/**
 * 3D 에서 스냅이 걸리는 거리 (mm).
 *
 * 평면은 화면 배율로 환산하지만 3D 는 원근이 섞여 그럴 수 없다.
 * 벽 두께 한 겹쯤이면 손에 걸리는 느낌이 적당하다.
 */
const SNAP_TOL_3D = 150;

/** 3D 에 띄우는 스냅 자리 이름 */
const SNAP_LABEL_3D: Record<string, string> = {
  VERTEX: '꼭지점',
  MID: '중간점',
  CROSS: '교차점',
  ALIGN_X: '세로 정렬',
  ALIGN_Y: '가로 정렬',
};

const CORNER_DETAIL_LABEL: Record<string, string> = {
  THREE_STUD: '3-스터드 코너',
  CALIFORNIA: '캘리포니아 코너',
  TWO_STUD_CLIP: '2-스터드 + 클립',
  TWO_STUD_BLOCKING: '2-스터드 + 블록킹',
  NAILER: '백커(네일러)',
  BUILT_UP_POST: '3겹 조립 기둥',
  DOUBLE_STUD: '이중 스터드',
  LADDER_BLOCKING: '래더 블로킹',
};

interface BucketProps {
  members: Member[];
  color: string;
  opacity: number;
  onPick: (id: string) => void;
  onDown?: (id: string, point: THREE.Vector3) => void;
  onHover?: (id: string | null) => void;
  /** 겹쳐 그릴 때 사방으로 더할 두께 mm — 깊이 다툼을 피한다 */
  grow?: number;
}

/**
 * 한 덩어리 — 같은 색·같은 옅기로 그리는 부재 묶음.
 *
 * 재단이 없는 부재는 단위 정육면체 하나로 전부 그린다. 비스듬히 자르거나
 * 따낸 부재는 윤곽이 같은 것끼리 다시 묶어 전용 형상으로 그린다 (한쪽
 * 경사면 서까래는 모두 같은 윤곽이라 형상 하나로 끝난다).
 */
function Bucket({ members, color, opacity, onPick, onDown, onHover, grow = 0 }: BucketProps): JSX.Element | null {
  const groups = useMemo(() => {
    const plain: Member[] = [];
    const cut = new Map<string, Member[]>();
    for (const m of members) {
      if (!m.profile) {
        plain.push(m);
        continue;
      }
      const k = profileKey(m);
      const list = cut.get(k);
      if (list) list.push(m);
      else cut.set(k, [m]);
    }
    return { plain, cut: [...cut.entries()] };
  }, [members]);

  if (members.length === 0) return null;

  return (
    <group>
      {groups.plain.length > 0 && (
        <MeshGroup
          members={groups.plain}
          matrixOf={(m) => grownMatrix(m, grow)}
          color={color}
          opacity={opacity}
          onPick={onPick}
          {...(onDown ? { onDown } : {})}
          {...(onHover ? { onHover } : {})}
        />
      )}
      {groups.cut.map(([key, list]) => (
        <MeshGroup
          key={key}
          members={list}
          geometry={geometryFor(list[0]!)}
          /* 재단 형상은 실치수라 늘릴 수 없다 — 강조는 아주 살짝 비율로 키운다 */
          matrixOf={(m) => originMatrix(m, grow > 0 ? 1 + grow / 400 : 1)}
          color={color}
          opacity={opacity}
          onPick={onPick}
          {...(onDown ? { onDown } : {})}
          {...(onHover ? { onHover } : {})}
        />
      ))}
    </group>
  );
}

interface MeshGroupProps {
  members: Member[];
  matrixOf: (m: Member) => THREE.Matrix4;
  /** 없으면 단위 정육면체를 쓴다 */
  geometry?: THREE.BufferGeometry;
  color: string;
  opacity: number;
  onPick: (id: string) => void;
  onDown?: (id: string, point: THREE.Vector3) => void;
  onHover?: (id: string | null) => void;
}

function MeshGroup({
  members,
  matrixOf,
  geometry,
  color,
  opacity,
  onPick,
  onDown,
  onHover,
}: MeshGroupProps): JSX.Element | null {
  const ref = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    members.forEach((m, i) => mesh.setMatrixAt(i, matrixOf(m)));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [members, matrixOf]);

  if (members.length === 0) return null;

  const handle = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation();
    const i = e.instanceId;
    if (i != null && members[i]) onPick(members[i]!.id);
  };

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, undefined, members.length]}
      onClick={handle}
      onPointerDown={(e) => {
        // 오른쪽·가운데 버튼은 화면이동·궤도회전이다. 왼쪽만 끌기를 시작한다.
        if ((e as unknown as { button?: number }).button !== 0) return;
        const i = e.instanceId;
        if (i != null && members[i] && onDown) {
          e.stopPropagation();
          onDown(members[i]!.id, e.point);
        }
      }}
      onPointerMove={(e) => {
        const i = e.instanceId;
        if (i != null && members[i] && onHover) onHover(members[i]!.id);
      }}
      onPointerOut={() => onHover?.(null)}
      castShadow
      receiveShadow
    >
      {!geometry && <boxGeometry args={[1, 1, 1]} />}
      <meshStandardMaterial
        color={color}
        transparent={opacity < 1}
        opacity={opacity}
        roughness={0.75}
        metalness={0}
        flatShading
        /* 경계선이 면과 깊이를 다투지 않게 면을 아주 조금 뒤로 민다.
           1 로는 비스듬히 볼 때 선이 면에 먹혀 군데군데 끊겼다. */
        polygonOffset
        polygonOffsetFactor={2}
        polygonOffsetUnits={2}
      />
    </instancedMesh>
  );
}

/**
 * 부재 경계선 — 자재끼리 맞닿아도 어디서 끊기는지 보이게 한다.
 *
 * 색만으로는 깔도리 두 겹, 모서리에 몰린 스터드, 장선과 테두리장선이 한
 * 덩어리로 보였다. 선 하나로 합쳐 그리므로 부재가 수천 본이어도 가볍다.
 */
function MemberEdges({ members, color }: { members: Member[]; color: string }): JSX.Element | null {
  const geom = useMemo(() => edgeGeometry(members), [members]);
  useEffect(() => () => geom.dispose(), [geom]);
  if (members.length === 0) return null;
  return (
    <lineSegments geometry={geom} renderOrder={2}>
      <lineBasicMaterial color={color} transparent opacity={0.85} />
    </lineSegments>
  );
}

function Selected({ member, color }: { member: Member; color: string }): JSX.Element {
  // 재단된 부재는 전용 형상을 제자리에(origin 기준) 놓고, 직육면체는 늘려 쓴다
  const mat = useMemo(
    () => (member.profile ? originMatrix(member, 1.04) : memberMatrix(member)),
    [member],
  );
  const pos = useMemo(() => new THREE.Vector3().setFromMatrixPosition(mat), [mat]);
  const quat = useMemo(() => new THREE.Quaternion().setFromRotationMatrix(mat), [mat]);
  const scl = useMemo(() => new THREE.Vector3().setFromMatrixScale(mat), [mat]);
  const geom = member.profile ? geometryFor(member) : undefined;
  /** 이름표는 부재 가운데에 — origin 은 끝이라 글자가 멀리 떨어진다 */
  const mid = useMemo(() => {
    const ax = new THREE.Vector3(member.axis.x, member.axis.y, member.axis.z).normalize();
    return new THREE.Vector3(
      (member.origin.x + ax.x * (member.length / 2)) * S,
      (member.origin.y + ax.y * (member.length / 2)) * S,
      (member.origin.z + ax.z * (member.length / 2)) * S,
    );
  }, [member]);
  const cuts = cutAngles(member);
  return (
    <group>
      <mesh
        position={pos}
        quaternion={quat}
        scale={member.profile ? scl : scl.clone().multiplyScalar(1.04)}
        {...(geom ? { geometry: geom } : {})}
      >
        {!geom && <boxGeometry args={[1, 1, 1]} />}
        <meshStandardMaterial color={color} roughness={0.4} />
      </mesh>
      <Html position={mid} center distanceFactor={14}>
        <div className="tag tag-selection">
          {MEMBER_LABEL[member.kind]} · {SECTIONS[member.section]!.nominal} ·{' '}
          {Math.round(member.length)}mm
          {cuts.length > 0 && ` · 재단 ${cuts.map((c) => `${c.deg}°`).join('/')}`}
          {hasNotch(member) && ' · 따냄'}
        </div>
      </Html>
    </group>
  );
}

function JunctionMarkers({
  junctions,
  storeyBase,
}: {
  junctions: Junction[];
  storeyBase: Map<number, number>;
}): JSX.Element {
  const { selection, select, theme, showJunctionLabels, showJunctions } = useApp();
  const selectedJunctionId = selection?.kind === 'JUNCTION' ? selection.id : null;
  const p = palette(theme);
  if (!showJunctions) return <group />;

  return (
    <group>
      {junctions.map((j) => {
        const z = (storeyBase.get(j.storey) ?? 0) + 1200;
        const active = selectedJunctionId === j.id;
        const detail = j.detail ? CORNER_DETAIL_LABEL[j.detail] ?? j.detail : null;
        return (
          <group key={j.id} position={[j.position.x * S, j.position.y * S, z * S]}>
            <mesh
              onClick={(e) => {
                e.stopPropagation();
                select(active ? null : { kind: 'JUNCTION', id: j.id });
              }}
            >
              <sphereGeometry args={[active ? 0.14 : 0.09, 16, 16]} />
              <meshStandardMaterial
                color={active ? p.selection : p.status.warning}
                roughness={0.4}
              />
            </mesh>
            {(active || showJunctionLabels) && (
              <Html position={[0, 0, 0.3]} center distanceFactor={18}>
                <div className={`tag ${active ? 'tag-selection' : ''}`}>
                  {JUNCTION_LABEL[j.kind]}
                  {detail ? ` · ${detail}` : ''}
                  {j.angleDeg !== undefined ? ` · ${j.angleDeg.toFixed(0)}°` : ''}
                </div>
              </Html>
            )}
          </group>
        );
      })}
    </group>
  );
}

type ViewKey = 'ISO' | 'TOP' | 'FRONT' | 'SIDE';

const VIEW_DIR: Record<ViewKey, [number, number, number]> = {
  ISO: [1, -1.15, 0.78],
  TOP: [0, -0.001, 1],
  FRONT: [0, -1, 0.16],
  SIDE: [1, 0, 0.16],
};

const VIEW_LABEL: Record<ViewKey, string> = {
  ISO: '등각',
  TOP: '평면',
  FRONT: '정면',
  SIDE: '측면',
};

interface Box {
  min: THREE.Vector3;
  max: THREE.Vector3;
}

/** 요청이 들어오면 카메라를 모델에 맞춰 옮긴다 */
function ViewController({
  request,
  box,
}: {
  request: { key: ViewKey; n: number } | null;
  box: Box | null;
}): null {
  const { camera, controls } = useThree();
  // 형상이 바뀔 때마다 시점이 따라 움직이면 조작 중에 화면이 튄다.
  // box 는 ref 로만 읽고, 시점은 '화면 맞춤' 같은 명시적 요청에만 다시 잡는다.
  const boxRef = useRef<Box | null>(box);
  boxRef.current = box;

  useEffect(() => {
    const box = boxRef.current;
    if (!request || !box) return;
    const center = new THREE.Vector3().addVectors(box.min, box.max).multiplyScalar(0.5);
    const size = new THREE.Vector3().subVectors(box.max, box.min);
    const radius = Math.max(size.length() / 2, 2);
    const dir = new THREE.Vector3(...VIEW_DIR[request.key]).normalize();
    // 세로·가로 화각 중 좁은 쪽에 맞춰야 모델이 화면 밖으로 나가지 않는다
    const cam = camera as THREE.PerspectiveCamera;
    const vFov = ((cam.fov ?? 45) * Math.PI) / 180;
    const aspect = cam.aspect || 1;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const d = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * 1.08;
    camera.position.copy(center.clone().addScaledVector(dir, d));
    camera.up.set(0, 0, 1);
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    const c = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    if (c && c.target) {
      c.target.copy(center);
      c.update();
    }
  }, [request, camera, controls]);

  return null;
}

/**
 * 고정해 둔 벽이 이웃을 따라 늘었으면 리본에 알린다.
 *
 * 평면 쪽과 같은 규칙이다 — 막지는 않는다. 막으면 외벽을 고정하는 순간
 * 거기 닿은 칸막이를 하나도 못 밀게 되어 고정이 쓸 수 없는 기능이 된다.
 */
function noticePinned(before: Sketch, after: Sketch): void {
  const hurt = pinnedDisturbed(before, after);
  if (hurt.length === 0) return;
  useApp
    .getState()
    .notify(
      hurt.length === 1
        ? `고정한 ${hurt[0]} 의 끝이 이웃을 따라 늘었습니다 — 고정은 그 벽을 직접 미는 것만 막습니다`
        : `고정한 벽 ${hurt.length}매의 끝이 이웃을 따라 늘었습니다`,
    );
}

export function Viewer3D(): JSX.Element {
  const {
    design,
    theme,
    colorMode,
    highlight,
    visibleGroups,
    visibleStoreys,
    selection,
    select,
    drillToMember,
    toggleGroup,
    showJunctions,
    setShowJunctions,
    showEdges,
    setShowEdges,
    tool,
    settings,
    setSketchLive,
    beginSketchEdit,
  } = useApp();
  const sketch = settings.sketch;
  const editable = settings.designMode === 'SKETCH';
  const drawing = settings.designMode === 'SKETCH' && tool !== 'SELECT';
  const grid = useApp((st) => st.sketchGrid);
  const p = palette(theme);
  const [request, setRequest] = useState<{ key: ViewKey; n: number } | null>({
    key: 'ISO',
    n: 0,
  });
  const [orbitWithLeft, setOrbitWithLeft] = useState(false);
  const seqRef = useRef(0);
  const setView = (key: ViewKey): void => {
    seqRef.current += 1;
    setRequest({ key, n: seqRef.current });
  };

  const visible = useMemo(
    () =>
      design.framing.members.filter(
        (m) =>
          visibleStoreys.includes(m.storey) &&
          visibleGroups.includes(detailGroupOf(m.kind)),
      ),
    [design, visibleGroups, visibleStoreys],
  );

  const buckets = useMemo(() => {
    if (colorMode === 'MONO') {
      return [{ key: 'all', members: visible, color: p.neutral, opacity: 1 }];
    }
    if (colorMode === 'HIGHLIGHT') {
      const on = visible.filter((m) => detailGroupOf(m.kind) === highlight);
      const off = visible.filter((m) => detailGroupOf(m.kind) !== highlight);
      return [
        { key: 'off', members: off, color: p.neutralDim, opacity: 0.4 },
        { key: 'on', members: on, color: p.series[0], opacity: 1 },
      ];
    }
    const groups: PartGroup[] = ['WALL', 'FLOOR', 'ROOF'];
    return groups.map((g) => ({
      key: g,
      members: visible.filter((m) => partGroupOf(m.kind) === g),
      color: p.series[PART_SLOT[g]],
      opacity: 1,
    }));
  }, [visible, colorMode, highlight, p]);

  /** 끌어서 시점을 움직인 뒤 손을 떼면 선택으로 보지 않는다 */
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);
  const [hoverWall, setHoverWall] = useState<string | null>(null);
  /** 3D 에서 벽을 법선 방향으로 미는 중 */
  // 개구부 때문에 커서만큼 못 밀었을 때
  const [pushBlocked, setPushBlocked] = useState(false);
  /** 3D 벽 밀기가 실제로 움직이기 시작했는가 — 되돌리기 칸을 그때 쌓는다 */
  const armedRef = useRef(false);
  /** 3D 밀기를 시작한 순간의 평면 — 아무것도 안 바뀌었으면 칸을 거둔다 */
  const baseRef = useRef<Sketch | null>(null);
  /** 3D 에서 지금 물린 스냅 자리 이름 */
  const [snapName, setSnapName] = useState<string | null>(null);
  const [wallDrag, setWallDrag] = useState<{
    wallId: string;
    nx: number;
    ny: number;
    start: number;
    z: number;
    base: Sketch;
  } | null>(null);

  /** 클릭 → 기본은 벽(요소) 선택, 부재 단위 선택을 켜면 그 부재 */
  const wallIdOf = (memberId: string): string | null => {
    const m = design.framing.members.find((x) => x.id === memberId);
    return m?.wallId ? m.wallId.replace(/_\d+F$/, '') : null;
  };

  /** 벽을 눌러 끌면 평면에서와 같이 법선 방향으로 밀린다 */
  /**
   * 3D 밀기 한 번을 마무리한다 — 끝나는 길이 둘(창 pointerup · 바닥 메시
   * onPointerUp)이라 한 곳으로 모은다.
   *
   * 아무것도 안 움직였으면 되돌리기 칸을 거둔다 (벽을 눌러 살펴보기만 했을 때
   * 헛칸이 남지 않도록). 움직였으면 고정한 벽이 따라 늘었는지 알린다.
   */
  const settlePush = (): void => {
    if (armedRef.current) {
      const st = useApp.getState();
      if (baseRef.current && sameSketch(st.settings.sketch, baseRef.current)) {
        st.cancelSketchEdit();
      } else if (baseRef.current) {
        noticePinned(baseRef.current, st.settings.sketch);
      }
    }
    armedRef.current = false;
    baseRef.current = null;
    useApp.getState().setHold(false);
  };

  const beginWallDrag = (memberId: string, point: THREE.Vector3): void => {
    if (drillToMember) return;
    const wallId = wallIdOf(memberId);
    if (!wallId) return;
    const edge = sketch.edges.find((x) => x.id === wallId);
    if (!edge) return;
    // 고정된 벽은 3D 에서도 밀리지 않는다 (평면과 같은 규칙).
    // 리본에 까닭을 띄운다 — 3D 만 띄워 두면 평면 상태줄이 안 보인다.
    const stuck = pinnedBlock(sketch, [wallId], '밀');
    if (stuck) {
      useApp.getState().notify(stuck);
      return;
    }
    const a = sketch.nodes.find((n) => n.id === edge.a);
    const b = sketch.nodes.find((n) => n.id === edge.b);
    if (!a || !b) return;
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / L;
    const ny = (b.x - a.x) / L;
    const px = point.x / S;
    const py = point.y / S;
    const end = (): void => {
      settlePush();
      setWallDrag(null);
      setPushBlocked(false);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    // 되돌리기 칸은 **실제로 움직였을 때** 쌓는다. 누르자마자 쌓으면
    // 벽을 클릭해 살펴보기만 해도 칸이 늘고 '다시'가 지워진다. (평면과 같게)
    armedRef.current = false;
    setWallDrag({
      wallId,
      nx,
      ny,
      start: px * nx + py * ny,
      z: point.z,
      base: sketch,
    });
    select({ kind: 'WALL', id: wallId });
  };

  const pick = (id: string): void => {
    if (draggedRef.current) return;
    const m = design.framing.members.find((x) => x.id === id);
    if (!m) return;
    if (drillToMember || !m.wallId) {
      select({ kind: 'MEMBER', id });
      return;
    }
    select({ kind: 'WALL', id: m.wallId.replace(/_\d+F$/, '') });
  };

  const selectedMemberId = selection?.kind === 'MEMBER' ? selection.id : null;
  const selectedWallId = selection?.kind === 'WALL' ? selection.id : null;

  const selected = useMemo(
    () => design.framing.members.find((m) => m.id === selectedMemberId) ?? null,
    [design, selectedMemberId],
  );

  /** 벽을 고르면 그 벽의 부재를 통째로 강조한다 */
  const wallMembers = useMemo(() => {
    if (!selectedWallId) return [];
    return visible.filter((m) => m.wallId && m.wallId.replace(/_\d+F$/, '') === selectedWallId);
  }, [visible, selectedWallId]);

  const fixtures = useMemo(
    () => design.framing.fixtures.filter((f) => visibleStoreys.includes(f.storey)),
    [design, visibleStoreys],
  );

  const storeyBase = useMemo(
    () => new Map(design.spec.storeys.map((s) => [s.index, s.elevation])),
    [design],
  );

  const junctions = useMemo(
    () => design.framing.junctions.filter((j) => visibleStoreys.includes(j.storey)),
    [design, visibleStoreys],
  );

  const box = useMemo<Box | null>(() => {
    if (visible.length === 0) return null;
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of visible) {
      for (const q of [
        m.origin,
        {
          x: m.origin.x + m.axis.x * m.length,
          y: m.origin.y + m.axis.y * m.length,
          z: m.origin.z + m.axis.z * m.length,
        },
      ]) {
        min.x = Math.min(min.x, q.x * S);
        min.y = Math.min(min.y, q.y * S);
        min.z = Math.min(min.z, q.z * S);
        max.x = Math.max(max.x, q.x * S);
        max.y = Math.max(max.y, q.y * S);
        max.z = Math.max(max.z, q.z * S);
      }
    }
    return { min, max };
  }, [visible]);

  /**
   * 처음 모델이 들어왔을 때 한 번만 맞춘다.
   *
   * 전에는 경계상자가 바뀔 때마다 다시 맞춰서, 벽을 미는 내내 시점이
   * 끌려다녔다. 다시 맞추고 싶으면 '화면 맞춤' 을 누르면 된다.
   */
  const hasModel = !!box;
  const didFit = useRef(false);
  useEffect(() => {
    if (!hasModel || didFit.current) return;
    didFit.current = true;
    seqRef.current += 1;
    setRequest((r) => ({ key: r?.key ?? 'ISO', n: seqRef.current }));
  }, [hasModel]);

  // 시점 숫자키 — 1 등각 · 2 평면 · 3 정면 · 4 측면 · 0 화면 맞춤.
  // 레빗·아키캐드·스케치업 모두 시점을 손가락 하나로 바꾼다.
  //
  // 단, 평면과 3D 를 나란히 띄운 상태에서 평면 쪽에 숫자를 치고 있으면
  // (끌면서 치수 입력, 나누기 거리) 그 숫자를 3D 가 가로채선 안 된다.
  // 캐드 공통 규칙대로 "커서가 올라가 있는 화면"에만 먹는다.
  const paneRef = useRef<HTMLDivElement | null>(null);
  // 마지막으로 커서가 머문 화면이 3D 였나. 처음에는 3D 가 주인이라고 본다
  // (3D 만 띄운 상태에서 마우스를 흔들어야 숫자키가 먹는 일이 없도록).
  const hotRef = useRef(true);
  // 주인이 누구인지 눈에 보여야 한다. 숫자키가 안 먹는데 까닭이 안 보이면
  // 사람은 "고장" 으로 읽는다 — 시점 단추 쪽에 한 줄로 알려준다.
  const [hot, setHot] = useState(true);
  useEffect(() => {
    const onPtr = (ev: PointerEvent): void => {
      const pane = paneRef.current;
      if (!pane) return;
      const t = ev.target as HTMLElement | null;
      if (t && pane.contains(t)) {
        hotRef.current = true;
        setHot(true);
        return;
      }
      // 숫자키를 실제로 받는 화면(스케치 평면 — 끌면서 치수 입력, 나누기 거리)
      // 으로 넘어갔을 때만 주인이 바뀐다. 골조평면이나 3D 안의 안내 띠처럼
      // 숫자를 안 받는 곳에 커서를 올렸다고 시점 숫자키가 죽으면, 받아 줄 데도
      // 없는 숫자가 허공으로 사라져 사람은 "고장" 으로 읽는다.
      if (t?.closest?.('[data-numkeys="1"]')) {
        hotRef.current = false;
        setHot(false);
      }
    };
    window.addEventListener('pointermove', onPtr, true);
    window.addEventListener('pointerdown', onPtr, true);
    return () => {
      window.removeEventListener('pointermove', onPtr, true);
      window.removeEventListener('pointerdown', onPtr, true);
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (useApp.getState().busy) return; // 평면에서 숫자를 치는 중이다
      const pane = paneRef.current;
      const focused = !!pane && !!document.activeElement && pane.contains(document.activeElement);
      if (!hotRef.current && !focused) return;
      const map: Record<string, ViewKey> = { '1': 'ISO', '2': 'TOP', '3': 'FRONT', '4': 'SIDE' };
      const key = map[e.key];
      if (key) {
        e.preventDefault();
        seqRef.current += 1;
        setRequest({ key, n: seqRef.current });
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        seqRef.current += 1;
        setRequest((r) => ({ key: r?.key ?? 'ISO', n: seqRef.current }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const roofOn = visibleGroups.includes('ROOF');

  const hoverMembers = useMemo(() => {
    if (!hoverWall || hoverWall === selectedWallId) return [];
    return visible.filter((m) => m.wallId && m.wallId.replace(/_\d+F$/, '') === hoverWall);
  }, [visible, hoverWall, selectedWallId]);

  return (
    <div
      className="viewer"
      ref={paneRef}
    >
      <Canvas
        camera={{ position: [14, -16, 11], up: [0, 0, 1], fov: 42, far: 800 }}
        onPointerMissed={() => {
          if (!draggedRef.current) select(null);
        }}
        onPointerDown={(e) => {
          downRef.current = { x: e.clientX, y: e.clientY };
          draggedRef.current = false;
        }}
        onPointerMove={(e) => {
          const d = downRef.current;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) draggedRef.current = true;
        }}
        onPointerUp={() => {
          downRef.current = null;
          // 클릭 처리가 끝난 뒤에 되돌린다
          window.setTimeout(() => {
            draggedRef.current = false;
          }, 0);
        }}
        dpr={[1, 2]}
        shadows
      >
        <color attach="background" args={[p.surface2]} />
        <hemisphereLight args={[0xffffff, 0x8a8578, 0.55]} />
        <ambientLight intensity={0.35} />
        <directionalLight
          position={[16, -20, 26]}
          intensity={1.15}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-left={-30}
          shadow-camera-right={30}
          shadow-camera-top={30}
          shadow-camera-bottom={-30}
          shadow-camera-near={1}
          shadow-camera-far={120}
          shadow-bias={-0.0008}
        />
        <directionalLight position={[-18, 14, 10]} intensity={0.32} />

        {/* 그림자 받을 바닥 */}
        <mesh position={[4, 3, -0.01]} receiveShadow>
          <planeGeometry args={[80, 80]} />
          <shadowMaterial opacity={0.17} />
        </mesh>

        <gridHelper
          args={[40, 40, p.border, p.border]}
          rotation={[Math.PI / 2, 0, 0]}
          position={[4, 3, 0]}
        />

        {buckets.map((b) => (
          <Bucket
            key={`${b.key}-${b.members.length}`}
            members={b.members}
            color={b.color}
            opacity={b.opacity}
            onPick={pick}
            {...(editable && !drillToMember
              ? {
                  // 평면과 같게 — 이동 도구일 때만 끌어서 민다.
                  // 선택 도구에서는 클릭해도 고르기만 한다.
                  ...(tool === 'MOVE' ? { onDown: beginWallDrag } : {}),
                  onHover: (id: string | null) =>
                    setHoverWall(id ? wallIdOf(id) : null),
                }
              : {})}
          />
        ))}

        {showEdges && <MemberEdges members={visible} color={p.edge} />}

        {selected && <Selected member={selected} color={p.pick} />}

        {wallMembers.length > 0 && (
          <Bucket
            key={`sel-${selectedWallId}-${wallMembers.length}`}
            members={wallMembers}
            color={p.pick}
            opacity={1}
            grow={4}
            onPick={pick}
          />
        )}

        {/* 마우스를 올린 벽 — 레빗·아키캐드·스케치업의 프리하이라이트처럼
            **밝아져야** 한다. 회색(textSecondary)을 반투명으로 덧씌우니
            파란 벽이 칙칙해져 오히려 "비활성" 처럼 읽혔다.
            고른 것(진한 강조색)과는 옅기로 구분한다. */}
        {hoverMembers.length > 0 && (
          <Bucket
            key={`hov-${hoverWall}-${hoverMembers.length}`}
            members={hoverMembers}
            color={p.selection}
            opacity={0.45}
            grow={3}
            onPick={pick}
          />
        )}

        {wallDrag && (
          <mesh
            position={[0, 0, wallDrag.z]}
            onPointerMove={(e) => {
              if ((e as unknown as { buttons?: number }).buttons === 0) return;
              e.stopPropagation();
              const px = e.point.x / S;
              const py = e.point.y / S;
              const proj = px * wallDrag.nx + py * wallDrag.ny;
              let want = proj - wallDrag.start;
              // 손떨림으로 벽이 밀리지 않게, 격자 한 칸은 움직여야 끌기로 본다
              if (!armedRef.current) {
                if (Math.abs(want) < Math.max(grid, 20)) return;
                armedRef.current = true;
                baseRef.current = useApp.getState().settings.sketch;
                beginSketchEdit('3D 벽 밀기');
                // 끌는 중 Ctrl+Z 가 이 칸을 먹으면 이 밀기를 되돌릴 길이 없어진다.
                // 평면 끌기와 같은 자물쇠(hold)를 걸어 리본이 비켜 가게 한다.
                useApp.getState().setHold(true);
              }
              if (grid > 0) want = Math.round(want / grid) * grid;
              // 평면과 같은 객체 스냅 — 다른 벽의 경계상자 기준점에 물린다
              const eDrag = wallDrag.base.edges.find((x) => x.id === wallDrag.wallId);
              if (eDrag) {
                const thOf = (id: string): number => wallThicknessOf(wallDrag.base, id);
                const mv = wallSnapPoints(wallDrag.base, wallDrag.wallId, thOf(wallDrag.wallId));
                const anchors = snapAnchorsCached(
                  wallDrag.base,
                  new Set([eDrag.a, eDrag.b]),
                  thOf,
                );
                const r = snapAlongAxis(
                  mv,
                  anchors,
                  { x: wallDrag.nx, y: wallDrag.ny },
                  want,
                  SNAP_TOL_3D,
                  useApp.getState().snapKinds,
                );
                want = r.t;
                setSnapName(r.hits[0] ? (SNAP_LABEL_3D[r.hits[0].kind] ?? null) : null);
              }
              const next = pushWall(wallDrag.base, wallDrag.wallId, want, 0);
              setSketchLive(next);
              // 커서가 가자는 만큼 못 갔으면 개구부 한계에 걸린 것이다
              const e0 = wallDrag.base.edges.find((x) => x.id === wallDrag.wallId);
              const q0 = e0 ? nodePt(wallDrag.base, e0.a) : null;
              const q1 = e0 ? nodePt(next, e0.a) : null;
              const applied =
                q0 && q1
                  ? (q1.x - q0.x) * wallDrag.nx + (q1.y - q0.y) * wallDrag.ny
                  : 0;
              // want 은 객체 스냅까지 끝난 값이다 — 그걸 다시 격자로 반올림해
              // 비교하면, 벽 두께(140) 때문에 기준점이 격자에서 ±70 어긋나
              // 스냅이 걸릴 때마다 "막혔다" 는 거짓 경고가 떴다. 평면 쪽과
              // 같이 실제로 요청한 값(want)과 먹은 값(applied)을 견준다.
              setPushBlocked(Math.abs(want - applied) > 1);
            }}
            onPointerUp={() => {
              settlePush();
              setWallDrag(null);
              setPushBlocked(false);
              setSnapName(null);
            }}
          >
            {/* 끌기용 보이지 않는 바닥. 좁으면 커서가 벗어나는 순간 벽이 멈춘다 */}
            <planeGeometry args={[4000, 4000]} />
            <meshBasicMaterial visible={false} side={THREE.DoubleSide} />
          </mesh>
        )}

        <Fixtures items={fixtures} palette={p} />

        <JunctionMarkers junctions={junctions} storeyBase={storeyBase} />

        <ViewController request={request} box={box} />
        {/*
          마우스 역할을 나눈다 (스케치업과 같게).
            왼쪽  = 고르기만. 시점을 돌리지 않는다.
            가운데 = 궤도 회전
            오른쪽 = 화면 이동
          왼쪽이 회전까지 맡으면 살짝 끌 때마다 선택이 틀어진다.
          가운데 버튼이 없는 환경을 위해 '궤도' 단추로 왼쪽에 회전을 넘길 수 있다.
        */}
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.12}
          enabled={!wallDrag}
          mouseButtons={{
            LEFT: orbitWithLeft ? THREE.MOUSE.ROTATE : undefined,
            MIDDLE: THREE.MOUSE.ROTATE,
            RIGHT: THREE.MOUSE.PAN,
          }}
        />
      </Canvas>

      <div className="view-tools">
        <div className="seg">
          {(['ISO', 'TOP', 'FRONT', 'SIDE'] as ViewKey[]).map((v) => (
            <button
              key={v}
              type="button"
              className={request?.key === v ? 'on' : ''}
              onClick={() => setView(v)}
              title={`숫자키 ${{ ISO: 1, TOP: 2, FRONT: 3, SIDE: 4 }[v]}`}
            >
              {VIEW_LABEL[v]}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setView(request?.key ?? 'ISO')} title="숫자키 0">
          화면 맞춤
        </button>
        {!hot && (
          <span className="view-hint" title="커서가 있는 화면이 숫자키의 주인입니다 (캐드 공통)">
            숫자키 = 스케치 평면 몫 · 3D 를 클릭하면 돌아옴
          </span>
        )}
        <button
          type="button"
          className={roofOn ? '' : 'on'}
          onClick={() => toggleGroup('ROOF')}
        >
          {roofOn ? '지붕 숨기기' : '지붕 보이기'}
        </button>
        <button
          type="button"
          className={showEdges ? 'on' : ''}
          onClick={() => setShowEdges(!showEdges)}
          title="부재 경계선을 그립니다. 자재끼리 맞닿은 자리를 구분할 수 있습니다."
        >
          경계선
        </button>
        <button
          type="button"
          className={showJunctions ? 'on' : ''}
          onClick={() => setShowJunctions(!showJunctions)}
          title="코너·T교차 위치를 점으로 표시합니다"
        >
          접합부
        </button>
        <button
          type="button"
          className={orbitWithLeft ? 'on' : ''}
          onClick={() => setOrbitWithLeft(!orbitWithLeft)}
          title="가운데 버튼이 없는 마우스·트랙패드용. 켜면 왼쪽 끌기로 시점을 돌립니다."
        >
          궤도
        </button>
      </div>

      {snapName && !pushBlocked && (
        <div className="view-note snap">
          <strong>{snapName}</strong>에 물렸습니다
        </div>
      )}

      {pushBlocked && (
        <div className="view-note">
          <strong>개구부</strong>가 들어갈 자리가 없습니다 — 여기까지만 줄어듭니다
        </div>
      )}

      {drawing && tool !== 'MOVE' && !pushBlocked && (
        <div className="view-note">
          여기서는 <strong>그릴 수 없습니다</strong> — 벽·문·창은 <strong>평면</strong>에
          그립니다. 3D 에서는 M(이동)으로 벽을 밀 수 있습니다.
        </div>
      )}

      <div className="nav-hint">
        {editable && !drillToMember
          ? tool === 'MOVE'
            ? '벽을 끌면 밀립니다 · '
            : '고르기만 합니다 (M 누르면 이동) · '
          : ''}
        가운데 끌기 회전 · 오른쪽 끌기 이동 · 휠 확대
        {orbitWithLeft ? ' · 왼쪽 끌기 회전(궤도 켬)' : ''}
      </div>

      <Legend />
    </div>
  );
}

function fixtureMatrix(f: Fixture): THREE.Matrix4 {
  const axis = new THREE.Vector3(f.axis.x, f.axis.y, f.axis.z).normalize();
  const fn = new THREE.Vector3(f.faceNormal.x, f.faceNormal.y, f.faceNormal.z).normalize();
  const third = new THREE.Vector3().crossVectors(axis, fn).normalize();
  const basis = new THREE.Matrix4().makeBasis(fn, third, axis);
  const q = new THREE.Quaternion().setFromRotationMatrix(basis);
  const pos = new THREE.Vector3(
    (f.origin.x + axis.x * (f.length / 2)) * S,
    (f.origin.y + axis.y * (f.length / 2)) * S,
    (f.origin.z + axis.z * (f.length / 2)) * S,
  );
  return new THREE.Matrix4().compose(pos, q, new THREE.Vector3(f.b * S, f.d * S, f.length * S));
}

/** 문틀·문짝·창틀·유리 */
function Fixtures({ items, palette: p }: { items: Fixture[]; palette: Palette }): JSX.Element {
  const groups = useMemo(() => {
    const frame = items.filter((f) => f.kind === 'DOOR_FRAME' || f.kind === 'WINDOW_FRAME');
    const leaf = items.filter((f) => f.kind === 'DOOR_LEAF');
    const glass = items.filter((f) => f.kind === 'WINDOW_GLASS');
    return { frame, leaf, glass };
  }, [items]);

  return (
    <group>
      <FixtureBucket items={groups.frame} color={p.neutral} opacity={1} />
      <FixtureBucket items={groups.leaf} color={p.neutralDim} opacity={1} />
      <FixtureBucket items={groups.glass} color={p.series[0]} opacity={0.28} />
    </group>
  );
}

function FixtureBucket({
  items,
  color,
  opacity,
}: {
  items: Fixture[];
  color: string;
  opacity: number;
}): JSX.Element | null {
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((f, i) => mesh.setMatrixAt(i, fixtureMatrix(f)));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items]);
  if (items.length === 0) return null;
  return (
    <instancedMesh
      key={items.length}
      ref={ref}
      args={[undefined, undefined, items.length]}
      castShadow={opacity >= 1}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        color={color}
        transparent={opacity < 1}
        opacity={opacity}
        roughness={opacity < 1 ? 0.1 : 0.6}
        metalness={0}
      />
    </instancedMesh>
  );
}

function Legend(): JSX.Element {
  const { colorMode, highlight, theme } = useApp();
  const p = palette(theme);
  const items =
    colorMode === 'MONO'
      ? [{ color: p.neutral, label: '전체 골조' }]
      : colorMode === 'HIGHLIGHT'
        ? [
            { color: p.series[0], label: `강조: ${labelOfGroup(highlight)}` },
            { color: p.neutralDim, label: '기타 골조' },
          ]
        : (['WALL', 'FLOOR', 'ROOF'] as PartGroup[]).map((g) => ({
            color: p.series[PART_SLOT[g]],
            label: PART_LABEL[g],
          }));

  return (
    <div className="legend">
      {items.map((i) => (
        <span className="legend-item" key={i.label}>
          <span className="swatch" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
      <span className="legend-item">
        <span className="swatch" style={{ background: p.neutral }} />
        창호
      </span>

    </div>
  );
}

function labelOfGroup(g: string): string {
  const map: Record<string, string> = {
    STUDS: '스터드',
    PLATES: '깔도리',
    OPENING: '개구부 골조',
    JUNCTION: '접합부 상세',
    FLOOR: '바닥 골조',
    ROOF: '지붕 골조',
  };
  return map[g] ?? g;
}
