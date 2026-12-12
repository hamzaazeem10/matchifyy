import { session } from '@/auth/session';
import { ApiError, OFFLINE, send, type Method, type Params } from './http';

interface Options {
  params?: Params;
  signal?: AbortSignal;
}

const ended = () => new ApiError(401, 'Your session has ended. Please sign in again.');

async function freshToken(): Promise<string> {
  const result = await session.refresh();
  const token = session.accessToken();
  if (result === 'ok' && token) return token;
  throw result === 'ended' ? ended() : new ApiError(0, OFFLINE);
}

/** A request as the signed-in person. An expired access token is renewed and the request repeated, once. */
async function request<T>(method: Method, path: string, body: unknown, options: Options = {}): Promise<T> {
  if (session.getState().status !== 'signedIn') throw ended();
  const mine = session.generation();
  const token = session.accessToken() ?? (await freshToken());
  try {
    return await send<T>(method, path, { ...options, body, token });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || !error.fromApi) throw error;
    // Someone else may have renewed it while this request was on its way.
    const current = session.accessToken();
    const next = current && current !== token ? current : await freshToken();
    // Never repeat one person's request as the next person who signed in on this phone.
    if (mine !== session.generation()) throw ended();
    return send<T>(method, path, { ...options, body, token: next });
  }
}

export const api = {
  get: <T>(path: string, options?: Options) => request<T>('GET', path, undefined, options),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown = {}) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown = {}) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path, undefined),
};
