import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { OFFER_LABEL, matchesBook, todayKst, won } from '../../../shared/policy.ts';
import type { Offer } from '../../../shared/types.ts';
import { Empty } from '../../components/Layout.tsx';
import { errorMessage, post } from '../../lib/firebase.ts';
import { Modal, useUi } from '../../lib/ui.tsx';

export function AdminOffers() {
  const { toast } = useUi();
  const [closed, setClosed] = useState(false);
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [wanted, setWanted] = useState<{ q: string; count: number }[]>([]);

  const load = useCallback(
    () =>
      post<{ offers: Offer[] }>('offers/list', { closed }).then(
        (r) => setOffers(r.offers),
        (err: unknown) => {
          setFailed(true);
          toast(errorMessage(err), 'error');
        },
      ),
    [closed, toast],
  );
  useEffect(() => {
    setOffers(null);
    setFailed(false);
    void load();
  }, [load]);
  useEffect(() => {
    post<{ wishes: { q: string; count: number }[] }>('wishes/popular').then(
      (r) => setWanted(r.wishes),
      () => {},
    );
  }, []);

  /** 한 학생이 비슷한 말을 여러 번 적었을 수 있어, 더하지 않고 가장 많은 것만 센다. */
  const seekers = (o: Offer) => Math.max(0, ...wanted.filter((w) => matchesBook(o, w.q)).map((w) => w.count));

  return (
    <>
      <div className="chips" role="group" aria-label="신청 상태">
        <button aria-pressed={!closed} onClick={() => setClosed(false)}>
          진행 중
        </button>
        <button aria-pressed={closed} onClick={() => setClosed(true)}>
          끝난 신청
        </button>
      </div>
      {!offers && failed ? (
        <Empty title="신청을 불러오지 못했습니다">
          <p>신청은 그대로 있습니다. 잠시 후 다시 열어 주세요.</p>
        </Empty>
      ) : !offers ? (
        <p className="loading">불러오는 중</p>
      ) : offers.length ? (
        <div className="admin-list">
          {offers.map((o) => (
            <OfferRow key={o.id} offer={o} seekers={seekers(o)} onChange={load} />
          ))}
        </div>
      ) : (
        <Empty title={closed ? '끝난 신청이 없습니다' : '들어온 신청이 없습니다'} />
      )}
      {wanted.length > 0 && (
        <section className="section">
          <h2>학생들이 찾는 책</h2>
          <ul className="wanted">
            {wanted.map((w) => (
              <li key={w.q}>
                {w.q} <b>{w.count}명</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function OfferRow({ offer: o, seekers, onChange }: { offer: Offer; seekers: number; onChange: () => Promise<void> }) {
  const { toast, confirm } = useUi();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [dialog, setDialog] = useState<'accept' | 'decline' | null>(null);
  const hasPhotos = ['waiting', 'accepted', 'received'].includes(o.status);

  async function run<T>(job: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    try {
      return await job();
    } catch (err) {
      toast(errorMessage(err), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }
  const loadPhotos = () => post<{ photos: string[] }>(`offers/${o.id}/photos`).then((r) => r.photos);
  const act = (body: Record<string, unknown>) =>
    run(async () => {
      await post(`offers/${o.id}/action`, body);
      toast('처리했습니다.');
      setDialog(null);
      await onChange();
    });

  async function receive() {
    const body = o.kind === '판매' ? `${won(o.agreedPrice ?? 0)}을 학생에게 주고 책을 받았을 때만 누르세요.` : '책을 받았을 때만 누르세요.';
    if (await confirm({ title: '책을 받았나요?', body, action: '책 받음' })) await act({ action: 'receive' });
  }
  async function register() {
    const images = photos ?? (await run(loadPhotos));
    if (images) navigate('/admin/books', { state: { offer: o, photos: images } });
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void act({ action: dialog, reply: String(f.get('reply')), price: Number(f.get('price')) });
  }

  return (
    <article className="admin-order">
      <div>
        <p>
          <span className={`status o-${o.status}`}>{OFFER_LABEL[o.status]}</span>
          <small>
            {o.kind} · {todayKst(o.createdAtMs).replaceAll('-', '.')}
          </small>
        </p>
        <h3>{o.title}</h3>
        <p>
          {o.subject}
          {o.author && ` · ${o.author}`}
        </p>
        <p>{o.condition}</p>
        {seekers > 0 && ['waiting', 'accepted'].includes(o.status) && (
          <p>
            <mark>학생 {seekers}명 이상이 찾는 책입니다</mark>
          </p>
        )}
        <small>
          {o.studentId} {o.userName} · {o.userEmail}
        </small>
        {o.reply && <p className="hint">보낸 답: {o.reply}</p>}
        {photos && (
          <div className="offer-photos">
            {photos.map((p, i) => (
              <img key={i} src={p} alt={`${o.title} 사진 ${i + 1}`} />
            ))}
          </div>
        )}
      </div>
      <div className="admin-order-side">
        <strong>{o.kind === '기부' ? '기부' : o.agreedPrice ? won(o.agreedPrice) : `희망 ${won(o.price)}`}</strong>
        <div className="order-actions">
          {hasPhotos && !photos && (
            <button className="btn btn-line btn-small" disabled={busy} onClick={() => void run(loadPhotos).then(setPhotos)}>
              사진 보기
            </button>
          )}
          {(o.status === 'waiting' || o.status === 'accepted') && (
            <button className="btn btn-line btn-small" disabled={busy} onClick={() => setDialog('decline')}>
              받지 않기
            </button>
          )}
          {o.status === 'waiting' && (
            <button className="btn btn-primary btn-small" disabled={busy} onClick={() => setDialog('accept')}>
              받기로 하기
            </button>
          )}
          {o.status === 'accepted' && (
            <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void receive()}>
              책 받음
            </button>
          )}
          {o.status === 'received' && (
            <button className="text-btn" disabled={busy} onClick={() => void act({ action: 'undo_receive' })}>
              책 받음 되돌리기
            </button>
          )}
          {o.status === 'received' && (
            <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void register()}>
              책방에 올리기
            </button>
          )}
        </div>
      </div>
      <Modal open={!!dialog} onClose={() => setDialog(null)} title={dialog === 'accept' ? '책을 받기로 할까요?' : '받지 않는 이유'} narrow>
        <form className="form" onSubmit={submit}>
          {dialog === 'accept' && o.kind === '판매' && (
            <label>
              드릴 금액(원)
              <input name="price" type="number" required min={100} max={1000000} step={1} defaultValue={o.price} />
            </label>
          )}
          <label>
            학생에게 보낼 말
            <textarea
              name="reply"
              required
              maxLength={300}
              rows={3}
              defaultValue={dialog === 'accept' ? '점심시간에 책을 가져와 주세요.' : ''}
              placeholder="필기가 많아 이번에는 받기 어렵습니다."
            />
          </label>
          <button className={`btn btn-wide ${dialog === 'accept' ? 'btn-primary' : 'btn-danger'}`} disabled={busy}>
            {dialog === 'accept' ? '받기로 하기' : '받지 않기'}
          </button>
        </form>
      </Modal>
    </article>
  );
}
