/** Requests: the form that makes one, and the request page, which shows a new photo when it arrives. */

import type { ApiError, PhotoRequest } from '@trustphoto/shared';
import { formatLocal } from './time';

const form = document.getElementById('request-form') as HTMLFormElement | null;
if (form) {
  const status = form.querySelector<HTMLParagraphElement>('.form-status');
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  // Back from the request page can show this page as it was left (from the browser's page cache): ready it again.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    if (submit) submit.disabled = false;
    if (status) status.textContent = '';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!status || !submit) return;
    const note = String(new FormData(form).get('note') ?? '').trim();
    submit.disabled = true;
    status.textContent = 'Making the link…';
    try {
      const res = await fetch('/v1/requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(note ? { note } : {}) });
      const body = (await res.json().catch(() => null)) as (PhotoRequest & Partial<ApiError>) | null;
      if (!res.ok || !body?.id) {
        // The limit for new requests is for one hour; the server's general text says "a minute".
        status.textContent = res.status === 429 ? 'You made too many requests. Try again in one hour.' : (body?.error?.message ?? 'The link was not made. Try again.');
        submit.disabled = false;
        return;
      }
      // The person who made the request needs the link first: go to that part of the page.
      location.assign(`/r/${encodeURIComponent(body.id)}#send`);
    } catch {
      status.textContent = 'The link was not made. Check the connection and try again.';
      submit.disabled = false;
    }
  });
}

// Straight from the form: focus "Send this link", then take the mark out of the address, so the copied link has none.
if (location.hash === '#send') {
  document.getElementById('send')?.focus();
  history.replaceState(null, '', location.pathname);
}

/** How often the request page asks for news. */
const POLL_MS = 5_000;

const page = document.querySelector<HTMLElement>('[data-request]');
const photos = document.getElementById('request-photos');
const announcer = document.getElementById('announcer');
if (page && photos && page.dataset.open === 'true') {
  const id = page.dataset.request ?? '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const announce = (text: string): void => {
    if (!announcer) return;
    announcer.textContent = '';
    // A fresh text makes screen readers read it again for the next photo.
    setTimeout(() => (announcer.textContent = text), 50);
  };

  const poll = async (): Promise<void> => {
    try {
      const res = await fetch(`/v1/requests/${encodeURIComponent(id)}`, { cache: 'no-store' });
      // The request is gone: the fresh page says so.
      if (res.status === 404) return location.reload();
      if (res.ok) {
        const request = (await res.json()) as PhotoRequest;
        // Closed (full, or past its last day): the fresh page says so and no longer shows the way to answer.
        if (!request.open) return location.reload();
        const [shown, removed] = (photos.dataset.state ?? '0:0').split(':').map(Number);
        // Both numbers: a deleted photo changes them and leaves their sum the same.
        if (request.photos.length !== shown || request.removed !== removed) {
          if (await showPhotos()) {
            announce(request.removed > removed ? 'A photo was removed.' : 'A new photo arrived.');
            // The first photo: the person who waits can be at "Send this link", below the photos. Show them.
            if (shown === 0 && request.photos.length > 0) document.getElementById('photos-title')?.scrollIntoView({ block: 'start' });
          }
        }
      }
    } catch {
      // No connection now: ask again later.
    }
    schedule();
  };

  /** The server draws the list: take that part of the fresh page. */
  const showPhotos = async (): Promise<boolean> => {
    const res = await fetch(location.pathname, { cache: 'no-store' });
    if (!res.ok) return false;
    const fresh = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById('request-photos');
    if (!fresh) return false;
    photos.replaceChildren(...Array.from(fresh.childNodes));
    photos.dataset.state = fresh.dataset.state;
    for (const node of photos.querySelectorAll<HTMLTimeElement>('time[data-local]')) node.textContent = formatLocal(node.dateTime);
    return true;
  };

  const schedule = (): void => {
    clearTimeout(timer);
    // A page in the background asks nothing.
    if (!document.hidden) timer = setTimeout(poll, POLL_MS);
  };
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (!document.hidden) void poll();
  });
  schedule();
}
