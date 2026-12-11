// Compatibilidad de campos de activos v2.
// Separa internamente NÚMERO DE CLASE de la marcación física y admite series como P1, P2...
(()=>{
const clean=v=>(v??'').toString().trim();
const isNum=v=>/^\d+$/.test(clean(v));
const isClassNo=v=>/^[A-Z]*\d+[A-Z]*$/i.test(clean(v));
function romanToInt(s){s=clean(s).toUpperCase();if(!/^[IVXLCDM]+$/.test(s))return null;const v={I:1,V:5,X:10,L:50,C:100,D:500,M:1000};let n=0;for(let i=0;i<s.length;i++)n+=(v[s[i]]<(v[s[i+1]]||0))?-v[s[i]]:v[s[i]];return n||null}
function canonical(a){
  const yt=window.SKAssetRules?.isYtClass?.(a.clase)??/^yt$/i.test(clean(a.clase));
  let numero=clean(a.numeroClase||a.numeroYT);
  let marca=clean(a.marcaActual||a.marcaInterna);
  const equivalencia=clean(a.numeroMarcaActual||a.marcaAnterior);
  const orden=clean(a.orden);
  if(yt){
    // Aceptar 5A, 6CH y P1 aunque la ficha tenga un orden o una marca anterior.
    if(window.SKAssetRules?.ytClassNumber)numero=window.SKAssetRules.ytClassNumber(a);
    else if(!isClassNo(numero))numero=isNum(orden)?orden:(romanToInt(numero)?'':numero);
    if(!marca && a.numeroYT && romanToInt(a.numeroYT)) marca=clean(a.numeroYT);
  }
  return {numeroClase:numero,marcaActual:marca,numeroMarcaActual:equivalencia};
}
window.SKAssetFields={canonical,numero:a=>canonical(a).numeroClase,marca:a=>canonical(a).marcaActual};
// Los alias históricos se interpretan al leer, sin crear cambios pendientes.
})();
