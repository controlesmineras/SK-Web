const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const context=vm.createContext({});
vm.runInContext(read('backend/apps-script/Code.gs'),context);
const may3={id:'may3',tipo:'ACTA',fecha:'2025-05-03',consecutivo:1};
const may28={id:'may28',tipo:'ACTA',fecha:'2025-05-28',consecutivo:1};
const february={id:'february',fecha:'23/02/2025',consecutivo:1};
const current={id:'current',tipo:'ACTA',fecha:'2026-01-02',consecutivo:12};
const cloud={actas:[may3,may28,february,current]};
const deletion=row=>({...row,deleted:true,syncState:'pending'});
const validate=(rows,data=cloud,role='owner')=>context.validateLastActaDeletion_({actas:rows},data,{role});

test('cada año permite eliminar su última acta y desempata por la fecha del documento',()=>{
  assert.doesNotThrow(()=>validate([deletion(may28)]));
  assert.doesNotThrow(()=>validate([deletion(current)]));
  assert.throws(()=>validate([deletion(may3)]),/última acta/);
  assert.throws(()=>validate([deletion(february)]),/última acta/);
  assert.deepEqual(cloud.actas,[may3,may28,february,current]);
});
test('borrados de un lote se revisan en orden y sus reintentos son válidos',()=>{
  assert.doesNotThrow(()=>validate([deletion(may3),deletion(current),deletion(may28)]));
  const after={actas:[may3,deletion(may28),february,current]};
  assert.doesNotThrow(()=>validate([deletion(may28)],after));
  assert.doesNotThrow(()=>validate([deletion(may3)],after));
});
test('una fecha o número enviados no permiten saltarse una acta posterior',()=>{
  assert.throws(()=>validate([deletion({...may3,fecha:'2025-12-31',consecutivo:100})]),/última acta/);
  const later={actas:[...cloud.actas,{id:'later',fecha:'2025-06-01',consecutivo:1}]};
  assert.throws(()=>validate([deletion(may28)],later),/última acta/);
  assert.throws(()=>validate([deletion(may28)],cloud,'assistant'),/administrador/);
  assert.throws(()=>validate([deletion({id:'missing',fecha:'2025-05-28',consecutivo:1})]),/última acta/);
});
test('la regla central y el listado usan el mismo orden para fechas históricas y empates',()=>{
  const window={addEventListener(){}},document={readyState:'loading',addEventListener(){}};
  vm.runInNewContext(read('actas-admin.js'),{window,document});
  const rows=[...cloud.actas,{...may28,id:'tie',fecha:'28/05/2025'},{id:'high-number',consecutivo:9,fecha:'2025-01-01'}];
  assert.deepEqual(rows.slice().sort(context.compareActas_).map(row=>row.id),rows.slice().sort(window.SKActasAdmin.compareActas).map(row=>row.id));
  assert.equal(context.collaboratorSyncCapabilities_().actaYearDeletionV2,true);
});
