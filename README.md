# GINIE

우리 학교 중고책방과 주간지 GINIE 위클리입니다. 학생은 학교 구글 계정으로 로그인해 책을 고르고, 동아리 계좌로 입금한 뒤 학교에서 받습니다.

- 화면: React, Vite
- 서버: Cloudflare Workers (무료 요금제로 동작)
- 로그인과 데이터: Firebase 로그인, Firestore
- 결제: 동아리 계좌입금. 관리자가 통장을 보고 직접 확인합니다

금액 계산, 책 예약, 주문 상태 변경은 모두 서버에서만 합니다. 비밀 값은 저장소가 아니라 GitHub 비밀키에만 둡니다.

## 처음 여는 순서

### 1. 비밀키 넣기

저장소의 **Settings → Secrets and variables → Actions → New repository secret**에서 하나씩 넣습니다.

| 이름 | 값을 얻는 곳 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare → Account API tokens → Create Token → 권한 목록의 **Workers** 줄에서 **Admin**만 체크 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare → Workers & Pages 화면의 Account ID |
| `FIREBASE_WEB_CONFIG` | Firebase 콘솔 → 프로젝트 설정 → 일반 → 내 앱의 `firebaseConfig`를 JSON으로 (아래 참고) |
| `FIREBASE_SERVICE_ACCOUNT` | Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성. 받은 파일의 내용 전체 |
| `ADMIN_EMAILS` | 관리자 학교 이메일. 여러 명이면 쉼표로 잇습니다 |

`FIREBASE_WEB_CONFIG`는 이름에도 큰따옴표를 붙인 JSON이어야 합니다.

```json
{"apiKey":"...","authDomain":"...","projectId":"...","storageBucket":"...","messagingSenderId":"...","appId":"..."}
```

### 2. 배포하기

Cloudflare를 처음 쓴다면 대시보드에서 **Workers & Pages**를 한 번 열어 `workers.dev` 주소를 정해 둡니다. 그다음 저장소의 **Actions → 배포 → Run workflow**를 누릅니다. 끝나면 실행 화면의 요약에 사이트 주소가 나옵니다. 이후로는 `main`에 올릴 때마다 검사를 거쳐 자동으로 배포됩니다.

### 3. 사이트 주소 등록하기

Firebase 콘솔 → Authentication → 설정 → **승인된 도메인**에 사이트 주소(`ginie.○○○.workers.dev`)를 추가합니다. 하지 않으면 로그인 창이 열리지 않습니다.

### 4. 보안 규칙 게시하기

> [!WARNING]
> 이전 GINIE 사이트와 같은 Firebase를 쓴다면, 이 규칙을 게시하는 순간 이전 사이트에서는 주문할 수 없습니다. 새 사이트로 옮길 때 하세요.

**Actions → Firestore 보안 규칙 게시 → Run workflow**에서 `게시`라고 적고 실행합니다. 권한 오류가 나면 [`firestore.rules`](firestore.rules)의 내용을 Firebase 콘솔 → Firestore → 규칙에 붙여 넣고 게시해도 됩니다.

게시하기 전에는 새 사이트에서 주문과 관리 기능이 제대로 동작하지 않고, 데이터도 보호되지 않습니다.

### 5. 선택 기능 켜기

아래 두 비밀키는 넣지 않아도 사이트가 돌아갑니다. 넣은 뒤에는 **배포**를 다시 실행합니다.

#### 디스코드 알림

새 예약, 입금, 환불 요청, 문의, 책 신청을 동아리 채널로 알려 주고, 매일 아침 8시에 오늘 할 일을 보냅니다. 이름, 학번, 계좌는 보내지 않습니다.

1. 디스코드 채널의 **채널 편집 → 연동 → 웹후크 → 새 웹후크**에서 **웹후크 URL 복사**를 누릅니다.
2. GitHub 비밀키 `DISCORD_WEBHOOK_URL`에 붙여 넣습니다.
3. 배포한 뒤 **동아리 관리 → 설정 → 시험 알림 보내기**를 누릅니다.

#### 책 정보 자동 입력

책을 올릴 때 ISBN으로 제목, 저자, 정가를 채웁니다. 전에 올린 같은 책이 있으면 키가 없어도 그 내용으로 채웁니다.

1. [카카오 개발자 사이트](https://developers.kakao.com)에서 앱을 만들고 **REST API 키**를 복사합니다.
2. GitHub 비밀키 `KAKAO_REST_KEY`에 붙여 넣습니다.

### 6. 관리 화면에서 마무리하기

관리자 이메일로 로그인하면 메뉴에 **동아리 관리**가 생깁니다. **설정**에서 입금 계좌, 수령 장소와 시간, 쉬는 날, 판매자 정보를 채웁니다. 계좌번호가 비어 있으면 주문을 받지 않습니다.

## 주문이 흘러가는 방식

1. 학생이 책과 받을 날짜를 고르면 책이 예약되고 입금할 계좌가 보입니다. 받는 날은 4일 뒤부터 고를 수 있습니다.
2. 학생이 수령 3일 전까지 입금하고 **입금했어요**를 누릅니다. 누르지 않은 채 마감이 지나면 예약이 자동으로 풀립니다.
3. 관리자가 통장을 보고 **입금 확인**을 누릅니다.
4. 정한 날에 **주문 → 수령 명단**을 열고, 책을 건네면서 **건넸어요**를 누릅니다. 같은 화면을 인쇄할 수도 있습니다.

- 입금이 확인된 학생은 수령 전날까지 받는 날을 직접 바꿀 수 있습니다.
- 입금한 학생이 수령 전날까지 취소하면 환불 계좌를 적습니다. 관리자가 돈을 보낸 뒤 **환불 완료**를 누르면 책이 다시 판매됩니다.
- 미입금·미수령 제한은 관리자가 버튼을 누를 때만 걸립니다. 첫 번째는 14일, 두 번째부터는 학기 말까지입니다.
- **정산** 탭은 달마다 입금, 환불, 책을 사들인 돈을 더하고 빼서 보여 주고, 엑셀에서 열리는 파일로 내려받습니다.
- 방학처럼 잠시 쉴 때는 관리 화면의 설정에서 **주문 받기**를 끕니다.

## 실수했을 때

- **입금 확인이나 수령 완료를 잘못 눌렀을 때**: 주문 아래의 **되돌리기**를 누릅니다. **처리 기록**에는 어느 관리자가 언제 눌렀는지 남습니다.
- **책이나 기사를 지웠을 때**: **설정 → 자료 백업**에서 받아 둔 파일로 되살립니다. 지금 있는 자료는 덮어쓰지 않습니다. 주문과 회원 정보는 개인정보라 파일에 넣지 않습니다. 한 달에 한 번, 그리고 책을 많이 올린 날에 받아 두세요.

## 공개 목록을 저장해 두는 이유

책, 배너, 위클리, 판매자 정보는 Cloudflare의 Durable Object 하나(`worker/catalog.ts`)가 모아서 나눠 줍니다. 방문자마다 Firestore를 읽으면 무료 한도인 하루 5만 건이 금방 차기 때문입니다. 관리 화면이나 주문으로 바뀐 내용은 바로 반영되고, Firebase 콘솔에서 직접 고친 내용은 최대 3시간 뒤에 보입니다.

사이트 주소를 바꾸면 [`wrangler.jsonc`](wrangler.jsonc)의 `SITE_URL`도 고칩니다. 알림과 링크 미리보기에 쓰는 주소입니다.

## 고치면서 개발하기

Node 22 이상, 보안 규칙과 주문 테스트에는 Java 25 이상이 필요합니다. 실제 Firebase에는 닿지 않습니다.

```bash
npm ci
cp .dev.vars.example .dev.vars
npx firebase-tools@16.0.1 emulators:start --project demo-ginie --only firestore,auth   # 다른 터미널에서
npm run dev                # http://localhost:8787

npm run typecheck
npm test                   # 날짜·정책·키 검사
npm run test:emulator      # 주문, 입금, 환불, 보안 규칙
```

| 폴더 | 내용 |
| --- | --- |
| `src/` | 화면 |
| `worker/` | 서버. 주문은 `worker/orders.ts` |
| `shared/` | 화면과 서버가 함께 쓰는 규칙(날짜, 금액, 제한) |
| `firestore.rules` | 누가 무엇을 읽고 쓸 수 있는지 |
| `src/content/` | 이용약관과 개인정보 처리방침 |
