/**
 * Requests for a verified photo. A request has no owner: its unguessable ID
 * is the only key, for the person who made it and for the person who answers
 * it. A photo gets onto a request through its nonce (routes/api.ts), so the
 * device check covers the request.
 */

import { REQUEST_MAX_PHOTOS, REQUEST_OPEN_MS, type PhotoRequest } from '@trustphoto/shared';
import type { Context } from '../context.js';
import type { Queryable, Transaction } from '../db/index.js';
import { newPhotoId } from '../ids.js';
import { PHOTO_COLUMNS, toPublicPhoto, type PhotoRow } from './photos.js';

/** A closed request with no live photo is deleted this long after it closed. */
const KEEP_EMPTY_MS = 30 * 86_400_000;

interface RequestRow {
  id: string;
  note: string | null;
  created_at: string | Date;
  closes_at: string | Date;
}

export async function createRequest(ctx: Context, note: string | null): Promise<PhotoRequest> {
  const now = ctx.now();
  const row: RequestRow = { id: newPhotoId(16), note, created_at: new Date(now), closes_at: new Date(now + REQUEST_OPEN_MS) };
  await ctx.db.query('INSERT INTO photo_requests (id, note, created_at, closes_at) VALUES ($1, $2, $3, $4)', [row.id, row.note, row.created_at, row.closes_at]);
  await deleteOldRequests(ctx.db, now);
  return view(row, [], 0, now, ctx.cfg.publicBaseUrl);
}

/**
 * Old requests that show no photo have no further use. Runs when a request is
 * made and when a phone gets a nonce. A failure waits for the next run: it
 * must not fail the call that started it, and findRequest hides these rows.
 */
export async function deleteOldRequests(db: Queryable, now: number): Promise<void> {
  await db
    .query(
      `DELETE FROM photo_requests r WHERE r.closes_at < $1
          AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.request_id = r.id AND p.deleted_at IS NULL)`,
      [new Date(now - KEEP_EMPTY_MS)],
    )
    .catch(() => undefined);
}

export async function findRequest(ctx: Context, id: string): Promise<PhotoRequest | null> {
  const { rows } = await ctx.db.query<RequestRow>('SELECT id, note, created_at, closes_at FROM photo_requests WHERE id = $1', [id]);
  if (!rows[0]) return null;
  const { rows: photos } = await ctx.db.query<PhotoRow>(`SELECT ${PHOTO_COLUMNS} FROM photos WHERE request_id = $1 ORDER BY received_at, id`, [id]);
  const live = photos.filter((p) => p.deleted_at === null);
  // Past its keeping time with no photo to show: gone for every reader, also before the clean-up deletes the row.
  if (live.length === 0 && ctx.now() > new Date(rows[0].closes_at).getTime() + KEEP_EMPTY_MS) return null;
  return view(rows[0], live, photos.length - live.length, ctx.now(), ctx.cfg.publicBaseUrl);
}

function view(row: RequestRow, live: PhotoRow[], removed: number, now: number, baseUrl: string): PhotoRequest {
  const closesAt = new Date(row.closes_at);
  return {
    id: row.id,
    url: `${baseUrl}/r/${row.id}`,
    note: row.note,
    createdAt: new Date(row.created_at).toISOString(),
    closesAt: closesAt.toISOString(),
    // A removed photo keeps its place: delete-and-send-again cannot go past the limit.
    open: now < closesAt.getTime() && live.length + removed < REQUEST_MAX_PHOTOS,
    photos: live.map((p) => toPublicPhoto(p, baseUrl)),
    removed,
  };
}

/** Whether a request takes a photo now. null: no such request. */
export async function requestState(db: Queryable, id: string, now: number): Promise<'open' | 'closed' | null> {
  const { rows } = await db.query<{ closes_at: string | Date; photos: number }>(
    'SELECT r.closes_at, (SELECT count(*)::int FROM photos p WHERE p.request_id = r.id) AS photos FROM photo_requests r WHERE r.id = $1',
    [id],
  );
  if (!rows[0]) return null;
  return now < new Date(rows[0].closes_at).getTime() && rows[0].photos < REQUEST_MAX_PHOTOS ? 'open' : 'closed';
}

/**
 * Takes one of the request's places for a photo that is about to be stored in
 * `tx`. The row lock makes two photos that arrive together count one after
 * the other. null: the request is full or gone, and the photo stays on no
 * request.
 */
export async function takeRequestPlace(tx: Transaction, id: string): Promise<{ id: string; createdAt: string } | null> {
  const { rows } = await tx.query<{ created_at: string | Date }>('SELECT created_at FROM photo_requests WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) return null;
  const { rows: count } = await tx.query<{ photos: number }>('SELECT count(*)::int AS photos FROM photos WHERE request_id = $1', [id]);
  return count[0].photos < REQUEST_MAX_PHOTOS ? { id, createdAt: new Date(rows[0].created_at).toISOString() } : null;
}
