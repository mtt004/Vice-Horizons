/**
 * Offline standalone builder using the globally installed TypeScript compiler.
 * Does not replace the normal Vite/esbuild production build. Resolves only local
 * TypeScript modules plus the existing Three.js import-map externals.
 */
const fs=require('node:fs');
const path=require('node:path');
let ts;try { ts=require('typescript'); } catch { ts=require('/opt/nvm/versions/node/v22.16.0/lib/node_modules/typescript'); }
const root=path.resolve(__dirname,'..');
// Rebuilding from an existing standalone must not multiply the injected weather control.
const base=fs.readFileSync(path.join(root,'public/vice-horizons.html'),'utf8')
  .replace(/<button id="btn-weather"[^>]*>[^<]*<\/button>\s*/g,'');
const sources=[];
const game=path.join(root,'src/game');
for (const name of fs.readdirSync(game)) if (name.endsWith('.ts') && !name.endsWith('.test.ts')) {
  sources.push(path.join(game,name));
}
sources.push(path.join(root,'src/standaloneEntry.ts'));
const compiled=[];
for (const file of sources) {
  const rel=path.relative(root,file).split(path.sep).join('/');
  const res=ts.transpileModule(fs.readFileSync(file,'utf8'),{
    fileName:file, reportDiagnostics:true,
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
      esModuleInterop:true,isolatedModules:true,removeComments:true},
  });
  const errors=(res.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error);
  if (errors.length) throw new Error(`${rel} failed TypeScript transpilation: ${errors.map(d=>ts.flattenDiagnosticMessageText(d.messageText,' ')).join('; ')}`);
  compiled.push(`__modules[${JSON.stringify(rel)}] = function(require,module,exports){\n${res.outputText}\n};`);
}
const bundled=`import * as __three from 'three';\nimport * as __room from 'three/addons/environments/RoomEnvironment.js';\n`+
`const __modules = Object.create(null), __cache = Object.create(null);\n${compiled.join('\n')}\n`+
`function __normalize(current, request){\n`+
`  const parts=current.split('/');parts.pop();\n`+
`  for (const part of request.split('/')) {if(part==='.'||!part)continue;if(part==='..')parts.pop();else parts.push(part);}\n`+
`  let result=parts.join('/');if(!result.endsWith('.ts'))result+='.ts';return result;\n}\n`+
`function __load(request,current=''){\n`+
`  if(request==='three')return __three;\n`+
`  if(request==='three/addons/environments/RoomEnvironment.js')return __room;\n`+
`  if(!request.startsWith('.'))throw new Error('Unsupported standalone dependency '+request);\n`+
`  const id=__normalize(current,request);\n`+
`  if(__cache[id])return __cache[id].exports;\n`+
`  const factory=__modules[id];if(!factory)throw new Error('Missing bundled module '+id);\n`+
`  const module={exports:{}};__cache[id]=module;\n`+
`  factory(dep=>__load(dep,id),module,module.exports);return module.exports;\n}\n`+
`__load('./src/standaloneEntry.ts','entry.ts');\n`;
// entry.ts relative resolution results in src/standaloneEntry.ts.
const html=base.replace(/<script type="module">[\s\S]*?<\/script>/,
  `<script type="module">\n${bundled}\n</script>`);
if (!base.includes('<script type="module">')) throw new Error('Standalone inline script missing');
// Self-host the exact installed Three.js version so local server use does not
// depend on a remote CDN (or a live network connection).
const vendor=path.join(root,'public','vendor');
fs.mkdirSync(path.join(vendor,'jsm','environments'),{recursive:true});
fs.copyFileSync(path.join(root,'node_modules','three','build','three.module.js'),path.join(vendor,'three.module.js'));
// Three.js r187's module imports its separate core module. Omitting it caused
// blank screens even though the standalone HTML and source tests passed.
fs.copyFileSync(path.join(root,'node_modules','three','build','three.core.js'),path.join(vendor,'three.core.js'));
fs.copyFileSync(path.join(root,'node_modules','three','examples','jsm','environments','RoomEnvironment.js'),
  path.join(vendor,'jsm','environments','RoomEnvironment.js'));
fs.copyFileSync(path.join(root,'node_modules','three','LICENSE'),path.join(vendor,'THREE_LICENSE.txt'));
const localImportMap='<script type="importmap">\n'+JSON.stringify({imports:{
  'three':'./vendor/three.module.js','three/addons/':'./vendor/jsm/',
}},null,2)+'\n</script>';
const localHtml=html.replace(/<script type="importmap">[\s\S]*?<\/script>/,localImportMap);
const adapted=localHtml
  .replace('<button id="btn-map">Map [M]</button>','<button id="btn-weather" title="Auto / Dry / Rain">Weather: auto [T]</button>\n        <button id="btn-map">Map [M]</button>')
  .replace(/C Camera · M World Map/g,'C Camera · T Weather · M World Map');
const result=path.join(root,'public/vice-horizons.html');
fs.writeFileSync(result,adapted);
// Root entry is used by users running `python -m http.server 8000` in the project root.
// Its relative URLs must resolve to `public/`, without duplicating large assets.
const rootHtml=adapted
  .replaceAll('"./vendor/', '"./public/vendor/')
  .replace(/(['"])\.\/porto-ventura\//g, '$1./public/porto-ventura/')
  .replaceAll("'./assets/", "'./public/assets/");
fs.writeFileSync(path.join(root,'vice-horizons.html'),rootHtml);
fs.writeFileSync(path.join(root,'STANDALONE_SCRIPT_SYNTAX_CHECK.mjs'),bundled);
console.log(`Offline standalone: ${compiled.length} TS modules, ${adapted.length} chars, ${result}`);
