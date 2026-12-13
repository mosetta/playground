import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const [target, site = 'playground'] = process.argv.slice(2);
const domain = target === 'stage-cf' ? 'mosetta.dev' : target === 'stage-vps' ? 'mosetta.link' : null;
if (!domain || !/^playground(?:-[a-z0-9]+)?$/.test(site)) throw new Error('Choose a stage and a dedicated playground site');
const token = process.env.MOSETTA_TOKEN;
if (!token) throw new Error('Set MOSETTA_TOKEN for the selected site');
const origin = 'https://' + site + '.' + domain;
let id = 0;

/** @param {string} method @param {object} params */
async function rpc(method, params) {
  const response = await fetch('https://api.' + domain + '/mcp', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
    headers: {
      authorization: 'Bearer ' + token, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  if (!response.ok) throw new Error(method + ' HTTP ' + response.status);
  const text = await response.text();
  const data = text.trimStart().startsWith('{') ? text : text.split('\n').find(line => line.startsWith('data:'))?.slice(5);
  const envelope = JSON.parse(data || '{}');
  if (envelope.error || !envelope.result) throw new Error('MCP request failed: ' + method);
  return envelope.result;
}

/** @param {string} name @param {object} args */
async function call(name, args) {
  const send = () => rpc('tools/call', { name, arguments: name === 'list_sites' ? {} : { site, ...args } });
  let result;
  try {
    result = await send();
  } catch (error) {
    if (!(error instanceof Error && error.message.endsWith('HTTP 503')) || !['list_sites', 'list_pages', 'read_page'].includes(name)) throw error;
    await delay(1500);
    result = await send();
  }
  if (result.isError) {
    const message = result.content[0]?.text || '';
    const code = message.match(/"code"\s*:\s*"([A-Z_]+)"/)?.[1] ?? 'MCP_ERROR';
    throw new Error(name + ' failed for ' + site + ' (' + code + ')');
  }
  return JSON.parse(result.content[0].text);
}

await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'playground', version: '1' } });
const response = await fetch('https://code.' + domain + '/projects/platform/index.json', { redirect: 'error' });
if (!response.ok) throw new Error('Cannot read the stage catalog');
const { palettes } = await response.json();
const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const editor = palettes['@mosetta/editor'].latest;
for (const name of ['ui-kit-react', 'blog-kit', 'i18n-kit']) {
  const pkg = '@mosetta/' + name;
  if (!palettes[pkg].versions.includes(dependencies[pkg])) throw new Error('Publish ' + pkg + ' first');
}

// Workbench routes belong to the host. Only the sample content is managed by this project.
const project = (await call('list_sites', {})).find((/** @type {{site:string}} */ item) => item.site === site);
if (!project?.namespace) throw new Error('No access to playground site');
const references = new Map();
for (const [kind, names] of /** @type {const} */ ([['prefabs', ['theme', 'blogLayout']], ['pages', ['firstPost', 'blog', 'home']]])) {
  const current = await call('list_pages', { kind });
  for (const name of names) {
    const key = { kind, name };
    const prior = current.find((/** @type {{name:string}} */ p) => p.name === name);
    if (prior?.locked || prior?.drafts.length) throw new Error('Resolve drafts or locks on ' + name + ' first');
    const base = kind + '/' + name + '/';
    const meta = JSON.parse(readFileSync(base + (kind === 'pages' ? 'page' : 'prefab') + '.json', 'utf8'));
    const doc = JSON.parse(readFileSync(base + 'versions/' + meta.live + '.json', 'utf8'), (field, value) => {
      if (!['reference', 'fallback'].includes(field) || typeof value !== 'string') return value;
      if (value.startsWith('playground@live/')) return references.get(value.split('/')[1]) ?? value;
      return value.replace(/^@mosetta\/editor@[\d.]+\//, '@mosetta/editor@' + editor + '/');
    });
    const data = kind === 'pages' ? doc : doc.root;
    if (prior) {
      const { page } = await call('read_page', { ...key, format: 'full' });
      if (kind === 'prefabs') {
        references.set(name, project.namespace + '@live/' + name + '/prefab');
        data.id = page.id;
        data.pattern = page.pattern;
      }
      if (isDeepStrictEqual(page, data)) continue;
    }
    const draft = prior ? await call('create_draft', { ...key, target: prior.target })
      : kind === 'prefabs' ? await call('create_prefab', { name, scopeId: 'common', children: data.children })
        : await call('create_page', { name, scopeId: 'common', pattern: data.pattern, preset: false, children: data.children, meta: data.meta });
    const mutation = { ...key, target: draft.target, draftId: draft.draftId };
    try {
      if (draft.reference) references.set(name, draft.reference);
      if (kind === 'pages' || prior) {
        const read = () => call('read_page', { ...key, draftId: draft.draftId, format: 'full' });
        const { seq } = await read();
        const save = () => call('save_draft', { ...mutation, page: data, seq });
        try {
          await save();
        } catch (error) {
          if (!(error instanceof Error && error.message.endsWith('HTTP 503'))) throw error;
          // A lost response can follow a committed save. Never overwrite another revision.
          await delay(1500);
          const held = await read();
          if (held.seq === seq) await save();
          else if (held.seq !== seq + 1 || !isDeepStrictEqual(held.page, data)) throw error;
        }
      }
      await call('publish_page', { ...mutation, title: 'Playground ' + name });
      console.log('Published', kind, name);
    } catch (error) {
      await call('discard_draft', mutation);
      throw error;
    }
  }
}

for (const [route, marker] of [['/', 'Mosetta Playground'], ['/blog', 'Blog'], ['/blog/first-post', 'Present Perfect']]) {
  const res = await fetch(origin + route, { redirect: 'error' });
  if (res.status !== 200 || !(await res.text()).includes(marker)) throw new Error('Check the published page ' + route);
  console.log(origin + route, res.status);
}
