/**
 * The request that the next photos are for. A person opens a request link
 * (trustphoto://r/<id>, from the request page of the website) and agrees; the
 * camera then sends each photo for that request until the person leaves it,
 * the app closes, or the app was in the background for a while.
 */

import { useSyncExternalStore } from 'react';
import { isRequestId, type PhotoRequest } from '@trustphoto/shared';
import { ApiError, apiFetch } from './api';

export interface ActiveRequest {
  id: string;
  /** What the requester wrote, or null. */
  note: string | null;
}

/**
 * After this long in the background, the request is left: a photo taken much
 * later must not go to the person who sent a link earlier.
 */
export const REQUEST_IDLE_MS = 10 * 60_000;

interface State {
  /** The request that the next photos are for. */
  active: ActiveRequest | null;
  /** The idle rule ended a request, and the person has not seen that yet. */
  endedByIdle: boolean;
}

let state: State = { active: null, endedByIdle: false };
let backgroundSince: number | null = null;
const listeners = new Set<() => void>();

function set(next: State): void {
  state = next;
  listeners.forEach((l) => l());
}

export function useRequestState(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

/** Reads a request from the server. Throws an ApiError when it does not exist or is closed. It does not start it. */
export async function readRequest(id: string): Promise<ActiveRequest> {
  if (!isRequestId(id)) throw new ApiError(404, 'request_not_found', 'This request does not exist.');
  const request = await apiFetch<PhotoRequest>(`/v1/requests/${encodeURIComponent(id)}`);
  if (!request.open) throw new ApiError(409, 'request_closed', 'This request is closed. It takes no more photos.');
  return { id: request.id, note: request.note };
}

/** The next photos are for this request. Call it only after the person agreed. */
export function startRequest(request: ActiveRequest): void {
  backgroundSince = null;
  set({ active: request, endedByIdle: false });
}

/**
 * The next photos are for no request. With an ID, only when that request is
 * the active one: the answer for an earlier photo must not end a request that
 * the person started since.
 */
export function leaveRequest(id?: string): void {
  if (id !== undefined && state.active?.id !== id) return;
  set({ ...state, active: null });
}

/** The person saw that a request ended. */
export function dismissEndedNotice(): void {
  if (state.endedByIdle) set({ ...state, endedByIdle: false });
}

/** The app went to the background, or came back (`appIsActive`). */
export function appStateChanged(appIsActive: boolean, now: number = Date.now()): void {
  if (!appIsActive) {
    backgroundSince ??= now;
    return;
  }
  const ended = state.active !== null && backgroundSince !== null && now - backgroundSince > REQUEST_IDLE_MS;
  backgroundSince = null;
  // The camera says so until the person closes the notice or starts a request: the next photo goes to no request.
  if (ended) set({ active: null, endedByIdle: true });
}
