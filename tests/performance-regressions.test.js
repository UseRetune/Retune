'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const CONTENT_JS = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
const STYLES_CSS = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const MAIN_JS = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');

function loadDomHelpers() {
  const startMarker = '// 2. DEEP SHADOW-DOM PIERCING & POLYMER SHADOW STYLE INJECTION';
  const endMarker = 'let lastShadowThemeInjectTime = 0;';
  const startIdx = CONTENT_JS.indexOf(startMarker);
  const endIdx = CONTENT_JS.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'Section 2 DOM helpers must exist');

  const snippet = CONTENT_JS.slice(startIdx, endIdx);
  const sandbox = { document: {} };
  const wrapped = `
    ${snippet}
    module.exports = {
      queryCached,
      querySelectorDeep,
      querySelectorAllDeep,
      domQueryCache
    };
  `;
  const mod = { exports: {} };
  sandbox.module = mod;
  vm.runInNewContext(wrapped, sandbox);
  return { ...mod.exports, sandbox };
}

test('querySelectorDeep and querySelectorAllDeep traverse nested shadow roots without querySelectorAll("*")', () => {
  const { querySelectorDeep, querySelectorAllDeep, queryCached, sandbox } = loadDomHelpers();

  let wildcardCalled = false;
  const makeNode = ({ tag, id, isConnected = true, shadowRoot = null, children = [] }) => {
    const node = {
      tagName: tag.toUpperCase(),
      id,
      isConnected,
      shadowRoot,
      firstElementChild: null,
      nextElementSibling: null,
      contains(other) {
        if (other === node) return true;
        for (const c of children) {
          if (c.contains(other)) return true;
        }
        return false;
      },
      querySelector(sel) {
        if (sel === `#${id}`) return node;
        for (const c of children) {
          const found = c.querySelector(sel);
          if (found) return found;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '*') wildcardCalled = true;
        const out = [];
        if (sel === `#${id}` || sel === '.target') {
          if (sel === `#${id}` || id?.startsWith('target')) out.push(node);
        }
        for (const c of children) {
          out.push(...c.querySelectorAll(sel));
        }
        return out;
      }
    };
    for (let i = 0; i < children.length; i++) {
      children[i].nextElementSibling = children[i + 1] || null;
    }
    node.firstElementChild = children[0] || null;
    return node;
  };

  const deepTarget = makeNode({ tag: 'span', id: 'target-deep' });
  const innerShadow = makeNode({ tag: 'shadow-root', id: 'sr-inner', children: [deepTarget] });
  const shadowHost = makeNode({ tag: 'ytmusic-custom', id: 'host', shadowRoot: innerShadow });
  const root = makeNode({ tag: 'div', id: 'root', children: [shadowHost] });
  sandbox.document = root;

  assert.equal(querySelectorDeep('#target-deep', root), deepTarget);
  const allMatches = querySelectorAllDeep('.target', root);
  assert.equal(allMatches.length, 1);
  assert.equal(allMatches[0], deepTarget);
  assert.equal(wildcardCalled, false);

  const cached = queryCached('deepKey', '#target-deep', root);
  assert.equal(cached, deepTarget);
  deepTarget.isConnected = false;
  const replacement = makeNode({ tag: 'span', id: 'target-deep' });
  innerShadow.firstElementChild = replacement;
  innerShadow.querySelector = (sel) => (sel === '#target-deep' ? replacement : null);
  assert.equal(queryCached('deepKey', '#target-deep', root), replacement);
});

test('styles.css and main.js keep GPU blur and double-injection performance fixes intact', () => {
  assert.match(STYLES_CSS, /#ytm-cyber-ambient-wallpaper \.ytm-ambient-layer\[data-preblurred="true"\][\s\S]*filter:\s*none\s*!important/);
  assert.doesNotMatch(STYLES_CSS, /animation:\s*ytmLivingNeonAura/);
  assert.doesNotMatch(STYLES_CSS, /animation:\s*ytmLaserHorizonSweep/);
  assert.match(MAIN_JS, /__ytmEngineInjectedForLoad/);
  assert.match(MAIN_JS, /did-start-navigation/);
});
