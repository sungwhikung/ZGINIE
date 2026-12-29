import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firstPickupDay } from '../../shared/policy.ts';
import type { Catalog as Data } from '../../shared/types.ts';
import { Catalog } from '../../worker/catalog.ts';
import { ADMIN, STUDENT, call, clear, db, get, memoryStorage, write } from './harness.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const load = async () => (await (await get('catalog')).json()) as Data;
const titles = async () => (await load()).books.map((b) => b.title).sort();

beforeEach(async () => {
  await clear();
  await Promise.all([
    write('settings/main', { accountNumber: '1' }),
    write('settings/business', { name: '지니' }),
    write(`users/${STUDENT}`, { email: STUDENT, agreedAt: 'x', studentId: '20315', displayName: '홍길동' }),
    write('books/a', { title: '가', price: 5000, status: '판매중', thumb: PNG, createdAt: 1 }),
    write('books/b', { title: '나', price: 6000, status: '예약중', orderId: 'GN-SECRET', createdAt: 2 }),
    write('articles/x', { headline: 'h', likes: 0, image: PNG, createdAt: 1 }),
  ]);
});

describe('공개 목록', () => {
  it('로그인하지 않아도 보이고, 사진은 주소로, 주문번호는 가려서 준다', async () => {
    const data = await load();
    expect(data.business.name).toBe('지니');
    expect(data.books.find((b) => b.id === 'b')).toMatchObject({ orderId: 'held' });
    expect(JSON.stringify(data)).not.toMatch(/GN-SECRET|base64/);
    const thumb = data.books.find((b) => b.id === 'a')!.thumb!;
    const image = await get(thumb.slice('/api/'.length));
    expect([image.status, image.headers.get('Content-Type'), (await image.arrayBuffer()).byteLength]).toEqual([200, 'image/png', 8]);
    expect((await get('image/books/none/thumb')).status).toBe(404);
  });

  it('여러 번 봐도 Firestore는 처음 한 번만 읽고, 바뀌지 않았으면 304', async () => {
    const list = vi.spyOn(db, 'list');
    const first = await get('catalog');
    await Promise.all(Array.from({ length: 5 }, load));
    expect(list).toHaveBeenCalledTimes(3); // 책, 배너, 위클리
    expect((await get('catalog', { 'If-None-Match': `W/${first.headers.get('ETag')}` })).status).toBe(304);
    list.mockRestore();
  });

  it('주문하고 취소하면 책 상태가 바로 바뀐다', async () => {
    const state = async () => (await load()).books.find((b) => b.id === 'a')?.status;
    expect(await state()).toBe('판매중');
    const { order } = (await call('orders', { bookIds: ['a'], pickupDate: firstPickupDay([], Date.now()), studentId: '20315', buyerName: '홍길동' })).body;
    expect(await state()).toBe('예약중');
    await call(`orders/${order.id}/cancel`, {});
    expect(await state()).toBe('판매중');
    await call('articles/x/like', {});
    expect((await load()).articles[0]?.likes).toBe(1);
  });

  it('관리자가 올리거나 지운 책을 반영한다. 학생은 부를 수 없다', async () => {
    await load();
    await write('books/c', { title: '다', price: 1000, status: '판매중' });
    expect((await call('catalog/refresh', { paths: ['books/c'] })).status).toBe(403);
    expect(await titles()).toEqual(['가', '나']);
    await db.commit([{ op: 'delete', path: 'books/a' }]);
    await call('catalog/refresh', { paths: ['books/c', 'books/a', 'orders/x', `users/${STUDENT}`] }, ADMIN);
    expect(await titles()).toEqual(['나', '다']);
    expect(JSON.stringify(await load())).not.toContain(STUDENT);
  });

  it('Firestore가 멈춰도 저장해 둔 목록을 보여 주고, 다시 살아나면 새로 읽는다', async () => {
    let now = 0;
    let down = false;
    const storage = memoryStorage();
    const source = () => {
      if (down) throw new Error('RESOURCE_EXHAUSTED');
      return db;
    };
    const make = () => new Catalog(storage, source, () => now);
    const count = async (c: Catalog) => (JSON.parse((await c.snapshot()).text) as Data).books.length;
    const first = make();
    now = 1;
    expect(await count(first)).toBe(2);
    await write('books/c', { title: '다', status: '판매중' });
    down = true;
    now += 24 * 3_600_000;
    const restarted = make(); // 메모리가 비워진 뒤에도 저장소에서 이어 간다
    expect(await count(restarted)).toBe(2);
    down = false;
    now += 2 * 60_000;
    expect(await count(restarted)).toBe(3);
  });

  it('갱신에 실패하면 다음에 볼 때 전부 다시 읽는다', async () => {
    let down = false;
    const c = new Catalog(memoryStorage(), () => {
      if (down) throw new Error('down');
      return db;
    });
    await c.snapshot();
    await write('books/a', { title: '바뀐 제목' });
    down = true;
    await expect(c.patch(['books/a'])).rejects.toThrow();
    down = false;
    expect((await c.snapshot()).text).toContain('바뀐 제목');
  });

  it('로그인하지 않아도 수령 안내는 맞게 보이고, 계좌번호는 나가지 않는다', async () => {
    expect((await load()).shop).toEqual({ pickupPlace: '4층 행복공간', pickupTime: '점심시간', open: true });
    await write('settings/main', { accountNumber: '301-9999', accountHolder: '예금주', pickupPlace: '도서관', transferEnabled: false });
    await call('catalog/refresh', { paths: ['settings/main'] }, ADMIN);
    const data = await load();
    expect(data.shop).toEqual({ pickupPlace: '도서관', pickupTime: '점심시간', open: false });
    expect(JSON.stringify(data)).not.toMatch(/301-9999|예금주/);
  });

  it('예전 형식으로 저장해 둔 목록은 한 번 다시 읽는다', async () => {
    const storage = memoryStorage();
    await storage.put('meta', { loadedAt: Date.now() });
    await storage.put('d:books/old', { id: 'old', title: '옛날' });
    const data = JSON.parse((await new Catalog(storage, () => db).snapshot()).text) as Data;
    expect(data.books.map((b) => b.id).sort()).toEqual(['a', 'b']);
    expect(data.shop.open).toBe(true);
  });
});
