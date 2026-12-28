import { expect, it, vi } from 'vitest';
import { retry } from '../../src/lib/firebase.ts';

it('잠깐 실패하면 다시 시도하고, 계속 실패하면 오류를 낸다', async () => {
  const flaky = vi.fn().mockRejectedValueOnce(new Error('500')).mockRejectedValueOnce(new Error('404')).mockResolvedValue('ok');
  await expect(retry(flaky, [1, 1, 1])).resolves.toBe('ok');
  expect(flaky).toHaveBeenCalledTimes(3);
  const down = vi.fn().mockRejectedValue(new Error('down'));
  await expect(retry(down, [1, 1])).rejects.toThrow('down');
  expect(down).toHaveBeenCalledTimes(3);
});
