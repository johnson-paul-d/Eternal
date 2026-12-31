// A stand-in for GitHub that follows its documented rules, for tests. It keeps one repository in memory.
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

const idOf = (data) => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');

/**
 * Starts the stand-in. Tests can look at `files` and `commits`, change `isPrivate`, and make it
 * misbehave with fail({ status, headers, body, times, only }). With `loseAnswers`, that many changes are
 * made, but the app never hears that it worked.
 */
export async function startGitHub({ key = 'good-key', name = 'eternal-quizzes', files = {} } = {}) {
  const github = { key, name, id: Math.floor(Math.random() * 1e9), files: new Map(), blobs: new Map(), commits: [], releases: [], attachments: new Map(), isPrivate: true, canWrite: true, branch: 'main', delay: 0, loseAnswers: 0, calls: [] };
  let failures = null;
  github.fail = (how) => { failures = how && { times: Infinity, only: () => true, ...how }; };
  /** Changes files the way a person would on github.com. A missing value deletes the file. */
  github.edit = (changes, message = 'Edited by hand') => {
    for (const [path, value] of Object.entries(changes)) {
      if (value === undefined) { github.files.delete(path); continue; }
      const data = Buffer.from(value);
      github.files.set(path, data);
      github.blobs.set(idOf(data), data);
    }
    return add({ message });
  };
  /** Every commit remembers all files as they were, like the real thing. */
  const add = (commit) => {
    github.commits.push({ id: randomBytes(20).toString('hex'), files: new Map(github.files), ...commit });
    return github.commits.at(-1).id;
  };
  const head = () => github.commits.at(-1)?.id;
  if (Object.keys(files).length) github.edit(files);

  function answer(method, url, body, raw) {
    const home = `/repos/tester/${name}`;
    const { pathname, searchParams } = new URL(url, 'http://github.test');
    if (method === 'GET' && pathname === '/user') return [200, { login: 'tester' }];
    if (method === 'GET' && pathname === home) return [200, { id: github.id, name, private: github.isPrivate, default_branch: github.branch }];
    if (method === 'GET' && pathname === `${home}/git/ref/heads/${github.branch}`) return head() ? [200, { ref: `refs/heads/${github.branch}`, object: { sha: head(), type: 'commit' } }] : [409, { message: 'Git Repository is empty.' }];
    if (method === 'PUT' && pathname === `${home}/contents/README.md`) {
      if (!github.canWrite) return [403, { message: 'Resource not accessible by personal access token' }];
      if (!body.message || github.files.has('README.md')) return [422, { message: 'Invalid request. "sha" wasn\'t supplied.' }];
      return [201, { commit: { sha: github.edit({ 'README.md': Buffer.from(body.content, 'base64').toString() }, body.message) } }];
    }
    if (method === 'GET' && pathname.startsWith(`${home}/git/trees/`)) {
      const { id, files } = github.commits.find((c) => c.id === pathname.split('/').at(-1)) ?? {};
      if (!id || searchParams.get('recursive') !== '1') return [404, { message: 'Not Found' }];
      const folders = [...new Set([...files.keys()].filter((path) => path.includes('/')).map((path) => path.split('/')[0]))];
      return [200, { sha: id, truncated: false, tree: [
        ...folders.map((path) => ({ path, mode: '040000', type: 'tree', sha: 'f'.repeat(40) })),
        ...[...files].map(([path, data]) => ({ path, mode: '100644', type: 'blob', sha: idOf(data), size: data.length })),
      ] }];
    }
    if (method === 'GET' && pathname.startsWith(`${home}/git/blobs/`)) {
      const data = github.blobs.get(pathname.split('/').at(-1));
      if (!data) return [404, { message: 'Not Found' }];
      return [200, raw ? data : { content: data.toString('base64'), encoding: 'base64' }];
    }
    if (method === 'POST' && pathname === '/graphql') return [200, commit(body)];
    if (pathname.startsWith(`${home}/releases`)) return release(method, pathname.slice(`${home}/releases`.length), searchParams, body);
    return [404, { message: 'Not Found' }];
  }

  /** Releases and the files attached to them. */
  function release(method, path, query, body) {
    const shown = ({ id, name, data }) => ({ id, name, state: data.length ? 'uploaded' : 'starter', size: data.length });
    const file = github.attachments.get(Number(path.match(/^\/assets\/(\d+)$/)?.[1]));
    const inRelease = github.releases.find(({ id }) => path === `/${id}/assets`);
    if (method !== 'GET' && !github.canWrite) return [403, { message: 'Resource not accessible by personal access token' }];
    if (method === 'POST' && path === '') {
      if (!head()) return [422, { message: 'Repository is empty.' }];
      if (github.releases.some(({ tag }) => tag === body.tag_name)) return [422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] }];
      github.releases.push({ id: 700 + github.releases.length + github.attachments.size, tag: body.tag_name });
      return release('GET', `/tags/${body.tag_name}`);
    }
    if (method === 'GET' && path.startsWith('/tags/')) {
      const found = github.releases.find(({ tag }) => path === `/tags/${tag}`);
      return found ? [200, { id: found.id, tag_name: found.tag, upload_url: `${github.api}/repos/tester/${name}/releases/${found.id}/assets{?name,label}` }] : [404, { message: 'Not Found' }];
    }
    if (method === 'GET' && inRelease) {
      const [size, page] = [Number(query.get('per_page') ?? 30), Number(query.get('page') ?? 1)];
      return [200, [...github.attachments.values()].slice((page - 1) * size, page * size).map(shown)];
    }
    if (method === 'POST' && inRelease) {
      if (!Buffer.isBuffer(body) || !/^[\w.-]+$/.test(query.get('name'))) return [400, { message: 'Bad request' }];
      if ([...github.attachments.values()].some((other) => other.name === query.get('name'))) return [422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] }];
      const made = { id: Math.floor(Math.random() * 1e12), name: query.get('name'), data: body };
      github.attachments.set(made.id, made);
      return [201, shown(made)];
    }
    // A download is passed on to another address, which refuses anyone who still sends the key.
    if (method === 'GET' && file) return [302, { message: 'Found' }, { location: `${github.api.replace('localhost', '127.0.0.1')}/signed/${file.id}` }];
    if (method === 'DELETE' && file) { github.attachments.delete(file.id); return [204, null]; }
    return [404, { message: 'Not Found' }];
  }

  function commit({ query, variables: { input } }) {
    const refuse = (type, message) => ({ data: { createCommitOnBranch: null }, errors: [{ type, path: ['createCommitOnBranch'], message }] });
    const { branch, message, expectedHeadOid, fileChanges: { additions = [], deletions = [] } } = input;
    if (!/^mutation \(\$input: CreateCommitOnBranchInput!\)/.test(query) || !message.headline || branch.branchName !== github.branch) return refuse('ARGUMENT', 'Something is missing');
    if (branch.repositoryNameWithOwner !== `tester/${name}`) return refuse('NOT_FOUND', 'Could not resolve to a Repository');
    if (!github.canWrite) return refuse('FORBIDDEN', 'Resource not accessible by personal access token');
    if (expectedHeadOid !== head()) return refuse('STALE_DATA', `Expected branch to point to "${head()}" but it did not. Pull and try again.`);
    for (const { path } of deletions) if (!github.files.has(path)) return refuse('UNPROCESSABLE', `A path was requested for deletion which does not exist as of commit oid \`${head()}\``);
    for (const { path } of deletions) github.files.delete(path);
    for (const { path, contents } of additions) {
      const data = Buffer.from(contents, 'base64');
      if (data.toString('base64') !== contents) return refuse('ARGUMENT', 'contents is not base64');
      github.files.set(path, data);
      github.blobs.set(idOf(data), data);
    }
    add({ message: message.headline, added: additions.map((a) => a.path), deleted: deletions.map((d) => d.path) });
    return { data: { createCommitOnBranch: { commit: { oid: head() } } } };
  }

  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const call = `${req.method} ${req.url}`;
    github.calls.push(call);
    if (github.delay) await new Promise((resolve) => setTimeout(resolve, github.delay));
    let result;
    let headers = {};
    if (failures && failures.times > 0 && failures.only(call)) {
      failures.times -= 1;
      if (failures.drop) { req.socket.destroy(); return; }
      result = [failures.status, failures.body ?? { message: 'Failing on purpose' }];
      headers = failures.headers ?? {};
    } else if (req.url.startsWith('/signed/')) {
      const file = github.attachments.get(Number(req.url.split('/').at(-1)));
      result = file && !req.headers.authorization ? [200, file.data] : [400, { message: 'Only one way of signing in is allowed' }];
    } else if (!req.headers['user-agent']) result = [403, { message: 'Request forbidden by administrative rules.' }];
    else if (req.headers.authorization !== `Bearer ${github.key}`) result = [401, { message: 'Bad credentials' }];
    else {
      const sent = Buffer.concat(parts);
      const isFile = /\/releases\/\d+\/assets/.test(req.url);
      result = answer(req.method, req.url, sent.length ? (isFile ? sent : JSON.parse(sent)) : null, /\.raw/.test(req.headers.accept));
      if (/\/releases\/assets\//.test(req.url) && req.method === 'GET' && req.headers.accept !== 'application/octet-stream') result = [200, { message: 'Only its description' }];
    }
    const [status, body, extra] = result;
    if (req.method === 'POST' && github.loseAnswers > 0) { github.loseAnswers -= 1; req.socket.destroy(); return; }
    res.writeHead(status, { 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json', ...headers, ...extra });
    res.end(Buffer.isBuffer(body) ? body : body === null ? undefined : JSON.stringify(body));
  });
  server.listen(0);
  await once(server, 'listening');
  github.api = `http://localhost:${server.address().port}`;
  /** Settings for createApp. Everything happens much faster than in real life. */
  github.storage = { key, name, api: github.api, gapMs: 40, gatherMs: 5, retryMs: 20 };
  github.quizzes = () => Object.fromEntries([...github.files].filter(([path]) => path.startsWith('quizzes/')).map(([path, data]) => [path.slice(8, -5), JSON.parse(data)]));
  github.photos = () => [...github.files.keys()].filter((path) => path.startsWith('pictures/'));
  /** Deletes the repository and makes a new, empty one with the same name. */
  github.startOver = () => { github.id += 1; github.files.clear(); github.blobs.clear(); github.commits.length = 0; github.releases.length = 0; github.attachments.clear(); };
  github.stop = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return github;
}
