const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
function app(){
 const nodes={'#assetSearch':{value:''},'#assetAdminList':{}};
 const ctx=vm.createContext({window:{addEventListener(){}},document:{querySelector:key=>nodes[key]}});
 for(const file of ['asset-search.js','asset-record-rules.js','asset-list-order.js'])vm.runInContext(read(file),ctx);
 return {query:ctx.window.SKAssetSearch.query,indexText:ctx.window.SKAssetSearch.indexText,ownership:ctx.window.SKAssetOwnership,nodes};
}
test('resalta cada fragmento literal y conserva tildes, puntuación y texto seguro',()=>{
 const {query}=app(),q=query('  guIa  a.2 ');
 assert.equal(q.html('Guía A.2 <gui\u0301a>'),'<mark>Guía</mark> <mark>A.2</mark> &#60;<mark>guía</mark>&#62;');
 assert.equal(q.matches('A-2 Guía'),false);
 assert.equal(query('ana').html('Banana'), 'B<mark>anana</mark>');
 assert.equal(query('[').html('YT [52]'), 'YT <mark>[</mark>52]');
});
test('registro y consulta filtran todas las palabras y explican coincidencias con marcas históricas',()=>{
 const {nodes,ownership}=app();
 const rows=[
  {id:'a',clase:'Taladro',modelo:'M2',marcaPrevia:'Guía-52',mina:'Providencia'},
  {id:'Guía-52',clase:'Taladro',modelo:'M2',mina:'Providencia',updatedAt:'2052'},
  {id:'c',clase:'Taladro',marcaPrevia:'Guía-52',mina:'Sandra K'},
  {id:'gone',deleted:true,clase:'Taladro',marcaPrevia:'Guía-52',mina:'Providencia'}
 ];
 nodes['#assetSearch'].value='GUIA-52  provi';
 ownership.render(rows);
 const html=nodes['#assetAdminList'].innerHTML;
 assert.equal((html.match(/<button/g)||[]).length,1);
 assert.match(html,/data-id="a"/);
 assert.match(html,/assetListCaption">Marca anterior<\/span><span class="assetListValue"><mark>Guía-52<\/mark>/);
 assert.match(html,/<mark>Provi<\/mark>dencia/);
 assert.equal(ownership.results(rows,'2052').length,0);
 assert.equal(ownership.results(rows,'').length,3);
 nodes['#assetSearch'].value='desconocido';ownership.render(rows);
 assert.doesNotMatch(nodes['#assetAdminList'].innerHTML,/<button/);
});
test('documentos técnicos y serial oculto de columna no aparecen como coincidencias',()=>{
 const asset={id:'a123',clase:'Columna',numeroClase:'52',serial:'oculto',syncState:'pending'};
 const describe=()=>['Columna'];
 const {query}=app();
 for(const term of ['oculto','pending','a123'])assert.equal(query(term).rows([asset],describe).length,0);
 const [row]=query('52 columna').rows([asset],describe);
 assert.equal(row.detail,'N.º de clase: 52');
});
test('el índice del listado respeta los alias, las tildes y los campos ocultos del buscador',()=>{
 const {query,indexText}=app();
 const asset={clase:'Columna',serial:'oculto',marcaAnterior:'Externa 23116876',numeroClase:'P1',orden:'interno',fabricante:'No aplica'};
 const label='Columna.29 · Ubicación Norte',index=indexText(asset,label);
 for(const input of ['externa ubicacion','P1 23116876','oculto','interno','aplica','otra','']){
  const q=query(input);assert.equal(q.matchesIndex(index),q.extra(asset,label)!==null,input);
 }
});

test('el serial No registra se puede repetir y no produce coincidencias parciales ni completas',()=>{
 const {query,indexText,ownership}=app();
 const rows=[{id:'a',clase:'Taladro',serial:'No registra',mina:'Sandra K'},{id:'b',clase:'Taladro',serial:' NO  REGISTRA ',mina:'Providencia'},{id:'c',clase:'Taladro',serial:'No registra-123'}];
 for(const input of ['registra','no registra']){
  assert.deepEqual(Array.from(ownership.results(rows,input),r=>r.asset.id),['c']);
  assert.equal(query(input).matchesIndex(indexText(rows[0],'Taladro')),false);
 }
 assert.equal(ownership.results(rows,'Taladro').length,3);
});
