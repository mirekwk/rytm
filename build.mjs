// Składa aplikację w jeden plik HTML (działa z dysku, bez serwera). Każdy moduł we własnym zakresie.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const order = ['smarch', 'sqlite', 'check', 'sched', 'course', 'henry', 'render', 'smdb', 'store', 'progress', 'app'];
const parts = order.map(n => {
  let src = readFileSync(`src/${n}.js`, 'utf8');
  const names = [...src.matchAll(/^export (?:async function|function|class|const) (\w+)/mg)].map(m => m[1]);
  src = src.replace(/^import .*$/mg, '').replace(/^export (async function|function|class|const) /mg, '$1 ');
  return names.length ? `// ---- ${n}.js\nconst { ${names.join(', ')} } = (() => {\n${src}\nreturn { ${names.join(', ')} };\n})();` : `// ---- ${n}.js\n(() => {\n${src}\n})();`;
});
const js = `(() => {\n'use strict';\n${parts.join('\n')}\n})();`;
const css = readFileSync('src/app.css', 'utf8');
const html = readFileSync('src/index.html', 'utf8').replace('/*CSS*/', () => css).replace('/*JS*/', () => js.replace(/<\/script/gi, '<\\/script'));
mkdirSync('dist', { recursive: true }); writeFileSync('dist/rytm.html', html);
writeFileSync('/tmp/bundle.js', js);
console.log('dist/rytm.html', (html.length / 1024).toFixed(1) + ' KB');
