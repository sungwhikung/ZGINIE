import { deleteField, doc, getDoc, writeBatch } from 'firebase/firestore';
import { useEffect, useState, type FormEvent } from 'react';
import { GRADES, SUBJECTS, won } from '../../../shared/policy.ts';
import type { Book, BookStatus, PhotoSlot } from '../../../shared/types.ts';
import { Cover, coverImage } from '../../components/Book.tsx';
import { Empty } from '../../components/Layout.tsx';
import { errorMessage, getBackend } from '../../lib/firebase.ts';
import { PHOTO_SIZE, THUMB_SIZE, shrinkImage } from '../../lib/image.ts';
import { useStore } from '../../lib/store.tsx';
import { useUi } from '../../lib/ui.tsx';
import { SLOTS } from '../BookPage.tsx';

const STATUSES: BookStatus[] = ['판매중', '예약중', '판매 완료'];
const held = (b: Book | null) => !!b?.orderId && b.status !== '판매중';

export function AdminBooks() {
  const { books } = useStore();
  const { toast, confirm } = useUi();
  const [editing, setEditing] = useState<Book | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [q, setQ] = useState('');

  const needle = q.trim().toLowerCase();
  const list = (books ?? []).filter((b) => !needle || `${b.title} ${b.author}`.toLowerCase().includes(needle));

  function finish() {
    setEditing(null);
    setFormKey((k) => k + 1);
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
      if (editing?.id === book.id) finish();
      toast('삭제했습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <div className="two-col">
      <BookForm key={`${editing?.id ?? 'new'}-${formKey}`} editing={editing} onDone={finish} />
      <div>
        <label className="search">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="책 제목, 저자" aria-label="책 검색" />
        </label>
        {list.length === 0 && <Empty title="등록한 책이 없습니다" />}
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
              <button
                className="btn btn-line btn-small"
                onClick={() => {
                  setEditing(b);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              >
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

function BookForm({ editing, onDone }: { editing: Book | null; onDone: () => void }) {
  const { toast } = useUi();
  const [drafts, setDrafts] = useState<Partial<Record<PhotoSlot, string>>>({});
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
      toast(editing ? '고쳤습니다.' : '책을 올렸습니다.');
      onDone();
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(false);
    }
  }

  const v = editing;
  return (
    <form className="panel form" onSubmit={submit}>
      <h2>{v ? '책 고치기' : '새 책 올리기'}</h2>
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
          <select name="subject" defaultValue={v?.subject}>
            {SUBJECTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          등급
          <select name="grade" defaultValue={v?.grade}>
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
      <div className="form-row three">
        <label>
          발행연도
          <input name="year" maxLength={10} defaultValue={v?.year} />
        </label>
        <label>
          쪽수
          <input name="pages" maxLength={10} defaultValue={v?.pages} />
        </label>
        <label>
          ISBN
          <input name="isbn" maxLength={20} inputMode="numeric" defaultValue={v?.isbn} />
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
          <button type="button" className="btn btn-line" onClick={onDone}>
            그만두기
          </button>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? '저장하는 중' : v ? '저장' : '올리기'}
        </button>
      </div>
    </form>
  );
}
