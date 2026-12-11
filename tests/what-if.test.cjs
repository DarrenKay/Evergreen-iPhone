const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const path = require('node:path');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../Web/app.js'), 'utf8');
const originalKey = 'evergreen-v1';
const scenarioKey = 'evergreen-what-if-v1';

function startApp(storage = new Map()) {
  const handlers = new Map();
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      innerHTML: '', focus() {},
      getContext: () => ({scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}}),
    });
    return elements.get(id);
  };
  const context = vm.createContext({
    document: {
      getElementById: element,
      querySelectorAll: () => [],
      addEventListener: (type, handler) => handlers.set(type, handler),
    },
    window: {addEventListener() {}},
    devicePixelRatio: 1,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    structuredClone,
  });
  const run = code => vm.runInContext(code, context);
  run(source);
  return {
    storage, run, element,
    click: (dataset, id) => handlers.get('click')({target:{closest:()=>({dataset,id})}}),
    edit(id, value, valid = true) {
      const target = {id,value:String(value),validity:{valid},closest:()=>null,
        matches:()=>true,reportValidity:()=>valid};
      handlers.get('input')({target});
      handlers.get('change')({target});
    },
  };
}

test('What If begins two years earlier and does not persist or change My plan', () => {
  const app = startApp();
  app.click({tab:'What If'});
  assert.match(app.element('content').innerHTML, /Retirement age<\/th><td>Age 65<\/td><td>Age 63<\/td>/);
  assert.equal(app.storage.has(originalKey), false);
  const baseline = app.run("model.pots[0].extraMonthly=25; save(); JSON.stringify(model)");
  app.edit('whatIfAge',60);
  app.edit('whatIfTarget',-100);
  app.edit('whatIfExtra',100);
  assert.match(app.element('whatIfResults').innerHTML, /Age 65<\/td><td>Age 60<\/td>/);
  assert.match(app.element('whatIfResults').innerHTML, /£25<\/td><td>£125<\/td>/);
  assert.equal(app.run('JSON.stringify(model)'), baseline);
  assert.equal(app.storage.get(originalKey), baseline);

  const reloaded = startApp(app.storage);
  reloaded.click({tab:'What If'});
  assert.match(reloaded.element('content').innerHTML, /id="whatIfAge"[^>]*value="60"/);
  assert.match(reloaded.element('content').innerHTML, /id="whatIfTarget"[^>]*value="-100"/);
  reloaded.click({},'whatIfReset');
  assert.equal(reloaded.storage.get(scenarioKey), '{}');
  assert.match(reloaded.element('content').innerHTML, /id="whatIfAge"[^>]*value="63"/);
  assert.equal(reloaded.storage.get(originalKey), baseline);
});

test('scenario applies a spending change to each gross phase or to the net household budget', () => {
  const app = startApp();
  assert.equal(app.run(`
    model.flexible=true; model.target70=25000; model.target80=18000;
    let s=whatIfPlan(model,whatIfSettings(model,{targetDelta:-100}));
    [s.target,s.target70,s.target80,model.target].join(',')
  `),'28800,23800,16800,30000');
  assert.equal(app.run(`
    model.useBudget=true; model.expenses[0].amount=300; model.expenses[1].amount=700;
    let b=whatIfPlan(model,whatIfSettings(model,{targetDelta:250}));
    [annualBudget(b),annualBudget(model),b.useBudget].join(',')
  `),'15000,12000,true');
  assert.equal(app.run('annualBudget(whatIfPlan(model,whatIfSettings(model,{targetDelta:-5000})))'),0);
});

test('uses the selected pension, ignores invalid fields, and does not move a stored change to another pot', () => {
  const app = startApp();
  app.run("model.pots.push({name:'Second pension',type:'Pension',balance:50000,monthly:0,growth:0,extraMonthly:25})");
  app.click({tab:'What If'});
  app.edit('whatIfPot',2);
  app.edit('whatIfExtra',50);
  app.edit('whatIfExtra','',false);
  assert.match(app.element('whatIfResults').innerHTML, /Second pension<\/th><td>£25<\/td><td>£75<\/td>/);
  assert.equal(app.run('model.pots[2].extraMonthly'),25);
  app.run("model.pots[2] = {name:'Different pension',type:'Pension',balance:1,monthly:0,growth:0}; render()");
  assert.doesNotMatch(app.element('content').innerHTML, /id="whatIfExtra"/);
  assert.equal(app.run('whatIfPlan(model,whatIfSettings(model,whatIf)).pots[2].extraMonthly'),undefined);
});

test('bridge totals count withdrawals only before State Pension age; shortfall comes from the forecast', () => {
  const app = startApp();
  assert.equal(app.run(`
    model.age=60; model.retire=60; model.end=64; model.stateAge=63;
    model.weekly=0; model.target=12000; model.access=63;
    model.pots=[{name:'Cash',type:'Savings',balance:24000,monthly:0,growth:0}];
    let result=whatIfSummary(model);
    [result.monthlyNet,result.savingsBridge,result.pensionBridge,result.shortfall.split(' (')[0]].join(',')
  `),'1000,24000,0,Age 62');
  assert.equal(app.run('model.retire=63; whatIfSummary(model).savingsBridge'),0);
});
