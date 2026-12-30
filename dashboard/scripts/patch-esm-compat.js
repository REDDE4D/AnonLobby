// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Postinstall patch: Fix ESM/CJS interop for @peculiar/asn1-* packages
 *
 * Runs a CJS subprocess to discover exports, then creates .mjs wrappers.
 */

import { execSync } from 'child_process';
import { writeFileSync, readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const nodeModules = join(__dirname, '..', 'node_modules');

const packages = [
  '@peculiar/asn1-x509',
  '@peculiar/asn1-schema',
  '@peculiar/asn1-ecc',
  '@peculiar/asn1-rsa',
  '@peculiar/asn1-android',
];

for (const pkg of packages) {
  const pkgDir = join(nodeModules, pkg);
  const pkgJsonPath = join(pkgDir, 'package.json');
  if (!existsSync(pkgJsonPath)) continue;

  const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  if (pkgJson._esmPatched) continue;

  // Use a CJS subprocess to discover all named exports
  let exportNames;
  try {
    const result = execSync(
      `node --input-type=commonjs -e "const m = require('${pkg}'); console.log(JSON.stringify(Object.keys(m).filter(k => k !== '__esModule' && k !== 'default')))"`,
      { cwd: join(nodeModules, '..'), encoding: 'utf8', timeout: 10000 }
    ).trim();
    exportNames = JSON.parse(result);
  } catch (e) {
    console.error(`[patch-esm-compat] Failed to discover exports for ${pkg}:`, e.message);
    continue;
  }

  if (exportNames.length === 0) continue;

  // Create .mjs wrapper with named re-exports
  const wrapper = [
    `// Auto-generated ESM wrapper for ${pkg}`,
    `import { createRequire } from 'node:module';`,
    `const __require = createRequire(import.meta.url);`,
    `const _mod = __require('${pkg}/${pkgJson.main}');`,
    `export default _mod;`,
    ...exportNames.map(name => `export const ${name} = _mod["${name}"];`),
    '',
  ].join('\n');

  const wrapperPath = join(pkgDir, '_esm_wrapper.mjs');
  writeFileSync(wrapperPath, wrapper);

  // Add exports field
  pkgJson.exports = {
    '.': {
      import: './_esm_wrapper.mjs',
      require: `./${pkgJson.main}`,
      default: `./${pkgJson.main}`,
    },
    './*': './*',
  };
  pkgJson._esmPatched = true;

  writeFileSync(pkgJsonPath, JSON.stringify(pkgJson, null, 2) + '\n');
  console.log(`[patch-esm-compat] Patched ${pkg} (${exportNames.length} exports)`);
}
