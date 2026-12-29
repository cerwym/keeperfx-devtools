// Runs the save viewer's tests (compiled to out/test/kfxs) with node's test runner. The files are listed
// by hand because node 20 and node 22 and later read their arguments differently.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'out', 'test', 'kfxs');
const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(name => name.endsWith('.test.js')).map(name => path.join(dir, name))
    : [];
if (files.length === 0) {
    console.log('No save viewer tests yet.');
    process.exit(0);
}
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(result.status === null ? 1 : result.status);
