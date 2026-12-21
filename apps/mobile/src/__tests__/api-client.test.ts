import { createApiClient } from '@nova/api-client';

function fakeFetch(status: number, body: unknown) {
  return jest.fn(async (_url: string, _init: RequestInit) => ({
    ok: status < 400,
    status,
    statusText: 'x',
    text: async () => JSON.stringify(body),
  })) as unknown as jest.Mock;
}

describe('the shared API client on mobile', () => {
  it('asks for the token in the body at sign-in and sends it as a bearer token afterwards', async () => {
    const f = fakeFetch(200, { ok: true, token: 't1' });
    const api = createApiClient({
      baseUrl: 'https://x/api',
      client: 'mobile',
      getToken: () => 'tok',
      fetch: f as unknown as typeof fetch,
    });
    const r = await api.auth.login('a@b.c', 'pw');
    expect(r.token).toBe('t1');
    const init = f.mock.calls[0][1] as RequestInit & { headers: Record<string, string> };
    expect(init.headers['X-Client']).toBe('mobile');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it('reports a 401 so the app can go back to sign in', async () => {
    const onUnauthorized = jest.fn();
    const api = createApiClient({
      baseUrl: 'https://x/api',
      client: 'mobile',
      onUnauthorized,
      fetch: fakeFetch(401, { message: 'Sign in' }) as unknown as typeof fetch,
    });
    await expect(api.auth.me()).rejects.toThrow('Sign in');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});
