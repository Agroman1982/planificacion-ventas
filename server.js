'use strict';
/*
 * Rainbow Platform - Sistema Modular
 * Core: Auth, sesiones, usuarios, router modular
 * Módulos: Cada módulo tiene su propio schema (module.json) y datos separados
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || __dirname;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MODULES_DIR = path.join(__dirname, 'modules');
const SESSION_COOKIE = 'sid';
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
// Id de build: cambia en cada despliegue (el proceso se reinicia en Render).
// Se inyecta en el HTML como "?v=__BUILD__" para romper la cache del navegador.
const BUILD_ID = Date.now().toString(36);

// Estados de PLANIFICACION DE VENTAS. "Planificado" se elimino: todo registro
// nuevo nace en "En curso" y el resultado se marca desde el detalle.
// (Marketing maneja su propio catalogo de estados en su module.json.)
const ESTADOS = ['En curso', 'Realizado', 'No realizado'];
const ROLES = ['admin', 'supervisor', 'coordinador', 'retail', 'kam', 'promotor'];
const ROLES_LABEL = { admin: 'Administrador', supervisor: 'Supervisor', coordinador: 'Coordinador', retail: 'Vendedor Retail', kam: 'KAM (Agroindustria)', promotor: 'Promotor' };
const ROLES_CON_SUPERVISOR = ['coordinador', 'retail', 'kam', 'promotor'];
// Roles a los que se les puede asignar una meta, un ToDo o una actividad.
const ROLES_DE_EQUIPO = ['coordinador', 'retail', 'kam', 'promotor'];
// Incentivos: el "jefe" que configura, aprueba y paga es el SUPERVISOR (o admin).
// El coordinador SOLO consulta y exporta para liquidar; no aprueba ni paga.
const ROLES_VENDEDOR = ['retail', 'kam', 'promotor'];
const ESTADOS_INCENTIVO = ['Pendiente', 'Aprobado', 'Rechazado'];
// Quién puede ser responsable de cada rol. Un coordinador reporta al supervisor
// y puede tener a su cargo vendedores (retail/KAM) y promotores.
const PADRE_VALIDO = {
  coordinador: ['supervisor'],
  retail: ['supervisor', 'coordinador'],
  kam: ['supervisor', 'coordinador'],
  promotor: ['retail', 'kam', 'coordinador'],
};

// ---------------- Capa de datos global ----------------
let globalDb = { users: [], sessions: {}, goals: [] };
let modulesRegistry = { modules: [], defaultModule: 'ventas' };

function loadGlobalData() {
  const usersFile = path.join(DATA_DIR, 'data', 'users.json');
  if (fs.existsSync(usersFile)) {
    try { globalDb = JSON.parse(fs.readFileSync(usersFile, 'utf8')); } catch (e) { /* corrupto */ }
  }
  if (!globalDb.users) globalDb.users = [];
  if (!globalDb.sessions) globalDb.sessions = {};
  if (!globalDb.goals) globalDb.goals = [];
}

function loadModulesRegistry() {
  const regFile = path.join(__dirname, 'modules.json');
  console.log('Cargando modules.json desde:', regFile);
  if (fs.existsSync(regFile)) {
    try { 
      modulesRegistry = JSON.parse(fs.readFileSync(regFile, 'utf8')); 
      console.log('Módulos cargados:', modulesRegistry.modules.length);
      console.log('IDs:', modulesRegistry.modules.map(m => m.id).join(', '));
    } catch (e) { 
      console.error('Error cargando modules.json:', e);
    }
  }
  if (!modulesRegistry.modules) modulesRegistry.modules = [];
  if (!modulesRegistry.defaultModule) modulesRegistry.defaultModule = 'ventas';
}

let saveTimer = null;
function saveGlobalData() {
  const usersFile = path.join(DATA_DIR, 'data', 'users.json');
  // Escritura atomica: si el proceso se corta a mitad, el archivo anterior
  // sigue intacto en lugar de quedar truncado.
  return writeJsonSafe(usersFile, globalDb);
}
function saveModulesRegistry() {
  const regFile = path.join(__dirname, 'modules.json');
  fs.writeFileSync(regFile, JSON.stringify(modulesRegistry, null, 2));
}
function saveSoon() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveGlobalData(); }, 150);
}

// ---------------- Incentivos: campañas y ventas ----------------
// Viven en archivos propios dentro de DATA_DIR (igual que todos.json), NO en
// los rows.json de los módulos: así no afectan calendario, metas ni exportes
// existentes. Se cargan en memoria al arrancar y se escriben de forma atómica.
const CAMPAÑAS_FILE = path.join(DATA_DIR, 'data', 'campanas.json');
const INCENTIVOS_FILE = path.join(DATA_DIR, 'data', 'incentivos.json');
let campanas = [];
let incentivos = [];

function loadIncentivosData() {
  campanas = [];
  incentivos = [];
  if (fs.existsSync(CAMPAÑAS_FILE)) {
    try { const raw = JSON.parse(fs.readFileSync(CAMPAÑAS_FILE, 'utf8')); if (Array.isArray(raw)) campanas = raw; } catch (e) { /* corrupto */ }
  }
  if (fs.existsSync(INCENTIVOS_FILE)) {
    try { const raw = JSON.parse(fs.readFileSync(INCENTIVOS_FILE, 'utf8')); if (Array.isArray(raw)) incentivos = raw; } catch (e) { /* corrupto */ }
  }
  // Compatibilidad con ventas antiguas: antes existía un único estado de pago
  // para la venta completa. Ahora cada participante puede liquidarse por separado.
  incentivos.forEach(v => {
    if (typeof v.pagadoVendedor !== 'boolean') v.pagadoVendedor = v.pagado === true;
    if (typeof v.pagadoPromotor !== 'boolean') v.pagadoPromotor = v.pagado === true && !!v.promotorId;
    if (typeof v.fechaPagoVendedor !== 'string') v.fechaPagoVendedor = v.pagado ? (v.fechaPago || '') : '';
    if (typeof v.fechaPagoPromotor !== 'string') v.fechaPagoPromotor = v.pagado && v.promotorId ? (v.fechaPago || '') : '';
  });
}
function saveCampanas() { return writeJsonSafe(CAMPAÑAS_FILE, campanas); }
function saveIncentivos() { return writeJsonSafe(INCENTIVOS_FILE, incentivos); }
function uidInc(prefix) { return prefix + '_' + crypto.randomBytes(8).toString('hex'); }

// ---------------- Catálogo maestro de productos ----------------
// Fuente controlada de Key Products / genéricos. La edición es
// solo de supervisor/admin; los representantes consultan los activos.
const PRODUCTOS_FILE = path.join(DATA_DIR, 'data', 'catalogo-productos.json');
const CATALOGO_BASE_FILE = path.join(__dirname, 'catalogo-productos-base.json');
let catalogoProductos = [];

function loadCatalogoProductos() {
  catalogoProductos = [];
  if (fs.existsSync(PRODUCTOS_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(PRODUCTOS_FILE, 'utf8'));
      if (Array.isArray(raw)) catalogoProductos = raw;
    } catch (e) { /* corrupto: se rescata con la base */ }
  }
  if (!catalogoProductos.length && fs.existsSync(CATALOGO_BASE_FILE)) {
    try {
      const base = JSON.parse(fs.readFileSync(CATALOGO_BASE_FILE, 'utf8'));
      catalogoProductos = (Array.isArray(base) ? base : []).map((p, i) => ({
        id: 'p_' + String(i + 1).padStart(3, '0'),
        nombre: texto(p.nombre, 120),
        esDiferenciado: !!p.esDiferenciado,
        activo: true,
        updatedAt: Date.now(),
        updatedBy: 'sistema'
      })).filter(p => p.nombre);
      saveProductos();
    } catch (e) { console.error('No se pudo cargar el catálogo base:', e.message); }
  }
}
function saveProductos() { return writeJsonSafe(PRODUCTOS_FILE, catalogoProductos); }
function esEditorCatalogo(me) { return esJefeIncentivos(me); }
function productoPorId(id) { return catalogoProductos.find(p => p.id === id) || null; }
function productoPorNombre(nombre) {
  const n = normalizarCliente(nombre);
  return catalogoProductos.find(p => normalizarCliente(p.nombre) === n) || null;
}
function productoPorId(id) { return catalogoProductos.find(p => p.id === id) || null; }
function productoPorNombre(nombre) {
  const n = normalizarCliente(nombre);
  return catalogoProductos.find(p => normalizarCliente(p.nombre) === n) || null;
}

// ---------------- Plan del mes ----------------
// Un plan por representante y mes. Las actividades se guardan tambien como
// filas reales de Ventas (con origenPlan) para que aparezcan en el calendario.
const PLAN_MES_FILE = path.join(DATA_DIR, 'data', 'plan-mes.json');
const PLAN_CONFIG_FILE = path.join(DATA_DIR, 'data', 'plan-config.json');
const ACTIVIDADES_KEY_DEFAULT = [
  'Lanzamiento', 'Ensayo demostrativo', 'Día de campo', 'Charla técnica',
  'Visita Gerente Técnico', 'Campaña de incentivos', 'Otros'
];
const PLAN_APOYOS_CONTACTOS = [
  { username: 'josselyn', etiqueta: 'Josselyn · Marketing', roles: ['coordinador'] },
  { username: 'dayana', etiqueta: 'Dayana · Desarrollo', roles: ['coordinador'] },
  { username: 'hector', etiqueta: 'Hector · Marketing y Desarrollo', roles: ['admin', 'supervisor'] }
];
let planesMes = [];
let planConfig = null;

function uidPlan(prefix) { return prefix + '_' + crypto.randomBytes(8).toString('hex'); }
function numPlan(v) { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }

function loadPlanData() {
  planesMes = [];
  if (fs.existsSync(PLAN_MES_FILE)) {
    try { const raw = JSON.parse(fs.readFileSync(PLAN_MES_FILE, 'utf8')); if (Array.isArray(raw)) planesMes = raw; } catch (e) { /* corrupto */ }
  }
  planConfig = null;
  if (fs.existsSync(PLAN_CONFIG_FILE)) {
    try { planConfig = JSON.parse(fs.readFileSync(PLAN_CONFIG_FILE, 'utf8')); } catch (e) { /* corrupto */ }
  }
  if (!planConfig || typeof planConfig !== 'object') planConfig = {};
  if (!Array.isArray(planConfig.actividadesKey) || !planConfig.actividadesKey.length) {
    planConfig.actividadesKey = ACTIVIDADES_KEY_DEFAULT.slice();
  }
  if (!Array.isArray(planConfig.clientesDestacados)) planConfig.clientesDestacados = [];
  if (!Array.isArray(planConfig.productosKey)) planConfig.productosKey = [];
}
function savePlanesMes() { return writeJsonSafe(PLAN_MES_FILE, planesMes); }
function savePlanConfig() { return writeJsonSafe(PLAN_CONFIG_FILE, planConfig); }
// La configuracion se expone con el permiso calculado en cada endpoint.
function configPlanValores() {
  return {
    actividadesKey: planConfig.actividadesKey.slice(),
    clientesDestacados: planConfig.clientesDestacados.slice(),
    productosKey: planConfig.productosKey.slice()
  };
}

function apoyosPlanDisponibles() {
  return PLAN_APOYOS_CONTACTOS.map(contacto => {
    const coincidencias = globalDb.users.filter(u =>
      String(u.username || '').toLowerCase() === contacto.username && contacto.roles.includes(u.role)
    );
    if (coincidencias.length !== 1) return null;
    return { id: coincidencias[0].id, nombre: contacto.etiqueta };
  }).filter(Boolean);
}
function idsFilasActividadPlan(act) {
  return [act && act.rowId].concat((act && Array.isArray(act.apoyos) ? act.apoyos : []).map(a => a && a.rowId)).filter(Boolean);
}

function metaPara(ownerId, mes, anio) {
  const g = globalDb.goals.find(x => x.userId === ownerId && x.month === mes && x.year === anio);
  return g ? numPlan(g.amount) : 0;
}
function planVisible(me, plan) {
  const ids = idsVisiblesPara(me);
  return ids === null || ids.indexOf(plan.ownerId) >= 0;
}
function puedeEditarPlanPara(me, ownerId) {
  if (!me || me.role === 'coordinador') return false;
  if (ownerId === me.id) return true;
  if (!esJefeIncentivos(me)) return false;
  const ids = idsVisiblesPara(me);
  return ids === null || ids.indexOf(ownerId) >= 0;
}
function planPara(ownerId, mes, anio) {
  return planesMes.find(p => p.ownerId === ownerId && p.mes === mes && p.anio === anio) || null;
}
function normalizarPlan(body, ownerId, mes, anio, anterior) {
  // El representante elige CUÁNTOS Key Products necesita. El orden define la
  // etiqueta (A, B, C, D...), así que no hay un número fijo de productos.
  const vistosKeys = new Set();
  const keyProductos = (Array.isArray(body.keyProductos) ? body.keyProductos : [])
    .map(kp => {
      const producto = productoPorId(texto(kp && kp.productoId, 60)) || productoPorNombre(texto(kp && kp.nombre, 120));
      if (!producto || !producto.esDiferenciado || vistosKeys.has(producto.id)) return null;
      if (Array.isArray(planConfig.productosKey) && planConfig.productosKey.length &&
          planConfig.productosKey.indexOf(producto.id) < 0) return null;
      vistosKeys.add(producto.id);
      return { productoId: producto.id, nombre: producto.nombre };
    })
    .filter(Boolean)
    .slice(0, 12)
    .map((kp, i) => Object.assign(kp, { etiqueta: String.fromCharCode(65 + i) }));
  const clientes = (Array.isArray(body.clientes) ? body.clientes : []).map(c => {
    const objetivo = numPlan(c && c.objetivo);
    const key = [];
    let sumaKey = 0;
    keyProductos.forEach(kp => {
      const entrada = (Array.isArray(c && c.key) ? c.key : []).find(k => k && k.productoId === kp.productoId)
        || (c && c.key && c.key[kp.etiqueta]) || {};
      const monto = numPlan(entrada.monto);
      key.push({ productoId: kp.productoId, nombre: kp.nombre, etiqueta: kp.etiqueta, monto });
      sumaKey += monto;
    });
    return {
      id: texto(c && c.id, 60) || uidPlan('cli'),
      cliente: texto(c && c.cliente, 200),
      objetivo,
      key,
      generico: Math.max(0, objetivo - sumaKey),
      excedido: sumaKey > objetivo
    };
  }).filter(c => c.cliente).slice(0, 300);
  const ad = body.ventasAdicionales || {};
  return {
    id: anterior ? anterior.id : uidPlan('pm'),
    ownerId, mes, anio,
    metaTotal: metaPara(ownerId, mes, anio),
    keyProductos,
    clientes,
    ventasAdicionales: { monto: numPlan(ad.monto), nota: texto(ad.nota, 500) },
    actividades: anterior && Array.isArray(anterior.actividades) ? anterior.actividades : [],
    paresKey: anterior && Array.isArray(anterior.paresKey) ? anterior.paresKey : [],
    createdAt: anterior ? anterior.createdAt : Date.now(),
    updatedAt: Date.now()
  };
}
function resumenPlan(plan) {
  const clientes = (plan.clientes || []).reduce((s, c) => s + numPlan(c.objetivo), 0);
  const adicionales = numPlan(plan.ventasAdicionales && plan.ventasAdicionales.monto);
  return { clientes, adicionales, total: clientes + adicionales, meta: numPlan(plan.metaTotal),
    diferencia: clientes + adicionales - numPlan(plan.metaTotal),
    ventaPlanificadaKey: (plan.paresKey || []).reduce((s, p) => s + numPlan(p.ventaPlanificada), 0) };
}

function persistirPlan(plan, anterior) {
  const i = anterior ? planesMes.indexOf(anterior) : -1;
  if (i < 0) planesMes.push(plan);
  else planesMes[i] = plan;
  if (savePlanesMes()) return true;
  if (i < 0) planesMes.pop();
  else planesMes[i] = anterior;
  return false;
}

function productoKeyHabilitado(p) {
  return !!p && p.activo !== false && p.esDiferenciado &&
    (!planConfig.productosKey.length || planConfig.productosKey.includes(p.id));
}

// El jefe de incentivos es supervisor o admin. El coordinador NO configura,
// NO aprueba y NO paga: solo consulta y exporta para hacer la liquidación.
function esJefeIncentivos(me) { return !!me && (me.role === 'admin' || me.role === 'supervisor'); }
function puedeVerIncentivos(me) {
  return !!me && ['admin', 'supervisor', 'coordinador'].concat(ROLES_VENDEDOR).indexOf(me.role) >= 0;
}
function numero(s) { const n = Number(s); return isFinite(n) && n >= 0 ? n : 0; }
function texto(s, max) { return String(s == null ? '' : s).trim().slice(0, max || 200); }
function fechaValida(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
// Un participante es { vendedorId, promotorId, pctVendedor, pctPromotor }.
// El promotor se asigna POR VENDEDOR y los porcentajes los fija el jefe.
function participanteDe(camp, vendedorId) {
  if (!camp || !Array.isArray(camp.participantes)) return null;
  return camp.participantes.find(p => p.vendedorId === vendedorId) || null;
}
function productoDe(camp, identificador) {
  if (!camp || !Array.isArray(camp.productos)) return null;
  return camp.productos.find(p => p.catalogoProductoId === identificador || p.nombre === identificador) || null;
}
const TIPOS_BONO_INCENTIVO = ['Bono por campaña', 'Bono por oportunidad', 'Bono por obsolescencia', 'Bono por producto', 'Otros'];
function normalizarTipoBono(valor) {
  const tipo = texto(valor, 60);
  return TIPOS_BONO_INCENTIVO.indexOf(tipo) >= 0 ? tipo : '';
}
function normalizarProductosCampana(lista, campExistente) {
  if (!Array.isArray(lista)) return { error: 'Agrega al menos un producto del catálogo' };
  const productos = [];
  const vistos = new Set();
  for (const p of lista.slice(0, 100)) {
    const catalogoId = texto(p && (p.catalogoProductoId || p.productoId), 60);
    const nombreLegado = texto(p && p.nombre, 120);
    const catalogo = catalogoId ? productoPorId(catalogoId) : null;
    let nombre, clave;
    if (catalogoId) {
      if (!catalogo || catalogo.activo === false) return { error: 'Selecciona productos activos del catálogo' };
      nombre = catalogo.nombre;
      clave = 'catalogo:' + catalogo.id;
    } else {
      const legado = Array.isArray(campExistente && campExistente.productos)
        ? campExistente.productos.find(x => x.nombre === nombreLegado)
        : null;
      if (!legado) return { error: 'Los productos de una campaña deben seleccionarse del catálogo activo' };
      nombre = legado.nombre;
      clave = 'legado:' + nombre.toLocaleLowerCase();
    }
    if (vistos.has(clave)) return { error: 'No repitas productos en la campaña' };
    vistos.add(clave);
    const baseCruda = p && p.precioBase != null ? String(p.precioBase).trim() : '';
    const precioBase = Number(baseCruda);
    if (!baseCruda || !isFinite(precioBase) || precioBase < 0) return { error: 'Indica un precio base válido para cada producto' };
    const producto = { nombre: nombre, unidad: p && p.unidad === 'kg' ? 'kg' : 'L', precioBase: precioBase };
    if (catalogo) producto.catalogoProductoId = catalogo.id;
    productos.push(producto);
  }
  return productos.length ? { productos: productos } : { error: 'Agrega al menos un producto del catálogo' };
}
// Cálculo canónico: el servidor usó SIEMPRE el precio base y el % guardados en
// la campaña al momento de cargar (snapshot), nunca lo que envíe el navegador.
// Normaliza el reparto de un participante: SIN promotor, el 100% es para el
// vendedor (regla del negocio). Con promotor, se respeta el % del vendedor
// (default 50) y el resto es del promotor. Un campo vacío NO vale 0.
function repartoParticipante(pvEntrada, tienePromotor) {
  const pvCrudo = pvEntrada === undefined || pvEntrada === null || String(pvEntrada).trim() === '' ? null : Number(pvEntrada);
  const pv = !tienePromotor ? 100 :
    (pvCrudo === null || !isFinite(pvCrudo) ? 50 : Math.min(100, Math.max(0, pvCrudo)));
  return { pctVendedor: pv, pctPromotor: Math.round((100 - pv) * 100) / 100 };
}
function calcularIncentivo(base, facturado, cantidad, pctVendedor, pctPromotor) {
  const utilidad = Math.max(0, Math.round((numero(facturado) - numero(base)) * 100) / 100) * numero(cantidad);
  const total = Math.round(utilidad * 100) / 100;
  const pv = Math.min(100, Math.max(0, numero(pctVendedor)));
  const pp = Math.min(100, Math.max(0, numero(pctPromotor)));
  const divisor = pv + pp || 100;
  return {
    utilidad: total,
    incentivoVendedor: Math.round(total * pv / divisor * 100) / 100,
    incentivoPromotor: Math.round(total * pp / divisor * 100) / 100,
    pctVendedor: pv, pctPromotor: pp
  };
}

// Recalcula el reparto de las ventas NO pagadas de una campaña usando el
// reparto VIGENTE en la campaña. Las ventas pagadas quedan intactas (ya se
// liquidaron con el reparto que tenían). Devuelve cuántas se actualizaron.
function recalcularVentasCampana(campanaId) {
  const camp = campanas.find(c => c.id === campanaId);
  if (!camp) return -1;
  let n = 0;
  incentivos.forEach(v => {
    if (v.campanaId !== campanaId || v.pagado || v.pagadoVendedor || v.pagadoPromotor) return;
    const part = participanteDe(camp, v.ownerId);
    if (!part) return;
    const calc = calcularIncentivo(v.precioBase, v.precioFacturado, v.cantidad,
      part.pctVendedor, part.pctPromotor);
    v.utilidad = calc.utilidad;
    v.incentivoVendedor = calc.incentivoVendedor;
    v.incentivoPromotor = calc.incentivoPromotor;
    v.pctVendedor = calc.pctVendedor;
    v.pctPromotor = calc.pctPromotor;
    v.promotorId = part.promotorId || '';
    v.promotorNombre = part.promotorNombre || '';
    n++;
  });
  if (n) saveIncentivos();
  return n;
}

// ---------------- Listado maestro de clientes (autocompletado) ----------------
// El listado es UNICO y está disponible para TODOS los usuarios: cada RTC/KAM
// elige su cliente escribiendo y filtrando. La base va versionada en el repo
// (clientes-base.json) para que un despliegue nuevo ya la tenga; las altas/bajas
// del administrador se guardan aparte en DATA_DIR/data/clients.json como
// "extra" y "removed", de modo que nunca se pisa la base al editar.
// Mantenimiento del listado: admin y supervisores. En producción el responsable
// de Rainbow usa el rol "supervisor", por eso no se limita solo a admin.
function puedeEditarClientes(u) {
  return !!u && (u.role === 'admin' || u.role === 'supervisor');
}

function normalizarCliente(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/\s+/g, ' ');
}

function limpiarListaClientes(arr) {
  if (typeof arr === 'string') arr = arr.split(/\r?\n/);
  if (!Array.isArray(arr)) return [];
  const vistos = new Set(), out = [];
  arr.forEach(item => {
    const name = String(item == null ? '' : item).trim().replace(/\s+/g, ' ').slice(0, 200);
    if (!name) return;
    const key = normalizarCliente(name);
    if (!key || vistos.has(key)) return;
    vistos.add(key);
    out.push(name);
  });
  out.sort((a, b) => a.localeCompare(b, 'es'));
  return out.slice(0, 5000);
}

const CLIENTES_BASE_FILE = path.join(__dirname, 'clientes-base.json');
function loadClientesBase() {
  try {
    const raw = JSON.parse(fs.readFileSync(CLIENTES_BASE_FILE, 'utf8'));
    return { version: raw.version || 1, clientes: limpiarListaClientes(raw.clientes || []) };
  } catch (e) { return { version: 0, clientes: [] }; }
}

function loadClientCatalog() {
  const base = loadClientesBase();
  let data = {};
  const file = path.join(DATA_DIR, 'data', 'clients.json');
  if (fs.existsSync(file)) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object') data = raw;
    } catch (e) { /* archivo corrupto: usar solo la base */ }
  }
  // Compatibilidad con el formato anterior (shared + byUser por representante):
  // esos nombres se conservan como altas para no perder nada ya cargado.
  const legado = [];
  if (Array.isArray(data.shared)) legado.push(...data.shared);
  if (data.byUser && typeof data.byUser === 'object') {
    Object.keys(data.byUser).forEach(k => {
      if (Array.isArray(data.byUser[k])) legado.push(...data.byUser[k]);
    });
  }
  const extras = limpiarListaClientes((Array.isArray(data.extra) ? data.extra : []).concat(legado));
  const removidos = new Set((Array.isArray(data.removed) ? data.removed : []).map(normalizarCliente));
  const clientes = limpiarListaClientes(base.clientes.concat(extras))
    .filter(c => !removidos.has(normalizarCliente(c)));
  return { clientes: clientes, baseVersion: base.version, updatedAt: data.updatedAt || 0 };
}

function saveClientCatalog(lista) {
  const base = loadClientesBase();
  const final = limpiarListaClientes(lista);
  const baseKeys = new Set(base.clientes.map(normalizarCliente));
  const finalKeys = new Set(final.map(normalizarCliente));
  const payload = {
    baseVersion: base.version,
    extra: final.filter(c => !baseKeys.has(normalizarCliente(c))),
    removed: base.clientes.filter(c => !finalKeys.has(normalizarCliente(c))),
    updatedAt: Date.now()
  };
  const dir = path.join(DATA_DIR, 'data');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* ya existe */ }
  writeJsonSafe(path.join(dir, 'clients.json'), payload);
  return { clientes: final, updatedAt: payload.updatedAt };
}

function clientesDelCatalogo(cat) {
  return (cat && Array.isArray(cat.clientes)) ? cat.clientes : loadClientCatalog().clientes;
}

// ---------------- Copia de seguridad / restauracion ----------------
// El disco de Render (/data) puede perderse. Este snapshot permite recuperar
// TODO el estado de la aplicacion en un unico archivo JSON restaurable.
const BACKUP_VERSION = 1;
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

// Escritura atomica: se escribe en un temporal y se renombra, para que un
// corte de luz o un reinicio a mitad de escritura NO deje un JSON corrupto.
function writeFileAtomic(file, content) {
  const dir = path.dirname(file);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* ya existe */ }
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, file);
    return true;
  } catch (e) {
    console.error('Error al escribir', file, e.message);
    try { fs.unlinkSync(tmp); } catch (e2) { /* nada que limpiar */ }
    return false;
  }
}

// Reemplaza una escritura directa por una atomica y tolerante a fallos.
function writeJsonSafe(file, obj) {
  return writeFileAtomic(file, JSON.stringify(obj, null, 2));
}

// Construye el snapshot completo del estado de la aplicacion.
// Las sesiones NO se incluyen: caducan solas y no aportan a una restauracion.
function buildSnapshot() {
  const clientesFile = path.join(DATA_DIR, 'data', 'clients.json');
  let clients = {};
  if (fs.existsSync(clientesFile)) {
    try { clients = JSON.parse(fs.readFileSync(clientesFile, 'utf8')); } catch (e) { clients = {}; }
  }
  const todosFile = path.join(DATA_DIR, 'data', 'todos.json');
  let todos = [];
  if (fs.existsSync(todosFile)) {
    try { todos = JSON.parse(fs.readFileSync(todosFile, 'utf8')); } catch (e) { todos = []; }
  }
  const modules = {};
  modulesRegistry.modules.forEach(m => {
    const dataPath = getModuleDataPath(m.id);
    if (!dataPath) return;
    const rowsFile = path.join(dataPath, 'rows.json');
    let rows = [];
    if (fs.existsSync(rowsFile)) {
      try { rows = JSON.parse(fs.readFileSync(rowsFile, 'utf8')); } catch (e) { rows = { rows: [] }; }
    }
    modules[m.id] = { name: m.name, rows: rows };
  });
  return {
    backupVersion: BACKUP_VERSION,
    generadoEn: new Date().toISOString(),
    app: { nombre: 'Rainbow Platform', node: process.version },
    usuarios: globalDb.users.map(u => ({
      id: u.id, name: u.name, username: u.username, role: u.role,
      supervisorIds: Array.isArray(u.supervisorIds) ? u.supervisorIds : [],
      supervisorId: u.supervisorId || null,
      salt: u.salt, hash: u.hash, createdAt: u.createdAt
    })),
    metas: globalDb.goals || [],
    clientes: clients,
    todos: todos,
    campanas: campanas,
    incentivos: incentivos,
    catalogoProductos: catalogoProductos,
    planesMes: planesMes,
    planConfig: planConfig,
    modulos: modules,
    clientesBase: loadClientesBase()
  };
}

// Restaura un snapshot sobre el estado actual.
// Antes de escribir NADA se guarda una copia de seguridad de lo que hay ahora,
// para que una restauracion fallida nunca destruya el estado previo.
function restoreSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') throw new Error('Snapshot inválido');
  if (!Array.isArray(snapshot.usuarios)) throw new Error('El snapshot no contiene usuarios');

  // 1) Red de seguridad del estado actual
  const safety = buildSnapshot();
  try { fs.mkdirSync(BACKUP_DIR, { recursive: true }); } catch (e) { /* ya existe */ }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeJsonSafe(path.join(BACKUP_DIR, 'pre-restore-' + stamp + '.json'), safety);

  // 2) Usuarios, metas y sesiones (las sesiones se limpian)
  globalDb.users = snapshot.usuarios.map(u => ({
    id: u.id, name: u.name, username: u.username, role: u.role,
    supervisorId: u.supervisorId || (Array.isArray(u.supervisorIds) && u.supervisorIds[0]) || null,
    supervisorIds: Array.isArray(u.supervisorIds) ? u.supervisorIds : [],
    salt: u.salt, hash: u.hash, createdAt: u.createdAt || Date.now()
  }));
  globalDb.goals = Array.isArray(snapshot.metas) ? snapshot.metas : [];
  globalDb.sessions = {};
  saveGlobalData();

  // 3) Catalogo de clientes (deltas sobre la base versionada)
  if (snapshot.clientes && typeof snapshot.clientes === 'object') {
    writeJsonSafe(path.join(DATA_DIR, 'data', 'clients.json'), snapshot.clientes);
  }

  // 4) ToDo
  if (Array.isArray(snapshot.todos)) {
    writeJsonSafe(path.join(DATA_DIR, 'data', 'todos.json'), snapshot.todos);
  }

  // 4b) Campañas e incentivos (pueden no existir en backups antiguos)
  campanas = Array.isArray(snapshot.campanas) ? snapshot.campanas : [];
  incentivos = Array.isArray(snapshot.incentivos) ? snapshot.incentivos : [];
  saveCampanas();
  saveIncentivos();

  // 4c) Catálogo maestro de productos
  catalogoProductos = Array.isArray(snapshot.catalogoProductos) ? snapshot.catalogoProductos : [];
  saveProductos();

  // 4d) Plan del mes y su configuración
  planesMes = Array.isArray(snapshot.planesMes) ? snapshot.planesMes : [];
  planConfig = snapshot.planConfig && typeof snapshot.planConfig === 'object' ? snapshot.planConfig : {};
  if (!Array.isArray(planConfig.actividadesKey) || !planConfig.actividadesKey.length) {
    planConfig.actividadesKey = ACTIVIDADES_KEY_DEFAULT.slice();
  }
  if (!Array.isArray(planConfig.clientesDestacados)) planConfig.clientesDestacados = [];
  if (!Array.isArray(planConfig.productosKey)) planConfig.productosKey = [];
  savePlanesMes();
  savePlanConfig();

  // 5) Registros de cada modulo
  const modulos = snapshot.modulos || {};
  Object.keys(modulos).forEach(id => {
    const dataPath = getModuleDataPath(id);
    if (!dataPath) return;
    const rows = modulos[id] && modulos[id].rows ? modulos[id].rows : { rows: [] };
    writeJsonSafe(path.join(dataPath, 'rows.json'), rows);
  });

  return {
    usuarios: globalDb.users.length,
    metas: globalDb.goals.length,
    todos: Array.isArray(snapshot.todos) ? snapshot.todos.length : 0,
    campanas: campanas.length,
    incentivos: incentivos.length,
    productos: catalogoProductos.length,
    planesMes: planesMes.length,
    modulos: Object.keys(modulos).map(id => ({
      id: id,
      registros: (modulos[id].rows && modulos[id].rows.rows) ? modulos[id].rows.rows.length : 0
    }))
  };
}

// ---------------- Capa de datos por módulo ----------------
function getModuleDataPath(moduleId) {
  const mod = modulesRegistry.modules.find(m => m.id === moduleId);
  if (!mod) return null;
  return path.join(DATA_DIR, mod.dataPath || `modules/${moduleId}/data`);
}

function loadModuleData(moduleId) {
  const dataPath = getModuleDataPath(moduleId);
  if (!dataPath) return { rows: [] };
  const rowsFile = path.join(dataPath, 'rows.json');
  if (fs.existsSync(rowsFile)) {
    try { return JSON.parse(fs.readFileSync(rowsFile, 'utf8')); } catch (e) { return { rows: [] }; }
  }
  return { rows: [] };
}

function saveModuleData(moduleId, data) {
  const dataPath = getModuleDataPath(moduleId);
  if (!dataPath) return;
  const rowsFile = path.join(dataPath, 'rows.json');
  return writeJsonSafe(rowsFile, data);
}

function loadModuleSchema(moduleId) {
  const schemaFile = path.join(MODULES_DIR, moduleId, 'module.json');
  if (fs.existsSync(schemaFile)) {
    try { return JSON.parse(fs.readFileSync(schemaFile, 'utf8')); } catch (e) { return null; }
  }
  return null;
}

// ---------------- Utilidades ----------------
function uid(prefix) {
  return prefix + '_' + crypto.randomBytes(9).toString('hex');
}

function seed() {
  if (globalDb.users.length > 0) return;
  const mk = (name, username, role, password) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return { id: uid('u'), name, username, role, supervisorId: null, supervisorIds: [], salt, hash, createdAt: Date.now() };
  };
  // Las contrasenas iniciales se pueden definir por variable de entorno para
  // no dejar las de fabrica en el repositorio (que es publico). Si no se
  // definen, se usan las de fabrica y se avisa por consola.
  const passAdmin = process.env.SEED_ADMIN_PASSWORD || 'rainbow2026';
  const passVendedor = process.env.SEED_VENDEDOR_PASSWORD || 'ventas2026';
  globalDb.users.push(mk('Hector Espinoza', 'hector', 'admin', passAdmin));
  globalDb.users.push(mk('Marco Herrera', 'marco', 'retail', passVendedor));
  globalDb.users.push(mk('Antony Aguirre', 'antony', 'retail', passVendedor));
  globalDb.users.push(mk('Joan Dorador', 'joan', 'retail', passVendedor));
  globalDb.users.push(mk('Alfredo Omonte', 'alfredo', 'retail', passVendedor));
  saveGlobalData();
  console.log('\n=== Credenciales iniciales (cámbialas desde el panel de administrador) ===');
  console.log('Administrador : hector  /  ' + (process.env.SEED_ADMIN_PASSWORD ? '(SEED_ADMIN_PASSWORD)' : 'rainbow2026 (de fabrica)'));
  console.log('Vendedores    : marco, antony, joan, alfredo  /  ' + (process.env.SEED_VENDEDOR_PASSWORD ? '(SEED_VENDEDOR_PASSWORD)' : 'ventas2026 (de fabrica)'));
  console.log('=====================================================================\n');
  if (!process.env.SEED_ADMIN_PASSWORD) {
    console.warn('[aviso] Se usaron credenciales de fabrica. Define SEED_ADMIN_PASSWORD en Render para protegerlas.');
  }
}

function migrate() {
  let changed = false;
  globalDb.users.forEach(u => {
    if (u.role === 'rep') { u.role = 'retail'; changed = true; }
    if (!ROLES.includes(u.role)) { u.role = 'retail'; changed = true; }
    if (u.supervisorId === undefined) { u.supervisorId = null; changed = true; }
    // Migración a selección múltiple de responsables (sin perder el valor anterior)
    if (!Array.isArray(u.supervisorIds)) {
      u.supervisorIds = u.supervisorId ? [u.supervisorId] : [];
      changed = true;
    }
    // Solo los roles que admiten responsable pueden tenerlo (promotor también)
    if (!ROLES_CON_SUPERVISOR.includes(u.role) && (u.supervisorIds.length || u.supervisorId)) {
      u.supervisorIds = []; u.supervisorId = null; changed = true;
    }
    // Mantener supervisorId (compatibilidad) sincronizado con el arreglo
    const primero = u.supervisorIds[0] || null;
    if (u.supervisorId !== primero) { u.supervisorId = primero; changed = true; }
  });
  if (changed) saveGlobalData();
}

// ---------------- Seguridad ----------------
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
function verifyPassword(password, salt, hash) {
  const h = hashPassword(password, salt);
  const a = Buffer.from(h, 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------- Sesiones ----------------
function createSession(userId) {
  const id = crypto.randomBytes(24).toString('hex');
  globalDb.sessions[id] = { userId, exp: Date.now() + SESSION_TTL };
  saveSoon();
  return id;
}
function destroySession(sid) {
  if (sid && globalDb.sessions[sid]) { delete globalDb.sessions[sid]; saveSoon(); }
}
function getUserFromCookie(req) {
  const sid = getCookie(req, SESSION_COOKIE);
  if (!sid) return null;
  const s = globalDb.sessions[sid];
  if (!s || s.exp < Date.now()) { if (s) delete globalDb.sessions[sid]; return null; }
  return globalDb.users.find(u => u.id === s.userId) || null;
}

// ---------------- Helpers HTTP ----------------
function getCookie(req, name) {
  const h = req.headers.cookie;
  if (!h) return null;
  const m = h.split(';').map(c => c.trim()).find(c => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
function setCookie(res, name, value, maxAge) {
  res.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`);
}
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req, maxBytes) {
  const limite = maxBytes || 1e6;
  return new Promise((resolve, reject) => {
    let data = '';
    let aborted = false;
    req.on('data', c => {
      if (aborted) return;
      data += c;
      if (data.length > limite) {
        aborted = true;
        req.destroy();
        reject(new Error('El contenido es demasiado grande (máximo ' + Math.round(limite / 1024) + ' KB)'));
      }
    });
    req.on('end', () => {
      if (aborted) return;
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('JSON inválido')); }
    });
    req.on('error', err => { if (!aborted) reject(err); });
  });
}
function publicUser(u) {
  const ids = Array.isArray(u.supervisorIds) ? u.supervisorIds.slice() : (u.supervisorId ? [u.supervisorId] : []);
  return { id: u.id, name: u.name, username: u.username, role: u.role, supervisorIds: ids, supervisorId: ids[0] || null };
}

// ---------------- Visibilidad ----------------
// Un usuario puede tener varios responsables; cualquiera de ellos lo ve en su equipo.
function esResponsableDe(u, responsableId) {
  if (Array.isArray(u.supervisorIds) && u.supervisorIds.indexOf(responsableId) >= 0) return true;
  return u.supervisorId === responsableId;
}
// Visibilidad transitiva: además de los reportes directos, incluye a toda la
// cadena que depende de ellos (supervisor -> coordinador -> vendedor -> promotor).
// El conjunto "vistos" evita bucles cuando hay responsables múltiples.
function idsVisiblesPara(me) {
  if (me.role === 'admin') return null;
  const equipo = [me.id];
  const vistos = new Set(equipo);
  const cola = [me.id];
  while (cola.length) {
    const actual = cola.shift();
    globalDb.users.forEach(u => {
      if (vistos.has(u.id)) return;
      if (esResponsableDe(u, actual)) {
        vistos.add(u.id);
        equipo.push(u.id);
        cola.push(u.id);
      }
    });
  }
  return equipo;
}
// "Jefe de equipo": admin, supervisor y coordinador por rol; o cualquier
// retail/KAM que tenga subordinados a cargo. El alcance exacto de a quién
// puede gestionar SIEMPRE lo define idsVisiblesPara().
function puedeGestionarEquipo(me) {
  if (me.role === 'admin' || me.role === 'supervisor' || me.role === 'coordinador') return true;
  if (me.role !== 'retail' && me.role !== 'kam') return false;
  return globalDb.users.some(u => u.id !== me.id && esResponsableDe(u, me.id));
}
function puedeGestionarA(me, targetId) {
  if (!puedeGestionarEquipo(me)) return false;
  const ids = idsVisiblesPara(me);
  return ids === null || ids.indexOf(targetId) >= 0;
}
function puedeVerFila(me, row) {
  const ids = idsVisiblesPara(me);
  return ids === null || ids.indexOf(row.ownerId) >= 0;
}
function puedeEscribirObservacionSupervisor(me, row) {
  if (me.role === 'admin' || me.role === 'supervisor') return true;
  if (me.role !== 'retail' && me.role !== 'kam') return false;
  const promotor = globalDb.users.find(u => u.id === row.ownerId);
  return !!promotor && promotor.role === 'promotor' && esResponsableDe(promotor, me.id);
}
// Acepta un id, un arreglo de ids, null o vacío. Devuelve un arreglo validado o 'INVALIDO'.
function validarResponsable(role, entrada) {
  if (!ROLES_CON_SUPERVISOR.includes(role)) return [];
  const lista = Array.isArray(entrada) ? entrada : (entrada ? [entrada] : []);
  const permitidos = PADRE_VALIDO[role] || [];
  const out = [];
  for (const rid of lista) {
    if (!rid) continue;
    const padre = globalDb.users.find(u => u.id === rid && permitidos.includes(u.role));
    if (!padre) return 'INVALIDO';
    if (out.indexOf(padre.id) < 0) out.push(padre.id);
  }
  return out;
}
function puedeTocarFila(me, row) {
  if (me.role === 'admin') return true;
  return puedeVerFila(me, row);
}

// ---------------- Semana calculada ----------------
const MES_ABBR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
function etiquetaSemanaDesdeFecha(iso) {
  if (typeof iso !== 'string' || !iso) return '';
  const p = iso.split('-'); if (p.length < 3) return '';
  const d = new Date(+p[0], +p[1] - 1, +p[2]);
  if (isNaN(d.getTime())) return '';
  const day = d.getDay() || 7;
  const lun = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (day - 1));
  const dom = new Date(lun.getFullYear(), lun.getMonth(), lun.getDate() + 6);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const ys = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const n = Math.ceil((((t - ys) / 86400000) + 1) / 7);
  const rango = lun.getMonth() === dom.getMonth()
    ? lun.getDate() + '-' + dom.getDate() + ' ' + MES_ABBR[dom.getMonth()]
    : lun.getDate() + ' ' + MES_ABBR[lun.getMonth()] + '-' + dom.getDate() + ' ' + MES_ABBR[dom.getMonth()];
  return 'Sem ' + n + ' (' + rango + ')';
}

// ---------------- I+D: actividades y estado derivado ----------------
// Las ACTIVIDADES son los campos que se completan al ingresar un ensayo.
// El estado general y los campos "legacy" (usados por calendario, cronograma,
// dashboard y exportaciones) se derivan automaticamente de ellas.
function normalizarActividades(val, template) {
  const tpl = Array.isArray(template) ? template : [];
  const base = (Array.isArray(val) && val.length) ? val : tpl.map(() => ({}));
  return base.map((a, idx) => {
    const ref = tpl[idx] || {};
    const pick = (k, def) => (a[k] !== undefined && a[k] !== null && a[k] !== '')
      ? a[k] : (ref[k] !== undefined ? ref[k] : def);
    return {
      key: String(pick('key', 'act_' + idx)).slice(0, 60),
      nombre: String(pick('nombre', 'Actividad ' + (idx + 1))).slice(0, 120),
      grupo: String(pick('grupo', '')).slice(0, 80),
      tipoFecha: (a.tipoFecha === 'rango' || (a.tipoFecha === undefined && ref.tipoFecha === 'rango')) ? 'rango' : 'exacta',
      esEvaluacion: !!(a.esEvaluacion !== undefined ? a.esEvaluacion : ref.esEvaluacion),
      adjunto: !!(a.adjunto !== undefined ? a.adjunto : ref.adjunto),
      fechaPlan: String(a.fechaPlan || '').slice(0, 10),
      fechaPlanFin: String(a.fechaPlanFin || '').slice(0, 10),
      fechaEjec: String(a.fechaEjec || '').slice(0, 10),
      fechaEjecFin: String(a.fechaEjecFin || '').slice(0, 10),
      ejecutado: !!a.ejecutado,
      archivo: String(a.archivo || '').slice(0, 500)
    };
  });
}

function estadoDesdeActividades(acts, suspendido) {
  if (suspendido === 'Si') return 'Suspendido';
  if (!Array.isArray(acts) || !acts.length) return 'Producto potencial';
  let last = -1;
  acts.forEach((a, i) => { if (a.ejecutado) last = i; });
  if (last < 0) return 'Producto potencial';
  const a = acts[last];
  const map = {
    solicitudMuestras: 'Muestras solicitadas',
    recepcionMuestras: 'Protocolo en elaboracion',
    elaboracionProtocolo: 'Protocolo aprobado',
    ubicacionCampo: 'Busqueda de campos',
    instalacion: 'Instalacion',
    elaboracionInforme: 'Gabinete',
    presentacionInforme: 'Completado'
  };
  if (a.esEvaluacion) return 'Evaluaciones en curso';
  if (map[a.key]) return map[a.key];
  if (last === acts.length - 1 && acts.every(x => x.ejecutado)) return 'Completado';
  return 'Evaluaciones en curso';
}

// Deriva campos de compatibilidad para que Calendario / Cronograma / Resumen /
// exportaciones sigan funcionando sin reescribir cada vista.
function derivarCamposID(out, body) {
  const acts = out.actividades || [];
  const get = k => acts.find(a => a.key === k) || {};
  const sol = get('solicitudMuestras');
  const rec = get('recepcionMuestras');
  const proto = get('elaboracionProtocolo');
  const inst = get('instalacion');
  const inf = get('elaboracionInforme');
  const pres = get('presentacionInforme');

  out.estadoGeneral = estadoDesdeActividades(acts, out.suspendido);
  out.fechaMuestras = sol.fechaEjec || sol.fechaPlan || '';
  out.fechaInstalacion = inst.fechaEjec || inst.fechaPlan || '';
  out.fechaInformePlanificada = inf.fechaPlan || inf.fechaPlanFin || pres.fechaPlan || '';
  out.protocoloLink = proto.archivo || '';
  out.estadoMuestras = rec.ejecutado ? 'Recibidas' : (sol.ejecutado ? 'Solicitadas' : 'No solicitadas');
  out.estadoProtocolo = proto.ejecutado ? 'Aprobado' : 'Pendiente';
  out.campo1Rtc = out.representante || '';
  out.campo2Rtc = '';
  out.campo1Ubicacion = out.ubicacionEnsayo || '';
  out.campo2Ubicacion = '';
  out.campo1Cliente = '';
  out.campo2Cliente = '';
  out.evaluaciones = acts.filter(a => a.esEvaluacion).map(a => ({
    tipo: a.nombre,
    fechaPlanificada: a.fechaPlan || '',
    fechaReal: a.fechaEjec || '',
    estado: a.ejecutado ? 'Realizada' : 'Pendiente',
    observaciones: ''
  }));
  // Conservar texto legacy si venia de un registro antiguo (no se muestra en el nuevo detalle).
  ['descripcion', 'tratamientos', 'variablesEvaluar'].forEach(k => {
    if (typeof body[k] === 'string') out[k] = body[k].trim().slice(0, 500);
  });
}

// ---------------- Validación de filas (schema-driven) ----------------
function cleanRowInput(body, schema, ownerId, isAdmin) {
  const out = { ownerId };
  
  // Los module.json usan { schema: { fields } }, pero se acepta también { fields }
  // plano para no perder datos en silencio si algún módulo cambia de formato.
  const fields = (schema && schema.schema && schema.schema.fields) || (schema && schema.fields) || [];
  if (!Array.isArray(fields)) return out;
  
  fields.forEach(field => {
    const val = body[field.name];
    
    switch (field.type) {
      case 'date':
        out[field.name] = typeof val === 'string' ? val.slice(0, 10).trim() : '';
        break;
      case 'number':
        const num = Number(val);
        out[field.name] = (!isFinite(num) || num < 0) ? (field.default || 0) : num;
        break;
      case 'select':
        out[field.name] = (field.options && field.options.includes(val)) ? val : (field.default || field.options[0] || '');
        break;
      case 'userselect':
        // ID de usuario valido o vacio
        if (typeof val === 'string' && val.trim()) {
          const u = globalDb.users.find(x => x.id === val.trim());
          out[field.name] = u ? u.id : '';
        } else {
          out[field.name] = '';
        }
        break;
      case 'evaluations':
        // Lista de evaluaciones: array de {tipo, fechaPlanificada, fechaReal, estado, observaciones}
        if (Array.isArray(val)) {
          out[field.name] = val.map(ev => ({
            tipo: String(ev.tipo || '').slice(0, 100),
            fechaPlanificada: String(ev.fechaPlanificada || '').slice(0, 10),
            fechaReal: String(ev.fechaReal || '').slice(0, 10),
            estado: ['Pendiente', 'Realizada', 'No realizada', 'Pospuesta'].includes(ev.estado) ? ev.estado : 'Pendiente',
            observaciones: String(ev.observaciones || '').slice(0, 500)
          }));
        } else {
          out[field.name] = [];
        }
        break;
      case 'activities':
        // Lista de ACTIVIDADES del ensayo. Si no se envia, se construye desde
        // la plantilla definida en el module.json (11 actividades por defecto).
        {
          const schemaObj = (schema && schema.schema) || {};
          out[field.name] = normalizarActividades(val, schemaObj.actividadesTemplate);
        }
        break;
      case 'textarea':
      case 'text':
      default:
        const maxLen = field.maxLength || 500;
        out[field.name] = typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
    }
  });

  // Cliente potencial: se compara contra el LISTADO MAESTRO (único para todos).
  // Si el listado estuviera vacío no se clasifica, para evitar falsos positivos.
  if (schema && schema.id === 'ventas' && out.cliente) {
    const listado = clientesDelCatalogo(loadClientCatalog());
    if (listado.length) {
      const n = normalizarCliente(out.cliente);
      out.clientePotencial = !listado.some(c => normalizarCliente(c) === n);
    } else {
      out.clientePotencial = false;
    }
  }

  // SEMANA: campo 100% automatico y NO editable, para TODOS los roles
  // (incluido admin). La fecha es la unica fuente de verdad: lo que envie el
  // cliente en "semana" se ignora. Solo si no hay fecha valida se conserva el
  // valor recibido, para no borrar la semana de registros antiguos sin fecha.
  const semanaField = fields.find(f => f.autoFill === 'weekLabelFromDate');
  if (semanaField) {
    const calculada = etiquetaSemanaDesdeFecha(out.dia || '');
    out[semanaField.name] = calculada || (typeof body[semanaField.name] === 'string'
      ? body[semanaField.name].trim().slice(0, 500) : '');
  }

  // I+D: el estado y los campos de compatibilidad se derivan de las ACTIVIDADES.
  if (schema && schema.id === 'i-d') derivarCamposID(out, body);

  return out;
}

// ---------------- Router ----------------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    // Archivos estáticos
    if (method === 'GET') {
      let rel = decodeURIComponent(pathname);
      // App unificada: el enlace de siempre (/) y /app sirven la MISMA pantalla
      // modular, sin redireccion y sin cambiar la URL. /index.html queda
      // accesible como respaldo de la antigua interfaz de Ventas.
      if (rel === '/' || rel === '/app') rel = '/app.html';
      const file = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!file.startsWith(PUBLIC_DIR)) return sendJSON(res, 403, { error: 'Acceso denegado' });
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        const ext = path.extname(file).toLowerCase();
        const types = {
          '.html': 'text/html; charset=utf-8',
          '.js': 'text/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.json': 'application/manifest+json; charset=utf-8',
          '.webmanifest': 'application/manifest+json; charset=utf-8',
          '.png': 'image/png',
          '.svg': 'image/svg+xml',
          '.ico': 'image/x-icon',
          '.txt': 'text/plain; charset=utf-8',
        };
        const ct = types[ext] || 'application/octet-stream';
        const stat = fs.statSync(file);
        // El HTML se sirve siempre fresco y con el id de build inyectado en los
        // "?v=__BUILD__" de los scripts: asi el navegador NUNCA queda con un
        // JS/CSS de una version anterior (antes el JS se cacheaba 1 hora).
        if (ext === '.html') {
          const html = fs.readFileSync(file, 'utf8').split('__BUILD__').join(BUILD_ID);
          res.writeHead(200, {
            'Content-Type': ct,
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'Content-Length': Buffer.byteLength(html)
          });
          return res.end(html);
        }
        // El resto de archivos: revalidacion condicional con ETag. El navegador
        // siempre consulta al servidor y recibe 304 si el archivo no cambio.
        const etag = '"' + stat.size.toString(16) + '-' + stat.mtimeMs.toString(16) + '"';
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { 'ETag': etag, 'Cache-Control': 'no-cache, must-revalidate' });
          return res.end();
        }
        res.writeHead(200, {
          'Content-Type': ct,
          'Cache-Control': 'no-cache, must-revalidate',
          'ETag': etag,
          'Last-Modified': stat.mtime.toUTCString()
        });
        return fs.createReadStream(file).pipe(res);
      }
      if (rel === '/index.html') return sendJSON(res, 404, { error: 'No encontrado' });
    }

    if (!pathname.startsWith('/api/')) return sendJSON(res, 404, { error: 'No encontrado' });

    // ---- Auth ----
    if (pathname === '/api/login' && method === 'POST') {
      const body = await readBody(req);
      const user = globalDb.users.find(u => u.username === body.username);
      if (!user || !verifyPassword(body.password || '', user.salt, user.hash)) {
        return sendJSON(res, 401, { error: 'Usuario o contraseña incorrectos' });
      }
      const sid = createSession(user.id);
      setCookie(res, SESSION_COOKIE, sid, Math.floor(SESSION_TTL / 1000));
      // Include goal data for immediate use on frontend
      const now = new Date();
      const curMonth = now.getMonth() + 1;
      const curYear = now.getFullYear();
      const myGoal = globalDb.goals.find(g => g.userId === user.id && g.month === curMonth && g.year === curYear);
      const ids = idsVisiblesPara(user);
      let teamGoals = [];
      const filterIds = ids !== null ? ids : null;
      teamGoals = globalDb.goals.filter(g => g.month === curMonth && g.year === curYear && (filterIds === null || filterIds.indexOf(g.userId) >= 0))
        .map(g => { const u = globalDb.users.find(x => x.id === g.userId); return { userId: g.userId, userName: u ? u.name : '—', amount: g.amount }; });
      return sendJSON(res, 200, {
        user: publicUser(user),
        estados: ESTADOS,
        canManageTeam: puedeGestionarEquipo(user),
        currentGoal: myGoal ? { amount: myGoal.amount, month: curMonth, year: curYear } : null,
        teamGoals: teamGoals
      });
    }

    if (pathname === '/api/logout' && method === 'POST') {
      destroySession(getCookie(req, SESSION_COOKIE));
      setCookie(res, SESSION_COOKIE, '', 0);
      return sendJSON(res, 200, { ok: true });
    }

    const me = getUserFromCookie(req);
    if (!me) return sendJSON(res, 401, { error: 'No autenticado' });

    if (pathname === '/api/me' && method === 'GET') {
      const now = new Date();
      const curMonth = now.getMonth() + 1;
      const curYear = now.getFullYear();
      const myGoal = globalDb.goals.find(g => g.userId === me.id && g.month === curMonth && g.year === curYear);
      // Si es admin o supervisor, incluir las metas de su equipo
      const ids = idsVisiblesPara(me);
      let teamGoals = [];
      if (ids !== null) {
        teamGoals = globalDb.goals.filter(g => g.month === curMonth && g.year === curYear && ids.indexOf(g.userId) >= 0)
          .map(g => { const u = globalDb.users.find(x => x.id === g.userId); return { userId: g.userId, userName: u ? u.name : '—', amount: g.amount }; });
      } else {
        teamGoals = globalDb.goals.filter(g => g.month === curMonth && g.year === curYear)
          .map(g => { const u = globalDb.users.find(x => x.id === g.userId); return { userId: g.userId, userName: u ? u.name : '—', amount: g.amount }; });
      }
      return sendJSON(res, 200, { 
        user: publicUser(me), 
        estados: ESTADOS, 
        roles: ROLES, 
        rolesLabel: ROLES_LABEL,
        modules: modulesRegistry.modules
          .filter(m => m.active && m.allowedRoles.includes(me.role))
          .map(m => ({ id: m.id, name: m.name, icon: m.icon, description: m.description })),
        currentGoal: myGoal ? { amount: myGoal.amount, month: curMonth, year: curYear } : null,
        teamGoals: teamGoals,
        canManageTeam: puedeGestionarEquipo(me),
        currentMonth: curMonth,
        currentYear: curYear
      });
    }

    // ---- Módulos: Listar disponibles ----
    if (pathname === '/api/modules' && method === 'GET') {
      const available = modulesRegistry.modules
        .filter(m => m.active && m.allowedRoles.includes(me.role))
        .map(m => ({ id: m.id, name: m.name, icon: m.icon, description: m.description, defaultView: m.defaultView }));
      return sendJSON(res, 200, { modules: available, defaultModule: modulesRegistry.defaultModule });
    }

    // ---- Módulos: Schema ----
    const schemaMatch = pathname.match(/^\/api\/modules\/([^/]+)\/schema$/);
    if (schemaMatch && method === 'GET') {
      const moduleId = schemaMatch[1];
      const mod = modulesRegistry.modules.find(m => m.id === moduleId);
      if (!mod || !mod.active) return sendJSON(res, 404, { error: 'Módulo no encontrado' });
      if (!mod.allowedRoles.includes(me.role)) return sendJSON(res, 403, { error: 'No tienes acceso a este módulo' });
      
      const schema = loadModuleSchema(moduleId);
      if (!schema) return sendJSON(res, 500, { error: 'Schema no encontrado' });
      // Para modulos con campos userselect (ej: I+D), adjuntar la lista de usuarios
      // para que el frontend pueda poblar los desplegables.
      const fields = (schema.schema && schema.schema.fields) || schema.fields || [];
      const hasUserSelect = fields.some(f => f.type === 'userselect');
      if (hasUserSelect) {
        const rtcUsers = globalDb.users
          .filter(u => u.role === 'retail' || u.role === 'kam' || u.role === 'promotor')
          .map(u => ({ id: u.id, name: u.name, role: u.role }));
        return sendJSON(res, 200, Object.assign({}, schema, { users: rtcUsers }));
      }
      return sendJSON(res, 200, schema);
    }

    // ---- Módulos: CRUD de filas ----
    const rowsMatch = pathname.match(/^\/api\/modules\/([^/]+)\/rows$/);
    const rowDetailMatch = pathname.match(/^\/api\/modules\/([^/]+)\/rows\/([^/]+)$/);

    if (rowsMatch && method === 'GET') {
      const moduleId = rowsMatch[1];
      const mod = modulesRegistry.modules.find(m => m.id === moduleId);
      if (!mod || !mod.active) return sendJSON(res, 404, { error: 'Módulo no encontrado' });
      if (!mod.allowedRoles.includes(me.role)) return sendJSON(res, 403, { error: 'No tienes acceso a este módulo' });

      const moduleData = loadModuleData(moduleId);
      let rows = moduleData.rows || [];

      // Visibilidad para I+D: admin, supervisor y coordinador ven todo.
      // Retail/KAM/promotor ven solo los ensayos donde son el representante
      // (se conservan campo1Rtc/campo2Rtc para registros migrados).
      if (moduleId === 'i-d') {
        if (me.role !== 'admin' && me.role !== 'supervisor' && me.role !== 'coordinador') {
          rows = rows.filter(r => r.representante === me.id || r.campo1Rtc === me.id || r.campo2Rtc === me.id);
        }
      } else {
        // Visibilidad estandar (jerarquia transitoria)
        const visibles = idsVisiblesPara(me);
        if (visibles !== null) rows = rows.filter(r => visibles.indexOf(r.ownerId) >= 0);
      }

      // Compatibilidad sin migracion: los registros de Ventas guardados antes
      // de eliminar el estado "Planificado" se muestran como "En curso".
      // Se normaliza SOLO en la respuesta; el disco no se reescribe.
      if (moduleId === 'ventas') {
        rows = rows.map(r => r.estado === 'Planificado'
          ? Object.assign({}, r, { estado: 'En curso' }) : r);
      }

      // Filtros
      if (moduleId !== 'i-d') {
        const owner = url.searchParams.get('owner');
        if (owner) {
          const visibles = idsVisiblesPara(me);
          if (visibles !== null && visibles.indexOf(owner) < 0) {
            return sendJSON(res, 403, { error: 'No tienes permiso sobre ese vendedor' });
          }
          rows = rows.filter(r => r.ownerId === owner);
        }
        const semana = url.searchParams.get('semana');
        if (semana) rows = rows.filter(r => (r.semana || '').toLowerCase().includes(semana.toLowerCase()));
        const estado = url.searchParams.get('estado');
        if (estado) rows = rows.filter(r => r.estado === estado);
        const dia = url.searchParams.get('dia');
        if (dia) rows = rows.filter(r => r.dia === dia);
        const origen = url.searchParams.get('origen');
        if (origen === 'plan') rows = rows.filter(r => !!r.origenPlan);
        else if (origen === 'manual') rows = rows.filter(r => !r.origenPlan);
      } else {
        // Filtros I+D
        const estadoGral = url.searchParams.get('estado');
        if (estadoGral) rows = rows.filter(r => r.estadoGeneral === estadoGral);
        const tipo = url.searchParams.get('tipo');
        if (tipo) rows = rows.filter(r => r.tipoProducto === tipo);
      }

      // Orden: I+D por fecha de instalacion o creacion; ventas por dia
      if (moduleId === 'i-d') {
        rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      } else {
        rows.sort((a, b) => (a.dia || '').localeCompare(b.dia || '') || a.createdAt - b.createdAt);
      }

      // "Cliente potencial" se recalcula al leer: el listado maestro es la fuente
      // de verdad. Así, cuando el admin agrega un cliente detectado, el badge
      // desaparece de inmediato sin editar una por una las actividades.
      if (moduleId === 'ventas' && rows.length) {
        const listado = clientesDelCatalogo(loadClientCatalog());
        const enListado = listado.length ? new Set(listado.map(normalizarCliente)) : null;
        rows = rows.map(r => {
          let actualizada = r;
          if (r.cliente) {
            const potencial = enListado ? !enListado.has(normalizarCliente(r.cliente)) : false;
            if (potencial !== !!r.clientePotencial) actualizada = Object.assign({}, r, { clientePotencial: potencial });
          }
          return Object.assign({}, actualizada, {
            puedeEditarObservacionSupervisor: puedeEscribirObservacionSupervisor(me, r)
          });
        });
      }
      
      const ownerNames = {};
      globalDb.users.forEach(u => { ownerNames[u.id] = u.name; });
      // Para I+D, adjuntar la lista de RTCs para poblar userselect en el frontend
      if (moduleId === 'i-d') {
        const rtcUsers = globalDb.users
          .filter(u => u.role === 'retail' || u.role === 'kam' || u.role === 'promotor')
          .map(u => ({ id: u.id, name: u.name, role: u.role }));
        return sendJSON(res, 200, { rows, ownerNames, users: rtcUsers });
      }
      return sendJSON(res, 200, { rows, ownerNames });
    }

    if (rowsMatch && method === 'POST') {
      const moduleId = rowsMatch[1];
      const mod = modulesRegistry.modules.find(m => m.id === moduleId);
      if (!mod || !mod.active) return sendJSON(res, 404, { error: 'Módulo no encontrado' });
      if (!mod.allowedRoles.includes(me.role)) return sendJSON(res, 403, { error: 'No tienes acceso a este módulo' });

      const schema = loadModuleSchema(moduleId);
      // Permisos de creacion por modulo (si el schema los define)
      const createRoles = schema && schema.schema && schema.schema.permissions && schema.schema.permissions.create;
      if (Array.isArray(createRoles) && !createRoles.includes(me.role)) {
        return sendJSON(res, 403, { error: 'No tienes permiso para crear registros en este módulo' });
      }

      const body = await readBody(req);
      
      let ownerId = me.id;
      // Un jefe de equipo (admin, supervisor, coordinador o vendedor con gente a cargo)
      // puede agendar la actividad a nombre de alguien de su propio equipo.
      if (body.ownerId && body.ownerId !== me.id && puedeGestionarEquipo(me)) {
        if (!puedeGestionarA(me, body.ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso sobre ese representante' });
        const owner = globalDb.users.find(u => u.id === body.ownerId && ROLES_DE_EQUIPO.includes(u.role));
        if (!owner) return sendJSON(res, 400, { error: 'Vendedor no válido' });
        ownerId = owner.id;
      }
      
      const c = cleanRowInput(body, schema, ownerId, me.role === 'admin');
      // Las observaciones del responsable se agregan solo desde su endpoint
      // dedicado; una fila nueva siempre comienza sin comentario.
      if (moduleId === 'ventas') c.observacionesSupervisor = '';
      const now = Date.now();
      const row = Object.assign({ id: uid('r'), createdAt: now, updatedAt: now }, c);
      
      const moduleData = loadModuleData(moduleId);
      moduleData.rows = moduleData.rows || [];
      moduleData.rows.push(row);
      saveModuleData(moduleId, moduleData);
      
      return sendJSON(res, 201, { row });
    }

    const supervisorObsMatch = pathname.match(/^\/api\/modules\/ventas\/rows\/([^/]+)\/observaciones-supervisor$/);
    if (supervisorObsMatch && method === 'PATCH') {
      const puedeIntentar = me.role === 'admin' || me.role === 'supervisor' || me.role === 'retail' || me.role === 'kam';
      if (!puedeIntentar) return sendJSON(res, 403, { error: 'No tienes permiso para escribir observaciones en esta actividad' });
      const moduleData = loadModuleData('ventas');
      const row = (moduleData.rows || []).find(r => r.id === supervisorObsMatch[1]);
      if (!row) {
        const code = me.role === 'admin' ? 404 : 403;
        return sendJSON(res, code, { error: code === 403 ? 'No tienes permiso para escribir observaciones en esta actividad' : 'Actividad no encontrada' });
      }
      if (!puedeEscribirObservacionSupervisor(me, row)) {
        return sendJSON(res, 403, { error: 'No tienes permiso para escribir observaciones en esta actividad' });
      }
      const visibles = idsVisiblesPara(me);
      if (visibles !== null && visibles.indexOf(row.ownerId) < 0) {
        return sendJSON(res, 403, { error: 'No tienes permiso sobre esta actividad' });
      }
      const body = await readBody(req);
      if (typeof body.observacionesSupervisor !== 'string') {
        return sendJSON(res, 400, { error: 'La observación del responsable debe ser texto' });
      }
      row.observacionesSupervisor = body.observacionesSupervisor.trim().slice(0, 1000);
      row.updatedAt = Date.now();
      if (!saveModuleData('ventas', moduleData)) {
        return sendJSON(res, 500, { error: 'No se pudo guardar la observación del responsable' });
      }
      return sendJSON(res, 200, { row });
    }

    if (rowDetailMatch && (method === 'PUT' || method === 'DELETE')) {
      const moduleId = rowDetailMatch[1];
      const rowId = rowDetailMatch[2];
      
      const mod = modulesRegistry.modules.find(m => m.id === moduleId);
      if (!mod || !mod.active) return sendJSON(res, 404, { error: 'Módulo no encontrado' });
      if (!mod.allowedRoles.includes(me.role)) return sendJSON(res, 403, { error: 'No tienes acceso a este módulo' });

      const moduleData = loadModuleData(moduleId);
      const row = moduleData.rows.find(r => r.id === rowId);
      if (!row) return sendJSON(res, 404, { error: 'No encontrado' });

      // Permisos por modulo (I+D): admin, supervisor, coordinador pueden editar/borrar.
      // RTCs/KAMs/promotores asignados a campo1Rtc/campo2Rtc pueden editar para marcar
      // actividades y evaluaciones como realizadas, pero no borrar.
      const schema = loadModuleSchema(moduleId);
      const editRoles = schema && schema.schema && schema.schema.permissions && schema.schema.permissions.edit;
      const deleteRoles = schema && schema.schema && schema.schema.permissions && schema.schema.permissions.delete;
      const assignedRoles = schema && schema.schema && schema.schema.permissions && schema.schema.permissions.viewAssigned;
      const assignedFields = schema && schema.schema && schema.schema.features && schema.schema.features.assignedFields;
      const isAssigned = Array.isArray(assignedFields) && Array.isArray(assignedRoles) && assignedRoles.includes(me.role)
        && assignedFields.some(f => row[f] === me.id);
      if (Array.isArray(editRoles)) {
        const canEdit = editRoles.includes(me.role)
          || (editRoles.includes('owner') && row.ownerId === me.id)
          || isAssigned;
        if (!canEdit) return sendJSON(res, 403, { error: 'No tienes permiso para editar este registro' });
      } else {
        if (!puedeTocarFila(me, row) && !isAssigned) return sendJSON(res, 403, { error: 'No tienes permiso sobre esta fila' });
      }

      if (method === 'DELETE') {
        if (Array.isArray(deleteRoles)) {
          const canDelete = deleteRoles.includes(me.role) || (deleteRoles.includes('owner') && row.ownerId === me.id);
          if (!canDelete) return sendJSON(res, 403, { error: 'No tienes permiso para eliminar este registro' });
        }
        moduleData.rows = moduleData.rows.filter(r => r.id !== row.id);
        saveModuleData(moduleId, moduleData);
        return sendJSON(res, 200, { ok: true });
      }

      const body = await readBody(req);
      const upd = cleanRowInput(body, schema, row.ownerId, me.role === 'admin');
      // El comentario del responsable solo cambia por PATCH autorizado; las
      // actualizaciones habituales de resultado/fila nunca lo pisan.
      if (moduleId === 'ventas') upd.observacionesSupervisor = row.observacionesSupervisor || '';
      Object.assign(row, upd, { updatedAt: Date.now() });
      saveModuleData(moduleId, moduleData);
      return sendJSON(res, 200, { row });
    }

    // ---- Módulos: Exportar CSV ----
    const exportMatch = pathname.match(/^\/api\/modules\/([^/]+)\/export$/);
    if (exportMatch && method === 'GET') {
      const moduleId = exportMatch[1];
      const mod = modulesRegistry.modules.find(m => m.id === moduleId);
      if (!mod || !mod.active) return sendJSON(res, 404, { error: 'Módulo no encontrado' });
      if (!mod.allowedRoles.includes(me.role)) return sendJSON(res, 403, { error: 'No tienes acceso' });

      const moduleData = loadModuleData(moduleId);
      let rows = moduleData.rows || [];
      const visibles = idsVisiblesPara(me);
      if (visibles !== null) rows = rows.filter(r => visibles.indexOf(r.ownerId) >= 0);

      const schema = loadModuleSchema(moduleId);
      const fields = schema.schema.fields;
      
      // CSV Header
      let csv = '\uFEFF'; // BOM UTF-8
      const headers = fields.map(f => f.label).concat(['Creado', 'Actualizado']);
      csv += headers.join(';') + '\n';
      
      // CSV Rows
      rows.forEach(row => {
        const values = fields.map(f => {
          const val = row[f.name] || '';
          return String(val).replace(/;/g, ',').replace(/\n/g, ' ');
        });
        values.push(new Date(row.createdAt).toLocaleString('es-PE'));
        values.push(new Date(row.updatedAt).toLocaleString('es-PE'));
        csv += values.join(';') + '\n';
      });

      res.writeHead(200, { 
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${moduleId}-export.csv"`
      });
      return res.end(csv);
    }

    // ---- Gestión de módulos (solo admin) ----
    if (pathname === '/api/admin/modules' && method === 'GET') {
      if (me.role !== 'admin') return sendJSON(res, 403, { error: 'Solo administrador' });
      return sendJSON(res, 200, { modules: modulesRegistry.modules });
    }

    if (pathname === '/api/admin/modules' && method === 'POST') {
      if (me.role !== 'admin') return sendJSON(res, 403, { error: 'Solo administrador' });
      const body = await readBody(req);
      const id = (body.id || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
      const name = (body.name || '').trim();
      if (!id || !name) return sendJSON(res, 400, { error: 'ID y nombre son obligatorios' });
      if (modulesRegistry.modules.find(m => m.id === id)) return sendJSON(res, 400, { error: 'Ese ID de módulo ya existe' });
      
      const newModule = {
        id,
        name,
        description: (body.description || '').trim(),
        icon: (body.icon || '📦').trim(),
        version: '1.0',
        active: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        dataPath: `modules/${id}/data`,
        allowedRoles: body.allowedRoles || ['admin'],
        defaultView: body.defaultView || 'lista'
      };
      modulesRegistry.modules.push(newModule);
      saveModulesRegistry();
      
      // Crear estructura de carpetas del módulo
      const modDir = path.join(MODULES_DIR, id);
      const modDataDir = path.join(modDir, 'data');
      try {
        fs.mkdirSync(modDataDir, { recursive: true });
        fs.writeFileSync(path.join(modDir, 'module.json'), JSON.stringify({
          id,
          name,
          schema: {
            fields: [
              { name: 'titulo', label: 'Título', type: 'text', required: true },
              { name: 'descripcion', label: 'Descripción', type: 'textarea', required: false },
              { name: 'estado', label: 'Estado', type: 'select', options: ['Pendiente', 'En progreso', 'Completado'], default: 'Pendiente' }
            ],
            states: { values: ['Pendiente', 'En progreso', 'Completado'] },
            views: {
              lista: { enabled: true, label: 'Lista', filters: ['estado'] },
              calendario: { enabled: false }
            }
          }
        }, null, 2));
        fs.writeFileSync(path.join(modDataDir, 'rows.json'), JSON.stringify({ rows: [] }, null, 2));
      } catch (e) { /* ignore */ }
      
      return sendJSON(res, 201, { module: newModule });
    }

    const adminModMatch = pathname.match(/^\/api\/admin\/modules\/([^/]+)$/);
    if (adminModMatch && method === 'DELETE') {
      if (me.role !== 'admin') return sendJSON(res, 403, { error: 'Solo administrador' });
      const moduleId = adminModMatch[1];
      if (moduleId === 'ventas') return sendJSON(res, 400, { error: 'No se puede eliminar el módulo ventas' });
      
      modulesRegistry.modules = modulesRegistry.modules.filter(m => m.id !== moduleId);
      saveModulesRegistry();
      return sendJSON(res, 200, { ok: true });
    }

    // ---- Copia de seguridad y restauracion ----
    // GET  /api/admin/backup  -> snapshot completo (JSON descargable)
    // POST /api/admin/restore -> restaura un snapshot previo
    // Se permite a admin y supervisor (en produccion el responsable de Rainbow
    // tiene rol "supervisor"), nunca a roles inferiores.
    if (pathname === '/api/admin/backup' && method === 'GET') {
      if (!puedeEditarClientes(me)) return sendJSON(res, 403, { error: 'Solo administrador o supervisor' });
      const snapshot = buildSnapshot();
      const resumen = {
        usuarios: snapshot.usuarios.length,
        metas: snapshot.metas.length,
        todos: snapshot.todos.length,
        campanas: (snapshot.campanas || []).length,
        incentivos: (snapshot.incentivos || []).length,
        modulos: Object.keys(snapshot.modulos).map(id => ({
          id: id,
          registros: (snapshot.modulos[id].rows && snapshot.modulos[id].rows.rows) ? snapshot.modulos[id].rows.rows.length : 0
        }))
      };
      return sendJSON(res, 200, { ok: true, resumen: resumen, snapshot: snapshot });
    }

    if (pathname === '/api/admin/restore' && method === 'POST') {
      if (!puedeEditarClientes(me)) return sendJSON(res, 403, { error: 'Solo administrador o supervisor' });
      const body = await readBody(req, 20 * 1024 * 1024);
      // Confirmacion explicita: evita restauraciones accidentales.
      if (body.confirmar !== 'RESTAURAR') {
        return sendJSON(res, 400, { error: 'Falta la confirmación. Envía confirmar: "RESTAURAR"' });
      }
      let snapshot = body.snapshot;
      if (!snapshot && body.snapshotPath) {
        try { snapshot = JSON.parse(fs.readFileSync(String(body.snapshotPath), 'utf8')); }
        catch (e) { return sendJSON(res, 400, { error: 'No se pudo leer el archivo indicado' }); }
      }
      try {
        const resultado = restoreSnapshot(snapshot);
        return sendJSON(res, 200, { ok: true, restaurado: resultado });
      } catch (e) {
        console.error('Error restaurando:', e);
        return sendJSON(res, 400, { error: e.message || 'No se pudo restaurar' });
      }
    }

    // ---- Listado maestro de clientes (autocompletado en Ventas) ----
    // GET: TODOS los usuarios reciben el listado completo (393 clientes de la base).
    if (pathname === '/api/clients' && method === 'GET') {
      const cat = loadClientCatalog();
      const ids = idsVisiblesPara(me);
      return sendJSON(res, 200, {
        clientes: cat.clientes,
        shared: cat.clientes,   // compatibilidad con versiones anteriores del front
        byUser: {},
        ownUsername: me.username,
        editable: puedeEditarClientes(me),
        users: globalDb.users
          .filter(u => ids === null || ids.indexOf(u.id) >= 0)
          .map(u => ({ id: u.id, name: u.name, username: u.username, role: u.role })),
        total: cat.clientes.length,
        baseVersion: cat.baseVersion,
        updatedAt: cat.updatedAt || 0
      });
    }

    // PUT: reemplaza el listado maestro (admin y supervisores). Se guardan las
    // diferencias contra la base versionada; la base en sí nunca se modifica.
    if (pathname === '/api/clients' && method === 'PUT') {
      if (!puedeEditarClientes(me)) return sendJSON(res, 403, { error: 'Solo el administrador o el supervisor pueden editar el listado de clientes' });
      const body = await readBody(req);
      let lista;
      if (Array.isArray(body.clientes)) lista = body.clientes;
      else if (typeof body.clientes === 'string') lista = body.clientes.split(/\r?\n/);
      else {
        // Compatibilidad con el formato anterior {shared, byUser}
        const legado = Array.isArray(body.shared) ? body.shared.slice() : [];
        if (body.byUser && typeof body.byUser === 'object') {
          Object.keys(body.byUser).forEach(k => {
            if (Array.isArray(body.byUser[k])) legado.push(...body.byUser[k]);
          });
        }
        lista = legado.length ? legado : clientesDelCatalogo(loadClientCatalog());
      }
      const cat = saveClientCatalog(lista);
      return sendJSON(res, 200, { ok: true, total: cat.clientes.length, updatedAt: cat.updatedAt });
    }

    // ---- ToDo (tareas pre-asignadas por supervisor/admin) ----
    // GET /api/todos → lista tareas ToDo visibles para el usuario
    if (pathname === '/api/todos' && method === 'GET') {
      const todosFile = path.join(DATA_DIR, 'data', 'todos.json');
      let todos = [];
      if (fs.existsSync(todosFile)) {
        try { todos = JSON.parse(fs.readFileSync(todosFile, 'utf8')); } catch (e) { todos = []; }
      }
      if (!Array.isArray(todos)) todos = [];
      // Visibilidad: admin ve todos; supervisor ve los suyos + los de su equipo; rep ve solo los suyos
      const ids = idsVisiblesPara(me);
      let visible;
      if (ids === null) visible = todos;
      else visible = todos.filter(t => ids.indexOf(t.assigneeId) >= 0);
      // Adjuntar nombre del asignado y del creador
      const result = visible.map(t => {
        const u = globalDb.users.find(x => x.id === t.assigneeId);
        const c = globalDb.users.find(x => x.id === t.createdBy);
        return {
          id: t.id, assigneeId: t.assigneeId, assigneeName: u ? u.name : '—',
          createdBy: t.createdBy, createdByName: c ? c.name : '—',
          cliente: t.cliente || '', producto: t.producto || '', trabajo: t.trabajo || '',
          tipoActividad: t.tipoActividad || '',
          ubicacion: t.ubicacion || '', ventaConcretar: t.ventaConcretar || 0,
          observaciones: t.observaciones || '', createdAt: t.createdAt
        };
      });
      result.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return sendJSON(res, 200, { todos: result });
    }

    // POST /api/todos → crear tarea ToDo (jefes de equipo, solo para su gente)
    if (pathname === '/api/todos' && method === 'POST') {
      if (!puedeGestionarEquipo(me)) return sendJSON(res, 403, { error: 'No tienes permiso para asignar tareas' });
      const body = await readBody(req);
      const assigneeId = body.assigneeId;
      if (!assigneeId) return sendJSON(res, 400, { error: 'Falta el representante asignado' });
      const target = globalDb.users.find(u => u.id === assigneeId);
      if (!target) return sendJSON(res, 400, { error: 'Representante no encontrado' });
      // Un jefe de equipo asigna tareas a sus subordinados, nunca a sí mismo
      if (me.role !== 'admin' && assigneeId === me.id) return sendJSON(res, 403, { error: 'Solo puedes asignar tareas a tus subordinados' });
      // El jefe solo puede asignar a su propio equipo
      const ids = idsVisiblesPara(me);
      if (ids !== null && ids.indexOf(assigneeId) < 0) return sendJSON(res, 403, { error: 'No tienes permiso sobre ese representante' });

      const todo = {
        id: uid('todo'),
        assigneeId,
        createdBy: me.id,
        cliente: (body.cliente || '').trim().slice(0, 200),
        producto: (body.producto || '').trim().slice(0, 200),
        trabajo: (body.trabajo || '').trim().slice(0, 500),
        tipoActividad: (body.tipoActividad || '').trim().slice(0, 80),
        ubicacion: (body.ubicacion || '').trim().slice(0, 200),
        ventaConcretar: Math.max(0, Number(body.ventaConcretar) || 0),
        observaciones: (body.observaciones || '').trim().slice(0, 500),
        createdAt: Date.now()
      };
      const todosFile = path.join(DATA_DIR, 'data', 'todos.json');
      let todos = [];
      if (fs.existsSync(todosFile)) {
        try { todos = JSON.parse(fs.readFileSync(todosFile, 'utf8')); } catch (e) { todos = []; }
      }
      if (!Array.isArray(todos)) todos = [];
      todos.push(todo);
      fs.writeFileSync(todosFile, JSON.stringify(todos, null, 2));
      return sendJSON(res, 201, { todo });
    }

    // DELETE /api/todos/:id → eliminar tarea ToDo (al convertirse en actividad o al borrarla)
    const todoMatch = pathname.match(/^\/api\/todos\/([^/]+)$/);
    if (todoMatch && method === 'DELETE') {
      const todoId = todoMatch[1];
      const todosFile = path.join(DATA_DIR, 'data', 'todos.json');
      let todos = [];
      if (fs.existsSync(todosFile)) {
        try { todos = JSON.parse(fs.readFileSync(todosFile, 'utf8')); } catch (e) { todos = []; }
      }
      if (!Array.isArray(todos)) todos = [];
      const todo = todos.find(t => t.id === todoId);
      if (!todo) return sendJSON(res, 404, { error: 'ToDo no encontrado' });
      // Permisos: admin puede borrar cualquiera; supervisor solo los de su equipo; rep solo si es suyo
      if (me.role !== 'admin') {
        const ids = idsVisiblesPara(me);
        if (ids !== null && ids.indexOf(todo.assigneeId) < 0) return sendJSON(res, 403, { error: 'No tienes permiso sobre esta tarea' });
      }
      todos = todos.filter(t => t.id !== todoId);
      fs.writeFileSync(todosFile, JSON.stringify(todos, null, 2));
      return sendJSON(res, 200, { ok: true });
    }

    // ---- Fin ToDo ----

    // ---- Metas de venta (goals) ----
    // GET /api/goals?month=10&year=2026  → devuelve metas del mes para los visibles
    // GET /api/goals?month=0&year=2026   → devuelve todas las metas del año (para pestaña TOTAL)
    if (pathname === '/api/goals' && method === 'GET') {
      const rawMonth = url.searchParams.get('month');
      const month = rawMonth !== null ? parseInt(rawMonth) : (new Date().getMonth() + 1);
      const year = parseInt(url.searchParams.get('year')) || new Date().getFullYear();
      const ids = idsVisiblesPara(me);
      let goals;
      if (month === 0) {
        // Traer todas las metas del año
        goals = globalDb.goals.filter(g => g.year === year);
      } else {
        goals = globalDb.goals.filter(g => g.month === month && g.year === year);
      }
      if (ids !== null) goals = goals.filter(g => ids.indexOf(g.userId) >= 0);
      // Adjuntar nombre del usuario
      const result = goals.map(g => {
        const u = globalDb.users.find(x => x.id === g.userId);
        return { id: g.id, userId: g.userId, userName: u ? u.name : '—', month: g.month, year: g.year,
          amount: g.amount, updatedAt: g.updatedAt };
      });
      return sendJSON(res, 200, { goals: result, month, year });
    }

    // POST /api/goals → crear o actualizar meta (upsert)
    if (pathname === '/api/goals' && method === 'POST') {
      if (!puedeGestionarEquipo(me)) return sendJSON(res, 403, { error: 'No tienes permiso para asignar metas' });
      const body = await readBody(req);
      const userId = body.userId;
      const month = parseInt(body.month) || (new Date().getMonth() + 1);
      const year = parseInt(body.year) || new Date().getFullYear();
      const amount = Math.max(0, Number(body.amount) || 0);

      if (!userId) return sendJSON(res, 400, { error: 'Falta el vendedor' });
      const target = globalDb.users.find(u => u.id === userId);
      if (!target) return sendJSON(res, 400, { error: 'Vendedor no encontrado' });
      // Nadie (salvo el admin) se fija su propia meta: solo se asignan a subordinados
      if (me.role !== 'admin' && userId === me.id) return sendJSON(res, 403, { error: 'Solo puedes asignar metas a tus subordinados' });
      // El jefe solo puede setear metas para su propio equipo
      const ids = idsVisiblesPara(me);
      if (ids !== null && ids.indexOf(userId) < 0) return sendJSON(res, 403, { error: 'No tienes permiso sobre ese vendedor' });

      // Upsert: buscar si ya existe una meta para ese user/mes/año
      let goal = globalDb.goals.find(g => g.userId === userId && g.month === month && g.year === year);
      if (goal) {
        goal.amount = amount;
        goal.updatedAt = Date.now();
      } else {
        goal = { id: uid('g'), userId, month, year, amount,
          createdAt: Date.now(), updatedAt: Date.now() };
        globalDb.goals.push(goal);
      }
      saveSoon();
      return sendJSON(res, 200, { goal });
    }

    // ---- Fin metas ----

    // ================= Plan del mes =================
    if (pathname === '/api/plan-config' && method === 'GET') {
      return sendJSON(res, 200, Object.assign(configPlanValores(), { puedeEditar: esJefeIncentivos(me) }));
    }
    if (pathname === '/api/plan-config' && method === 'PUT') {
      if (!esJefeIncentivos(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede editar los parámetros' });
      const body = await readBody(req);
      const acts = (Array.isArray(body.actividadesKey) ? body.actividadesKey : [])
        .map(a => texto(a, 120)).filter(Boolean);
      if (acts.length < 1 || acts.length > 60) return sendJSON(res, 400, { error: 'Debe haber entre 1 y 60 actividades KEY' });
      const destacados = (Array.isArray(body.clientesDestacados) ? body.clientesDestacados : [])
        .map(c => texto(c, 200)).filter(Boolean).slice(0, 500);
      // Lista corta opcional: vacía significa "todos los Key Products activos".
      const productosKey = (Array.isArray(body.productosKey) ? body.productosKey : [])
        .map(id => texto(id, 60))
        .filter(id => catalogoProductos.some(p => p.id === id && p.esDiferenciado && p.activo !== false));
      planConfig.actividadesKey = acts.filter((a, i) => acts.indexOf(a) === i);
      planConfig.clientesDestacados = destacados.filter((c, i) => destacados.indexOf(c) === i);
      planConfig.productosKey = productosKey.filter((id, i) => productosKey.indexOf(id) === i);
      planConfig.updatedAt = Date.now();
      planConfig.updatedBy = me.id;
      savePlanConfig();
      return sendJSON(res, 200, Object.assign(configPlanValores(), { puedeEditar: true }));
    }

    if (pathname === '/api/plan-mes' && method === 'GET') {
      const mes = parseInt(url.searchParams.get('mes')) || (new Date().getMonth() + 1);
      const anio = parseInt(url.searchParams.get('anio')) || new Date().getFullYear();
      let planes = planesMes.filter(p => p.mes === mes && p.anio === anio).filter(p => planVisible(me, p));
      const ownerFilter = url.searchParams.get('ownerId');
      if (ownerFilter) {
        const ids = idsVisiblesPara(me);
        if (me.role !== 'admin' && (ids === null ? ownerFilter !== me.id : ids.indexOf(ownerFilter) < 0)) {
          return sendJSON(res, 403, { error: 'No tienes permiso sobre ese representante' });
        }
        planes = planes.filter(p => p.ownerId === ownerFilter);
      }
      planes = planes.map(p => {
        const u = globalDb.users.find(x => x.id === p.ownerId);
        return Object.assign({}, p, { ownerName: u ? u.name : '—', resumen: resumenPlan(p) });
      });
      return sendJSON(res, 200, {
        planes, mes, anio,
        puedeEditar: me.role !== 'coordinador',
        config: configPlanValores(),
        apoyosDisponibles: apoyosPlanDisponibles()
      });
    }

    if (pathname === '/api/plan-mes' && method === 'POST') {
      const body = await readBody(req);
      const mes = parseInt(body.mes) || (new Date().getMonth() + 1);
      const anio = parseInt(body.anio) || new Date().getFullYear();
      if (mes < 1 || mes > 12) return sendJSON(res, 400, { error: 'Mes inválido' });
      const ownerId = (body.ownerId && body.ownerId !== me.id) ? body.ownerId : me.id;
      const target = globalDb.users.find(u => u.id === ownerId);
      if (!target) return sendJSON(res, 400, { error: 'Representante no encontrado' });
      if (!puedeEditarPlanPara(me, ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso para editar este plan' });
      const anterior = planPara(ownerId, mes, anio);
      const plan = normalizarPlan(body, ownerId, mes, anio, anterior);
      if (plan.clientes.some(c => c.excedido)) {
        return sendJSON(res, 400, { error: 'La suma de productos Key no puede superar el objetivo del cliente' });
      }
      if (anterior) planesMes[planesMes.indexOf(anterior)] = plan;
      else planesMes.push(plan);
      savePlanesMes();
      return sendJSON(res, 200, { plan, resumen: resumenPlan(plan) });
    }

    // Las fichas nuevas conviven con el formato histórico sin reescribirlo.
    if (pathname === '/api/plan-mes/pares-key' && method === 'POST') {
      const body = await readBody(req);
      const mes = Number(body.mes), anio = Number(body.anio);
      if (!Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(anio) || anio < 2000 || anio > 9999) {
        return sendJSON(res, 400, { error: 'Periodo inválido' });
      }
      const ownerId = texto(body.ownerId, 60) || me.id;
      if (!puedeEditarPlanPara(me, ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso para editar este plan' });
      if (!globalDb.users.some(u => u.id === ownerId && ROLES_VENDEDOR.includes(u.role))) {
        return sendJSON(res, 400, { error: 'Elige un representante' });
      }
      const producto = productoPorId(texto(body.productoId, 60));
      if (!productoKeyHabilitado(producto)) return sendJSON(res, 400, { error: 'Elige un Key Product habilitado' });
      const buscado = normalizarCliente(texto(body.cliente, 200));
      const cliente = buscado && clientesDelCatalogo().find(c => normalizarCliente(c) === buscado);
      if (!cliente) return sendJSON(res, 400, { error: 'Selecciona un cliente del listado maestro' });
      const anterior = planPara(ownerId, mes, anio);
      const plan = anterior || normalizarPlan({}, ownerId, mes, anio, null);
      const pares = plan.paresKey || [];
      if (pares.some(p => p.productoId === producto.id && normalizarCliente(p.cliente) === buscado)) {
        return sendJSON(res, 409, { error: 'Ese producto ya tiene un plan con ese cliente en este mes' });
      }
      const par = { id: uidPlan('key'), productoId: producto.id, producto: producto.nombre, cliente,
        ventaPlanificada: 0, comentarioSupervisor: '' };
      const nuevo = Object.assign({}, plan, { paresKey: pares.concat(par), updatedAt: Date.now() });
      if (!persistirPlan(nuevo, anterior)) return sendJSON(res, 500, { error: 'No se pudo guardar la ficha' });
      return sendJSON(res, 201, { plan: nuevo, par });
    }

    const planParMatch = pathname.match(/^\/api\/plan-mes\/([^/]+)\/pares-key\/([^/]+)$/);
    if (planParMatch && method === 'PATCH') {
      const body = await readBody(req);
      const plan = planesMes.find(p => p.id === planParMatch[1]);
      if (!plan) return sendJSON(res, 404, { error: 'Plan no encontrado' });
      if (!puedeEditarPlanPara(me, plan.ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso sobre este plan' });
      const anterior = (plan.paresKey || []).find(p => p.id === planParMatch[2]);
      if (!anterior) return sendJSON(res, 404, { error: 'Ficha no encontrada' });
      const par = Object.assign({}, anterior);
      if (body.ventaPlanificada !== undefined) {
        if (typeof body.ventaPlanificada !== 'number' || !Number.isFinite(body.ventaPlanificada) ||
            body.ventaPlanificada < 0 || body.ventaPlanificada >= 1e12) {
          return sendJSON(res, 400, { error: 'Ingresa una venta planificada válida en US$' });
        }
        par.ventaPlanificada = Number(body.ventaPlanificada.toFixed(2));
      }
      if (body.comentarioSupervisor !== undefined) {
        if (!esJefeIncentivos(me)) return sendJSON(res, 403, { error: 'Solo el supervisor o administrador puede editar este comentario' });
        par.comentarioSupervisor = texto(body.comentarioSupervisor, 1000);
      }
      const nuevo = Object.assign({}, plan, { paresKey: plan.paresKey.map(p => p === anterior ? par : p), updatedAt: Date.now() });
      if (!persistirPlan(nuevo, plan)) return sendJSON(res, 500, { error: 'No se pudo guardar la ficha' });
      return sendJSON(res, 200, { plan: nuevo, par });
    }
    if (planParMatch && method === 'DELETE') {
      const plan = planesMes.find(p => p.id === planParMatch[1]);
      if (!plan) return sendJSON(res, 404, { error: 'Plan no encontrado' });
      if (!puedeEditarPlanPara(me, plan.ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso sobre este plan' });
      const par = (plan.paresKey || []).find(p => p.id === planParMatch[2]);
      if (!par) return sendJSON(res, 404, { error: 'Ficha no encontrada' });

      const actividades = [], idsFilas = new Set();
      for (const act of plan.actividades || []) {
        if (act.parId === par.id) {
          idsFilasActividadPlan(act).forEach(id => idsFilas.add(id));
        } else actividades.push(act);
      }
      // No retirar filas que sigan vinculadas a otra actividad del mismo plan.
      for (const act of actividades) idsFilasActividadPlan(act).forEach(id => idsFilas.delete(id));
      const moduleData = idsFilas.size ? loadModuleData('ventas') : null;
      const filas = (moduleData && moduleData.rows) || [];
      const quedan = filas.filter(r => !(idsFilas.has(r.id) && r.origenPlan === plan.id));
      const filasEliminadas = filas.length - quedan.length;
      if (filasEliminadas && !saveModuleData('ventas', Object.assign({}, moduleData, { rows: quedan }))) {
        return sendJSON(res, 500, { error: 'No se pudieron retirar las actividades del calendario' });
      }
      const nuevo = Object.assign({}, plan, {
        paresKey: plan.paresKey.filter(p => p.id !== par.id), actividades, updatedAt: Date.now()
      });
      if (!persistirPlan(nuevo, plan)) {
        if (filasEliminadas && !saveModuleData('ventas', moduleData)) {
          console.error('No se pudieron restablecer las filas de la ficha', par.id);
          return sendJSON(res, 500, { error: 'No se pudo completar la eliminación ni restaurar el calendario. Avisa al administrador.' });
        }
        return sendJSON(res, 500, { error: 'No se pudo eliminar el plan Sell-out' });
      }
      return sendJSON(res, 200, { ok: true, plan: nuevo, filasEliminadas });
    }

    // Actividades del plan: se crean como filas reales de Ventas con etiqueta.
    const planActividadMatch = pathname.match(/^\/api\/plan-mes\/([^/]+)\/actividades$/);
    if (planActividadMatch && method === 'POST') {
      const body = await readBody(req);
      const plan = planesMes.find(p => p.id === planActividadMatch[1]);
      if (!plan) return sendJSON(res, 404, { error: 'Plan no encontrado' });
      if (!puedeEditarPlanPara(me, plan.ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso sobre este plan' });
      const par = (plan.paresKey || []).find(p => p.id === body.parId);
      if (body.parId !== undefined && !par) return sendJSON(res, 404, { error: 'Ficha no encontrada' });
      const categoria = par || body.categoria === 'key' ? 'key' : 'sellout';
      const idsApoyo = body.apoyoIds === undefined ? [] : body.apoyoIds;
      if (!Array.isArray(idsApoyo) || idsApoyo.length > 3 || idsApoyo.some(id => typeof id !== 'string') ||
          idsApoyo.some((id, i) => idsApoyo.indexOf(id) !== i)) {
        return sendJSON(res, 400, { error: 'La selección de apoyo no es válida' });
      }
      const disponibles = apoyosPlanDisponibles();
      if (idsApoyo.some(id => !disponibles.some(apoyo => apoyo.id === id))) {
        return sendJSON(res, 400, { error: 'Uno de los destinatarios de apoyo no está disponible' });
      }
      const apoyosSolicitados = disponibles.filter(apoyo => idsApoyo.includes(apoyo.id) && apoyo.id !== plan.ownerId);
      if (apoyosSolicitados.length !== idsApoyo.length) {
        return sendJSON(res, 400, { error: 'No puedes solicitarte apoyo a ti mismo' });
      }
      const fecha = texto(body.fecha, 20);
      const prefijo = plan.anio + '-' + String(plan.mes).padStart(2, '0') + '-';
      const dia = Number(fecha.slice(8));
      if (!fechaValida(fecha) || fecha.slice(0, 8) !== prefijo || dia < 1 || dia > new Date(Date.UTC(plan.anio, plan.mes, 0)).getUTCDate()) {
        return sendJSON(res, 400, { error: 'La fecha debe estar dentro del mes del plan' });
      }
      const cliente = par ? par.cliente : texto(body.cliente, 200);
      if (!cliente) return sendJSON(res, 400, { error: 'Falta el cliente' });
      const tipo = texto(body.tipo, 120);
      const schema = loadModuleSchema('ventas');
      const campo = schema && schema.schema && schema.schema.fields.find(f => f.name === 'tipoActividad');
      // Los tipos KEY se configuran en el Gestor, no en el catálogo general de
      // Tipo de Actividad; los Sell-out sí salen de ese catálogo.
      const permitidos = categoria === 'key'
        ? (Array.isArray(planConfig.actividadesKey) && planConfig.actividadesKey.length
          ? planConfig.actividadesKey : ACTIVIDADES_KEY_DEFAULT)
        : (campo && Array.isArray(campo.options) ? campo.options : ESTADOS);
      if (permitidos.indexOf(tipo) < 0) {
        return sendJSON(res, 400, { error: categoria === 'key'
          ? 'Ese tipo de actividad KEY no está configurado' : 'Ese tipo de actividad no existe' });
      }
      const producto = par ? { id: par.productoId, nombre: par.producto } : productoPorId(texto(body.productoId, 60));
      if (!producto) return sendJSON(res, 400, { error: 'Elige un producto del catálogo' });
      if (categoria === 'sellout' && producto.esDiferenciado) {
        return sendJSON(res, 400, { error: 'Sell-out genéricos solo admite productos genéricos' });
      }
      if (!par && categoria === 'key') {
        const keys = (Array.isArray(plan.keyProductos) ? plan.keyProductos : []).map(k => k && k.productoId);
        if (keys.indexOf(producto.id) < 0) {
          return sendJSON(res, 400, { error: 'El producto KEY debe ser uno de los elegidos para este mes' });
        }
      }
      const descripcion = texto(body.descripcion, 500);
      if (par && !descripcion) return sendJSON(res, 400, { error: 'Describe la actividad' });
      const trabajo = descripcion || tipo;
      // El monto de una ficha es mensual; no se replica en cada fila del calendario.
      const monto = par ? 0 : numPlan(body.monto);
      const actividadId = uidPlan('act');
      const rowBody = {
        dia: fecha, ubicacion: 'Plan del mes', cliente, tipoActividad: tipo,
        producto: producto.nombre, trabajo, estado: 'En curso',
        ventaConcretar: monto, ownerId: plan.ownerId,
        origenPlan: plan.id, planCategoria: categoria, planTipo: tipo
      };
      const clean = cleanRowInput(rowBody, schema, plan.ownerId, false);
      // cleanRowInput solo conoce el catálogo general; preserva el tipo KEY
      // configurado aunque no figure en las opciones del formulario normal.
      if (categoria === 'key') clean.tipoActividad = tipo;
      const row = Object.assign({ id: uid('r'), createdAt: Date.now(), updatedAt: Date.now() }, clean, {
        origenPlanActividad: actividadId
      });
      const solicitante = globalDb.users.find(u => u.id === plan.ownerId);
      const prefijoApoyo = 'Apoyo solicitado por ' + (solicitante ? solicitante.name : 'representante') + ': ';
      const filasApoyo = apoyosSolicitados.map(apoyo => {
        const apoyoRow = Object.assign({}, row, {
          id: uid('r'), ownerId: apoyo.id,
          ubicacion: 'Plan del mes · apoyo solicitado',
          trabajo: (prefijoApoyo + trabajo).slice(0, 500),
          ventaConcretar: 0, createdAt: Date.now(), updatedAt: Date.now(),
          planEsApoyo: true, planSolicitanteId: plan.ownerId
        });
        return { apoyo, row: apoyoRow };
      });
      const moduleData = loadModuleData('ventas');
      moduleData.rows = moduleData.rows || [];
      const actividad = {
        id: actividadId, rowId: row.id, categoria, tipo, cliente,
        productoId: producto.id, producto: producto.nombre,
        fecha, descripcion: trabajo, monto, createdAt: Date.now(),
        apoyos: filasApoyo.map(item => ({ ownerId: item.apoyo.id, nombre: item.apoyo.nombre, rowId: item.row.id }))
      };
      if (par) actividad.parId = par.id;
      const nuevo = Object.assign({}, plan, { actividades: (plan.actividades || []).concat(actividad), updatedAt: Date.now() });
      const nuevasFilas = moduleData.rows.concat([row].concat(filasApoyo.map(item => item.row)));
      if (!saveModuleData('ventas', Object.assign({}, moduleData, { rows: nuevasFilas }))) {
        return sendJSON(res, 500, { error: 'No se pudo guardar la actividad en el calendario' });
      }
      if (!persistirPlan(nuevo, plan)) {
        saveModuleData('ventas', moduleData);
        return sendJSON(res, 500, { error: 'No se pudo guardar la actividad en el plan' });
      }
      return sendJSON(res, 201, { actividad, row, apoyos: filasApoyo.map(item => item.row), plan: nuevo });
    }

    const planActividadDeleteMatch = pathname.match(/^\/api\/plan-mes\/([^/]+)\/actividades\/([^/]+)$/);
    if (planActividadDeleteMatch && method === 'DELETE') {
      const plan = planesMes.find(p => p.id === planActividadDeleteMatch[1]);
      if (!plan) return sendJSON(res, 404, { error: 'Plan no encontrado' });
      if (!puedeEditarPlanPara(me, plan.ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso sobre este plan' });
      const actId = planActividadDeleteMatch[2];
      const act = (plan.actividades || []).find(a => a.id === actId || a.rowId === actId);
      if (!act) return sendJSON(res, 404, { error: 'Actividad no encontrada' });
      const moduleData = loadModuleData('ventas');
      const filas = moduleData.rows || [];
      const idsFilas = new Set(idsFilasActividadPlan(act));
      const quedan = filas.filter(r => !(idsFilas.has(r.id) && r.origenPlan === plan.id));
      const cambia = quedan.length !== filas.length;
      if (cambia && !saveModuleData('ventas', Object.assign({}, moduleData, { rows: quedan }))) {
        return sendJSON(res, 500, { error: 'No se pudo retirar la actividad del calendario' });
      }
      const nuevo = Object.assign({}, plan, { actividades: plan.actividades.filter(a => a !== act), updatedAt: Date.now() });
      if (!persistirPlan(nuevo, plan)) {
        if (cambia) saveModuleData('ventas', moduleData);
        return sendJSON(res, 500, { error: 'No se pudo retirar la actividad del plan' });
      }
      return sendJSON(res, 200, { ok: true, actividad: act, plan: nuevo });
    }

    const planDeleteMatch = pathname.match(/^\/api\/plan-mes\/([^/]+)$/);
    if (planDeleteMatch && method === 'DELETE') {
      const plan = planesMes.find(p => p.id === planDeleteMatch[1]);
      if (!plan) return sendJSON(res, 404, { error: 'Plan no encontrado' });
      if (!puedeEditarPlanPara(me, plan.ownerId)) return sendJSON(res, 403, { error: 'No tienes permiso sobre este plan' });
      planesMes = planesMes.filter(p => p !== plan);
      savePlanesMes();
      const moduleData = loadModuleData('ventas');
      const antes = (moduleData.rows || []).length;
      moduleData.rows = (moduleData.rows || []).filter(r => r.origenPlan !== plan.id);
      if (moduleData.rows.length !== antes) saveModuleData('ventas', moduleData);
      return sendJSON(res, 200, { ok: true });
    }
    // ================= Fin Plan del mes =================

    // Catálogo maestro de productos. La edición es solo de supervisor/admin;
    // los representantes solo consultan los activos.
    if (pathname === '/api/productos' && method === 'GET') {
      const incluirInactivos = esEditorCatalogo(me) && url.searchParams.get('incluirInactivos') === '1';
      const lista = catalogoProductos.filter(p => incluirInactivos || p.activo !== false).slice();
      lista.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
      return sendJSON(res, 200, {
        productos: lista, puedeEditar: esEditorCatalogo(me),
        total: lista.length, diferenciados: lista.filter(p => p.esDiferenciado).length
      });
    }
    if (pathname === '/api/productos' && method === 'POST') {
      if (!esEditorCatalogo(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede editar el catálogo' });
      const body = await readBody(req);
      const nombre = texto(body.nombre, 120);
      if (!nombre) return sendJSON(res, 400, { error: 'El nombre del producto es obligatorio' });
      if (productoPorNombre(nombre)) return sendJSON(res, 400, { error: 'Ese producto ya está en el catálogo' });
      const p = {
        id: uidPlan('p'), nombre, esDiferenciado: !!body.esDiferenciado,
        activo: body.activo !== false, updatedAt: Date.now(), updatedBy: me.id
      };
      catalogoProductos.push(p);
      saveProductos();
      return sendJSON(res, 201, { producto: p });
    }
    const productoMatch = pathname.match(/^\/api\/productos\/([^/]+)$/);
    if (productoMatch && method === 'PUT') {
      if (!esEditorCatalogo(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede editar el catálogo' });
      const p = productoPorId(productoMatch[1]);
      if (!p) return sendJSON(res, 404, { error: 'Producto no encontrado' });
      const body = await readBody(req);
      if (body.nombre !== undefined) {
        const nombre = texto(body.nombre, 120);
        if (!nombre) return sendJSON(res, 400, { error: 'El nombre no puede quedar vacío' });
        const otro = productoPorNombre(nombre);
        if (otro && otro.id !== p.id) return sendJSON(res, 400, { error: 'Ya existe otro producto con ese nombre' });
        p.nombre = nombre;
      }
      if (body.esDiferenciado !== undefined) p.esDiferenciado = !!body.esDiferenciado;
      if (body.activo !== undefined) p.activo = !!body.activo;
      p.updatedAt = Date.now(); p.updatedBy = me.id;
      saveProductos();
      return sendJSON(res, 200, { producto: p });
    }

    // ================= Incentivos (campañas + ventas) =================
    // Visibilidad: supervisor/admin ven todo; el COORDINADOR ve TODAS las
    // campañas y ventas (consolida resultados de todos los representantes,
    // aunque no tenga gente asignada como responsable); el representante solo
    // las suyas y el promotor las suyas + las que le generan incentivo.
    if (pathname === '/api/campanas' && method === 'GET') {
      if (!puedeVerIncentivos(me)) return sendJSON(res, 403, { error: 'Sin acceso a incentivos' });
      const ids = idsVisiblesPara(me);
      let lista = campanas.slice();
      // El coordinador NO se filtra por equipo: ve el avance de TODOS.
      if (ids !== null && me.role !== 'coordinador') {
        lista = lista.filter(c => c.createdBy === me.id ||
          (Array.isArray(c.participantes) && c.participantes.some(p =>
            p.vendedorId === me.id || p.promotorId === me.id || ids.indexOf(p.vendedorId) >= 0)));
      }
      lista.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      return sendJSON(res, 200, { campanas: lista, puedeConfigurar: esJefeIncentivos(me) });
    }

    if (pathname === '/api/campanas' && method === 'POST') {
      if (!esJefeIncentivos(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede crear campañas' });
      const body = await readBody(req);
      const nombre = texto(body.nombre, 120);
      const fechaInicio = texto(body.fechaInicio, 10), fechaFin = texto(body.fechaFin, 10);
      if (!nombre || !fechaValida(fechaInicio) || !fechaValida(fechaFin) || fechaFin < fechaInicio) {
        return sendJSON(res, 400, { error: 'Nombre y rango de fechas válidos son obligatorios' });
      }
      const tipoBono = normalizarTipoBono(body.tipoBono);
      if (!tipoBono) return sendJSON(res, 400, { error: 'Selecciona un tipo de bono válido' });
      const productosNormalizados = normalizarProductosCampana(body.productos, null);
      if (productosNormalizados.error) return sendJSON(res, 400, { error: productosNormalizados.error });
      const productos = productosNormalizados.productos;
      const vistos = new Set();
      const participantes = (Array.isArray(body.participantes) ? body.participantes : []).map(p => {
        const vendedorId = texto(p && p.vendedorId, 60);
        const promotorId = texto(p && p.promotorId, 60);
        if (!vendedorId || vistos.has(vendedorId)) return null;
        const vendedor = globalDb.users.find(u => u.id === vendedorId);
        const promotor = promotorId ? globalDb.users.find(u => u.id === promotorId) : null;
        if (!vendedor || ROLES_VENDEDOR.indexOf(vendedor.role) < 0) return null;
        if (promotorId && (!promotor || promotor.role !== 'promotor')) return null;
        vistos.add(vendedorId);
        const reparto = repartoParticipante(p.pctVendedor, !!promotor);
        return { vendedorId, vendedorNombre: vendedor.name, promotorId: promotor ? promotor.id : '',
          promotorNombre: promotor ? promotor.name : '', pctVendedor: reparto.pctVendedor, pctPromotor: reparto.pctPromotor };
      }).filter(Boolean).slice(0, 200);
      if (!participantes.length) return sendJSON(res, 400, { error: 'Agrega al menos un representante participante' });
      const idsCfg = idsVisiblesPara(me);
      if (idsCfg !== null && participantes.some(p => idsCfg.indexOf(p.vendedorId) < 0)) {
        return sendJSON(res, 403, { error: 'Solo puedes incluir representantes de tu equipo' });
      }
      const camp = {
        id: uidInc('c'), nombre, tipoBono, fechaInicio, fechaFin,
        condiciones: texto(body.condiciones, 2000),
        productos, participantes,
        activa: body.activa !== false,
        createdBy: me.id, createdAt: Date.now(), updatedAt: Date.now()
      };
      campanas.push(camp);
      saveCampanas();
      return sendJSON(res, 201, { campana: camp, puedeConfigurar: true });
    }

    const campMatch = pathname.match(/^\/api\/campanas\/([^/]+)$/);
    if (campMatch && (method === 'PUT' || method === 'DELETE')) {
      if (!esJefeIncentivos(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede modificar campañas' });
      const camp = campanas.find(c => c.id === campMatch[1]);
      if (!camp) return sendJSON(res, 404, { error: 'Campaña no encontrada' });
      if (method === 'DELETE') {
        const hijas = incentivos.filter(i => i.campanaId === camp.id);
        if (hijas.length) {
          // Borrar campaña con ventas (incluso pagadas) exige confirmación
          // explícita y borra TODAS sus ventas en cascada. Sin ella, nada se toca.
          const body = await readBody(req);
          if (body.confirmar !== 'BORRAR') {
            return sendJSON(res, 400, { error: 'La campaña tiene ' + hijas.length + ' ventas. Envía confirmar: "BORRAR" para eliminarlas también.' });
          }
          incentivos = incentivos.filter(i => i.campanaId !== camp.id);
          saveIncentivos();
        }
        campanas = campanas.filter(c => c.id !== camp.id);
        saveCampanas();
        return sendJSON(res, 200, { ok: true, ventasBorradas: hijas.length });
      }
      const body = await readBody(req);
      let productosNormalizados = null;
      if (Array.isArray(body.productos)) {
        productosNormalizados = normalizarProductosCampana(body.productos, camp);
        if (productosNormalizados.error) return sendJSON(res, 400, { error: productosNormalizados.error });
      }
      if (body.nombre !== undefined) camp.nombre = texto(body.nombre, 120) || camp.nombre;
      if (body.tipoBono !== undefined) {
        const tipoBono = normalizarTipoBono(body.tipoBono);
        if (!tipoBono) return sendJSON(res, 400, { error: 'Selecciona un tipo de bono válido' });
        camp.tipoBono = tipoBono;
      }
      if (body.condiciones !== undefined) camp.condiciones = texto(body.condiciones, 2000);
      if (body.fechaInicio !== undefined && fechaValida(body.fechaInicio)) camp.fechaInicio = body.fechaInicio;
      if (body.fechaFin !== undefined && fechaValida(body.fechaFin)) camp.fechaFin = body.fechaFin;
      if (camp.fechaFin < camp.fechaInicio) return sendJSON(res, 400, { error: 'La fecha de fin debe ser posterior al inicio' });
      if (body.activa !== undefined) camp.activa = !!body.activa;
      if (productosNormalizados) camp.productos = productosNormalizados.productos;
      if (Array.isArray(body.participantes)) {
        camp.participantes = body.participantes.map(p => {
          const vendedorId = texto(p && p.vendedorId, 60);
          const u = globalDb.users.find(x => x.id === vendedorId);
          const prom = globalDb.users.find(x => x.id === texto(p && p.promotorId, 60));
          if (!u || ROLES_VENDEDOR.indexOf(u.role) < 0) return null;
          const promotorValido = prom && prom.role === 'promotor' ? prom : null;
          const reparto = repartoParticipante(p.pctVendedor, !!promotorValido);
          return { vendedorId, vendedorNombre: u.name, promotorId: promotorValido ? promotorValido.id : '',
            promotorNombre: promotorValido ? promotorValido.name : '',
            pctVendedor: reparto.pctVendedor, pctPromotor: reparto.pctPromotor };
        }).filter(Boolean).slice(0, 200);
        if (!camp.participantes.length) return sendJSON(res, 400, { error: 'Debe quedar al menos un participante' });
      }
      camp.updatedAt = Date.now();
      saveCampanas();
      // Un cambio de reparto se aplica a las ventas aún no liquidadas.
      const recalculadas = recalcularVentasCampana(camp.id);
      return sendJSON(res, 200, { campana: camp, recalculadas: recalculadas });
    }

    if (pathname === '/api/incentivos' && method === 'GET') {
      if (!puedeVerIncentivos(me)) return sendJSON(res, 403, { error: 'Sin acceso a incentivos' });
      const campanaId = texto(url.searchParams.get('campanaId'), 60);
      const ids = idsVisiblesPara(me);
      let lista = incentivos.slice();
      // El representante (retail/KAM) SOLO ve sus propias ventas, aunque tenga
      // gente a cargo: incentivos no usa el alcance de equipo de idsVisiblesPara.
      // El promotor ve las suyas + las que le generan incentivo (fue asignado
      // por el supervisor a ese vendedor). El coordinador ve TODAS para
      // consolidar y presentar resultados; supervisor/admin ven su alcance.
      if (me.role === 'retail' || me.role === 'kam') {
        lista = lista.filter(i => i.ownerId === me.id);
      } else if (me.role === 'promotor') {
        lista = lista.filter(i => i.ownerId === me.id || i.promotorId === me.id);
      } else if (ids !== null && me.role !== 'coordinador') {
        lista = lista.filter(i => ids.indexOf(i.ownerId) >= 0 || ids.indexOf(i.promotorId) >= 0);
      }
      if (campanaId) lista = lista.filter(i => i.campanaId === campanaId);
      lista.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')) || (b.createdAt || 0) - (a.createdAt || 0));
      const ventasConSupervisor = lista.map(venta => {
        const vendedor = globalDb.users.find(u => u.id === venta.ownerId);
        const supervisorIds = vendedor
          ? (Array.isArray(vendedor.supervisorIds) ? vendedor.supervisorIds : (vendedor.supervisorId ? [vendedor.supervisorId] : []))
          : [];
        const supervisores = supervisorIds.map(id => globalDb.users.find(u => u.id === id))
          .filter(u => u && u.role === 'supervisor');
        let supervisorNombre = Array.from(new Set(supervisores.map(u => u.name).filter(Boolean))).join(' / ');
        if (!supervisorNombre) {
          const campana = campanas.find(c => c.id === venta.campanaId);
          const creador = campana && globalDb.users.find(u => u.id === campana.createdBy);
          if (creador && creador.role === 'supervisor') supervisorNombre = creador.name || '';
        }
        return Object.assign({}, venta, { supervisorNombre });
      });
      return sendJSON(res, 200, {
        ventas: ventasConSupervisor,
        puedeAprobar: esJefeIncentivos(me),
        puedeExportar: esJefeIncentivos(me) || me.role === 'coordinador'
      });
    }

    // Recalcular ventas no pagadas de una campaña con el reparto vigente.
    if (pathname === '/api/incentivos/recalcular' && method === 'POST') {
      if (!esJefeIncentivos(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede recalcular' });
      const body = await readBody(req);
      const campanaId = texto(body.campanaId, 60);
      const n = recalcularVentasCampana(campanaId);
      if (n < 0) return sendJSON(res, 404, { error: 'Campaña no encontrada' });
      return sendJSON(res, 200, { recalculadas: n });
    }

    if (pathname === '/api/incentivos' && method === 'POST') {
      if (ROLES_VENDEDOR.indexOf(me.role) < 0 && !esJefeIncentivos(me)) {
        return sendJSON(res, 403, { error: 'Solo los representantes pueden cargar ventas' });
      }
      const body = await readBody(req);
      const camp = campanas.find(c => c.id === texto(body.campanaId, 60));
      if (!camp) return sendJSON(res, 400, { error: 'Campaña no encontrada' });
      if (!camp.activa) return sendJSON(res, 400, { error: 'La campaña está cerrada' });
      const ownerId = esJefeIncentivos(me) && body.ownerId ? texto(body.ownerId, 60) : me.id;
      const part = participanteDe(camp, ownerId);
      if (!part) return sendJSON(res, 400, { error: 'Ese representante no participa en la campaña' });
      if (!esJefeIncentivos(me) && ownerId !== me.id) return sendJSON(res, 403, { error: 'Solo puedes cargar tus propias ventas' });
      const idsOwner = idsVisiblesPara(me);
      if (idsOwner !== null && idsOwner.indexOf(ownerId) < 0) {
        return sendJSON(res, 403, { error: 'No tienes permiso sobre ese representante' });
      }
      const fecha = texto(body.fecha, 10);
      if (!fechaValida(fecha) || fecha < camp.fechaInicio || fecha > camp.fechaFin) {
        return sendJSON(res, 400, { error: 'La fecha debe estar dentro del rango de la campaña (' + camp.fechaInicio + ' a ' + camp.fechaFin + ')' });
      }
      const producto = texto(body.producto, 120);
      const prod = productoDe(camp, producto);
      if (!prod) return sendJSON(res, 400, { error: 'Producto no válido para esta campaña' });
      const cliente = texto(body.cliente, 200);
      if (!cliente) return sendJSON(res, 400, { error: 'El cliente es obligatorio' });
      const numeroFactura = String(body.numeroFactura == null ? '' : body.numeroFactura).trim();
      if (!numeroFactura) return sendJSON(res, 400, { error: 'El número de factura es obligatorio' });
      if (numeroFactura.length > 80) return sendJSON(res, 400, { error: 'El número de factura no puede superar 80 caracteres' });
      const cantidad = numero(body.cantidad);
      if (cantidad <= 0) return sendJSON(res, 400, { error: 'La cantidad debe ser mayor a cero' });
      const facturado = numero(body.precioFacturado);
      const calc = calcularIncentivo(prod.precioBase, facturado, cantidad, part.pctVendedor, part.pctPromotor);
      const venta = {
        id: uidInc('i'), campanaId: camp.id, campanaNombre: camp.nombre,
        ownerId, ownerNombre: part.vendedorNombre,
        promotorId: part.promotorId || '', promotorNombre: part.promotorNombre || '',
        cliente, numeroFactura, fecha, producto: prod.nombre, unidad: prod.unidad, cantidad,
        precioBase: prod.precioBase, precioFacturado: facturado,
        utilidad: calc.utilidad, incentivoVendedor: calc.incentivoVendedor, incentivoPromotor: calc.incentivoPromotor,
        pctVendedor: calc.pctVendedor, pctPromotor: calc.pctPromotor,
        estado: 'Pendiente', pagado: false, fechaPago: '',
        pagadoVendedor: false, fechaPagoVendedor: '',
        pagadoPromotor: false, fechaPagoPromotor: '',
        observaciones: texto(body.observaciones, 500),
        createdBy: me.id, createdAt: Date.now(), updatedAt: Date.now()
      };
      incentivos.push(venta);
      saveIncentivos();
      return sendJSON(res, 201, { venta });
    }

    const incMatch = pathname.match(/^\/api\/incentivos\/([^/]+)\/(aprobar|rechazar)$/);
    if (incMatch && method === 'PUT') {
      if (!esJefeIncentivos(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede aprobar ventas' });
      const venta = incentivos.find(i => i.id === incMatch[1]);
      if (!venta) return sendJSON(res, 404, { error: 'Venta no encontrada' });
      if (venta.pagado || venta.pagadoVendedor || venta.pagadoPromotor) {
        return sendJSON(res, 400, { error: 'No se puede cambiar una venta con pagos registrados' });
      }
      const body = await readBody(req);
      const esRechazo = incMatch[2] === 'rechazar';
      const motivo = texto(body && body.motivo, 500);
      if (esRechazo && !motivo) return sendJSON(res, 400, { error: 'El motivo del rechazo es obligatorio' });
      venta.estado = esRechazo ? 'Rechazado' : 'Aprobado';
      venta.motivoRechazo = esRechazo ? motivo : '';
      venta.revisadoPor = me.id; venta.revisadoNombre = me.name; venta.updatedAt = Date.now();
      saveIncentivos();
      return sendJSON(res, 200, { venta });
    }

    if (pathname === '/api/incentivos/pagar' && method === 'POST') {
      if (!esJefeIncentivos(me)) return sendJSON(res, 403, { error: 'Solo el supervisor puede registrar pagos' });
      const body = await readBody(req);
      const campanaId = texto(body.campanaId, 60);
      const ownerId = texto(body.ownerId, 60);
      const participanteTipo = body.participanteTipo === 'promotor' ? 'promotor' : 'vendedor';
      const fechaPago = texto(body.fechaPago, 10);
      if (!campanaId || !ownerId || !fechaValida(fechaPago)) {
        return sendJSON(res, 400, { error: 'Campaña, participante y fecha de pago son obligatorios' });
      }
      const ids = idsVisiblesPara(me);
      if (ids !== null && ids.indexOf(ownerId) < 0) return sendJSON(res, 403, { error: 'No tienes permiso sobre ese participante' });
      let n = 0;
      incentivos.forEach(i => {
        if (typeof i.pagadoVendedor !== 'boolean') i.pagadoVendedor = i.pagado === true;
        if (typeof i.pagadoPromotor !== 'boolean') i.pagadoPromotor = i.pagado === true && !!i.promotorId;
        const coincide = i.campanaId === campanaId &&
          (participanteTipo === 'promotor' ? i.promotorId === ownerId : i.ownerId === ownerId);
        const yaPagado = participanteTipo === 'promotor' ? i.pagadoPromotor : i.pagadoVendedor;
        if (coincide && i.estado === 'Aprobado' && !yaPagado) {
          if (participanteTipo === 'promotor') {
            i.pagadoPromotor = true; i.fechaPagoPromotor = fechaPago;
          } else {
            i.pagadoVendedor = true; i.fechaPagoVendedor = fechaPago;
          }
          const vendedorPagado = i.pagadoVendedor === true;
          const promotorPagado = !i.promotorId || i.pagadoPromotor === true;
          i.pagado = vendedorPagado && promotorPagado;
          if (i.pagado) i.fechaPago = fechaPago;
          i.pagadoPor = me.id; i.updatedAt = Date.now(); n++;
        }
      });
      if (n) saveIncentivos();
      return sendJSON(res, 200, { pagadas: n, participanteTipo });
    }

    const incDel = pathname.match(/^\/api\/incentivos\/([^/]+)$/);
    if (incDel && method === 'DELETE') {
      const venta = incentivos.find(i => i.id === incDel[1]);
      if (!venta) return sendJSON(res, 404, { error: 'Venta no encontrada' });
      const dueno = venta.ownerId === me.id || venta.createdBy === me.id;
      if (!esJefeIncentivos(me) && !dueno) return sendJSON(res, 403, { error: 'No puedes borrar esta venta' });
      if (venta.pagado) return sendJSON(res, 400, { error: 'No se puede borrar una venta ya pagada' });
      if (!esJefeIncentivos(me) && (!dueno || venta.estado !== 'Pendiente')) {
        return sendJSON(res, 400, { error: 'Solo puedes borrar tus ventas pendientes' });
      }
      incentivos = incentivos.filter(i => i.id !== venta.id);
      saveIncentivos();
      return sendJSON(res, 200, { ok: true });
    }

    // ---- Gestión de usuarios (solo admin) ----
    if (pathname === '/api/users' && method === 'GET') {
      const ids = idsVisiblesPara(me);
      const list = ids === null ? globalDb.users : globalDb.users.filter(u => ids.indexOf(u.id) >= 0);
      return sendJSON(res, 200, { users: list.map(publicUser) });
    }

    if (pathname === '/api/users' && method === 'POST') {
      if (me.role !== 'admin') return sendJSON(res, 403, { error: 'Solo administrador' });
      const body = await readBody(req);
      const name = (body.name || '').trim();
      const username = (body.username || '').trim().toLowerCase();
      const role = ROLES.includes(body.role) ? body.role : 'retail';
      const password = (body.password || '').toString();
      if (!name || !username || !password) return sendJSON(res, 400, { error: 'Nombre, usuario y contraseña son obligatorios' });
      if (globalDb.users.find(u => u.username === username)) return sendJSON(res, 400, { error: 'Ese nombre de usuario ya existe' });
      
      const entradaResp = (body.supervisorIds !== undefined) ? body.supervisorIds : body.supervisorId;
      const supervisorIds = validarResponsable(role, entradaResp);
      if (supervisorIds === 'INVALIDO') {
        const espera = (PADRE_VALIDO[role] || []).join(' / ');
        return sendJSON(res, 400, { error: 'Responsable no válido. Para ese rol debe ser: ' + espera });
      }
      
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(password, salt, 64).toString('hex');
      const user = { id: uid('u'), name, username, role, supervisorIds, supervisorId: supervisorIds[0] || null, salt, hash, createdAt: Date.now() };
      globalDb.users.push(user);
      saveSoon();
      return sendJSON(res, 201, { user: publicUser(user) });
    }

    const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
    if (userMatch && (method === 'PUT' || method === 'DELETE')) {
      if (me.role !== 'admin') return sendJSON(res, 403, { error: 'Solo administrador' });
      const user = globalDb.users.find(u => u.id === userMatch[1]);
      if (!user) return sendJSON(res, 404, { error: 'No encontrado' });
      if (method === 'DELETE') {
        if (user.id === me.id) return sendJSON(res, 400, { error: 'No puedes eliminarte a ti mismo' });
        globalDb.users = globalDb.users.filter(u => u.id !== user.id);
        // Eliminar filas de todos los módulos
        modulesRegistry.modules.forEach(mod => {
          const modData = loadModuleData(mod.id);
          if (modData.rows) {
            modData.rows = modData.rows.filter(r => r.ownerId !== user.id);
            saveModuleData(mod.id, modData);
          }
        });
        saveSoon();
        return sendJSON(res, 200, { ok: true });
      }
      const body = await readBody(req);
      if (typeof body.name === 'string' && body.name.trim()) user.name = body.name.trim().slice(0, 120);
      if (typeof body.username === 'string' && body.username.trim()) {
        const nu = body.username.trim().toLowerCase();
        if (nu !== user.username && globalDb.users.find(u => u.username === nu)) {
          return sendJSON(res, 400, { error: 'Ese nombre de usuario ya existe' });
        }
        user.username = nu;
      }
      const rolAnterior = user.role;
      if (ROLES.includes(body.role)) user.role = body.role;
      if (rolAnterior !== user.role) {
        // Si cambió de rol, deja de ser responsable de quienes ya no pueden tenerlo
        globalDb.users.forEach(function (u) {
          const permitidos = PADRE_VALIDO[u.role] || [];
          if (!permitidos.includes(user.role) && esResponsableDe(u, user.id)) {
            u.supervisorIds = (u.supervisorIds || []).filter(id => id !== user.id);
            u.supervisorId = u.supervisorIds[0] || null;
          }
        });
        // Y si su nuevo rol no admite responsables, limpiar los propios
        if (!ROLES_CON_SUPERVISOR.includes(user.role)) {
          user.supervisorIds = []; user.supervisorId = null;
        }
      }
      // Acepta supervisorIds (arreglo) o supervisorId (valor único, compatibilidad)
      const entradaResp = (body.supervisorIds !== undefined) ? body.supervisorIds : body.supervisorId;
      if (entradaResp !== undefined) {
        const v = validarResponsable(user.role, entradaResp);
        if (v === 'INVALIDO') return sendJSON(res, 400, { error: 'Responsable no válido para ese rol' });
        user.supervisorIds = v;
        user.supervisorId = v[0] || null;
      }
      // Asegurar que siempre exista el arreglo
      if (!Array.isArray(user.supervisorIds)) user.supervisorIds = user.supervisorId ? [user.supervisorId] : [];
      if (typeof body.password === 'string' && body.password) {
        user.salt = crypto.randomBytes(16).toString('hex');
        user.hash = crypto.scryptSync(body.password, user.salt, 64).toString('hex');
      }
      saveSoon();
      return sendJSON(res, 200, { user: publicUser(user) });
    }

    return sendJSON(res, 404, { error: 'No encontrado' });
  } catch (err) {
    console.error('Error:', err);
    return sendJSON(res, 500, { error: 'Error interno' });
  }
});

// ---------------- Red de seguridad del proceso ----------------
// Sin esto, un fallo puntual de disco (por ejemplo al guardar) lanza una
// excepcion no capturada y MATA el proceso Node: Render lo reinicia, pero si
// el fallo se repite entra en bucle y la app queda caida. Con estos manejadores
// el error se registra y el servidor sigue sirviendo.
process.on('uncaughtException', (err) => {
  console.error('[excepción no capturada]', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (err) => {
  console.error('[promesa rechazada sin manejar]', err && err.stack ? err.stack : err);
});

// ---------------- Inicialización ----------------
try { fs.mkdirSync(path.join(DATA_DIR, 'data'), { recursive: true }); } catch (e) { /* ya existe */ }
try { fs.mkdirSync(BACKUP_DIR, { recursive: true }); } catch (e) { /* ya existe */ }
loadGlobalData();
loadIncentivosData();
loadCatalogoProductos();
loadPlanData();
loadModulesRegistry();
migrate();
seed();

server.listen(PORT, HOST, () => {
  console.log(`Rainbow Platform (Modular) corriendo en http://localhost:${PORT}`);
  console.log(`Módulos activos: ${modulesRegistry.modules.filter(m => m.active).map(m => m.name).join(', ')}`);
});
