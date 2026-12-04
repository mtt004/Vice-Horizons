const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
let ts;
try { ts = require('typescript'); }
catch { ts = require(path.join(cp.execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'typescript')); }
const root = path.resolve(__dirname, '..');
const target = fs.mkdtempSync(path.join(os.tmpdir(), 'vice-check-'));
const gameDir = path.join(root, 'src/game');
const issues = [];
for (const file of fs.readdirSync(gameDir).filter(n => n.endsWith('.ts'))) {
  const source = fs.readFileSync(path.join(gameDir, file), 'utf8');
  const transformed = ts.transpileModule(source, { fileName: file, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  for (const d of transformed.diagnostics || []) if (d.category === ts.DiagnosticCategory.Error) issues.push(`${file}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
  fs.writeFileSync(path.join(target, file.replace(/\.ts$/, '.js')), transformed.outputText);
}
if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
else {
  console.log(`Transpiled ${fs.readdirSync(gameDir).length} game modules without syntax errors`);
  const result = cp.spawnSync(process.execPath, ['--test', path.join(target, 'world.test.js')], { stdio: 'inherit', timeout: 120000 });
  process.exitCode = result.status || 0;
}
