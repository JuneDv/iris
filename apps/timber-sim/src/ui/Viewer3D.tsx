import { useEffect, useMemo, useRef } from 'react';
import { Canvas, type ThreeEvent } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';

import { SECTIONS } from '../core/lumber';
import { JUNCTION_LABEL, MEMBER_LABEL, type Junction, type Member } from '../core/model/types';
import { useApp } from './store';
import {
  PART_LABEL,
  PART_SLOT,
  detailGroupOf,
  palette,
  partGroupOf,
  type PartGroup,
} from './theme';

/** mm → scene 단위 (1 scene unit = 1 m) */
const S = 0.001;

const CORNER_DETAIL_LABEL: Record<string, string> = {
  THREE_STUD: '3-스터드 코너',
  CALIFORNIA: '캘리포니아 코너',
  TWO_STUD_CLIP: '2-스터드 + 클립',
  DOUBLE_STUD: '이중 스터드',
  LADDER_BLOCKING: '래더 블로킹',
};

function memberMatrix(m: Member): THREE.Matrix4 {
  const axis = new THREE.Vector3(m.axis.x, m.axis.y, m.axis.z).normalize();
  const fn = new THREE.Vector3(m.faceNormal.x, m.faceNormal.y, m.faceNormal.z).normalize();
  const third = new THREE.Vector3().crossVectors(axis, fn).normalize();
  const basis = new THREE.Matrix4().makeBasis(fn, third, axis);
  const q = new THREE.Quaternion().setFromRotationMatrix(basis);
  const sec = SECTIONS[m.section]!;
  const pos = new THREE.Vector3(
    (m.origin.x + axis.x * (m.length / 2)) * S,
    (m.origin.y + axis.y * (m.length / 2)) * S,
    (m.origin.z + axis.z * (m.length / 2)) * S,
  );
  return new THREE.Matrix4().compose(
    pos,
    q,
    new THREE.Vector3(sec.b * S, sec.d * S, m.length * S),
  );
}

interface BucketProps {
  members: Member[];
  color: string;
  opacity: number;
  onPick: (id: string) => void;
}

function Bucket({ members, color, opacity, onPick }: BucketProps): JSX.Element | null {
  const ref = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    members.forEach((m, i) => mesh.setMatrixAt(i, memberMatrix(m)));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [members]);

  if (members.length === 0) return null;

  const handle = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation();
    const i = e.instanceId;
    if (i != null && members[i]) onPick(members[i]!.id);
  };

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, members.length]}
      onClick={handle}
      castShadow={false}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        color={color}
        transparent={opacity < 1}
        opacity={opacity}
        roughness={0.75}
        metalness={0}
        flatShading
      />
    </instancedMesh>
  );
}

function Selected({ member, color }: { member: Member; color: string }): JSX.Element {
  const mat = useMemo(() => memberMatrix(member), [member]);
  const pos = useMemo(() => new THREE.Vector3().setFromMatrixPosition(mat), [mat]);
  const quat = useMemo(() => new THREE.Quaternion().setFromRotationMatrix(mat), [mat]);
  const scl = useMemo(() => new THREE.Vector3().setFromMatrixScale(mat), [mat]);
  return (
    <group>
      <mesh position={pos} quaternion={quat} scale={scl.clone().multiplyScalar(1.04)}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={color} roughness={0.4} />
      </mesh>
      <Html position={pos} center distanceFactor={14}>
        <div className="tag tag-selection">
          {MEMBER_LABEL[member.kind]} · {SECTIONS[member.section]!.nominal} ·{' '}
          {Math.round(member.length)}mm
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
  const { selectedJunctionId, selectJunction, theme, showJunctionLabels } = useApp();
  const p = palette(theme);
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
                selectJunction(active ? null : j.id);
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

export function Viewer3D(): JSX.Element {
  const {
    design,
    theme,
    colorMode,
    highlight,
    visibleGroups,
    visibleStoreys,
    selectedMemberId,
    selectMember,
  } = useApp();
  const p = palette(theme);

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

  const selected = useMemo(
    () => design.framing.members.find((m) => m.id === selectedMemberId) ?? null,
    [design, selectedMemberId],
  );

  const storeyBase = useMemo(
    () => new Map(design.spec.storeys.map((s) => [s.index, s.elevation])),
    [design],
  );

  const junctions = useMemo(
    () => design.framing.junctions.filter((j) => visibleStoreys.includes(j.storey)),
    [design, visibleStoreys],
  );

  return (
    <div className="viewer">
      <Canvas
        camera={{ position: [14, -16, 11], up: [0, 0, 1], fov: 42, far: 500 }}
        onPointerMissed={() => selectMember(null)}
        dpr={[1, 2]}
      >
        <color attach="background" args={[p.surface2]} />
        <ambientLight intensity={0.7} />
        <directionalLight position={[10, -12, 20]} intensity={1.1} />
        <directionalLight position={[-14, 10, 8]} intensity={0.4} />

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
            onPick={selectMember}
          />
        ))}

        {selected && <Selected member={selected} color={p.selection} />}

        <JunctionMarkers junctions={junctions} storeyBase={storeyBase} />

        <OrbitControls target={[4, 3, 1.5]} makeDefault enableDamping dampingFactor={0.1} />
      </Canvas>

      <Legend />
    </div>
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
        <span className="swatch swatch-dot" style={{ background: p.status.warning }} />
        접합부 (클릭하면 상세 표시)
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
