'use strict';
// Syntax-checks every .js file in the project (no Electron needed).
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const root = path.join(__dirname, '..');
const skip = new Set(['node_modules', 'dist', '.git']);
let bad = 0, n = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) {
      n++;
      const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
      if (r.status !== 0) { bad++; console.error('SYNTAX ERROR in', p, '\n' + r.stderr); }
    }
  }
})(root);
console.log(`${n} files checked, ${bad} with errors`);
process.exit(bad ? 1 : 0);
