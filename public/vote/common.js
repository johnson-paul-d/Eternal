// Small helpers shared by the two voting pages.

export const randomHex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
export const spaced = (code) => `${code.slice(0, 3)} ${code.slice(3)}`;

/** Connects to the voting server, and covers the page whenever the line is down. */
export function connectToVote() {
  const socket = window.io('/vote', { reconnectionDelay: 500, reconnectionDelayMax: 3000, timeout: 20_000 });
  const cover = document.getElementById('connecting');
  let slow;
  const show = () => {
    cover.hidden = false;
    clearTimeout(slow);
    slow = setTimeout(() => cover.classList.add('is-slow'), 4000);
  };
  const hide = () => {
    clearTimeout(slow);
    cover.classList.remove('is-slow');
    cover.hidden = true;
  };
  show();
  socket.on('connect', hide);
  socket.on('disconnect', show);

  /** Sends a message and resolves to the reply, or to an error reply if none comes back. */
  const ask = async (event, payload = {}, wait = 8000) => {
    try { return await socket.timeout(wait).emitWithAck(event, payload); } catch {
      return { ok: false, offline: true, error: 'The server did not reply. Check your connection and try again.' };
    }
  };

  // A phone that was locked can come back holding a dead connection. Check, and reconnect if so.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!socket.connected) { socket.connect(); return; }
    socket.timeout(3000).emit('ping:check', {}, (error) => { if (error) socket.disconnect().connect(); });
  });
  return { socket, ask };
}
