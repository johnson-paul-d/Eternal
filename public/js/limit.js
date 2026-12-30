/** Lets only so many jobs run at the same time. The others wait their turn. */
export function limit(most) {
  let running = 0;
  const queue = [];
  return async (job) => {
    if (running >= most) await new Promise((resolve) => queue.push(resolve));
    running += 1;
    try { return await job(); } finally { running -= 1; queue.shift()?.(); }
  };
}
