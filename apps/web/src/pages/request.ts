import { PROOF_LIMITS, REQUEST_LIMITS, REQUEST_MAX_PHOTOS, REQUEST_NOTE_MAX, REQUEST_OPEN_MS, REQUEST_SEES_NOTE, type PhotoRequest, type PublicPhoto } from '@trustphoto/shared';
import { html, type SafeHtml } from '../html';
import { icon } from '../icons';
import { isReleased, layout, storeButtons, type SiteConfig } from '../layout';
import { formatUtc } from './proof';

const OPEN_DAYS = Math.round(REQUEST_OPEN_MS / 86_400_000);

/** Before the app is out, almost nobody can answer a request: say so where a request is made and where it is answered. */
const notReleased = html`<p class="notice" role="note">${icon('info')}<span>The app is not in the app stores yet. Until it is, most people cannot answer a request.</span></p>`;

/** "12 minutes", "3 hours": how long after the request the server received a photo. Rounded down. */
export function formatDelay(ms: number): string {
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return count(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? count(hours, 'hour') : count(Math.floor(hours / 24), 'day');
}

/** The page where a person makes a request. */
export function renderRequestForm(site: SiteConfig): string {
  return layout(
    site,
    {
      title: 'Ask for a verified photo — TrustPhoto',
      description: 'Make a link and send it to someone. They take the photo in the TrustPhoto app. You see the photo with its proof.',
      path: '/request',
      scripts: ['request.js'],
    },
    html`<article class="prose">
  <h1>Ask for a verified photo</h1>
  <p class="lead">Make a link and send it to the person who has the thing you want to see. They take the photo in the TrustPhoto app. You see the photo, with its proof, on the page of the link.</p>
  ${isReleased(site) ? '' : notReleased}

  <form id="request-form" class="request-form">
    <label for="note">What must the photo show? (optional)</label>
    <input id="note" name="note" type="text" maxlength="${REQUEST_NOTE_MAX}" autocomplete="off" aria-describedby="note-help">
    <p id="note-help" class="form-note">The other person sees this text. Write no private information.</p>
    <button class="button button-primary" type="submit">${icon('link')}<span>Make the link</span></button>
    <p class="form-status" role="status" aria-live="polite"></p>
  </form>
  <noscript><p class="form-note">Turn on JavaScript to make a request.</p></noscript>

  <h2>What you get</h2>
  <ul>
    <li>Each photo comes with a proof that a phone camera took it in the TrustPhoto app, and with the time we received it.</li>
    <li>The page says how long after your request we received each photo.</li>
    <li>${REQUEST_LIMITS}</li>
  </ul>

  <h2>Who can see a request</h2>
  <ul>
    <li>Anyone who has the link can read the request, see its photos and add a photo. Send the link only to the person who must answer.</li>
    <li>A request takes photos for ${OPEN_DAYS} days, and at most ${REQUEST_MAX_PHOTOS} photos.</li>
    <li>Each verified photo also gets its own public page, like every photo from the app. <a href="/privacy">Privacy</a></li>
  </ul>
</article>`,
  );
}

function photoItem(photo: PublicPhoto, index: number, request: PhotoRequest): SafeHtml {
  const delay = formatDelay(Date.parse(photo.receivedAt) - Date.parse(request.createdAt));
  return html`<li class="request-photo">
    <a class="request-thumb" href="/p/${photo.id}"><img src="/i/${photo.id}/preview.jpg" width="${photo.width}" height="${photo.height}" alt="Photo ${index + 1} of this request" loading="lazy" decoding="async"></a>
    <div class="request-photo-text">
      ${photo.isTest
        ? html`<p class="badge badge-test">${icon('info')} Test proof</p><p>A development build made this photo. It is not a real proof.</p>`
        : html`<p class="badge badge-verified">${icon('seal')} Verified</p>`}
      <p>Received <time datetime="${photo.receivedAt}" data-local>${formatUtc(photo.receivedAt)}</time>, ${delay} after this request was made.</p>
      ${photo.device ? html`<p class="request-photo-phone">${photo.device}</p>` : ''}
      <p><a href="/p/${photo.id}">${photo.isTest ? 'See the test proof' : 'See the proof'}</a></p>
    </div>
  </li>`;
}

/** The page of one request: the same page for the person who asks and the person who answers. */
export function renderRequest(site: SiteConfig, request: PhotoRequest): string {
  const count = request.photos.length;
  const photos = html`<h2 id="photos-title">Photos</h2>
  <div id="request-photos" data-state="${count}:${request.removed}">
    ${count > 0
      ? html`<ul class="request-photos" aria-labelledby="photos-title">${request.photos.map((p, i) => photoItem(p, i, request))}</ul>`
      : html`<p class="request-empty">${request.open ? 'No photo yet. This page shows the photo when it arrives.' : 'This request has no photo.'}</p>`}
    ${request.removed > 0
      ? html`<p class="form-note">${request.removed === 1 ? '1 photo was removed' : `${request.removed} photos were removed`} from this request. The person who took a photo can delete it.</p>`
      : ''}
  </div>
  <p id="announcer" class="visually-hidden" role="status" aria-live="polite"></p>
  <p class="limits">${REQUEST_LIMITS} ${PROOF_LIMITS} <a href="/#claims">What a proof shows</a></p>`;
  const take = html`<h2>Take the photo</h2>
  ${isReleased(site) ? '' : notReleased}
  <ol class="request-steps">
    <li>Get the TrustPhoto app on your phone.${storeButtons(site)}</li>
    <li>Open this page on the same phone, then open the request in the app.
      <div class="stores"><a class="button button-primary" href="trustphoto://r/${request.id}">${icon('camera')}<span>Open in TrustPhoto</span></a></div>
      <p class="form-note">If nothing happens, the app is not on this phone. Get the app, then open this link again.</p></li>
    <li>Take the photo with the camera of the app.</li>
  </ol>
  <p class="form-note">${REQUEST_SEES_NOTE} The photo also gets its own public page, like every verified photo. <a href="/privacy">Privacy</a></p>`;
  const send = html`<h2 id="send" tabindex="-1">Send this link</h2>
  <p>Did you make this request? Send this link to the person who takes the photo. Keep the link: this page shows the photo when it arrives.</p>
  <div class="actions">
    <button class="button button-secondary" type="button" data-copy="${request.url}">${icon('link')}<span>Copy link</span></button>
    <button class="button button-secondary" type="button" data-share="${request.url}" data-share-title="TrustPhoto request" hidden>${icon('share')}<span>Share</span></button>
  </div>`;
  return layout(
    site,
    {
      title: 'A request for a verified photo — TrustPhoto',
      description: 'Someone asks for a photo taken in the TrustPhoto app. Open this link on your phone to take it.',
      path: `/r/${request.id}`,
      scripts: ['proof.js', 'request.js'],
      noindex: true,
    },
    html`<article class="prose request" data-request="${request.id}" data-open="${request.open ? 'true' : 'false'}">
  <h1>A request for a verified photo</h1>
  ${request.note
    ? html`<p class="request-note-label">The person who made this request wrote:</p>
  <blockquote class="request-note">${request.note}</blockquote>`
    : html`<p class="lead">Someone asks for a photo taken in the TrustPhoto app.</p>`}
  <p class="form-note">Made <time datetime="${request.createdAt}" data-local>${formatUtc(request.createdAt)}</time>.
    ${request.open ? html`It takes photos until <time datetime="${request.closesAt}" data-local>${formatUtc(request.closesAt)}</time>, at most ${REQUEST_MAX_PHOTOS}.` : ''}</p>
  ${request.open ? '' : html`<p class="notice" role="note">${icon('info')}<span>This request is closed. It takes no more photos.</span></p>`}

  ${
    // Before the first photo, the person who must take it comes first. After it, the photos do.
    !request.open ? photos : count > 0 ? [photos, take, send] : [take, photos, send]
  }
</article>`,
  );
}
