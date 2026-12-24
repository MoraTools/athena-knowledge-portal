// The server serves the scripts of src/ without the lines that hold only a // comment (views.script).
// Proof that this changes no program: '@@@' is no JavaScript, so in the place of a comment it must stop the script.
// Inside a template string or a block comment it would not.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = new URL('../src/', import.meta.url);
let checked = 0;
for (const file of ['app.js', 'config.js', ...readdirSync(new URL('assets/', src)).filter(name => name.endsWith('.js')).map(name => `assets/${name}`)]) {
  const lines = readFileSync(new URL(file, src), 'utf8').split('\n');
  new vm.Script(lines.join('\n'));
  lines.forEach((line, index) => {
    if (!line.trimStart().startsWith('//')) return;
    assert.throws(() => new vm.Script(lines.with(index, '@@@').join('\n')), { name: 'SyntaxError' }, `${file}:${index + 1} is not a comment line`);
    checked += 1;
  });
}
assert.ok(checked > 100);
console.log(`${checked} comment lines of the reader scripts are comments and nothing else.`);
