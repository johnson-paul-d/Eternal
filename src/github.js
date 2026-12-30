// Reads and writes the files of one private GitHub repository. Nothing else in the app knows that
// GitHub is where the quizzes and posters are kept.

const ABOUT = `# Saved quizzes

The quiz app keeps its quizzes here, so they are there wherever you sign in.

- \`quizzes\` holds one file for each quiz, and \`pictures\` holds their photos.
- Finished posters from the Photo Board are under **Releases**, in "Saved posters".
- **Keep this repository private.** The files contain the right answers.
- Every change is kept under **Commits**, so a quiz deleted by mistake can be brought back from there.
- The app looks after these files. There is no need to change anything here by hand.
`;
const COMMIT = 'mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }';

/** Something is wrong with the storage, in words for the host. With `retry`, waiting may be enough. */
export class StorageProblem extends Error {
  constructor(message, { retry = false, waitMs = 0, stale = false, status = 0 } = {}) {
    super(message);
    Object.assign(this, { retry, waitMs, stale, status });
  }
}

/**
 * `key` is a GitHub access key that may read and write the contents of the repository. `name` is the
 * repository's name, or "owner/name" if someone else owns it.
 */
export function openRepository({ key, name, api = 'https://api.github.com' }) {
  let home = null; // "/repos/owner/name"
  let branch = 'main';

  const noAccess = () => `The storage key cannot open the repository "${name}". Check that it exists, and that the key has access to it.`;
  const notAllowed = 'The storage key may not save anything. It needs the permission "Contents", set to "Read and write".';
  const tooFast = 'GitHub asks for a short break before it saves more.';

  function explain({ status, headers }, answer) {
    const used = headers.get('x-ratelimit-remaining') === '0';
    if (status === 429 || (status === 403 && (used || headers.get('retry-after') || /rate limit/i.test(answer)))) {
      const reset = used ? Number(headers.get('x-ratelimit-reset')) * 1000 - Date.now() : 0;
      const waitMs = Math.min(60 * 60_000, Math.max(Number(headers.get('retry-after')) * 1000, reset, 60_000));
      return new StorageProblem(tooFast, { retry: true, waitMs, status });
    }
    if (status === 401) return new StorageProblem('GitHub does not accept the storage key. Make a new one and put it in Render.', { status });
    if (status === 403) return new StorageProblem(notAllowed, { status });
    if (status === 404) return new StorageProblem(noAccess(), { status });
    return new StorageProblem(`GitHub has a problem at the moment (${status}).`, { retry: status >= 500, status });
  }

  async function call(address, { method = 'GET', body, type = 'application/json', raw = false, accept = raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', seconds = 20 } = {}) {
    let response;
    let answer;
    try {
      response = await fetch(address.startsWith('/') ? api + address : address, {
        method,
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: accept,
          'User-Agent': 'quiz-app', // GitHub insists on a name. Without a version it uses the oldest one it still supports.
          ...(body && { 'Content-Type': type }),
        },
        body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body),
        signal: AbortSignal.timeout(seconds * 1000),
      });
      answer = raw && response.ok ? Buffer.from(await response.arrayBuffer()) : await response.text();
      if (response.ok) return raw ? answer : JSON.parse(answer || 'null'); // Deleting has no answer.
    } catch {
      throw new StorageProblem('GitHub cannot be reached at the moment.', { retry: true });
    }
    throw explain(response, answer);
  }

  /**
   * The repository's own id, the newest commit, and every file as path -> id of its contents. Resolves to
   * null if nothing changed since the commit `known`. Prepares a repository that is still empty.
   */
  async function read(known) {
    if (known && await newest() === known) return null;
    home ??= `/repos/${name.includes('/') ? name : `${(await call('/user')).login}/${name}`}`;
    const about = await call(home);
    if (about.private !== true) throw new StorageProblem(`The repository "${name}" is public, so anyone could read the right answers. Make it private on GitHub, under Settings.`);
    branch = about.default_branch;
    const head = await newest().catch(async (error) => {
      if (error.status !== 409 && error.status !== 404) throw error; // Those mean that nothing is in it yet.
      const first = { method: 'PUT', body: { message: 'Get ready to save quizzes', content: Buffer.from(ABOUT).toString('base64') } };
      return call(`${home}/contents/README.md`, first).then(({ commit: made }) => made.sha, (problem) => {
        if (problem.status !== 409 && problem.status !== 422) throw problem;
        return newest(); // Another copy of the app did this at the same moment.
      });
    });
    const { tree } = await call(`${home}/git/trees/${head}?recursive=1`);
    return { id: String(about.id), head, files: new Map(tree.filter(({ type }) => type === 'blob').map(({ path, sha }) => [path, sha])) };
  }

  const newest = async () => (await call(`${home}/git/ref/heads/${encodeURI(branch)}`)).object.sha;
  const file = (id) => call(`${home}/git/blobs/${id}`, { raw: true, seconds: 40 });

  /** Writes and removes files in one go, on top of the commit `head`. Resolves to the new commit. */
  async function commit({ head, message, write, remove }) {
    const { data, errors } = await call('/graphql', {
      method: 'POST',
      seconds: 60,
      body: {
        query: COMMIT,
        variables: {
          input: {
            branch: { repositoryNameWithOwner: home.slice('/repos/'.length), branchName: branch },
            message: { headline: message },
            expectedHeadOid: head,
            fileChanges: {
              additions: write.map(({ path, data: bytes }) => ({ path, contents: bytes.toString('base64') })),
              deletions: remove.map((path) => ({ path })),
            },
          },
        },
      },
    });
    const made = data?.createCommitOnBranch?.commit?.oid;
    if (made) return made;
    const { type = '', message: reason = 'no reason given' } = errors?.[0] ?? {};
    if (type === 'STALE_DATA' || /expected branch to point to/i.test(reason)) throw new StorageProblem('The storage was changed somewhere else at the same moment.', { retry: true, stale: true });
    if (type === 'RATE_LIMITED') throw new StorageProblem(tooFast, { retry: true, waitMs: 60_000 });
    if (type === 'NOT_FOUND') throw new StorageProblem(noAccess());
    if (/FORBIDDEN|SCOPES/.test(type) || /not accessible/i.test(reason)) throw new StorageProblem(notAllowed);
    console.warn(`GitHub did not save: ${type} ${reason}`);
    throw new StorageProblem('GitHub could not save this just now.', { retry: true });
  }

  /**
   * A set of finished files, attached to the repository as a release named `tag`. They are not part of
   * its history: adding one is not a commit, and a deleted one is really gone.
   */
  function attachments({ tag, title, about }) {
    let release = null; // { id, upload }

    async function open() {
      if (release) return release;
      await read(); // Finds the repository, and prepares one that is still empty.
      const find = () => call(`${home}/releases/tags/${tag}`);
      const found = await find().catch((error) => {
        if (error.status !== 404) throw error;
        return call(`${home}/releases`, { method: 'POST', body: { tag_name: tag, name: title, body: about, make_latest: 'false' } })
          .catch((problem) => { if (problem.status === 422) return find(); throw problem; }); // Another copy of the app was first.
      });
      release = { id: found.id, upload: found.upload_url.replace(/\{.*$/, '') };
      return release;
    }
    /** Starts afresh if someone deleted the release on GitHub. */
    async function inside(work) {
      const known = release;
      try { return await work(await open()); } catch (error) {
        if (!known || error.status !== 404) throw error;
        release = null;
        return work(await open());
      }
    }

    return {
      list: () => inside(async ({ id }) => {
        const all = [];
        for (let page = 1; all.length === (page - 1) * 100; page++) all.push(...await call(`${home}/releases/${id}/assets?per_page=100&page=${page}`));
        return all.map(({ id: file, name: fileName, state }) => ({ id: file, name: fileName, complete: state === 'uploaded' }));
      }),
      /** Resolves to null if the file is gone. */
      get: (file) => call(`${home}/releases/assets/${file}`, { raw: true, accept: 'application/octet-stream', seconds: 60 })
        .catch((error) => { if (error.status === 404) return null; throw error; }),
      /** Resolves to the new file's id. */
      add: (fileName, type, data) => inside(async ({ upload }) => {
        if ((await call(home)).private !== true) throw new StorageProblem(`The repository "${name}" is public, so anyone could see the posters. Make it private on GitHub, under Settings.`);
        return (await call(`${upload}?name=${encodeURIComponent(fileName)}`, { method: 'POST', body: data, type, seconds: 90 })).id;
      }),
      remove: (file) => call(`${home}/releases/assets/${file}`, { method: 'DELETE' }).catch((error) => { if (error.status !== 404) throw error; }),
    };
  }

  return { read, file, commit, attachments };
}
