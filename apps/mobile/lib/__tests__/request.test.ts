import { beforeEach, describe, expect, it, vi } from 'vitest';

// api.ts is the network: the request store itself needs none.
vi.mock('../api', () => ({ ApiError: class extends Error {}, apiFetch: vi.fn() }));

type Store = typeof import('../request');
let store: Store;
/** The state, read the way the hook reads it. */
let current: () => ReturnType<Store['useRequestState']>;

beforeEach(async () => {
  vi.resetModules();
  vi.doMock('react', () => ({ useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot() }));
  store = await import('../request');
  current = () => store.useRequestState();
});

const request = { id: 'AbCdEfGh12345678', note: 'The label' };
const other = { id: 'ZyXwVuTs87654321', note: null };

describe('the active request', () => {
  it('starts only when asked, and ends when the person leaves it', () => {
    expect(current().active).toBeNull();
    store.startRequest(request);
    expect(current().active).toEqual(request);
    store.leaveRequest();
    expect(current()).toEqual({ active: null, endedByIdle: false });
  });

  it('the answer for an earlier request does not end the request that is active now', () => {
    store.startRequest(request);
    store.startRequest(other);
    store.leaveRequest(request.id);
    expect(current().active).toEqual(other);
    store.leaveRequest(other.id);
    expect(current().active).toBeNull();
  });

  it('stays through a short time in the background', () => {
    store.startRequest(request);
    store.appStateChanged(false, 1_000);
    store.appStateChanged(true, 1_000 + store.REQUEST_IDLE_MS);
    expect(current()).toEqual({ active: request, endedByIdle: false });
  });

  it('ends after a long time in the background, counted from the first moment there, and says so', () => {
    store.startRequest(request);
    store.appStateChanged(false, 1_000);
    // "inactive" then "background": two calls, one stay.
    store.appStateChanged(false, 500_000);
    store.appStateChanged(true, 1_001 + store.REQUEST_IDLE_MS);
    expect(current()).toEqual({ active: null, endedByIdle: true });
    store.dismissEndedNotice();
    expect(current().endedByIdle).toBe(false);
  });

  it('a new request clears the notice of the one that ended', () => {
    store.startRequest(request);
    store.appStateChanged(false, 1_000);
    store.appStateChanged(true, 10 * store.REQUEST_IDLE_MS);
    store.startRequest(other);
    expect(current()).toEqual({ active: other, endedByIdle: false });
  });

  it('a request started after the app came back is not ended by the earlier stay', () => {
    store.appStateChanged(false, 1_000);
    store.startRequest(request);
    store.appStateChanged(true, 10 * store.REQUEST_IDLE_MS);
    expect(current().active).toEqual(request);
  });
});
