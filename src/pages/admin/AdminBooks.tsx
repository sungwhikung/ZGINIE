import { deleteField, doc, getDoc, writeBatch } from 'firebase/firestore';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { GRADES, SUBJECTS, matchesBook, won } from '../../../shared/policy.ts';
import type { Book, BookFacts, BookStatus, Offer, PhotoSlot } from '../../../shared/types.ts';
import { Cover, coverImage } from '../../components/Book.tsx';
import { Empty } from '../../components/Layout.tsx';
import { canScan, scanIsbn } from '../../lib/barcode.ts';
import { errorMessage, getBackend, post, publish } from '../../lib/firebase.ts';
import { PHOTO_SIZE, THUMB_SIZE, shrinkImage } from '../../lib/image.ts';
import { useStore } from '../../lib/store.tsx';
import { useUi } from '../../lib/ui.tsx';
import { SLOTS } from '../BookPage.tsx';

const STATUSES: BookStatus[] = ['판매중', '예약중', '판매 완료'];
interface FromOffer {
  offer: Offer;
  photos: string[];
}

const held = (b: Book | null) => !!b?.orderId && b.status !== '판매중';

export function AdminBooks() {
  const { books } = useStore();
  const { toast, confirm } = useUi();
  const [editing, setEditing] = useState<Book | null>(null);
  /** 같은 책을 한 권 더 올릴 때 옮겨 적을 내용 */
  const [copy, setCopy] = useState<Partial<Book> | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [q, setQ] = useState('');
  // ‘신청’ 탭에서 넘어왔으면 학생이 적은 내용으로 채워 둔다.
  const from = useLocation().state as FromOffer | null;
  const navigate = useNavigate();
  const [last, setLast] = useState<Pick<Book, 'subject' | 'grade'>>();

  const needle = q.trim();
  const [status, setStatus] = useState<BookStatus | ''>('');
  const found = (books ?? []).filter((b) => !needle || matchesBook(b, needle));
  const list = found.filter((b) => !status || b.status === status);

  function finish(saved?: Pick<Book, 'subject' | 'grade'>) {
    if (from) navigate('/admin/books', { replace: true, state: null });
    if (saved) setLast(saved);
    setEditing(null);
    setCopy(null);
    setFormKey((k) => k + 1);
  }

  /** 상태와 사진은 권마다 다르므로 책 정보와 가격만 가져온다. */
  function another({ title, author, subject, isbn, originalPrice, price, year, pages, description, toc }: Book) {
    setEditing(null);
    setCopy({ title, author, subject, isbn, originalPrice, price, year, pages, description, toc });
    setFormKey((k) => k + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** 공개 목록에는 사진이 주소로만 있어, 고칠 때는 원본을 읽어 온다. */
  async function edit(book: Book) {
    try {
      const raw = await getDoc(doc(getBackend().db, `books/${book.id}`));
      setEditing({ ...(raw.data() as Book), id: book.id });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function remove(book: Book) {
    if (!(await confirm({ title: '책을 삭제할까요?', body: `「${book.title}」을 목록에서 지웁니다. 되돌릴 수 없습니다.`, action: '삭제', danger: true })))
      return;
    const { db } = getBackend();
    const batch = writeBatch(db);
    batch.delete(doc(db, `books/${book.id}`));
    for (const [slot] of SLOTS) batch.delete(doc(db, `bookPhotos/${book.id}_${slot}`));
    try {
      await batch.commit();
      await publish(`books/${book.id}`);
      if (editing?.id === book.id) finish();
      toast('삭제했습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <div className="two-col">
      <BookForm
        key={`${editing?.id ?? from?.offer.id ?? 'new'}-${formKey}`}
        editing={editing}
        from={editing || copy ? null : from}
        copy={copy}
        last={last}
        onDone={finish}
      />
      <div>
        <label className="search">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="책 제목, 저자" aria-label="책 검색" />
        </label>
        <div className="chips book-status" role="group" aria-label="판매 상태">
          {(['', ...STATUSES] as const).map((s) => (
            <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)}>
              {s || '전체'} {found.filter((b) => !s || b.status === s).length}
            </button>
          ))}
        </div>
        {list.length === 0 && <Empty title={books?.length ? '조건에 맞는 책이 없습니다' : '등록한 책이 없습니다'} />}
        <div className="admin-list">
          {list.map((b) => (
            <div key={b.id} className="admin-row">
              <span className="mini-cover">
                <Cover book={b} />
              </span>
              <div>
                <strong>{b.title}</strong>
                <small>
                  {b.status} · {b.grade} · {won(b.price)}
                </small>
              </div>
              <button className="text-btn" onClick={() => another(b)}>
                한 권 더
              </button>
              <button className="btn btn-line btn-small" onClick={() => void edit(b)}>
                고치기
              </button>
              <button className="text-btn" disabled={held(b) && b.status === '예약중'} onClick={() => void remove(b)}>
                삭제
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function BookForm({ editing, copy, from, last, onDone }: {
  editing: Book | null;
  copy: Partial<Book> | null;
  from: FromOffer | null;
  last?: Pick<Book, 'subject' | 'grade'>;
  onDone: (saved?: Pick<Book, 'subject' | 'grade'>) => void;
}) {
  const { books } = useStore();
  const { toast } = useUi();
  const form = useRef<HTMLFormElement>(null);
  const [drafts, setDrafts] = useState<Partial<Record<PhotoSlot, string>>>(() =>
    from ? { ...(from.photos[0] && { cover: from.photos[0] }), ...(from.photos[1] && { inside: from.photos[1] }) } : {},
  );
  const [saved, setSaved] = useState<Partial<Record<PhotoSlot, string>>>({});
  const [busy, setBusy] = useState(false);
  const locked = held(editing);

  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    setSaved({ cover: coverImage(editing), ...editing.photos });
    for (const slot of editing.photoSlots ?? [])
      void getDoc(doc(getBackend().db, `bookPhotos/${editing.id}_${slot}`)).then((s) => {
        const image = s.data()?.image as string | undefined;
        if (image && !cancelled) setSaved((p) => ({ ...p, [slot]: image }));
      });
    return () => {
      cancelled = true;
    };
  }, [editing]);

  async function pick(slot: PhotoSlot, file: File | undefined) {
    if (!file) return;
    try {
      const image = await shrinkImage(file, PHOTO_SIZE.width, PHOTO_SIZE.chars);
      setDrafts((d) => ({ ...d, [slot]: image }));
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  function fill(facts: Partial<Omit<BookFacts, 'originalPrice'>> & { originalPrice?: number; [key: string]: unknown }) {
    for (const [name, value] of Object.entries(facts)) {
      const input = form.current?.elements.namedItem(name);
      if (value && (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement || input instanceof HTMLSelectElement))
        input.value = String(value);
    }
  }

  /** 전에 올린 같은 책이 있으면 그 내용을, 없으면 책 검색 결과를 채운다. */
  async function lookup(value: string) {
    const isbn = value.replace(/[\s-]/g, '');
    if (!isbn) return toast('ISBN을 먼저 적어 주세요.', 'error');
    const same = books?.find((b) => b.id !== editing?.id && b.isbn?.replace(/[\s-]/g, '') === isbn);
    if (same) {
      const { title, author, subject, originalPrice, year, pages, description, toc } = same;
      fill({ isbn, title, author, subject, originalPrice, year, pages, description, toc: toc?.join('\n') });
      return toast('전에 올린 같은 책의 정보로 채웠습니다.');
    }
    setBusy(true);
    try {
      const { book } = await post<{ book: BookFacts }>('isbn', { isbn });
      fill(book);
      toast('책 정보를 채웠습니다. 맞는지 확인해 주세요.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function scan(file: File | undefined) {
    if (!file) return;
    const isbn = await scanIsbn(file).catch(() => '');
    if (!isbn) return toast('바코드를 읽지 못했습니다. 바코드만 크게 나오게 다시 찍어 주세요.', 'error');
    fill({ isbn });
    await lookup(isbn);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    const { db } = getBackend();
    const id = editing?.id ?? `bk-${Date.now()}`;
    // 이전 버전에서 책 문서 안에 넣어 둔 사진은 저장할 때 새 위치로 옮긴다.
    const photos = { ...editing?.photos, ...drafts };
    const slots = SLOTS.map(([s]) => s).filter((s) => photos[s] || editing?.photoSlots?.includes(s));

    setBusy(true);
    try {
      const batch = writeBatch(db);
      for (const [slot] of SLOTS) {
        if (photos[slot]) batch.set(doc(db, `bookPhotos/${id}_${slot}`), { bookId: id, slot, image: photos[slot] });
      }
      const thumb = photos.cover
        ? await shrinkImage(await (await fetch(photos.cover)).blob(), THUMB_SIZE.width, THUMB_SIZE.chars)
        : (editing?.thumb ?? '');
      batch.set(
        doc(db, `books/${id}`),
        {
          id,
          title: get('title'),
          author: get('author'),
          subject: get('subject'),
          grade: get('grade'),
          originalPrice: Number(get('originalPrice')),
          price: Number(get('price')),
          writingLevel: get('writingLevel'),
          coverState: get('coverState'),
          inspectionNote: get('inspectionNote'),
          year: get('year'),
          pages: get('pages'),
          isbn: get('isbn'),
          description: get('description'),
          toc: get('toc')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean),
          popular: f.get('popular') === 'on',
          thumb,
          photoSlots: slots,
          ...(editing?.photos ? { photos: deleteField() } : {}),
          ...(locked ? {} : { status: get('status') }),
          ...(editing ? {} : { createdAt: Date.now() }),
        },
        { merge: true },
      );
      await batch.commit();
      await publish(`books/${id}`);
      if (from) await post(`offers/${from.offer.id}/action`, { action: 'listed' });
      toast(editing ? '고쳤습니다.' : '책을 올렸습니다.');
      onDone({ subject: get('subject'), grade: get('grade') });
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(false);
    }
  }

  const v: Partial<Book> | null = editing ?? copy ?? (from && offerBook(from.offer)) ?? null;
  return (
    <form ref={form} className="panel form" onSubmit={submit}>
      <h2>{editing ? '책 고치기' : '새 책 올리기'}</h2>
      <div className="photo-slots">
        {SLOTS.map(([slot, label]) => {
          const image = drafts[slot] || saved[slot];
          return (
            <label key={slot}>
              {image ? <img src={image} alt="" /> : <span className="photo-empty">+</span>}
              {label}
              <input type="file" accept="image/*" onChange={(e) => void pick(slot, e.target.files?.[0])} />
            </label>
          );
        })}
      </div>
      <div className="isbn-row">
        <label>
          ISBN
          <input name="isbn" maxLength={20} inputMode="numeric" defaultValue={v?.isbn} placeholder="뒤표지 바코드의 숫자" />
        </label>
        <button
          type="button"
          className="btn btn-line"
          disabled={busy}
          onClick={() => void lookup((form.current!.elements.namedItem('isbn') as HTMLInputElement).value)}
        >
          정보 채우기
        </button>
        {canScan && (
          <label className="btn btn-line">
            바코드 찍기
            <input type="file" accept="image/*" capture="environment" onChange={(e) => void scan(e.target.files?.[0])} />
          </label>
        )}
      </div>
      <label>
        제목
        <input name="title" required maxLength={120} defaultValue={v?.title} />
      </label>
      <label>
        저자·출판사
        <input name="author" required maxLength={80} defaultValue={v?.author} />
      </label>
      <div className="form-row">
        <label>
          과목
          <select name="subject" defaultValue={v?.subject ?? last?.subject}>
            {SUBJECTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          등급
          <select name="grade" defaultValue={v?.grade ?? last?.grade}>
            {GRADES.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="form-row">
        <label>
          정가(원)
          <input name="originalPrice" type="number" required min={0} max={1000000} step={1} defaultValue={v?.originalPrice} />
        </label>
        <label>
          판매가(원)
          <input name="price" type="number" required min={100} max={1000000} step={1} defaultValue={v?.price} />
        </label>
      </div>
      <div className="form-row">
        <label>
          필기
          <input name="writingLevel" maxLength={60} placeholder="필기 없음" defaultValue={v?.writingLevel} />
        </label>
        <label>
          표지·제본
          <input name="coverState" maxLength={60} placeholder="모서리 약간 닳음" defaultValue={v?.coverState} />
        </label>
      </div>
      <label>
        검수 의견
        <textarea name="inspectionNote" rows={2} maxLength={300} defaultValue={v?.inspectionNote} />
      </label>
      <label>
        책 소개
        <textarea name="description" rows={4} maxLength={3000} defaultValue={v?.description} />
      </label>
      <label>
        목차 (한 줄에 하나씩)
        <textarea name="toc" rows={3} maxLength={5000} defaultValue={v?.toc?.join('\n')} />
      </label>
      <div className="form-row">
        <label>
          발행연도
          <input name="year" maxLength={10} defaultValue={v?.year} />
        </label>
        <label>
          쪽수
          <input name="pages" maxLength={10} defaultValue={v?.pages} />
        </label>
      </div>
      <label>
        판매 상태
        <select name="status" defaultValue={v?.status ?? '판매중'} disabled={locked}>
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {locked && <p className="hint">주문이 잡고 있는 책이라 상태는 주문 화면에서만 바뀝니다.</p>}
      <label className="check">
        <input type="checkbox" name="popular" defaultChecked={v?.popular} /> 홈의 ‘많이 찾는 교재’에 보이기
      </label>
      <div className="modal-actions">
        {v && (
          <button type="button" className="btn btn-line" onClick={() => onDone()}>
            그만두기
          </button>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? '저장하는 중' : editing ? '저장' : '올리기'}
        </button>
      </div>
    </form>
  );
}

/** 학생이 신청한 내용을 책 정보로 옮긴다. 판매가는 관리자가 정한다. */
function offerBook(o: Offer): Partial<Book> {
  return { title: o.title, author: o.author, subject: o.subject, inspectionNote: o.condition.slice(0, 300) };
}
