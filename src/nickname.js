export const MAX_NICKNAME = 20;

/** Tidies a nickname. Returns { name } or { error } with a message for the player. */
export function cleanNickname(raw) {
  if (typeof raw !== 'string' || raw.length > 500) return { error: 'Enter a nickname.' };
  const name = raw
    .normalize('NFKC')
    // Drop control characters and invisible direction marks that could garble the shared screen.
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Joiners alone would look blank, so a name needs at least one visible character.
  if (!name.replace(/[\u200c\u200d\ufe0f\u3164\u115f\u1160]/g, '').trim()) return { error: 'Enter a nickname.' };
  if ([...name].length > MAX_NICKNAME) return { error: `Use ${MAX_NICKNAME} characters or fewer for your nickname.` };
  return { name };
}

export const nicknameKey = (name) => name.toLowerCase();
