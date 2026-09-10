import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const paths = {
  css: new URL('src/fonts.css', root),
  cyrillic: new URL('assets/fonts/onest-cyrillic-wght-normal.woff2', root),
  latin: new URL('assets/fonts/onest-latin-wght-normal.woff2', root),
  license: new URL('assets/fonts/LICENSE-Onest.txt', root),
  notice: new URL('assets/fonts/NOTICE-Onest.md', root),
};

const [css, cyrillic, latin, license, notice] = await Promise.all([
  readFile(paths.css, 'utf8'),
  readFile(paths.cyrillic),
  readFile(paths.latin),
  readFile(paths.license, 'utf8'),
  readFile(paths.notice, 'utf8'),
]);

assert.equal((css.match(/@font-face/g) || []).length, 2);
assert.doesNotMatch(css, /https?:|\/\//);
assert.match(css, /font-family:\s*'Onest'/);
assert.match(css, /font-style:\s*normal/);
assert.match(css, /font-display:\s*swap/);
assert.match(css, /font-weight:\s*100 900/);
assert.match(css, /url\('\.\.\/assets\/fonts\/onest-cyrillic-wght-normal\.woff2'\)\s*format\('woff2-variations'\)/);
assert.match(css, /unicode-range:\s*U\+0301,U\+0400-045F,U\+0490-0491,U\+04B0-04B1,U\+2116/);
assert.match(css, /url\('\.\.\/assets\/fonts\/onest-latin-wght-normal\.woff2'\)\s*format\('woff2-variations'\)/);
assert.match(css, /unicode-range:\s*U\+0000-00FF,U\+0131,U\+0152-0153,U\+02BB-02BC,U\+02C6,U\+02DA,U\+02DC,U\+0304,U\+0308,U\+0329,U\+2000-206F,U\+20AC,U\+2122,U\+2191,U\+2193,U\+2212,U\+2215,U\+FEFF,U\+FFFD/);

for (const [name, font] of [['cyrillic', cyrillic], ['latin', latin]]) {
  assert.equal(font.subarray(0, 4).toString('ascii'), 'wOF2', `${name} asset must be WOFF2`);
  assert.ok(font.byteLength > 10_000, `${name} asset is unexpectedly small`);
}

assert.equal(createHash('sha256').update(cyrillic).digest('hex'), '68e5e01d6265bd68967746d4f5a9d18d0e6cbb5d15583c7082d6384ab1229b27');
assert.equal(createHash('sha256').update(latin).digest('hex'), '052df74533250c2e0ca0c4bdd32de594e107d99c1648e63820ef9c6142067828');

assert.match(license, /SIL OPEN FONT LICENSE Version 1\.1/);
assert.match(license, /Copyright 2021 The Onest Project Authors/);
assert.match(notice, /@fontsource-variable\/onest@5\.3\.1/);
assert.match(notice, /SIL Open Font License 1\.1/);
assert.match(notice, /https:\/\/registry\.npmjs\.org\/@fontsource-variable\/onest\/-\/onest-5\.3\.1\.tgz/);
assert.match(notice, /68e5e01d6265bd68967746d4f5a9d18d0e6cbb5d15583c7082d6384ab1229b27/i);
assert.match(notice, /052df74533250c2e0ca0c4bdd32de594e107d99c1648e63820ef9c6142067828/i);

console.log('onest_font_assets.test.mjs: ok');
