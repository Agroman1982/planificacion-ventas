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
    myGoal: null, teamGoals: [], goalsCache: {}, metaMonth: 0, metaYear: 0,
    // Panel superior de metas: periodo, plegado, metas del periodo y
    // contador de peticiones (descarta respuestas viejas al cambiar de mes).
    pMes: 0, pAnio: 0, pAbierto: true, pGoals: {}, pReq: 0,
    todos: [], pendingTodoId: null,
    // Incentivos: campañas, ventas cargadas y permisos que reporta el servidor.
    incCampanas: [], incVentas: [], incCampanaId: '', incPuedeAprobar: false, incPuedeExportar: false,
    prodCatalogo: [], catalogoFiltro: '',
    // Plan del mes: draft editable, planes del periodo, parametros y pestaña.
    plan: {
      mes: 0, anio: 0, ownerId: '', pestaña: 'plan', planes: [], config: { actividadesKey: [], clientesDestacados: [] },
      draft: null, clienteAbierto: '', curtain: '', cargado: false
    },
    vista: 'calendario', calY: 0, calM: 0,
    catalogo: { clientes: [], editable: false, total: 0 }, catTrabajo: [],
    fSemana: '', fEstado: '', fOwner: '', fOrigen: '',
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
      '    <button class="ghost small" data-vt="lista" style="display:none" aria-hidden="true">Lista</button>' +
      '    <button class="ghost small" data-vt="planMes" id="vtBtnPlan">Plan del mes</button>' +
      '    <button class="ghost small" data-vt="resumen">Resumen</button>' +
      '    <span class="vt-spacer" style="flex:1"></span>' +
      '    <button class="ghost small" data-vt="incentivos" id="vtIncentivos" data-orden="10">Incentivos</button>' +
      '    <button class="ghost small" data-vt="metas" id="vtMetas" data-orden="20">Metas</button>' +
      '    <button class="ghost small" data-vt="todo" id="vtTodo" data-orden="30">ToDo <span id="vtTodoNum" class="vt-todo-num cero">0</span></button>' +
      '    <button class="ghost small" data-vt="clientes" id="vtClientes" data-orden="40">Clientes</button>' +
      '    <button class="ghost small" data-vt="usuarios" id="vtUsuarios" data-orden="50">Vendedores</button>' +
      '  </div>' +
      '  <div class="grid vt-filtros">' +
      '    <div><label>Filtrar por semana</label><input id="vtFSemana" placeholder="Ej. Sem 42"></div>' +
      '    <div><label>Filtrar por estado</label><select id="vtFEstado"><option value="">Todos</option>' +
      ESTADOS.map(function (e) { return '<option value="' + e + '">' + e + '</option>'; }).join('') + '</select></div>' +
      '    <div><label>Origen</label><select id="vtFOrigen"><option value="">Todos</option>' +
      '<option value="plan">Plan del mes</option><option value="manual">Actividades manuales</option></select></div>' +
      '  </div>' +
      // Copia oculta: el selector visible vive ahora en el encabezado del
      // calendario, pero este id se conserva para filtros y panel de metas.
      '  <div id="vtFOwnerWrap" hidden><select id="vtFOwner"><option value="">Todos</option></select></div>' +
      '</div>';

    host.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-vt]') : null;
      if (!b) return;
      accion(b.getAttribute('data-vt'));
    });

    ['vtFSemana', 'vtFEstado', 'vtFOwner', 'vtFOrigen'].forEach(function (id) {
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
        return '<tr data-uid="' + esc(x.id) + '" class="' + cls + '" title="Click para abrir el calendario de ' + esc(x.name) + '">' +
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
        'Click en un vendedor para abrir su calendario.</div>';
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
        st.fOwner = id;
        var sel = $('vtFOwner'); if (sel) sel.value = id;
        // El periodo del calendario acompaña al mes que se esta consultando
        // en el panel de metas; en TOTAL se conserva el mes visible actual.
        if (st.pMes > 0) { st.calY = st.pAnio; st.calM = st.pMes - 1; }
        accion('calendario');
        var nav = document.querySelector('#viewContainer .vt-nav');
        if (nav) nav.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    [['vtIncentivos', true], ['vtMetas', jefe],
      ['vtClientes', u.role === 'admin' || u.role === 'supervisor'],
      ['vtUsuarios', u.role === 'admin']].forEach(function (p) {
      var el = $(p[0]); if (el) el.classList.toggle('hide', !p[1]);
    });
    var asignar = $('vtTodoAsignar'); if (asignar) asignar.classList.toggle('hide', !jefe);
    // Supervisor/admin trabajan desde Metas y el selector del calendario;
    // los filtros secundarios quedan en el DOM pero fuera de su interfaz.
    var filtros = document.querySelector('#vtToolbar .vt-filtros');
    if (filtros) filtros.classList.toggle('hide', u.role === 'admin' || u.role === 'supervisor');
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
    var ownerCal = $('vtCalOwner'); if (ownerCal) ownerCal.value = st.fOwner;
    st.fOrigen = $('vtFOrigen') ? $('vtFOrigen').value : '';
    RB.render();
  }

  function filtrar(lista) {
    return (lista || []).filter(function (r) {
      if (st.fSemana && String(r.semana || '').toLowerCase().indexOf(st.fSemana.toLowerCase()) < 0) return false;
      if (st.fEstado && r.estado !== st.fEstado) return false;
      if (st.fOwner && r.ownerId !== st.fOwner) return false;
      if (st.fOrigen === 'plan' && !r.origenPlan) return false;
      if (st.fOrigen === 'manual' && r.origenPlan) return false;
      return true;
    });
  }

  function accion(nombre) {
    if (nombre === 'lista' || nombre === 'calendario' || nombre === 'resumen' || nombre === 'incentivos' || nombre === 'planMes') {
      st.vista = nombre === 'lista' ? null : nombre;
      actualizarPermisos();
      if (nombre === 'incentivos' || nombre === 'planMes') {
        var meta = $('vtMetaTop'), todo = $('vtTodoTop');
        if (meta) meta.classList.add('hide');
        if (todo) todo.classList.add('hide');
        if (nombre === 'incentivos') cargarIncentivos(function () { RB.render(); });
        else cargarPlanDatos(function () { RB.render(); });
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
      var goles = res.data.goals || [];
      goles.forEach(function (g) {
        st.goalsCache[g.userId] = (st.goalsCache[g.userId] || 0) + Number(g.amount || 0);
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
    t.innerHTML = '<tr><th>Integrante</th><th>Meta (US$)</th><th>Realizado</th><th>%</th></tr>';
    if (!lista.length) t.innerHTML += '<tr><td colspan="4" class="muted">No hay vendedores visibles.</td></tr>';
    lista.forEach(function (x) {
      var g = st.goalsCache[x.id] || 0, r = realizadoPorUsuario[x.id] || 0;
      var tr = document.createElement('tr');
      tr.innerHTML = '<td>' + esc(x.name) + ' <span class="muted">(' + esc(ROLE_LABEL[x.role] || x.role) + ')</span></td>' +
        '<td><input type="number" min="0" step="0.01" class="vt-goal-input" data-uid="' + esc(x.id) + '" value="' + (st.goalsCache[x.id] !== undefined ? g : '') + '"' + (soloLectura ? ' disabled' : '') + '></td>' +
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
    var pend = Object.keys(cambios).filter(function (uid) {
      return cambios[uid].cambioMonto;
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
      // El cliente del ToDo usa el mismo listado maestro que el formulario.
      if (window.RainbowClientes) RainbowClientes.adjuntar($('vtTodoCliente'));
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
      // Se traen TODAS las ventas: la campaña activa solo filtra la tabla de
      // detalle, pero el consolidado incluye el mes completo (varias campañas).
      return api('GET', '/api/incentivos');
    }).then(function (rv) {
      if (rv && rv.ok) {
        st.incVentas = rv.data.ventas || [];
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
    // Detalle: solo la campaña seleccionada. Consolidado: TODAS las campañas visibles.
    var incVista = st.incVentas.filter(function (v) { return v.campanaId === st.incCampanaId; });
    var totalCampanas = st.incVentas.reduce(function (a, v) {
      return a + (Number(v.incentivoVendedor) || 0) + (Number(v.incentivoPromotor) || 0);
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
      '<div class="vt-kpis" style="grid-template-columns:repeat(2,1fr)">' +
      '<div class="vt-kpi"><span>Ventas de campaña</span><b>' + money(totalCampanas) + '</b><small>Todas tus campañas visibles</small></div>' +
      '<div class="vt-kpi"><span>Total de incentivos</span><b>' + money(totalCampanas) + '</b><small>Pendiente / aprobado / pagado</small></div>' +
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
    var porPersona = {};
    function sumarParticipante(id, nombre, tipo, v, incentivo, pagado) {
      if (!id) return;
      var k = tipo + ':' + id;
      if (!porPersona[k]) porPersona[k] = { id: id, tipo: tipo, nombre: nombre || '—', registradas: 0, aprobadas: 0, incentivo: 0, pendientes: 0, pagadas: 0 };
      var g = porPersona[k];
      g.registradas++;
      if (v.estado === 'Aprobado') {
        g.aprobadas++;
        g.incentivo += Number(incentivo) || 0;
        if (pagado) g.pagadas++;
        else g.pendientes += Number(incentivo) || 0;
      }
    }
    incVista.forEach(function (v) {
      // La venta pertenece al vendedor y, si existe, también al promotor.
      // Ambos deben aparecer como participantes liquidables del resumen.
      var pagoVendedor = v.pagadoVendedor === true || v.pagado === true;
      var pagoPromotor = v.pagadoPromotor === true || v.pagado === true;
      sumarParticipante(v.ownerId, v.ownerNombre, 'Vendedor', v, v.incentivoVendedor, pagoVendedor);
      if (v.promotorId) sumarParticipante(v.promotorId, v.promotorNombre, 'Promotor', v, v.incentivoPromotor, pagoPromotor);
    });
    var nombres = Object.keys(porPersona).sort(function (a, b) {
      return porPersona[a].nombre.localeCompare(porPersona[b].nombre, 'es');
    });

    html += '<div class="card" style="margin-top:14px"><h3 style="margin:0 0 10px;font-size:15px">Detalle de ventas</h3>';
    if (!incVista.length) {
      html += '<div class="muted">No hay ventas registradas en esta campaña.</div>';
    } else {
      html += '<div style="overflow-x:auto"><table class="vt-inc-tbl"><thead><tr>' +
        '<th>Fecha</th><th>Vendedor</th><th>Promotor</th><th>Cliente</th><th>Producto</th>' +
        '<th>Cant.</th><th>Base</th><th>Facturado</th><th>Utilidad</th><th>Inc. vendedor</th>' +
        '<th>Inc. promotor</th><th>Estado</th><th>Motivo de rechazo</th><th>Pago</th>' + (st.incPuedeAprobar || incVista.some(function (v) { return v.ownerId === u.id; }) ? '<th class="vt-inc-acciones">Acciones</th>' : '') +
        '</tr></thead><tbody>';
      incVista.forEach(function (v) {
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
          '<td class="vt-inc-acciones">' + (st.incPuedeAprobar && !v.pagado && !v.pagadoVendedor && !v.pagadoPromotor ?
            '<button class="small" data-inc-editar-estado="' + esc(v.id) + '">Editar</button>' : '') + '</td>' +
          '</tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';

    // Resumen por persona (para liquidar): solo jefe y coordinador. El
    // representante ve su propia tabla de ventas, no un resumen agregado.
    if ((esJefe || esCoordi) && nombres.length) {
      html += '<div class="card" style="margin-top:14px"><h3 style="margin:0 0 10px;font-size:15px">Resumen por representante</h3>' +
        '<div style="overflow-x:auto"><table class="vt-inc-tbl"><thead><tr>' +
        '<th>Representante</th><th>Ventas Registradas</th><th>Ventas Aprobadas</th>' +
        '<th>Incentivo Representante</th><th>Estado</th></tr></thead><tbody>';
      nombres.forEach(function (k) {
        var g = porPersona[k];
        var estado = g.pendientes > 0 ? '<span class="vt-inc-estado">Pendiente de pago</span>' :
          (g.pagadas > 0 ? '<span class="vt-inc-estado aprobado">Pagado</span>' : '<span class="vt-inc-estado">Sin pago pendiente</span>');
        var botonPago = esJefe ? '<button class="small" data-inc-pagar="' + esc(g.id) + '" data-inc-pagar-tipo="' + esc(g.tipo.toLowerCase()) + '" style="margin-left:8px">Registrar pago</button>' : '';
        html += '<tr><td><b>' + esc(g.nombre) + '</b><span class="vt-inc-role">' + esc(g.tipo) + '</span></td><td>' + g.registradas + '</td><td>' + g.aprobadas + '</td>' +
          '<td>' + money(g.incentivo) + '</td><td>' + estado + botonPago + '</td></tr>';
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

    container.querySelectorAll('[data-inc-editar-estado],[data-inc-pagar]').forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.incEditarEstado) abrirEditarEstado(b.dataset.incEditarEstado, container);
        else if (b.dataset.incPagar) abrirPago(b.dataset.incPagar, container, b.dataset.incPagarTipo || 'vendedor');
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

  function abrirEditarEstado(id, container) {
    var venta = st.incVentas.filter(function (v) { return v.id === id; })[0] || {};
    if (!venta.id) return;
    var estado = venta.estado === 'Aprobado' || venta.estado === 'Rechazado' ? venta.estado : 'Pendiente';
    var html = '<p>Corrige el estado de la venta de <b>' + esc(venta.ownerNombre || '—') + '</b> · ' +
      esc(venta.cliente || '') + '.</p>' +
      '<div><label>Estado</label><select id="vtEstadoEditar">' +
      '<option value="Aprobado"' + (estado === 'Aprobado' ? ' selected' : '') + '>Aprobar</option>' +
      '<option value="Rechazado"' + (estado === 'Rechazado' ? ' selected' : '') + '>Rechazar</option>' +
      '</select></div>' +
      '<div id="vtEstadoMotivoWrap"><label>Motivo del rechazo (obligatorio)</label>' +
      '<textarea id="vtEstadoMotivo" rows="3" maxlength="500" placeholder="Ej: El precio facturado no coincide con la factura">' +
      esc(venta.motivoRechazo || '') + '</textarea></div>' +
      '<div id="vtEstadoErr" class="vt-err"></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px"><button id="vtEstadoSave">Guardar estado</button>' +
      '<button class="ghost" id="vtEstadoCancel">Cancelar</button></div>';
    abrirModal('Editar estado de la venta', html, function () {
      var sel = $('vtEstadoEditar');
      var motivoWrap = $('vtEstadoMotivoWrap');
      function pintarMotivo() { motivoWrap.style.display = sel.value === 'Rechazado' ? '' : 'none'; }
      sel.onchange = pintarMotivo;
      pintarMotivo();
      $('vtEstadoCancel').onclick = cerrarModal;
      $('vtEstadoSave').onclick = function () {
        var nuevo = sel.value;
        var motivo = val('vtEstadoMotivo');
        if (nuevo === 'Rechazado' && !motivo) {
          error('vtEstadoErr', 'Escribe el motivo del rechazo.'); return;
        }
        error('vtEstadoErr', 'Guardando...', true);
        api('PUT', '/api/incentivos/' + encodeURIComponent(id) + '/' + (nuevo === 'Aprobado' ? 'aprobar' : 'rechazar'),
          nuevo === 'Aprobado' ? {} : { motivo: motivo }).then(function (r) {
            if (!r.ok) { error('vtEstadoErr', (r.data && r.data.error) || 'No se pudo actualizar'); return; }
            cerrarModal();
            toast(nuevo === 'Aprobado' ? 'Venta aprobada' : 'Venta rechazada');
            cargarIncentivos(function () { renderIncentivos(container); });
          });
      };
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

  function abrirPago(ownerId, container, participanteTipo) {
    var camp = campanaActual(); if (!camp) return;
    participanteTipo = participanteTipo === 'promotor' ? 'promotor' : 'vendedor';
    var venta = st.incVentas.filter(function (v) {
      return participanteTipo === 'promotor' ? v.promotorId === ownerId : v.ownerId === ownerId;
    })[0] || {};
    var nombre = participanteTipo === 'promotor' ? (venta.promotorNombre || ownerId) : (venta.ownerNombre || ownerId);
    var etiqueta = participanteTipo === 'promotor' ? 'promotor' : 'representante';
    var html = '<p>Se marcarán como <b>pagadas</b> todas las ventas aprobadas de <b>' + esc(nombre) + '</b> como ' + etiqueta + ' pendientes de pago en esta campaña.</p>' +
      '<div><label>Fecha de bonificación / pago</label><input type="date" id="vtPagoFecha" value="' + hoy() + '"></div>' +
      '<div id="vtPagoErr" class="vt-err"></div><button id="vtPagoSave" style="margin-top:12px">Registrar pago</button>';
    abrirModal('Registrar pago', html, function () {
      $('vtPagoSave').onclick = function () {
        api('POST', '/api/incentivos/pagar', {
          campanaId: camp.id, ownerId: ownerId, participanteTipo: participanteTipo, fechaPago: val('vtPagoFecha')
        }).then(function (r) {
          if (!r.ok) { error('vtPagoErr', (r.data && r.data.error) || 'No se pudo registrar'); return; }
          cerrarModal(); toast((r.data.pagadas || 0) + ' ventas marcadas como pagadas');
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
    RainbowXLSX.descargar('incentivos_' + (camp ? camp.nombre.replace(/[^\w\-]/g, '_') : 'campana') + '_' + fechaHoy() + '.xlsx', [
      { name: 'Detalle', cols: colsDet, rows: det },
      { name: 'Liquidacion', cols: colsPago, rows: pagos }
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

    // Selector de vendedor dentro del calendario (solo jefes) y mes desplegable.
    var ownerHtml = '';
    if (esJefe()) {
      ownerHtml = '<span class="vt-nav-lbl">Vendedor</span>' +
        '<select id="vtCalOwner" aria-label="Vendedor (equipo)">' +
        '<option value="">Todos</option>' + st.usuarios.map(function (x) {
          return '<option value="' + esc(x.id) + '"' + (x.id === st.fOwner ? ' selected' : '') + '>' +
            esc(x.name) + (x.id === (me() || {}).id ? ' (yo)' : '') + '</option>';
        }).join('') + '</select>';
    }
    var anioRef = new Date().getFullYear();
    var yDesde = Math.min(anioRef - 3, st.calY - 1);
    var yHasta = Math.max(anioRef + 3, st.calY + 1);
    var mesesHtml = '';
    for (var y = yDesde; y <= yHasta; y++) {
      for (var m = 0; m < 12; m++) {
        mesesHtml += '<option value="' + y + '-' + pad(m + 1) + '"' +
          (y === st.calY && m === st.calM ? ' selected' : '') + '>' +
          esc(MESES[m]) + ' ' + y + '</option>';
      }
    }
    var html = '<div class="card"><div class="vt-nav">' +
      '<button class="ghost small" id="vtCalPrev">Anterior</button>' +
      ownerHtml +
      '<select id="vtCalMes" aria-label="Mes del calendario">' + mesesHtml + '</select>' +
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
        var planChip = r.origenPlan
          ? '<span class="cal-mark plan" title="Creada desde Plan del mes">P</span>' : '';
        var tip = (porVendedor ? (on[r.ownerId] || '') + ' — ' : '') + (r.cliente || '') + ' · ' + (r.estado || 'En curso') +
          (programada > 0 ? ' · Venta programada: ' + money(programada) : '') +
          (r.origenPlan ? ' · Plan del mes' : '');
        html += '<span class="cal-chip" data-row="' + esc(r.id) + '" title="' + esc(tip) + '" style="background:' + color + ';color:' + tinta(color) + '">' +
          marca + dolar + planChip + esc(r.cliente || r.trabajo || 'Actividad') + '</span>';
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
      '<span><span class="cal-mark plan">P</span> Plan del mes</span>' +
      '</div></div>';
    container.innerHTML = html;

    $('vtCalPrev').onclick = function () { moverCal(-1); };
    $('vtCalNext').onclick = function () { moverCal(1); };
    $('vtCalHoy').onclick = function () { st.calY = new Date().getFullYear(); st.calM = new Date().getMonth(); RB.render(); };
    var ownerCal = $('vtCalOwner');
    if (ownerCal) ownerCal.onchange = function () {
      st.fOwner = ownerCal.value;
      var base = $('vtFOwner'); if (base) base.value = st.fOwner;
      RB.render();
    };
    var mesCal = $('vtCalMes');
    if (mesCal) mesCal.onchange = function () {
      var p = mesCal.value.split('-');
      if (p.length !== 2) return;
      st.calY = Number(p[0]); st.calM = Number(p[1]) - 1;
      RB.render();
    };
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
  function productoDeCatalogo(id) {
    return st.prodCatalogo.filter(function (p) { return p.id === id; })[0] || null;
  }
  // ------------------------------------------------------------------
  // Catálogo de productos: alta, baja lógica y recategorización (jefes)
  // ------------------------------------------------------------------
  function cargarCatalogoProductos(cb) {
    return api('GET', '/api/productos' + (esJefeInc() ? '?incluirInactivos=1' : '')).then(function (r) {
      if (r.ok) st.prodCatalogo = r.data.productos || [];
      if (cb) cb();
    });
  }
  function productosHtml() {
    var editable = esJefeInc();
    var dif = st.prodCatalogo.filter(function (p) { return p.esDiferenciado && p.activo !== false; }).length;
    var act = st.prodCatalogo.filter(function (p) { return p.activo !== false; }).length;
    return '<div class="vt-inc-cond"><div class="vt-inc-cond-grid">' +
      '<div><span class="k">Productos activos</span><span class="v">' + act + '</span></div>' +
      '<div><span class="k">Key Products</span><span class="v">' + dif + '</span></div>' +
      '<div><span class="k">Genéricos</span><span class="v">' + (act - dif) + '</span></div>' +
      '</div></div>' +
      (editable ? '<div class="grid" style="grid-template-columns:2fr 1fr auto;align-items:end;margin-top:12px">' +
        '<div><label>Nuevo producto</label><input id="vtProdNuevo" placeholder="Nombre comercial"></div>' +
        '<div><label>Categoría</label><select id="vtProdDif"><option value="0">Genérico</option><option value="1">Key Product</option></select></div>' +
        '<div><button id="vtProdAdd">Agregar</button></div></div>' : '') +
      '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">' +
      '<input id="vtProdBuscar" placeholder="Buscar producto" style="max-width:260px">' +
      '<select id="vtProdFiltro" style="max-width:200px"><option value="">Todos</option>' +
      '<option value="dif">Key Products</option><option value="gen">Genéricos</option>' +
      '<option value="inact">Retirados</option></select>' +
      (editable ? '<button class="ghost small" id="vtProdExcel">Exportar Excel</button>' : '') +
      '</div><div style="margin-top:10px;overflow-x:auto"><table class="vt-cat-tbl">' +
      '<thead><tr><th>Producto</th><th>Categoría</th><th>Estado</th>' + (editable ? '<th>Acciones</th>' : '') + '</tr></thead>' +
      '<tbody id="vtProdRows"></tbody></table></div>' +
      '<div class="vt-cat-nota">Retirar un producto no lo borra: queda inactivo para no romper actividades históricas. ' +
      'Si se recategoriza, las actividades ya generadas conservan la categoría vigente al momento de crearse.</div>';
  }
  function pintarProductos() {
    var tbody = $('vtProdRows'); if (!tbody) return;
    var q = (val('vtProdBuscar') || '').toLowerCase();
    var f = $('vtProdFiltro') ? $('vtProdFiltro').value : '';
    var lista = st.prodCatalogo.filter(function (p) {
      if (q && String(p.nombre).toLowerCase().indexOf(q) < 0) return false;
      if (f === 'dif') return !!p.esDiferenciado && p.activo !== false;
      if (f === 'gen') return !p.esDiferenciado && p.activo !== false;
      if (f === 'inact') return p.activo === false;
      return true;
    });
    tbody.innerHTML = lista.map(function (p) {
      return '<tr><td>' + esc(p.nombre) + '</td>' +
        '<td><span class="vt-cat-badge ' + (p.esDiferenciado ? 'dif' : 'gen') + '">' +
        (p.esDiferenciado ? 'Key Product' : 'Genérico') + '</span></td>' +
        '<td>' + (p.activo === false ? '<span class="vt-inc-estado rechazado">Retirado</span>' :
          '<span class="vt-inc-estado aprobado">Activo</span>') + '</td>' +
        (esJefeInc() ? '<td><button class="ghost small" data-prod-cat="' + esc(p.id) + '">' +
          (p.esDiferenciado ? 'Marcar genérico' : 'Marcar Key Product') + '</button> ' +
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
            rows: st.prodCatalogo.map(function (p) {
              return [p.nombre, p.esDiferenciado ? 'Key Product' : 'Genérico',
                p.activo === false ? 'Retirado' : 'Activo'];
            })
          }]);
        };
      }, 'vt-cat-modal');
    });
  }

  // ------------------------------------------------------------------
  // Plan del mes: metas por cliente, Key Products dinámicos y actividades
  // que se crean como filas reales de Ventas (con etiqueta "Plan").
  // ------------------------------------------------------------------
  function tiposDeActividad() {
    var s = RB.schema(), f = s && s.schema && s.schema.fields.filter(function (x) { return x.name === 'tipoActividad'; })[0];
    return f && Array.isArray(f.options) ? f.options : [];
  }
  function puedeVerOwner(id) {
    if (!id) return false;
    if (id === me().id) return true;
    return st.usuarios.some(function (u) { return u.id === id; });
  }
  function puedeEditarOwner() {
    if (!st.plan.puedeEditar) return false;
    if (st.plan.ownerId === me().id) return true;
    return esJefeInc();
  }
  function metaDeOwner() {
    var g = (st.plan.goals || []).filter(function (x) { return x.userId === st.plan.ownerId; })[0];
    return g ? Number(g.amount) || 0 : 0;
  }
  function planActual() {
    return st.plan.planes.filter(function (p) { return p.ownerId === st.plan.ownerId; })[0] || null;
  }
  function nuevoDraft() {
    return {
      id: '', ownerId: st.plan.ownerId, mes: st.plan.mes, anio: st.plan.anio,
      metaTotal: metaDeOwner(), keyProductos: [], clientes: [],
      ventasAdicionales: { monto: 0, nota: '' }, actividades: []
    };
  }
  function sincronizarDraft() {
    var p = planActual();
    if (p) {
      st.plan.draft = JSON.parse(JSON.stringify(p));
      st.plan.draft.actividades = Array.isArray(p.actividades) ? p.actividades.slice() : [];
      st.plan.draft.clientes = (p.clientes || []).map(function (c) {
        return Object.assign({}, c, { key: Array.isArray(c.key) ? c.key : [] });
      });
      st.plan.draft.keyProductos = Array.isArray(p.keyProductos) ? p.keyProductos : [];
    } else {
      st.plan.draft = nuevoDraft();
    }
  }
  function cargarPlanDatos(cb) {
    if (!st.plan.mes) { st.plan.mes = st.calM + 1; st.plan.anio = st.calY; }
    var q = '?mes=' + st.plan.mes + '&anio=' + st.plan.anio;
    Promise.all([
      api('GET', '/api/plan-mes' + q),
      api('GET', '/api/plan-config'),
      api('GET', '/api/productos' + (esJefeInc() ? '?incluirInactivos=1' : '')),
      api('GET', '/api/goals?month=' + st.plan.mes + '&year=' + st.plan.anio)
    ]).then(function (rs) {
      if (rs[0] && rs[0].ok) {
        st.plan.planes = rs[0].data.planes || [];
        st.plan.puedeEditar = rs[0].data.puedeEditar !== false;
      }
      if (rs[1] && rs[1].ok) {
        st.plan.config = {
          actividadesKey: rs[1].data.actividadesKey || [],
          clientesDestacados: rs[1].data.clientesDestacados || [],
          productosKey: rs[1].data.productosKey || []
        };
      }
      if (rs[2] && rs[2].ok) st.prodCatalogo = rs[2].data.productos || [];
      if (rs[3] && rs[3].ok) st.plan.goals = rs[3].data.goals || [];
      var vendedores = st.usuarios.filter(esVendedor);
      if (!puedeVerOwner(st.plan.ownerId) ||
          (!esVendedor(me()) && st.plan.ownerId === me().id && vendedores.length)) {
        st.plan.ownerId = vendedores.length ? vendedores[0].id : (me() ? me().id : '');
      }
      st.plan.cargado = true;
      sincronizarDraft();
      if (cb) cb();
    }).catch(function () { toast('No se pudo cargar el Plan del mes.'); });
  }
  function sumaKey(c) {
    return (c.key || []).reduce(function (s, k) { return s + (Number(k.monto) || 0); }, 0);
  }
  function genericoDe(c) { return Math.max(0, (Number(c.objetivo) || 0) - sumaKey(c)); }
  function resumenDraft() {
    var d = st.plan.draft || nuevoDraft();
    var clientes = (d.clientes || []).reduce(function (s, c) { return s + (Number(c.objetivo) || 0); }, 0);
    var ad = Number(d.ventasAdicionales && d.ventasAdicionales.monto) || 0;
    var meta = Number(d.metaTotal) || 0;
    return { clientes: clientes, adicionales: ad, total: clientes + ad, meta: meta, diferencia: clientes + ad - meta };
  }
  function guardarPlan(cb, silencioso) {
    var d = st.plan.draft;
    if (!d) return;
    if (!puedeEditarOwner()) { toast('No tienes permiso para editar este plan.'); return; }
    var clientes = (d.clientes || []).filter(function (c) { return c.cliente; }).map(function (c) {
      return { id: c.id, cliente: c.cliente, objetivo: Number(c.objetivo) || 0,
        key: (c.key || []).map(function (k) { return { productoId: k.productoId, monto: Number(k.monto) || 0 }; }) };
    });
    var body = {
      mes: st.plan.mes, anio: st.plan.anio, ownerId: st.plan.ownerId,
      keyProductos: (d.keyProductos || []).map(function (k) { return { productoId: k.productoId, nombre: k.nombre }; }),
      clientes: clientes,
      ventasAdicionales: { monto: Number(d.ventasAdicionales && d.ventasAdicionales.monto) || 0,
        nota: d.ventasAdicionales && d.ventasAdicionales.nota || '' }
    };
    return api('POST', '/api/plan-mes', body).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo guardar el plan.'); if (cb) cb(false); return; }
      var p = r.data.plan;
      var idx = -1;
      st.plan.planes.forEach(function (x, i) { if (x.ownerId === p.ownerId) idx = i; });
      if (idx >= 0) st.plan.planes[idx] = p; else st.plan.planes.push(p);
      st.plan.draft = JSON.parse(JSON.stringify(p));
      st.plan.draft.actividades = (p.actividades || []).slice();
      if (!silencioso) toast('Plan guardado.');
      if (cb) cb(true);
      return true;
    });
  }

  function renderPlan(container) {
    if (!st.plan.cargado) { container.innerHTML = '<p class="muted">Cargando Plan del mes...</p>'; cargarPlanDatos(function () { RB.render(); }); return; }
    if (!st.plan.draft) sincronizarDraft();
    var editable = puedeEditarOwner();
    var d = st.plan.draft, r = resumenDraft();
    var ownerOpts = st.usuarios.filter(function (u) { return esVendedor(u) || u.id === st.plan.ownerId; }).map(function (u) {
      return '<option value="' + esc(u.id) + '"' + (u.id === st.plan.ownerId ? ' selected' : '') + '>' + esc(u.name) + '</option>';
    }).join('');
    var pestañaPlan = st.plan.pestaña !== 'config';
    var html = '<div class="vt-plan">' +
      '<div class="vt-plan-head">' +
      '<h2>Plan del mes</h2>' +
      '<div class="vt-plan-nav"><button class="ghost small" id="vtPlanPrev">◀</button>' +
      '<strong>' + MESES[st.plan.mes - 1] + ' ' + st.plan.anio + '</strong>' +
      '<button class="ghost small" id="vtPlanNext">▶</button></div>' +
      '<select id="vtPlanOwner"' + (esJefe() ? '' : ' disabled') + '>' + ownerOpts + '</select>' +
      (editable ? '<button id="vtPlanGuardar">Guardar plan</button>' : '<span class="muted">Solo lectura</span>') +
      (editable && d.id ? '<button class="ghost small" id="vtPlanBorrar">Eliminar plan</button>' : '') +
      '</div>' +
      '<div class="vt-plan-tabs">' +
      '<button data-plantab="plan" class="' + (pestañaPlan ? 'activo' : '') + '">Plan del mes</button>' +
      (esJefeInc() ? '<button data-plantab="config" class="' + (!pestañaPlan ? 'activo' : '') + '">Gestor de parámetros</button>' : '') +
      '</div>';
    if (pestañaPlan) {
      html += planHtml(d, r, editable);
    } else {
      html += gestorHtml();
    }
    html += '</div>';
    container.innerHTML = html;
    wirePlan(container, editable);
  }

  function planHtml(d, r, editable) {
    var dif = r.diferencia;
    var cls = Math.abs(dif) < 0.01 ? 'ok' : 'mal';
    var difTxt = Math.abs(dif) < 0.01 ? 'Cuadra con la meta' :
      (dif < 0 ? 'Faltan ' + money(-dif) : 'Sobra ' + money(dif));
    var habilitados = (st.plan.config.productosKey || []);
    var opcionesDif = st.prodCatalogo.filter(function (p) {
      return p.esDiferenciado && p.activo !== false &&
        (!habilitados.length || habilitados.indexOf(p.id) >= 0) &&
        !(d.keyProductos || []).some(function (k) { return k.productoId === p.id; });
    }).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.nombre) + '</option>';
    }).join('');
    var html = '<div class="vt-plan-resumen">' +
      '<div><span class="k">Meta del mes</span><span class="v">' + money(r.meta) + '</span></div>' +
      '<div><span class="k">Clientes Prisma</span><span class="v">' + money(r.clientes) + '</span></div>' +
      '<div><span class="k">Ventas adicionales</span><span class="v">' + money(r.adicionales) + '</span></div>' +
      '<div class="' + cls + '"><span class="k">Resultado</span><span class="v">' + difTxt + '</span></div>' +
      '</div>';
    // Key products: cantidad libre, etiquetados A, B, C, D...
    html += '<section class="vt-plan-sec"><h3>Productos Key del mes</h3>' +
      '<p class="muted">Elige cuántos productos Key necesitas. Pueden ser los que llevan estrella en el catálogo.</p>' +
      '<div class="vt-plan-keys">' + ((d.keyProductos || []).map(function (k) {
        return '<span class="vt-plan-key">' + esc(k.etiqueta) + ' · ' + esc(k.nombre) +
          (editable ? ' <button class="vt-plan-x" data-key-quit="' + esc(k.productoId) + '">×</button>' : '') + '</span>';
      }).join('') || '<span class="muted">Aún no elegiste productos Key.</span>') + '</div>';
    if (editable) {
      html += '<div class="vt-plan-add"><select id="vtPlanKeyNuevo"><option value="">Elegir Key Product</option>' + opcionesDif + '</select>' +
        '<button class="ghost small" id="vtPlanKeyAdd">Agregar Key</button></div>';
    }
    html += '</section>';
    // Clientes
    html += '<section class="vt-plan-sec"><h3>Clientes Prisma del mes</h3>';
    if (editable) {
      var dest = st.plan.config.clientesDestacados || [];
      html += '<div class="vt-plan-add"><input id="vtPlanCliBuscar" list="vtPlanCliDatos" placeholder="Buscar cliente">' +
        '<datalist id="vtPlanCliDatos">' + (st.catalogo.clientes || []).map(function (c) {
          return '<option value="' + esc(c) + '"></option>';
        }).join('') + '</datalist>' +
        '<button class="ghost small" id="vtPlanCliAdd">Agregar cliente</button></div>';
      if (dest.length) {
        html += '<div class="vt-plan-dest">' + dest.map(function (c) {
          return '<button class="ghost small" data-cli-dest-add="' + esc(c) + '">★ ' + esc(c) + '</button>';
        }).join('') + '</div>';
      }
    }
    var clientes = d.clientes || [];
    html += '<div id="vtPlanClientes">' + (clientes.length ? clientes.map(function (c) {
      var abierto = st.plan.clienteAbierto === c.id;
      var actSell = (d.actividades || []).filter(function (a) { return a.cliente === c.cliente && a.categoria === 'sellout'; });
      var actKey = (d.actividades || []).filter(function (a) { return a.cliente === c.cliente && a.categoria === 'key'; });
      var keyCells = (d.keyProductos || []).map(function (k) {
        var val = (c.key || []).filter(function (x) { return x.productoId === k.productoId; })[0];
        return '<div><label>' + esc(k.etiqueta) + ' · ' + esc(k.nombre) + '</label>' +
          '<input type="number" min="0" step="0.01" data-key-mon="' + esc(c.id) + '|' + esc(k.productoId) + '" value="' + (val ? val.monto : 0) + '"' + (editable ? '' : ' disabled') + '></div>';
      }).join('');
      return '<div class="vt-plan-cliente">' +
        '<div class="vt-plan-clihead" data-cli-open="' + esc(c.id) + '">' +
        '<span class="vt-plan-flecha">' + (abierto ? '▾' : '▸') + '</span>' +
        '<strong>' + esc(c.cliente) + '</strong>' +
        '<span class="muted">Objetivo ' + money(c.objetivo) + ' · Genérico ' + money(genericoDe(c)) + '</span>' +
        (editable ? '<button class="vt-plan-x" data-cli-quit="' + esc(c.id) + '">×</button>' : '') +
        '</div>' +
        (abierto ? '<div class="vt-plan-curtain abierto"><div class="grid">' +
          '<div><label>Objetivo del cliente (US$)</label><input type="number" min="0" step="0.01" data-cli-obj="' + esc(c.id) + '" value="' + (Number(c.objetivo) || 0) + '"' + (editable ? '' : ' disabled') + '></div>' +
          keyCells + '</div>' +
          '<div class="vt-plan-generic">Venta de genéricos (automática): <strong>' + money(genericoDe(c)) + '</strong></div>' +
          '<div class="vt-plan-curtains">' +
          cortinaHtml('sellout', 'Sell-out Genéricos', c, actSell, editable) +
          cortinaHtml('key', 'Actividades KEY PRODUCTS', c, actKey, editable) +
          '</div></div>' : '') +
        '</div>';
    }).join('') : '<p class="muted">Agrega clientes para empezar el plan.</p>') + '</div>';
    html += '</section>';
    html += '<section class="vt-plan-sec"><h3>Ventas adicionales</h3>' +
      '<p class="muted">Ventas con clientes pequeños o eventuales que completan la meta.</p>' +
      '<div class="grid"><div><label>Monto (US$)</label><input type="number" min="0" step="0.01" id="vtPlanAdMonto" value="' + ((d.ventasAdicionales || {}).monto || 0) + '"' + (editable ? '' : ' disabled') + '></div>' +
      '<div><label>Nota (opcional)</label><input id="vtPlanAdNota" value="' + esc((d.ventasAdicionales || {}).nota || '') + '"' + (editable ? '' : ' disabled') + '></div></div></section>';
    return html;
  }

  function cortinaHtml(tipo, titulo, cliente, acts, editable) {
    var abierto = st.plan.curtain === cliente.id + '|' + tipo;
    return '<div class="vt-plan-curtain2">' +
      '<button class="vt-plan-curhead" data-cur-open="' + esc(cliente.id) + '|' + tipo + '">' +
      (abierto ? '▾' : '▸') + ' ' + titulo + ' <span class="muted">(' + acts.length + ')</span></button>' +
      (abierto ? '<div class="vt-plan-curbody">' +
        (acts.length ? acts.map(function (a) {
          return '<div class="vt-plan-act"><span class="vt-plan-fecha">' + esc(fmtFecha(a.fecha)) + '</span>' +
            '<span>' + esc(a.tipo) + (a.producto ? ' · ' + esc(a.producto) : '') + '</span>' +
            '<span class="muted">' + esc(a.descripcion || '') + (a.monto ? ' · ' + money(a.monto) : '') + '</span>' +
            (editable ? '<button class="vt-plan-x" data-act-del="' + esc(a.rowId || a.id) + '">×</button>' : '') + '</div>';
        }).join('') : '<p class="muted">Sin actividades planificadas.</p>') +
        (editable ? '<button class="ghost small" data-act-add="' + esc(cliente.cliente) + '|' + tipo + '">+ Agregar actividad</button>' : '') +
        '</div>' : '') +
      '</div>';
  }

  function gestorHtml() {
    var acts = st.plan.config.actividadesKey || [];
    var dest = st.plan.config.clientesDestacados || [];
    var prodsKey = st.plan.config.productosKey || [];
    var todosKey = st.prodCatalogo.filter(function (p) { return p.esDiferenciado && p.activo !== false; });
    var html = '<section class="vt-plan-sec"><h3>Actividades KEY PRODUCTS</h3>' +
      '<p class="muted">Estas opciones aparecen en el desplegable de Actividades KEY del plan.</p>' +
      '<div class="vt-plan-add"><input id="vtCfgAct" placeholder="Ej. Lanzamiento"><button class="ghost small" id="vtCfgActAdd">Agregar</button></div>' +
      '<div class="vt-plan-keys">' + acts.map(function (a) {
        return '<span class="vt-plan-key">' + esc(a) + ' <button class="vt-plan-x" data-cfg-act-quit="' + esc(a) + '">×</button></span>';
      }).join('') + '</div></section>';
    html += '<section class="vt-plan-sec"><h3>Clientes destacados</h3>' +
      '<p class="muted">Aparecen con estrella y arriba en la elección del plan. El representante puede elegir cualquier cliente.</p>' +
      '<div class="vt-plan-add"><input id="vtCfgCli" list="vtCfgCliDatos" placeholder="Cliente">' +
      '<datalist id="vtCfgCliDatos">' + (st.catalogo.clientes || []).map(function (c) {
        return '<option value="' + esc(c) + '"></option>';
      }).join('') + '</datalist><button class="ghost small" id="vtCfgCliAdd">Marcar</button></div>' +
      '<div class="vt-plan-keys">' + dest.map(function (c) {
        return '<span class="vt-plan-key">★ ' + esc(c) + ' <button class="vt-plan-x" data-cfg-cli-quit="' + esc(c) + '">×</button></span>';
      }).join('') + '</div></section>';
    html += '<section class="vt-plan-sec"><h3>Productos Key disponibles</h3>' +
      '<p class="muted">Marca cuáles podrá elegir el representante en «Elegir Key Product». Si no marcas ninguno, se ofrecen todos los Key Products activos.</p>' +
      '<div id="vtCfgKeyProds" class="vt-cat-checks">' + (todosKey.length ? todosKey.map(function (p) {
        var marcado = !prodsKey.length || prodsKey.indexOf(p.id) >= 0;
        return '<label class="vt-cat-check"><input type="checkbox" data-cfg-keyprod="' + esc(p.id) + '"' +
          (marcado ? ' checked' : '') + '> ' + esc(p.nombre) + '</label>';
      }).join('') : '<span class="muted">No hay Key Products activos.</span>') + '</div></section>';
    html += '<section class="vt-plan-sec"><h3>Catálogo de productos</h3><div id="vtPlanProductos">' + productosHtml() + '</div></section>';
    html += '<div class="vt-plan-foot"><button id="vtCfgGuardar">Guardar parámetros</button></div>';
    return html;
  }

  function wireProductos(base) {
    base = base || document;
    var buscar = base.querySelector ? base.querySelector('#vtProdBuscar') : $('vtProdBuscar');
    var filtro = base.querySelector ? base.querySelector('#vtProdFiltro') : $('vtProdFiltro');
    var add = base.querySelector ? base.querySelector('#vtProdAdd') : $('vtProdAdd');
    var excel = base.querySelector ? base.querySelector('#vtProdExcel') : $('vtProdExcel');
    if (buscar) buscar.oninput = pintarProductos;
    if (filtro) filtro.onchange = pintarProductos;
    if (add) add.onclick = function () {
      var nombre = (base.querySelector ? base.querySelector('#vtProdNuevo') : $('vtProdNuevo')).value.trim();
      if (!nombre) { toast('Escribe el nombre del producto'); return; }
      api('POST', '/api/productos', { nombre: nombre, esDiferenciado: base.querySelector('#vtProdDif').value === '1' }).then(function (r) {
        if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo agregar'); return; }
        cargarCatalogoProductos(function () { pintarProductos(); });
      });
    };
    if (excel) excel.onclick = function () {
      if (typeof RainbowXLSX === 'undefined') { toast('No se pudo cargar el generador de Excel.'); return; }
      RainbowXLSX.descargar('catalogo_productos_' + hoy() + '.xlsx', [{
        name: 'Catálogo',
        cols: [{ label: 'Producto', width: 32, type: 'text' }, { label: 'Categoría', width: 18, type: 'text' }, { label: 'Estado', width: 14, type: 'text' }],
        rows: st.prodCatalogo.map(function (p) { return [p.nombre, p.esDiferenciado ? 'Key Product' : 'Genérico', p.activo === false ? 'Retirado' : 'Activo']; })
      }]);
    };
    pintarProductos();
  }

  function wirePlan(container, editable) {
    var q = function (id) { return container.querySelector ? container.querySelector('#' + id) : $(id); };
    var prev = q('vtPlanPrev'), next = q('vtPlanNext');
    if (prev) prev.onclick = function () {
      st.plan.mes--; if (st.plan.mes < 1) { st.plan.mes = 12; st.plan.anio--; }
      st.plan.clienteAbierto = ''; st.plan.curtain = ''; cargarPlanDatos(function () { RB.render(); });
    };
    if (next) next.onclick = function () {
      st.plan.mes++; if (st.plan.mes > 12) { st.plan.mes = 1; st.plan.anio++; }
      st.plan.clienteAbierto = ''; st.plan.curtain = ''; cargarPlanDatos(function () { RB.render(); });
    };
    var owner = q('vtPlanOwner');
    if (owner) owner.onchange = function () {
      st.plan.ownerId = owner.value; st.plan.clienteAbierto = ''; st.plan.curtain = '';
      sincronizarDraft(); RB.render();
    };
    container.querySelectorAll('[data-plantab]').forEach(function (b) {
      b.onclick = function () { st.plan.pestaña = b.getAttribute('data-plantab'); RB.render(); };
    });
    if (q('vtPlanGuardar')) q('vtPlanGuardar').onclick = function () { guardarPlan(function () { RB.render(); }); };
    if (q('vtPlanBorrar')) q('vtPlanBorrar').onclick = function () {
      if (!confirm('¿Eliminar el plan y todas sus actividades del calendario?')) return;
      api('DELETE', '/api/plan-mes/' + encodeURIComponent(st.plan.draft.id)).then(function (r) {
        if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo eliminar'); return; }
        st.plan.planes = st.plan.planes.filter(function (p) { return p.id !== st.plan.draft.id; });
        sincronizarDraft(); RB.loadRows(); RB.render();
      });
    };
    if (editable && q('vtPlanKeyAdd')) q('vtPlanKeyAdd').onclick = function () {
      var id = q('vtPlanKeyNuevo').value; if (!id) { toast('Elige un producto'); return; }
      var p = productoDeCatalogo(id); if (!p) return;
      if ((st.plan.draft.keyProductos || []).some(function (k) { return k.productoId === id; })) return;
      st.plan.draft.keyProductos.push({ productoId: id, nombre: p.nombre,
        etiqueta: String.fromCharCode(65 + st.plan.draft.keyProductos.length) });
      RB.render();
    };
    container.querySelectorAll('[data-key-quit]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-key-quit');
        var d = st.plan.draft;
        d.keyProductos = (d.keyProductos || []).filter(function (k) { return k.productoId !== id; });
        d.keyProductos.forEach(function (k, i) { k.etiqueta = String.fromCharCode(65 + i); });
        (d.clientes || []).forEach(function (c) { c.key = (c.key || []).filter(function (k) { return k.productoId !== id; }); });
        RB.render();
      };
    });
    if (editable && q('vtPlanCliAdd')) q('vtPlanCliAdd').onclick = function () {
      var nombre = q('vtPlanCliBuscar').value.trim(); if (!nombre) { toast('Escribe un cliente'); return; }
      if ((st.plan.draft.clientes || []).some(function (c) { return norm(c.cliente) === norm(nombre); })) { toast('Ese cliente ya está en el plan'); return; }
      st.plan.draft.clientes.push({ id: uidLocal('cli'), cliente: nombre, objetivo: 0,
        key: (st.plan.draft.keyProductos || []).map(function (k) {
          return { productoId: k.productoId, nombre: k.nombre, etiqueta: k.etiqueta, monto: 0 };
        }) });
      RB.render();
    };
    container.querySelectorAll('[data-cli-dest-add]').forEach(function (b) {
      b.onclick = function () {
        var nombre = b.getAttribute('data-cli-dest-add');
        var input = q('vtPlanCliBuscar'); if (input) input.value = nombre;
        if (q('vtPlanCliAdd')) q('vtPlanCliAdd').click();
      };
    });
    container.querySelectorAll('[data-cli-open]').forEach(function (b) {
      b.onclick = function (e) {
        if (e.target.closest('button') && e.target !== b) return;
        var id = b.getAttribute('data-cli-open');
        st.plan.clienteAbierto = st.plan.clienteAbierto === id ? '' : id;
        RB.render();
      };
    });
    container.querySelectorAll('[data-cli-quit]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-cli-quit');
        var c = (st.plan.draft.clientes || []).filter(function (x) { return x.id === id; })[0];
        st.plan.draft.clientes = st.plan.draft.clientes.filter(function (x) { return x.id !== id; });
        if (c) st.plan.draft.actividades = (st.plan.draft.actividades || []).filter(function (a) { return a.cliente !== c.cliente; });
        RB.render();
      };
    });
    container.querySelectorAll('[data-cli-obj]').forEach(function (el) {
      el.onchange = function () {
        var id = el.getAttribute('data-cli-obj');
        var c = (st.plan.draft.clientes || []).filter(function (x) { return x.id === id; })[0];
        if (c) { c.objetivo = Number(el.value) || 0; RB.render(); }
      };
    });
    container.querySelectorAll('[data-key-mon]').forEach(function (el) {
      el.onchange = function () {
        var p = el.getAttribute('data-key-mon').split('|');
        var c = (st.plan.draft.clientes || []).filter(function (x) { return x.id === p[0]; })[0];
        if (!c) return;
        var k = (c.key || []).filter(function (x) { return x.productoId === p[1]; })[0];
        if (k) { k.monto = Number(el.value) || 0; RB.render(); }
      };
    });
    if (q('vtPlanAdMonto')) q('vtPlanAdMonto').onchange = function () {
      st.plan.draft.ventasAdicionales.monto = Number(this.value) || 0; RB.render();
    };
    if (q('vtPlanAdNota')) q('vtPlanAdNota').onchange = function () {
      st.plan.draft.ventasAdicionales.nota = this.value; RB.render();
    };
    container.querySelectorAll('[data-cur-open]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-cur-open');
        st.plan.curtain = st.plan.curtain === k ? '' : k; RB.render();
      };
    });
    container.querySelectorAll('[data-act-add]').forEach(function (b) {
      b.onclick = function () {
        var p = b.getAttribute('data-act-add').split('|');
        abrirActividadPlan(p[0], p[1]);
      };
    });
    container.querySelectorAll('[data-act-del]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-act-del');
        if (!confirm('¿Eliminar esta actividad del plan y del calendario?')) return;
        api('DELETE', '/api/plan-mes/' + encodeURIComponent(st.plan.draft.id) + '/actividades/' + encodeURIComponent(id)).then(function (r) {
          if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo eliminar'); return; }
          st.plan.draft.actividades = (st.plan.draft.actividades || []).filter(function (a) { return a.rowId !== id && a.id !== id; });
          RB.loadRows(); RB.render();
        });
      };
    });
    if (st.plan.pestaña === 'config') wireConfig(container);
  }

  function wireConfig(container) {
    var q = function (id) { return container.querySelector ? container.querySelector('#' + id) : $(id); };
    if (q('vtCfgActAdd')) q('vtCfgActAdd').onclick = function () {
      var v = q('vtCfgAct').value.trim(); if (!v) return;
      if (st.plan.config.actividadesKey.indexOf(v) < 0) st.plan.config.actividadesKey.push(v);
      q('vtCfgAct').value = ''; RB.render();
    };
    container.querySelectorAll('[data-cfg-act-quit]').forEach(function (b) {
      b.onclick = function () {
        var v = b.getAttribute('data-cfg-act-quit');
        st.plan.config.actividadesKey = st.plan.config.actividadesKey.filter(function (x) { return x !== v; });
        RB.render();
      };
    });
    if (q('vtCfgCliAdd')) q('vtCfgCliAdd').onclick = function () {
      var v = q('vtCfgCli').value.trim(); if (!v) return;
      if (st.plan.config.clientesDestacados.indexOf(v) < 0) st.plan.config.clientesDestacados.push(v);
      q('vtCfgCli').value = ''; RB.render();
    };
    container.querySelectorAll('[data-cfg-cli-quit]').forEach(function (b) {
      b.onclick = function () {
        var v = b.getAttribute('data-cfg-cli-quit');
        st.plan.config.clientesDestacados = st.plan.config.clientesDestacados.filter(function (x) { return x !== v; });
        RB.render();
      };
    });
    if (q('vtCfgGuardar')) q('vtCfgGuardar').onclick = function () {
      st.plan.config.productosKey = Array.prototype.filter.call(
        container.querySelectorAll('[data-cfg-keyprod]'), function (c) { return c.checked; }
      ).map(function (c) { return c.getAttribute('data-cfg-keyprod'); });
      api('PUT', '/api/plan-config', st.plan.config).then(function (r) {
        if (!r.ok) { toast((r.data && r.data.error) || 'No se pudo guardar'); return; }
        st.plan.config.actividadesKey = r.data.actividadesKey || [];
        st.plan.config.clientesDestacados = r.data.clientesDestacados || [];
        st.plan.config.productosKey = r.data.productosKey || [];
        toast('Parámetros guardados.'); RB.render();
      });
    };
    var prods = q('vtPlanProductos'); if (prods) wireProductos(prods);
  }

  function uidLocal(prefix) { return prefix + '_' + Math.random().toString(36).slice(2, 10); }

  function abrirActividadPlan(cliente, categoria) {
    var d = st.plan.draft;
    if (!d || !d.id) {
      toast('Guarda el plan antes de agregar actividades.');
      return;
    }
    var esKey = categoria === 'key';
    var tipos = esKey ? (st.plan.config.actividadesKey || []) : tiposDeActividad();
    var prods = esKey ? (d.keyProductos || []).map(function (k) {
      return { id: k.productoId, nombre: k.nombre };
    }) : st.prodCatalogo.filter(function (p) { return !p.esDiferenciado && p.activo !== false; });
    var prefijo = st.plan.anio + '-' + pad(st.plan.mes) + '-';
    var porDefecto = prefijo + pad(Math.min(new Date().getDate(), new Date(st.plan.anio, st.plan.mes, 0).getDate()));
    var html = '<div class="vt-inc-cond"><strong>' + esc(cliente) + '</strong> · ' +
      (esKey ? 'Actividad KEY PRODUCTS' : 'Sell-out Genéricos') + '</div>' +
      '<div class="grid">' +
      '<div><label>Fecha *</label><input type="date" id="vtActFecha" value="' + porDefecto + '" min="' + prefijo + '01" max="' + prefijo + pad(new Date(st.plan.anio, st.plan.mes, 0).getDate()) + '"></div>' +
      '<div><label>Tipo de actividad *</label><select id="vtActTipo">' + tipos.map(function (t) {
        return '<option value="' + esc(t) + '">' + esc(t) + '</option>';
      }).join('') + '</select></div>' +
      '<div><label>Producto *</label><select id="vtActProd">' + prods.map(function (p) {
        return '<option value="' + esc(p.id) + '">' + esc(p.nombre) + '</option>';
      }).join('') + '</select></div>' +
      '<div><label>Venta programada (US$)</label><input type="number" min="0" step="0.01" id="vtActMonto" value="0"></div>' +
      '<div style="grid-column:1/-1"><label>Descripción</label><textarea id="vtActDesc" placeholder="Qué se hará en esta actividad"></textarea></div>' +
      '</div><div id="vtActErr" class="vt-err"></div>' +
      '<button id="vtActGuardar">Guardar actividad</button>';
    abrirModal('Nueva actividad del plan', html, function () {
      $('vtActGuardar').onclick = function () {
        var boton = $('vtActGuardar');
        var grabar = function () {
          var actual = st.plan.draft;
          var body = {
            cliente: cliente, categoria: categoria, fecha: val('vtActFecha'),
            tipo: val('vtActTipo'), productoId: val('vtActProd'),
            monto: Number(val('vtActMonto')) || 0, descripcion: val('vtActDesc')
          };
          api('POST', '/api/plan-mes/' + encodeURIComponent(actual.id) + '/actividades', body).then(function (r) {
            boton.disabled = false;
            if (!r.ok) { error('vtActErr', (r.data && r.data.error) || 'No se pudo guardar'); return; }
            actual.actividades.push(r.data.actividad);
            cerrarModal();
            RB.loadRows();
            RB.render();
            toast('Actividad agregada al calendario con etiqueta Plan.');
          });
        };
        boton.disabled = true;
        // Si el rep agregó Key Products pero aún no pulsó "Guardar plan",
        // se persisten primero para que la validación del servidor los vea.
        if (puedeEditarOwner()) {
          guardarPlan(function (ok) { if (ok) grabar(); else boton.disabled = false; }, true);
        } else grabar();
      };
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
      st.plan.mes = st.calM + 1; st.plan.anio = st.calY; st.plan.ownerId = me() ? me().id : '';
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
      else if (st.vista === 'planMes') renderPlan(container);
    }
  };
})();
