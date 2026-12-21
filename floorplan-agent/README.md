# 평면 설계 에이전트 프로토타입 (경량목구조 단독주택)

대지 조건과 요구사항을 주면 에이전트가 평면을 설계해 낼 수 있는지 확인하기 위한 실험용 프로토타입이다.

- 입력: 대지, 외부에서 받은 법규 검토 결과, 건축주 요구사항을 담은 `brief.json`
- 과정: 모델이 평면을 JSON으로 제출하면 코드가 검토해 돌려주고, 모델이 고쳐서 다시 제출한다
- 출력: 최종 평면 JSON, SVG 도면, 검토 결과, 설계 설명

법규 계산은 하지 않는다. 건축 가능 영역, 허용 면적, 층수, 주차 대수는 외부 검토 결과를 `brief.constraints`에 옮겨 적으면 그 값만 대조한다.

## 실행

```bash
npm install
```

평면 검토와 도면 출력은 API 없이 동작한다.

```bash
node bin/plan check examples/reference-plan.json --brief examples/brief.json
```

```bash
node bin/plan render examples/reference-plan.json --brief examples/brief.json -o plan.svg
```

에이전트 설계는 Claude API 인증이 필요하다. `ant auth login`으로 로그인하거나 `ANTHROPIC_API_KEY`를 설정한다.

```bash
node bin/plan design --brief examples/brief.json --out runs/first
```

결과 폴더에는 제출한 안마다 `P1.json`, `P1.svg`, `P1.review.json`이 남고, 확정되면 `final.json`, `final.svg`, `summary.md`가 생긴다. `events.jsonl`에는 턴별 도구 호출과 토큰 사용량이 기록된다.

기본 모델은 `claude-opus-5-5`이고 `--model`로 바꿀 수 있다. 모델이 요청을 거절하면 서버가 다른 모델로 다시 시도하는 설정(`fallbacks: "default"`)을 켜 두었다. 실행할 때마다 API 요금이 든다.

## 입력 형식

`examples/brief.json`을 복사해 고쳐 쓴다.

| 항목 | 내용 |
|---|---|
| `site` | 대지 폭과 깊이(mm), 변마다 도로인지 인접 대지인지. 원점은 남서쪽 모서리, +x 동쪽, +y 정북 |
| `constraints` | 외부 법규 검토 결과. 건축 가능 영역(사각형 또는 사각형 배열), 건축면적과 연면적 상한, 층수, 처마 높이, 주차 대수 |
| `program` | 실 종류별 개수와 최소 면적, 층 지정(`on_level`), 목표 연면적 범위 |
| `preferences` | 건축주 선호를 적은 문장. 모델이 그대로 읽는다 |

평면 형식과 설계 지침은 `node bin/plan guide`로 볼 수 있다. 에이전트가 받는 지침과 같은 내용이다.

## 검토 항목

| 구분 | 내용 | 수준 |
|---|---|---|
| 도면 성립 | 실 겹침, 끊긴 평면, 대지 이탈, 외벽이 아닌 면의 개구부, 맞닿지 않은 연결, 출입구에서 갈 수 없는 실 | 오류 (등록 거부) |
| 외부 제약 | 건축 가능 영역, 건축면적, 연면적, 층수, 처마 높이, 주차 | 필수 |
| 요구사항 | 실 개수와 최소 면적, 층 지정, 목표 연면적 | 필수 |
| 경량목구조 | 장선과 트러스 스팬, 위아래 내력선 정렬, 개구부 폭, 외벽 벽체 비율, 층고 | 한계 초과는 필수, 표준 초과는 권고 |
| 실 | 창 없는 거실류, 좁은 실, 작은 계단, 침실을 지나는 동선 | 필수 또는 권고 |
| 품질 지표 | 남향 비율, 격자 정합, 외곽 꼭짓점 수, 물 쓰는 공간 집중과 상하 정렬, 동선 면적 비율 | 참고 수치 |

경량목구조 수치는 `standards/light-wood-frame.json`에 있다. **모두 임시 값이므로 회사 표준 상세와 스팬표 값으로 바꿔야 한다.**

## 프로토타입의 한계

- 대지는 정북에 맞춘 직사각형만 다룬다. 실제 지적 경계는 다각형이다.
- 실은 축에 나란한 직사각형이고 벽 두께를 무시한다.
- 지붕 형태, 계단 상세, 설비 배관, 단열, 구조 계산은 다루지 않는다.
- 장선 방향은 층마다 한 방향만 지정할 수 있다.
- 품질 지표는 평면의 좋고 나쁨을 일부만 잡는다. 최종 판단은 설계자가 도면을 보고 해야 한다.

## 구성

| 파일 | 역할 |
|---|---|
| `src/geometry.mjs` | 면적, 외곽선, 인접 관계 계산 |
| `src/validate.mjs` | 도면 성립 확인 |
| `src/structure.mjs` | 스팬과 내력선 정렬 계산 |
| `src/review.mjs` | 제약, 요구사항, 구조, 실, 품질 지표 검토 |
| `src/render.mjs` | SVG 도면 |
| `src/prompt.mjs` | 에이전트 지침과 도구 정의 |
| `src/agent.mjs` | 에이전트 루프 |
| `src/cli.mjs` | 명령줄 도구 |

```bash
npm test
```
