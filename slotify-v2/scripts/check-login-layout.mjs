import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const css = readFileSync(new URL('../frontend/src/styles.css', import.meta.url), 'utf8');
const signIn = readFileSync(new URL('../frontend/src/pages/SignIn.tsx', import.meta.url), 'utf8');
const originalLogo = readFileSync(new URL('../frontend/public/assets/kle-tech-horizontal.png', import.meta.url));
const transparentLogo = readFileSync(new URL('../frontend/public/assets/kle-tech-horizontal-transparent.png', import.meta.url));

function pngInfo(png) {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const colorType = png[25];
  const chunks = [];
  let offset = 8;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
    if (type === 'IEND') break;
  }
  return { width, height, colorType, raw: inflateSync(Buffer.concat(chunks)) };
}

function rgbaAlpha(info, x, y) {
  return info.raw[y * (1 + info.width * 4) + 1 + x * 4 + 3];
}

function alphaBounds(info) {
  const bounds = { left: info.width, top: info.height, right: -1, bottom: -1 };
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (!rgbaAlpha(info, x, y)) continue;
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
  }
  return bounds;
}

function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `Expected CSS rule for ${selector}`);
  return match[1];
}

const shell = rule('.auth-shell');
assert.match(shell, /width:\s*100%\s*;/);
assert.match(shell, /max-width:\s*820px\s*;/);
assert.doesNotMatch(shell, /\b(?:vw|vh)\b|clamp\s*\(/);

const card = rule('.auth-card');
assert.match(card, /width:\s*100%\s*;/);
assert.match(card, /max-width:\s*820px\s*;/);
assert.match(card, /box-sizing:\s*border-box\s*;/);
assert.match(card, /height:\s*auto\s*;/);
assert.match(card, /min-height:\s*0\s*;/);
assert.doesNotMatch(card, /\b(?:vw|vh)\b|clamp\s*\(|transform\s*:/);

const page = rule('.auth-screen');
assert.doesNotMatch(page, /padding:\s*clamp\s*\(|overflow-x:\s*hidden\s*;/);
assert.match(css, /html:has\(\.auth-screen\)\s*\{\s*min-width:\s*0\s*;/);
assert.match(rule('.auth-panels'), /grid-template-columns:\s*minmax\(0,\s*52fr\)\s+minmax\(0,\s*48fr\)\s*;/);
assert.match(rule('.auth-panels'), /gap:\s*24px\s*;/);
assert.match(rule('.auth-panels'), /padding:\s*46px 74px 32px 84px\s*;/);
assert.match(rule('.auth-wave'), /height:\s*55%\s*;/);
assert.match(rule('.auth-footer'), /min-height:\s*56px\s*;/);
assert.match(rule('.auth-footer'), /min-width:\s*0\s*;/);
assert.match(rule('.auth-footer'), /flex-wrap:\s*wrap\s*;/);
assert.doesNotMatch(rule('.auth-footer'), /overflow:\s*hidden\s*;/);
assert.match(rule('.auth-footer-university, .auth-footer-secure'), /min-width:\s*0\s*;/);
assert.match(rule('.auth-input input'), /text-overflow:\s*ellipsis\s*;/);
assert.match(css, /@media\s*\(max-width:\s*780px\)[\s\S]*?\.auth-footer\s*\{\s*flex-direction:\s*column\s*;/);
assert.match(rule('.auth-left-logo'), /width:\s*min\(100%,\s*580px\)\s*;/);
assert.match(rule('.auth-left-logo img'), /position:\s*absolute\s*;/);
assert.match(rule('.auth-left-logo img'), /left:\s*-58\.3%\s*;/);
assert.match(rule('.auth-left-logo img'), /width:\s*193%\s*;/);
assert.match(css, /@media\s*\(max-width:\s*1200px\)[\s\S]*?\.auth-left-logo img\s*\{\s*left:\s*-50%\s*;\s*width:\s*170%\s*;/);
assert.match(css, /@media\s*\(max-width:\s*520px\)[\s\S]*?\.auth-left-logo\s*\{\s*width:\s*min\(100%,\s*310px\)\s*;\s*height:\s*62px\s*;/);
assert.match(rule('.auth-university'), /overflow:\s*hidden\s*;/);
assert.match(rule('.auth-university img'), /left:\s*-12\.8%\s*;/);
assert.match(rule('.auth-left-message h1'), /52px/);
assert.match(rule('.auth-left-message p'), /font-size:\s*22px\s*;/);
assert.match(rule('.auth-footer'), /font-size:\s*15px\s*;/);
assert.match(rule('.auth-footer svg'), /width:\s*22px\s*;/);
assert.doesNotMatch(css, /\.auth-left::(?:before|after)[^{]*\{[^}]*clip-path:\s*polygon\(/);
assert.match(card, /padding:\s*24px 52px 38px\s*;/);
assert.match(css, /@media\s*\(max-width:\s*1200px\)[\s\S]*?\.auth-card\s*\{\s*padding:\s*24px 38px 30px\s*;/);
assert.match(css, /@media\s*\(max-width:\s*520px\)[\s\S]*?\.auth-card\s*\{\s*padding:\s*20px\s*;/);
assert.match(rule('.role-option input:checked + .role-option-content'), /background:\s*linear-gradient\(135deg,#b52634,#991a27\)\s*;/);
assert.match(signIn, /kle-tech-horizontal-transparent\.png/);
assert.match(rule('.auth-screen::after'), /url\('\/assets\/kle-campus\.png'\)\s+center\s*\/\s*cover\s+no-repeat/);
assert.match(css, /@media\s*\(max-width:\s*1200px\)[\s\S]*?\.auth-screen::after\s*\{\s*position:\s*fixed\s*;\s*background-position:\s*center center\s*;/);
assert.ok(signIn.lastIndexOf('</footer>') > signIn.indexOf('<main className="auth-shell">'), 'The footer must follow the login content as the final page section.');
const originalInfo = pngInfo(originalLogo);
const transparentInfo = pngInfo(transparentLogo);
assert.deepEqual([transparentInfo.width, transparentInfo.height], [originalInfo.width, originalInfo.height]);
assert.equal(transparentInfo.colorType, 6, 'The display logo should retain alpha transparency.');
assert.equal(transparentInfo.raw[4], 0, 'The outer logo canvas must be transparent.');
assert.equal(rgbaAlpha(transparentInfo, 100, 100), 0, 'Peripheral decorative marks must be transparent.');
assert.equal(rgbaAlpha(transparentInfo, 500, 50), 255, 'Official logo artwork must remain opaque.');
assert.deepEqual(alphaBounds(transparentInfo), { left: 454, top: 12, right: 992, bottom: 134 }, 'The full official artwork bounds must remain intact.');

let smoothWordmarkEdges = 0;
for (let y = 10; y <= 136; y += 1) {
  for (let x = 535; x <= 1005; x += 1) {
    const at = y * (1 + transparentInfo.width * 4) + 1 + x * 4;
    const [red, green, blue, alpha] = transparentInfo.raw.subarray(at, at + 4);
    if (red > 240 && green > 240 && blue > 240) {
      assert.equal(alpha, 0, 'White matte pixels inside the dark wordmark must be transparent.');
    }
    if (alpha > 0 && alpha < 255) smoothWordmarkEdges += 1;
  }
}
assert.ok(smoothWordmarkEdges > 0, 'The wordmark must retain smooth alpha edges after matte removal.');

for (const [scale, offset, breakpoint] of [[1.93, -0.583, 'desktop'], [1.7, -0.5, 'tablet/mobile']]) {
  const left = (454 / originalInfo.width) * scale + offset;
  const right = (992 / originalInfo.width) * scale + offset;
  assert.ok(left >= 0 && right <= 1, `The complete logo must fit its clipped wrapper at ${breakpoint}.`);
}
const cardLogoLeft = (454 / originalInfo.width) * 1.4 - 0.128;
const cardLogoRight = (992 / originalInfo.width) * 1.4 - 0.128;
assert.ok(cardLogoLeft >= 0 && cardLogoRight <= 1, 'The full card logo artwork must fit inside its wrapper.');

console.log('Login layout checks passed (52/48 grid, stable sizing, complete transparent logo without white wordmark matte, curved wave, responsive footer, crimson role selection).');
