// Pictures are text inside a quiz ("data:...") until they are on the server. From then on a short link is enough.

const links = new Map(); // picture -> its link

/** The link a picture gets on the server. It is worked out from the picture itself, so it is known in advance. */
export async function linkOf(picture) {
  if (!picture.startsWith('data:') || !globalThis.crypto?.subtle) return picture;
  if (!links.has(picture)) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(picture));
    links.set(picture, `/picture/${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)}`);
  }
  return links.get(picture);
}

/**
 * Turns a link back into the picture itself. Resolves to null if it does not exist any more, and fails
 * if it cannot be fetched right now. With `cache: 'force-cache'`, one that this browser has shown before
 * is found even if the server lost it.
 */
export async function pictureFrom(link, cache = 'default') {
  const response = await fetch(link, { cache });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('A picture could not be loaded.');
  const reader = new FileReader();
  const done = new Promise((resolve) => { reader.onload = resolve; });
  reader.readAsDataURL(await response.blob());
  await done;
  return reader.result;
}
