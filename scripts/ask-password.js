import { createInterface } from 'node:readline';

/** Asks for a password in the terminal, showing a star for each character. */
export function askPassword(label, { input = process.stdin, output = process.stdout, quit = () => process.exit(130) } = {}) {
  // Piped in rather than typed: read one line.
  if (!input.isTTY) {
    return new Promise((resolve) => {
      const lines = createInterface({ input });
      lines.once('line', (line) => { resolve(line); lines.close(); });
      lines.once('close', () => resolve(''));
    });
  }
  return new Promise((resolve) => {
    let typed = [];
    output.write(label);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    const finish = () => {
      input.off('data', read);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
    };
    const read = (chunk) => {
      if (chunk.startsWith('\u001b')) return; // Arrow keys and the like.
      for (const key of chunk) {
        if (key === '\r' || key === '\n') { finish(); resolve(typed.join('')); return; }
        if (key === '\u0003') { finish(); quit(); return; } // Ctrl+C
        if (key === '\u007f' || key === '\b') {
          if (typed.length) { typed.pop(); output.write('\b \b'); }
        } else if (key >= ' ') { typed.push(key); output.write('*'); }
      }
    };
    input.on('data', read);
  });
}
