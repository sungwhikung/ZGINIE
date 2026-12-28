/** 사용자에게 그대로 보여 줘도 되는 오류 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function readJson(req: Request, max = 20_000): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > max) throw new ApiError(413, 'too_large', '요청이 너무 큽니다.');
  if (!text) return {};
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // 아래에서 같은 오류로 처리한다.
  }
  throw new ApiError(400, 'bad_json', '요청 형식이 올바르지 않습니다.');
}

export function text(value: unknown, label: string, max: number): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new ApiError(400, 'missing_field', `${label}을(를) 입력해 주세요.`);
  if (s.length > max) throw new ApiError(400, 'too_long', `${label}은(는) ${max}자까지 입력할 수 있습니다.`);
  return s;
}
