// NocoBase installs dist/ from a generated standalone workspace. It does not
// inherit patchedDependencies. Run after that install and before --tar.
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const files = [
  [
    'authorization/dist/core/composite.js',
    'dd79a9736febf0fb08562360d1dd62581d8c01bd6687265f096e4c2981e0da13',
    'aa10f4391418c04f25472df32564b404dacc946019c55eb5b1ae1b69742a65cc',
  ],
  [
    'app-plugin-authorization/dist/server/database/authorizer.js',
    'b0de936d696378936a0ad88984858caf031f670f624b542daf0d0a3f69f06fbb',
    'e9c65a295dd9af85ea52139b10dd7bc3f72a590093718cc28a8a5f3be7ab267e',
  ],
  [
    'app-plugin-authorization/dist/server/database/collections.js',
    'a7cee28ea97505e50781297de7fc24936a13f42d170ce222dcea08fd12bc211c',
    '5169fc85d39843a2b92a24c9451132c218b4bab7595bfb6d00cc2d8aa9fc2213',
  ],
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const modules = join('node_modules', '@nocobase');
const checkOnly = process.argv.includes('--check');
for (const [file, upstream, patched] of files) {
  const relative = join(modules, file);
  const target = join('dist', relative);
  const actual = sha(readFileSync(target));
  if (actual !== patched && !checkOnly) {
    // Fail closed on dependency drift. Replace via rename, never write through
    // a pnpm store hard link. The production tree can already be patched.
    assert.equal(actual, upstream, 'Unexpected production file ' + file);
    const source = readFileSync(relative);
    assert.equal(
      sha(source),
      patched,
      'Check frozen install and patch for ' + file,
    );
    writeFileSync(target + '.erp-new', source, { flag: 'wx' });
    renameSync(target + '.erp-new', target);
  }
  assert.equal(sha(readFileSync(target)), patched, 'Missing patch for ' + file);
  console.log(patched, file);
}
