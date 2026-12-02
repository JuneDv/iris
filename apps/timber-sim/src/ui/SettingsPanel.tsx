import { WALL, FLOOR, ROOF } from '../core/kds/code-data';
import type { CornerDetail, TeeDetail } from '../core/kds/code-data';
import type { Grade, SectionId, SpeciesGroup } from '../core/lumber';
import { SPECIES_DESIGN_VALUES } from '../core/lumber';
import type { JoistDirection, RoofKind } from '../core/model/types';
import { Check, Field, Num, Select } from './Controls';
import { useApp, type ColorMode } from './store';
import { DETAIL_GROUPS, DETAIL_LABEL } from './theme';

const SECTION_OPTS: { value: SectionId; label: string }[] = [
  { value: '2x4', label: '2×4 (38×89)' },
  { value: '2x6', label: '2×6 (38×140)' },
  { value: '2x8', label: '2×8 (38×184)' },
  { value: '2x10', label: '2×10 (38×235)' },
  { value: '2x12', label: '2×12 (38×286)' },
];

const CORNER_OPTS: { value: CornerDetail; label: string }[] = [
  { value: 'CALIFORNIA', label: '캘리포니아 코너 (단열 연속성 우수)' },
  { value: 'THREE_STUD', label: '3-스터드 코너 (전통 상세)' },
  { value: 'TWO_STUD_CLIP', label: '2-스터드 + 석고보드 클립' },
  { value: 'TWO_STUD_BLOCKING', label: '2-스터드 + 블록킹 (표준상세 D830.08 ③)' },
  { value: 'BUILT_UP_POST', label: '3겹 조립 기둥 (사내 모듈러 표준)' },
];

const TEE_OPTS: { value: TeeDetail; label: string }[] = [
  { value: 'LADDER_BLOCKING', label: '래더 블로킹 (가로 블록)' },
  { value: 'DOUBLE_STUD', label: '이중 스터드' },
  { value: 'NAILER', label: '백커 / 네일러 (표준상세 D712 · D731)' },
  { value: 'BUILT_UP_POST', label: '3겹 조립 기둥 (사내 모듈러 표준)' },
];

export function SettingsPanel(): JSX.Element {
  const {
    settings: s,
    patch,
    design,
    colorMode,
    setColorMode,
    highlight,
    setHighlight,
    visibleGroups,
    toggleGroup,
    visibleStoreys,
    toggleStorey,
    showJunctionLabels,
    setShowJunctionLabels,
  } = useApp();

  const spacingOpts = WALL.studSpacingOptions.value.map((v) => ({
    value: v,
    label: `${v} mm${v === 406 ? ' (16")' : v === 610 ? ' (24")' : ''}`,
  }));

  return (
    <div className="panel-body">
      <section>
        <h3>접합부 상세</h3>
        <p className="note">
          코너·교차부 상세를 바꾸면 3D 골조가 즉시 다시 생성됩니다. 어느 상세든 (1) 양방향
          수평하중 전달, (2) 마감재 못받이, (3) 전단벽 단부 압축·인장 전달이 성립해야 합니다.
        </p>
        <Field label="모서리(코너) 상세">
          <Select value={s.corner} options={CORNER_OPTS} onChange={(v) => patch({ corner: v })} />
        </Field>
        <Field label="T 교차 상세">
          <Select value={s.tee} options={TEE_OPTS} onChange={(v) => patch({ tee: v })} />
        </Field>
      </section>

      <section>
        <h3>건물 · 벽체</h3>
        <Field label="층수">
          <Num value={s.storeyCount} min={1} max={3} onChange={(v) => patch({ storeyCount: Math.round(v) })} suffix="층" />
        </Field>
        <Field label="벽 높이" hint={`스터드 1본 최대 ${WALL.maxStudHeight.value}mm`}>
          <Num value={s.wallHeight} step={10} min={2000} onChange={(v) => patch({ wallHeight: v })} suffix="mm" />
        </Field>
        <Field label="외벽 스터드 단면">
          <Select value={s.studSection} options={SECTION_OPTS.slice(0, 2)} onChange={(v) => patch({ studSection: v })} />
        </Field>
        <Field label="내벽 스터드 단면">
          <Select value={s.interiorStudSection} options={SECTION_OPTS.slice(0, 2)} onChange={(v) => patch({ interiorStudSection: v })} />
        </Field>
        <Field label="스터드 간격" hint={`최대 ${WALL.maxStudSpacing.value}mm`}>
          <Select value={s.studSpacing} options={spacingOpts} onChange={(v) => patch({ studSpacing: v })} />
        </Field>
      </section>

      <section>
        <h3>전단벽 덮개</h3>
        <Field label="구조용 목질판재 두께" hint="11mm 이상">
          <Num value={s.sheathingThickness} step={1} min={9} onChange={(v) => patch({ sheathingThickness: v })} suffix="mm" />
        </Field>
        <Field label="재료">
          <Select
            value={s.sheathingMaterial}
            options={[
              { value: 'PLYWOOD' as const, label: '구조용 합판' },
              { value: 'OSB' as const, label: '구조용 OSB' },
            ]}
            onChange={(v) => patch({ sheathingMaterial: v })}
          />
        </Field>
        <Field label="덮개 면">
          <Select
            value={s.sheathingSides}
            options={[
              { value: 'ONE' as const, label: '한쪽면' },
              { value: 'BOTH' as const, label: '양쪽면' },
            ]}
            onChange={(v) => patch({ sheathingSides: v })}
          />
        </Field>
        <Field label="가장자리 못간격" hint="좁으면 못간격계수 증가">
          <Select
            value={s.edgeNailSpacing}
            options={[150, 100, 75, 50].map((v) => ({ value: v, label: `${v} mm` }))}
            onChange={(v) => patch({ edgeNailSpacing: v })}
          />
        </Field>
        <Check checked={s.blocked} onChange={(v) => patch({ blocked: v })} label="판재 가장자리 중깃 보강" />
      </section>

      <section>
        <h3>바닥 골조</h3>
        <Check
          checked={s.includeFloor}
          onChange={(v) => patch({ includeFloor: v })}
          label="바닥 골조 생성"
        />
        <p className="note">
          바닥판은 아직 제대로 다듬지 않았습니다. 꺼두면 벽체 골조만 생성되고
          물량·BIM·도면에서도 빠집니다.
        </p>
        <Field label="장선 단면">
          <Select value={s.joistSection} options={SECTION_OPTS.slice(2)} onChange={(v) => patch({ joistSection: v })} />
        </Field>
        <Field label="장선 간격" hint={`최대 ${FLOOR.maxJoistSpacing.value}mm`}>
          <Select
            value={s.joistSpacing}
            options={FLOOR.joistSpacingOptions.value.map((v) => ({ value: v, label: `${v} mm` }))}
            onChange={(v) => patch({ joistSpacing: v })}
          />
        </Field>
        <Field label="장선 방향">
          <Select
            value={s.joistDirection}
            options={[
              { value: 'X' as JoistDirection, label: 'X 방향 (동서)' },
              { value: 'Y' as JoistDirection, label: 'Y 방향 (남북)' },
            ]}
            onChange={(v) => patch({ joistDirection: v })}
          />
        </Field>
      </section>

      <section>
        <h3>지붕 골조</h3>
        <Field label="형식">
          <Select
            value={s.roofKind}
            options={[
              { value: 'GABLE' as RoofKind, label: '맞배지붕' },
              { value: 'SHED' as RoofKind, label: '외쪽지붕' },
              { value: 'FLAT' as RoofKind, label: '평지붕' },
            ]}
            onChange={(v) => patch({ roofKind: v })}
          />
        </Field>
        <Field label="물매" hint={`${ROOF.minPitch.value} ~ ${ROOF.maxPitch.value}`}>
          <Num value={s.pitch} step={0.05} min={0} onChange={(v) => patch({ pitch: v })} />
        </Field>
        <Field label="서까래 단면">
          <Select value={s.rafterSection} options={SECTION_OPTS.slice(1)} onChange={(v) => patch({ rafterSection: v })} />
        </Field>
        <Field label="서까래 간격">
          <Select
            value={s.rafterSpacing}
            options={ROOF.rafterSpacingOptions.value.map((v) => ({ value: v, label: `${v} mm` }))}
            onChange={(v) => patch({ rafterSpacing: v })}
          />
        </Field>
        <Field label="처마 내밀기">
          <Num value={s.overhang} step={50} min={0} onChange={(v) => patch({ overhang: v })} suffix="mm" />
        </Field>
        <Field label="용마루 방향">
          <Select
            value={s.ridgeDirection}
            options={[
              { value: 'X' as JoistDirection, label: 'X 방향' },
              { value: 'Y' as JoistDirection, label: 'Y 방향' },
            ]}
            onChange={(v) => patch({ ridgeDirection: v })}
          />
        </Field>
      </section>

      <section>
        <h3>재료</h3>
        <Field label="수종군">
          <Select
            value={s.species}
            options={(Object.keys(SPECIES_DESIGN_VALUES) as SpeciesGroup[]).map((k) => ({
              value: k,
              label: SPECIES_DESIGN_VALUES[k].nameKo,
            }))}
            onChange={(v) => patch({ species: v })}
          />
        </Field>
        <Field label="등급">
          <Select
            value={s.grade}
            options={(Object.keys(SPECIES_DESIGN_VALUES[s.species].grades) as Grade[]).map((g) => ({
              value: g,
              label: g,
            }))}
            onChange={(v) => patch({ grade: v })}
          />
        </Field>
      </section>

      <section>
        <h3>하중 (예비검토)</h3>
        <p className="note">
          기준의 지형·노풍도·가스트 계수를 생략한 개략식입니다. 정식 하중산정으로 교체해야
          합니다.
        </p>
        <Field label="기본풍속">
          <Num value={s.loads.basicWindSpeed} step={1} min={10} onChange={(v) => patch({ loads: { ...s.loads, basicWindSpeed: v } })} suffix="m/s" />
        </Field>
        <Field label="지반가속도계수 S">
          <Num value={s.loads.seismicS} step={0.01} min={0} onChange={(v) => patch({ loads: { ...s.loads, seismicS: v } })} />
        </Field>
        <Field label="지반종류">
          <Select
            value={s.loads.siteClass}
            options={(['S1', 'S2', 'S3', 'S4', 'S5'] as const).map((v) => ({ value: v, label: v }))}
            onChange={(v) => patch({ loads: { ...s.loads, siteClass: v } })}
          />
        </Field>
        <Field label="바닥 활하중">
          <Num value={s.loads.floorLive} step={0.1} min={0} onChange={(v) => patch({ loads: { ...s.loads, floorLive: v } })} suffix="kN/m²" />
        </Field>
        <Field label="지붕 활하중(적설)">
          <Num value={s.loads.roofLive} step={0.1} min={0} onChange={(v) => patch({ loads: { ...s.loads, roofLive: v } })} suffix="kN/m²" />
        </Field>
      </section>

      <section>
        <h3>3D 표시</h3>
        <Field label="색상 모드" hint="동시 3색까지만 사용 (색각 구분 검증 기준)">
          <Select
            value={colorMode}
            options={[
              { value: 'PART' as ColorMode, label: '부위별 (벽체/바닥/지붕)' },
              { value: 'HIGHLIGHT' as ColorMode, label: '부재군 강조' },
              { value: 'MONO' as ColorMode, label: '단색' },
            ]}
            onChange={setColorMode}
          />
        </Field>
        {colorMode === 'HIGHLIGHT' && (
          <Field label="강조할 부재군">
            <Select
              value={highlight}
              options={DETAIL_GROUPS.map((g) => ({ value: g, label: DETAIL_LABEL[g] }))}
              onChange={setHighlight}
            />
          </Field>
        )}
        <div className="chips">
          {DETAIL_GROUPS.map((g) => (
            <Check
              key={g}
              checked={visibleGroups.includes(g)}
              onChange={() => toggleGroup(g)}
              label={DETAIL_LABEL[g]}
            />
          ))}
        </div>
        <Check
          checked={showJunctionLabels}
          onChange={setShowJunctionLabels}
          label="접합부 라벨 모두 표시 (끄면 선택한 것만)"
        />
        <div className="chips">
          {design.spec.storeys.map((st) => (
            <Check
              key={st.index}
              checked={visibleStoreys.includes(st.index)}
              onChange={() => toggleStorey(st.index)}
              label={st.name}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
