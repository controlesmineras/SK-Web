(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const bridge = window.skDesktop;
  const warehouses = [
    {id:'plaza',label:'Plaza B.'}, {id:'production',label:'Producción'}, {id:'desmin',label:'DESMIN'},
    {id:'obras',label:'Obras Civiles'}, {id:'selectivos',label:'Selectivos'}
  ];
  const pageTitles = {
    inventory:['Inventario general','Existencias disponibles por bodega.'],
    loans:['Préstamos','Elementos prestados y responsables pendientes de devolución.'],
    history:['Histórico','Consulta los movimientos de una copia SQLite local.'],
    import:['Preparar importación','Revisa tus conteos antes de llevarlos a SK Web.']
  };
  const state = {view:'inventory',snapshot:null,connected:false,source:'',busy:false,history:null,import:null};
  const numberFormat = new Intl.NumberFormat('es-CO',{maximumFractionDigits:6});
  const dateFormat = new Intl.DateTimeFormat('es-CO',{timeZone:'America/Bogota',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  const collator = new Intl.Collator('es',{numeric:true,sensitivity:'base'});
  const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  const asArray = value => Array.isArray(value) ? value : [];
  const amount = value => value === null || value === undefined || value === '' || typeof value === 'boolean' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
  const quantity = value => amount(value) === null ? '—' : numberFormat.format(amount(value));
  const plural = (count,one,many) => quantity(count)+' '+(count === 1 ? one : many);
  function node(tag,className,text) {
    const result = document.createElement(tag);
    if(className) result.className = className;
    if(text !== undefined) result.textContent = String(text);
    return result;
  }
  function date(value) {
    if(!value) return '—';
    const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? value+'T12:00:00Z' : value);
    return Number.isFinite(parsed.getTime()) ? dateFormat.format(parsed) : '—';
  }
  function message(error) {
    return String(error?.message || error || 'No fue posible completar la operación.')
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'').slice(0,900);
  }
  function showMessage(text,type='info') {
    $('globalMessageText').textContent = text;
    $('globalMessage').className = 'message'+(type === 'info' ? '' : ' '+type);
    $('globalMessage').hidden = false;
  }
  function clearMessage() { $('globalMessage').hidden = true; }
  function invoke(method,...args) {
    if(!bridge || typeof bridge[method] !== 'function') throw new Error('Esta función está disponible en SK Web de escritorio.');
    return bridge[method](...args);
  }
  function updateButtons() {
    const snapshot = Boolean(state.snapshot), history = Boolean(state.history);
    document.querySelectorAll('[data-action]').forEach(button => {
      const action = button.dataset.action;
      let enabled = Boolean(bridge);
      if(['save-snapshot','export-inventory','prepare-import','save-import-template'].includes(action)) enabled = enabled && snapshot;
      if(action === 'refresh') enabled = enabled && state.connected;
      if(action === 'export-history') enabled = enabled && history && Boolean(state.history.filters);
      if(action === 'save-import') enabled = enabled && state.import?.valid === true && !asArray(state.import.errors).length;
      button.disabled = state.busy || !enabled;
    });
    $('connectButton').hidden = state.connected;
    $('disconnectButton').hidden = !state.connected;
    $('historyQueryButton').disabled = state.busy || !history;
    $('historyPageSize').disabled = state.busy || !history;
    $('historyPrevious').disabled = state.busy || !history || state.history.page <= 1;
    $('historyNext').disabled = state.busy || !history || state.history.page * state.history.pageSize >= state.history.total;
    $('connectSubmit').disabled = state.busy;
    document.querySelectorAll('#connectDialog [data-close-dialog]').forEach(button => {button.disabled = state.busy;});
    $('mainContent').setAttribute('aria-busy',String(state.busy));
  }
  async function run(label,work) {
    if(state.busy) return;
    state.busy = true;updateButtons();showMessage(label);
    try { await work(); }
    catch(error) { showMessage(message(error),'error'); }
    finally { state.busy = false;updateButtons(); }
  }
  function changeView(view) {
    if(!Object.hasOwn(pageTitles,view)) return;
    state.view = view;
    document.querySelectorAll('[data-view]').forEach(button => {
      const active = button.dataset.view === view;
      button.classList.toggle('active',active);
      if(active) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-page]').forEach(page => {page.hidden = page.dataset.page !== view;});
    $('pageTitle').textContent = pageTitles[view][0];$('pageSubtitle').textContent = pageTitles[view][1];
  }
  function warehouse(id) {
    return asArray(state.snapshot?.warehouses).find(row => String(row.id) === String(id)) || warehouses.find(row => row.id === id);
  }
  function warehouseLabel(id) { return warehouse(id)?.label || String(id || 'Sin bodega'); }
  function catalogItem(id) {
    const catalog = asArray(state.snapshot?.catalog), exact = catalog.find(row => String(row.id) === String(id));
    if(exact) return exact;
    const matches = catalog.filter(row => asArray(row.aliases).some(alias => String(alias) === String(id)));
    return matches.length === 1 ? matches[0] : undefined;
  }
  function itemName(id,fallback) { return catalogItem(id)?.name || fallback || 'Elemento sin nombre'; }
  function itemKind(item) {
    return item.isFixedAsset ? 'Activo fijo' : item.isYtSpare ? ['Repuesto',item.spareEquipment].filter(Boolean).join(' · ') : 'Elemento común';
  }
  function inventoryIndex() {
    const result = new Map();
    for(const row of asArray(state.snapshot?.balances)) result.set(String(row.itemId)+'|'+String(row.warehouseId),row);
    return result;
  }
  function stock(index,itemId,warehouseId) {
    if(!state.snapshot || warehouse(warehouseId)?.enabled === false || warehouse(warehouseId)?.available === false) return null;
    return amount(index.get(String(itemId)+'|'+warehouseId)?.quantity);
  }
  function numberCell(value,extra='') {
    const known = amount(value), result = node('td','numeric '+(known === null ? 'quantity-unknown' : known === 0 ? 'quantity-zero' : 'quantity-positive')+(extra ? ' '+extra : ''),quantity(known));
    if(known === null) result.setAttribute('aria-label','Dato no disponible');
    return result;
  }
  function applySnapshot(snapshot,source) {
    if(!snapshot || snapshot.protocol !== 'inventory-overview-v1' || !Array.isArray(snapshot.catalog) || !Array.isArray(snapshot.balances) || !Array.isArray(snapshot.warehouses)) {
      throw new Error('La copia no tiene el formato de inventario unificado. Abre una copia compatible o actualiza el servicio central.');
    }
    state.snapshot = snapshot;state.source = source;state.import = null;
    renderSnapshot();renderImport();updateButtons();
  }
  function renderConnection() {
    $('connectionBadge').classList.toggle('connected',state.connected);
    $('connectionText').textContent = state.connected ? 'Conectado' : 'Consulta local';
  }
  function renderWarnings() {
    const warnings = asArray(state.snapshot?.warnings);
    $('warningPanel').hidden = !warnings.length;
    $('warningList').replaceChildren(...warnings.map(warning => node('li','',typeof warning === 'string' ? warning : warning.message || warning.detail || 'Una bodega no devolvió todos sus datos.')));
  }
  function renderSnapshot() {
    const snapshot = state.snapshot;
    $('catalogCount').textContent = snapshot ? quantity(snapshot.catalog.filter(item => !item.deleted && item.active !== false).length) : '—';
    $('warehouseCount').textContent = snapshot ? quantity(warehouses.filter(row => snapshot.warehouses.some(entry => entry.id === row.id && entry.enabled !== false && entry.available !== false)).length) : '—';
    const loans = snapshot && Array.isArray(snapshot.loans) ? snapshot.loans.length : null;
    $('loanCount').textContent = quantity(loans);$('navLoanCount').textContent = quantity(loans);$('navLoanCount').hidden = loans === null || loans === 0;
    $('snapshotDate').textContent = snapshot ? date(snapshot.sampledAt) : 'Sin datos';
    $('snapshotSource').textContent = snapshot ? state.source === 'central' ? 'Consulta del servicio central' : 'Copia guardada · Consulta local' : 'Abre una copia o conecta el servicio';
    const selected = $('loanWarehouse').value;
    $('loanWarehouse').replaceChildren(node('option','','Todas las bodegas'));
    $('loanWarehouse').firstElementChild.value = 'all';
    for(const row of warehouses) { const option = node('option','',warehouseLabel(row.id));option.value = row.id;$('loanWarehouse').append(option); }
    $('loanWarehouse').value = selected || 'all';
    renderWarnings();renderInventory();renderLoans();renderConnection();
  }
  function renderInventory() {
    const snapshot = state.snapshot, index = inventoryIndex(), query = normalize($('inventorySearch').value), type = $('inventoryType').value, onlyAvailable = $('onlyAvailable').checked;
    const catalog = asArray(snapshot?.catalog).filter(item => !item.deleted && item.active !== false);
    const rows = catalog.filter(item => {
      if(type === 'fixed' && !item.isFixedAsset || type === 'common' && (item.isFixedAsset || item.isYtSpare) || type === 'spares' && !item.isYtSpare) return false;
      if(query && !normalize([item.id,...asArray(item.aliases),item.name,item.unit,item.spareEquipment,itemKind(item)].join(' ')).includes(query)) return false;
      return !onlyAvailable || warehouses.some(row => stock(index,item.id,row.id) > 0);
    }).sort((a,b) => collator.compare(String(a.name || ''),String(b.name || '')));
    const fragment = document.createDocumentFragment();
    for(const item of rows) {
      const row = node('tr'), name = node('td'), button = node('button','element-name',item.name || 'Elemento sin nombre');
      button.type = 'button';button.dataset.itemId = String(item.id);button.title = 'Ver disponibilidad y préstamos';
      name.append(button,node('span','element-kind',itemKind(item)));
      row.append(name,node('td','unit-cell',item.unit || '—'));
      const amounts = warehouses.map(entry => stock(index,item.id,entry.id));
      for(const value of amounts) row.append(numberCell(value));
      row.append(numberCell(amounts.every(value => value !== null) ? amounts.reduce((sum,value) => sum+value,0) : null,'total-cell'));
      fragment.append(row);
    }
    $('inventoryBody').replaceChildren(fragment);
    $('inventoryEmpty').hidden = Boolean(snapshot && catalog.length);
    if(snapshot && !catalog.length) {
      $('inventoryEmpty').querySelector('h3').textContent = 'Esta copia no contiene elementos';
      $('inventoryEmpty').querySelector('p').textContent = 'Abre otra copia o actualiza la consulta del servicio central.';
    } else {
      $('inventoryEmpty').querySelector('h3').textContent = 'Tu inventario, en una sola vista';
      $('inventoryEmpty').querySelector('p').textContent = 'Abre una copia guardada o conecta el servicio central para consultar las existencias.';
    }
    $('inventoryTableWrap').hidden = !snapshot || !catalog.length || !rows.length;
    $('inventoryNoResults').hidden = !snapshot || !catalog.length || Boolean(rows.length);
    $('inventoryRowsLabel').textContent = snapshot ? quantity(rows.length)+' de '+plural(catalog.length,'elemento','elementos') : 'Sin catálogo cargado';
    document.querySelectorAll('[data-warehouse-heading]').forEach(heading => {
      const known = snapshot?.warehouses.some(row => row.id === heading.dataset.warehouseHeading && row.enabled !== false && row.available !== false);
      heading.classList.toggle('warehouse-unavailable',Boolean(snapshot && !known));
      heading.title = snapshot && !known ? 'No hay información disponible para esta bodega' : '';
    });
  }
  function renderLoans() {
    const known = state.snapshot && Array.isArray(state.snapshot.loans), query = normalize($('loanSearch').value), origin = $('loanWarehouse').value;
    const all = asArray(state.snapshot?.loans), rows = all.filter(row => (origin === 'all' || row.warehouseId === origin) && (!query || normalize([itemName(row.itemId,row.itemName),row.personName,row.personDocument,row.assetLabel,warehouseLabel(row.warehouseId)].join(' ')).includes(query)));
    const fragment = document.createDocumentFragment();
    for(const loan of rows) {
      const row = node('tr'), element = node('td'), button = node('button','element-name',itemName(loan.itemId,loan.itemName));
      button.type = 'button';button.dataset.itemId = String(loan.itemId);element.append(button);
      if(loan.assetLabel) element.append(node('span','element-kind',loan.assetLabel));
      const person = node('td','',loan.personName || 'Sin nombre disponible');
      if(loan.personDocument) person.append(node('span','person-secondary',loan.personDocument));
      const status = node('td');status.append(node('span','status-pill','Pendiente'));
      row.append(element,node('td','',warehouseLabel(loan.warehouseId)),person,numberCell(loan.quantity),node('td','',date(loan.loanedAt)),status);fragment.append(row);
    }
    $('loansBody').replaceChildren(fragment);$('loansTableWrap').hidden = !rows.length;$('loansEmpty').hidden = Boolean(rows.length);
    $('loanRowsLabel').textContent = known ? plural(rows.length,'préstamo','préstamos') : 'Sin datos';
    $('loansEmptyTitle').textContent = !known ? 'Abre una consulta de inventario' : all.length ? 'Sin coincidencias' : 'Sin préstamos pendientes';
    $('loansEmptyText').textContent = !known ? 'Los préstamos pendientes aparecerán con su responsable y bodega de origen.' : all.length ? 'Prueba otro elemento, responsable o bodega.' : 'La copia consultada no contiene préstamos pendientes de devolución.';
  }
  function openItem(id) {
    const item = catalogItem(id);
    if(!item) {showMessage('El elemento no aparece en el catálogo de esta copia.','error');return;}
    $('itemDialogTitle').textContent = item.name || 'Elemento';$('itemDialogUnit').textContent = itemKind(item)+(item.unit ? ' · '+item.unit : '');
    const index = inventoryIndex();
    $('itemBalances').replaceChildren(...warehouses.map(entry => {
      const card = node('div','item-balance');card.append(node('span','',warehouseLabel(entry.id)),node('strong','',quantity(stock(index,item.id,entry.id))));return card;
    }));
    const loans = asArray(state.snapshot.loans).filter(row => String(row.itemId) === String(id));
    $('itemLoans').replaceChildren(...loans.map(loan => {
      const row = node('div','detail-row'), left = node('div'), right = node('strong','',quantity(loan.quantity)+(item.unit ? ' '+item.unit : ''));
      left.append(node('strong','',loan.personName || 'Sin nombre disponible'),node('span','',warehouseLabel(loan.warehouseId)+' · '+date(loan.loanedAt)));row.append(left,right);return row;
    }));
    if(!loans.length) $('itemLoans').append(node('p','',Array.isArray(state.snapshot.loans) ? 'No hay préstamos pendientes de este elemento.' : 'La copia no incluye información de préstamos.'));
    const transfers = asArray(state.snapshot.transfers).filter(row => String(row.itemId) === String(id));
    const statusNames = {'pending':'Pendiente','in-transit':'En tránsito','in_transit':'En tránsito','received':'Recibido','completed':'Completado','cancelled':'Cancelado','reversed':'Revertido'};
    $('itemTransfers').replaceChildren(...transfers.map(transfer => {
      const row = node('div','detail-row'), left = node('div'), right = node('strong','',quantity(transfer.quantity)+(item.unit ? ' '+item.unit : ''));
      left.append(node('strong','',warehouseLabel(transfer.sourceWarehouseId)+' → '+warehouseLabel(transfer.destinationWarehouseId)),node('span','',(statusNames[transfer.status] || transfer.status || 'Sin estado')+' · '+date(transfer.occurredAt)));row.append(left,right);return row;
    }));
    if(!transfers.length) $('itemTransfers').append(node('p','','No hay traslados de este elemento en la copia consultada.'));
    $('itemDialog').showModal();
  }
  function historyFilters() {
    const search = $('historySearch').value.trim(), dateFrom = $('historyDateFrom').value, dateTo = $('historyDateTo').value;
    if(dateFrom && dateTo && dateFrom > dateTo) throw new Error('La fecha inicial debe ser anterior o igual a la fecha final.');
    return {search,dateFrom,dateTo};
  }
  async function queryHistory(page=1) {
    if(!state.history) return;
    const filters = historyFilters(), pageSize = Number($('historyPageSize').value);
    if(JSON.stringify(filters) !== JSON.stringify(state.history.filters)) page = 1;
    const result = await invoke('queryHistory',{...filters,page,pageSize});
    if(!result || !Array.isArray(result.rows)) throw new Error('No se pudo leer la consulta del archivo histórico.');
    state.history = {...state.history,...result,filters,rows:result.rows,total:amount(result.total) ?? 0,page:amount(result.page) ?? page,pageSize:amount(result.pageSize) ?? pageSize};
    renderHistory();updateButtons();
  }
  function historyData(row) {
    const nested = row?.data ?? row?.datos ?? row?.record ?? row?.payload;
    if(nested && typeof nested === 'object' && !Array.isArray(nested)) return {...row,...nested};
    if(typeof nested === 'string') {try {const parsed = JSON.parse(nested);if(parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return {...row,...parsed};} catch(_) {}}
    return row || {};
  }
  const seriesNames = {blendingIncomes:'Ingreso',blendingDeliveries:'Salida',warehouseMovements:'Movimiento de bodega',warehouseQuantityHistory:'Ajuste de inventario',warehouseInventories:'Inventario',incomes:'Ingreso',consumptions:'Consumo',novelties:'Novedad de activo',actas:'Documento',incomeHistory:'Cambio de ingreso'};
  function historySummary(raw) {
    const row = historyData(raw);
    return {row,date:row.fecha_orden || row.occurredAt || row.fecha_movimiento || row.fecha || row.createdAt || row.hora_registro || row.at || row.timestamp,
      kind:row.movementType || row.deliveryType || row.kind || row.tipo || seriesNames[row.series || row.serie] || row.series || row.serie || 'Movimiento',
      item:row.itemName || row.partName || row.assetLabel || row.elemento || row.clase || itemName(row.itemId || row.elemento_id,row.elemento_id),
      person:row.personName || row.recipientName || row.broughtByName || row.returnedByName || row.responsableNombre || row.mechanicName || row.operatorName || row.actorName || row.registrado_por || row.solicitado_por || '—',quantity:row.quantity ?? row.cantidad ?? row.delta};
  }
  function renderHistory() {
    const history = state.history, rows = asArray(history?.rows), fragment = document.createDocumentFragment();
    for(let index=0;index<rows.length;index++) {
      const info = historySummary(rows[index]), tr = node('tr'), detail = node('td'), button = node('button','detail-button','Ver');
      button.type = 'button';button.dataset.historyIndex = String(index);button.setAttribute('aria-label','Ver detalle de '+info.item);detail.append(button);
      tr.append(node('td','',date(info.date)),node('td','',info.kind),node('td','',info.item),node('td','',info.person),numberCell(info.quantity),detail);fragment.append(tr);
    }
    $('historyBody').replaceChildren(fragment);$('historyTableWrap').hidden = !rows.length;$('historyEmpty').hidden = Boolean(rows.length);
    $('historyFileLabel').textContent = history ? [history.fileName,history.warehouse && warehouseLabel(history.warehouse)].filter(Boolean).join(' · ') : 'Abre una copia SQLite guardada en este equipo.';
    $('historyEmptyTitle').textContent = history ? 'Sin movimientos para esta consulta' : 'Consulta el historial de una bodega';
    $('historyEmptyText').textContent = history ? 'Prueba otra búsqueda o amplía el intervalo de fechas.' : 'Selecciona un archivo SQLite. Puedes buscar y filtrar por fechas sin conectarte.';
    const total = history?.total ?? 0, start = total ? (history.page-1)*history.pageSize+1 : 0, end = history ? Math.min(history.page*history.pageSize,total) : 0;
    $('historyRowsLabel').textContent = history ? total ? quantity(start)+'–'+quantity(end)+' de '+plural(total,'registro','registros') : 'Sin resultados' : 'Sin archivo abierto';
    $('historyPageLabel').textContent = history ? 'Página '+history.page+' de '+Math.max(1,Math.ceil(total/history.pageSize)) : 'Página 1';
  }
  const detailLabels = {id:'Identificador',itemId:'Elemento',itemName:'Elemento',quantity:'Cantidad',cantidad:'Cantidad',unit:'Unidad',createdAt:'Fecha del movimiento',occurredAt:'Fecha del movimiento',recordedAt:'Fecha de registro',updatedAt:'Última actualización',operatorName:'Registró',operatorDocument:'Documento de quien registró',recipientName:'Recibió',recipientDocument:'Documento del receptor',recipientCompany:'Empresa receptora',broughtByName:'Quién trajo',broughtByDocument:'Documento de quien trajo',returnedByName:'Quién devolvió',returnedAt:'Fecha de devolución',personName:'Responsable',personDocument:'Documento',notes:'Observaciones',observaciones:'Observaciones',description:'Descripción',assetLabel:'Activo',assetId:'Identificador del activo',destination:'Destino',sourceWarehouseId:'Bodega de origen',destinationWarehouseId:'Bodega de destino',warehouseId:'Bodega',movementType:'Movimiento',deliveryType:'Tipo de salida',incomeType:'Tipo de ingreso',originMine:'Mina de origen',destinationMine:'Mina de destino',balanceBefore:'Saldo anterior',balanceAfter:'Saldo posterior',shiftKeeperName:'Bodeguero de turno',shiftKeeperDocument:'Documento del bodeguero',estado:'Estado',ubicacion:'Ubicación',series:'Serie',serie:'Serie',syncState:'Sincronización',reversed:'Revertido',deleted:'Eliminado',fecha:'Fecha',actorName:'Registró',actorDocument:'Documento de quien registró'};
  Object.assign(detailLabels,{tipo:'Tipo',elemento_id:'Elemento',activo_id:'Identificador del activo',hora_registro:'Fecha de registro',fecha_movimiento:'Fecha del movimiento',fecha_orden:'Fecha del movimiento',sincronizado_en:'Sincronizado',saldo_anterior:'Saldo anterior',saldo_nuevo:'Saldo nuevo',registrado_por:'Registró',perfil:'Perfil',solicitado_por:'Solicitó',bodeguero:'Bodeguero',referencia_id:'Referencia'});
  function openRecord(index) {
    const raw = state.history?.rows?.[index];if(!raw) return;
    const info = historySummary(raw);$('recordDialogTitle').textContent = info.item;
    const details = [];
    for(const [key,value] of Object.entries(info.row)) {
      if(value === null || value === undefined || value === '' || ['data','datos','record','payload','_historyConfirmed'].includes(key)) continue;
      if(typeof value === 'object') continue;
      let text = typeof value === 'boolean' ? value ? 'Sí' : 'No' : String(value);
      if(['createdAt','occurredAt','recordedAt','updatedAt','returnedAt','loanedAt','at','timestamp','hora_registro','fecha_movimiento','fecha_orden','sincronizado_en'].includes(key)) text = date(value);
      if(['warehouseId','sourceWarehouseId','destinationWarehouseId'].includes(key)) text = warehouseLabel(value);
      if(['series','serie'].includes(key)) text = seriesNames[value] || text;
      details.push(node('dt','',detailLabels[key] || key.replace(/([a-z])([A-Z])/g,'$1 $2')),node('dd','',text));
    }
    $('recordDetails').replaceChildren(...details);$('recordDialog').showModal();
  }
  function renderImport() {
    const prepared = state.import, rows = asArray(prepared?.rows), errors = asArray(prepared?.errors), fragment = document.createDocumentFragment();
    $('importEmpty').hidden = Boolean(prepared);$('importStatus').hidden = !prepared;$('importTableWrap').hidden = !rows.length;
    $('importErrorsPanel').hidden = !errors.length;
    $('importFileLabel').textContent = prepared ? 'Preparado con el corte de inventario del '+date(prepared.sampledAt)+'.' : 'El inventario central se actualiza desde SK Web Admin.';
    $('importPrerequisite').textContent = state.snapshot ? 'Descarga la plantilla y completa la cantidad física en cada bodega.' : 'Abre primero una copia de inventario o conecta el servicio.';
    if(prepared) {
      const valid = prepared.valid === true && !errors.length;
      $('importStatus').classList.toggle('invalid',!valid);
      $('importStatusTitle').textContent = valid ? 'Archivo listo para revisión' : 'El archivo necesita correcciones';
      $('importStatusText').textContent = valid ? 'Revisa las diferencias y exporta el archivo para abrirlo en SK Web Admin.' : plural(errors.length,'error por corregir','errores por corregir')+'. Corrige el CSV y vuelve a abrirlo.';
    }
    for(const record of rows.slice(0,200)) {
      const row = node('tr'), name = node('td','',record.name || itemName(record.itemId)), before = amount(record.observedQuantity), after = amount(record.quantity), difference = before !== null && after !== null ? after-before : null;
      const diff = numberCell(difference,difference > 0 ? 'difference-positive' : difference < 0 ? 'difference-negative' : '');
      if(difference > 0) diff.textContent = '+'+quantity(difference);
      row.append(name,node('td','',warehouseLabel(record.warehouseId)),numberCell(before),numberCell(after),diff);fragment.append(row);
    }
    $('importBody').replaceChildren(fragment);
    $('importRowsLabel').textContent = prepared ? rows.length > 200 ? 'Vista previa: primeras 200 de '+plural(rows.length,'fila','filas') : plural(rows.length,'fila preparada','filas preparadas') : 'Sin archivo seleccionado';
    $('importErrorsCount').textContent = plural(errors.length,'error','errores');
    $('importErrorsBody').replaceChildren(...errors.map(error => {
      const row = node('tr');row.append(node('td','',error.line ?? error.row ?? '—'),node('td','',typeof error === 'string' ? error : error.message || 'Revisa esta fila.'));return row;
    }));
  }
  function openConnect() {
    if(state.busy) return;
    $('connectError').hidden = true;$('passwordInput').value = '';$('connectDialog').showModal();
    if($('apiUrlInput').value) $('usernameInput').focus(); else $('apiUrlInput').focus();
  }
  async function connect(event) {
    event.preventDefault();if(state.busy || !$('connectForm').reportValidity()) return;
    state.busy = true;state.connected = false;renderConnection();updateButtons();$('connectError').hidden = true;$('connectSubmit').textContent = 'Conectando…';
    try {
      const apiUrl = $('apiUrlInput').value.trim(), username = $('usernameInput').value.trim(), password = $('passwordInput').value;
      const snapshot = await invoke('connect',{apiUrl,username,password});
      applySnapshot(snapshot,'central');state.connected = true;renderConnection();$('connectDialog').close();
      showMessage('Consulta actualizada desde el servicio central.','success');
    } catch(error) { $('connectError').textContent = message(error);$('connectError').hidden = false; }
    finally { $('passwordInput').value = '';state.busy = false;$('connectSubmit').textContent = 'Conectar';updateButtons(); }
  }
  function saved(result,label) {
    if(!result || result.saved === false) {clearMessage();return;}
    showMessage(label+(result.fileName ? ': '+result.fileName : '.') ,'success');
  }
  async function action(name) {
    if(name === 'connect') {openConnect();return;}
    const actions = {
      'open-snapshot':['Abriendo copia…',async () => {const snapshot = await invoke('openSnapshot');if(!snapshot) return clearMessage();applySnapshot(snapshot,'local');state.connected = false;renderConnection();showMessage('Copia abierta para consulta local.','success');}],
      'save-snapshot':['Guardando copia…',async () => saved(await invoke('saveSnapshot'),'Copia guardada')],
      'refresh':['Actualizando consulta…',async () => {try {applySnapshot(await invoke('refresh'),'central');showMessage('Consulta actualizada.','success');} catch(error) {state.connected = false;state.source = state.snapshot ? 'local' : '';renderSnapshot();throw error;}}],
      'disconnect':['Cerrando conexión…',async () => {await invoke('disconnect');state.connected = false;state.source = state.snapshot ? 'local' : '';renderSnapshot();showMessage('Conexión cerrada. Puedes seguir consultando la copia abierta.');}],
      'export-inventory':['Preparando exportación…',async () => saved(await invoke('exportInventory'),'Inventario exportado')],
      'open-history':['Abriendo archivo histórico…',async () => {const result = await invoke('openHistory');if(!result) return clearMessage();state.history = {...result,rows:[],total:result.count ?? 0,page:1,pageSize:Number($('historyPageSize').value),filters:null};$('historySearch').value = '';$('historyDateFrom').value = '';$('historyDateTo').value = '';renderHistory();await queryHistory(1);clearMessage();}],
      'export-history':['Exportando consulta…',async () => saved(await invoke('exportHistory',state.history.filters),'Consulta exportada')],
      'prepare-import':['Revisando archivo CSV…',async () => {try {const prepared = await invoke('prepareImport');if(!prepared) return clearMessage();if(prepared.protocol !== 'inventory-import-v1' || !Array.isArray(prepared.rows) || !Array.isArray(prepared.errors)) throw new Error('No se pudo preparar la revisión del archivo.');state.import = prepared;renderImport();clearMessage();} catch(error) {state.import = null;renderImport();throw error;}}],
      'save-import':['Exportando revisión…',async () => saved(await invoke('saveImport'),'Revisión exportada')],
      'save-import-template':['Preparando plantilla…',async () => saved(await invoke('saveImportTemplate'),'Plantilla guardada')],
      'open-admin':['Abriendo SK Web Admin…',async () => {await invoke('openAdmin');clearMessage();}]
    };
    if(Object.hasOwn(actions,name)) await run(...actions[name]);
  }
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click',() => changeView(button.dataset.view)));
  document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click',() => action(button.dataset.action)));
  document.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click',() => $(button.dataset.closeDialog).close()));
  $('connectDialog').addEventListener('cancel',event => {if(state.busy) event.preventDefault();});
  $('connectDialog').addEventListener('close',() => {$('passwordInput').value = '';});
  $('connectForm').addEventListener('submit',connect);$('dismissMessage').addEventListener('click',clearMessage);
  $('inventorySearch').addEventListener('input',renderInventory);$('inventoryType').addEventListener('change',renderInventory);$('onlyAvailable').addEventListener('change',renderInventory);
  $('loanSearch').addEventListener('input',renderLoans);$('loanWarehouse').addEventListener('change',renderLoans);
  for(const id of ['inventoryBody','loansBody']) $(id).addEventListener('click',event => {const button = event.target.closest('[data-item-id]');if(button) openItem(button.dataset.itemId);});
  $('historyBody').addEventListener('click',event => {const button = event.target.closest('[data-history-index]');if(button) openRecord(Number(button.dataset.historyIndex));});
  $('historyForm').addEventListener('submit',event => {event.preventDefault();run('Consultando histórico…',async () => {await queryHistory(1);clearMessage();});});
  $('historyPageSize').addEventListener('change',() => run('Consultando histórico…',async () => {await queryHistory(1);clearMessage();}));
  $('historyPrevious').addEventListener('click',() => run('Consultando histórico…',async () => {await queryHistory(state.history.page-1);clearMessage();}));
  $('historyNext').addEventListener('click',() => run('Consultando histórico…',async () => {await queryHistory(state.history.page+1);clearMessage();}));
  async function bootstrap() {
    renderSnapshot();renderHistory();renderImport();updateButtons();
    if(!bridge) {showMessage('Abre esta interfaz desde SK Web de escritorio.');return;}
    try {
      const initial = await invoke('bootstrap');
      $('appVersion').textContent = initial?.version ? 'V. '+initial.version : 'SK 3.7';
      $('apiUrlInput').value = initial?.apiUrl || '';state.connected = initial?.connected === true;
      if(initial?.snapshot) applySnapshot(initial.snapshot,state.connected ? 'central' : 'local');
      renderConnection();updateButtons();
    } catch(error) {showMessage(message(error),'error');}
  }
  void bootstrap();
})();
