import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = resolve(root, 'skills/persistent-mode');
const TOOLS = ['persistent_complete', 'persistent_rest', 'persistent_limit'];

test('the distributable is one self-contained, portable skill', async () => {
  assert.deepEqual(await readdir(resolve(root, 'skills')), ['persistent-mode']);
  const tracked = execFileSync('git', ['ls-files', 'skills/persistent-mode'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((file) => file.split('/')[2]);
  assert.deepEqual([...new Set(tracked)].sort(), ['.claude-plugin', 'SKILL.md', 'hooks', 'skills', 'types']);
  const text = await readFile(resolve(directory, 'SKILL.md'), 'utf8');
  const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(header, 'skill needs YAML frontmatter');
  assert.match(header[1], /^name: persistent-mode$/m);
  assert.match(header[1], /^description: .+$/m);
  // A plain YAML scalar: the installer skips a skill whose header does not parse.
  for (const line of header[1].split(/\r?\n/)) {
    const value = line.slice(line.indexOf(':') + 1).trim();
    assert.doesNotMatch(value, /: |^["'{[]/, `YAML-safe value: ${line}`);
  }
  assert.match(header[1], /^license: MIT$/m);
  for (const tool of TOOLS) assert.ok(text.includes(tool), `SKILL.md names ${tool}`);
});

test('the Claude Code plugin beside the skill is complete and portable', async () => {
  const plugin = JSON.parse(await readFile(resolve(directory, '.claude-plugin/plugin.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  assert.equal(plugin.name, 'persistent-mode');
  assert.equal(plugin.version, manifest.version);
  assert.equal(plugin.license, 'MIT');
  assert.ok((await stat(resolve(directory, plugin.types))).isFile());
  const hooks = JSON.parse(await readFile(resolve(directory, 'hooks/hooks.json'), 'utf8'));
  assert.deepEqual(hooks.modules, ['./register.tsx']);
  const source = await readFile(resolve(directory, 'hooks/register.tsx'), 'utf8');
  for (const tool of TOOLS) assert.ok(source.includes(`mcp__persistent-mode__${tool}`), `register.tsx answers ${tool}`);
});

test('the project text names no one machine or private notes', async () => {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((file) => /\.(md|ts|tsx|json|mjs|yml|svg)$/.test(file) && file !== 'tests/distribution.test.mjs');
  for (const file of files) {
    assert.doesNotMatch(await readFile(resolve(root, file), 'utf8'), /\/Users\/|\/home\/|ai-agent-engineering|persistent-mode-reproduction/, file);
  }
});

test('release metadata is consistent and no runtime is bundled', async () => {
  const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.license, 'MIT');
  assert.equal(manifest.private, true);
  assert.equal(manifest.bin, undefined);
  assert.equal(manifest.dependencies, undefined);
  const changelog = await readFile(resolve(root, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes(`## ${manifest.version} —`));
  const readme = await readFile(resolve(root, 'README.md'), 'utf8');
  assert.ok(readme.includes(`/tree/v${manifest.version}/skills/persistent-mode`), 'README pins the current release');
});

test('all relative documentation links and HTML images resolve within the repository', async () => {
  async function visit(folder) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const file = resolve(folder, entry.name);
      if (entry.isDirectory()) { await visit(file); continue; }
      if (!entry.name.endsWith('.md')) continue;
      const text = await readFile(file, 'utf8');
      const links = [
        ...text.matchAll(/\[[^\]]*\]\(([^\s)]+)\)/g),
        ...text.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g),
      ];
      for (const match of links) {
        const target = match[1];
        if (/^[a-z][a-z\d+.-]*:|^#/i.test(target)) continue;
        const linkedFile = resolve(dirname(file), decodeURIComponent(target.split('#')[0]));
        const inside = relative(root, linkedFile);
        assert.ok(!inside.startsWith('..') && !isAbsolute(inside), `link escapes repository: ${target}`);
        assert.ok((await stat(linkedFile)).isFile(), `missing linked file: ${target}`);
      }
    }
  }
  await visit(root);
});
