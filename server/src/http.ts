import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodType } from 'zod';

export function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

export function parseBody<T>(schema: ZodType<T>, body: unknown, reply: FastifyReply): T | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '请求参数无效';
    sendError(reply, 400, 'VALIDATION_ERROR', message);
    return null;
  }
  return parsed.data;
}

export function currentUserId(request: FastifyRequest): string {
  if (!request.authUser) throw new Error('UNAUTHENTICATED');
  return request.authUser.id;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function parsePagination(
  query: Record<string, unknown>,
  defaultPageSize = 50,
): { page: number; pageSize: number; offset: number } {
  const rawPage = Number(query.page ?? 1);
  const rawSize = Number(query.pageSize ?? query.page_size ?? defaultPageSize);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const pageSize =
    Number.isInteger(rawSize) && rawSize >= 1 ? Math.min(rawSize, 200) : defaultPageSize;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function parseJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || !value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
