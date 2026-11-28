import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPublicKey, verify } from 'node:crypto';
import { REQUEST_MAX_PHOTOS, REQUEST_NOTE_MAX, REQUEST_OPEN_MS, type CaptureResult, type PhotoRequest } from '@trustphoto/shared';
import { canonicalJson } from '../src/signing.js';
import { sha256Hex } from '../src/ids.js';
import { logPath } from '../src/app.js';
import { removeRequest } from '../scripts/moderate.js';
import { BASE_URL, createHarness, registerInstall, sendCapture, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ REQUIRE_ATTESTATION: 'true' });
});
afterAll(async () => {
  await h.close();
});

let address = 1;
/** A new client address for each call, so the per-address budget of one test does not reach the next. */
const nextAddress = () => `10.7.${Math.floor(address / 250)}.${(address++ % 250) + 1}`;

async function createRequest(app = h.app, note?: string): Promise<PhotoRequest> {
  const res = await app.inject({ method: 'POST', url: '/v1/requests', payload: note === undefined ? {} : { note }, remoteAddress: nextAddress() });
  expect(res.statusCode).toBe(201);
  return res.json() as PhotoRequest;
}

async function readRequest(id: string, app = h.app): Promise<PhotoRequest> {
  const res = await app.inject({ method: 'GET', url: `/v1/requests/${id}` });
  expect(res.statusCode).toBe(200);
  return res.json() as PhotoRequest;
}

async function requestNonce(app: Harness['app'], auth: Record<string, string>, requestId: string) {
  return app.inject({ method: 'POST', url: '/v1/nonce', headers: auth, payload: { requestId } });
}

/** One capture for a request, the way the app sends it: the request travels with the nonce only. */
async function captureFor(requestId: string, app = h.app, opts: Parameters<typeof sendCapture>[2] = {}) {
  const install = await registerInstall(app);
  const nonce = (await requestNonce(app, install.auth, requestId)).json().nonce as string;
  const sent = await sendCapture(app, install, { ...opts, nonce });
  return { ...sent, install, body: sent.res.json() as CaptureResult };
}

describe('a request for a verified photo', () => {
  it('makes a request with a link, and reads it back', async () => {
    const before = Date.now();
    const made = await createRequest(h.app, 'The front of the card, with the serial number');
    expect(made.id).toMatch(/^[0-9A-Za-z]{16}$/);
    expect(made.url).toBe(`${BASE_URL}/r/${made.id}`);
    expect(made.note).toBe('The front of the card, with the serial number');
    expect(made.open).toBe(true);
    expect(made.photos).toEqual([]);
    expect(made.removed).toBe(0);
    expect(Date.parse(made.createdAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(made.closesAt) - Date.parse(made.createdAt)).toBe(REQUEST_OPEN_MS);
    expect(await readRequest(made.id)).toEqual(made);
  });

  it('takes a request without a note', async () => {
    expect((await createRequest()).note).toBeNull();
    expect((await createRequest(h.app, '   ')).note).toBeNull();
  });

  it('refuses a note that is too long or carries control characters', async () => {
    for (const note of ['x'.repeat(REQUEST_NOTE_MAX + 1), 'line\nbreak', 'bell\u0007', 'turn\u202eround', 'line\u2028separator', 'mark\u061c']) {
      const res = await h.app.inject({ method: 'POST', url: '/v1/requests', payload: { note }, remoteAddress: nextAddress() });
      expect(res.statusCode, JSON.stringify(note)).toBe(400);
    }
  });

  it('limits how many requests one address can make', async () => {
    const remoteAddress = nextAddress();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await h.app.inject({ method: 'POST', url: '/v1/requests', payload: {}, remoteAddress })).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('answers 404 for a request that does not exist', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/v1/requests/NoSuchRequest123' })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: '/v1/requests/short' })).statusCode).toBe(404);
    const page = await h.app.inject({ method: 'GET', url: '/r/NoSuchRequest123' });
    expect(page.statusCode).toBe(404);
    expect(page.body).toContain('This request is not available.');
  });
});

describe('a photo for a request', () => {
  it('puts the verified photo on the request, bound through the nonce', async () => {
    const made = await createRequest(h.app, 'The damaged corner');
    const { body, bundle } = await captureFor(made.id);
    expect(body.status).toBe('verified');
    if (body.status !== 'verified') return;
    // The bundle names no request: the nonce does, and the device check signs the nonce.
    expect(JSON.stringify(bundle)).not.toContain(made.id);
    expect(body.requestId).toBe(made.id);

    const read = await readRequest(made.id);
    expect(read.photos.map((p) => p.id)).toEqual([body.photo.id]);
    expect(read.photos[0]).toEqual(body.photo);
    expect(read.removed).toBe(0);
  });

  it('signs the request into the receipt as a hash, so a proof link does not give the request link', async () => {
    const made = await createRequest();
    const { body } = await captureFor(made.id);
    if (body.status !== 'verified') throw new Error('expected verified');
    const receiptRes = await h.app.inject({ method: 'GET', url: `/p/${body.photo.id}/receipt.json` });
    const { receipt, signature } = receiptRes.json();
    expect(receipt.request).toEqual({ idSha256: sha256Hex(made.id), createdAt: made.createdAt });
    const { keys } = (await h.app.inject({ method: 'GET', url: '/.well-known/trustphoto-keys.json' })).json();
    expect(verify(null, Buffer.from(canonicalJson(receipt)), createPublicKey({ key: keys[0], format: 'jwk' }), Buffer.from(signature, 'base64url'))).toBe(true);

    expect(receiptRes.body).not.toContain(made.id);
    expect((await h.app.inject({ method: 'GET', url: `/p/${body.photo.id}` })).body).not.toContain(made.id);
    expect(JSON.stringify(body.photo)).not.toContain(made.id);
  });

  it('leaves a photo without a request alone', async () => {
    const install = await registerInstall(h.app);
    const body = (await sendCapture(h.app, install)).res.json() as CaptureResult;
    expect(body.status).toBe('verified');
    if (body.status !== 'verified') return;
    expect(body.requestId).toBeUndefined();
    const { receipt } = (await h.app.inject({ method: 'GET', url: `/p/${body.photo.id}/receipt.json` })).json();
    expect(receipt.request).toBeUndefined();
  });

  it('gives the stored answer, with the request, when the same photo is sent again', async () => {
    const made = await createRequest();
    const first = await captureFor(made.id);
    expect(first.body.status).toBe('verified');
    const again = (await sendCapture(h.app, first.install, { photo: first.photo, samples: first.samples })).res.json() as CaptureResult;
    expect(again).toEqual(first.body);
    expect((await readRequest(made.id)).photos).toHaveLength(1);
  });

  it('does not put a photo that fails the checks on the request', async () => {
    const made = await createRequest();
    const { body } = await captureFor(made.id, h.app, { samples: [] });
    expect(body.status).toBe('not_verified');
    expect((await readRequest(made.id)).photos).toEqual([]);
  });

  it('gives no nonce for a request that does not exist', async () => {
    const install = await registerInstall(h.app);
    const res = await requestNonce(h.app, install.auth, 'NoSuchRequest123');
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('request_not_found');
    expect((await h.app.inject({ method: 'POST', url: '/v1/nonce', headers: install.auth, payload: { requestId: 'bad id' } })).statusCode).toBe(400);
  });

  it('shows that the owner removed a photo, and not the photo', async () => {
    const made = await createRequest();
    const { body, install } = await captureFor(made.id);
    if (body.status !== 'verified') throw new Error('expected verified');
    expect((await h.app.inject({ method: 'DELETE', url: `/v1/me/photos/${body.photo.id}`, headers: install.auth })).statusCode).toBe(204);
    const read = await readRequest(made.id);
    expect(read.photos).toEqual([]);
    expect(read.removed).toBe(1);
    const page = await h.app.inject({ method: 'GET', url: `/r/${made.id}` });
    expect(page.body).toContain('1 photo was removed');
    expect(page.body).not.toContain(body.photo.id);
  });
});

describe('a request closes', () => {
  it('takes no photo after its last day', async () => {
    const made = await createRequest();
    const install = await registerInstall(h.app);
    h.clock.offsetMs = REQUEST_OPEN_MS + 1000;
    try {
      const res = await requestNonce(h.app, install.auth, made.id);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('request_closed');
      const read = await readRequest(made.id);
      expect(read.open).toBe(false);
      expect((await h.app.inject({ method: 'GET', url: `/r/${made.id}` })).body).toContain('This request is closed.');
    } finally {
      h.clock.offsetMs = 0;
    }
  });

  it('takes at most the stated number of photos, also when two arrive together', async () => {
    const made = await createRequest();
    for (let i = 0; i < REQUEST_MAX_PHOTOS - 1; i++) expect((await captureFor(made.id)).body.status).toBe('verified');
    // One place left, two photos on the way: both nonces were given while the request was open.
    const [a, b] = await Promise.all([captureFor(made.id), captureFor(made.id)]);
    expect([a.body.status, b.body.status]).toEqual(['verified', 'verified']);
    const attached = [a.body, b.body].filter((r) => r.status === 'verified' && r.requestId === made.id);
    expect(attached).toHaveLength(1);

    const read = await readRequest(made.id);
    expect(read.photos).toHaveLength(REQUEST_MAX_PHOTOS);
    expect(read.open).toBe(false);
    const install = await registerInstall(h.app);
    expect((await requestNonce(h.app, install.auth, made.id)).json().error.code).toBe('request_closed');
  }, 120_000);
});

describe('the server log', () => {
  it('carries no request ID and no query string', () => {
    expect(logPath('/r/AbCdEfGh12345678')).toBe('/r/-');
    expect(logPath('/v1/requests/AbCdEfGh12345678?x=1')).toBe('/v1/requests/-');
    expect(logPath('/v1/requests')).toBe('/v1/requests');
    expect(logPath('/p/Abc123Def456?from=similar')).toBe('/p/Abc123Def456');
  });
});

describe('the operator removes a request', () => {
  it('deletes the request and its text, and leaves the proof of its photo', async () => {
    const made = await createRequest(h.app, 'Text that must go');
    const { body } = await captureFor(made.id);
    if (body.status !== 'verified') throw new Error('expected verified');
    expect(await removeRequest(h.ctx.db, made.id)).toBe(true);
    expect(await removeRequest(h.ctx.db, made.id)).toBe(false);
    expect((await h.app.inject({ method: 'GET', url: `/r/${made.id}` })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: `/v1/requests/${made.id}` })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: `/p/${body.photo.id}` })).statusCode).toBe(200);
  });

  it('stops showing an old request with no photo at the stated time, also before any clean-up runs', async () => {
    const made = await createRequest(h.app, 'Kept for 30 days after it closes');
    try {
      h.clock.offsetMs = REQUEST_OPEN_MS + 30 * 86_400_000 - 60_000;
      expect((await readRequest(made.id)).open).toBe(false);
      h.clock.offsetMs = REQUEST_OPEN_MS + 30 * 86_400_000 + 60_000;
      expect((await h.app.inject({ method: 'GET', url: `/v1/requests/${made.id}` })).statusCode).toBe(404);
      expect((await h.app.inject({ method: 'GET', url: `/r/${made.id}` })).statusCode).toBe(404);
    } finally {
      h.clock.offsetMs = 0;
    }
  });

  it('deletes old requests that show no photo, and keeps one that shows a photo', async () => {
    const empty = await createRequest();
    const withPhoto = await createRequest();
    expect((await captureFor(withPhoto.id)).body.status).toBe('verified');
    h.clock.offsetMs = REQUEST_OPEN_MS + 31 * 86_400_000;
    try {
      // The clean-up runs when a phone gets a nonce, and when a request is made.
      const install = await registerInstall(h.app);
      const rowOf = async (id: string) => (await h.ctx.db.query('SELECT 1 FROM photo_requests WHERE id = $1', [id])).rows.length;
      expect(await rowOf(empty.id)).toBe(1);
      expect((await h.app.inject({ method: 'POST', url: '/v1/nonce', headers: install.auth })).statusCode).toBe(200);
      // The row itself: the page answers 404 for it also before the clean-up.
      expect(await rowOf(empty.id)).toBe(0);
      expect(await rowOf(withPhoto.id)).toBe(1);
      const kept = await readRequest(withPhoto.id);
      expect(kept.photos).toHaveLength(1);
      expect(kept.open).toBe(false);
    } finally {
      h.clock.offsetMs = 0;
    }
  });
});

describe('the request page', () => {
  it('shows the note as the words of the requester, the way into the app and the photo with its proof', async () => {
    const made = await createRequest(h.app, '<b>Front</b> & back');
    const empty = await h.app.inject({ method: 'GET', url: `/r/${made.id}` });
    expect(empty.statusCode).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    // The link is a key: the store links on the page must not carry it to another site.
    expect(empty.headers['referrer-policy']).toBe('no-referrer');
    expect(empty.body).toContain('<meta name="robots" content="noindex">');
    expect(empty.body).toContain('&lt;b&gt;Front&lt;/b&gt; &amp; back');
    expect(empty.body).not.toContain('<b>Front</b>');
    expect(empty.body).toContain('The person who made this request wrote');
    expect(empty.body).toContain(`href="trustphoto://r/${made.id}"`);
    expect(empty.body).toContain('No photo yet.');

    const { body } = await captureFor(made.id);
    if (body.status !== 'verified') throw new Error('expected verified');
    const page = await h.app.inject({ method: 'GET', url: `/r/${made.id}` });
    expect(page.body).toContain(`href="/p/${body.photo.id}"`);
    expect(page.body).toContain(`src="/i/${body.photo.id}/preview.jpg"`);
    expect(page.body).toContain('badge-verified');
    expect(page.body).toContain('after this request was made');
    expect(page.body).not.toContain('No photo yet.');
  });

  it('never shows a test proof as verified', async () => {
    const dev = await createHarness();
    try {
      const made = await createRequest(dev.app);
      const { body } = await captureFor(made.id, dev.app, { attestation: { type: 'none', reason: 'dev_build' } });
      expect(body.status).toBe('verified');
      const page = await dev.app.inject({ method: 'GET', url: `/r/${made.id}` });
      expect(page.body).toContain('Test proof');
      expect(page.body).not.toContain('badge-verified');
    } finally {
      await dev.close();
    }
  });

  it('serves the page that makes a request', async () => {
    const page = await h.app.inject({ method: 'GET', url: '/request' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Ask for a verified photo');
    expect(page.body).toContain(`maxlength="${REQUEST_NOTE_MAX}"`);
    expect(page.body).toContain('/assets/request.js');
  });
});
