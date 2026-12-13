import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

/** @param {string} file */
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const { dependencies } = read('package.json');

test('only published packages are needed for every live page and prefab', () => {
  const routes = new Set();
  for (const file of globSync(['pages/*/page.json', 'prefabs/*/prefab.json'])) {
    const [kind, name] = file.split('/');
    const doc = read(join(kind, name, 'versions', read(file).live + '.json'));
    if (kind === 'pages') {
      assert.ok(doc.pattern.startsWith('/') && !routes.has(doc.pattern), file);
      routes.add(doc.pattern);
      if (doc.pattern === '/') {
        assert.match(JSON.stringify(doc), /Mosetta Playground/);
        assert.doesNotMatch(JSON.stringify(doc), /\bNew site\b|Your site is ready|Open the editor at \/workbench to change this page/i);
      }
    }
    for (const match of JSON.stringify(doc).matchAll(/"(?:reference|fallback)":"(.+?)@([^/]+)\/([^"/]+)/g)) {
      const [, pkg, version, tile] = match;
      if (pkg === 'playground') {
        assert.equal(version, 'live');
        assert.ok(existsSync('prefabs/' + tile + '/prefab.json'), tile);
      } else {
        const path = 'node_modules/' + pkg;
        assert.equal(read(path + '/package.json').version, dependencies[pkg]);
        if (version !== 'live') assert.equal(version, dependencies[pkg], file);
        assert.ok(existsSync(join(path, version === 'live' ? 'prefabs' : 'tiles', tile)), match[0]);
      }
    }
  }
  for (const route of ['/', '/blog', '/blog/first-post', '/workbench/{...rest}']) assert.ok(routes.has(route), route);
});

test('the npm CLI renders the sandbox and blog with both example prefabs', () => {
  const out = mkdtempSync(join(tmpdir(), 'mosetta-playground-'));
  try {
    execFileSync('mosetta', ['build', '--root', '.', '--out', out, '--standalone'], { stdio: 'inherit' });
    for (const source of globSync(['pages/*/versions/*.json', 'prefabs/*/versions/*.json'])) {
      JSON.parse(readFileSync(source, 'utf8'), (_, node) => {
        if (!node?.reference?.match(/^@mosetta\/(ui-kit-react|blog-kit|i18n-kit)@/)) return node;
        const tile = node.reference.split('/').at(-1);
        const descriptor = read(join(out, 'public', node.reference, tile + '.component.json'));
        for (const key of descriptor.settings?.required ?? []) {
          assert.ok(Object.hasOwn(node.settings ?? {}, key), source + ': ' + tile + ' needs ' + key);
        }
        return node;
      });
    }
    const files = globSync('**/*.html', { cwd: join(out, 'public') });
    const html = files.map(file => readFileSync(join(out, 'public', file), 'utf8')).join('\n');
    assert.match(html, /Mosetta Playground/);
    assert.match(html, /Present Perfect or Past Simple/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
