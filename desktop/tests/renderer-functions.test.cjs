'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8');
const asArray=value=>Array.isArray(value)?value:[];
function actualFunction(name,next,context){
  const begin=source.indexOf('  function '+name+'('),end=source.indexOf('  function '+next+'(',begin);
  assert.ok(begin>=0&&end>begin,'Renderer function boundaries');
  return vm.runInNewContext(source.slice(begin,end)+'\n'+name,context);
}

test('renderer resolves canonical IDs and unique aliases without guessing ambiguous aliases',()=>{
  const context={asArray,state:{snapshot:{catalog:[{id:'one',name:'Uno',aliases:['legacy','shared']},{id:'two',name:'Dos',aliases:['shared','one']}]}}};
  const find=actualFunction('catalogItem','itemName',context);
  assert.equal(find('one').name,'Uno');assert.equal(find('legacy').name,'Uno');
  assert.equal(find('shared'),undefined);assert.equal(find('unknown'),undefined);
});

test('accepting another renderer snapshot clears an old import preview and an invalid copy preserves current state',()=>{
  const previous={protocol:'inventory-overview-v1',catalog:[],balances:[],warehouses:[]},prepared={valid:true};
  const state={snapshot:previous,import:prepared,source:'local'},calls=[];
  const apply=actualFunction('applySnapshot','renderConnection',{state,renderSnapshot:()=>calls.push('snapshot'),renderImport:()=>calls.push('import'),updateButtons:()=>calls.push('buttons')});
  assert.throws(()=>apply({protocol:'wrong'},'local'),/formato/);
  assert.equal(state.snapshot,previous);assert.equal(state.import,prepared);
  const next={...previous,sampledAt:'2026-12-13T22:00:00Z'};apply(next,'central');
  assert.equal(state.snapshot,next);assert.equal(state.import,null);assert.equal(state.source,'central');
  assert.deepEqual(calls,['snapshot','import','buttons']);
});

test('renderer counters exclude inactive catalog entries and unavailable or disabled warehouses',()=>{
  const elements=new Map();
  const element=()=>({textContent:'',value:'all',hidden:false,children:[],replaceChildren(...children){this.children=children;},append(...children){this.children.push(...children);},get firstElementChild(){return this.children[0];}});
  const $=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
  const warehouses=[{id:'plaza'},{id:'production'},{id:'desmin'},{id:'obras'},{id:'selectivos'}];
  const snapshot={catalog:[{id:'active'},{id:'inactive',active:false},{id:'deleted',deleted:true}],warehouses:warehouses.map(row=>({...row,enabled:row.id!=='obras',available:row.id!=='desmin'})),loans:[],sampledAt:'2026-12-13T22:00:00Z'};
  const render=actualFunction('renderSnapshot','renderInventory',{$,state:{snapshot,source:'local'},warehouses,quantity:String,date:value=>value,
    node:()=>element(),warehouseLabel:id=>id,renderWarnings:()=>{},renderInventory:()=>{},renderLoans:()=>{},renderConnection:()=>{}});
  render();assert.equal($('catalogCount').textContent,'1');assert.equal($('warehouseCount').textContent,'3');assert.equal($('loanCount').textContent,'0');
  assert.match($('snapshotSource').textContent,/Consulta local/);
});
