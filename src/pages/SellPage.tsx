import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { OFFER_LABEL, SUBJECTS, todayKst, won } from '../../shared/policy.ts';
import type { Offer } from '../../shared/types.ts';
import { Empty, LoginGate, PageHead } from '../components/Layout.tsx';
import { errorMessage, post } from '../lib/firebase.ts';
import { OFFER_PHOTO, shrinkImage } from '../lib/image.ts';
import { useUi } from '../lib/ui.tsx';

export function SellPage() {
  return (
    <div className="wrap page">
      <PageHead title="책 팔기·기부">
        <p>
          다 본 책을 동아리에 보내 주세요. 검수한 뒤 책방에 올립니다. <Link to="/guide/grades">검수 기준과 받지 않는 책</Link>
        </p>
      </PageHead>
      <LoginGate reason="로그인하면 책을 신청할 수 있습니다">
        <Sell />
      </LoginGate>
    </div>
  );
}

function Sell() {
  const { toast } = useUi();
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(
    () =>
      post<{ offers: Offer[] }>('offers/mine').then(
        (r) => setOffers(r.offers),
        (err: unknown) => {
          setFailed(true);
          toast(errorMessage(err), 'error');
        },
      ),
    [toast],
  );
  useEffect(() => void load(), [load]);

  return (
    <div className="two-col">
      <OfferForm onSent={load} />
      <div className="inquiries">
        {!offers && !failed && <p className="loading">불러오는 중</p>}
        {!offers && failed && (
          <Empty title="보낸 신청을 불러오지 못했습니다">
            <p>신청은 그대로 있습니다. 잠시 후 다시 열어 주세요.</p>
          </Empty>
        )}
        {offers?.length === 0 && <Empty title="보낸 신청이 없습니다" />}
        {offers?.map((o) => (
          <MyOffer key={o.id} offer={o} onChange={load} />
        ))}
      </div>
    </div>
  );
}

function OfferForm({ onSent }: { onSent: () => Promise<void> }) {
  const { toast } = useUi();
  const [kind, setKind] = useState<Offer['kind']>('판매');
  const [photos, setPhotos] = useState<(string | undefined)[]>([]);
  const [busy, setBusy] = useState(false);

  async function pick(index: number, file: File | undefined) {
    if (!file) return;
    try {
      const image = await shrinkImage(file, OFFER_PHOTO.width, OFFER_PHOTO.chars);
      setPhotos((p) => [0, 1].map((i) => (i === index ? image : p[i])));
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    const images = photos.filter(Boolean);
    if (!images.length) return toast('책 사진을 한 장 이상 올려 주세요.', 'error');
    setBusy(true);
    try {
      await post('offers', {
        kind,
        title: get('title'),
        author: get('author'),
        subject: get('subject'),
        condition: get('condition'),
        price: Number(get('price')),
        photos: images,
      });
      form.reset();
      setPhotos([]);
      toast('신청을 보냈습니다. 답이 오면 이 화면에 표시됩니다.');
      await onSent();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel form" onSubmit={submit}>
      <h2>신청하기</h2>
      <div className="chips" role="group" aria-label="신청 종류">
        {(['판매', '기부'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === '판매' ? '동아리에 팔기' : '기부하기'}
          </button>
        ))}
      </div>
      <div className="photo-slots two">
        {['표지', '속지'].map((label, i) => (
          <label key={label}>
            {photos[i] ? <img src={photos[i]} alt="" /> : <span className="photo-empty">+</span>}
            {label}
            <input type="file" accept="image/*" onChange={(e) => void pick(i, e.target.files?.[0])} />
          </label>
        ))}
      </div>
      <label>
        책 제목
        <input name="title" required maxLength={120} />
      </label>
      <label>
        저자·출판사 (선택)
        <input name="author" maxLength={80} />
      </label>
      <div className="form-row">
        <label>
          과목
          <select name="subject">
            {SUBJECTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {kind === '판매' && (
          <label>
            받고 싶은 금액(원)
            <input name="price" type="number" required min={100} max={1000000} step={1} />
          </label>
        )}
      </div>
      <label>
        책 상태
        <textarea name="condition" required maxLength={500} rows={3} placeholder="3단원까지 연필로 풀었고, 찢어진 곳은 없습니다." />
      </label>
      {kind === '판매' && <p className="hint">실제 금액은 동아리가 책을 보고 정합니다. 책을 가져오면 동아리가 직접 드립니다.</p>}
      <button className="btn btn-primary" disabled={busy}>
        {busy ? '보내는 중' : '신청 보내기'}
      </button>
    </form>
  );
}

function MyOffer({ offer: o, onChange }: { offer: Offer; onChange: () => Promise<void> }) {
  const { toast, confirm } = useUi();
  const open = o.status === 'waiting' || o.status === 'accepted';
  const given = o.status === 'received' || o.status === 'listed';

  async function cancel() {
    if (!(await confirm({ title: '신청을 취소할까요?', body: `「${o.title}」 신청과 사진을 지웁니다.`, action: '신청 취소', danger: true }))) return;
    try {
      await post(`offers/${o.id}/action`, { action: 'cancel' });
      toast('취소했습니다.');
      await onChange();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <article className="inquiry">
      <p className="offer-head">
        <span className={`status o-${o.status}`}>{OFFER_LABEL[o.status]}</span>
        <small>
          {o.kind} · {todayKst(o.createdAtMs).replaceAll('-', '.')}
        </small>
      </p>
      <h3>{o.title}</h3>
      {o.kind === '판매' && <p>{o.agreedPrice ? `${given ? '받은 금액' : '동아리가 드릴 금액'} ${won(o.agreedPrice)}` : `희망 금액 ${won(o.price)}`}</p>}
      {o.reply && (
        <div className="reply">
          <strong>GINIE 답변</strong>
          <p>{o.reply}</p>
        </div>
      )}
      {open && (
        <button className="text-btn" onClick={() => void cancel()}>
          신청 취소
        </button>
      )}
    </article>
  );
}
