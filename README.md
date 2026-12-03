# 생기부 메이트 2026

담임·교과 교사를 위한 2026학년도 학교생활기록부 초안 작성 도우미 겸 금지어·오류 점검기입니다.

- 교과 세특 / 창체 특기사항(자율·자치, 동아리, 진로) / 행동특성 및 종합의견 초안 작성
- 금지어·오류 실시간 점검 (영역별 규칙, NEIS 바이트 계산)
- Claude AI: 초안 작성, 안전 다듬기, 바이트 맞춰 줄이기, 요청대로 고치기
- 내 북마크: 영역별 필터·검색·정렬, 내보내기/가져오기 (브라우저에만 저장)

점검 규칙과 안내 문구는 「2026 학교생활기록부 기재요령 전달 연수자료(2차)」와 「2026 하반기 학생부 학교 업무 담당자 연수」 자료를 기준으로 정리했습니다. 임원 재임기간 원클릭 날짜는 용강중 2026학년도 학사일정 기준이므로 다른 학교는 직접 입력을 사용하세요.

> AI가 만든 문구는 초안입니다. 반드시 교사가 관찰한 사실과 맞는지 확인하고 고쳐서 사용하세요. 학생 이름 등 개인정보는 입력하지 마세요.

## 구조

```
docs/                 정적 사이트 (GitHub Pages, Cloudflare Pages 공통)
  index.html          화면
  app.js              동작
  rules.js            점검 규칙·예시 문구·안내 자료 (기재요령이 바뀌면 이 파일만 수정)
  config.js           AI 서버 주소 설정
worker.js             Cloudflare Workers 진입점 (/api/ai 는 서버 함수로, 나머지는 docs/ 정적 파일)
functions/api/ai.js   Claude 서버 함수. API 키를 서버에서만 사용
server/guideline.js   Claude 에게 주는 기재요령 지침(시스템 프롬프트)
dev_server.py         로컬 화면 확인용 서버 (AI는 가짜 응답)
```

API 키는 브라우저에 절대 내려가지 않습니다. 브라우저는 `/api/ai` 로 정해진 작업(초안·다듬기·줄이기·고치기)만 요청하고, 서버 함수가 Claude 를 호출해 결과를 실시간으로 흘려보냅니다.

## 배포

### 1. GitHub Pages (점검기·북마크만, AI 없음)

`main` 브랜치의 `/docs` 폴더를 그대로 서비스합니다. AI 버튼은 "AI 연결 안 됨"으로 표시되고 나머지 기능은 모두 동작합니다.

### 2. Cloudflare Workers (AI 포함, 권장)

1. Cloudflare 대시보드 → Workers & Pages → Create application → From Git repository → **Continue with GitHub** → 이 저장소 선택
2. 설정 화면
   - Build command: `npm install`
   - Deploy command: `npx wrangler deploy` (기본값 그대로)
3. 배포 후 프로젝트의 Settings → Variables and Secrets 에 **Secret** 으로 추가
   - `ANTHROPIC_API_KEY` : Anthropic Console 에서 발급한 키
   - `ACCESS_CODES` : 선생님들께 알려 드릴 접속 코드 (쉼표로 여러 개 가능). 비워 두면 주소를 아는 누구나 AI를 쓸 수 있으니 꼭 설정하세요.
4. `https://<프로젝트명>.<계정>.workers.dev` 에서 AI까지 동작합니다.

GitHub Pages 주소에서도 AI를 쓰려면 `docs/config.js` 의 `apiBase` 에 workers.dev 주소를 넣으세요.

```js
window.SAENGGIBU_CONFIG = { apiBase: "https://<프로젝트명>.<계정>.workers.dev" };
```

### 환경 변수 (wrangler.toml 의 `[vars]`)

| 이름 | 기본값 | 설명 |
|---|---|---|
| `MODEL` | `claude-opus-5-5` | 사용할 Claude 모델 |
| `EFFORT` | `low` | 생각 깊이. 짧은 글쓰기라 낮게 두어 응답이 빠릅니다 |
| `RATE_PER_CLIENT` | `12` | 브라우저 1대당 분당 요청 수 |
| `RATE_PER_IP` | `240` | IP 1개당 분당 요청 수 (학교는 IP 하나를 함께 쓰므로 넉넉히) |
| `ALLOWED_ORIGINS` | GitHub Pages 주소 | 다른 주소에서 AI 서버를 부를 수 있게 허용할 출처 |

## 50명이 동시에 쓸 때

- 화면은 정적 파일이라 접속자 수의 영향을 받지 않습니다.
- AI 서버 함수는 요청마다 따로 실행되는 서버리스라 동시 요청을 그대로 받습니다.
- 실제 한도는 **Anthropic 계정의 분당 요청·토큰 한도**입니다. Console → Limits 에서 등급을 확인하세요. 신규 계정의 가장 낮은 등급은 50명이 한꺼번에 누르기에 부족할 수 있으니, 연수 전에 크레딧을 충전해 등급을 올려 두는 것이 안전합니다.
- 한도에 걸리면 서버(SDK)와 브라우저가 각각 잠시 기다렸다가 자동으로 다시 시도하고, 그래도 안 되면 "잠시 후 다시 시도" 안내가 나옵니다.
- 한 브라우저에서는 AI 작업을 한 번에 하나만 실행하며 취소할 수 있습니다.
- 비용 관리를 위해 Console 에서 월 사용 한도(Spend limit)를 설정하세요.

## 로컬에서 화면 확인

```
python dev_server.py
```

http://localhost:8791 에서 열립니다. AI는 가짜(목업) 응답입니다. 실제 Claude 호출까지 확인하려면 Node 를 설치한 뒤 `npm install` → `.dev.vars` 파일에 `ANTHROPIC_API_KEY=...` 를 적고 `npx wrangler dev` 를 실행합니다. (`.dev.vars` 는 커밋되지 않습니다.)
