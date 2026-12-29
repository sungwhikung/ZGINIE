import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { useState, type FormEvent } from 'react';
import { isValidYmd, todayKst } from '../../../shared/policy.ts';
import type { BusinessInfo } from '../../../shared/types.ts';
import { Empty } from '../../components/Layout.tsx';
import { makeBackup, restoreBackup } from '../../lib/backup.ts';
import { errorMessage, getBackend, post, publish } from '../../lib/firebase.ts';
import { useStore } from '../../lib/store.tsx';
import { useUi } from '../../lib/ui.tsx';

export function AdminInquiries() {
  const { inquiries } = useStore();
  const { toast } = useUi();

  async function reply(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const text = String(new FormData(e.currentTarget).get('reply')).trim();
    try {
      await updateDoc(doc(getBackend().db, `inquiries/${id}`), { reply: text, status: text ? '답변 완료' : '답변 대기' });
      toast('답변을 저장했습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  if (!inquiries) return <p className="loading">불러오는 중</p>;
  if (!inquiries.length) return <Empty title="들어온 문의가 없습니다" />;
  const sorted = [...inquiries].sort((a, b) => Number(a.status === '답변 완료') - Number(b.status === '답변 완료'));
  return (
    <div className="inquiries">
      {sorted.map((i) => (
        <article key={i.id} className="inquiry">
          <small>
            {i.status} · {i.category} · {i.userName} · {i.createdAt}
          </small>
          <h3>{i.title}</h3>
          <p>{i.content}</p>
          <form className="reply-form" onSubmit={(e) => void reply(e, i.id)}>
            <textarea name="reply" rows={2} maxLength={2000} defaultValue={i.reply} aria-label="답변" placeholder="답변" />
            <button className="btn btn-primary btn-small">저장</button>
          </form>
        </article>
      ))}
    </div>
  );
}

function BackupPanel() {
  const { toast, confirm } = useUi();
  const [busy, setBusy] = useState(false);

  async function run(job: () => Promise<string>) {
    setBusy(true);
    try {
      toast(await job());
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(await makeBackup())], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `GINIE-backup-${todayKst(Date.now())}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return '백업 파일을 만들었습니다.';
    });

  async function load(file: File | undefined) {
    if (!file) return;
    const ok = await confirm({
      title: '백업에서 되살릴까요?',
      body: '지금 없는 책, 배너, 기사만 다시 넣습니다. 일부러 지운 것도 되살아납니다. 지금 있는 자료는 바꾸지 않습니다.',
      action: '되살리기',
    });
    if (ok)
      await run(async () => {
        const n = await restoreBackup(await file.text());
        return n ? `${n}개를 되살렸습니다.` : '되살릴 자료가 없습니다. 모두 그대로 있습니다.';
      });
  }

  return (
    <section className="panel form">
      <h2>자료 백업</h2>
      <p className="hint">
        책, 사진, 배너, 위클리, 설정을 파일 하나로 받습니다. 실수로 지웠을 때 이 파일로 되살립니다. 주문과 회원 정보는 들어가지 않습니다.
      </p>
      <button type="button" className="btn btn-line" disabled={busy} onClick={() => void save()}>
        {busy ? '잠시 기다려 주세요' : '백업 파일 받기'}
      </button>
      <label className="text-btn file-btn">
        백업 파일로 되살리기
        <input
          type="file"
          accept="application/json,.json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            void load(file);
          }}
        />
      </label>
    </section>
  );
}

const BUSINESS_FIELDS: [keyof BusinessInfo, string, string][] = [
  ['name', '상호', '○○고등학교 사회적협동조합'],
  ['representative', '대표자', ''],
  ['bizNumber', '사업자등록번호', '000-00-00000'],
  ['mailOrderNumber', '통신판매업 신고번호', ''],
  ['address', '주소', ''],
  ['phone', '전화번호', ''],
  ['email', '이메일', ''],
  ['privacyOfficer', '개인정보 보호책임자', ''],
];

export function AdminSettings() {
  const { settings, business } = useStore();
  const { toast } = useUi();

  async function save(path: string, data: Record<string, unknown>) {
    try {
      await setDoc(doc(getBackend().db, path), data, { merge: true });
      await publish(path);
      toast('저장했습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function testNotify() {
    try {
      await post('notify/test');
      toast('디스코드로 시험 알림을 보냈습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  function saveShop(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    const closedDates = get('closedDates').split(/[\s,]+/).filter(Boolean);
    const wrong = closedDates.find((d) => !isValidYmd(d));
    if (wrong) return toast(`날짜 형식이 맞지 않습니다: ${wrong} (예: 2027-03-02)`, 'error');
    void save('settings/main', {
      bankName: get('bankName'),
      accountNumber: get('accountNumber'),
      accountHolder: get('accountHolder'),
      pickupPlace: get('pickupPlace'),
      pickupTime: get('pickupTime'),
      closedDates: [...new Set(closedDates)].sort(),
      transferEnabled: f.get('transferEnabled') === 'on',
    });
  }

  function saveBusiness(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void save('settings/business', Object.fromEntries(BUSINESS_FIELDS.map(([k]) => [k, String(f.get(k) ?? '').trim()])));
  }

  return (
    <div className="two-col even">
      <div className="stack">
        <form key={JSON.stringify(settings)} className="panel form" onSubmit={saveShop}>
          <h2>입금과 수령</h2>
          <label className="check">
            <input type="checkbox" name="transferEnabled" defaultChecked={settings.transferEnabled} /> 주문 받기
          </label>
          <p className="hint">방학처럼 잠시 쉴 때 끄세요. 계좌번호가 비어 있어도 주문을 받지 않습니다.</p>
          <div className="form-row">
            <label>
              은행
              <input name="bankName" maxLength={20} defaultValue={settings.bankName} />
            </label>
            <label>
              예금주
              <input name="accountHolder" maxLength={30} defaultValue={settings.accountHolder} />
            </label>
          </div>
          <label>
            계좌번호
            <input name="accountNumber" maxLength={40} defaultValue={settings.accountNumber} />
          </label>
          <div className="form-row">
            <label>
              수령 장소
              <input name="pickupPlace" required maxLength={40} defaultValue={settings.pickupPlace} />
            </label>
            <label>
              수령 시간
              <input name="pickupTime" required maxLength={40} defaultValue={settings.pickupTime} />
            </label>
          </div>
          <label>
            쉬는 날 (방학, 시험, 공휴일)
            <textarea name="closedDates" rows={4} placeholder={'2027-03-01\n2027-05-05'} defaultValue={settings.closedDates.join('\n')} />
          </label>
          <button className="btn btn-primary">저장</button>
        </form>
        <section className="panel form">
          <h2>디스코드 알림</h2>
          <p className="hint">새 예약, 입금, 환불 요청, 문의, 책 신청이 들어오면 동아리 채널로 알려 줍니다. 매일 아침 8시에는 오늘 할 일을 보냅니다.</p>
          <button type="button" className="btn btn-line" onClick={() => void testNotify()}>
            시험 알림 보내기
          </button>
        </section>
        <BackupPanel />
      </div>

      <form key={JSON.stringify(business)} className="panel form" onSubmit={saveBusiness}>
        <h2>판매자 정보</h2>
        <p className="hint">화면 맨 아래에 누구나 볼 수 있게 표시됩니다. 온라인으로 물건을 팔 때 법으로 공개해야 합니다.</p>
        {BUSINESS_FIELDS.map(([key, label, placeholder]) => (
          <label key={key}>
            {label}
            <input name={key} maxLength={120} placeholder={placeholder} defaultValue={business[key]} />
          </label>
        ))}
        <button className="btn btn-primary">저장</button>
      </form>
    </div>
  );
}
