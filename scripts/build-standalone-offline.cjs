/*
 * Standalone browser edition without a bundler or node_modules.
 * This only needs TypeScript, available either locally or globally. It transpiles
 * each reachable module and embeds them in an import map as data URLs, preserving
 * shared imports and ensuring the gameplay code in public/vice-horizons.html matches
 * the TypeScript project. Three.js remains a pinned CDN dependency, as before.
 */
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
let ts;
try { ts = require('typescript'); }
catch { ts = require(path.join(cp.execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'typescript')); }
const root = path.resolve(__dirname, '..');
const sourceRoot = path.join(root, 'src');
const templateSource = fs.readFileSync(path.join(__dirname, 'build-standalone.mjs'), 'utf8');
const beginning = templateSource.indexOf('const html = `') + 'const html = `'.length;
const end = templateSource.indexOf('`;\n\nfs.mkdirSync', beginning);
if (beginning < 14 || end < 0) throw new Error('Could not locate standalone template');
const imported = new Map();
const diagnostics = [];

function moduleId(file) {
  return 'vh:' + path.relative(sourceRoot, file).replace(/\\/g, '/').replace(/\.(ts|tsx)$/, '');
}
function visit(file) {
  const absolute = path.resolve(file);
  const id = moduleId(absolute);
  if (imported.has(id)) return;
  const source = fs.readFileSync(absolute, 'utf8');
  const result = ts.transpileModule(source, {
    fileName: absolute,
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, isolatedModules: true },
  });
  for (const diagnostic of result.diagnostics || []) {
    if (diagnostic.category === ts.DiagnosticCategory.Error) {
      diagnostics.push(`${absolute}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`);
    }
  }
  function resolve(relative) {
    const base = path.resolve(path.dirname(absolute), relative);
    for (const filename of [base + '.ts', base + '.tsx', path.join(base, 'index.ts')]) {
      if (fs.existsSync(filename)) { visit(filename); return moduleId(filename); }
    }
    throw new Error(`Unresolved dependency ${relative} in ${absolute}`);
  }
  let code = result.outputText.replace(/\bfrom\s+(['"])(\.{1,2}\/[^'"]+)\1/g,
    (all, quote, specifier) => `from ${quote}${resolve(specifier)}${quote}`);
  code = code.replace(/\bimport\s+(['"])(\.{1,2}\/[^'"]+)\1/g,
    (all, quote, specifier) => `import ${quote}${resolve(specifier)}${quote}`);
  imported.set(id, code);
}
visit(path.join(sourceRoot, 'standaloneEntry.ts'));
if (diagnostics.length) throw new Error(diagnostics.join('\n'));

const threeVer = '0.187.0';
const imports = {
  'three': `https://cdn.jsdelivr.net/npm/three@${threeVer}/build/three.module.js`,
  'three/addons/': `https://cdn.jsdelivr.net/npm/three@${threeVer}/examples/jsm/`,
};
for (const [id, code] of imported) {
  imports[id] = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64');
}
let html = templateSource.slice(beginning, end).replaceAll('${threeVer}', threeVer)
  .replace('${jsCode}', "import 'vh:standaloneEntry';");
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/,
  `<script type="importmap">\n${JSON.stringify({ imports }, null, 2)}\n</script>`);
const output = path.join(root, 'public', 'vice-horizons.html');
fs.writeFileSync(output, html, 'utf8');
console.log(`Built ${path.relative(root, output)} from ${imported.size} TypeScript modules (${Math.round(html.length / 1024)} KB)`);
