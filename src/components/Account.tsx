import { useState, type FormEvent } from 'react';
import { todayKst } from '../../shared/policy.ts';
import { PRIVACY_TEXT, TERMS } from '../content/legal.ts';
import { errorMessage } from '../lib/firebase.ts';
import { useStore } from '../lib/store.tsx';
import { Modal, useUi } from '../lib/ui.tsx';

const LOGIN_ERRORS: Record<string, string> = {
  'auth/popup-blocked': '브라우저가 로그인 창을 막았습니다. 팝업을 허용한 뒤 다시 눌러 주세요.',
  'auth/unauthorized-domain': '이 주소가 Firebase 승인 도메인에 없습니다. 동아리 관리자에게 알려 주세요.',
  'auth/operation-not-allowed': 'Firebase에서 Google 로그인이 꺼져 있습니다. 동아리 관리자에게 알려 주세요.',
  'auth/network-request-failed': '인터넷에 연결하지 못했습니다. 연결을 확인해 주세요.',
};

export function LoginModal() {
  const { signIn, config, user } = useStore();
  const { loginOpen, setLoginOpen } = useUi();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inApp = /KAKAOTALK|Instagram|NAVER\(inapp|Line\//i.test(navigator.userAgent);

  async function start() {
    setBusy(true);
    setError('');
    try {
      await signIn();
      setLoginOpen(false);
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request')
        setError(LOGIN_ERRORS[code] ?? '로그인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={loginOpen && !user} onClose={() => setLoginOpen(false)} title="로그인" narrow>
      <p className="modal-text">
        학교 구글 계정(<strong>@{config?.schoolDomain}</strong>)으로만 로그인할 수 있습니다.
      </p>
      {inApp && (
        <p className="note warn">카카오톡 같은 앱 안에서는 구글 로그인이 막힙니다. Chrome이나 Safari에서 열어 주세요.</p>
      )}
      {error && (
        <p className="note bad" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-primary btn-wide" onClick={start} disabled={busy}>
        {busy ? '로그인 창을 확인해 주세요' : 'Google 계정으로 로그인'}
      </button>
    </Modal>
  );
}

/** 처음 로그인한 학생에게 정보와 동의를 받는다. */
export function Onboarding() {
  const { needsOnboarding, user, saveProfile, signOut } = useStore();
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    setBusy(true);
    try {
      await saveProfile({
        displayName: get('name'),
        gradeClass: get('grade'),
        studentId: get('studentId'),
        agreedAt: todayKst(Date.now()).replaceAll('-', '.'),
      });
      toast('가입이 끝났습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={needsOnboarding} title="처음 오셨네요">
      <form className="form" onSubmit={submit}>
        <p className="modal-text">주문한 책을 건넬 때 본인인지 확인하는 정보입니다. 내 정보에서 언제든 고칠 수 있습니다.</p>
        <div className="form-row three">
          <label>
            학년·반
            <input name="grade" required maxLength={20} placeholder="2학년 3반" />
          </label>
          <label>
            학번
            <input name="studentId" required inputMode="numeric" pattern="\d{3,10}" title="숫자만 입력해 주세요" placeholder="20315" />
          </label>
          <label>
            이름
            <input name="name" required maxLength={20} defaultValue={user?.displayName?.slice(0, 20) ?? ''} />
          </label>
        </div>
        <details className="legal-box">
          <summary>이용약관 보기</summary>
          <div className="legal">{TERMS}</div>
        </details>
        <label className="check">
          <input type="checkbox" required /> 이용약관에 동의합니다 (필수)
        </label>
        <details className="legal-box">
          <summary>개인정보 처리방침 보기</summary>
          <div className="legal">{PRIVACY_TEXT}</div>
        </details>
        <label className="check">
          <input type="checkbox" required /> 개인정보 수집·이용에 동의합니다 (필수)
        </label>
        <label className="check">
          <input type="checkbox" required /> 만 14세 이상입니다 (필수)
        </label>
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={() => void signOut()}>
            로그아웃
          </button>
          <button className="btn btn-primary" disabled={busy}>
            동의하고 시작하기
          </button>
        </div>
      </form>
    </Modal>
  );
}
