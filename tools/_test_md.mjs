const fs = require('fs');
const vm = require('vm');
const src = fs.readFileSync('src/markdown.js', 'utf8');
new vm.Script("'use strict';\n" + src);
console.log('Syntax OK');

function escapeHtml(s){ return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
eval(src);

const md = `| Падеж | Единственное | Множественное |
|-------|--------------|---------------|
| Именительный | привет | приветы |
| Родительный | привета | приветов |
| Дательный | привету | приветам |`;

const out = renderMarkdown(md);
console.log('Has table:', out.includes('<table>'));
console.log('Has thead:', out.includes('<thead>'));
console.log('Has wrap:', out.includes('md-table-wrap'));
console.log('Row count:', (out.match(/<tr>/g)||[]).length);
console.log('Align left:', out.includes('text-align:left'));

// Table should NOT leak as plain text
console.log('No | leaks:', !out.includes('|----'));
