# DWG 표준상세를 읽는 방법

받은 상세도면 162장은 **AC1021 (AutoCAD 2007)** 형식이다. 이 형식은 섹션이
압축돼 있어 파일을 그냥 열어서는 글자 하나 못 읽는다.

## 쓴 방법

`libredwg` 를 WebAssembly 로 빌드해 둔 npm 패키지를 쓴다. C 툴체인을 깔거나
ODA File Converter 를 구할 필요가 없다.

```bash
npm install @mlightcad/libredwg-web
node docs/read-dwg.mjs
```

`read-dwg.mjs` 는 `../cad/*.dwg` 를 읽어 도면마다

- 엔티티 종류별 개수 (LINE, ARC, HATCH, TEXT, …)
- TEXT / MTEXT 의 문자열

을 뽑아 `details.json` 으로 떨군다. 치수선과 지시선에 붙은 글자가 그대로
나오므로, 단면 치수·못 규격·못 간격·인정번호 같은 수치를 전부 읽을 수 있다.

## 도면 그대로 보기

글자만이 아니라 **도면 자체**도 그려낼 수 있다. `docs/render-dwg.mjs` 가
LINE / ARC / CIRCLE / LWPOLYLINE / SPLINE / SOLID / HATCH / TEXT 를 읽어
SVG 로 옮긴다. 스플라인은 de Boor 로 표본화한다.

```bash
node docs/render-dwg.mjs <dwg폴더> <출력폴더>
```

162장 전부가 치수선·지시선·한글 주기까지 그대로 나온다.

## 안 되는 방법 (기록용)

- **섬네일 미리보기 추출** — DWG 안에 BMP 미리보기가 들어 있어 꺼낼 수는
  있지만 180×123 픽셀이라 글자를 못 읽는다. 도면의 생김새만 보인다.
- **`apt install libredwg-tools`** — 이 컨테이너의 저장소에 패키지가 없다.
- **소스 빌드** — 이 세션에서는 권한 때문에 막혔다.

## 읽어낸 결과를 어디에 넣었나

- 수치 → `src/core/kds/code-data.ts` 의 `DETAIL`. 출처를 `secondary-source`
  로 달고 `clause` 에 도면번호(D830.02 같은)를 남겨 역추적할 수 있게 했다.
- 도면 목록과 반영 현황 → `docs/standard-details.md`
