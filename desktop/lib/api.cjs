'use strict';

const ALLOWED_ACTIONS=new Set(['adminLogin','adminInventoryOverviewV1']);
const MAX_RESPONSE_BYTES=25*1024*1024;

function endpoint(value){
  let url;try{url=new URL(String(value||'').trim());}catch{throw new Error('Escribe la URL de la implementación de Apps Script.');}
  if(url.protocol!=='https:'||url.hostname!=='script.google.com'||url.port||url.username||url.password||
    !/^\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(url.pathname)||url.search||url.hash)
    throw new Error('Usa la URL de Apps Script que termina en /exec.');
  return url.href;
}

function redirectTarget(value,base){
  let url;try{url=new URL(value,base);}catch{throw new Error('La dirección de respuesta del servicio no es válida.');}
  if(url.protocol!=='https:'||url.username||url.password||url.port||
    !['script.google.com','script.googleusercontent.com'].includes(url.hostname))
    throw new Error('El servicio redirigió a una dirección no permitida. Revisa su implementación.');
  return url.href;
}

function assertTestEnvironment(result,expectedLabId){
  if(result?.environment!=='test'||typeof result.labId!=='string'||!/^[-a-zA-Z0-9_]{1,200}$/.test(result.labId))
    throw new Error('Este enlace no identifica un entorno de pruebas de SK.');
  if(expectedLabId!==undefined&&result.labId!==expectedLabId)
    throw new Error('El servicio cambió de laboratorio. Vuelve a conectar con el enlace de pruebas correcto.');
  return result.labId;
}

async function responseText(response,limit){
  const announced=Number(response.headers?.get('content-length'));
  if(Number.isFinite(announced)&&announced>limit)throw new Error('La respuesta del servicio es demasiado grande.');
  if(!response.body?.getReader){
    const value=await response.text();
    if(Buffer.byteLength(value,'utf8')>limit)throw new Error('La respuesta del servicio es demasiado grande.');
    return value;
  }
  const reader=response.body.getReader(),chunks=[];let bytes=0;
  try{
    while(true){
      const {value,done}=await reader.read();if(done)break;
      bytes+=value.byteLength;
      if(bytes>limit){await reader.cancel();throw new Error('La respuesta del servicio es demasiado grande.');}
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks,bytes).toString('utf8');
  }finally{reader.releaseLock();}
}

async function exchange(apiUrl,{method,body,limit=MAX_RESPONSE_BYTES},fetcher){
  let url=endpoint(apiUrl);
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),45000);
  try{
    for(let redirects=0;redirects<=5;redirects++){
      const response=await fetcher(url,{method,headers:method==='POST'?{'Content-Type':'text/plain;charset=utf-8'}:{},
        ...(body===undefined?{}:{body}),redirect:'manual',signal:controller.signal,cache:'no-store',credentials:'omit'});
      if([301,302,303].includes(response.status)){
        const destination=response.headers.get('location');
        if(!destination)throw new Error('La respuesta del servicio está incompleta.');
        url=redirectTarget(destination,url);method='GET';body=undefined;continue;
      }
      if([307,308].includes(response.status))throw new Error('El servicio solicitó reenviar la petición. Revisa la implementación de pruebas.');
      if(!response.ok)throw new Error('El servicio respondió '+response.status+'. Intenta nuevamente.');
      const source=await responseText(response,limit);
      let result;try{result=JSON.parse(source);}catch{throw new Error('El servicio no devolvió una respuesta válida.');}
      if(result?.ok!==true)throw new Error(typeof result?.error==='string'?result.error.slice(0,600):'El servicio rechazó la consulta.');
      return result;
    }
    throw new Error('El servicio realizó demasiadas redirecciones.');
  }catch(error){
    if(error.name==='AbortError')throw new Error('El servicio tardó más de 45 segundos. Puedes trabajar con la última copia.');
    throw error;
  }finally{clearTimeout(timeout);}
}

async function probeTestEndpoint(apiUrl,fetcher=globalThis.fetch){
  const result=await exchange(apiUrl,{method:'GET',limit:1024*1024},fetcher);
  assertTestEnvironment(result);
  return result;
}

async function request(apiUrl,action,payload={},fetcher=globalThis.fetch){
  if(!ALLOWED_ACTIONS.has(action))throw new Error('Esta aplicación solo permite consultar datos.');
  const fields=action==='adminLogin'?['username','password']:['token'];
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!fields.includes(key)))
    throw new Error('La consulta contiene datos no permitidos.');
  return exchange(apiUrl,{method:'POST',body:JSON.stringify({...payload,action})},fetcher);
}

module.exports={endpoint,redirectTarget,assertTestEnvironment,probeTestEndpoint,request};
