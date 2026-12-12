import type { AuthSession, AuthUser } from '@/api/types';

/* A stand-in for the Matchify API: answers per "METHOD /path", and a record of what the app sent. */
export interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: any;
  credentials?: string;
}
type Answer = { status?: number; json?: unknown; text?: string };
type Handler = Answer | ((call: Call) => Answer | Promise<Answer>);

export const calls: Call[] = [];
const handlers = new Map<string, Handler>();

export const answer = (route: string, handler: Handler) => void handlers.set(route, handler);
export const offline = (): never => {
  throw new TypeError('Network request failed');
};
export const callsTo = (route: string) => calls.filter((c) => `${c.method} ${c.path}` === route);

export function resetApi() {
  calls.length = 0;
  handlers.clear();
  globalThis.fetch = jest.fn(async (url: string, init: any) => {
    const path = String(url).replace('https://api.test/api', '');
    const call: Call = { method: init.method, path, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined, credentials: init.credentials };
    calls.push(call);
    const handler = handlers.get(`${init.method} ${path}`);
    if (!handler) throw new Error(`No answer set for ${init.method} ${path}`);
    const { status = 200, json, text } = typeof handler === 'function' ? await handler(call) : handler;
    return { status, ok: status < 400, text: async () => text ?? (json === undefined ? '' : JSON.stringify(json)) };
  }) as unknown as typeof fetch;
}

export const player: AuthUser = { id: '7', full_name: 'Ahmed Khan', email: 'ahmed@gmail.com', role: 'player', email_verified: true };
export const sessionFor = (n: number | string, user: AuthUser = player) => ({ token: `access-${n}`, refresh_token: `refresh-${n}`, user }) as AuthSession;
