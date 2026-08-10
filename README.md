# iris — 적대적 멀티모델 리뷰 (Adversarial multi-model review)

**Claude가 짠 코드를 Claude 혼자 검증하지 않게 만드는 Claude Code 플러그인.**

바이브코딩의 맹점은 코드를 쓴 모델이 그 코드를 검토한다는 것입니다. iris는 매 턴이 끝날 때마다
변경분을 **다른 프로바이더의 모델들**에게 보내 공격시키고, 그 지적조차 **또 다른 모델이 반박을
시도**하게 한 뒤, 살아남은 결함만 Claude에게 강제로 되돌려 고치게 합니다.

```
Claude가 코드 작성 → 턴 종료 (Stop hook)
        │
        ▼
┌─ 1단계: 공격 ────────────────────────────────┐
│ gemini-2.5-pro  (correctness 렌즈)  ┐        │
│ gemini-2.5-pro  (security 렌즈)     ├─ 병렬  │
│ claude-opus-5   (intent 렌즈)       ┘        │
└──────────────────┬───────────────────────────┘
                   ▼  유사 지적 클러스터링 (상호확증 기록)
┌─ 2단계: 교차심문 ────────────────────────────┐
│ 각 지적을 "제기하지 않은 다른 프로바이더"    │
│ 모델에게 넘겨 반박을 시도시킴                │
│  → confirmed / refuted / uncertain           │
└──────────────────┬───────────────────────────┘
                   ▼
  반박에 실패한 critical/high 지적만 차단(block)
  → Claude는 고치거나, 왜 틀린 지적인지 설명해야 턴을 끝낼 수 있음
```

## 설치

```bash
# 마켓플레이스로 추가
claude
/plugin marketplace add junedv/iris
/plugin install iris@iris-marketplace
```

API 키를 환경변수로 설정합니다 (iris는 키를 어디에도 저장하지 않습니다):

```bash
export GEMINI_API_KEY=...       # 또는 GOOGLE_API_KEY
export ANTHROPIC_API_KEY=...    # 게이트웨이 환경이면 IRIS_ANTHROPIC_BASE_URL로 실제 API를 지정
```

확인:

```bash
iris doctor --ping
```

## 사용

**자동** — 플러그인이 Stop 훅을 등록하므로, Claude가 코드를 바꾸고 턴을 끝낼 때마다 자동으로
리뷰가 돌고, 차단급 결함이 있으면 Claude가 되돌아가 고칩니다. 기본은 저비용 `fast` 프로파일.

**수동** — Claude Code 안에서:

```
/adversarial-review 로그인에 비밀번호 검증을 추가하는 작업이었음
```

**CLI** — 터미널/CI 어디서든:

```bash
iris review --task "무엇을 하려던 변경인지"     # 워킹트리 리뷰
iris review --base main --task "..."            # 브랜치/PR 리뷰 (main...HEAD)
iris review --staged --profile deep             # 스테이징만, 5-리뷰어 심층 모드
iris review --dry-run                           # 외부로 나갈 페이로드를 먼저 확인
iris review --format json                       # 기계가 읽을 전체 리포트
```

종료 코드: `0` 통과 · `1` 차단급 결함 · `2` 도구 오류 — CI 게이트로 그대로 사용 가능.

## 설계 원칙

- **독립성이 핵심.** 지적을 제기한 프로바이더가 그 지적을 심문하지 않습니다. 프로바이더가
  하나뿐이면 동작은 하되 "독립적이지 않음"을 리포트에 명시합니다.
- **반증 가능한 지적만.** 리뷰어는 구체적 실패 시나리오(입력 → 잘못된 동작)를 못 쓰면 지적으로
  인정받지 못합니다. 스타일 지적은 버려집니다.
- **검증 불가면 차단 (fail-closed).** 교차심문이 구조적으로 불가능했던 지적은 심각도만으로
  게이트합니다. 반박된(refuted) 지적만 통과합니다.
- **리뷰 실패가 세션을 깨지 않음.** 훅은 어떤 오류에서도 exit 0으로 경고만 남깁니다.
- **루프 방지.** 같은 diff는 세션당 1회만 리뷰, 같은 프롬프트는 최대 2회만 차단 후 사용자에게
  제어를 돌려줍니다.
- **비밀 보호.** `.env`·키 파일은 페이로드에서 제외되고, 새어 들어온 자격증명 형태 문자열은
  패턴 마스킹됩니다. `--dry-run`으로 언제든 전송 내용을 확인하세요.

## 설정

`iris init`이 `iris.config.json`을 생성합니다. 주요 항목:

```jsonc
{
  "reviewers": [
    { "id": "gemini-correctness", "provider": "gemini",    "model": "gemini-2.5-pro", "lens": "correctness" },
    { "id": "gemini-security",    "provider": "gemini",    "model": "gemini-2.5-pro", "lens": "security" },
    { "id": "claude-intent",      "provider": "anthropic", "model": "claude-opus-5",  "lens": "intent" }
  ],
  "crossExamine": { "enabled": true, "challengersPerFinding": 1 },
  "gate":  { "blockOn": ["critical", "high"], "requireVerdict": "confirmed" },
  "auto":  { "enabled": true, "profile": "fast", "maxBlocksPerPrompt": 2 }
}
```

- 렌즈: `correctness` `security` `intent` `tests` `operations` `performance` 또는 자유 문자열
- 프로파일: `fast`(훅 기본, 2 리뷰어) / `deep`(5 리뷰어, 지적당 2 챌린저) / 직접 정의
- 환경변수 오버라이드: `IRIS_AUTO_REVIEW=0` `IRIS_PROFILE=deep` `IRIS_BLOCK_ON=critical`
  `IRIS_CROSS_EXAMINE=0` `IRIS_TIMEOUT_MS` `IRIS_CONCURRENCY`
- 모델 id 확인: `iris models --provider gemini`

## 저장소 구조

```
.claude-plugin/   플러그인/마켓플레이스 매니페스트
hooks/            Stop 훅 등록 (자동 리뷰)
skills/           /adversarial-review, /iris-setup 스킬
bin/iris          CLI 엔트리포인트
src/              파이프라인 (의존성 0, Node 20+)
test/             node --test 스위트
```

## 개발

```bash
npm test          # = node --test test/*.test.mjs
```
