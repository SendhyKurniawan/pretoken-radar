import { readFileSync } from 'node:fs';

const css = readFileSync('dashboard/app.css', 'utf8');
const js = readFileSync('dashboard/app.js', 'utf8') + readFileSync('dashboard/index.html', 'utf8');
const classes = new Set();
for (const m of css.matchAll(/\.([a-z][a-z0-9-]*)/gi)) classes.add(m[1]);
const unused = [...classes].filter((c) => !js.includes(c));
console.log('unused classes:', unused.join(', '));
// report css rules that reference an unused class
for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
 const sel = m[1].trim();
 if (unused.some((u) => new RegExp('\\.' + u + '(?![a-z0-9-])', 'i').test(sel))) console.log('RULE', sel, '{' + m[2] + '}');
}
