const baseYear=new Date().getFullYear(),defaults={age:45,retire:65,end:95,target:30000,stateAge:67,weekly:241.3,access:57,pots:[{name:'Workplace pension',type:'Pension',balance:125000,monthly:450,growth:3},{name:'Savings & ISAs',type:'Savings',balance:35000,monthly:200,growth:2}]};
let model=structuredClone(defaults);try{const saved=JSON.parse(localStorage.getItem('evergreen-v1'));if(saved&&Array.isArray(saved.pots))model=saved}catch{}
if (!Array.isArray(model.benefits)) model.benefits = [];
model.birthYear ??= baseYear-model.age;
model.age=baseYear-model.birthYear;
model.retire=Math.max(model.age,model.retire);
model.end=Math.max(model.retire,model.end);
let resultGroup='Income';
let tab='Overview',view='Chart';const money=n=>'£'+Math.round(n).toLocaleString('en-GB'),year=a=>baseYear+a-model.age,el=id=>document.getElementById(id),escapeHtml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function incomeTax(income, region) {
 const allowance = Math.max(0, 12570 - Math.max(0, income - 100000) / 2);
 const taxable = Math.max(0, income - allowance);
 const bands = region === 'scotland'
   ? [[3967,.19],[16956,.20],[31092,.21],[62430,.42],[125140,.45],[Infinity,.48]]
   : [[37700,.20],[125140,.40],[Infinity,.45]];
 let tax = 0, lower = 0;
 for (const [upper, rate] of bands) {
   tax += Math.max(0, Math.min(taxable, upper) - lower) * rate;
   if (taxable <= upper) break;
   lower = upper;
 }
 return tax;
}
const frequencies = {Weekly:52, Monthly:12, Quarterly:4, Yearly:1};
const spendingCategories = ['Household bills','Groceries','Transport','Health & care','Leisure & fun','Holidays','Other'];
model.expenses ??= [
 ['Household bills','Council tax','Monthly'],['Household bills','Energy and water','Monthly'],
 ['Groceries','Food and household shopping','Weekly'],['Transport','Travel and running costs','Monthly'],
 ['Health & care','Health and care','Monthly'],['Leisure & fun','Fun money','Monthly'],['Holidays','Holidays','Yearly']
].map(([category,name,frequency])=>({category,name,frequency,amount:0}));
function annualBudget(m) {
 return m.expenses.reduce((sum,item)=>sum+item.amount*frequencies[item.frequency],0);
}
const higherThreshold = region => region === 'scotland' ? 43662 : 50270;
function simulate(m, includeExtras = true) {
 if (!m.manageTax) return project(m,includeExtras,'savings');
 // Compare complete schedules because using savings first can exhaust the bridge to later years.
 const schedules = ['allowance','band','savings'].map(order => project(m,includeExtras,order));
 const score = rows => [
   rows.find(r=>r.gap>.01)?.age ?? Infinity,
   rows.find(r=>r.age>=m.retire && r.higher>.005)?.age ?? Infinity,
   -rows.reduce((sum,r)=>sum+r.gap,0),
   -rows.reduce((sum,r)=>sum+r.tax,0)
 ];
 return schedules.map(rows=>({rows,score:score(rows)})).sort((a,b)=>{
   for (let i=0;i<a.score.length;i++) if(a.score[i]!==b.score[i]) return a.score[i]>b.score[i]?-1:1;
   return 0;
 })[0].rows;
}
function project(m, includeExtras, order){
 const pots=m.pots.map(p=>({...p, crystallised:0})),rows=[];
 let allowance = m.lumpAllowance ?? 268275;
 for(let age=m.age;age<=m.end;age++){
 const retired=age>=m.retire,state=age>=m.stateAge?m.weekly*52:0,pension=pots.filter(p=>p.type==='Pension').reduce((s,p)=>s+p.balance,0),savings=pots.filter(p=>p.type==='Savings').reduce((s,p)=>s+p.balance,0);
 const partnerAge = m.couple ? (m.birthYear ?? baseYear-m.age) + age - m.partnerBirth : null;
 const partnerState = m.couple && partnerAge >= m.partnerStart ? m.partnerWeekly*52 : 0;
 const partnerTax = incomeTax(partnerState,m.region);
 const benefit = m.benefits.reduce((sum, scheme) => age >= scheme.start ? sum + scheme.annual : sum, 0);
 let target = m.target;
 if (m.flexible && age >= 80) target = m.target80 ?? m.target;
 else if (m.flexible && age >= 70) target = m.target70 ?? m.target;
 if (m.useBudget) target=annualBudget(m);
 const base = state + benefit;
 let need=retired?Math.max(0,target-base-partnerState+(m.useBudget?incomeTax(base,m.region)+partnerTax:0)):0,draw=0;
 let extraPaid = 0, lump = 0, freeLump = 0, pensionDraw = 0, freeDraw = 0;
 // One-off cash leaves the portfolio at the beginning of the first eligible retirement year.
 if (age === Math.max(m.retire, m.access)) {
   for (const pot of pots) {
     if (pot.type !== 'Pension' || !pot.lumpPercent) continue;
     const payment = pot.balance * pot.lumpPercent / 100;
     const free = Math.min(payment, pot.balance / 4, allowance);
     allowance -= free;
     // Designate enough funds to release the elected cash; draw any excess from those funds first.
     pot.crystallised = Math.max(0, Math.min(pot.balance - payment, 4 * free - payment));
     pot.balance -= payment;
     lump += payment;
     freeLump += free;
   }
 }
 for (const p of pots) {
   p.balance *= 1 + p.growth / 100;
   p.crystallised *= 1 + p.growth / 100;
   if (retired) continue;
   const extra = includeExtras && p.type === 'Pension' ? (p.extraMonthly ?? 0) * 12 : 0;
   p.balance += 12 * p.monthly + extra;
   extraPaid += extra;
 }
 const fixedTaxable = state + benefit + lump - freeLump;
 function takeSavings() {
   for (const pot of pots.filter(p=>p.type==='Savings')) {
     const take=Math.min(need,pot.balance);
     pot.balance-=take; draw+=take; need-=take;
   }
 }
 function takePension(limit=Infinity) {
   if (age<m.access) return;
   for (const pot of pots.filter(p=>p.type==='Pension')) {
     const room=Math.max(0,limit-fixedTaxable-(pensionDraw-freeDraw));
     const vested=Math.min(pot.crystallised,need,room);
     // Phased withdrawals from untouched funds are up to 25% free, limited across all pots.
     const headroom=room-vested;
     const phased=Math.min(Math.max(0,pot.balance-pot.crystallised),need-vested,headroom+Math.min(headroom/3,allowance));
     const free=Math.min(phased/4,allowance), take=vested+phased;
     pot.crystallised-=vested; pot.balance-=take;
     allowance-=free; freeDraw+=free; pensionDraw+=take; draw+=take; need=Math.max(0,need-take);
   }
 }
 function takeFreeCash() {
   if (age<m.access) return;
   for (const pot of pots.filter(p=>p.type==='Pension')) {
     const free=Math.min(need,allowance,Math.max(0,pot.balance-pot.crystallised)/4);
     pot.crystallised+=3*free; pot.balance-=free; allowance-=free;
     freeDraw+=free; pensionDraw+=free; draw+=free; need-=free;
   }
 }
 // In budget mode each pass funds the extra tax caused by the previous withdrawal.
 // All passes draw from the same balances and the same remaining lifetime allowance.
 do {
   const previousDraw=draw;
   if (order!=='savings') {
     takePension(12570);
     if (order==='allowance') takeSavings();
     takePension(higherThreshold(m.region));
   }
   takeSavings();
   if(order!=='savings') takeFreeCash();
   takePension();
   if (!m.useBudget || !retired) break;
   const availableNet=base+partnerState+draw-incomeTax(base+pensionDraw-freeDraw,m.region)-partnerTax;
   need=Math.max(0,target-availableNet);
   if (draw===previousDraw) break;
 } while (need>.001);
 const primaryTax = incomeTax(base + pensionDraw - freeDraw, m.region);
 const recurringTax = primaryTax + partnerTax;
 const tax = partnerTax + incomeTax(base + pensionDraw - freeDraw + lump - freeLump, m.region);
 const income = base + partnerState + draw;
 const netDraw = pensionDraw - (primaryTax - incomeTax(base, m.region));
 const netIncome = income - recurringTax, netLump = lump - (tax - recurringTax);
 const taxableIncome=fixedTaxable+pensionDraw-freeDraw;
 rows.push({age,partnerAge,partnerState,partnerTax,order,freeDraw,remainingLSA:allowance,taxableIncome,
   higher:Math.max(0,taxableIncome-higherThreshold(m.region))+Math.max(0,partnerState-higherThreshold(m.region)),target:retired ? target : 0,extraPaid,pension,savings,state,benefit,draw,savingsDraw:draw-pensionDraw,pensionDraw,netDraw,
   lump,freeLump,netLump,tax,income,netIncome,netCash:netIncome+netLump,gap:need});
 }return rows
}
const glyphs=['<path d="M3 16h16v3H3zm1-5h13v3H4zm3-5h13v3H7z"/>','<path d="M3 5h16v13H3zM3 9h16m-5 3h5"/>','<path d="m2 8 9-5 9 5H2zm2 11h14M6 10v6m5-6v6m5-6v6"/>'];
function card(i,title,value,note){return '<article class="card"><div class="label"><span class="icon '+['','blue','gold'][i]+'"><svg width="21" height="21" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">'+glyphs[i]+'</svg></span>'+title+'</div><div class="big">'+value+'</div><div class="note">'+note+'</div></article>'}
function chart(rows){
 const W=730,H=238,l=62,r=12,t=30,b=34,w=W-l-r,h=H-t-b,max=Math.max(100,...rows.map(v=>v.pension+v.savings)),unit=10**Math.floor(Math.log10(max/4)),step=Math.ceil(max/4/unit)*unit;
 const X=i=>l+i*w/Math.max(1,rows.length-1),Y=v=>t+h-v*h/(4*step),line=f=>rows.map((v,i)=>(i?'L':'M')+X(i).toFixed(2)+' '+Y(f(v)).toFixed(2)).join(' '),area=f=>line(f)+' L'+X(rows.length-1)+' '+Y(0)+' L'+l+' '+Y(0)+'Z';
 let g='';for(let i=0;i<=4;i++){let y=Y(i*step);g+='<path d="M'+l+' '+y+'h'+w+'" stroke="#dce5df" stroke-dasharray="3 4"/><text x="'+(l-9)+'" y="'+(y+4)+'" text-anchor="end">'+(step*i>=1e6?'£'+step*i/1e6+'m':step*i>=1000?'£'+step*i/1000+'k':'£'+step*i)+'</text>'}
 const ret=X(model.retire-model.age);g+='<path d="'+area(v=>v.pension+v.savings)+'" fill="#cce6b0"/><path d="'+area(v=>v.pension)+'" fill="#86bda9"/><path d="'+line(v=>v.pension+v.savings)+'" fill="none" stroke="#78a466" stroke-width="2"/><path d="'+line(v=>v.pension)+'" fill="none" stroke="#328973" stroke-width="2"/><path d="M'+ret+' '+t+'v'+h+'" stroke="#2e5d4a" stroke-dasharray="4 4"/>';
 const tag=Math.min(W-69,Math.max(l+35,ret));g+='<rect x="'+(tag-60)+'" y="4" width="120" height="22" rx="6" fill="#eaf2e9"/><text x="'+tag+'" y="19" text-anchor="middle" fill="#2b5b44">Retirement · '+model.retire+'</text>';
 const ticks=[...new Set(Array.from({length:6},(_,i)=>Math.round(i*(rows.length-1)/5)))];for(const i of ticks)g+='<text x="'+X(i)+'" y="'+(H-9)+'" text-anchor="'+(i===rows.length-1?'end':'middle')+'">'+rows[i].age+'</text>';
 return '<svg class="plot" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Stacked pension and savings balances by age" font-size="13" fill="#546b60">'+g+'</svg>'
}
function resultTable(rows, columns, monthly=false) {
 const body=rows.map(r=>{
   const ages=model.couple ? r.age+' / '+r.partnerAge : r.age;
   const cells=columns.map(([label,key])=>{
     const value = r.age<model.retire && !['state','partnerState','benefit','extraPaid','pension','savings'].includes(key)
       ? '—' : money(r[key]/(monthly?12:1));
     return `<td data-label="${label}">${value}</td>`;
   }).join('');
   return `<tr><th scope="row">${year(r.age)}<small>${model.couple?'Ages':'Age'} ${ages}</small></th>${cells}</tr>`;
 }).join('');
 return `<div class="scroll result-scroll" tabindex="0" aria-label="Forecast results"><table><thead><tr><th>Year</th>${columns.map(([label])=>'<th scope="col">'+label+'</th>').join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function table(rows) {
 const groups={
   Income:[[model.useBudget?'Net budget':'Gross target','target'],['Gross income','income'],['Net income','netIncome'],['Shortfall','gap']],
   Sources:[['Your State Pension','state'],...(model.couple?[['Partner’s State Pension','partnerState']]:[]),['Defined benefit','benefit'],['Savings used','savingsDraw'],['Pension drawdown','pensionDraw']],
   Balances:[['Pension pots','pension'],['Savings','savings'],['Extra contributions','extraPaid']],
   Tax:[['Your taxable income','taxableIncome'],...(model.couple?[['Partner’s tax','partnerTax']]:[]),['Total tax','tax'],['Above higher rate','higher'],['Tax-free drawdown','freeDraw'],['Allowance left','remainingLSA']],
   Payments:[['Net drawdown','netDraw'],['Gross lump sum','lump'],['Tax-free lump sum','freeLump'],['Net lump sum','netLump'],['Total net cash','netCash']]
 };
 const select=Object.keys(groups).map(k=>`<option ${k===resultGroup?'selected':''}>${k}</option>`).join('');
 return `<div class="result-controls"><label for="resultGroup">Show</label><select id="resultGroup">${select}</select></div>`+
   resultTable(resultGroup==='Balances'||resultGroup==='Sources'?rows:rows.filter(r=>r.age>=model.retire),groups[resultGroup]);
}
function retirementBreakdown(rows, ret) {
 const selected = rows.find(row => row.lump > 0);
 return `<h3>First year of retirement · age ${ret.age}</h3><p>Regular income of <strong>${money(ret.income)} gross</strong> gives you <strong>${money(ret.netIncome)} after estimated tax</strong>. This includes pension pot drawdown of ${money(ret.pensionDraw)} gross and ${money(ret.netDraw)} net.</p>
 ${selected ? `<p>At age ${selected.age}, your one-off pension payment is <strong>${money(selected.lump)} gross</strong>, including ${money(selected.freeLump)} tax free. You receive <strong>${money(selected.netLump)} after estimated tax</strong>.</p>` : model.pots.some(p=>p.type==='Pension' && p.lumpPercent>0) ? '<p>No lump sum is paid within this forecast. Check the access age and available balance.</p>' : ''}`;
}
function number(key,label,min,max,val,step=1,required=true){return '<div class="field"><label for="'+key+'">'+label+'</label><input id="'+key+'" type="number" min="'+min+'" max="'+max+'" step="'+step+'"'+(required?' required':'')+' value="'+val+'"></div>'}
function extraComparison(rows = simulate(model)) {
 if (!model.pots.some(p => p.type === 'Pension' && p.extraMonthly > 0)) return '';
 const baseline = simulate(model, false);
 const i = model.retire - model.age;
 const firstShortfall = forecast => {
   const first = forecast.find(row => row.gap > .01);
   return first ? 'Age ' + first.age : 'None through age ' + model.end;
 };
 const increase = rows[i].pension - baseline[i].pension;
 const paid = rows.reduce((total, row) => total + row.extraPaid, 0);
 return `<div class="panelend"><h3>Effect of extra contributions</h3>
 <p>${money(paid)} in extra payments increases your projected pension pots by <strong>${money(increase)}</strong> at age ${model.retire}.</p>
 <div class="scroll"><table><thead><tr><th scope="col">At your income target</th><th scope="col">Regular only</th><th scope="col">With extras</th></tr></thead>
 <tbody><tr><th scope="row">Pension pots at retirement</th><td>${money(baseline[i].pension)}</td><td>${money(rows[i].pension)}</td></tr>
 <tr><th scope="row">First income shortfall</th><td>${firstShortfall(baseline)}</td><td>${firstShortfall(rows)}</td></tr></tbody></table></div></div>`;
}
function monthlyView(rows) {
 return resultTable(rows.filter(r=>r.age>=model.retire),[[model.useBudget?'Net budget':'Gross target','target'],['Net pot drawdown','netDraw'],['Monthly take-home','netIncome']],true);
}
function taxComparison(rows) {
 if (!model.manageTax) return '';
 const baseline=project(model,true,'savings');
 const first=forecast=>{
   const row=forecast.find(r=>r.age>=model.retire && r.higher>.005);
   return row ? 'Age '+row.age+' ('+year(row.age)+')' : 'None through age '+model.end;
 };
 const total=forecast=>forecast.filter(r=>r.age>=model.retire).reduce((sum,r)=>sum+r.tax,0);
 const orderText={savings:'Savings first',allowance:'Use the Personal Allowance, then savings',band:'Use pension income up to the higher-rate threshold before savings'};
 return `<div class="panelend"><h3>Higher-rate tax outlook</h3><p>Selected approach: ${orderText[rows[0].order]}. The planner compares three withdrawal orders, prioritising how long your income target is funded, then how long higher-rate tax is deferred.</p>
 <div class="scroll"><table><thead><tr><th>Forecast</th><th>Savings first</th><th>Selected approach</th></tr></thead><tbody><tr><th>First higher-rate year</th><td>${first(baseline)}</td><td>${first(rows)}</td></tr><tr><th>Estimated retirement Income Tax</th><td>${money(total(baseline))}</td><td>${money(total(rows))}</td></tr></tbody></table></div>
 <p class="note">Your modelled higher-rate threshold is ${money(higherThreshold(model.region))}. State Pension, defined benefit income and taxable lump sums use up headroom. The annual table shows income above the threshold and the remaining shared lump sum allowance.</p></div>`;
}
function strategySettings() {
 return `<div class="control field"><label for="strategy">Withdrawal strategy</label><select id="strategy"><option value="savings">Savings first</option><option value="managed" ${model.manageTax?'selected':''}>Delay higher-rate tax</option></select></div>`;
}
function drawdownSettings() {
 if(model.useBudget) return `<div class="control"><h3>Household spending target</h3><strong>${money(annualBudget(model)/12)} per month after tax</strong><p class="note">Applies every year from retirement.</p><button class="linkbtn" data-tab="Budget">Edit budget or switch target</button></div>`;
 const label = model.flexible ? 'Before age 70 (£ per year)' : 'Target gross annual income (£)';
 return `<div class="control field"><label for="flexible">Income target</label><select id="flexible">
 <option value="flat">Same each year</option><option value="phased" ${model.flexible?'selected':''}>Vary by age</option></select></div>
 <div class="control">${number('target',label,0,10000000,model.target)}</div>` + (model.flexible ?
 `<div class="control">${number('target70','Age 70 to 79 (£ per year)',0,10000000,model.target70 ?? model.target)}</div>
 <div class="control">${number('target80','Age 80 onwards (£ per year)',0,10000000,model.target80 ?? model.target)}</div>
 <p class="note">Gross annual targets apply from retirement. State Pension and defined benefit income count towards each target.</p>` : '');
}
function overview(){const rows=simulate(model),ret=rows.find(x=>x.age===model.retire),short=rows.find(x=>x.gap>.01);
 return '<div class="cards">'+card(0,'Wealth at retirement',money(ret.pension+ret.savings),'Pensions and savings at age '+model.retire)+card(1,'Forecast annual income',money(ret.income),money(ret.netIncome)+' after estimated tax · first year')+card(2,model.couple?'Combined State Pensions':'Annual State Pension',money((model.weekly+(model.couple?model.partnerWeekly:0))*52),model.couple?'Annual total once both pensions are in payment':'From age '+model.stateAge+' · '+year(model.stateAge))+'</div><div class="grid"><article class="box"><div class="head"><div><h2>'+(view==='Monthly'?'Monthly spending money':view==='Table'?'Yearly cashflow':'Wealth projection')+'</h2><p class="sub">'+(view==='Monthly'?'Average monthly amounts for each year of retirement.':view==='Table'?'Choose the figures you want to explore.':'Your pension and savings balances over time.')+'</p></div><div class="switch">'+['Chart','Table','Monthly'].map(v=>'<button data-view="'+v+'" class="'+(view===v?'on':'')+'">'+(v==='Table'?'Yearly':v)+'</button>').join('')+'</div></div>'+(view==='Chart'?'<div class="legend"><span><i style="background:#86bda9"></i>Pension pots</span><span><i style="background:#cce6b0"></i>Savings</span></div>'+chart(rows):view==='Monthly'?monthlyView(rows):table(rows))+'<div class="chartfoot">'+(view==='Monthly'?'Annual amounts divided by 12. Net regular income includes savings withdrawals and pensions after tax. One-off lump sums are excluded.':view==='Table'?(model.couple?'Ages shown as you / partner · Today’s money':'Figures in today’s money'):'Opening balances by age · In today’s money')+'</div></article><aside class="box"><h2>Retirement settings</h2><div class="control"><div class="line"><label for="retire">Retirement age</label><input id="retire" aria-label="Retirement age" type="number" min="'+model.age+'" max="'+model.end+'" value="'+model.retire+'"></div><input id="slider" aria-label="Adjust retirement age" type="range" min="'+model.age+'" max="'+model.end+'" value="'+model.retire+'"></div><div class="control line"><label for="ryear">Retirement year</label><input id="ryear" type="number" value="'+year(model.retire)+'" min="'+baseYear+'" max="'+year(model.end)+'"></div>'+drawdownSettings()+strategySettings()+'<div class="panelend"><button data-tab="Assumptions" class="linkbtn">Edit model assumptions</button></div></aside></div><div class="box"><h2>Income outlook</h2>'+retirementBreakdown(rows,ret)+'<p>'+ (short?'Your first projected income shortfall is '+money(short.gap)+' at age '+short.age+' ('+year(short.age)+').':'Your projected income meets your '+(model.useBudget?money(annualBudget(model))+' annual net budget':model.flexible?'age-based gross annual targets':money(model.target)+' gross annual target')+' through age '+model.end+'.')+'</p><button class="linkbtn" data-view="Table">View yearly cashflow</button> <button class="linkbtn" data-tab="What If">Compare a What If scenario</button>'+taxComparison(rows)+extraComparison(rows)+'</div>'}
function benefitsPanel() {
 const schemes = model.benefits.map((scheme, i) => {
   const name = escapeHtml(scheme.name);
   return `<div class="asset"><div class="line"><h3>${name}</h3><button class="linkbtn remove" data-benefit-remove="${i}">Remove scheme</button></div>
     <div class="formgrid"><div class="field"><label for="scheme${i}">Scheme name</label><input id="scheme${i}" required maxlength="60" value="${name}"></div>
     ${number('annual'+i,'Annual pension (£)',0,10000000,scheme.annual,.01)}
     ${number('start'+i,'Starting age',18,115,scheme.start)}</div></div>`;
 }).join('');
 return `<section class="box formbox benefit-panel"><div class="head"><h2>Defined benefit pensions</h2><button id="add-benefit" class="btn">Add defined benefit pension</button></div>
 <p class="sub">Use the gross annual pension quoted by your scheme for your chosen starting age, after any lump sum election. Enter it in today’s pounds. The model assumes it keeps pace with inflation.</p>${schemes}</section>`;
}
function pots(){return benefitsPanel()+'<section class="box formbox"><div class="head"><h2>Pots &amp; savings</h2><button id="add" class="btn">+ Add account</button></div><p class="sub">Enter each balance, monthly contribution and annual growth after inflation and fees. For your active workplace pot, enter any extra monthly payment on top of the regular amount. Leave it blank or enter 0 if you make no extra payment. Use the amount credited to the pot. Both payments stop at retirement. Choose 0–100% of each pension pot as a one-off payment. The model pays it at retirement or the pension access age, whichever comes later, and treats it as spent separately from your income target.</p>'+model.pots.map((p,i)=>'<div class="asset"><div class="line"><h3>'+escapeHtml(p.name)+'</h3><button class="linkbtn remove" data-remove="'+i+'">Remove account</button></div><div class="formgrid"><div class="field"><label for="name'+i+'">Account name</label><input required maxlength="60" id="name'+i+'" value="'+escapeHtml(p.name)+'"></div><div class="field"><label for="type'+i+'">Account type</label><select id="type'+i+'">'+['Pension','Savings'].map(t=>'<option '+(t===p.type?'selected':'')+'>'+t+'</option>').join('')+'</select></div>'+number('balance'+i,'Balance (£)',0,1e9,p.balance,.01)+number('monthly'+i,'Monthly addition (£)',0,1e7,p.monthly,.01)+(p.type==='Pension'?number('extraMonthly'+i,'Extra monthly contribution (£)',0,1e7,p.extraMonthly ?? 0,.01,false)+number('lumpPercent'+i,'Retirement lump sum (% of pot)',0,100,p.lumpPercent ?? 0,.01):'')+number('growth'+i,'Real growth (%)',-50,30,p.growth,.01)+'</div></div>').join('')+'<div id="extra-comparison" aria-live="polite">'+extraComparison()+'</div></section>'}
function taxSettings() {
 return `<h3>Retirement income tax</h3><div class="formgrid"><div class="field"><label for="region">Tax residence</label><select id="region"><option value="ruk">England, Wales or Northern Ireland</option><option value="scotland" ${model.region==='scotland'?'selected':''}>Scotland</option></select></div>
 ${number('lumpAllowance','Remaining lump sum allowance (£)',0,10000000,model.lumpAllowance ?? 268275,.01)}</div>
 <p class="note">Estimates use 2026/27 income tax bands and the standard Personal Allowance, tapered for higher incomes. These stay fixed in today’s pounds throughout the forecast. Only the pension income entered here is taxed. Savings withdrawals are treated as capital.</p>
 <p class="note">Enter your available tax-free cash allowance after any previous use. Pots are assumed uncrystallised at the start. The model takes available tax-free cash first for the one-off payment, usually up to 25% of each pot. With higher-rate planning, the model can also take just the remaining tax-free cash in stages, leaving the associated taxable funds invested. Regular mixed withdrawals use crystallised funds first, then phased withdrawals with up to 25% tax free, subject to the remaining shared allowance.</p>
 <p class="note">Tax is allocated to State Pension and defined benefit income first, regular drawdown next and the one-off payment last. Actual PAYE deductions can differ from this full-year estimate.</p>
 <p><a href="https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027">2026/27 tax rates</a> · <a href="https://www.gov.uk/tax-on-pension/tax-free">Pension lump sum rules</a></p>`;
}
function budgetTotals() {
 const total=annualBudget(model);
 return `<div><span>Required net income</span><strong>${money(total/12)} <small>/ month</small></strong></div><div><span>Annual spending</span><strong>${money(total)} <small>/ year</small></strong></div>`;
}
function budget() {
 const options=(items,value)=>items.map(item=>`<option ${value===item?'selected':''}>${item}</option>`).join('');
 const rows=model.expenses.map((item,i)=>`<div class="expense" data-expense="${i}">
 <label>Expense<input data-key="name" maxlength="80" value="${escapeHtml(item.name)}"></label>
 <label>Category<select data-key="category">${options(spendingCategories,item.category)}</select></label>
 <label>Amount (£)<input data-key="amount" type="number" min="0" max="10000000" step=".01" value="${item.amount}"></label>
 <label>Frequency<select data-key="frequency">${options(Object.keys(frequencies),item.frequency)}</select></label>
 <button class="linkbtn remove" data-drop="${i}" aria-label="Remove ${escapeHtml(item.name)}">Remove</button></div>`).join('');
 return `<section class="box formbox"><h2>Retirement budget</h2>
 <p>Enter what you expect your household to spend in today’s pounds. Use the frequency you actually pay each bill.</p>
 <div class="budget-totals" id="budget-totals" aria-live="polite">${budgetTotals()}</div>
 <div class="budget-actions"><label><input type="checkbox" id="useBudget" ${model.useBudget?'checked':''}> Use this budget as my retirement income target</label>
 <button class="linkbtn" data-tab="Overview">View forecast</button></div>
 <p class="note">When selected, this net budget applies throughout retirement. Switch it off to return to your previous gross targets.</p>
 ${rows}<button class="btn" id="add-expense">Add expense</button></section>`;
}
function household() {
 const person=(partner)=>{
   const birth=partner?model.partnerBirth:model.birthYear, start=partner?model.partnerStart:model.stateAge;
   return `<article class="person"><h3>${partner?'Your partner':'You'}</h3>
   ${number(partner?'partnerBirth':'birthYear','Year of birth',baseYear-115,baseYear-18,birth)}
   ${number(partner?'partnerStart':'stateAge','State Pension starting age',60,100,start)}
   ${number(partner?'partnerWeekly':'weekly','Weekly State Pension forecast (£)',0,2000,partner?model.partnerWeekly:model.weekly,.01)}
   <p class="note">State Pension starts in ${birth+start}.</p></article>`;
 };
 return `<section class="box formbox"><h2>Your household</h2><p>Who is this retirement plan for?</p>
 <div class="switch" aria-label="Household type"><button data-house="single" aria-pressed="${!model.couple}" class="${model.couple?'':'on'}">Just me</button><button data-house="couple" aria-pressed="${!!model.couple}" class="${model.couple?'on':''}">A couple</button></div>
 <div class="people">${person(false)}${model.couple?person(true):''}</div>
 <p class="note">Use the age each person turns in the calendar year. The forecast includes a full year of payments from the selected starting year.</p>
 ${model.couple?'<p class="note">The retirement date and age-based targets follow your age. Targets cover both of you. Your partner’s State Pension is taxed separately. Private pension pots and defined benefit schemes are assigned to you.</p>':''}
 <p><a href="https://www.gov.uk/check-state-pension" target="_blank" rel="noopener">Check your State Pension forecast</a> · <a href="https://www.gov.uk/state-pension-age" target="_blank" rel="noopener">Check your starting age</a></p><button class="btn" data-tab="Overview">View forecast</button></section>`;
}
const whatIfKey = 'evergreen-what-if-v1';
const whatIfInputs = {whatIfAge:'age', whatIfTarget:'targetDelta', whatIfExtra:'extraDelta'};
let whatIf = {};
try {
 const saved = JSON.parse(localStorage.getItem(whatIfKey));
 if (saved && typeof saved === 'object' && !Array.isArray(saved)) whatIf = saved;
} catch {}
function saveWhatIf() {
 try { localStorage.setItem(whatIfKey, JSON.stringify(whatIf)); } catch {}
}
function whatIfSettings(base, draft) {
 const pensions = base.pots.flatMap((pot, index) => pot.type === 'Pension' ? [{pot,index}] : []);
 const selected = draft.potIndex === undefined ? pensions[0] :
   pensions.find(({pot,index}) => index === draft.potIndex && pot.name === draft.potName);
 const limit = value => Number.isFinite(value) ? Math.max(-100000, Math.min(100000,value)) : 0;
 const age = Number.isInteger(draft.age) ? draft.age : base.retire - 2;
 return {
   age: Math.max(base.age, Math.min(base.end, age)),
   targetDelta: limit(draft.targetDelta),
   extraDelta: selected ? limit(draft.extraDelta) : 0,
   pensions, selected
 };
}
function whatIfPlan(base, settings) {
 const scenario = structuredClone(base);
 scenario.retire = settings.age;
 const annualDelta = settings.targetDelta * 12;
 const adjust = amount => Math.max(0, amount + annualDelta);
 if (scenario.useBudget) {
   // The alternate target is a total, not an edit to any of the saved budget items.
   scenario.expenses = [{amount:adjust(annualBudget(base)),frequency:'Yearly'}];
 } else {
   scenario.target = adjust(base.target);
   if (base.flexible) {
     scenario.target70 = adjust(base.target70 ?? base.target);
     scenario.target80 = adjust(base.target80 ?? base.target);
   }
 }
 if (settings.selected) {
   const pot = scenario.pots[settings.selected.index];
   pot.extraMonthly = Math.min(1e7, Math.max(0, (pot.extraMonthly ?? 0) + settings.extraDelta));
 }
 return scenario;
}
function whatIfSummary(plan) {
 const rows = simulate(plan);
 const first = rows.find(row => row.age === plan.retire);
 const shortfall = rows.find(row => row.age >= plan.retire && row.gap > .01);
 const beforeState = rows.filter(row => row.age >= plan.retire && row.age < plan.stateAge);
 return {
   age: first.age, monthlyTarget: first.target / 12, monthlyNet: first.netIncome / 12,
   savingsBridge: beforeState.reduce((total,row) => total + row.savingsDraw, 0),
   pensionBridge: beforeState.reduce((total,row) => total + row.pensionDraw, 0),
   shortfall: shortfall ? 'Age ' + shortfall.age + ' (' + year(shortfall.age) + ')' : 'None through age ' + plan.end
 };
}
function whatIfResults(settings = whatIfSettings(model, whatIf)) {
 const scenario = whatIfPlan(model, settings);
 const a = whatIfSummary(model), b = whatIfSummary(scenario);
 const rows = [
   ['Retirement age','Age ' + a.age,'Age ' + b.age],
   [model.useBudget ? 'Starting target · monthly after tax' : 'Starting target · monthly before tax',money(a.monthlyTarget),money(b.monthlyTarget)],
   ['First year’s monthly income after tax',money(a.monthlyNet),money(b.monthlyNet)],
   ['Savings withdrawn before your State Pension age',money(a.savingsBridge),money(b.savingsBridge)],
   ['Private pension drawn before your State Pension age · gross',money(a.pensionBridge),money(b.pensionBridge)],
   ['First year below target',a.shortfall,b.shortfall]
 ];
 if (settings.selected) {
   const index = settings.selected.index;
   rows.splice(2,0,['Extra monthly payment into ' + settings.selected.pot.name,money(model.pots[index].extraMonthly ?? 0),money(scenario.pots[index].extraMonthly)]);
 }
 return `<div class="scroll what-if-comparison"><table aria-label="Retirement scenario comparison"><thead><tr><th scope="col">Measure</th><th scope="col">My plan</th><th scope="col">What If</th></tr></thead>
 <tbody>${rows.map(([label, original, alternate])=>`<tr><th scope="row">${escapeHtml(label)}</th><td>${original}</td><td>${alternate}</td></tr>`).join('')}</tbody></table></div>
 <p class="note">In today’s pounds. Regular after-tax income includes savings withdrawals but excludes one-off lump sums. Draws are totalled from retirement until your State Pension age or the end of the forecast, whichever comes first. This is an illustration, not a recommendation.</p>`;
}
function whatIfPanel() {
 const settings = whatIfSettings(model, whatIf);
 const options = settings.pensions.map(({pot,index})=>`<option value="${index}"${index===settings.selected?.index?' selected':''}>${escapeHtml(pot.name)}</option>`).join('');
 return `<section class="box formbox"><div class="head"><h2>What If</h2><button id="whatIfReset" class="linkbtn">Reset comparison</button></div>
 <p>Explore a different retirement age, spending target or contribution. Your saved plan stays as it is.</p>
 <div class="formgrid">
 ${number('whatIfAge','Retirement age',model.age,model.end,settings.age)}
 ${number('whatIfTarget',model.useBudget?'Change to monthly budget after tax (£)':'Change to monthly target before tax (£)',-100000,100000,settings.targetDelta,.01)}
 ${settings.pensions.length?`<div class="field"><label for="whatIfPot">Pension for extra payments</label><select id="whatIfPot"><option value="">No pension change</option>${options}</select></div>` +
 (settings.selected ? number('whatIfExtra','Change to extra monthly payment (£)',-100000,100000,settings.extraDelta,.01):''):''}
 </div><p class="note">Enter a negative amount to reduce a target or payment, or 0 to leave it as it is. Amounts cannot go below £0.</p>
 <div id="whatIfResults" aria-live="polite">${whatIfResults(settings)}</div></section>`;
}
function assumptions(){return '<section class="box formbox"><h2>Model assumptions</h2><p>Set your forecast horizon, pension access and tax assumptions.</p><button class="linkbtn" data-tab="Household">Edit birth years and State Pensions</button><div class="formgrid panelend">'+number('end','Your final forecast age',model.retire,115,model.end)+number('access','Your pension access age',18,100,model.access)+'</div>'+taxSettings()+'</section>'}
function render(){document.querySelectorAll('nav button').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-current',b.dataset.tab===tab?'page':'false')});el('content').innerHTML=tab==='Budget'?budget():tab==='Household'?household():tab==='Overview'?overview():tab==='What If'?whatIfPanel():tab==='Assumptions'?assumptions():pots()}
function save(){try{localStorage.setItem('evergreen-v1',JSON.stringify(model))}catch{}render()}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
 if(b.id==='whatIfReset'){
   whatIf={};saveWhatIf();render();el('whatIfReset').focus();return;
 }
 if(b.id==='add-expense'){
   model.expenses.push({name:'New expense',category:'Other',frequency:'Monthly',amount:0});save();
   const name=document.querySelector('.expense:last-of-type input[data-key="name"]');name?.select();return;
 }
 if(b.dataset.drop!==undefined){model.expenses.splice(Number(b.dataset.drop),1);save();return}
 if(b.dataset.house){
   model.couple=b.dataset.house==='couple';
   model.partnerBirth ??= model.birthYear; model.partnerWeekly ??= 0; model.partnerStart ??= 67;
   save();return;
 }
 if(b.dataset.tab){tab=b.dataset.tab;render()}else if(b.dataset.view){view=b.dataset.view;render();if(b.textContent.includes('yearly'))document.querySelector('.grid').scrollIntoView({behavior:'smooth'})}else if(b.id==='help')document.querySelector('dialog').showModal();else if(b.id==='close')document.querySelector('dialog').close();else if(b.id==='add-benefit'){
 model.benefits.push({name:'New scheme',annual:0,start:model.retire});
 save();
 const name=el('scheme'+(model.benefits.length-1));name.focus();name.select();
 }else if(b.dataset.benefitRemove!==undefined){
 model.benefits.splice(Number(b.dataset.benefitRemove),1);save();
 }else if(b.id==='add'){model.pots.push({name:'New account',type:'Savings',balance:0,monthly:0,growth:2});save();el('name'+(model.pots.length-1)).focus()}else if(b.dataset.remove!==undefined){model.pots.splice(+b.dataset.remove,1);save()}});
function updateExpense(field){
 const row=field.closest('[data-expense]');
 if(!row || !field.dataset.key) return false;
 if(field.validity.valid){
   const key=field.dataset.key;
   model.expenses[Number(row.dataset.expense)][key]=key==='amount'?Number(field.value):field.value;
   el('budget-totals').innerHTML=budgetTotals();
   try{localStorage.setItem('evergreen-v1',JSON.stringify(model))}catch{}
 }
 return true;
}
document.addEventListener('input',e=>{
 if(updateExpense(e.target))return;
 const f=e.target;
 if(Object.hasOwn(whatIfInputs,f.id)){
   if (!f.value || !f.validity.valid) return;
   const settings=whatIfSettings(model,whatIf);
   if(f.id==='whatIfExtra'){
     if(!settings.selected) return;
     whatIf.potIndex=settings.selected.index;
     whatIf.potName=settings.selected.pot.name;
   }
   whatIf[whatIfInputs[f.id]]=Number(f.value);
   saveWhatIf();
   el('whatIfResults').innerHTML=whatIfResults();
   return;
 }
 const extraField = /^extraMonthly(\d+)$/.exec(f.id);
 if (extraField) {
   if (!f.validity.valid) return;
   model.pots[Number(extraField[1])].extraMonthly = Number(f.value);
   try{localStorage.setItem('evergreen-v1',JSON.stringify(model))}catch{}
   el('extra-comparison').innerHTML = extraComparison();
   return;
 }
 if(!['retire','slider','ryear','target','target70','target80'].includes(f.id)||!f.value||!f.validity.valid)return;
 if(f.id.startsWith('target'))model[f.id]=+f.value;
 else model.retire=f.id==='ryear'?model.age+(+f.value-baseYear):+f.value;
 const updated=document.createElement('div');updated.innerHTML=overview();
 for(const selector of ['.cards','.grid article','#content > .box']){const fresh=updated.querySelector(selector.replace('#content > ',':scope > '));document.querySelector(selector).replaceWith(fresh)}
 for(const [id,value] of [['slider',model.retire],['retire',model.retire],['ryear',year(model.retire)]])if(id!==f.id)el(id).value=value;
 try{localStorage.setItem('evergreen-v1',JSON.stringify(model))}catch{}
});
document.addEventListener('change',e=>{const f=e.target;if(!f.matches('#content input,#content select'))return;if(!f.reportValidity())return;
 if(f.id==='whatIfPot'){
   const index=f.value==='' ? null : Number(f.value);
   const pension=index===null ? null : model.pots[index];
   whatIf.potIndex=pension?.type==='Pension' ? index : null;
   whatIf.potName=pension?.type==='Pension' ? pension.name : null;
   whatIf.extraDelta=0;
   saveWhatIf();render();el('whatIfPot').focus();return;
 }
 if(Object.hasOwn(whatIfInputs,f.id))return;
 if(updateExpense(f))return;
 if(f.id==='useBudget'){model.useBudget=f.checked;save();return}
 if(f.id==='resultGroup'){resultGroup=f.value;render();el('resultGroup').focus();return}
 if(f.id==='birthYear'){
   model.birthYear=Number(f.value); model.age=baseYear-model.birthYear;
   model.retire=Math.max(model.retire,model.age); model.end=Math.max(model.retire,model.end);
   save();return;
 }
 if(f.id==='strategy'){model.manageTax=f.value==='managed';save();return}
 if(f.id==='flexible'){
   model.flexible=f.value==='phased';
   if(model.flexible){model.target70 ??= model.target;model.target80 ??= model.target}
   save();return;
 }
 if(f.id.startsWith('target') || f.id.startsWith('extraMonthly'))return;if(['retire','ryear','target','slider'].includes(f.id)&&f.value)return;const schemeField = /^(scheme|start|annual)(\d+)$/.exec(f.id);
 if (schemeField) {
   const scheme=model.benefits[Number(schemeField[2])];
   if (schemeField[1]==='scheme') {scheme.name=f.value;f.closest('.asset').querySelector('h3').textContent=f.value}
   else scheme[schemeField[1]]=Number(f.value);
   try{localStorage.setItem('evergreen-v1',JSON.stringify(model))}catch{}
   return;
 }
 const id=f.id,v=f.value,m=id.match(/^(name|type|balance|monthly|growth|lumpPercent)(\d+)$/);if(m){model.pots[+m[2]][m[1]]=['name','type'].includes(m[1])?v:+v}else if(id==='slider'||id==='ryear')model.retire=id==='slider'?+v:model.age+(+v-baseYear);else model[id]=id==='region'?v:+v;save()});
function landscape(){const c=el('land'),d=devicePixelRatio||1,w=c.clientWidth,h=c.clientHeight;c.width=w*d;c.height=h*d;const ctx=c.getContext('2d');ctx.scale(d,d);ctx.scale(w/520,h/170);
 for(let i=0;i<78;i++){ctx.beginPath();for(let x=-5;x<530;x+=3){const y=102+i*2.4-48*Math.sin(x/96+i*.018)-35*Math.sin(x/59-i*.022)-.14*x; x===-5?ctx.moveTo(x,y):ctx.lineTo(x,y)}ctx.strokeStyle=i%6===0?'#b1d98891':'#99ce927a';ctx.lineWidth=.75;ctx.stroke()}}
render();landscape();window.addEventListener('resize',landscape);
