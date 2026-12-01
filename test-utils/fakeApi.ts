// A scriptable stand-in for the generated API client (src/services/api/client).
// Each call is recorded, and answered by a handler registered for
// "<METHOD> <path>" - the same path templates the app uses, e.g.
// 'PUT /v1/me/avatar'. A handler can return different results on each call.
//
// Use from a test with:
//   jest.mock('@/services/api/client', () => require('../test-utils/fakeApi').apiModule);
//
// Its state lives on globalThis so it survives jest.resetModules(), which a test
// uses to simulate closing and relaunching the app.
type Handler = (init: any) => unknown | Promise<unknown>;
export type RecordedCall = { method: string; path: string; init: any };

interface FakeApiState {
  calls: RecordedCall[];
  handlers: Map<string, Handler>;
}

const root = globalThis as unknown as { __fakeApi?: FakeApiState };
export const fakeApi: FakeApiState = (root.__fakeApi ??= {
  calls: [],
  handlers: new Map(),
});

export function resetFakeApi() {
  fakeApi.calls.length = 0;
  fakeApi.handlers.clear();
}

/** Answer `method path` with `handler`. */
export function onApi(method: string, path: string, handler: Handler) {
  fakeApi.handlers.set(`${method} ${path}`, handler);
}

/** How many times `method path` was called. */
export const apiCalls = (method: string, path: string) =>
  fakeApi.calls.filter((c) => c.method === method && c.path === path);

const make =
  (method: string) =>
  async (path: string, init?: any) => {
    fakeApi.calls.push({ method, path, init });
    const handler = fakeApi.handlers.get(`${method} ${path}`);
    if (!handler) throw new Error(`No fake API handler for ${method} ${path}`);
    return handler(init);
  };

export const apiModule = {
  api: {
    GET: make('GET'),
    POST: make('POST'),
    PATCH: make('PATCH'),
    PUT: make('PUT'),
    DELETE: make('DELETE'),
  },
};
