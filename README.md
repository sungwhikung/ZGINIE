# GINIE

우리 학교 중고책방과 주간지 GINIE 위클리입니다. 학생은 학교 구글 계정으로 로그인해 책을 고르고, 카드·간편결제나 계좌입금으로 사서 학교에서 받습니다.

- 화면: React, Vite
- 서버: Cloudflare Workers (무료 요금제로 동작)
- 로그인과 데이터: Firebase 로그인, Firestore
- 결제: 토스페이먼츠 결제위젯

금액 계산, 결제 승인, 환불, 책 예약은 모두 서버에서만 합니다. 비밀 값은 저장소가 아니라 GitHub 비밀키에만 둡니다.

## 처음 여는 순서

### 1. 비밀키 넣기

저장소의 **Settings → Secrets and variables → Actions → New repository secret**에서 하나씩 넣습니다.

| 이름 | 값을 얻는 곳 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → Create Token → **Edit Cloudflare Workers** 템플릿 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare → Workers & Pages 화면의 Account ID |
| `FIREBASE_WEB_CONFIG` | Firebase 콘솔 → 프로젝트 설정 → 일반 → 내 앱의 `firebaseConfig`를 JSON으로 (아래 참고) |
| `FIREBASE_SERVICE_ACCOUNT` | Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성. 받은 파일의 내용 전체 |
| `ADMIN_EMAILS` | 관리자 학교 이메일. 여러 명이면 쉼표로 잇습니다 |
| `TOSS_CLIENT_KEY` | 토스페이먼츠 개발자센터 → API 키 → **결제위젯 연동 키**의 클라이언트 키 (`test_gck_` 또는 `live_gck_`) |
| `TOSS_SECRET_KEY` | 같은 곳의 시크릿 키 (`test_gsk_` 또는 `live_gsk_`) |

`FIREBASE_WEB_CONFIG`는 이름에도 큰따옴표를 붙인 JSON이어야 합니다.

```json
{"apiKey":"...","authDomain":"...","projectId":"...","storageBucket":"...","messagingSenderId":"...","appId":"..."}
```

토스 키 두 개를 비워 두면 계좌입금만 열립니다.

### 2. 배포하기

Cloudflare를 처음 쓴다면 대시보드에서 **Workers & Pages**를 한 번 열어 `workers.dev` 주소를 정해 둡니다. 그다음 저장소의 **Actions → 배포 → Run workflow**를 누릅니다. 끝나면 실행 화면의 요약에 사이트 주소가 나옵니다. 이후로는 `main`에 올릴 때마다 검사를 거쳐 자동으로 배포됩니다.

### 3. 사이트 주소 등록하기

Firebase 콘솔 → Authentication → 설정 → **승인된 도메인**에 사이트 주소(`ginie.○○○.workers.dev`)를 추가합니다. 하지 않으면 로그인 창이 열리지 않습니다.

### 4. 보안 규칙 게시하기

> [!WARNING]
> 이전 GINIE 사이트와 같은 Firebase를 쓴다면, 이 규칙을 게시하는 순간 이전 사이트에서는 주문할 수 없습니다. 새 사이트로 옮길 때 하세요.

**Actions → Firestore 보안 규칙 게시 → Run workflow**에서 `게시`라고 적고 실행합니다. 권한 오류가 나면 [`firestore.rules`](firestore.rules)의 내용을 Firebase 콘솔 → Firestore → 규칙에 붙여 넣고 게시해도 됩니다.

게시하기 전에는 새 사이트에서 주문과 관리 기능이 제대로 동작하지 않고, 데이터도 보호되지 않습니다.

### 5. 관리 화면에서 마무리하기

관리자 이메일로 로그인하면 메뉴에 **동아리 관리**가 생깁니다. **설정**에서 입금 계좌, 수령 장소와 시간, 쉬는 날, 판매자 정보를 채웁니다. 계좌번호가 비어 있으면 계좌입금이 열리지 않습니다.

### 6. 토스 웹훅 등록하기

토스페이먼츠 개발자센터 → 웹훅에서 아래 주소를 이벤트 `PAYMENT_STATUS_CHANGED`로 등록합니다. 토스 쪽에서 취소한 결제가 주문에 바로 반영됩니다. 등록하지 않아도 결제와 환불은 됩니다.

```
https://사이트주소/api/webhooks/toss
```

## 실제 결제 열기

테스트 키로는 모든 과정을 해 볼 수 있지만 돈은 오가지 않습니다. 실제로 받으려면:

1. 사업자등록번호가 있는 곳(학교협동조합 등)의 이름으로 토스페이먼츠에 전자결제를 신청합니다. 책은 부가가치세 면세 대상이므로 면세 여부를 신청할 때 함께 확인합니다.
2. 관리 화면의 판매자 정보를 모두 채웁니다. 심사에서 확인합니다.
3. 토스 상점관리자의 결제위젯 설정에서 **가상계좌를 끕니다.** 이 사이트는 가상계좌를 받지 않으며, 고르면 결제가 자동으로 취소됩니다.
4. 심사가 끝나면 `TOSS_CLIENT_KEY`와 `TOSS_SECRET_KEY`를 `live_` 키로 바꾸고 배포를 다시 실행합니다.
5. 싼 책 한 권을 직접 결제하고 환불해 봅니다.

## 주문이 흘러가는 방식

| 방법 | 받을 수 있는 날 | 결제 기한 | 취소 |
| --- | --- | --- | --- |
| 카드·간편결제 | 다음 등교일부터 | 15분. 지나면 예약이 풀립니다 | 수령 전날까지 학생이 직접. 바로 환불됩니다 |
| 계좌입금 | 4일 뒤부터 | 수령 3일 전. 입금했다고 알리지 않으면 자동으로 취소됩니다 | 입금 뒤에는 환불 계좌를 받고 관리자가 보냅니다 |

- 미입금·미수령 제한은 관리자가 버튼을 누를 때만 걸립니다. 첫 번째는 14일, 두 번째부터는 학기 말까지입니다.
- 결제 결과를 받지 못한 주문은 서버가 5분마다 토스에 다시 물어 정리합니다.
- 학생이 결제창에서 돈을 냈는데 책이 이미 풀렸다면 자동으로 환불합니다.

## 고치면서 개발하기

Node 22 이상, 보안 규칙과 주문 테스트에는 Java 25 이상이 필요합니다. 실제 Firebase와 토스 상점에는 닿지 않습니다.

```bash
npm ci
cp .dev.vars.example .dev.vars
npx firebase-tools@16.0.1 emulators:start --project demo-ginie --only firestore,auth   # 다른 터미널에서
npm run dev                # http://localhost:8787

npm run typecheck
npm test                   # 날짜·정책·키 검사
npm run test:emulator      # 주문, 결제, 환불, 보안 규칙
```

| 폴더 | 내용 |
| --- | --- |
| `src/` | 화면 |
| `worker/` | 서버. 주문과 결제는 `worker/orders.ts` |
| `shared/` | 화면과 서버가 함께 쓰는 규칙(날짜, 금액, 제한) |
| `firestore.rules` | 누가 무엇을 읽고 쓸 수 있는지 |
| `src/content/` | 이용약관과 개인정보 처리방침 |
