import { describe, expect, it } from 'vitest';
import { INCONCLUSIVE_NOTE, PROOF_LIMITS, REQUEST_LIMITS, REQUEST_SEES_NOTE, TEST_PROOF_NOTE, type PhotoRequest, type PublicPhoto } from '@trustphoto/shared';
import { html, raw } from '../html';
import { formatDelay, formatUtc, renderHome, renderNotFound, renderPrivacy, renderProof, renderRequest, renderRequestForm } from '../index';

const site = { baseUrl: 'https://trustphoto.test', appStoreUrl: null, playStoreUrl: null, operator: 'Example Oy', contactEmail: 'privacy@example.com', visionProvider: 'Example Vision, in the EU' };
const photo: PublicPhoto = {
  id: 'Abc123Def456',
  url: 'https://trustphoto.test/p/Abc123Def456',
  imageUrl: 'https://trustphoto.test/i/Abc123Def456.jpg',
  receivedAt: '2026-11-24T14:03:00.000Z',
  device: '<img src=x onerror=alert(1)>',
  width: 1600,
  height: 1200,
  isTest: false,
  checks: [
    { key: 'device', state: 'passed' },
    { key: 'motion', state: 'inconclusive' },
  ],
};

describe('html', () => {
  it('escapes every value and keeps trusted markup', () => {
    expect(html`<p title="${'"x"'}">${'<b>'}${raw('<i>ok</i>')}${['a', '&']}</p>`.value).toBe('<p title="&quot;x&quot;">&lt;b&gt;<i>ok</i>a&amp;</p>');
  });
});

describe('proof page', () => {
  it('escapes the phone label the phone reported', () => {
    const page = renderProof(site, photo);
    expect(page).not.toContain('<img src=x');
    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('shows UTC time, link preview tags and each check state', () => {
    const page = renderProof(site, photo);
    expect(formatUtc(photo.receivedAt)).toBe('24 Nov 2026, 14:03 UTC');
    expect(page).toContain('24 Nov 2026, 14:03 UTC');
    expect(page).toContain('<meta property="og:image" content="https://trustphoto.test/i/Abc123Def456/preview.jpg">');
    expect(page).toContain('Passed');
    expect(page).toContain('No clear result');
    expect(page).toContain('A phone camera took this photo.');
  });

  it('never presents a test proof as verified', () => {
    // As the server makes them: a test proof has no passed device check.
    const page = renderProof(site, { ...photo, isTest: true, checks: [{ key: 'device', state: 'inconclusive' }] });
    expect(page).toContain('This is not a real proof.');
    expect(page).not.toContain('badge-verified');
    expect(page).not.toContain('data-copy');
    expect(page).toContain('brand-mark neutral');
    expect(page).toContain('favicon-test.svg');
    expect(page).not.toContain('og:image');
    expect(page).toContain(TEST_PROOF_NOTE);
    expect(page).not.toContain(INCONCLUSIVE_NOTE);
    expect(page).toContain('Did not run');
  });

  it('says what a proof cannot show, and that it covers only the photo on the page', () => {
    const page = renderProof(site, photo);
    expect(page).toContain(PROOF_LIMITS);
    expect(page).toContain('This proof is only for the photo on this page.');
  });

  it('explains "No clear result" only when a check has one', () => {
    expect(renderProof(site, photo)).toContain(INCONCLUSIVE_NOTE);
    expect(renderProof(site, { ...photo, checks: [{ key: 'device', state: 'passed' }] })).not.toContain(INCONCLUSIVE_NOTE);
  });

  it('warns a reader who came from a similar match that their file is a different file', () => {
    expect(renderProof(site, photo, { fromSimilar: true })).toContain('Your file is not this file.');
    expect(renderProof(site, photo)).not.toContain('Your file is not this file.');
  });
});

describe('privacy page', () => {
  it('names the vision provider when there is one, and says nothing about a vision check when there is none', () => {
    expect(renderPrivacy(site)).toContain('our vision provider, Example Vision, in the EU.');
    expect(renderPrivacy({ ...site, visionProvider: null })).not.toContain('vision provider');
  });

  it('names the operator and the address for removal, and lists what is kept', () => {
    const page = renderPrivacy(site);
    expect(page).toContain('Example Oy runs TrustPhoto');
    expect(page).toContain('mailto:privacy@example.com');
    expect(page).toContain('What we keep, and for how long');
  });
});

describe('request pages', () => {
  const released = { ...site, playStoreUrl: 'https://play.google.com/store/apps/details?id=x' };
  const request: PhotoRequest = {
    id: 'Req4567890abcdEF',
    url: 'https://trustphoto.test/r/Req4567890abcdEF',
    note: '<script>alert(1)</script> the front',
    createdAt: '2026-11-24T13:51:00.000Z',
    closesAt: '2026-12-01T13:51:00.000Z',
    open: true,
    photos: [],
    removed: 0,
  };

  it('says how long after the request a photo came, rounded down', () => {
    expect(formatDelay(59_000)).toBe('less than a minute');
    expect(formatDelay(60_000)).toBe('1 minute');
    expect(formatDelay(12 * 60_000 + 59_000)).toBe('12 minutes');
    expect(formatDelay(60 * 60_000)).toBe('1 hour');
    expect(formatDelay(47 * 3_600_000)).toBe('47 hours');
    expect(formatDelay(3 * 86_400_000 + 5)).toBe('3 days');
  });

  it('shows the note as text of the requester, never as markup', () => {
    const page = renderRequest(released, request);
    expect(page).not.toContain('<script>alert(1)</script>');
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt; the front');
    expect(page).toContain('The person who made this request wrote:');
  });

  it('tells the person who takes the photo who will see it, and what a proof does not show', () => {
    const page = renderRequest(released, request);
    expect(page).toContain(REQUEST_SEES_NOTE);
    expect(page).toContain(REQUEST_LIMITS);
    expect(page).toContain(PROOF_LIMITS);
    expect(page).toContain('href="trustphoto://r/Req4567890abcdEF"');
    expect(page).toContain('<meta name="robots" content="noindex">');
  });

  it('states the time between the request and each photo, from the two server times', () => {
    const page = renderRequest(released, { ...request, photos: [photo] });
    expect(page).toContain('12 minutes after this request was made.');
    expect(page).toContain('badge-verified');
    expect(page).toContain('href="/p/Abc123Def456"');
  });

  it('never shows a test proof as verified', () => {
    const page = renderRequest(released, { ...request, photos: [{ ...photo, isTest: true }] });
    expect(page).toContain('Test proof');
    expect(page).toContain('It is not a real proof.');
    expect(page).not.toContain('badge-verified');
  });

  it('puts the way to answer first while there is no photo, and the photos first after that', () => {
    const empty = renderRequest(released, request);
    expect(empty.indexOf('Take the photo')).toBeLessThan(empty.indexOf('id="photos-title"'));
    expect(empty).toContain('data-state="0:0"');
    expect(empty).toContain('If nothing happens, the app is not on this phone.');
    const withPhoto = renderRequest(released, { ...request, photos: [photo], removed: 2 });
    expect(withPhoto.indexOf('id="photos-title"')).toBeLessThan(withPhoto.indexOf('Take the photo'));
    expect(withPhoto).toContain('data-state="1:2"');
    expect(withPhoto).toContain('<h2 id="send" tabindex="-1">Send this link</h2>');
  });

  it('a closed request offers no way to add a photo', () => {
    const page = renderRequest(released, { ...request, open: false });
    expect(page).toContain('This request is closed.');
    expect(page).not.toContain('trustphoto://');
    expect(page).not.toContain('data-copy');
    expect(page).toContain('data-open="false"');
  });

  it('says that the app is not out yet, where a request is made and where it is answered', () => {
    const notOut = 'The app is not in the app stores yet.';
    expect(renderRequestForm(site)).toContain(notOut);
    expect(renderRequest(site, request)).toContain(notOut);
    expect(renderRequestForm(released)).not.toContain(notOut);
    expect(renderRequest(released, request)).not.toContain(notOut);
  });

  it('the form says who can see a request', () => {
    const page = renderRequestForm(released);
    expect(page).toContain('Anyone who has the link can read the request, see its photos and add a photo.');
    expect(page).toContain('The other person sees this text.');
  });
});

describe('not found', () => {
  it('names a missing request on request links', () => {
    expect(renderNotFound(site, '/r/x', 'request')).toContain('This request is not available.');
  });

  it('blames a missing proof only on proof links', () => {
    expect(renderNotFound(site, '/p/x', 'proof')).toContain('This proof is not available.');
    expect(renderNotFound(site, '/about')).toContain('This page is not available.');
  });
});

describe('home page', () => {
  it('before release, offers Check a photo and no Get section; after, the store links', () => {
    const before = renderHome(site);
    expect(before).toContain('coming soon');
    expect(before).not.toContain('id="get"');
    expect(before).toContain('href="#check"');
    const withStores = renderHome({ ...site, appStoreUrl: 'https://apps.apple.com/app/id1', playStoreUrl: null });
    expect(withStores).toContain('href="https://apps.apple.com/app/id1"');
    expect(withStores).not.toContain('Get it for Android');
  });
});
