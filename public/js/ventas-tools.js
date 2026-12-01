/**
 * Rainbow Platform - Herramientas del modulo Planificacion de Ventas.
 *
 * Se montan sobre la app unificada (app.html). Reutilizan exactamente los
 * mismos endpoints que usaba la app original (index.html), por lo que no
 * requieren ningun cambio en el servidor ni migracion de datos.
 *
 * Puente esperado (window.__RB): api, $, esc, toast, me, rows, ownerNames,
 * module, schema, render, renderForm, loadRows, openDetail.
 */
(function () {
  'use strict';

  var RB = null;
  var ROLE_LABEL = { admin: 'Administrador', supervisor: 'Supervisor', coordinador: 'Coordinador', retail: 'Vendedor Retail', kam: 'KAM (Agroindustria)', promotor: 'Promotor' };
  var ROLES = ['admin', 'supervisor', 'coordinador', 'retail', 'kam', 'promotor'];
  // Regla de negocio: SOLO estos roles tienen meta de ventas y pueden ser
  // elegidos como "vendedor". Coordinadores, supervisores y admin son jefes
  // de equipo: no llevan meta propia ni aparecen en la tabla de metas.
  var ROLES_VENDEDOR = ['retail', 'kam', 'promotor'];
  var MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  var ESTADOS = ['En curso', 'Realizado', 'No realizado'];
  // "En curso" = gris claro (pendiente). El texto se ajusta por contraste.
  var ESTADO_COLOR = { 'En curso': '#D1D5DB', 'Realizado': '#4caf50', 'No realizado': '#f44336' };
  var MES_ABBR = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  // Un color distinto por representante cuando el filtro esta en "Todos".
  var PALETTE = ['#1D4ED8', '#15803D', '#B45309', '#6D28D9', '#BE123C', '#0F766E', '#C2410C', '#334155', '#1E40AF', '#166534', '#9D174D', '#155E75'];
  var DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  var st = {
    usuarios: [], canManageTeam: false, tieneEquipo: false,
    myGoal: null, teamGoals: [], goalsCache: {}, goalsCuotaCache: {}, metaMonth: 0, metaYear: 0,
    // Panel superior de metas: periodo, plegado, metas del periodo y
    // contador de peticiones (descarta respuestas viejas al cambiar de mes).
    pMes: 0, pAnio: 0, pAbierto: true, pGoals: {}, pReq: 0,
    todos: [], pendingTodoId: null,
    // Incentivos: campañas, ventas cargadas y permisos que reporta el servidor.
    incCampanas: [], incVentas: [], incBonos: [], incCampanaId: '', incPuedeAprobar: false, incPuedeExportar: false,
    // Plan de mes: configuración editable, catálogo de productos y planes.
    planConfig: null, planes: [], planActual: null, planMeta: 0, planCuotaPct: 30,
    planMes: 0, planAnio: 0, planUid: '', planTab: 'cartera', planFilas: [], catalogo: [], catalogoFiltro: '',
    vista: 'calendario', calY: 0, calM: 0,
    catalogo: { clientes: [], editable: false, total: 0 }, catTrabajo: [],
    fSemana: '', fEstado: '', fOwner: '',
    editUserId: null
  };

  function me() { return RB.me(); }
  function rows() { return RB.rows(); }
  function ownerNames() { return RB.ownerNames(); }
  function api(m, p, b) { return RB.api(m, p, b); }
  function $(id) { return document.getElementById(id); }
  // Escape HTML propio: el esc() de app.html solo convierte a String y no
  // protege atributos ni texto, asi que aqui usamos uno completo.
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(t) { RB.toast(t); }
  function money(n) { n = Number(n) || 0; return 'US$ ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  // Tinta legible sobre el color de la pastilla del calendario: los estados
  // claros (En curso, gris claro) necesitan texto oscuro.
  function tinta(color) {
    var h = String(color || '').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return '#fff';
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.65 ? '#334155' : '#fff';
  }
  function frac(r, p) { r = Number(r) || 0; p = Number(p) || 0; if (p > 0) return r / p; if (r > 0) return 1; return 0; }
  function pct(r, p) { return (frac(r, p) * 100).toFixed(0) + '%'; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function hoy() { return iso(new Date()); }

  // Replica EXACTA de etiquetaSemanaDesdeFecha() del servidor: numero de semana
  // ISO + rango lunes..domingo. Se usa solo para mostrar el valor automatico
  // en el formulario; el servidor siempre recalcula al guardar.
  function etiquetaSemana(s) {
    if (typeof s !== 'string' || !s) return '';
    var p = s.split('-'); if (p.length < 3) return '';
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    if (isNaN(d.getTime())) return '';
    var dow = d.getDay() || 7;
    var lun = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (dow - 1));
    var dom = new Date(lun.getFullYear(), lun.getMonth(), lun.getDate() + 6);
    var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    var tdow = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - tdow);
    var ys = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    var n = Math.ceil((((t - ys) / 86400000) + 1) / 7);
    var rango = lun.getMonth() === dom.getMonth()
      ? lun.getDate() + '-' + dom.getDate() + ' ' + MES_ABBR[dom.getMonth()]
      : lun.getDate() + ' ' + MES_ABBR[lun.getMonth()] + '-' + dom.getDate() + ' ' + MES_ABBR[dom.getMonth()];
    return 'Sem ' + n + ' (' + rango + ')';
  }

  // Mantiene "semana" siempre sincronizada con "dia" y bloqueada.
  function ligarSemana(idDia, idSemana) {
    var dia = $(idDia), sem = $(idSemana);
    if (!dia || !sem) return;
    sem.readOnly = true;
    sem.title = 'Se calcula automaticamente a partir de la fecha';
    function sync() { setVal(idSemana, etiquetaSemana(val(idDia))); }
    if (!dia._vtSemanaLigada) {
      dia._vtSemanaLigada = true;
      dia.addEventListener('input', sync);
      dia.addEventListener('change', sync);
    }
    sync();
  }

  function esJefe() { var u = me(); return !!(u && (u.role === 'admin' || u.role === 'supervisor' || u.role === 'coordinador' || st.canManageTeam || st.tieneEquipo)); }
  // Incentivos: solo supervisor/admin configura, aprueba y paga. El
  // coordinador consulta y exporta para liquidar; el representante carga.
  function esJefeInc() { var u = me(); return !!(u && (u.role === 'admin' || u.role === 'supervisor')); }
  function esCoord() { var u = me(); return !!(u && u.role === 'coordinador'); }
  function veVarios() { return esJefe(); }
  function esVendedor(u) { return !!u && ROLES_VENDEDOR.indexOf(u.role) >= 0; }
  // Fechas legibles en dia-mes-año (ISO YYYY-MM-DD se usa solo en storage/inputs).
  function fmtFecha(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? m[3] + '-' + m[2] + '-' + m[1] : (s || '');
  }
  function reps() { return st.usuarios.filter(esVendedor); }
  function setVal(id, v) { var e = $(id); if (e) e.value = v == null ? '' : v; }
  function val(id) { var e = $(id); return e ? e.value.trim() : ''; }

  // ------------------------------------------------------------------
  // Construccion del DOM: barra de herramientas, filtros y modal comun
  // ------------------------------------------------------------------
  function construirDOM() {
    var host = $('vtToolbar');
    if (!host) return;
    host.innerHTML =
      '<div class="card vt-toolbar">' +
      '  <div class="vt-botones">' +
      '    <span class="muted vt-etiqueta">Vistas:</span>' +
      '    <button class="ghost small" data-vt="calendario">Calendario</button>' +
      '    <button class="ghost small" data-vt="lista">Lista</button>' +
      '    <button class="ghost small" data-vt="resumen">Resumen</button>' +
      '    <span class="vt-spacer" style="flex:1"></span>' +
      '    <button class="ghost small" data-vt="incentivos" id="vtIncentivos" data-orden="10">Incentivos</button>' +
      '    <button class="ghost small" data-vt="metas" id="vtMetas" data-orden="20">Metas</button>' +
      '    <button class="ghost small" data-vt="planMes" id="vtBtnPlan" data-orden="25">Plan de mes</button>' +
      '    <button class="ghost small" data-vt="todo" id="vtTodo" data-orden="30">ToDo <span id="vtTodoNum" class="vt-todo-num cero">0</span></button>' +
      '    <button class="ghost small" data-vt="clientes" id="vtClientes" data-orden="40">Clientes</button>' +
      '    <button class="ghost small" data-vt="productos" id="vtProductos" data-orden="45">Productos</button>' +
      '    <button class="ghost small" data-vt="usuarios" id="vtUsuarios" data-orden="50">Vendedores</button>' +
      '  </div>' +
      '  <div class="grid vt-filtros">' +
      '    <div><label>Filtrar por semana</label><input id="vtFSemana" placeholder="Ej. Sem 42"></div>' +
      '    <div><label>Filtrar por estado</label><select id="vtFEstado"><option value="">Todos</option>' +
      ESTADOS.map(function (e) { return '<option value="' + e + '">' + e + '</option>'; }).join('') + '</select></div>' +
      '    <div id="vtFOwnerWrap"><label>Vendedor (equipo)</label><select id="vtFOwner"><option value="">Todos</option></select></div>' +
      '  </div>' +
      '</div>';

    host.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-vt]') : null;
      if (!b) return;
      accion(b.getAttribute('data-vt'));
    });

    ['vtFSemana', 'vtFEstado', 'vtFOwner'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', leerFiltros);
      el.addEventListener('change', leerFiltros);
    });

    var ov = document.createElement('div');
    ov.className = 'overlay hide';
    ov.id = 'vtOverlay';
    ov.innerHTML = '<div class="modal" id="vtModal">' +
      '<div class="vt-modal-hd"><h2 id="vtTitulo"></h2><button class="ghost small" id="vtCerrar">Cerrar</button></div>' +
      '<div id="vtCuerpo"></div></div>';
    document.body.appendChild(ov);
    $('vtCerrar').onclick = cerrarModal;
    ov.addEventListener('click', function (e) { if (e.target === ov) cerrarModal(); });

    construirPanelMetas();
    construirTodoPanel();
  }

  // La ubicación de los botones es configuración, no código fijo: el servidor
  // manda "order" y "label"; reordernar el toolbar no toca ningún dato del plan.
  function aplicarConfigBotones(cfg) {
    var cont = $('vtToolbar') && $('vtToolbar').querySelector('.vt-botones');
    if (!cont || !cfg || !Array.isArray(cfg.botones)) return;
    var spacer = cont.querySelector('.vt-spacer');
    if (!spacer) return;
    cfg.botones.forEach(function (b) {
      var el = cont.querySelector('[data-vt="' + b.id + '"]');
      if (!el) return;
      el.setAttribute('data-orden', Number(b.order) || 0);
      if (b.id === 'planMes' || b.id === 'productos') {
        el.textContent = b.label || (b.id === 'planMes' ? 'Plan de mes' : 'Productos');
      }
    });
    var marcador = document.createElement('span');
    spacer.parentNode.insertBefore(marcador, spacer.nextSibling);
    var derechos = Array.prototype.slice.call(cont.querySelectorAll('[data-vt]'))
      .filter(function (b) { return Number(b.getAttribute('data-orden') || 0) >= 10; })
      .sort(function (a, b) { return Number(a.getAttribute('data-orden')) - Number(b.getAttribute('data-orden')); });
    derechos.forEach(function (b) { spacer.parentNode.insertBefore(b, marcador); });
    if (marcador.parentNode) marcador.parentNode.removeChild(marcador);
  }

  function abrirModal(titulo, html, listo, cls) {
    $('vtTitulo').textContent = titulo;
    $('vtModal').className = 'modal' + (cls ? ' ' + cls : '');
    $('vtCuerpo').innerHTML = html;
    $('vtOverlay').classList.remove('hide');
    if (listo) listo($('vtCuerpo'));
  }
  function cerrarModal() { var o = $('vtOverlay'); if (o) o.classList.add('hide'); }
  function error(id, msg, ok) {
    var e = $(id); if (!e) return;
    e.textContent = msg || '';
    e.style.color = ok ? 'var(--ok)' : 'var(--bad)';
  }

  // ------------------------------------------------------------------
  // Panel superior de metas de venta.
  //
  // Se alimenta de tres fuentes que YA respetan la jerarquia del servidor:
  //   /api/users  -> solo el usuario y su personal a cargo
  //   /api/goals  -> metas de esos mismos usuarios (month=0 = todo el año)
  //   RB.rows()   -> filas visibles, de donde se suma ventaRealizada
  // Por eso un supervisor ve las ventas de su equipo y nadie ve datos de
  // otro equipo. No hay ningun cambio en el backend.
  // ------------------------------------------------------------------
  function construirPanelMetas() {
    var host = $('vtMetaTop');
    if (!host) return;
    host.innerHTML =
      '<div class="card vt-mtop">' +
      '  <div class="vt-mtop-hd">' +
      '    <div><h2 id="vtMtopTitulo">Metas de venta</h2><div class="vt-mtop-sub" id="vtMtopSub"></div></div>' +
      '    <div class="vt-mtop-hd-r">' +
      '      <div class="vt-mtop-year">' +
      '        <button class="ghost small" id="vtMtopPrevA" title="Año anterior">&#8249;</button>' +
      '        <b id="vtMtopAnio"></b>' +
      '        <button class="ghost small" id="vtMtopNextA" title="Año siguiente">&#8250;</button>' +
      '      </div>' +
      '      <button class="ghost small vt-mtop-toggle" id="vtMtopToggle">Ocultar</button>' +
      '    </div>' +
      '  </div>' +
      '  <div id="vtMtopContenido">' +
      '    <div class="vt-mtop-tabs" id="vtMtopTabs"></div>' +
      '    <div class="vt-mtop-body" id="vtMtopBody"><span class="muted">Cargando metas...</span></div>' +
      '  </div>' +
      '</div>';

    $('vtMtopTabs').onclick = function (e) {
      var b = e.target.closest ? e.target.closest('[data-mes]') : null;
      if (!b) return;
      st.pMes = Number(b.getAttribute('data-mes'));
      refrescarPanel();
    };
    $('vtMtopPrevA').onclick = function () { st.pAnio--; refrescarPanel(); };
    $('vtMtopNextA').onclick = function () { st.pAnio++; refrescarPanel(); };
    $('vtMtopToggle').onclick = function () {
      st.pAbierto = !st.pAbierto;
      try { localStorage.setItem('rb.metas.abierto', st.pAbierto ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
      aplicarAperturaPanel();
    };
    aplicarAperturaPanel();
  }

  function aplicarAperturaPanel() {
    var c = $('vtMtopContenido'), b = $('vtMtopToggle');
    if (c) c.classList.toggle('hide', !st.pAbierto);
    if (b) b.textContent = st.pAbierto ? 'Ocultar' : 'Ver metas';
  }

  function refrescarPanel() {
    if (!RB || RB.module() !== 'ventas' || !$('vtMtopBody')) return;
    pintarPanelMetas();                 // pestañas y periodo al instante
    var n = ++st.pReq, anio = st.pAnio, mes = st.pMes;
    api('GET', '/api/goals?month=' + mes + '&year=' + anio).then(function (res) {
      if (n !== st.pReq || RB.module() !== 'ventas') return;  // respuesta vieja
      st.pGoals = {};
      if (res.ok) (res.data.goals || []).forEach(function (g) {
        st.pGoals[g.userId] = (st.pGoals[g.userId] || 0) + (Number(g.amount) || 0);
      });
      pintarPanelMetas();
    });
  }

  function pintarPanelMetas() {
    var u = me();
    if (!u || !RB || RB.module() !== 'ventas' || !$('vtMtopBody')) return;
    var anio = st.pAnio, mes = st.pMes, total = mes === 0, ahora = new Date();
    var soyVendedor = esVendedor(u);
    var periodo = total ? 'Total anual ' + anio : MESES[mes - 1] + ' ' + anio;
    var alcance = soyVendedor ? 'Tu meta personal'
      : (u.role === 'admin' ? 'Todos los vendedores' : 'Tu equipo a cargo');
    $('vtMtopTitulo').textContent = 'Metas de venta — ' + periodo;
    $('vtMtopAnio').textContent = anio;
    $('vtMtopSub').textContent = alcance + ' · ' + (total ? 'suma de los 12 meses' : MESES[mes - 1]);

    var tabs = [{ m: 0, t: 'TOTAL' }].concat(MES_ABBR.map(function (t, i) { return { m: i + 1, t: t }; }));
    $('vtMtopTabs').innerHTML = tabs.map(function (x) {
      var cls = 'vt-mtop-tab' + (x.m === mes ? ' active' : '') +
        (x.m > 0 && x.m === ahora.getMonth() + 1 && anio === ahora.getFullYear() ? ' now' : '');
      return '<button type="button" class="' + cls + '" data-mes="' + x.m + '">' + x.t + '</button>';
    }).join('');

    // Venta realizada del periodo por vendedor. Se suma ventaRealizada de
    // todas las actividades visibles, igual que en el panel original.
    var realizado = {}, acts = {};
    rows().forEach(function (r) {
      if (!r.dia) return;
      var p = String(r.dia).split('-');
      if (Number(p[0]) !== anio) return;
      if (!total && Number(p[1]) !== mes) return;
      var id = r.ownerId || u.id;
      realizado[id] = (realizado[id] || 0) + (Number(r.ventaRealizada) || 0);
      acts[id] = (acts[id] || 0) + 1;
    });

    function avance(r, g) { return g > 0 ? Math.min(100, r / g * 100) : 0; }
    // Sin meta asignada no se inventa un 0%: se muestra una raya.
    function porcentaje(r, g) { return g > 0 ? pct(r, g) : '—'; }
    // Escala de semaforo compartida por la barra principal y las mini barras
    // de cada representante: las tres zonas siempre visibles, tramo logrado
    // intenso y una marca en el porcentaje alcanzado.
    function barra(r, g, cls) {
      var p = avance(r, g), q = p.toFixed(1);
      return '<div class="' + (cls || 'vt-bar') + '" title="' + p.toFixed(0) + '% de la meta">' +
        '<div class="vt-bar-scale"></div>' +
        '<div class="vt-bar-veil" style="left:' + q + '%;width:' + (100 - p).toFixed(1) + '%"></div>' +
        '<div class="vt-bar-mark" style="left:' + (p >= 100 ? 99.8 : p).toFixed(1) + '%"></div>' +
        '</div>';
    }

    // Solo vendedores (retail / kam / promotor): ni coordinadores, ni
    // supervisores, ni admin tienen meta de ventas ni aparecen como filas.
    var vistos = {};
    var lista = (st.usuarios.length ? st.usuarios : [u]).filter(function (x) {
      if (!x || !x.id || !esVendedor(x) || vistos[x.id]) return false;
      vistos[x.id] = true; return true;
    });
    var tMeta = 0, tReal = 0, tActs = 0, sinMeta = 0;
    lista.forEach(function (x) {
      var g = st.pGoals[x.id] || 0, r = realizado[x.id] || 0;
      if (!g) sinMeta++;
      tMeta += g; tReal += r; tActs += (acts[x.id] || 0);
    });

    // Un jefe sin meta propia ve los TOTALES DE SU EQUIPO en los 4 KPIs,
    // en lugar de un "Mi meta US$ 0,00 / Sin meta asignada" sin sentido.
    var kpiMeta = soyVendedor ? (st.pGoals[u.id] || 0) : tMeta;
    var kpiReal = soyVendedor ? (realizado[u.id] || 0) : tReal;
    var kpiActs = soyVendedor ? (acts[u.id] || 0) : tActs;
    var notaMeta = soyVendedor
      ? (kpiMeta > 0 ? periodo : 'Sin meta asignada')
      : (lista.length ? lista.length + ' vendedores · ' + periodo : 'Sin vendedores a cargo');
    var html = '<div class="vt-kpis">' +
      '<div class="vt-kpi"><span>' + (soyVendedor ? 'Mi meta' : 'Meta del equipo') + '</span><b>' + money(kpiMeta) + '</b><small>' + notaMeta + '</small></div>' +
      '<div class="vt-kpi"><span>Realizado</span><b>' + money(kpiReal) + '</b><small>' + kpiActs + ' actividades</small></div>' +
      '<div class="vt-kpi"><span>Falta</span><b>' + money(Math.max(0, kpiMeta - kpiReal)) + '</b><small>' + (kpiMeta > 0 && kpiReal >= kpiMeta ? '¡Meta cumplida!' : 'para llegar a la meta') + '</small></div>' +
      '<div class="vt-kpi"><span>% Cumplimiento</span><b>' + porcentaje(kpiReal, kpiMeta) + '</b><small>' + (kpiMeta > 0 ? 'sobre la meta' : 'sin meta asignada') + '</small></div>' +
      '</div>' + barra(kpiReal, kpiMeta);

    if (lista.length > 1) {
      var filas = lista.map(function (x) {
        var g = st.pGoals[x.id] || 0, r = realizado[x.id] || 0;
        var yo = x.id === u.id;
        var cls = (yo ? 'vt-mtop-yo' : '') + (st.fOwner === x.id ? ' vt-mtop-sel' : '');
        return '<tr data-uid="' + esc(x.id) + '" class="' + cls + '" title="Click para filtrar la vista por ' + esc(x.name) + '">' +
          '<td>' + esc(x.name) + (yo ? ' <b>(yo)</b>' : '') +
            '<div class="vt-mtop-nota" style="margin:0">' + esc(ROLE_LABEL[x.role] || x.role) + ' · ' + (acts[x.id] || 0) + ' activ.</div></td>' +
          '<td class="r">' + money(g) + '</td>' +
          '<td class="r">' + money(r) + '</td>' +
          '<td class="r">' + money(Math.max(0, g - r)) + '</td>' +
          '<td class="r">' + porcentaje(r, g) + barra(r, g, 'vt-mtop-mini') + '</td>' +
          '</tr>';
      }).join('');
      html += '<div class="vt-mtop-team"><table><thead><tr>' +
        '<th>Vendedor</th><th class="r">Meta</th><th class="r">Realizado</th><th class="r">Falta</th><th class="r">%</th>' +
        '</tr></thead><tbody>' + filas +
        '<tr class="vt-mtop-total"><td>Total (' + lista.length + ' vendedores)</td><td class="r">' + money(tMeta) + '</td>' +
        '<td class="r">' + money(tReal) + '</td><td class="r">' + money(Math.max(0, tMeta - tReal)) + '</td>' +
        '<td class="r">' + porcentaje(tReal, tMeta) + '</td></tr>' +
        '</tbody></table></div>' +
        '<div class="vt-mtop-nota">Avance del equipo. ' + (sinMeta ? sinMeta + ' sin meta asignada en este periodo. ' : '') +
        'Click en un vendedor para filtrar la vista.</div>';
    } else {
      html += '<div class="vt-mtop-nota">' + (soyVendedor
        ? 'Solo ves tus propias ventas. La venta realizada se suma de las actividades del periodo.'
        : (lista.length ? 'Un vendedor a cargo. La venta realizada se suma de las actividades del periodo.'
          : 'No hay vendedores visibles a cargo en este periodo.')) + '</div>';
    }
    var body = $('vtMtopBody');
    body.innerHTML = html;
    body.querySelectorAll('[data-uid]').forEach(function (tr) {
      tr.onclick = function () {
        var id = tr.getAttribute('data-uid');
        st.fOwner = (st.fOwner === id) ? '' : id;
        var sel = $('vtFOwner'); if (sel) sel.value = st.fOwner;
        pintarPanelMetas();   // refleja la fila seleccionada
        RB.render();          // aplica el filtro a Calendario / Lista / Resumen
      };
    });
    aplicarAperturaPanel();
  }

  function actualizarPermisos() {
    if (!$('vtToolbar')) return;
    var u = me(); if (!u) return;
    var jefe = esJefe();
    // ToDo es visible para TODOS: cada usuario debe ver sus tareas asignadas.
    // El alta de tareas sigue siendo exclusiva de jefes de equipo.
    function rolesBoton(id, porDefecto) {
      var cfg = st.planConfig && (st.planConfig.botones || []).filter(function (b) { return b.id === id; })[0];
      return cfg && Array.isArray(cfg.roles) ? cfg.roles : porDefecto;
    }
    [['vtIncentivos', true], ['vtMetas', jefe],
      ['vtBtnPlan', rolesBoton('planMes', ['coordinador', 'retail', 'kam', 'promotor', 'supervisor', 'admin']).indexOf(u.role) >= 0],
      ['vtClientes', u.role === 'admin' || u.role === 'supervisor'],
      ['vtProductos', rolesBoton('productos', ['supervisor', 'admin']).indexOf(u.role) >= 0 && esJefeInc()],
      ['vtUsuarios', u.role === 'admin']].forEach(function (p) {
      var el = $(p[0]); if (el) el.classList.toggle('hide', !p[1]);
    });
    var asignar = $('vtTodoAsignar'); if (asignar) asignar.classList.toggle('hide', !jefe);
    var fw = $('vtFOwnerWrap'); if (fw) fw.classList.toggle('hide', !jefe);
    var sel = $('vtFOwner');
    if (sel && jefe) {
      var cur = st.fOwner;
      sel.innerHTML = '<option value="">Todos</option>' + st.usuarios.map(function (x) {
        return '<option value="' + esc(x.id) + '">' + esc(x.name) + (x.id === u.id ? ' (yo)' : '') + '</option>';
      }).join('');
      sel.value = cur || '';
    }
    document.querySelectorAll('[data-vt]').forEach(function (b) {
      b.classList.toggle('vt-activo', b.getAttribute('data-vt') === (st.vista || 'lista'));
    });
  }

  function leerFiltros() {
    st.fSemana = val('vtFSemana');
    st.fEstado = $('vtFEstado') ? $('vtFEstado').value : '';
    st.fOwner = $('vtFOwner') ? $('vtFOwner').value : '';
    RB.render();
  }

  function filtrar(lista) {
    return (lista || []).filter(function (r) {
      if (st.fSemana && String(r.semana || '').toLowerCase().indexOf(st.fSemana.toLowerCase()) < 0) return false;
      if (st.fEstado && r.estado !== st.fEstado) return false;
      if (st.fOwner && r.ownerId !== st.fOwner) return false;
      return true;
    });
  }

  function accion(nombre) {
    if (nombre === 'lista' || nombre === 'calendario' || nombre === 'resumen' || nombre === 'incentivos') {
      st.vista = nombre === 'lista' ? null : nombre;
      actualizarPermisos();
      if (nombre === 'incentivos') {
        var meta = $('vtMetaTop'), todo = $('vtTodoTop');
        if (meta) meta.classList.add('hide');
        if (todo) todo.classList.add('hide');
        cargarIncentivos(function () { RB.render(); });
      } else {
        var meta2 = $('vtMetaTop'), todo2 = $('vtTodoTop');
        if (meta2) meta2.classList.remove('hide');
        if (todo2) todo2.classList.remove('hide');
        refrescarPanel();
        RB.render();
      }
      return;
    }
    if (nombre === 'metas') abrirMetas();
    if (nombre === 'todo') abrirTodo();
    if (nombre === 'clientes') abrirClientes();
    if (nombre === 'usuarios') abrirUsuarios();
    if (nombre === 'planMes') abrirPlan();
    if (nombre === 'productos') abrirProductos();
  }

  // ------------------------------------------------------------------
  // Formulario: selector de representante para jefes de equipo
  // ------------------------------------------------------------------
  function decorarFormulario() {
    var f = $('dynamicForm');
    if (!f || RB.module() !== 'ventas') return;

    // 1) Semana automatica y NO editable para cualquier rol (incluido admin).
    ligarSemana('field_dia', 'field_semana');

    // 2) Estado: oculto. Todo registro nuevo nace en "En curso"; al editar
    //    se conserva el estado real (Realizado / No realizado).
    var est = $('field_estado');
    if (est) {
      if (est.parentElement) est.parentElement.style.display = 'none';
      if (!est.value || est.value === 'Planificado') est.value = 'En curso';
    }
    // La venta lograda tampoco se elige al crear: se responde en el detalle.
    var logr = $('field_ventaLograda');
    if (logr) {
      if (logr.parentElement) logr.parentElement.style.display = 'none';
      if (!logr.value) logr.value = 'Pendiente';
    }

    if (!esJefe()) return;
    var sel = $('vtOwner');
    if (!sel) {
      var grid = f.querySelector('.grid') || f;
      var wrap = document.createElement('div');
      wrap.style.gridColumn = '1/-1';
      wrap.innerHTML = '<label>Representante</label><select id="vtOwner"></select>';
      grid.appendChild(wrap);
      sel = $('vtOwner');
    }
    // Se repuebla siempre: /api/users puede llegar despues de renderizar el
    // formulario y, si no se refresca, el equipo apareceria vacio.
    var anterior = sel.value;
    var u = me();
    var candidatos = reps().slice();
    if (candidatos.length === 0 && u) candidatos = [u];
    sel.innerHTML = (u ? '<option value="' + esc(u.id) + '">' + esc(u.name) + ' (yo)</option>' : '') +
      candidatos.filter(function (x) { return !u || x.id !== u.id; }).map(function (x) {
        return '<option value="' + esc(x.id) + '">' + esc(x.name) + ' (' + esc(ROLE_LABEL[x.role] || x.role) + ')</option>';
      }).join('');
    if (anterior && Array.prototype.some.call(sel.options, function (o) { return o.value === anterior; })) sel.value = anterior;
    else if (u) sel.value = u.id;
  }

  // ------------------------------------------------------------------
  // Metas mensuales
  // ------------------------------------------------------------------
  function abrirMetas() {
    var y = new Date().getFullYear();
    var html = '<div class="grid" style="margin-bottom:12px">' +
      '<div><label>Mes</label><select id="vtGoalMonth">' + MESES.map(function (m, i) { return '<option value="' + (i + 1) + '">' + m + '</option>'; }).join('') + '</select></div>' +
      '<div><label>A&ntilde;o</label><select id="vtGoalYear">' + [y - 1, y, y + 1, y + 2].map(function (a) { return '<option value="' + a + '">' + a + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      '<label class="vt-check"><input type="checkbox" id="vtGoalTotal"> Ver total anual (suma de los 12 meses)</label>' +
      '<div id="vtMetaResumen" class="vt-panel"></div>' +
      '<h3 style="margin:14px 0 8px">Metas del equipo</h3>' +
      '<div id="vtGoalHint" class="muted" style="font-size:12px;margin:0 0 6px"></div>' +
      '<div style="overflow-x:auto"><table class="vt-tbl" id="vtGoalsTable"></table></div>' +
      '<div id="vtGoalErr" class="vt-err"></div>' +
      '<button id="vtSaveGoals" style="margin-top:12px">Guardar metas</button>';
    abrirModal('Metas de venta', html, function () {
      setVal('vtGoalMonth', st.metaMonth || new Date().getMonth() + 1);
      setVal('vtGoalYear', st.metaYear || y);
      $('vtGoalMonth').onchange = cargarMetas;
      $('vtGoalYear').onchange = cargarMetas;
      $('vtGoalTotal').onchange = cargarMetas;
      $('vtSaveGoals').onclick = guardarMetas;
      cargarMetas();
    });
  }

  function cargarMetas() {
    var m = Number($('vtGoalMonth').value), y = Number($('vtGoalYear').value);
    var total = $('vtGoalTotal').checked;
    st.metaMonth = m; st.metaYear = y;
    var url = '/api/goals?month=' + (total ? 0 : m) + '&year=' + y;
    api('GET', url).then(function (res) {
      if (!res.ok) { error('vtGoalErr', res.data.error || 'No se pudieron cargar las metas'); return; }
      st.goalsCache = {};
      st.goalsCuotaCache = {};
      var goles = res.data.goals || [];
      goles.forEach(function (g) {
        st.goalsCache[g.userId] = (st.goalsCache[g.userId] || 0) + Number(g.amount || 0);
        st.goalsCuotaCache[g.userId] = g.cuotaDiferenciadaPct !== undefined
          ? Number(g.cuotaDiferenciadaPct) : (cfgPlan().cuotaDiferenciadaPct || 30);
      });
      pintarMetas(m, y, total);
    });
  }

  function pintarMetas(m, y, total) {
    var u = me();
    var realizadoPorUsuario = {};
    rows().forEach(function (r) {
      if (!r.dia) return;
      var p = String(r.dia).split('-');
      if (Number(p[0]) !== y) return;
      if (!total && Number(p[1]) !== m) return;
      realizadoPorUsuario[r.ownerId] = (realizadoPorUsuario[r.ownerId] || 0) + Number(r.ventaRealizada || 0);
    });
    // Los jefes (supervisor / coordinador / admin) no tienen meta propia:
    // el resumen del modal tambien muestra el agregado de sus vendedores.
    var lista = reps().filter(function (x) { return x.id !== u.id; });
    var tMeta = 0, tReal = 0;
    lista.forEach(function (x) {
      tMeta += st.goalsCache[x.id] || 0;
      tReal += realizadoPorUsuario[x.id] || 0;
    });
    var jefe = !esVendedor(u);
    var kMeta = jefe ? tMeta : (st.goalsCache[u.id] || 0);
    var kReal = jefe ? tReal : (realizadoPorUsuario[u.id] || 0);
    $('vtMetaResumen').innerHTML = '<div class="vt-meta-grid">' +
      '<div><span>' + (jefe ? 'Meta del equipo' : 'Mi meta') + '</span><b>' + money(kMeta) + '</b></div>' +
      '<div><span>Realizado</span><b>' + money(kReal) + '</b></div>' +
      '<div><span>Falta</span><b>' + money(Math.max(0, kMeta - kReal)) + '</b></div>' +
      '<div><span>Cumplimiento</span><b>' + pct(kReal, kMeta) + '</b></div>' +
      '</div>';
    // En modo "total anual" las celdas son sumas de 12 meses: son de solo
    // lectura, porque guardarlas en un mes concreto destruiria el detalle.
    var soloLectura = !!total;
    var hint = $('vtGoalHint');
    if (hint) hint.textContent = soloLectura
      ? 'Vista anual de solo lectura. Desmarca "Ver total anual" para editar las metas de un mes.'
      : '';
    var btn = $('vtSaveGoals');
    if (btn) { btn.disabled = soloLectura; btn.title = soloLectura ? 'Desmarca el total anual para editar' : ''; }

    var t = $('vtGoalsTable');
    t.innerHTML = '<tr><th>Integrante</th><th>Meta (US$)</th><th>Cuota dif. %</th><th>Realizado</th><th>%</th></tr>';
    if (!lista.length) t.innerHTML += '<tr><td colspan="5" class="muted">No hay vendedores visibles.</td></tr>';
    lista.forEach(function (x) {
      var g = st.goalsCache[x.id] || 0, r = realizadoPorUsuario[x.id] || 0;
      var tr = document.createElement('tr');
      tr.innerHTML = '<td>' + esc(x.name) + ' <span class="muted">(' + esc(ROLE_LABEL[x.role] || x.role) + ')</span></td>' +
        '<td><input type="number" min="0" step="0.01" class="vt-goal-input" data-uid="' + esc(x.id) + '" value="' + (st.goalsCache[x.id] !== undefined ? g : '') + '"' + (soloLectura ? ' disabled' : '') + '></td>' +
        '<td><input type="number" min="0" max="100" step="0.01" class="vt-goal-cuota" data-uid="' + esc(x.id) + '" value="' +
        (st.goalsCuotaCache[x.id] !== undefined ? st.goalsCuotaCache[x.id] : (cfgPlan().cuotaDiferenciadaPct || 30)) + '"' +
        (soloLectura ? ' disabled' : '') + ' title="Porcentaje mínimo de productos diferenciados dentro de la meta"></td>' +
        '<td>' + money(r) + '</td><td>' + pct(r, g) + '</td>';
      t.appendChild(tr);
    });
  }

  function guardarMetas() {
    error('vtGoalErr', '');
    if ($('vtGoalTotal') && $('vtGoalTotal').checked) {
      error('vtGoalErr', 'Desmarca "Ver total anual" para editar metas mensuales.');
      return;
    }
    var m = Number($('vtGoalMonth').value), y = Number($('vtGoalYear').value);
    var cambios = {};
    document.querySelectorAll('#vtGoalsTable .vt-goal-input').forEach(function (inp) {
      var v = inp.value.trim(), uid = inp.getAttribute('data-uid');
      if (v === '') return;
      cambios[uid] = cambios[uid] || { userId: uid, month: m, year: y, amount: st.goalsCache[uid] || 0, cambioMonto: false };
      cambios[uid].amount = Number(v);
      cambios[uid].cambioMonto = Number(v) !== (st.goalsCache[uid] || 0);
    });
    var cuotaInvalida = false;
    document.querySelectorAll('#vtGoalsTable .vt-goal-cuota').forEach(function (inp) {
      var v = inp.value.trim(), uid = inp.getAttribute('data-uid');
      if (v === '') return;
      var cuota = Number(v);
      if (!isFinite(cuota) || cuota < 0 || cuota > 100) { cuotaInvalida = true; return; }
      cambios[uid] = cambios[uid] || { userId: uid, month: m, year: y, amount: st.goalsCache[uid] || 0, cambioMonto: false };
      cambios[uid].cuotaDiferenciadaPct = cuota;
      cambios[uid].cambioCuota = cuota !== (st.goalsCuotaCache[uid] !== undefined
        ? st.goalsCuotaCache[uid] : (cfgPlan().cuotaDiferenciadaPct || 30));
    });
    if (cuotaInvalida) { error('vtGoalErr', 'La cuota diferenciada debe estar entre 0 y 100.'); return; }
    var pend = Object.keys(cambios).filter(function (uid) {
      return cambios[uid].cambioMonto || cambios[uid].cambioCuota;
    }).map(function (uid) {
      return api('POST', '/api/goals', cambios[uid]);
    });
    if (!pend.length) { error('vtGoalErr', 'No hay cambios que guardar.'); return; }
    Promise.all(pend).then(function (rs) {
      if (rs.every(function (r) { return r.ok; })) {
        error('vtGoalErr', 'Metas guardadas correctamente.', true);
        cargarMetas();
        refrescarPanel();   // el panel superior refleja el cambio al instante
      } else error('vtGoalErr', 'No se pudieron guardar todas las metas.');
    });
  }

  // ------------------------------------------------------------------
  // ToDo del supervisor
  // ------------------------------------------------------------------
  // Panel ToDo siempre visible (representante y supervisor). Antes el ToDo
  // solo existia dentro de un modal y el boton se ocultaba a los vendedores.
  function construirTodoPanel() {
    var host = $('vtTodoTop');
    if (!host) return;
    host.innerHTML =
      '<div class="card vt-todo-top">' +
      '  <div class="vt-todo-hd">' +
      '    <div><h2>ToDo <span id="vtTodoBadge" class="vt-todo-badge">0</span></h2>' +
      '    <div class="vt-todo-sub" id="vtTodoSub"></div></div>' +
      '    <div class="vt-todo-hd-r">' +
      '      <button class="small" id="vtTodoAsignar">+ Asignar tarea</button>' +
      '      <button class="ghost small" id="vtTodoRefrescar" title="Actualizar lista">Actualizar</button>' +
      '    </div>' +
      '  </div>' +
      '  <div id="vtTodoCuerpo" class="vt-todo-cuerpo"></div>' +
      '</div>';
    $('vtTodoAsignar').onclick = abrirTodo;
    $('vtTodoRefrescar').onclick = cargarTodos;
  }

  function htmlTarea(t, on) {
    return '<div class="vt-todo"><div class="vt-todo-info">' +
      '<b>' + esc(t.cliente || 'Sin cliente') + '</b>' +
      (t.tipoActividad ? '<div class="vt-todo-tipo">' + esc(t.tipoActividad) + '</div>' : '') +
      (t.ubicacion ? '<div>' + esc(t.ubicacion) + '</div>' : '') +
      (t.trabajo ? '<div>' + esc(t.trabajo) + '</div>' : '') +
      (t.producto ? '<div>Producto: ' + esc(t.producto) + '</div>' : '') +
      (t.ventaConcretar > 0 ? '<div>Objetivo: ' + money(t.ventaConcretar) + '</div>' : '') +
      (t.assigneeName ? '<div>Asignado a: <b>' + esc(t.assigneeName) + '</b></div>' : (t.assigneeId && on[t.assigneeId] ? '<div>Asignado a: <b>' + esc(on[t.assigneeId]) + '</b></div>' : '')) +
      '</div><div class="vt-todo-acc">' +
      '<button class="small" data-todo="' + esc(t.id) + '">Programar</button> ' +
      (esJefe() ? '<button class="ghost small" data-borrar-todo="' + esc(t.id) + '">Borrar</button>' : '') +
      '</div></div>';
  }

  function ligarTareas(box) {
    box.querySelectorAll('[data-todo]').forEach(function (b) {
      b.onclick = function () { programarTodo(b.getAttribute('data-todo')); };
    });
    box.querySelectorAll('[data-borrar-todo]').forEach(function (b) {
      b.onclick = function () {
        if (!confirm('Eliminar esta tarea ToDo?')) return;
        api('DELETE', '/api/todos/' + b.getAttribute('data-borrar-todo')).then(function (r) {
          if (r.ok) cargarTodos(); else toast(r.data.error || 'No se pudo eliminar');
        });
      };
    });
  }

  function pintarTodoPanel() {
    var cuerpo = $('vtTodoCuerpo');
    if (!cuerpo) return;
    var jefe = esJefe(), n = st.todos.length;
    $('vtTodoSub').textContent = jefe
      ? 'Tareas pendientes de tu equipo · "Programar" las carga en el formulario'
      : 'Tus tareas pendientes · "Programar" las carga en el formulario';
    var badge = $('vtTodoBadge'); if (badge) badge.textContent = n;
    var asignar = $('vtTodoAsignar'); if (asignar) asignar.classList.toggle('hide', !jefe);
    var num = $('vtTodoNum');
    if (num) { num.textContent = n; num.classList.toggle('cero', !n); }
    if (!n) {
      cuerpo.innerHTML = '<div class="vt-todo-vacio">No hay tareas pendientes. ' +
        (jefe ? 'Usa «+ Asignar tarea» para crear una.' : 'Las tareas que te asignen aparecerán aquí.') + '</div>';
      return;
    }
    var on = ownerNames();
    cuerpo.innerHTML = st.todos.map(function (t) { return htmlTarea(t, on); }).join('');
    ligarTareas(cuerpo);
  }

  function cargarTodos() {
    return api('GET', '/api/todos').then(function (res) {
      if (res.ok) st.todos = res.data.todos || [];
      if ($('vtTodoLista')) pintarTodos();
      pintarTodoPanel();
    });
  }

    var TIPOS_ACTIVIDAD = ['Charla técnica', 'Cierre de venta', 'Cobranza', 'Día de campo', 'Evaluación de ensayo', 'Negociación de venta', 'Presentación de la línea Rainbow', 'Promoción en mostrador', 'Recojo de documentación', 'Recojo mercadería', 'Sell-out', 'Trabajo de gabinete', 'Transporte de mercadería', 'Validación producto en campo', 'Visita agricultores', 'Otros'];

  function abrirTodo() {
    var html = '<div id="vtTodoLista"></div>' +
      '<div id="vtTodoFormWrap">' +
      '<h3 style="margin:16px 0 8px">Asignar nueva tarea</h3>' +
      '<div class="grid">' +
      '<div><label>Representante</label><select id="vtTodoAssignee"></select></div>' +
      '<div><label>Cliente</label><input id="vtTodoCliente"></div>' +
      '<div><label>Ubicaci&oacute;n</label><input id="vtTodoUbicacion"></div>' +
      '<div><label>Tipo de Actividad</label><select id="vtTodoTipo"><option value="">— Seleccionar —</option>' +
      TIPOS_ACTIVIDAD.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Producto</label><input id="vtTodoProducto"></div>' +
      '<div><label style="grid-column:1/-1">Descripcion de la actividad</label><textarea id="vtTodoTrabajo"></textarea></div>' +
      '<div><label>Venta a concretar (US$)</label><input id="vtTodoVenta" type="number" min="0" step="0.01"></div>' +
      '<div><label>Observaciones</label><input id="vtTodoObs"></div>' +
      '</div><div id="vtTodoErr" class="vt-err"></div>' +
      '<button id="vtSaveTodo" style="margin-top:12px">Asignar tarea</button></div>';
    abrirModal('Tareas ToDo', html, function () {
      var sel = $('vtTodoAssignee');
      sel.innerHTML = reps().filter(function (x) { return x.id !== me().id; }).map(function (x) {
        return '<option value="' + esc(x.id) + '">' + esc(x.name) + ' (' + esc(ROLE_LABEL[x.role] || x.role) + ')</option>';
      }).join('');
      $('vtSaveTodo').onclick = guardarTodo;
      // El representante ve la lista, pero NO puede asignar tareas.
      var wrap = $('vtTodoFormWrap'); if (wrap) wrap.classList.toggle('hide', !esJefe());
      pintarTodos();
      cargarTodos();
    });
  }

  function pintarTodos() {
    var box = $('vtTodoLista'); if (!box) return;
    if (!st.todos.length) { box.innerHTML = '<p class="muted">No hay tareas pendientes de programar.</p>'; return; }
    var on = ownerNames();
    box.innerHTML = '<p class="muted" style="font-size:13px;margin:0 0 10px">Haz click en "Programar" para cargar la tarea en el formulario.</p>' +
      st.todos.map(function (t) { return htmlTarea(t, on); }).join('');
    ligarTareas(box);
  }

  function guardarTodo() {
    error('vtTodoErr', '');
    var body = {
      assigneeId: $('vtTodoAssignee').value, cliente: val('vtTodoCliente'), ubicacion: val('vtTodoUbicacion'),
      tipoActividad: val('vtTodoTipo'), producto: val('vtTodoProducto'), trabajo: val('vtTodoTrabajo'), ventaConcretar: val('vtTodoVenta'),
      observaciones: val('vtTodoObs')
    };
    if (!body.assigneeId) { error('vtTodoErr', 'Selecciona un representante.'); return; }
    api('POST', '/api/todos', body).then(function (res) {
      if (!res.ok) { error('vtTodoErr', res.data.error || 'No se pudo asignar'); return; }
      ['vtTodoCliente', 'vtTodoUbicacion', 'vtTodoTipo', 'vtTodoProducto', 'vtTodoTrabajo', 'vtTodoVenta', 'vtTodoObs'].forEach(function (id) { setVal(id, ''); });
      error('vtTodoErr', 'Tarea asignada.', true);
      cargarTodos();
    });
  }

  function programarTodo(id) {
    var t = st.todos.find(function (x) { return x.id === id; });
    if (!t) return;
    cerrarModal();
    st.vista = null;
    actualizarPermisos();
    RB.render();
    setVal('field_cliente', t.cliente || '');
    setVal('field_ubicacion', t.ubicacion || '');
    setVal('field_tipoActividad', t.tipoActividad || '');
    setVal('field_producto', t.producto || '');
    setVal('field_trabajo', t.trabajo || '');
    setVal('field_ventaConcretar', t.ventaConcretar || '');
    setVal('field_observaciones', t.observaciones || '');
    setVal('field_estado', 'En curso');
    if (t.assigneeId && $('vtOwner')) $('vtOwner').value = t.assigneeId;
    st.pendingTodoId = id;
    var d = $('field_dia'); if (d) d.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast('Tarea cargada en el formulario: elige la fecha y guarda.');
  }

  function afterSave() {
    if (!st.pendingTodoId) return;
    var id = st.pendingTodoId;
    st.pendingTodoId = null;
    api('DELETE', '/api/todos/' + id).then(function () { cargarTodos(); });
  }

  // ------------------------------------------------------------------
  // Catalogo maestro de clientes
  // ------------------------------------------------------------------
  function cargarCatalogo() {
    return api('GET', '/api/clients').then(function (res) {
      if (!res.ok) return;
      st.catalogo = { clientes: res.data.clientes || res.data.shared || [], editable: !!res.data.editable, total: res.data.total || 0 };
      st.catTrabajo = st.catalogo.clientes.slice();
      if ($('vtCatLista')) pintarCatalogo();
    });
  }

  function norm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }

  function abrirClientes() {
    var html = '<div class="grid">' +
      '<div><label>Buscar en el listado</label><input id="vtCatBuscar" placeholder="Escribe parte del nombre"></div>' +
      '<div><label>Agregar clientes (uno por l&iacute;nea)</label><textarea id="vtCatNuevos" placeholder="Ej. Agroindustrias del Sur"></textarea></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;align-items:center;margin:10px 0 6px"><span class="muted" id="vtCatCount"></span>' +
      '<button class="ghost small" id="vtCatAgregar">Agregar los escritos</button></div>' +
      '<div id="vtCatLista" class="vt-scroll"></div>' +
      '<h3 style="margin:14px 0 8px">Clientes potenciales detectados</h3><div id="vtPotenciales"></div>' +
      '<div id="vtCatErr" class="vt-err"></div>' +
      '<button id="vtCatGuardar" style="margin-top:12px">Guardar listado</button>';
    abrirModal('Listado maestro de clientes', html, function () {
      $('vtCatBuscar').addEventListener('input', pintarCatalogo);
      $('vtCatAgregar').onclick = function () {
        var nuevos = $('vtCatNuevos').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        nuevos.forEach(function (n) {
          if (!st.catTrabajo.some(function (c) { return norm(c) === norm(n); })) st.catTrabajo.push(n);
        });
        setVal('vtCatNuevos', '');
        pintarCatalogo();
      };
      $('vtCatGuardar').onclick = function () {
        error('vtCatErr', '');
        api('PUT', '/api/clients', { clientes: st.catTrabajo }).then(function (res) {
          if (!res.ok) { error('vtCatErr', res.data.error || 'No se pudo guardar'); return; }
          error('vtCatErr', 'Listado guardado correctamente.', true);
          cargarCatalogo().then(function () { RB.loadRows(); });
        });
      };
      pintarCatalogo();
      cargarCatalogo();
    });
  }

  function pintarCatalogo() {
    var box = $('vtCatLista'); if (!box) return;
    var q = norm($('vtCatBuscar') ? $('vtCatBuscar').value : '');
    var lista = st.catTrabajo.filter(function (c) { return !q || norm(c).indexOf(q) >= 0; });
    $('vtCatCount').textContent = lista.length + ' de ' + st.catTrabajo.length + ' clientes (base: ' + st.catalogo.total + ')';
    box.innerHTML = lista.length ? lista.map(function (c) {
      return '<div class="vt-cat-row"><span>' + esc(c) + '</span><button class="ghost small" data-cat="' + esc(c) + '">Quitar</button></div>';
    }).join('') : '<p class="muted">Sin coincidencias.</p>';
    box.querySelectorAll('[data-cat]').forEach(function (b) {
      b.onclick = function () {
        var k = norm(b.getAttribute('data-cat'));
        st.catTrabajo = st.catTrabajo.filter(function (c) { return norm(c) !== k; });
        pintarCatalogo();
      };
    });
    pintarPotenciales();
  }

  function pintarPotenciales() {
    var box = $('vtPotenciales'); if (!box) return;
    var on = ownerNames();
    var map = {};
    rows().forEach(function (r) {
      if (!r.clientePotencial || !r.cliente) return;
      var k = r.cliente + '\u0001' + (on[r.ownerId] || '');
      if (!map[k]) map[k] = { cliente: r.cliente, quien: on[r.ownerId] || '—', n: 0 };
      map[k].n++;
    });
    var keys = Object.keys(map);
    if (!keys.length) { box.innerHTML = '<span class="muted">Ninguno por ahora.</span>'; return; }
    box.innerHTML = keys.sort().map(function (k) {
      var x = map[k];
      return '<div class="vt-cat-row"><span>' + esc(x.cliente) + ' · ' + esc(x.quien) + (x.n > 1 ? ' · ' + x.n + ' actividades' : '') + '</span>' +
        '<button class="ghost small" data-pot="' + esc(x.cliente) + '">Agregar al listado</button></div>';
    }).join('');
    box.querySelectorAll('[data-pot]').forEach(function (b) {
      b.onclick = function () {
        var nombre = b.getAttribute('data-pot');
        var nueva = st.catalogo.clientes.slice();
        if (!nueva.some(function (c) { return norm(c) === norm(nombre); })) nueva.push(nombre);
        api('PUT', '/api/clients', { clientes: nueva }).then(function (res) {
          if (!res.ok) { error('vtCatErr', res.data.error || 'No se pudo guardar'); return; }
          cargarCatalogo().then(function () { RB.loadRows(); pintarCatalogo(); });
        });
      };
    });
  }

  // ------------------------------------------------------------------
  // Administracion de usuarios (solo admin)
  // ------------------------------------------------------------------
  function abrirUsuarios() {
    var html = '<div style="overflow-x:auto"><table class="vt-tbl" id="vtUsersTable"></table></div>' +
      '<h3 id="vtUserFormTitle" style="margin:16px 0 8px">Nuevo usuario</h3>' +
      '<div class="grid">' +
      '<div><label>Nombre</label><input id="vtUNombre"></div>' +
      '<div><label>Usuario</label><input id="vtUUsuario"></div>' +
      '<div><label>Contrase&ntilde;a <span class="muted">(vac&iacute;o = no cambiar)</span></label><input id="vtUPass" type="password"></div>' +
      '<div><label>Rol</label><select id="vtURol">' + ROLES.map(function (r) { return '<option value="' + r + '">' + ROLE_LABEL[r] + '</option>'; }).join('') + '</select></div>' +
      '<div style="grid-column:1/-1"><label>Responsables (mant&eacute;n Ctrl para varios)</label><select id="vtUSup" multiple size="4"></select></div>' +
      '</div><div id="vtUserErr" class="vt-err"></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button id="vtUserSave">Guardar</button>' +
      '<button class="ghost" id="vtUserCancel">Cancelar edici&oacute;n</button></div>';
    abrirModal('Vendedores y accesos', html, function () {
      $('vtUserSave').onclick = guardarUsuario;
      $('vtUserCancel').onclick = limpiarUsuario;
      pintarUsuarios();
    });
  }

  function pintarUsuarios() {
    api('GET', '/api/users').then(function (res) {
      if (!res.ok) return;
      st.usuarios = res.data.users || [];
      var t = $('vtUsersTable'); if (!t) return;
      t.innerHTML = '<tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Acciones</th></tr>';
      st.usuarios.forEach(function (u) {
        var tr = document.createElement('tr');
        tr.innerHTML = '<td>' + esc(u.name) + (u.id === me().id ? ' (tú)' : '') + '</td>' +
          '<td>' + esc(u.username) + '</td><td>' + esc(ROLE_LABEL[u.role] || u.role) + '</td>' +
          '<td><button class="ghost small" data-edit="' + esc(u.id) + '">Editar</button> ' +
          '<button class="ghost small" data-pass="' + esc(u.id) + '">Clave</button>' +
          (u.id !== me().id ? ' <button class="ghost small" data-del="' + esc(u.id) + '">Retirar</button>' : '') + '</td>';
        t.appendChild(tr);
      });
      t.querySelectorAll('[data-edit]').forEach(function (b) { b.onclick = function () { editarUsuario(b.getAttribute('data-edit')); }; });
      t.querySelectorAll('[data-pass]').forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute('data-pass');
          var p = prompt('Nueva contraseña para este usuario:');
          if (!p) return;
          api('PUT', '/api/users/' + id, { password: p }).then(function (r) { toast(r.ok ? 'Contraseña actualizada.' : (r.data.error || 'No se pudo cambiar')); });
        };
      });
      t.querySelectorAll('[data-del]').forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute('data-del');
          var u = st.usuarios.find(function (x) { return x.id === id; });
          if (!confirm('Retirar a ' + (u ? u.name : id) + ' y sus actividades?')) return;
          api('DELETE', '/api/users/' + id).then(function (r) {
            if (r.ok) { pintarUsuarios(); RB.loadRows(); } else toast(r.data.error || 'No se pudo retirar');
          });
        };
      });
      llenarSupervisores();
    });
  }

  function llenarSupervisores(seleccion) {
    var sel = $('vtUSup'); if (!sel) return;
    sel.innerHTML = st.usuarios.filter(function (u) { return u.id !== st.editUserId; }).map(function (u) {
      return '<option value="' + esc(u.id) + '">' + esc(u.name) + ' (' + esc(ROLE_LABEL[u.role] || u.role) + ')</option>';
    }).join('');
    if (seleccion) Array.prototype.forEach.call(sel.options, function (o) { o.selected = seleccion.indexOf(o.value) >= 0; });
  }

  function editarUsuario(id) {
    var u = st.usuarios.find(function (x) { return x.id === id; }); if (!u) return;
    st.editUserId = id;
    $('vtUserFormTitle').textContent = 'Editar: ' + u.name;
    setVal('vtUNombre', u.name); setVal('vtUUsuario', u.username); setVal('vtUPass', '');
    setVal('vtURol', u.role);
    llenarSupervisores(u.supervisorIds || (u.supervisorId ? [u.supervisorId] : []));
    error('vtUserErr', '');
  }

  function limpiarUsuario() {
    st.editUserId = null;
    $('vtUserFormTitle').textContent = 'Nuevo usuario';
    ['vtUNombre', 'vtUUsuario', 'vtUPass'].forEach(function (id) { setVal(id, ''); });
    setVal('vtURol', 'retail');
    llenarSupervisores();
    error('vtUserErr', '');
  }

  function guardarUsuario() {
    error('vtUserErr', '');
    var sups = [];
    var sel = $('vtUSup');
    if (sel) Array.prototype.forEach.call(sel.selectedOptions, function (o) { sups.push(o.value); });
    var body = { name: val('vtUNombre'), username: val('vtUUsuario'), role: $('vtURol').value, supervisorIds: sups };
    var p = val('vtUPass');
    if (!body.name || !body.username) { error('vtUserErr', 'Nombre y usuario son obligatorios.'); return; }
    if (!st.editUserId && !p) { error('vtUserErr', 'La contraseña es obligatoria para un usuario nuevo.'); return; }
    if (p) body.password = p;
    var url = st.editUserId ? '/api/users/' + st.editUserId : '/api/users';
    api(st.editUserId ? 'PUT' : 'POST', url, body).then(function (r) {
      if (!r.ok) { error('vtUserErr', r.data.error || 'No se pudo guardar'); return; }
      error('vtUserErr', 'Usuario guardado.', true);
      limpiarUsuario();
      pintarUsuarios();
      RB.loadRows();
    });
  }

  // ------------------------------------------------------------------
  // INCENTIVOS: campañas, condiciones, carga de ventas, aprobación y pago
  // ------------------------------------------------------------------
  function cargarIncentivos(cb) {
    var u = me();
    if (!u || ['admin', 'supervisor', 'coordinador', 'retail', 'kam', 'promotor'].indexOf(u.role) < 0) {
      if (cb) cb(); return;
    }
    api('GET', '/api/campanas').then(function (rc) {
      if (rc.ok) {
        st.incCampanas = rc.data.campanas || [];
        if (!st.incCampanas.some(function (c) { return c.id === st.incCampanaId; })) {
          st.incCampanaId = st.incCampanas.length ? st.incCampanas[0].id : '';
        }
      }
      // Se traen TODAS las ventas y TODOS los bonos: la campaña activa solo
      // filtra la tabla de detalle, pero el consolidado debe incluir el mes
      // completo (varias campañas + bonos de activación).
      return api('GET', '/api/incentivos');
    }).then(function (rv) {
      if (rv && rv.ok) {
        st.incVentas = rv.data.ventas || [];
        st.incBonos = rv.data.bonos || [];
        st.incPuedeAprobar = !!rv.data.puedeAprobar;
        st.incPuedeExportar = !!rv.data.puedeExportar;
      }
      if (cb) cb();
    });
  }

  function campanaActual() {
    return st.incCampanas.filter(function (c) { return c.id === st.incCampanaId; })[0] || null;
  }

  function renderIncentivos(container) {
    var u = me();
    if (!u) return;
    var camp = campanaActual();
    var esJefe = esJefeInc(), esCoordi = esCoord();
    var puedeCargar = esVendedor(u) || esJefe;
    // Detalle: solo la campaña seleccionada. Consolidado: TODAS las campañas
    // visibles + los bonos de activación del Plan de mes.
    var incVista = st.incVentas.filter(function (v) { return v.campanaId === st.incCampanaId; });
    var totalCampanas = st.incVentas.reduce(function (a, v) {
      return a + (Number(v.incentivoVendedor) || 0) + (Number(v.incentivoPromotor) || 0);
    }, 0);
    var misBonos = st.incBonos.filter(function (b) {
      return esJefe || esCoordi || b.ownerId === u.id || b.promotorId === u.id;
    });
    var totalBonos = misBonos.reduce(function (a, b) {
      return a + (Number(b.incentivoVendedor) || 0);
    }, 0);

    var html = '<div class="card" style="margin-bottom:14px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
      '<div><h2 style="margin:0;font-size:17px">Campañas de incentivo</h2>' +
      '<div class="muted" style="font-size:12px;margin-top:3px">' +
      (esJefe ? 'Configura campañas, aprueba ventas y registra pagos' :
        esCoordi ? 'Consulta y exporta para liquidar incentivos' :
          'Registra tus ventas y consulta tus incentivos') + '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      (st.incPuedeExportar ? '<button class="ghost small" id="vtIncExport">Exportar Excel</button>' : '') +
      (esJefe && camp ? '<button class="ghost small" id="vtIncRecalc" title="Recalcula el reparto de las ventas aún no liquidadas">Recalcular incentivos</button>' : '') +
      (esJefe ? '<button class="ghost small" id="vtIncNueva">+ Nueva campaña</button>' : '') +
      '</div></div>';

    html += '<div class="vt-inc-cond vt-inc-consolidado" style="border-left-color:#E79A45;background:#FFF9F2">' +
      '<div class="vt-inc-cond-hd" style="color:#7A3B06">Mi incentivo consolidado</div>' +
      '<div class="vt-kpis" style="grid-template-columns:repeat(3,1fr)">' +
      '<div class="vt-kpi"><span>Ventas de campaña</span><b>' + money(totalCampanas) + '</b><small>Todas tus campañas visibles</small></div>' +
      '<div class="vt-kpi"><span>Bonos de activación</span><b>' + money(totalBonos) + '</b><small>' + misBonos.length + ' bono(s) del Plan de mes</small></div>' +
      '<div class="vt-kpi"><span>Total consolidado</span><b>' + money(totalCampanas + totalBonos) + '</b><small>Pendiente / aprobado / pagado</small></div>' +
      '</div></div>';

    if (!st.incCampanas.length) {
      html += '<div class="muted" style="padding:24px 4px;text-align:center">' +
        'No hay campañas activas. ' + (esJefe ? 'Crea una para empezar.' : 'Espera a que el supervisor publique una.') + '</div></div>';
      container.innerHTML = html;
      if ($('vtIncNueva')) $('vtIncNueva').onclick = function () { abrirCampana(); };
      return;
    }

    html += '<div style="margin-top:14px"><label style="font-size:12px">Campaña</label>' +
      '<select id="vtIncSelCamp" style="max-width:420px">' + st.incCampanas.map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (c.id === st.incCampanaId ? ' selected' : '') + '>' +
          esc(c.nombre) + ' · ' + fmtFecha(c.fechaInicio) + ' a ' + fmtFecha(c.fechaFin) + (c.activa ? '' : ' (cerrada)') + '</option>';
      }).join('') + '</select></div>';

    if (camp) {
      // CONDICIONES: visible para TODOS los participantes, tal como pidió el usuario.
      html += '<div class="vt-inc-cond" style="margin-top:14px">' +
        '<div class="vt-inc-cond-hd">Condiciones de la campaña</div>' +
        '<div class="vt-inc-cond-grid">' +
        '<div><span class="k">Vigencia</span><span class="v">' + fmtFecha(camp.fechaInicio) + ' a ' + fmtFecha(camp.fechaFin) + '</span></div>' +
        '<div><span class="k">Estado</span><span class="v">' + (camp.activa ? 'Activa' : 'Cerrada') + '</span></div>' +
        '</div>';
      if (camp.condiciones) {
        html += '<div class="vt-inc-cond-text">' + esc(camp.condiciones).replace(/\n/g, '<br>') + '</div>';
      }
      html += '<div class="vt-inc-prod-hd">Productos en campaña</div>' +
        '<div class="vt-inc-prods">' + (camp.productos || []).map(function (p) {
          return '<div class="vt-inc-prod"><b>' + esc(p.nombre) + '</b>' +
            '<span>Base ' + money(p.precioBase) + ' / ' + esc(p.unidad) + '</span></div>';
        }).join('') + '</div>';

      var part = (camp.participantes || []).filter(function (p) { return p.vendedorId === u.id; })[0];
      if (part) {
        html += '<div class="vt-inc-mipart">Tu reparto: <b>' + esc(part.pctVendedor) + '%</b> vendedor' +
          (part.promotorNombre ? ' · <b>' + esc(part.pctPromotor) + '%</b> promotor (' + esc(part.promotorNombre) + ')' : '') + '</div>';
      }
      // El reparto de los DEMAS participantes es información interna: solo lo
      // ven supervisor/admin y coordinador (quienes liquidan). El
      // representante ve exclusivamente SU reparto, nunca el de sus compañeros.
      if (esJefe || esCoordi) {
        html += '<div class="vt-inc-prod-hd">Reparto de la campaña</div><div class="vt-inc-prods">' +
          (camp.participantes || []).map(function (p) {
            return '<div class="vt-inc-prod"><b>' + esc(p.vendedorNombre || '—') + '</b>' +
              '<span>' + esc(p.pctVendedor) + '% vendedor' +
              (p.promotorNombre ? ' · ' + esc(p.pctPromotor) + '% ' + esc(p.promotorNombre) : '') + '</span></div>';
          }).join('') + '</div>';
      }
      html += '</div>';

      if (esJefe) {
        html += '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">' +
          '<button class="ghost small" id="vtIncEditar">Editar campaña</button>' +
          (camp.activa ? '<button class="ghost small" id="vtIncCerrar">Cerrar campaña</button>' :
            '<button class="ghost small" id="vtIncAbrir">Reabrir campaña</button>') + '</div>';
      }
    }

    if (puedeCargar && camp && camp.activa) {
      html += '<div class="card" style="margin-top:14px">' +
        '<h3 style="margin:0 0 10px;font-size:15px">Registrar venta</h3>' +
        '<div class="grid">' +
        (esJefe ? '<div><label>Representante</label><select id="vtIncOwner">' +
          (camp.participantes || []).map(function (p) {
            return '<option value="' + esc(p.vendedorId) + '">' + esc(p.vendedorNombre || '—') + '</option>';
          }).join('') + '</select></div>' : '') +
        '<div><label>Cliente</label><div class="ac-wrap"><input id="vtIncCliente" autocomplete="off" placeholder="Nombre del cliente">' +
        '<div id="vtIncClienteMenu" class="ac-menu hide"></div></div></div>' +
        '<div><label>Fecha de la venta</label><input type="date" id="vtIncFecha" value="' + (camp ? camp.fechaInicio : '') + '"></div>' +
        '<div><label>Producto</label><select id="vtIncProducto">' + (camp.productos || []).map(function (p) {
          return '<option value="' + esc(p.nombre) + '">' + esc(p.nombre) + ' (' + esc(p.unidad) + ')</option>';
        }).join('') + '</select></div>' +
        '<div><label>Cantidad (<span id="vtIncUni">' + esc((camp.productos[0] || {}).unidad || 'kg') + '</span>)</label>' +
        '<input type="number" id="vtIncCant" min="0" step="0.01" placeholder="0"></div>' +
        '<div><label>Precio base (US$/' + esc((camp.productos[0] || {}).unidad || 'kg') + ')</label>' +
        '<input id="vtIncBase" readonly value="' + Number(camp.productos[0].precioBase || 0).toFixed(2) + '" style="background:#F1F5F3"></div>' +
        '<div><label>Precio facturado sin IGV (US$/' + esc((camp.productos[0] || {}).unidad || 'kg') + ')</label>' +
        '<input type="number" id="vtIncFact" min="0" step="0.01" placeholder="0.00"></div>' +
        '<div style="grid-column:1/-1"><label>Observaciones</label><input id="vtIncObs" placeholder="Opcional"></div>' +
        '</div><div id="vtIncErr" class="vt-err"></div>' +
        '<div id="vtIncPreview" class="vt-inc-preview hide"></div>' +
        '<button id="vtIncGuardar" style="margin-top:10px">Guardar venta (pendiente de aprobación)</button>' +
        '</div>';
    }

    // Resumen de la campaña: totales por persona y estado de pago.
    var selector = esJefe ? '' : '';
    var porPersona = {};
    incVista.forEach(function (v) {
      var k = v.ownerId;
      if (!porPersona[k]) porPersona[k] = { nombre: v.ownerNombre || '—', n: 0, utilidad: 0, ven: 0, pro: 0, aprobadas: 0, pagadas: 0, pendiente: 0 };
      var g = porPersona[k]; g.n++; g.utilidad += Number(v.utilidad) || 0;
      g.ven += Number(v.incentivoVendedor) || 0; g.pro += Number(v.incentivoPromotor) || 0;
      if (v.estado === 'Aprobado') g.aprobadas++;
      if (v.pagado) g.pagadas++;
      else if (v.estado === 'Aprobado') g.pendiente += Number(v.incentivoVendedor) || 0;
    });
    var nombres = Object.keys(porPersona).sort(function (a, b) { return porPersona[a].nombre.localeCompare(porPersona[b].nombre, 'es'); });

    html += '<div class="card" style="margin-top:14px"><h3 style="margin:0 0 10px;font-size:15px">Detalle de ventas</h3>';
    if (!incVista.length) {
      html += '<div class="muted">No hay ventas registradas en esta campaña.</div>';
    } else {
      html += '<div style="overflow-x:auto"><table class="vt-inc-tbl"><thead><tr>' +
        '<th>Fecha</th><th>Vendedor</th><th>Promotor</th><th>Cliente</th><th>Producto</th>' +
        '<th>Cant.</th><th>Base</th><th>Facturado</th><th>Utilidad</th><th>Inc. vendedor</th>' +
        '<th>Inc. promotor</th><th>Estado</th><th>Motivo de rechazo</th><th>Pago</th>' + (st.incPuedeAprobar || incVista.some(function (v) { return v.ownerId === u.id; }) ? '<th></th>' : '') +
        '</tr></thead><tbody>';
      incVista.forEach(function (v) {
        var puedeBorrar = st.incPuedeAprobar || (v.ownerId === u.id && v.estado === 'Pendiente');
        html += '<tr>' +
          '<td>' + fmtFecha(v.fecha) + '</td><td>' + esc(v.ownerNombre || '—') + '</td>' +
          '<td>' + esc(v.promotorNombre || '—') + '</td><td>' + esc(v.cliente) + '</td>' +
          '<td>' + esc(v.producto) + '</td><td>' + Number(v.cantidad || 0).toLocaleString('en-US') + ' ' + esc(v.unidad || '') + '</td>' +
          '<td>' + money(v.precioBase) + '</td><td>' + money(v.precioFacturado) + '</td>' +
          '<td>' + money(v.utilidad) + '</td><td><b>' + money(v.incentivoVendedor) + '</b></td>' +
          '<td><b>' + money(v.incentivoPromotor) + '</b></td>' +
          '<td><span class="vt-inc-estado ' + esc(v.estado.toLowerCase()) + '">' + esc(v.estado) + '</span></td>' +
          '<td>' + (v.motivoRechazo ? esc(v.motivoRechazo) : '—') + '</td>' +
          '<td>' + (v.pagado ? fmtFecha(v.fechaPago) : '—') + '</td>' +
          '<td>' + (st.incPuedeAprobar && v.estado !== 'Aprobado' && !v.pagado ?
            '<button class="small" data-inc-apr="' + esc(v.id) + '">Aprobar</button> ' +
            '<button class="ghost small" data-inc-rech="' + esc(v.id) + '">Rechazar</button> ' : '') +
            (puedeBorrar && !v.pagado ? '<button class="ghost small" data-inc-del="' + esc(v.id) + '">Borrar</button>' : '') + '</td>' +
          '</tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';

    // Bonos de activación: mismo ciclo Pendiente → Aprobado → Pagado, pero
    // con origen "Plan de mes" y liquidación separada de las campañas.
    html += '<div class="card" style="margin-top:14px"><h3 style="margin:0 0 10px;font-size:15px">Bonos de activación (Plan de mes)</h3>';
    if (!misBonos.length) {
      html += '<div class="muted">Aún no hay bonos de activación. Se generan al crear las actividades del Plan de mes.</div>';
    } else {
      html += '<div style="overflow-x:auto"><table class="vt-inc-tbl"><thead><tr>' +
        '<th>Fecha</th><th>Representante</th><th>Cliente</th><th>Producto</th><th>Mecánica</th>' +
        '<th>Monto</th><th>Estado</th><th>Pago</th>' + (st.incPuedeAprobar ? '<th></th>' : '') + '</tr></thead><tbody>';
      misBonos.forEach(function (b) {
        var puedeBorrarBono = st.incPuedeAprobar || (b.ownerId === u.id && b.estado === 'Pendiente');
        html += '<tr><td>' + fmtFecha(b.fecha) + '</td><td>' + esc(b.ownerNombre || '—') + '</td>' +
          '<td>' + esc(b.cliente || '') + '</td><td>' + esc(b.producto || '') + '</td>' +
          '<td>' + esc(b.mecanica || 'Promoción') + '</td><td><b>' + money(b.incentivoVendedor) + '</b></td>' +
          '<td><span class="vt-inc-estado ' + esc(String(b.estado || '').toLowerCase()) + '">' + esc(b.estado || 'Pendiente') + '</span></td>' +
          '<td>' + (b.pagado ? fmtFecha(b.fechaPago) : '—') + '</td>' +
          '<td>' + (st.incPuedeAprobar && b.estado !== 'Aprobado' && !b.pagado ?
            '<button class="small" data-inc-apr="' + esc(b.id) + '">Aprobar</button> ' +
            '<button class="ghost small" data-inc-rech="' + esc(b.id) + '">Rechazar</button> ' : '') +
            (puedeBorrarBono && !b.pagado ? '<button class="ghost small" data-inc-del="' + esc(b.id) + '">Borrar</button>' : '') + '</td></tr>';
      });
      html += '</tbody></table></div>';
      if (st.incPuedeAprobar) {
        var bonosAprobados = misBonos.filter(function (b) { return b.estado === 'Aprobado' && !b.pagado; });
        var porDueno = {};
        bonosAprobados.forEach(function (b) { porDueno[b.ownerId] = b.ownerNombre || '—'; });
        var llaves = Object.keys(porDueno);
        if (llaves.length) {
          html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">' + llaves.map(function (k) {
            return '<button class="ghost small" data-inc-pagar-bono="' + esc(k) + '">Registrar pago de bonos · ' + esc(porDueno[k]) + '</button>';
          }).join('') + '</div>';
        }
      }
    }
    html += '</div>';

    // Resumen por persona (para liquidar): solo jefe y coordinador. El
    // representante ve su propia tabla de ventas, no un resumen agregado.
    if ((esJefe || esCoordi) && nombres.length) {
      html += '<div class="card" style="margin-top:14px"><h3 style="margin:0 0 10px;font-size:15px">Resumen por representante</h3>' +
        '<div style="overflow-x:auto"><table class="vt-inc-tbl"><thead><tr>' +
        '<th>Representante</th><th>Ventas</th><th>Utilidad</th><th>Inc. vendedor</th><th>Inc. promotor</th>' +
        '<th>Aprobadas</th><th>Pagadas</th><th>Pendiente de pago</th>' + (esJefe ? '<th></th>' : '') + '</tr></thead><tbody>';
      nombres.forEach(function (k) {
        var g = porPersona[k];
        html += '<tr><td>' + esc(g.nombre) + '</td><td>' + g.n + '</td><td>' + money(g.utilidad) + '</td>' +
          '<td>' + money(g.ven) + '</td><td>' + money(g.pro) + '</td><td>' + g.aprobadas + '</td><td>' + g.pagadas + '</td>' +
          '<td>' + money(g.pendiente) + '</td>' +
          (esJefe ? '<td><button class="small" data-inc-pagar="' + esc(k) + '">Registrar pago</button></td>' : '') + '</tr>';
      });
      html += '</tbody></table></div></div>';
    }

    container.innerHTML = html;

    // --- Eventos ---
    $('vtIncSelCamp').onchange = function () {
      st.incCampanaId = this.value; st.incVentas = [];
      cargarIncentivos(function () { renderIncentivos(container); });
    };
    if ($('vtIncNueva')) $('vtIncNueva').onclick = function () { abrirCampana(); };
    if ($('vtIncEditar')) $('vtIncEditar').onclick = function () { abrirCampana(camp); };
    if ($('vtIncCerrar')) $('vtIncCerrar').onclick = function () { cambiarActiva(camp, false, container); };
    if ($('vtIncAbrir')) $('vtIncAbrir').onclick = function () { cambiarActiva(camp, true, container); };
    if ($('vtIncExport')) $('vtIncExport').onclick = function () { exportarIncentivos(camp); };
    if ($('vtIncRecalc')) $('vtIncRecalc').onclick = function () {
      if (!window.confirm('¿Recalcular el reparto de las ventas NO pagadas de "' + (camp ? camp.nombre : '') + '" con el porcentaje vigente? Las ya liquidadas no cambian.')) return;
      api('POST', '/api/incentivos/recalcular', { campanaId: camp.id }).then(function (r) {
        if (!r.ok) { toast(r.data && r.data.error || 'No se pudo recalcular'); return; }
        toast((r.data.recalculadas || 0) + ' venta(s) recalculadas');
        cargarIncentivos(function () { renderIncentivos(container); });
      });
    };

    if (puedeCargar && camp && camp.activa) {
      if (window.RainbowClientes) RainbowClientes.adjuntar($('vtIncCliente'));
      var producto = $('vtIncProducto');
      function syncProducto() {
        var p = (camp.productos || []).filter(function (x) { return x.nombre === producto.value; })[0];
        if (!p) return;
        setVal('vtIncBase', Number(p.precioBase || 0).toFixed(2));
        setVal('vtIncUni', p.unidad);
        previewInc();
      }
      producto.onchange = syncProducto;
      ['vtIncCant', 'vtIncFact'].forEach(function (id) { $(id).oninput = previewInc; });
      $('vtIncGuardar').onclick = function () { guardarVentaInc(container); };
      syncProducto();
    }

    container.querySelectorAll('[data-inc-apr],[data-inc-rech],[data-inc-del],[data-inc-pagar],[data-inc-pagar-bono]').forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.incApr) cambiarEstado(b.dataset.incApr, 'aprobar', container, '');
        else if (b.dataset.incRech) abrirRechazo(b.dataset.incRech, container);
        else if (b.dataset.incDel) borrarVenta(b.dataset.incDel, container);
        else if (b.dataset.incPagar) abrirPago(b.dataset.incPagar, container);
        else if (b.dataset.incPagarBono) abrirPago(b.dataset.incPagarBono, container, '__bonos__');
      };
    });
  }

  function previewInc() {
    var box = $('vtIncPreview'); if (!box) return;
    var cant = Number(val('vtIncCant')) || 0, fact = Number(val('vtIncFact')) || 0, base = Number(val('vtIncBase')) || 0;
    if (!cant || !fact) { box.classList.add('hide'); return; }
    var util = Math.max(0, Math.round((fact - base) * 100) / 100) * cant;
    box.classList.remove('hide');
    box.innerHTML = 'Utilidad estimada: <b>' + money(util) + '</b> · El incentivo exacto se calcula al guardar con el reparto de la campaña.';
  }

  function guardarVentaInc(container) {
    var camp = campanaActual(); if (!camp) return;
    var cuerpo = {
      campanaId: camp.id, cliente: val('vtIncCliente'), fecha: val('vtIncFecha'),
      producto: val('vtIncProducto'), cantidad: val('vtIncCant'), precioFacturado: val('vtIncFact'),
      observaciones: val('vtIncObs')
    };
    if ($('vtIncOwner')) cuerpo.ownerId = $('vtIncOwner').value;
    if (!cuerpo.cliente || !cuerpo.fecha || !cuerpo.cantidad || !cuerpo.precioFacturado) {
      error('vtIncErr', 'Completa cliente, fecha, cantidad y precio facturado.'); return;
    }
    error('vtIncErr', 'Guardando...', true);
    api('POST', '/api/incentivos', cuerpo).then(function (r) {
      if (!r.ok) { error('vtIncErr', (r.data && r.data.error) || 'No se pudo guardar'); return; }
      toast('Venta registrada. Queda pendiente de aprobación.');
      cargarIncentivos(function () { renderIncentivos(container); });
    });
  }

  function cambiarEstado(id, accion, container, motivo) {
    var body = accion === 'rechazar' ? { motivo: motivo || '' } : {};
    api('PUT', '/api/incentivos/' + encodeURIComponent(id) + '/' + accion, body).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo actualizar'); return; }
      toast(accion === 'aprobar' ? 'Venta aprobada' : 'Venta rechazada');
      cargarIncentivos(function () { renderIncentivos(container); });
    });
  }

  function abrirRechazo(id, container) {
    var venta = st.incVentas.filter(function (v) { return v.id === id; })[0] || {};
    var html = '<p>Rechazando la venta de <b>' + esc(venta.ownerNombre || '—') + '</b> · ' +
      esc(venta.cliente || '') + ' · ' + money(venta.utilidad) + ' de utilidad.</p>' +
      '<div><label>Motivo del rechazo (obligatorio)</label>' +
      '<textarea id="vtRechMotivo" rows="3" maxlength="500" placeholder="Ej: El precio facturado no coincide con la factura"></textarea></div>' +
      '<div id="vtRechErr" class="vt-err"></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button id="vtRechSave">Confirmar rechazo</button>' +
      '<button class="ghost" id="vtRechCancel">Cancelar</button></div>';
    abrirModal('Rechazar venta', html, function () {
      $('vtRechCancel').onclick = cerrarModal;
      $('vtRechSave').onclick = function () {
        var motivo = val('vtRechMotivo');
        if (!motivo) { error('vtRechErr', 'Escribe el motivo del rechazo.'); return; }
        error('vtRechErr', 'Rechazando...', true);
        cambiarEstado(id, 'rechazar', container, motivo);
        cerrarModal();
      };
    });
  }

  function borrarVenta(id, container) {
    if (!window.confirm('¿Borrar esta venta? Esta acción no se puede deshacer.')) return;
    api('DELETE', '/api/incentivos/' + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo borrar'); return; }
      toast('Venta borrada');
      cargarIncentivos(function () { renderIncentivos(container); });
    });
  }

  function cambiarActiva(camp, activa, container) {
    api('PUT', '/api/campanas/' + encodeURIComponent(camp.id), { activa: activa }).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo actualizar'); return; }
      toast(activa ? 'Campaña reabierta' : 'Campaña cerrada');
      cargarIncentivos(function () { renderIncentivos(container); });
    });
  }

  function abrirCampana(camp) {
    var esNueva = !camp;
    var vendedores = st.usuarios.filter(function (x) { return esVendedor(x); });
    var promotores = st.usuarios.filter(function (x) { return x.role === 'promotor'; });
    var parts = camp && camp.participantes ? camp.participantes : [];
    var html = '<div class="grid">' +
      '<div><label>Nombre de la campaña</label><input id="vtCampNom" value="' + esc(camp ? camp.nombre : '') + '"></div>' +
      '<div><label>Fecha de inicio</label><input type="date" id="vtCampIni" value="' + esc(camp ? camp.fechaInicio : hoy()) + '"></div>' +
      '<div><label>Fecha de fin</label><input type="date" id="vtCampFin" value="' + esc(camp ? camp.fechaFin : hoy()) + '"></div>' +
      '<div style="grid-column:1/-1"><label>Condiciones (visibles para los representantes)</label>' +
      '<textarea id="vtCampCond" rows="4" placeholder="Ej. El incentivo se calcula sobre la diferencia entre precio facturado y precio base. Se paga quincenal.">' + esc(camp ? camp.condiciones : '') + '</textarea></div>' +
      '</div><h3 style="margin:16px 0 8px;font-size:14px">Productos y precios base</h3>' +
      '<div id="vtCampProds"></div><button class="ghost small" id="vtCampAddProd">+ Producto</button>' +
      '<h3 style="margin:16px 0 8px;font-size:14px">Representantes y reparto</h3>' +
      '<div id="vtCampParts"></div><button class="ghost small" id="vtCampAddPart">+ Representante</button>' +
      '<div id="vtCampErr" class="vt-err"></div>' +
      '<button id="vtCampSave" style="margin-top:12px">' + (esNueva ? 'Crear campaña' : 'Guardar cambios') + '</button>';
    abrirModal(esNueva ? 'Nueva campaña de incentivo' : 'Editar campaña', html, function () {
      function filaProd(p) {
        var d = document.createElement('div');
        d.className = 'vt-camp-row';
        d.innerHTML = '<input class="vt-p-nom" placeholder="Producto" value="' + esc(p ? p.nombre : '') + '">' +
          '<select class="vt-p-uni"><option value="kg"' + (p && p.unidad === 'kg' ? ' selected' : '') + '>kg</option>' +
          '<option value="L"' + (!p || p.unidad === 'L' ? ' selected' : '') + '>L</option></select>' +
          '<input class="vt-p-base" type="number" min="0" step="0.01" placeholder="Precio base" value="' + (p ? Number(p.precioBase || 0) : '') + '">' +
          '<button class="ghost small vt-p-del">×</button>';
        d.querySelector('.vt-p-del').onclick = function () { d.remove(); };
        $('vtCampProds').appendChild(d);
      }
      (camp && camp.productos ? camp.productos : [{}]).forEach(filaProd);
      $('vtCampAddProd').onclick = function () { filaProd({}); };

      function filaPart(p) {
        var d = document.createElement('div');
        d.className = 'vt-camp-row';
        d.innerHTML = '<select class="vt-q-ven"><option value="">Representante</option>' +
          vendedores.map(function (x) {
            return '<option value="' + esc(x.id) + '"' + (p && p.vendedorId === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>';
          }).join('') + '</select>' +
          '<select class="vt-q-pro"><option value="">Sin promotor</option>' +
          promotores.map(function (x) {
            return '<option value="' + esc(x.id) + '"' + (p && p.promotorId === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>';
          }).join('') + '</select>' +
          '<input class="vt-q-pct" type="number" min="0" max="100" step="1" title="% vendedor" value="' + (p ? p.pctVendedor : 50) + '">' +
          '<button class="ghost small vt-q-del">×</button>';
        d.querySelector('.vt-q-del').onclick = function () { d.remove(); };
        var pro = d.querySelector('.vt-q-pro'), pct = d.querySelector('.vt-q-pct');
        function syncPct() {
          if (!pro.value) { pct.value = 100; pct.disabled = true; }
          else { pct.disabled = false; if (pct.value === '100' || pct.value === '') pct.value = 50; }
        }
        pro.onchange = syncPct; syncPct();
        $('vtCampParts').appendChild(d);
      }
      (parts.length ? parts : [{}]).forEach(filaPart);
      $('vtCampAddPart').onclick = function () { filaPart({}); };

      $('vtCampSave').onclick = function () {
        var productos = Array.prototype.map.call($('vtCampProds').children, function (d) {
          return { nombre: d.querySelector('.vt-p-nom').value.trim(), unidad: d.querySelector('.vt-p-uni').value,
            precioBase: d.querySelector('.vt-p-base').value };
        }).filter(function (p) { return p.nombre; });
        var participantes = Array.prototype.map.call($('vtCampParts').children, function (d) {
          var proId = d.querySelector('.vt-q-pro').value;
          return { vendedorId: d.querySelector('.vt-q-ven').value, promotorId: proId,
            pctVendedor: proId ? d.querySelector('.vt-q-pct').value : 100 };
        }).filter(function (p) { return p.vendedorId; });
        var body = { nombre: val('vtCampNom'), fechaInicio: val('vtCampIni'), fechaFin: val('vtCampFin'),
          condiciones: val('vtCampCond'), productos: productos, participantes: participantes };
        if (!body.nombre || !body.fechaInicio || !body.fechaFin || !productos.length || !participantes.length) {
          error('vtCampErr', 'Completa nombre, fechas, al menos un producto y un representante.'); return;
        }
        var ruta = esNueva ? '/api/campanas' : '/api/campanas/' + encodeURIComponent(camp.id);
        api(esNueva ? 'POST' : 'PUT', ruta, body).then(function (r) {
          if (!r.ok) { error('vtCampErr', (r.data && r.data.error) || 'No se pudo guardar'); return; }
          cerrarModal(); toast(esNueva ? 'Campaña creada' : 'Campaña actualizada');
          if (esNueva && r.data && r.data.campana) st.incCampanaId = r.data.campana.id;
          cargarIncentivos(function () { renderIncentivos($('viewContainer')); });
        });
      };
    });
  }

  function abrirPago(ownerId, container, grupo) {
    var esBonos = grupo === '__bonos__';
    var camp = campanaActual();
    if (!esBonos && !camp) return;
    var fuente = esBonos ? st.incBonos : st.incVentas;
    var nombre = (fuente.filter(function (v) { return v.ownerId === ownerId; })[0] || {}).ownerNombre || ownerId;
    var html = '<p>Se marcarán como <b>pagados</b> todos los ' +
      (esBonos ? 'bonos de activación aprobados' : 'ventas aprobadas') +
      ' de <b>' + esc(nombre) + '</b> pendientes de pago' +
      (esBonos ? '.' : ' en esta campaña.') + '</p>' +
      '<div><label>Fecha de bonificación / pago</label><input type="date" id="vtPagoFecha" value="' + hoy() + '"></div>' +
      '<div id="vtPagoErr" class="vt-err"></div><button id="vtPagoSave" style="margin-top:12px">Registrar pago</button>';
    abrirModal('Registrar pago', html, function () {
      $('vtPagoSave').onclick = function () {
        api('POST', '/api/incentivos/pagar', {
          campanaId: esBonos ? '__bonos__' : camp.id,
          ownerId: ownerId, fechaPago: val('vtPagoFecha')
        }).then(function (r) {
          if (!r.ok) { error('vtPagoErr', (r.data && r.data.error) || 'No se pudo registrar'); return; }
          cerrarModal(); toast((r.data.pagadas || 0) + ' ' + (esBonos ? 'bono(s)' : 'venta(s)') + ' marcados como pagados');
          cargarIncentivos(function () { renderIncentivos(container); });
        });
      };
    });
  }

  function exportarIncentivos(camp) {
    if (typeof RainbowXLSX === 'undefined') { toast('No se pudo cargar el generador de Excel.'); return; }
    var colsDet = [
      { label: 'Campaña', width: 28, type: 'text' }, { label: 'Fecha', width: 14, type: 'date' },
      { label: 'Vendedor', width: 24, type: 'text' }, { label: 'Promotor', width: 24, type: 'text' },
      { label: 'Cliente', width: 32, type: 'text' }, { label: 'Producto', width: 24, type: 'text' },
      { label: 'Cantidad', width: 12, type: 'number' }, { label: 'Unidad', width: 10, type: 'text' },
      { label: 'Precio base', width: 16, type: 'money' }, { label: 'Precio facturado', width: 18, type: 'money' },
      { label: 'Utilidad', width: 16, type: 'money' }, { label: 'Inc. vendedor', width: 16, type: 'money' },
      { label: 'Inc. promotor', width: 16, type: 'money' }, { label: 'Estado', width: 14, type: 'text' },
      { label: 'Motivo de rechazo', width: 32, type: 'text' },
      { label: 'Fecha de pago', width: 16, type: 'text' }, { label: 'Observaciones', width: 30, type: 'text' }
    ];
    var incVista = st.incVentas.filter(function (v) { return v.campanaId === camp.id; });
    var det = incVista.map(function (v) {
      return [v.campanaNombre || '', fmtFecha(v.fecha), v.ownerNombre || '', v.promotorNombre || '',
        v.cliente || '', v.producto || '', Number(v.cantidad) || 0, v.unidad || '',
        Number(v.precioBase) || 0, Number(v.precioFacturado) || 0, Number(v.utilidad) || 0,
        Number(v.incentivoVendedor) || 0, Number(v.incentivoPromotor) || 0, v.estado || '',
        v.motivoRechazo || '', v.pagado ? fmtFecha(v.fechaPago) : 'Pendiente', v.observaciones || ''];
    });
    var porPersona = {};
    incVista.forEach(function (v) {
      var k = v.ownerId;
      if (!porPersona[k]) porPersona[k] = { nombre: v.ownerNombre || '—', n: 0, u: 0, ven: 0, pro: 0 };
      var g = porPersona[k]; g.n++; g.u += Number(v.utilidad) || 0;
      g.ven += Number(v.incentivoVendedor) || 0; g.pro += Number(v.incentivoPromotor) || 0;
    });
    var pagos = Object.keys(porPersona).sort().map(function (k) {
      var g = porPersona[k];
      return [g.nombre, g.n, g.u, g.ven, g.pro, g.ven + g.pro];
    });
    var colsPago = [
      { label: 'Representante', width: 26, type: 'text' }, { label: 'Ventas', width: 12, type: 'number' },
      { label: 'Utilidad total', width: 18, type: 'money' }, { label: 'Incentivo vendedor', width: 20, type: 'money' },
      { label: 'Incentivo promotor', width: 20, type: 'money' }, { label: 'Total a liquidar', width: 20, type: 'money' }
    ];
    var colsBonos = [
      { label: 'Fecha', width: 14, type: 'date' }, { label: 'Representante', width: 26, type: 'text' },
      { label: 'Cliente', width: 32, type: 'text' }, { label: 'Producto', width: 24, type: 'text' },
      { label: 'Mecánica', width: 18, type: 'text' }, { label: 'Monto', width: 16, type: 'money' },
      { label: 'Estado', width: 14, type: 'text' }, { label: 'Fecha de pago', width: 16, type: 'text' }
    ];
    var filasBonos = st.incBonos.map(function (b) {
      return [fmtFecha(b.fecha), b.ownerNombre || '', b.cliente || '', b.producto || '',
        b.mecanica || '', Number(b.incentivoVendedor) || 0, b.estado || '',
        b.pagado ? fmtFecha(b.fechaPago) : 'Pendiente'];
    });
    RainbowXLSX.descargar('incentivos_' + (camp ? camp.nombre.replace(/[^\w\-]/g, '_') : 'campana') + '_' + fechaHoy() + '.xlsx', [
      { name: 'Detalle', cols: colsDet, rows: det },
      { name: 'Liquidacion', cols: colsPago, rows: pagos },
      { name: 'Bonos de activacion', cols: colsBonos, rows: filasBonos }
    ]);
    toast('Excel exportado');
  }

  function fechaHoy() { return hoy(); }

  // ------------------------------------------------------------------
  // Vista Calendario de Ventas (bajo demanda)
  // ------------------------------------------------------------------
  function renderCalendario(container) {
    var d = new Date(st.calY, st.calM, 1);
    var nombre = MESES[st.calM] + ' ' + st.calY;
    var lista = filtrar(rows());
    var porDia = {}, repsVistos = {};
    var on = ownerNames();

    // Oportunidades de venta del mes que se esta mostrando. Se calculan sobre
    // las filas YA filtradas, de modo que el supervisor solo ve las de su
    // equipo y el representante unicamente las suyas.
    var mesClave = iso(new Date(st.calY, st.calM, 1)).slice(0, 7);
    var oportunidades = lista.filter(function (r) {
      return String(r.dia || '').slice(0, 7) === mesClave && (Number(r.ventaConcretar) || 0) > 0;
    });
    var totalOportunidades = oportunidades.reduce(function (a, r) {
      return a + (Number(r.ventaConcretar) || 0);
    }, 0);

    lista.forEach(function (r) {
      if (!r.dia) return;
      var clave = String(r.dia).slice(0, 10);
      (porDia[clave] = porDia[clave] || []).push(r);
      repsVistos[r.ownerId] = on[r.ownerId] || r.ownerId || '—';
    });

    // Con el filtro "Todos" cada representante tiene su propio color; si hay
    // un vendedor concreto seleccionado (o el usuario solo ve lo suyo) se
    // mantiene el color por estado.
    var porVendedor = veVarios() && !st.fOwner;
    var ids = Object.keys(repsVistos).sort(function (a, b) {
      return String(repsVistos[a]).localeCompare(String(repsVistos[b]), 'es');
    });
    var colorOwner = {};
    ids.forEach(function (id, i) { colorOwner[id] = PALETTE[i % PALETTE.length]; });

    var html = '<div class="card"><div class="vt-nav">' +
      '<button class="ghost small" id="vtCalPrev">Anterior</button>' +
      '<b>' + nombre + '</b>' +
      '<button class="ghost small" id="vtCalHoy">Hoy</button>' +
      '<button class="ghost small" id="vtCalNext">Siguiente</button></div>' +
      '<div class="cal-scroll"><div class="cal-month">' +
      DIAS.map(function (x) { return '<div class="cal-mday-h">' + x + '</div>'; }).join('');

    // Domingo = 0: la primera columna es Domingo y la ultima Sabado.
    var inicio = d.getDay();
    var primero = new Date(st.calY, st.calM, 1 - inicio);
    for (var i = 0; i < 42; i++) {
      var dia = new Date(primero.getFullYear(), primero.getMonth(), primero.getDate() + i);
      var clave = iso(dia);
      var fuera = dia.getMonth() !== st.calM;
      var fin = dia.getDay() === 0 || dia.getDay() === 6;
      html += '<div class="cal-mday' + (fuera ? ' out' : '') + (fin ? ' weekend' : '') + (clave === hoy() ? ' today' : '') + '">' +
        '<div class="cal-dayhd"><span class="dnum">' + dia.getDate() + '</span>' +
        '<span class="cal-add" data-day="' + clave + '" title="Agregar un registro en este dia">+</span></div>';
      var delDia = porDia[clave] || [];
      delDia.slice(0, 8).forEach(function (r) {
        var color = porVendedor ? (colorOwner[r.ownerId] || '#64748b') : (ESTADO_COLOR[r.estado] || '#64748b');
        // "En curso" lleva siempre una marca gris claro: asi se distingue
        // tambien cuando la pastilla esta coloreada por representante.
        var marca = r.estado === 'Realizado' ? '<span class="cal-mark ok">✓</span>'
          : r.estado === 'No realizado' ? '<span class="cal-mark no">✗</span>'
          : '<span class="cal-mark pend">&#9679;</span>';
        // La "Venta a concretar" es la oportunidad de venta programada. El $
        // va al principio, junto a la marca de estado, para que no lo corte
        // el ellipsis cuando el nombre del cliente es largo.
        var programada = Number(r.ventaConcretar) || 0;
        var dolar = programada > 0
          ? '<span class="cal-mark money" title="Venta programada: ' + esc(money(programada)) + '">$</span>' : '';
        var fase = r.planFase || '';
        var faseLetra = { demanda: 'D', seguimiento: 'S', activacion: 'A', cierre: 'C', recuperacion: 'R', oportunidad: 'O' }[fase] || '';
        var faseBadge = faseLetra
          ? '<span class="vt-plan-fase ' + esc(fase) + '" title="Plan de mes · ' + esc(fase) + '">' + faseLetra + '</span>' : '';
        var tip = (porVendedor ? (on[r.ownerId] || '') + ' — ' : '') + (r.cliente || '') + ' · ' + (r.estado || 'En curso') +
          (fase ? ' · Plan de mes: ' + fase : '') +
          (programada > 0 ? ' · Venta programada: ' + money(programada) : '');
        html += '<span class="cal-chip" data-row="' + esc(r.id) + '" title="' + esc(tip) + '" style="background:' + color + ';color:' + tinta(color) + '">' +
          marca + dolar + faseBadge + esc(r.cliente || r.trabajo || 'Actividad') + '</span>';
      });
      if (delDia.length > 8) html += '<span class="muted">+' + (delDia.length - 8) + ' más</span>';
      html += '</div>';
    }
    html += '</div></div><div class="cal-leyenda-reps">';
    if (porVendedor) {
      ids.forEach(function (id) {
        html += '<span><i style="background:' + colorOwner[id] + ';border:1px solid #B9C6C2"></i>' + esc(repsVistos[id]) + '</span>';
      });
      if (!ids.length) html += '<span>Sin actividades para este filtro.</span>';
    } else {
      Object.keys(ESTADO_COLOR).forEach(function (e) {
        html += '<span><i style="background:' + ESTADO_COLOR[e] + ';border:1px solid #B9C6C2"></i>' + esc(e) + '</span>';
      });
    }
    html += '</div><div class="cal-legend" style="font-size:11px">' +
      '<span><span class="cal-mark ok">✓</span> Realizado</span>' +
      '<span><span class="cal-mark no">✗</span> No realizado</span>' +
      '<span><span class="cal-mark pend">&#9679;</span> En curso (gris claro)</span>' +
      '<span><span class="cal-mark money">$</span> Venta programada' +
      (oportunidades.length ? ' &middot; <b class="cal-oportunidades">' + oportunidades.length + ' en ' +
        esc(MESES[st.calM]) + ' por ' + esc(money(totalOportunidades)) + '</b>' : ' (US$)') +
      '</span>' +
      '<span><span class="vt-plan-fase demanda">D</span> Demanda ' +
      '<span class="vt-plan-fase seguimiento">S</span> Seguimiento ' +
      '<span class="vt-plan-fase activacion">A</span> Activación ' +
      '<span class="vt-plan-fase cierre">C</span> Cierre (Plan de mes)</span>' +
      '</div></div>';
    container.innerHTML = html;

    $('vtCalPrev').onclick = function () { moverCal(-1); };
    $('vtCalNext').onclick = function () { moverCal(1); };
    $('vtCalHoy').onclick = function () { st.calY = new Date().getFullYear(); st.calM = new Date().getMonth(); RB.render(); };
    container.querySelectorAll('[data-row]').forEach(function (c) {
      c.onclick = function () { RB.openDetail(c.getAttribute('data-row')); };
    });
    container.querySelectorAll('[data-day]').forEach(function (a) {
      a.onclick = function () { abrirNuevoRegistro(a.getAttribute('data-day')); };
    });
  }

  function moverCal(delta) {
    var d = new Date(st.calY, st.calM + delta, 1);
    st.calY = d.getFullYear(); st.calM = d.getMonth();
    RB.render();
  }

  // ------------------------------------------------------------------
  // Ventana flotante del "+" de cada dia del calendario.
  // Usa el mismo schema y el mismo POST que el formulario principal, pero
  // con ids propios (vtN_*) para no chocar con los campos field_* de app.html.
  // ------------------------------------------------------------------
  function campoNuevo(f) {
    var id = 'vtN_' + f.name;
    // Estado y venta lograda NO se eligen al crear: viajan ocultos con su
    // valor inicial y se resuelven despues desde el detalle de la actividad.
    if (f.hiddenInForm) {
      return '<input type="hidden" id="' + id + '" value="' + esc(f.default || (f.options && f.options[0]) || '') + '">';
    }
    // "semana" es automatica y no editable para TODOS, admin incluido.
    var solo = f.autoFill ? ' readonly title="Se calcula automaticamente a partir de la fecha"' : '';
    var ctrl;
    if (f.type === 'textarea') ctrl = '<textarea id="' + id + '" rows="2"' + solo + '></textarea>';
    else if (f.type === 'select') ctrl = '<select id="' + id + '">' + (f.options || []).map(function (o) {
      return '<option value="' + esc(o) + '">' + esc(o) + '</option>';
    }).join('') + '</select>';
    else if (f.type === 'date') ctrl = '<input type="date" id="' + id + '"' + solo + '>';
    else if (f.type === 'number') ctrl = '<input type="number" step="0.01" min="0" id="' + id + '" value="' + (f.default || 0) + '">';
    else ctrl = '<input type="text" id="' + id + '"' + solo + '>';
    return '<div' + (f.type === 'textarea' ? ' style="grid-column:1/-1"' : '') + '>' +
      '<label>' + esc(f.label) + (f.required ? ' *' : '') + '</label>' + ctrl + '</div>';
  }

  function abrirNuevoRegistro(dia) {
    var schema = RB.schema();
    if (RB.module() !== 'ventas' || !schema || !schema.schema) return;
    var fields = schema.schema.fields || [];
    var u = me();
    var html = '<div class="grid">' + fields.map(function (f) { return campoNuevo(f); }).join('') + '</div>';

    if (esJefe()) {
      var candidatos = reps().slice();
      if (!candidatos.length && u) candidatos = [u];
      var opciones = (u ? '<option value="' + esc(u.id) + '">' + esc(u.name) + ' (yo)</option>' : '') +
        candidatos.filter(function (x) { return !u || x.id !== u.id; }).map(function (x) {
          return '<option value="' + esc(x.id) + '">' + esc(x.name) + ' (' + esc(ROLE_LABEL[x.role] || x.role) + ')</option>';
        }).join('');
      html += '<div style="margin-top:10px"><label>Representante</label><select id="vtNuevoOwner">' + opciones + '</select></div>';
    }
    html += '<div id="vtNuevoErr" class="vt-err"></div>' +
      '<div style="display:flex;gap:8px;margin-top:10px">' +
      '<button id="vtNuevoGuardar" style="flex:1">Guardar registro</button>' +
      '<button class="ghost" id="vtNuevoCancelar">Cancelar</button></div>';

    abrirModal('Nuevo registro · ' + dia, html, function () {
      fields.forEach(function (f) {
        if (f.default !== undefined && f.type === 'select') setVal('vtN_' + f.name, f.default);
        if (f.type === 'number') setVal('vtN_' + f.name, f.default || 0);
      });
      setVal('vtN_dia', dia);
      setVal('vtN_estado', 'En curso');
      setVal('vtN_ventaLograda', 'Pendiente');
      ligarSemana('vtN_dia', 'vtN_semana');
      if (window.RainbowClientes && $('vtN_cliente')) RainbowClientes.adjuntar($('vtN_cliente'));
      $('vtNuevoCancelar').onclick = cerrarModal;
      $('vtNuevoGuardar').onclick = function () { guardarNuevoRegistro(dia); };
      if ($('vtN_cliente')) $('vtN_cliente').focus();
    });
  }

  function guardarNuevoRegistro(dia) {
    var schema = RB.schema();
    var fields = (schema && schema.schema && schema.schema.fields) || [];
    var values = {}, faltan = [];
    fields.forEach(function (f) {
      var el = $('vtN_' + f.name);
      if (!el) return;
      var v = el.value == null ? '' : String(el.value).trim();
      values[f.name] = (f.type === 'number') ? (Number(v) || 0) : v;
      if (f.required && !v) faltan.push(f.label);
    });
    if (faltan.length) { error('vtNuevoErr', 'Completa los campos: ' + faltan.join(', ')); return; }
    // Valores de control, nunca editables por el usuario al crear.
    values.estado = 'En curso';
    values.ventaLograda = 'Pendiente';
    values.semana = etiquetaSemana(values.dia || '');
    var sel = $('vtNuevoOwner');
    values.ownerId = (sel && sel.value) ? sel.value : me().id;
    error('vtNuevoErr', 'Guardando...', true);
    api('POST', '/api/modules/ventas/rows', values).then(function (res) {
      if (!res.ok) { error('vtNuevoErr', (res.data && res.data.error) || 'No se pudo guardar'); return; }
      // Si el "+" era de un dia del mes vecino, el calendario salta a ese mes
      // para que el registro recien creado quede a la vista.
      var p = String(dia).split('-');
      st.calY = Number(p[0]); st.calM = Number(p[1]) - 1;
      cerrarModal();
      RB.loadRows();
      var row = res.data && res.data.row;
      if (row && row.clientePotencial) {
        toast('Cliente nuevo guardado como potencial: ' + values.cliente + '. Tu supervisor puede agregarlo al listado.');
      } else {
        toast('Registro guardado correctamente.');
      }
    });
  }

  // ------------------------------------------------------------------
  // Vista Resumen + exportacion Excel de 3 hojas
  // ------------------------------------------------------------------
  function renderResumen(container) {
    var lista = filtrar(rows());
    if (!lista.length) { container.innerHTML = '<div class="card center muted">Sin actividades para resumir.</div>'; return; }
    var on = ownerNames();
    var semanas = {}, porCliente = {}, porVendedor = {}, tP = 0, tR = 0;
    lista.forEach(function (r) {
      var p = Number(r.ventaConcretar) || 0, x = Number(r.ventaRealizada) || 0;
      tP += p; tR += x;
      var s = r.semana || '—', c = r.cliente || '—', v = on[r.ownerId] || '—';
      semanas[s] = semanas[s] || { p: 0, r: 0, n: 0 };
      semanas[s].p += p; semanas[s].r += x; semanas[s].n++;
      porCliente[c] = porCliente[c] || { p: 0, r: 0, n: 0 };
      porCliente[c].p += p; porCliente[c].r += x; porCliente[c].n++;
      porVendedor[v] = porVendedor[v] || { p: 0, r: 0, n: 0 };
      porVendedor[v].p += p; porVendedor[v].r += x; porVendedor[v].n++;
    });
    var filas = function (obj, titulo) {
      return '<tr><th>' + titulo + '</th><th class="r">Activ.</th><th class="r">Planificado</th><th class="r">Realizado</th><th class="r">%</th></tr>' +
        Object.keys(obj).sort().map(function (k) {
          var g = obj[k];
          return '<tr><td>' + esc(k) + '</td><td class="r">' + g.n + '</td><td class="r">' + money(g.p) + '</td><td class="r">' + money(g.r) + '</td><td class="r">' + pct(g.r, g.p) + '</td></tr>';
        }).join('') +
        '<tr class="vt-total"><td>Total</td><td class="r">' + lista.length + '</td><td class="r">' + money(tP) + '</td><td class="r">' + money(tR) + '</td><td class="r">' + pct(tR, tP) + '</td></tr>';
    };
    container.innerHTML = '<div class="card">' +
      '<div class="vt-nav"><h2 style="margin:0">Resumen de Ventas</h2><button class="ghost small" id="vtResExport">Exportar a Excel</button></div>' +
      '<h3 style="margin:14px 0 6px">Por semana</h3><div style="overflow-x:auto"><table class="vt-tbl">' + filas(semanas, 'Semana') + '</table></div>' +
      '<h3 style="margin:14px 0 6px">Por cliente</h3><div style="overflow-x:auto"><table class="vt-tbl">' + filas(porCliente, 'Cliente') + '</table></div>' +
      '<h3 style="margin:14px 0 6px">Por vendedor</h3><div style="overflow-x:auto"><table class="vt-tbl">' + filas(porVendedor, 'Vendedor') + '</table></div>' +
      '</div>';
    $('vtResExport').onclick = function () { exportarResumen(lista, on); };
  }

  function exportarResumen(lista, on) {
    if (typeof RainbowXLSX === 'undefined') { toast('No se pudo cargar el generador de Excel.'); return; }
    var varios = veVarios();
    var nombre = function (r) { return on[r.ownerId] || '—'; };
    var tP = 0, tR = 0;
    var det = lista.slice().sort(function (a, b) { return String(a.dia || '').localeCompare(String(b.dia || '')); }).map(function (r) {
      var p = Number(r.ventaConcretar) || 0, x = Number(r.ventaRealizada) || 0;
      tP += p; tR += x;
      return (varios ? [nombre(r)] : []).concat([r.cliente || '—', r.dia || '', r.semana || '', r.ubicacion || '', r.tipoActividad || '', r.producto || '', r.trabajo || '', r.estado || '', p, x, frac(x, p), r.resultado || '', r.observaciones || '']);
    });
    var base = [{ label: 'Cliente', width: 34, type: 'text' }, { label: 'Fecha', width: 14, type: 'date' },
      { label: 'Semana', width: 20, type: 'text' }, { label: 'Ubicación', width: 22, type: 'text' },
      { label: 'Tipo de Actividad', width: 26, type: 'text' }, { label: 'Producto', width: 28, type: 'text' }, { label: 'Descripcion de la actividad', width: 40, type: 'text' },
      { label: 'Estado', width: 16, type: 'text' }, { label: 'Monto programado (US$)', width: 24, type: 'money' },
      { label: 'Monto ejecutado (US$)', width: 24, type: 'money' }, { label: '% Cumplimiento', width: 18, type: 'pct' },
      { label: 'Resultado / Motivo', width: 40, type: 'text' }, { label: 'Observaciones', width: 36, type: 'text' }];
    var colsDet = (varios ? [{ label: 'Vendedor', width: 24, type: 'text' }] : []).concat(base);
    var totalDet = (varios ? [''] : []).concat(['TOTAL', '', '', '', '', '', '', '', tP, tR, frac(tR, tP), '', '']);

    var grupos = {};
    lista.forEach(function (r) {
      var key = (varios ? nombre(r) + '\u0001' : '') + (r.cliente || '—');
      if (!grupos[key]) grupos[key] = { v: varios ? nombre(r) : '', c: r.cliente || '—', n: 0, p: 0, x: 0 };
      var g = grupos[key];
      g.n++; g.p += Number(r.ventaConcretar) || 0; g.x += Number(r.ventaRealizada) || 0;
    });
    var cliRows = Object.keys(grupos).sort().map(function (k) {
      var g = grupos[k];
      return (varios ? [g.v] : []).concat([g.c, g.n, g.p, g.x, frac(g.x, g.p)]);
    });
    var colsCli = (varios ? [{ label: 'Vendedor', width: 24, type: 'text' }] : []).concat([
      { label: 'Cliente', width: 36, type: 'text' }, { label: 'Actividades', width: 14, type: 'number' },
      { label: 'Monto programado (US$)', width: 24, type: 'money' }, { label: 'Monto ejecutado (US$)', width: 24, type: 'money' },
      { label: '% Cumplimiento', width: 18, type: 'pct' }]);
    var cliTotal = (varios ? [''] : []).concat(['TOTAL', lista.length, tP, tR, frac(tR, tP)]);

    var sheets = [
      { name: 'Detalle', cols: colsDet, rows: det, total: totalDet },
      { name: 'Por cliente', cols: colsCli, rows: cliRows, total: cliTotal }
    ];
    if (varios) {
      var pv = {};
      lista.forEach(function (r) {
        var v = nombre(r); if (!pv[v]) pv[v] = { p: 0, x: 0 };
        pv[v].p += Number(r.ventaConcretar) || 0; pv[v].x += Number(r.ventaRealizada) || 0;
      });
      sheets.push({
        name: 'Por vendedor',
        cols: [{ label: 'Vendedor', width: 26, type: 'text' }, { label: 'Monto programado (US$)', width: 24, type: 'money' },
          { label: 'Monto ejecutado (US$)', width: 24, type: 'money' }, { label: '% Cumplimiento', width: 18, type: 'pct' }],
        rows: Object.keys(pv).sort().map(function (v) { return [v, pv[v].p, pv[v].x, frac(pv[v].x, pv[v].p)]; }),
        total: ['TOTAL', tP, tR, frac(tR, tP)]
      });
    }
    RainbowXLSX.descargar('resumen_ventas_' + hoy() + '.xlsx', sheets);
  }

  // ------------------------------------------------------------------
  // Plan de mes: cartera objetivo -> actividades en el calendario
  // ------------------------------------------------------------------
  function planBarra(r, g, cls) {
    var p = g > 0 ? Math.min(100, (r / g) * 100) : 0, q = p.toFixed(1);
    return '<div class="' + (cls || 'vt-bar') + '" title="' + p.toFixed(0) + '%">' +
      '<div class="vt-bar-scale"></div>' +
      '<div class="vt-bar-veil" style="left:' + q + '%;width:' + (100 - p).toFixed(1) + '%"></div>' +
      '<div class="vt-bar-mark" style="left:' + (p >= 100 ? 99.8 : p).toFixed(1) + '%"></div></div>';
  }
  function porcentajePlan(r, g) { return g > 0 ? pct(r, g) : '—'; }
  function cfgPlan() {
    return st.planConfig || {
      cierreDesdeDia: 17, cierreHastaDia: 23, cuotaDiferenciadaPct: 30,
      contactosMinimos: 2, mecanicas: MECANICAS_PLAN_SEC,
      botones: [{ id: 'planMes', order: 25 }, { id: 'productos', order: 45 }]
    };
  }
  var MECANICAS_PLAN_SEC = ['Promoción', 'Oferta', 'Bonificación', 'Descuento', 'Envío gratis'];

  function cargarPlanDatos(cb) {
    var u = me(); if (!u) return;
    if (!st.planMes) { st.planMes = st.calM + 1; st.planAnio = st.calY; }
    var vendedores = reps();
    st.planUid = st.planUid || (esVendedor(u) ? u.id : (vendedores[0] || {}).id || '');
    return Promise.all([
      api('GET', '/api/plan-config'),
      api('GET', '/api/productos' + (esJefeInc() ? '?incluirInactivos=1' : '')),
      api('GET', '/api/campanas'),
      api('GET', '/api/goals?month=' + st.planMes + '&year=' + st.planAnio),
      api('GET', '/api/planes?month=' + st.planMes + '&year=' + st.planAnio),
      api('GET', '/api/modules/ventas/rows')
    ]).then(function (rs) {
      if (rs[0] && rs[0].ok) { st.planConfig = rs[0].data.config; aplicarConfigBotones(st.planConfig); }
      if (rs[1] && rs[1].ok) st.catalogo = rs[1].data.productos || [];
      if (rs[2] && rs[2].ok) st.incCampanas = rs[2].data.campanas || [];
      st.planFilas = (rs[5] && rs[5].ok) ? (rs[5].data.rows || []) : [];
      var goals = (rs[3] && rs[3].ok) ? (rs[3].data.goals || []) : [];
      if (rs[4] && rs[4].ok) st.planes = rs[4].data.planes || [];
      var g = goals.filter(function (x) { return x.userId === st.planUid; })[0] || {};
      st.planMeta = Number(g.amount) || 0;
      st.planCuotaPct = g.cuotaDiferenciadaPct !== undefined
        ? Number(g.cuotaDiferenciadaPct) : (cfgPlan().cuotaDiferenciadaPct || 30);
      st.planActual = st.planes.filter(function (p) {
        return p.userId === st.planUid && p.month === st.planMes && p.year === st.planAnio;
      })[0] || {
        userId: st.planUid, month: st.planMes, year: st.planAnio, targets: [],
        estado: 'borrador', metaSnapshot: st.planMeta, cuotaDiferenciadaPct: st.planCuotaPct
      };
      if (cb) cb();
    }).catch(function (e) {
      console.error(e);
      window.__RBlastPlanError = String((e && e.message) || e);
      toast('No se pudo cargar el Plan de mes');
    });
  }

  function productoDeCatalogo(id) {
    return st.catalogo.filter(function (p) { return p.id === id; })[0] || null;
  }
  function opcionesProducto(idSel) {
    var activos = st.catalogo.filter(function (p) { return p.activo !== false; });
    if (idSel && !activos.some(function (p) { return p.id === idSel; })) {
      var viejo = productoDeCatalogo(idSel);
      if (viejo) activos.unshift(viejo);
    }
    return '<option value="">— Selecciona producto —</option>' + activos.map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === idSel ? ' selected' : '') + '>' +
        esc(p.nombre) + (p.esDiferenciado ? ' ★' : '') + '</option>';
    }).join('');
  }
  function planEditable() {
    var u = me(); if (!u) return false;
    return esJefeInc() || (esVendedor(u) && st.planUid === u.id);
  }
  function planFilaHtml(t) {
    var t2 = t || {};
    var pro = productoDeCatalogo(t2.productoId);
    var dif = pro ? !!pro.esDiferenciado : !!t2.esDiferenciado;
    var mecanicas = cfgPlan().mecanicas || MECANICAS_PLAN_SEC;
    var campanas = st.incCampanas.filter(function (c) { return c.activa !== false; });
    var disabled = planEditable() ? '' : ' disabled';
    return '<tr data-target-row data-id="' + esc(t2.id || '') + '">' +
      '<td><input class="vt-tg-cli" value="' + esc(t2.cliente || '') + '" placeholder="Nombre del cliente" autocomplete="off"' + disabled + '></td>' +
      '<td><select class="vt-tg-prod"' + disabled + '>' + opcionesProducto(t2.productoId) + '</select></td>' +
      '<td><span class="vt-plan-badge ' + (dif ? 'dif' : 'gen') + '">' + (dif ? 'Diferenciado' : 'Genérico') + '</span></td>' +
      '<td><input type="number" class="vt-tg-contactos" min="1" max="10" value="' + Number(t2.contactos || (dif ? cfgPlan().contactosMinimos || 2 : 1)) + '"' + disabled + '></td>' +
      '<td class="r"><input type="number" class="vt-tg-monto" min="0" step="0.01" value="' + Number(t2.montoObjetivo || 0) + '"' + disabled + '></td>' +
      '<td class="vt-plan-bono"><select class="vt-tg-mec"' + disabled + '>' + mecanicas.map(function (m) {
        return '<option' + (m === t2.mecanica ? ' selected' : '') + '>' + esc(m) + '</option>';
      }).join('') + '</select></td>' +
      '<td class="vt-plan-bono"><input class="vt-tg-bcli" value="' + esc(t2.bonificacionCliente || '') + '" placeholder="Ej. 5% adicional"' + disabled + '></td>' +
      '<td class="vt-plan-bono r"><input type="number" class="vt-tg-bven" min="0" step="0.01" value="' + Number(t2.bonificacionVendedor || 0) + '"' + disabled + '></td>' +
      '<td class="vt-plan-bono"><select class="vt-tg-camp"' + disabled + '><option value="">Monto libre</option>' +
      campanas.map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (c.id === t2.bonoCampanaId ? ' selected' : '') + '>' + esc(c.nombre) + '</option>';
      }).join('') + '</select></td>' +
      '<td>' + (planEditable() ? '<button type="button" class="ghost small vt-tg-del" title="Quitar cliente">×</button>' : '') + '</td></tr>';
  }
  function planTargets() {
    var cont = $('vtPlanTargets'); if (!cont) return st.planActual.targets || [];
    return Array.prototype.map.call(cont.querySelectorAll('[data-target-row]'), function (d) {
      var sel = d.querySelector('.vt-tg-prod');
      var pro = productoDeCatalogo(sel ? sel.value : '');
      return {
        id: d.getAttribute('data-id') || '',
        cliente: (d.querySelector('.vt-tg-cli') || {}).value || '',
        productoId: pro ? pro.id : '',
        productoNombre: pro ? pro.nombre : '',
        esDiferenciado: pro ? !!pro.esDiferenciado : false,
        contactos: Math.max(1, Math.min(10, Number((d.querySelector('.vt-tg-contactos') || {}).value) || 1)),
        montoObjetivo: Math.max(0, Number((d.querySelector('.vt-tg-monto') || {}).value) || 0),
        mecanica: (d.querySelector('.vt-tg-mec') || {}).value || 'Promoción',
        bonificacionCliente: (d.querySelector('.vt-tg-bcli') || {}).value || '',
        bonificacionVendedor: Math.max(0, Number((d.querySelector('.vt-tg-bven') || {}).value) || 0),
        bonoCampanaId: (d.querySelector('.vt-tg-camp') || {}).value || ''
      };
    }).filter(function (t) { return t.cliente.trim(); });
  }
  function resumenPlan() {
    var ts = st.planActual.targets || [];
    var meta = Number(st.planActual.metaSnapshot || st.planMeta) || 0;
    var pctCuota = Number(st.planActual.cuotaDiferenciadaPct || st.planCuotaPct) || 0;
    var cuota = Math.round(meta * pctCuota) / 100;
    var total = 0, dif = 0, bonos = 0;
    ts.forEach(function (t) {
      total += Number(t.montoObjetivo) || 0;
      if (t.esDiferenciado) dif += Number(t.montoObjetivo) || 0;
      bonos += Number(t.bonificacionVendedor) || 0;
    });
    return { meta: meta, cuota: cuota, total: total, dif: dif, bonos: bonos };
  }
  function actualizarResumenPlan() {
    st.planActual.targets = planTargets();
    var r = resumenPlan();
    function txt(id, v) { var e = $(id); if (e) e.textContent = v; }
    txt('vtPlanKpiMeta', money(r.meta));
    txt('vtPlanKpiCuota', money(r.cuota));
    txt('vtPlanKpiTotal', money(r.total));
    txt('vtPlanKpiDif', money(r.dif));
    txt('vtPlanKpiFalta', money(Math.max(0, r.meta - r.total)));
    txt('vtPlanKpiBonos', money(r.bonos));
    txt('vtPlanTotMonto', money(r.total));
    txt('vtPlanCobTotal', porcentajePlan(r.total, r.meta));
    txt('vtPlanCobDif', porcentajePlan(r.dif, r.cuota));
    var bt = $('vtPlanBarTotal'), bd = $('vtPlanBarDif');
    if (bt) bt.innerHTML = planBarra(r.total, r.meta) + '<small>Cobertura total ' + porcentajePlan(r.total, r.meta) + '</small>';
    if (bd) bd.innerHTML = planBarra(r.dif, r.cuota) + '<small>Cobertura diferenciada ' + porcentajePlan(r.dif, r.cuota) + '</small>';
    var aviso = $('vtPlanAviso');
    if (aviso) {
      var faltan = [];
      if (r.total < r.meta) faltan.push(money(r.meta - r.total) + ' para la meta total');
      if (r.dif < r.cuota) faltan.push(money(r.cuota - r.dif) + ' para la cuota diferenciada');
      aviso.className = faltan.length ? 'vt-plan-alerta' : 'vt-plan-nota';
      aviso.textContent = faltan.length
        ? 'Cobertura incompleta: faltan ' + faltan.join(' y ') + '. Puedes guardar el borrador y completarlo después.'
        : 'Meta y cuota diferenciada cubiertas. Ya puedes generar las actividades.';
    }
  }
  function planActividadesHtml() {
    var cfg = cfgPlan(), ts = st.planActual.targets || [];
    var desde = cfg.cierreDesdeDia, hasta = cfg.cierreHastaDia;
    var fases = {
      demanda: 'D', seguimiento: 'S', activacion: 'A', cierre: 'C',
      recuperacion: 'R', oportunidad: 'O'
    };
    var nombresFase = {
      demanda: 'Demanda', seguimiento: 'Seguimiento', activacion: 'Activación',
      cierre: 'Cierre', recuperacion: 'Recuperación', oportunidad: 'Oportunidad'
    };
    var html = '<div class="vt-plan-nota" style="margin-bottom:10px">' +
      'Reglas vigentes: días <b>' + desde + ' al ' + hasta + '</b> para activación y cierre (editables por el supervisor). ' +
      'Solo la actividad de <b>cierre</b> carga el monto en la meta; las de demanda no cuentan dos veces. ' +
      'Los bonos al vendedor se registran en <b>Incentivos</b> como Pendientes.</div>';

    // Actividades reales ya volcadas al calendario. Se pueden borrar mientras
    // sigan pendientes; lo realizado o liquidado conserva su historial.
    var planId = st.planActual && st.planActual.id;
    var periodo = st.planAnio + '-' + String(st.planMes).padStart(2, '0');
    var gen = planId ? (st.planFilas || []).filter(function (r) {
      return r.planId === planId && String(r.dia || '').indexOf(periodo) === 0;
    }) : [];
    if (gen.length) {
      var filasGen = gen.map(function (r) {
        var fase = r.planFase || '';
        var pendiente = r.estado === 'En curso' && !(Number(r.ventaRealizada) > 0);
        var boton = (planEditable() && pendiente)
          ? '<button type="button" class="ghost small vt-act-del" data-act="' + esc(r.id) +
            '" title="Eliminar actividad">×</button>' : '';
        return '<tr><td>' + esc(fmtFecha(r.dia)) + '</td>' +
          '<td><span class="vt-plan-fase ' + esc(fase) + '">' + esc(fases[fase] || '·') + '</span>' +
          esc(nombresFase[fase] || fase || 'Actividad') + '</td>' +
          '<td>' + esc(r.cliente || '—') + '</td><td>' + esc(r.producto || '—') + '</td>' +
          '<td class="r">' + money(r.ventaConcretar) + '</td><td>' + esc(r.estado || 'En curso') + '</td>' +
          '<td>' + boton + '</td></tr>';
      }).join('');
      html += '<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 8px;font-size:15px">' +
        'Actividades generadas (' + gen.length + ')</h3>' +
        '<div style="overflow-x:auto"><table class="vt-plan-tbl"><thead><tr>' +
        '<th>Fecha</th><th>Fase</th><th>Cliente</th><th>Producto</th><th>Monto</th><th>Estado</th><th></th>' +
        '</tr></thead><tbody>' + filasGen + '</tbody></table></div>' +
        '<div class="vt-plan-nota" style="margin-top:8px">El botón × retira la actividad del calendario. ' +
        'Si la actividad tiene un bono de activación pendiente, también se retira de Incentivos. ' +
        'Lo ya realizado o aprobado no se elimina.</div></div>';
    }

    var filas = ts.map(function (t) {
      var contacted = t.esDiferenciado
        ? Math.max(cfg.contactosMinimos || 2, Number(t.contactos) || 2) : 1;
      return '<tr><td>' + esc(t.cliente) + '</td><td>' + esc(t.productoNombre || '—') + '</td>' +
        '<td>' + (t.esDiferenciado ? 'Diferenciado' : 'Genérico') + '</td>' +
        '<td>' + contacted + (t.esDiferenciado ? ' (demanda/seguimiento)' : ' (pedido base)') + '</td>' +
        '<td>' + (t.esDiferenciado ? '1 activación (' + esc(t.mecanica) + ') + ' : '') + '1 cierre</td>' +
        '<td class="r">' + money(t.montoObjetivo) + '</td></tr>';
    }).join('');
    var n = ts.reduce(function (a, t) {
      return a + (t.esDiferenciado
        ? Math.max(cfg.contactosMinimos || 2, Number(t.contactos) || 2) + 2 : 2);
    }, 0);
    var bonos = ts.filter(function (t) { return Number(t.bonificacionVendedor) > 0; }).length;
    html += '<div class="vt-plan-nota" style="margin-bottom:6px">' +
      (gen.length ? 'Vista previa de la cartera (al regenerar se recrean estas actividades):' :
        'Vista previa de las actividades que se generarán:') + '</div>' +
      '<div style="overflow-x:auto"><table class="vt-plan-tbl"><thead><tr>' +
      '<th>Cliente</th><th>Producto</th><th>Línea</th><th>Contactos</th><th>Ventana ' + desde + '-' + hasta + '</th><th>Monto</th>' +
      '</tr></thead><tbody>' + (filas || '<tr><td colspan="6" class="muted">Agrega clientes en la pestaña Cartera objetivo.</td></tr>') +
      '</tbody><tfoot><tr class="vt-plan-total"><td colspan="4">' + n + ' actividades · ' + bonos + ' bonos</td><td></td><td class="r">' +
      money(resumenPlan().total) + '</td></tr></tfoot></table></div>';
    return html;
  }
  function eliminarActividadPlan(id, btn) {
    if (!planEditable() || !st.planActual || !st.planActual.id) return;
    if (!window.confirm('¿Eliminar esta actividad del Plan de mes?')) return;
    btn.disabled = true;
    api('DELETE', '/api/planes/' + encodeURIComponent(st.planActual.id) +
      '/actividades/' + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) {
        btn.disabled = false;
        toast((r.data && r.data.error) || 'No se pudo eliminar la actividad');
        return;
      }
      toast('Actividad eliminada' + (r.data.bonoEliminado ? ' y bono retirado de Incentivos' : ''));
      RB.loadRows();
      cargarIncentivos();
      st.planTab = 'actividades';
      abrirPlan();
    });
  }
  function planHtml() {
    var u = me(), cfg = cfgPlan();
    var vendedores = reps();
    if (!vendedores.length && esVendedor(u)) vendedores = [u];
    var editable = planEditable();
    var r = resumenPlan();
    var userSel = vendedores.length
      ? '<select id="vtPlanUid"' + (esVendedor(u) ? ' disabled' : '') + '>' + vendedores.map(function (x) {
        return '<option value="' + esc(x.id) + '"' + (x.id === st.planUid ? ' selected' : '') + '>' + esc(x.name) + '</option>';
      }).join('') + '</select>'
      : '<input value="' + esc(u.name || '') + '" disabled>';
    var meses = MESES.map(function (m, i) {
      return '<option value="' + (i + 1) + '"' + (st.planMes === i + 1 ? ' selected' : '') + '>' + m + '</option>';
    }).join('');
    var html = '<div class="grid" style="grid-template-columns:2fr 1fr 1fr">' +
      '<div><label>Representante</label>' + userSel + '</div>' +
      '<div><label>Mes</label><select id="vtPlanSelMes">' + meses + '</select></div>' +
      '<div><label>Año</label><input type="number" id="vtPlanSelAnio" value="' + st.planAnio + '"></div></div>';

    if (esJefeInc()) {
      var btnCfg = (cfg.botones || []).filter(function (b) { return b.id === 'planMes'; })[0] || {};
      var btnProd = (cfg.botones || []).filter(function (b) { return b.id === 'productos'; })[0] || {};
      html += '<div class="vt-plan-cfg"><div class="grid">' +
        '<div><label>Desde día</label><input type="number" id="vtCfgDesde" min="1" max="31" value="' + Number(cfg.cierreDesdeDia) + '"></div>' +
        '<div><label>Hasta día</label><input type="number" id="vtCfgHasta" min="1" max="31" value="' + Number(cfg.cierreHastaDia) + '"></div>' +
        '<div><label>Cuota diferenciada %</label><input type="number" id="vtCfgCuota" min="0" max="100" step="0.01" value="' + Number(st.planCuotaPct) + '"></div>' +
        '<div><label>Contactos mínimos</label><input type="number" id="vtCfgContactos" min="1" max="10" value="' + Number(cfg.contactosMinimos || 2) + '"></div>' +
        '<div><label>Orden botón Plan</label><input type="number" id="vtCfgOrdenPlan" min="0" max="999" value="' + Number(btnCfg.order || 25) + '"></div>' +
        '<div><label>Orden botón Productos</label><input type="number" id="vtCfgOrdenProd" min="0" max="999" value="' + Number(btnProd.order || 45) + '"></div>' +
        '</div><div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap">' +
        '<button class="ghost small" id="vtCfgSave">Guardar configuración</button>' +
        '<span class="muted" style="font-size:11px">El orden cambia la ubicación de los botones sin migrar datos.</span></div></div>';
    }

    html += '<div class="vt-kpis" style="grid-template-columns:repeat(4,1fr);margin-top:12px">' +
      '<div class="vt-kpi"><span>Meta</span><b id="vtPlanKpiMeta">' + money(r.meta) + '</b><small id="vtPlanCobTotal">' + porcentajePlan(r.total, r.meta) + ' cubierta</small></div>' +
      '<div class="vt-kpi"><span>Cuota diferenciada</span><b id="vtPlanKpiCuota">' + money(r.cuota) + '</b><small id="vtPlanCobDif">' + porcentajePlan(r.dif, r.cuota) + ' cubierta</small></div>' +
      '<div class="vt-kpi"><span>Comprometido</span><b id="vtPlanKpiTotal">' + money(r.total) + '</b><small>Diferenciado: <span id="vtPlanKpiDif">' + money(r.dif) + '</span></small></div>' +
      '<div class="vt-kpi"><span>Brecha / bonos</span><b id="vtPlanKpiFalta">' + money(Math.max(0, r.meta - r.total)) + '</b><small>Bonos: <span id="vtPlanKpiBonos">' + money(r.bonos) + '</span></small></div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:10px">' +
      '<div id="vtPlanBarTotal">' + planBarra(r.total, r.meta) + '<small>Cobertura total ' + porcentajePlan(r.total, r.meta) + '</small></div>' +
      '<div id="vtPlanBarDif">' + planBarra(r.dif, r.cuota) + '<small>Cobertura diferenciada ' + porcentajePlan(r.dif, r.cuota) + '</small></div></div>' +
      '<div id="vtPlanAviso" class="vt-plan-nota"></div>' +
      '<div class="vt-plan-tabs">' +
      '<button type="button" data-pt="cartera" class="' + (st.planTab === 'cartera' ? 'vt-plan-tab-on' : '') + '">Cartera objetivo</button>' +
      '<button type="button" data-pt="actividades" class="' + (st.planTab === 'actividades' ? 'vt-plan-tab-on' : '') + '">Actividades</button>' +
      '<button type="button" data-pt="bonos" class="' + (st.planTab === 'bonos' ? 'vt-plan-tab-on' : '') + '">Bonificaciones</button>' +
      '</div><div id="vtPlanBody"></div>' +
      '<div class="vt-plan-foot">' +
      (editable ? '<button class="ghost small" id="vtPlanGuardar">Guardar borrador</button>' +
        '<button id="vtPlanGenerar">' + (st.planActual.estado === 'generado' ? 'Regenerar actividades' : 'Generar actividades') + '</button>' :
        '<span class="muted" style="font-size:12px">Solo lectura</span>') +
      '</div>';
    return html;
  }
  function pintarCuerpoPlan() {
    var body = $('vtPlanBody'); if (!body) return;
    var editable = planEditable();
    var filas = (st.planActual.targets || []).map(planFilaHtml).join('');
    var html = '<table class="vt-plan-tbl"><thead><tr>' +
      '<th>Cliente</th><th>Producto</th><th>Línea</th><th>Contactos</th><th>Monto US$</th>' +
      '<th class="vt-plan-bono">Mecánica</th><th class="vt-plan-bono">Bono cliente</th>' +
      '<th class="vt-plan-bono">Bono US$</th><th class="vt-plan-bono">Campaña</th><th></th></tr></thead>' +
      '<tbody id="vtPlanTargets">' + filas + '</tbody>' +
      '<tfoot><tr class="vt-plan-total"><td colspan="4">Total comprometido</td>' +
      '<td class="r" id="vtPlanTotMonto">' + money(resumenPlan().total) + '</td><td colspan="5"></td></tr></tfoot></table>' +
      (editable ? '<button type="button" class="ghost small" id="vtPlanAdd" style="margin-top:8px">+ Agregar cliente objetivo</button>' : '') +
      '<div class="vt-plan-nota">La categoría Diferenciado/Genérico se toma del catálogo de Productos. ' +
      'Los montos individuales son la base para generar las visitas de demanda, seguimiento, activación y cierre.</div>';
    body.innerHTML = html + '<div id="vtPlanActs" class="hide">' + planActividadesHtml() + '</div>';
    body.querySelectorAll('.vt-act-del').forEach(function (b) {
      b.onclick = function () { eliminarActividadPlan(b.getAttribute('data-act'), b); };
    });
    if ($('vtPlanAdd')) $('vtPlanAdd').onclick = function () {
      actualizarResumenPlan();
      var ts = st.planActual.targets.slice();
      ts.push({ id: '', cliente: '', productoId: '', productoNombre: '', esDiferenciado: false,
        contactos: cfgPlan().contactosMinimos || 2, montoObjetivo: 0, mecanica: 'Promoción',
        bonificacionCliente: '', bonificacionVendedor: 0, bonoCampanaId: '' });
      st.planActual.targets = ts;
      pintarCuerpoPlan(); actualizarResumenPlan();
    };
    body.querySelectorAll('.vt-tg-del').forEach(function (b) {
      b.onclick = function () {
        actualizarResumenPlan();
        var idx = Array.prototype.indexOf.call(b.parentNode.parentNode.parentNode.children, b.parentNode.parentNode);
        var ts = st.planActual.targets.slice();
        if (idx >= 0) ts.splice(idx, 1);
        st.planActual.targets = ts;
        pintarCuerpoPlan(); actualizarResumenPlan();
      };
    });
    body.querySelectorAll('.vt-tg-cli').forEach(function (inp) {
      if (window.RainbowClientes) RainbowClientes.adjuntar(inp);
    });
    body.querySelectorAll('.vt-tg-prod').forEach(function (sel) {
      sel.onchange = function () {
        var tr = sel.parentNode.parentNode;
        var pro = productoDeCatalogo(sel.value);
        var badge = tr.querySelector('.vt-plan-badge');
        if (badge) {
          badge.className = 'vt-plan-badge ' + (pro && pro.esDiferenciado ? 'dif' : 'gen');
          badge.textContent = pro && pro.esDiferenciado ? 'Diferenciado' : 'Genérico';
        }
      };
    });
    ['vt-tg-monto', 'vt-tg-bven'].forEach(function (cls) {
      body.querySelectorAll('.' + cls).forEach(function (inp) { inp.oninput = actualizarResumenPlan; });
    });
    aplicarPestanaPlan();
  }
  function aplicarPestanaPlan() {
    var grid = $('vtPlanTargets'), acts = $('vtPlanActs');
    var tab = st.planTab;
    if (grid) {
      var tabla = grid.parentNode;
      tabla.classList.toggle('vt-plan-bono-off', tab !== 'bonos');
      tabla.classList.toggle('vt-plan-cartera-off', tab === 'bonos');
    }
    if (acts) acts.classList.toggle('hide', tab !== 'actividades');
    document.querySelectorAll('[data-pt]').forEach(function (b) {
      b.classList.toggle('vt-plan-tab-on', b.getAttribute('data-pt') === tab);
    });
  }
  function abrirPlan() {
    cargarPlanDatos(function () {
      if (!st.planTab) st.planTab = 'cartera';
      abrirModal('Plan de mes · ' + MESES[st.planMes - 1] + ' ' + st.planAnio,
        planHtml(), function () {
          pintarCuerpoPlan();
          actualizarResumenPlan();
          $('vtPlanSelMes').onchange = function () { st.planMes = Number(this.value); abrirPlan(); };
          $('vtPlanSelAnio').onchange = function () { st.planAnio = Number(this.value) || new Date().getFullYear(); abrirPlan(); };
          if ($('vtPlanUid')) $('vtPlanUid').onchange = function () { st.planUid = this.value; st.planActual = null; abrirPlan(); };
          document.querySelectorAll('[data-pt]').forEach(function (b) {
            b.onclick = function () { st.planTab = b.getAttribute('data-pt'); aplicarPestanaPlan(); };
          });
          if ($('vtCfgSave')) $('vtCfgSave').onclick = function () {
            var botones = cfgPlan().botones.map(function (b) {
              var orden = b.id === 'planMes' ? Number(val('vtCfgOrdenPlan')) : Number(val('vtCfgOrdenProd'));
              return { id: b.id, label: b.label, order: orden, roles: b.roles, open: b.open };
            });
            api('PUT', '/api/plan-config', {
              cierreDesdeDia: val('vtCfgDesde'), cierreHastaDia: val('vtCfgHasta'),
              cuotaDiferenciadaPct: val('vtCfgCuota'), contactosMinimos: val('vtCfgContactos'),
              botones: botones
            }).then(function (r) {
              if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo guardar'); return; }
              toast('Configuración guardada');
              st.planConfig = r.data.config;
              aplicarConfigBotones(st.planConfig);
              abrirPlan();
            });
          };
          if ($('vtPlanGuardar')) $('vtPlanGuardar').onclick = function () { guardarPlan(false); };
          if ($('vtPlanGenerar')) $('vtPlanGenerar').onclick = function () { generarPlan(); };
        }, 'vt-plan-modal');
    });
  }
  function guardarPlan(regenerar, cb) {
    actualizarResumenPlan();
    var ts = st.planActual.targets || [];
    if (!ts.length) { toast('Agrega al menos un cliente objetivo'); return; }
    var cuerpo = {
      userId: st.planUid, month: st.planMes, year: st.planAnio,
      targets: ts, regenerar: !!regenerar
    };
    api('POST', '/api/planes', cuerpo).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo guardar el plan'); return; }
      st.planActual = r.data.plan;
      if (cb) cb(st.planActual);
      else { toast('Plan guardado'); actualizarResumenPlan(); }
    });
  }
  function generarPlan() {
    var regenerar = st.planActual.estado === 'generado';
    guardarPlan(regenerar, function (plan) {
      api('POST', '/api/planes/' + encodeURIComponent(plan.id) + '/generar', { regenerar: regenerar })
        .then(function (r) {
          if (!r.ok) { toast((r.data && r.data.error) || 'No se pudieron generar las actividades'); return; }
          cerrarModal();
          toast(r.data.generadas + ' actividades y ' + r.data.bonos + ' bonos generados');
          st.vista = 'calendario';
          RB.loadRows();
          RB.render();
          cargarIncentivos();
        });
    });
  }

  // ------------------------------------------------------------------
  // Catálogo de productos: alta, baja lógica y recategorización (jefes)
  // ------------------------------------------------------------------
  function cargarCatalogoProductos(cb) {
    return api('GET', '/api/productos' + (esJefeInc() ? '?incluirInactivos=1' : '')).then(function (r) {
      if (r.ok) st.catalogo = r.data.productos || [];
      if (cb) cb();
    });
  }
  function productosHtml() {
    var editable = esJefeInc();
    var dif = st.catalogo.filter(function (p) { return p.esDiferenciado && p.activo !== false; }).length;
    var act = st.catalogo.filter(function (p) { return p.activo !== false; }).length;
    return '<div class="vt-inc-cond"><div class="vt-inc-cond-grid">' +
      '<div><span class="k">Productos activos</span><span class="v">' + act + '</span></div>' +
      '<div><span class="k">Diferenciados</span><span class="v">' + dif + '</span></div>' +
      '<div><span class="k">Genéricos</span><span class="v">' + (act - dif) + '</span></div>' +
      '</div></div>' +
      (editable ? '<div class="grid" style="grid-template-columns:2fr 1fr auto;align-items:end;margin-top:12px">' +
        '<div><label>Nuevo producto</label><input id="vtProdNuevo" placeholder="Nombre comercial"></div>' +
        '<div><label>Categoría</label><select id="vtProdDif"><option value="0">Genérico</option><option value="1">Diferenciado</option></select></div>' +
        '<div><button id="vtProdAdd">Agregar</button></div></div>' : '') +
      '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">' +
      '<input id="vtProdBuscar" placeholder="Buscar producto" style="max-width:260px">' +
      '<select id="vtProdFiltro" style="max-width:200px"><option value="">Todos</option>' +
      '<option value="dif">Diferenciados</option><option value="gen">Genéricos</option>' +
      '<option value="inact">Retirados</option></select>' +
      (editable ? '<button class="ghost small" id="vtProdExcel">Exportar Excel</button>' : '') +
      '</div><div style="margin-top:10px;overflow-x:auto"><table class="vt-plan-tbl">' +
      '<thead><tr><th>Producto</th><th>Categoría</th><th>Estado</th>' + (editable ? '<th>Acciones</th>' : '') + '</tr></thead>' +
      '<tbody id="vtProdRows"></tbody></table></div>' +
      '<div class="vt-plan-nota">Retirar un producto no lo borra: queda inactivo para no romper actividades históricas. ' +
      'Si se recategoriza, las actividades ya generadas conservan la categoría vigente al momento de crearse.</div>';
  }
  function pintarProductos() {
    var tbody = $('vtProdRows'); if (!tbody) return;
    var q = (val('vtProdBuscar') || '').toLowerCase();
    var f = $('vtProdFiltro') ? $('vtProdFiltro').value : '';
    var lista = st.catalogo.filter(function (p) {
      if (q && String(p.nombre).toLowerCase().indexOf(q) < 0) return false;
      if (f === 'dif') return !!p.esDiferenciado && p.activo !== false;
      if (f === 'gen') return !p.esDiferenciado && p.activo !== false;
      if (f === 'inact') return p.activo === false;
      return true;
    });
    tbody.innerHTML = lista.map(function (p) {
      return '<tr><td>' + esc(p.nombre) + '</td>' +
        '<td><span class="vt-plan-badge ' + (p.esDiferenciado ? 'dif' : 'gen') + '">' +
        (p.esDiferenciado ? 'Diferenciado' : 'Genérico') + '</span></td>' +
        '<td>' + (p.activo === false ? '<span class="vt-inc-estado rechazado">Retirado</span>' :
          '<span class="vt-inc-estado aprobado">Activo</span>') + '</td>' +
        (esJefeInc() ? '<td><button class="ghost small" data-prod-cat="' + esc(p.id) + '">' +
          (p.esDiferenciado ? 'Marcar genérico' : 'Marcar diferenciado') + '</button> ' +
          '<button class="ghost small" data-prod-act="' + esc(p.id) + '">' +
          (p.activo === false ? 'Reactivar' : 'Retirar') + '</button></td>' : '') + '</tr>';
    }).join('') || '<tr><td colspan="4" class="muted">Sin productos para este filtro.</td></tr>';
    tbody.querySelectorAll('[data-prod-cat]').forEach(function (b) {
      b.onclick = function () {
        var p = productoDeCatalogo(b.getAttribute('data-prod-cat'));
        api('PUT', '/api/productos/' + encodeURIComponent(p.id), { esDiferenciado: !p.esDiferenciado })
          .then(function (r) {
            if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo recategorizar'); return; }
            cargarCatalogoProductos(pintarProductos);
          });
      };
    });
    tbody.querySelectorAll('[data-prod-act]').forEach(function (b) {
      b.onclick = function () {
        var p = productoDeCatalogo(b.getAttribute('data-prod-act'));
        api('PUT', '/api/productos/' + encodeURIComponent(p.id), { activo: p.activo === false })
          .then(function (r) {
            if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo actualizar'); return; }
            cargarCatalogoProductos(pintarProductos);
          });
      };
    });
  }
  function abrirProductos() {
    cargarCatalogoProductos(function () {
      abrirModal('Catálogo de productos', productosHtml(), function () {
        pintarProductos();
        if ($('vtProdBuscar')) $('vtProdBuscar').oninput = pintarProductos;
        if ($('vtProdFiltro')) $('vtProdFiltro').onchange = pintarProductos;
        if ($('vtProdAdd')) $('vtProdAdd').onclick = function () {
          var nombre = val('vtProdNuevo');
          if (!nombre) { toast('Escribe el nombre del producto'); return; }
          api('POST', '/api/productos', {
            nombre: nombre, esDiferenciado: $('vtProdDif').value === '1'
          }).then(function (r) {
            if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo agregar'); return; }
            setVal('vtProdNuevo', '');
            cargarCatalogoProductos(pintarProductos);
          });
        };
        if ($('vtProdExcel')) $('vtProdExcel').onclick = function () {
          if (typeof RainbowXLSX === 'undefined') { toast('No se pudo cargar el generador de Excel.'); return; }
          RainbowXLSX.descargar('catalogo_productos_' + hoy() + '.xlsx', [{
            name: 'Catálogo',
            cols: [{ label: 'Producto', width: 32, type: 'text' },
              { label: 'Categoría', width: 18, type: 'text' },
              { label: 'Estado', width: 14, type: 'text' }],
            rows: st.catalogo.map(function (p) {
              return [p.nombre, p.esDiferenciado ? 'Diferenciado' : 'Genérico',
                p.activo === false ? 'Retirado' : 'Activo'];
            })
          }]);
        };
      }, 'vt-plan-modal');
    });
  }

  // ------------------------------------------------------------------
  // Cambio de modulo y edicion de registros
  // ------------------------------------------------------------------
  // Las herramientas de Ventas solo deben verse cuando el modulo activo es
  // "ventas". Al entrar (o volver) se abre siempre el Calendario, que es la
  // vista marcada por defecto; al salir se limpia la vista alternativa.
  function onModuleChange(id) {
    var host = $('vtToolbar');
    if (host) host.classList.toggle('hide', id !== 'ventas');
    var top = $('vtMetaTop');
    if (top) top.classList.toggle('hide', id !== 'ventas');
    var todo = $('vtTodoTop');
    if (todo) todo.classList.toggle('hide', id !== 'ventas');
    st.vista = (id === 'ventas') ? (st.vista || 'calendario') : null;
    actualizarPermisos();
    if (id === 'ventas') refrescarPanel();
  }

  // El boton "Editar" del modal de detalle re-renderiza el formulario por su
  // cuenta; hay que volver a insertar el selector de representante y dejarlo
  // en el dueno real del registro (el PUT conserva ese owner en el servidor).
  function alEditar(row) {
    if (!row || RB.module() !== 'ventas') return;
    decorarFormulario();
    var sel = $('vtOwner');
    if (sel && row.ownerId && Array.prototype.some.call(sel.options, function (o) { return o.value === row.ownerId; })) {
      sel.value = row.ownerId;
    }
  }

  // ------------------------------------------------------------------
  // API publica
  // ------------------------------------------------------------------
  window.VentasTools = {
    init: function (bridge) {
      RB = bridge;
      st.calY = new Date().getFullYear(); st.calM = new Date().getMonth();
      st.metaMonth = st.calM + 1; st.metaYear = st.calY;
      st.pAnio = st.calY; st.pMes = st.calM + 1;
      try { st.pAbierto = localStorage.getItem('rb.metas.abierto') !== '0'; } catch (e) { st.pAbierto = true; }
      construirDOM();
      api('GET', '/api/me').then(function (res) {
        if (res.ok) {
          st.canManageTeam = !!res.data.canManageTeam;
          st.myGoal = res.data.currentGoal || null;
          st.teamGoals = res.data.teamGoals || [];
        }
        return api('GET', '/api/users');
      }).then(function (res) {
        if (res && res.ok) {
          st.usuarios = res.data.users || [];
          st.tieneEquipo = st.usuarios.filter(function (u) { return u.id !== me().id; }).length > 0;
        }
        return api('GET', '/api/plan-config');
      }).then(function (resCfg) {
        if (resCfg && resCfg.ok) {
          st.planConfig = resCfg.data.config;
          aplicarConfigBotones(st.planConfig);
        }
        actualizarPermisos();
        decorarFormulario();
        refrescarPanel();
        RB.render();
      });
      cargarTodos();
      cargarCatalogo();
      VentasTools.onModuleChange(RB.module());
    },
    onModuleChange: onModuleChange,
    // loadRows() ya vuelve a pintar la vista; aqui solo se recalcula el panel
    // de metas con las ventas recien llegadas.
    onRowsLoaded: function () { if (RB && RB.module() === 'ventas') pintarPanelMetas(); },
    decorarFormulario: decorarFormulario,
    alEditar: alEditar,
    filtrar: filtrar,
    afterSave: afterSave,
    vistaActual: function () { return st.vista; },
    renderVista: function (container) {
      if (st.vista === 'calendario') renderCalendario(container);
      else if (st.vista === 'resumen') renderResumen(container);
      else if (st.vista === 'incentivos') renderIncentivos(container);
    }
  };
})();
