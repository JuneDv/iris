/**
 * 기준값 출처 추적 (Provenance tracking)
 *
 * 이 시뮬레이터가 쓰는 모든 기준 유래 수치는 Sourced<T> 로 감싸서
 * "어느 기준 어느 조항에서 왔는지"와 "원문으로 검증했는지"를 함께 들고 다닌다.
 *
 * 설계 결과물에 그대로 쓰기 전에 verification 을 반드시 확인해야 한다.
 * `code-verified` 가 아닌 값은 구조기술사 검토 없이 실무에 쓰면 안 된다.
 */

export type Verification =
  /** KDS/KS 원문(고시문·기준본문)을 직접 읽고 대조한 값 */
  | 'code-verified'
  /** 기준 원문을 인용한 2차 자료(검색 발췌, 해설서)에서 얻은 값. 원문 대조 미완료 */
  | 'secondary-source'
  /** 기준에 수치가 없거나 확인하지 못해, 통용되는 실무 관행값을 넣은 것 */
  | 'practice-default'
  /** 사용자가 프로젝트 설정에서 직접 입력한 값 */
  | 'user-input';

export interface Sourced<T> {
  value: T;
  /** 예: 'KDS 41 90 05 : 2019' */
  code: string;
  /** 예: '4.3.2 (3)' 또는 '표 4.3-1' */
  clause?: string;
  verification: Verification;
  /** 검증이 덜 된 이유, 주의사항, 원문 확인 지점 */
  note?: string;
}

export function sourced<T>(
  value: T,
  code: string,
  verification: Verification,
  opts: { clause?: string; note?: string } = {},
): Sourced<T> {
  return { value, code, verification, ...opts };
}

/** 값만 꺼낸다. 출처 표시가 필요 없는 계산 내부에서 사용. */
export function v<T>(s: Sourced<T>): T {
  return s.value;
}

/** 사람이 읽을 출처 문자열 */
export function cite(s: Sourced<unknown>): string {
  const clause = s.clause ? ` ${s.clause}` : '';
  return `${s.code}${clause}`;
}

const BADGE: Record<Verification, string> = {
  'code-verified': '원문검증',
  'secondary-source': '2차출처',
  'practice-default': '실무관행값',
  'user-input': '사용자입력',
};

export function verificationLabel(x: Verification): string {
  return BADGE[x];
}

/** 기준 미검증 값이 설계에 쓰였는지 집계할 때 사용 */
export function isCodeVerified(s: Sourced<unknown>): boolean {
  return s.verification === 'code-verified';
}
