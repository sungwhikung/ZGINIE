import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { useState, type FormEvent, type ReactNode } from 'react';
import { todayKst } from '../../../shared/policy.ts';
import type { Article, Banner } from '../../../shared/types.ts';
import { Empty } from '../../components/Layout.tsx';
import { clearDraft, loadDraft, saveDraft, type Draft } from '../../lib/draft.ts';
import { errorMessage, getBackend, publish } from '../../lib/firebase.ts';
import { PHOTO_SIZE, shrinkImage } from '../../lib/image.ts';
import { useStore } from '../../lib/store.tsx';
import { useUi } from '../../lib/ui.tsx';

/** 위클리 기사와 배너처럼 사진 한 장이 딸린 글을 올리고 고치는 화면 */
function ContentEditor<T extends { id: string; image?: string; createdAt: number }>(props: {
  path: string;
  prefix: string;
  noun: string;
  rows: T[];
  title: (row: T) => string;
  meta: (row: T) => string;
  fields: (row: T | null) => ReactNode;
  names: string[];
  extra?: () => Record<string, unknown>;
}) {
  const { toast, confirm } = useUi();
  const [editing, setEditing] = useState<T | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const shown = image ?? editing?.image ?? '';
  const draftKey = (row: T | null) => `${props.path}/${row?.id ?? 'new'}`;
  const [draft, setDraft] = useState<Draft | null>(() => loadDraft(draftKey(null)));

  const values = (form: HTMLFormElement): Draft => {
    const f = new FormData(form);
    return Object.fromEntries(props.names.map((n) => [n, String(f.get(n) ?? '')]));
  };

  function open(row: T | null) {
    setDraft(loadDraft(draftKey(row)));
    setEditing(row);
    setImage(null);
    setFormKey((k) => k + 1);
  }

  /** 공개 목록에는 사진이 주소로만 있어, 고칠 때는 원본을 읽어 온다. */
  async function edit(row: T) {
    try {
      const raw = await getDoc(doc(getBackend().db, `${props.path}/${row.id}`));
      open({ ...(raw.data() as T), id: row.id });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = values(e.currentTarget);
    const id = editing?.id ?? `${props.prefix}-${Date.now()}`;
    setBusy(true);
    try {
      await setDoc(
        doc(getBackend().db, `${props.path}/${id}`),
        {
          id,
          ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()])),
          image: shown,
          ...(editing ? {} : { createdAt: Date.now(), ...props.extra?.() }),
        },
        { merge: true },
      );
      await publish(`${props.path}/${id}`);
      clearDraft(draftKey(editing));
      toast('저장했습니다.');
      open(null);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: T) {
    if (!(await confirm({ title: `${props.noun} 삭제`, body: `「${props.title(row)}」을 지웁니다. 되돌릴 수 없습니다.`, action: '삭제', danger: true })))
      return;
    try {
      await deleteDoc(doc(getBackend().db, `${props.path}/${row.id}`));
      await publish(`${props.path}/${row.id}`);
      if (editing?.id === row.id) open(null);
      toast('삭제했습니다.');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <div className="two-col">
      <form key={formKey} className="panel form" onSubmit={submit} onInput={(e) => saveDraft(draftKey(editing), values(e.currentTarget))}>
        <h2>{editing ? `${props.noun} 고치기` : `새 ${props.noun}`}</h2>
        {draft && (
          <p className="note">
            쓰다 만 글을 불러왔습니다. 사진은 다시 골라 주세요.{' '}
            <button type="button" className="text-btn" onClick={() => (clearDraft(draftKey(editing)), open(editing))}>
              처음부터 쓰기
            </button>
          </p>
        )}
        <label className="photo-wide">
          {shown ? <img src={shown} alt="" /> : <span className="photo-empty">+ 사진 (선택)</span>}
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file)
                shrinkImage(file, PHOTO_SIZE.width, PHOTO_SIZE.chars).then(setImage, (err: Error) => toast(err.message, 'error'));
            }}
          />
        </label>
        {shown && (
          <button type="button" className="text-btn" onClick={() => setImage('')}>
            사진 빼기
          </button>
        )}
        {props.fields(draft ? ({ ...editing, ...draft } as T) : editing)}
        <div className="modal-actions">
          {editing && (
            <button type="button" className="btn btn-line" onClick={() => open(null)}>
              그만두기
            </button>
          )}
          <button className="btn btn-primary" disabled={busy}>
            {editing ? '저장' : '올리기'}
          </button>
        </div>
      </form>
      <div className="admin-list">
        {props.rows.length === 0 && <Empty title={`올린 ${props.noun}이(가) 없습니다`} />}
        {props.rows.map((row) => (
          <div key={row.id} className="admin-row">
            <div>
              <strong>{props.title(row)}</strong>
              <small>{props.meta(row)}</small>
            </div>
            <button
              className="btn btn-line btn-small"
              onClick={() => void edit(row)}
            >
              고치기
            </button>
            <button className="text-btn" onClick={() => void remove(row)}>
              삭제
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminArticles() {
  const { articles, books } = useStore();
  return (
    <ContentEditor<Article>
      path="articles"
      prefix="art"
      noun="기사"
      rows={articles ?? []}
      title={(a) => a.headline}
      meta={(a) => `${a.issue} · ${a.date} · ${a.author} · 공감 ${a.likes ?? 0}`}
      names={['issue', 'author', 'headline', 'subtitle', 'quote', 'body', 'relatedBookId']}
      extra={() => ({ date: todayKst(Date.now()).replaceAll('-', '.'), likes: 0 })}
      fields={(a) => (
        <>
          <div className="form-row">
            <label>
              호수
              <input name="issue" required maxLength={20} placeholder="제1호" defaultValue={a?.issue} />
            </label>
            <label>
              글쓴이
              <input name="author" required maxLength={40} defaultValue={a?.author} />
            </label>
          </div>
          <label>
            제목
            <input name="headline" required maxLength={120} defaultValue={a?.headline} />
          </label>
          <label>
            한 줄 요약
            <input name="subtitle" required maxLength={200} defaultValue={a?.subtitle} />
          </label>
          <label>
            본문
            <textarea name="body" required rows={12} maxLength={30000} defaultValue={a?.body} />
          </label>
          <label>
            인용구 (선택)
            <input name="quote" maxLength={200} defaultValue={a?.quote} />
          </label>
          <label>
            기사에 나온 책 (선택)
            <select name="relatedBookId" defaultValue={a?.relatedBookId}>
              <option value="">없음</option>
              {books?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    />
  );
}

export function AdminBanners() {
  const { banners } = useStore();
  return (
    <ContentEditor<Banner>
      path="banners"
      prefix="bn"
      noun="배너"
      rows={banners}
      title={(b) => b.title}
      meta={(b) => b.badge}
      names={['badge', 'title', 'subtitle', 'ctaText', 'ctaView']}
      fields={(b) => (
        <>
          <label>
            꼬리표
            <input name="badge" required maxLength={20} placeholder="공지" defaultValue={b?.badge} />
          </label>
          <label>
            제목
            <input name="title" required maxLength={60} defaultValue={b?.title} />
          </label>
          <label>
            설명
            <input name="subtitle" required maxLength={120} defaultValue={b?.subtitle} />
          </label>
          <div className="form-row">
            <label>
              버튼 이름
              <input name="ctaText" maxLength={20} placeholder="자세히 보기" defaultValue={b?.ctaText} />
            </label>
            <label>
              누르면 열리는 곳
              <select name="ctaView" defaultValue={b?.ctaView ?? 'shop'}>
                <option value="shop">책방</option>
                <option value="magazine">위클리</option>
                <option value="guide">안내</option>
                <option value="mypage">내 정보</option>
              </select>
            </label>
          </div>
        </>
      )}
    />
  );
}
