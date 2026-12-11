const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../Web/app.js'), 'utf8');

function startApp(storage = new Map()) {
  const handlers = new Map();
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      innerHTML: '',
      getContext: () => ({
        scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
      }),
    });
    return elements.get(id);
  };
  vm.runInNewContext(source, {
    document: {
      getElementById: element,
      querySelectorAll: () => [],
      addEventListener: (type, handler) => handlers.set(type, handler),
    },
    window: { addEventListener() {} },
    devicePixelRatio: 1,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    structuredClone,
  });

  return {
    storage,
    element,
    contribution: () => JSON.parse(storage.get('evergreen-v1')).pots[0].extraMonthly,
    show: tab => handlers.get('click')({
      target: { closest: () => ({ dataset: { tab } }) },
    }),
    enter(value, constraintsValid = true) {
      const field = element('content').innerHTML.match(/<input id="extraMonthly0"[^>]*>/)[0];
      const valid = constraintsValid && (value !== '' || !/\brequired\b/.test(field));
      handlers.get('input')({
        target: { id: 'extraMonthly0', value, validity: { valid }, closest: () => null },
      });
    },
  };
}

test('clearing the extra contribution removes it from the forecast and saves zero', () => {
  const app = startApp();
  app.show('Pots & savings');
  app.enter('100');
  assert.equal(app.contribution(), 100);
  assert.match(app.element('extra-comparison').innerHTML, /Effect of extra contributions/);
  app.enter('');
  assert.equal(app.contribution(), 0);
  assert.equal(app.element('extra-comparison').innerHTML, '');
  app.show('Overview');
  assert.doesNotMatch(app.element('content').innerHTML, /Effect of extra contributions/);

  const reloaded = startApp(app.storage);
  reloaded.show('Pots & savings');
  assert.match(reloaded.element('content').innerHTML, /id="extraMonthly0"[^>]*value="0"/);
  assert.doesNotMatch(reloaded.element('content').innerHTML, /Effect of extra contributions/);
});

test('invalid edits are ignored and explicit zero still clears the contribution', () => {
  const app = startApp();
  app.show('Pots & savings');
  app.enter('125.50');
  for (const invalid of ['-1', '10000001', '']) {
    app.enter(invalid, false);
    assert.equal(app.contribution(), 125.50);
  }
  app.enter('0');
  assert.equal(app.contribution(), 0);
});
