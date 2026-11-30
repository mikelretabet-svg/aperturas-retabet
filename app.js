/* =====================================================================
   Aperturas RETAbet · Panel de seguimiento · Paso 3
   JavaScript sin framework. Todos los cálculos (avance, estados, vencimientos)
   vienen de las vistas de la base de datos; aquí solo se presentan.
   ===================================================================== */
'use strict';

(function () {
  const CFG = window.APP_CONFIG;
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'aperturas-retabet-sesion' }
  });

  // ---------------------------------------------------------------
  // Textos fijos
  // ---------------------------------------------------------------
  const ESTADO_TAREA = { no_iniciada: 'No iniciada', en_curso: 'En curso', bloqueada: 'Bloqueada', hecha: 'Hecha', no_aplica: 'No aplica' };
  const ESTADO_TIENDA = { en_plazo: 'En plazo', en_riesgo: 'En riesgo', bloqueada: 'Bloqueada', lista_para_abrir: 'Lista para abrir', abierta: 'Abierta', sin_calendarizar: 'Sin calendarizar' };
  const PRIORIDAD = { critica: 'Crítica', alta: 'Alta', media: 'Media', baja: 'Baja' };
  const ROL = { admin: 'Administrador', director: 'Dirección', responsable: 'Responsable de tienda' };
  const CAMPO = {
    estado: 'Estado', motivo_bloqueo: 'Motivo de bloqueo', responsable_texto: 'Responsable', enlace: 'Enlace', notas: 'Notas',
    fecha_limite_manual: 'Fecha límite', fecha_apertura: 'Fecha de apertura', fecha_inicio: 'Firma del contrato', fecha_obra: 'Inicio de obra',
    go_decision: 'Autorización de apertura', go_motivo: 'Motivo del aplazamiento', go_por: 'Decidido por', go_en: 'Fecha de decisión',
    abierta_en: 'Apertura registrada', abierta_por: 'Apertura registrada por', checklist_firmado_por: 'Checklist firmado por', checklist_firmado_en: 'Fecha de firma', titulo: 'Título', prioridad: 'Prioridad',
    responsable_nombre: 'Responsable de tienda', peso: 'Peso', requisito: 'Requisito', hito: 'Hito'
  };
  const PESTANAS = [['tareas', 'Tareas'], ['calendario', 'Calendario'], ['departamentos', 'Departamentos'], ['requisitos', 'Requisitos de apertura'], ['historial', 'Historial']];

  // ---------------------------------------------------------------
  // Estado de la aplicación
  // ---------------------------------------------------------------
  const S = {
    yo: null,            // perfil del usuario conectado
    tiendas: [], tareas: [], hitosTienda: [], requisitosTienda: [],
    departamentos: [], hitos: [], dependencias: [], perfiles: [],
    cargadoEn: null,
    filtros: { dpto: '', estado: 'pendientes', hito: '', vence: '', texto: '', criticas: false },
    filtroDpto: { tienda: '', verHechas: false },
    verTodasProximas: false,
    filtroCal: { dpto: '', ocultarHechas: false },
    calAbiertos: new Set(),   // bloques del calendario desplegados (por defecto, todos plegados)
    fotos: [],           // datos de las fotos (los ficheros están en Storage)
    urls: {},            // caché de enlaces firmados: ruta -> { url, hasta }
    avisos: [],          // avisos de la campana (los últimos 100)
    cola: [],            // cambios guardados sin conexión, pendientes de enviar
    recientes: new Map(),// id de tarea/tienda cambiada por otra persona -> momento (para resaltarla)
    vivo: 'conectando',  // estado de la conexión en vivo
    tareaAbierta: null, versionAbierta: null, formSucio: false,
    pendienteRepintar: false
  };
  let canal = null;
  const ALMACEN = 'fotos-tareas';

  // ---------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------
  const $ = (sel) => document.querySelector(sel);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtMes = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
  const fmtLargo = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const fmtHora = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
  const aFecha = (s) => (s ? new Date(s + 'T12:00:00') : null);
  const fCorta = (s) => (s ? fmtMes.format(aFecha(s)).replace('.', '') : '—');
  const fLarga = (s) => (s ? fmtLargo.format(aFecha(s)) : '—');
  const fHora = (s) => (s ? fmtHora.format(new Date(s)) : '—');
  const nombrePerfil = (uid) => (S.perfiles.find((p) => p.auth_uid === uid) || {}).nombre || '';
  const tiendaPorId = (id) => S.tiendas.find((t) => t.id === id);
  const tareaPorId = (id) => S.tareas.find((t) => t.id === id);
  const dptoNombre = (c) => (S.departamentos.find((d) => d.codigo === c) || {}).nombre || c;
  const hitoNombre = (c) => (S.hitos.find((h) => h.codigo === c) || {}).nombre || '';
  const enlaceSeguro = (u) => /^https?:\/\//i.test(u || '');
  const abierta = (t) => t.estado !== 'hecha' && t.estado !== 'no_aplica';

  // Texto relativo del vencimiento
  function relDias(d, estado) {
    if (d === null || d === undefined) return '';
    if (estado === 'hecha') return 'Hecha';
    if (estado === 'no_aplica') return '';
    if (d < 0) return 'Vencida hace ' + (-d) + (d === -1 ? ' día' : ' días');
    if (d === 0) return 'Vence hoy';
    if (d === 1) return 'Vence mañana';
    return 'En ' + d + ' días';
  }
  const et = (clase, texto) => `<span class="et ${esc(clase)}">${esc(texto)}</span>`;
  // Estado que se muestra de una tienda. Si Dirección la ha aplazado no se muestra «Lista para abrir».
  function etTienda(t) {
    if (t.estado === 'lista_para_abrir' && t.go_decision === 'no_go') return et('bloqueada', 'Aplazada');
    if (t.estado === 'lista_para_abrir' && t.go_decision !== 'go') return et('lista_para_abrir', 'Lista · falta autorizar');
    return et(t.estado, ESTADO_TIENDA[t.estado] || t.estado);
  }
  const barra = (pct, extra = '') => `<div class="barra-avance ${extra}" role="img" aria-label="${pct}%"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;

  // Avance por departamento: misma fórmula que la base de datos
  function avanceDe(tareas) {
    let aplicable = 0, puntos = 0;
    tareas.filter((t) => !t.post_apertura && t.estado !== 'no_aplica').forEach((t) => {
      const p = Number(t.peso) || 1;
      aplicable += p;
      if (t.estado === 'hecha') puntos += p; else if (t.estado === 'en_curso') puntos += 0.5 * p;
    });
    return aplicable ? Math.round((100 * puntos) / aplicable) : 0;
  }

  // Orden de prioridad para listas de trabajo: bloqueadas, vencidas, críticas, por fecha
  function ordenTrabajo(a, b) {
    const r = (t) => (t.estado === 'bloqueada' ? 0 : t.vencida ? 1 : t.es_critica ? 2 : 3);
    return r(a) - r(b) || String(a.fecha_limite || '9999').localeCompare(String(b.fecha_limite || '9999')) || a.orden - b.orden;
  }

  // Permisos (la base de datos los vuelve a comprobar siempre)
  const esAdmin = () => S.yo && S.yo.rol === 'admin';
  const puedeEditar = (tiendaId) => S.yo && (S.yo.rol === 'admin' || (S.yo.rol === 'responsable' && S.yo.tienda_id === tiendaId));
  const puedeComentar = (tiendaId) => S.yo && (S.yo.rol === 'admin' || S.yo.rol === 'director' || S.yo.tienda_id === tiendaId);
  const puedeDecidir = () => S.yo && (S.yo.rol === 'admin' || S.yo.rol === 'director');
  const puedeSubirFoto = (tiendaId) => S.yo && (S.yo.rol === 'admin' || S.yo.rol === 'director' || S.yo.tienda_id === tiendaId);
  const puedeBorrarFoto = (f) => S.yo && (S.yo.rol === 'admin' || f.autor === S.yo.auth_uid);

  // Mensajes emergentes
  function aviso(texto, tipo = '') {
    const d = document.createElement('div');
    d.className = 'aviso ' + tipo;
    d.textContent = texto;
    const zona = $('#avisos');
    zona.appendChild(d);
    while (zona.children.length > 3) zona.firstElementChild.remove();   // como mucho 3 a la vez
    setTimeout(() => d.remove(), tipo === 'mal' ? 9000 : 4500);
  }

  // ¿El error se debe a falta de conexión?
  function esErrorRed(e) {
    const m = (e && (e.message || e.details || '')) || String(e);
    return !navigator.onLine || /Failed to fetch|NetworkError|Load failed|fetch failed|ERR_INTERNET|network/i.test(m);
  }

  // Traduce errores técnicos a mensajes comprensibles
  function textoError(e) {
    const m = (e && (e.message || e.error_description || e.msg)) || String(e);
    if (/bloqueo_con_motivo/.test(m)) return 'Indica el motivo del bloqueo.';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sin conexión con el servidor. No se ha guardado nada.';
    if (/JWT expired|invalid JWT|jwt/i.test(m)) return 'Tu sesión ha caducado. Vuelve a entrar.';
    if (/row-level security/i.test(m)) return 'No tienes permiso para esta acción.';
    if (/permission denied/i.test(m)) return 'No tienes permiso para esta acción.';
    return m;
  }

  // ---------------------------------------------------------------
  // Sesión
  // ---------------------------------------------------------------
  async function iniciar() {
    const { data } = await sb.auth.getSession();
    if (data && data.session) await entrarConSesion();
    else mostrarLogin();
  }

  function mostrarLogin(msg = '') {
    $('#app').classList.add('oculto');
    $('#pantallaLogin').classList.remove('oculto');
    $('#loginError').textContent = msg;
    $('#loginUsuario').focus();
  }

  $('#formLogin').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const usuario = $('#loginUsuario').value.trim().toLowerCase();
    const clave = $('#loginClave').value;
    if (!usuario || !clave) return;
    const btn = $('#loginBoton');
    btn.disabled = true; btn.textContent = 'Entrando…';
    $('#loginError').textContent = '';
    // El usuario escribe solo su nombre; el correo ficticio se completa aquí
    const email = usuario.includes('@') ? usuario : usuario + '@' + CFG.dominio;
    const { error } = await sb.auth.signInWithPassword({ email, password: clave });
    btn.disabled = false; btn.textContent = 'Entrar';
    if (error) {
      $('#loginError').textContent = /invalid/i.test(error.message) ? 'Usuario o contraseña incorrectos.' : textoError(error);
      return;
    }
    $('#loginClave').value = '';
    await entrarConSesion();
  });

  async function entrarConSesion() {
    const { data: u } = await sb.auth.getUser();
    const uid = u && u.user && u.user.id;
    const { data: perfil, error } = uid
      ? await sb.from('perfiles').select('auth_uid,usuario,nombre,rol,tienda_id,activo').eq('auth_uid', uid).maybeSingle()
      : { data: null, error: null };
    if (error || !perfil || !perfil.activo) {
      await sb.auth.signOut();
      mostrarLogin(error ? textoError(error) : 'Tu usuario no tiene acceso al panel. Habla con el administrador.');
      return;
    }
    S.yo = perfil;
    $('#pantallaLogin').classList.add('oculto');
    $('#app').classList.remove('oculto');
    $('#usuarioActual').textContent = perfil.nombre + ' · ' + ROL[perfil.rol];
    // Primera pantalla: el responsable entra a su tienda; el resto, a la vista general
    if (!location.hash) location.hash = perfil.rol === 'responsable' ? '#tienda=' + perfil.tienda_id : '#general';
    S.cola = leerCola();
    pintarCola();
    await cargarTodo();
    // Avisos diarios de vencimiento (la base de datos evita duplicados) y lista de avisos
    await sb.rpc('generar_avisos_vencimiento');
    await cargarAvisos();
    suscribirse();
    procesarCola();
  }

  $('#btnSalir').addEventListener('click', async () => {
    if (S.cola.length && !(await confirmar('Hay cambios sin enviar', `Tienes ${S.cola.length} cambios guardados sin conexión que aún no se han enviado. Si sales ahora se quedarán en este navegador y se enviarán la próxima vez que entres con tu usuario.`, 'Salir igualmente'))) return;
    if (canal) { sb.removeChannel(canal); canal = null; }
    S.avisos = []; pintarCampana(); cerrarAvisos();
    await sb.auth.signOut();
    S.yo = null;
    location.hash = '';
    mostrarLogin();
  });

  sb.auth.onAuthStateChange((evento) => {
    if (evento === 'SIGNED_OUT' && S.yo) { S.yo = null; mostrarLogin('Tu sesión ha terminado. Vuelve a entrar.'); }
  });

  // ---------------------------------------------------------------
  // Carga de datos
  // ---------------------------------------------------------------
  async function cargarTodo(opc = {}) {
    const est = $('#estadoDatos');
    if (!opc.silencioso) { est.textContent = 'Cargando…'; est.classList.remove('mal'); }
    const consultas = await Promise.all([
      sb.from('v_tiendas').select('*').order('nombre'),
      sb.from('v_tareas').select('*').order('orden'),
      sb.from('v_hitos').select('*').order('orden'),
      sb.from('v_requisitos').select('*').order('orden'),
      sb.from('departamentos').select('*').order('orden'),
      sb.from('hitos').select('*').order('orden'),
      sb.from('dependencias').select('*'),
      sb.from('perfiles').select('auth_uid,usuario,nombre,rol,tienda_id'),
      sb.from('fotos').select('*').order('creado_en')
    ]);
    const fallo = consultas.find((r) => r.error);
    if (fallo) {
      if (esErrorRed(fallo.error)) {
        // Sin conexión: se conservan los datos que ya había en pantalla
        ponerVivo('sin-red');
        est.textContent = S.cargadoEn ? 'Sin conexión · datos de las ' + horaCorta(S.cargadoEn) : 'Sin conexión';
        if (!opc.silencioso) aviso('Sin conexión con el servidor. Se muestran los últimos datos cargados.', 'mal');
        return false;
      }
      est.textContent = 'Error al cargar'; est.classList.add('mal');
      aviso('No se han podido cargar los datos: ' + textoError(fallo.error), 'mal');
      if (/jwt|sesión/i.test(textoError(fallo.error))) { await sb.auth.signOut(); mostrarLogin('Tu sesión ha caducado. Vuelve a entrar.'); }
      return false;
    }
    // Se anotan las tareas y tiendas que ha cambiado otra persona para resaltarlas
    const antes = new Map(S.tareas.map((t) => [t.id, t.version]));
    const antesT = new Map(S.tiendas.map((t) => [t.id, t.version]));
    [S.tiendas, S.tareas, S.hitosTienda, S.requisitosTienda, S.departamentos, S.hitos, S.dependencias, S.perfiles, S.fotos] = consultas.map((r) => r.data || []);
    if (S.cargadoEn) {
      const ahora = Date.now();
      // Una tarea cambiada resalta también su tienda en la vista general
      S.tareas.forEach((t) => { if (antes.has(t.id) && antes.get(t.id) !== t.version && t.actualizado_por !== S.yo.auth_uid) { S.recientes.set(t.id, ahora); S.recientes.set(t.tienda_id, ahora); } });
      S.tiendas.forEach((t) => { if (antesT.has(t.id) && antesT.get(t.id) !== t.version && t.actualizado_por !== S.yo.auth_uid) S.recientes.set(t.id, ahora); });
    }
    S.cargadoEn = new Date();
    est.textContent = 'Datos de las ' + horaCorta(S.cargadoEn);
    est.classList.remove('mal');
    document.querySelectorAll('[data-estado-datos]').forEach((el) => { el.textContent = est.textContent; });
    if (!opc.sinPintar) pintar();
    return true;
  }
  const horaCorta = (d) => new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(d);
  // Recién cambiada por otra persona en los últimos 4 segundos
  function esReciente(id) {
    const m = S.recientes.get(id);
    if (!m) return false;
    if (Date.now() - m > 4000) { S.recientes.delete(id); return false; }
    return true;
  }

  $('#btnActualizar').addEventListener('click', async () => {
    if (await cargarTodo()) aviso('Datos actualizados');
  });

  // ---------------------------------------------------------------
  // Navegación por el hash de la URL: #general, #tienda=id&p=tareas, #dpto=SEG
  // ---------------------------------------------------------------
  function ruta() {
    const h = location.hash.replace(/^#/, '');
    if (!h || h === 'general') return { vista: 'general' };
    const q = new URLSearchParams(h);
    if (q.has('tienda')) return { vista: 'tienda', id: q.get('tienda'), p: q.get('p') || 'tareas', tarea: q.get('tarea') };
    if (q.has('dpto')) return { vista: 'dpto', codigo: q.get('dpto') };
    if (q.has('calendario')) return { vista: 'calendario', id: q.get('calendario') };
    return { vista: 'general' };
  }
  function ir(hash) { if (location.hash === hash) pintar(); else location.hash = hash; }
  window.addEventListener('hashchange', () => { if (S.yo) pintar(); });

  function pintar() {
    if (!S.yo || !S.cargadoEn) return;
    const r = ruta();
    pintarMenu(r);
    const v = $('#vista');
    if (r.vista === 'tienda' && tiendaPorId(r.id)) v.innerHTML = vistaTienda(r);
    else if (r.vista === 'dpto') v.innerHTML = vistaDepartamento(r);
    else if (r.vista === 'calendario') v.innerHTML = vistaCalendario(r);
    else v.innerHTML = vistaGeneral();
    enlazarVista(r);
    if (r.vista === 'tienda' && r.p === 'historial') cargarHistorial(r.id);
    $('#menu').classList.remove('abierto'); $('#btnMenu').setAttribute('aria-expanded', 'false');
  }

  function pintarMenu(r) {
    const a = (hash, texto, activo, extra = '') => `<a href="${hash}" class="${activo ? 'activo' : ''}">${texto}${extra}</a>`;
    let h = '<div class="menu-titulo">Seguimiento</div>';
    h += a('#general', 'Vista general', r.vista === 'general');
    h += a('#dpto=' + (r.codigo || (S.departamentos[0] || {}).codigo || ''), 'Por departamento', r.vista === 'dpto');
    h += a('#calendario=' + encodeURIComponent(r.vista === 'calendario' ? r.id : (S.yo.tienda_id || (S.tiendas[0] || {}).id || '')), 'Calendario', r.vista === 'calendario');
    h += '<div class="menu-titulo">Tiendas</div>';
    S.tiendas.forEach((t) => {
      h += a('#tienda=' + encodeURIComponent(t.id), esc(t.nombre), r.vista === 'tienda' && r.id === t.id, `<span class="menu-num">${t.avance}%</span>`);
    });
    // En móvil, las opciones de la barra superior se trasladan aquí
    h += `<div class="menu-pref"><div class="menu-titulo">Opciones</div>
      <div class="fila-pref"><span class="peq">${esc(S.yo.nombre)} · ${esc(ROL[S.yo.rol])}</span></div>
      <div class="fila-pref"><button class="btn peq" data-global="actualizar">Actualizar datos</button><span class="peq" data-estado-datos>${esc($('#estadoDatos').textContent)}</span></div>
      <div class="fila-pref"><span class="peq" style="align-self:center">Letra</span>
        <button class="btn peq" data-pref="menos" aria-label="Reducir tamaño de letra">A−</button>
        <button class="btn peq" data-pref="normal" aria-label="Tamaño de letra normal"><span class="pct-letra"></span></button>
        <button class="btn peq" data-pref="mas" aria-label="Ampliar tamaño de letra">A+</button>
        <button class="btn peq" data-pref="tema" aria-label="Cambiar entre modo claro y oscuro"><span class="ico-tema"></span> Tema</button></div></div>`;
    $('#menu').innerHTML = h;
    actualizarPref();
  }
  $('#btnMenu').addEventListener('click', () => {
    const abierto = $('#menu').classList.toggle('abierto');
    $('#btnMenu').setAttribute('aria-expanded', String(abierto));
  });

  // ---------------------------------------------------------------
  // Preferencias de vista (tema y tamaño de letra), definidas en tema.js
  // ---------------------------------------------------------------
  function actualizarPref() {
    const P = window.Preferencias;
    if (!P) return;
    document.querySelectorAll('.pct-letra').forEach((el) => { el.textContent = P.porcentaje() + '%'; });
    document.querySelectorAll('[data-pref="tema"]').forEach((el) => el.setAttribute('aria-label', P.tema() === 'oscuro' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'));
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pref],[data-global]');
    if (!b) return;
    const P = window.Preferencias;
    if (b.dataset.pref === 'tema') P.alternarTema();
    else if (b.dataset.pref === 'mas') P.cambiarEscala(1);
    else if (b.dataset.pref === 'menos') P.cambiarEscala(-1);
    else if (b.dataset.pref === 'normal') P.restablecerEscala();
    else if (b.dataset.global === 'actualizar') { $('#menu').classList.remove('abierto'); $('#btnActualizar').click(); }
    actualizarPref();
  });
  actualizarPref();

  // ---------------------------------------------------------------
  // VISTA GENERAL
  // ---------------------------------------------------------------
  function vistaGeneral() {
    const hoy = fLarga(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date()));
    let h = `<div class="cabecera"><div><h1>Vista general</h1><p class="sub">Las cuatro aperturas con la misma estructura · hoy ${esc(hoy)}</p></div></div>`;

    // Una fila por tienda: avance, requisitos, estado y fecha
    h += '<section class="tarjeta sin-pad" aria-label="Estado de las tiendas">';
    h += '<div class="cab-columnas"><span>Tienda</span><span>Avance y próximo hito</span><span>Requisitos</span><span>Estado</span><span>Apertura</span></div>';
    S.tiendas.forEach((t) => {
      const dias = t.dias_restantes;
      h += `<div class="fila-tienda fila-click ${esReciente(t.id) ? 'recien' : ''}" tabindex="0" data-ir="#tienda=${esc(t.id)}">
        <div class="col-nombre"><div class="nombre">${esc(t.nombre)}</div><div class="peq">${esc(t.responsable_nombre || 'Sin responsable')}</div></div>
        <div class="col-avance">${barra(t.avance)}
          <div class="peq" style="margin-top:5px"><b class="num">${t.avance}%</b> · ${t.tareas_hechas}/${t.tareas_aplicables} necesidades · próximo hito: <b>${esc(t.proximo_hito || '—')}</b>${t.proximo_hito_fecha ? ', ' + fCorta(t.proximo_hito_fecha) : ''}</div></div>
        <div class="col-req">${barra(Math.round((100 * t.requisitos_cumplidos) / (t.requisitos_total || 1)), 'req')}<div class="peq" style="margin-top:5px"><b class="num">${t.requisitos_cumplidos}/${t.requisitos_total}</b> requisitos</div></div>
        <div class="col-estado">${etTienda(t)}${t.motivo_estado ? `<div class="motivo">${esc(t.motivo_estado)}</div>` : ''}</div>
        <div class="fecha"><div class="grande">${fLarga(t.fecha_apertura)}</div><div class="peq">${dias === null || dias === undefined ? 'Sin fecha' : dias >= 0 ? 'faltan ' + dias + ' días' : 'hace ' + (-dias) + ' días'}</div></div>
      </div>`;
    });
    h += '</section>';

    // Lo que requiere intervención: bloqueadas y críticas vencidas
    const urgentes = S.tareas.filter((t) => abierta(t) && (t.estado === 'bloqueada' || (t.vencida && t.es_critica))).sort(ordenTrabajo);
    h += `<section class="tarjeta sin-pad"><div class="tarjeta-cab"><h2>Requiere intervención</h2><span class="peq">Tareas bloqueadas y tareas críticas vencidas</span></div>`;
    h += urgentes.length ? tablaTrabajo(urgentes, true) : '<div class="vacio">Ninguna tarea bloqueada ni crítica vencida.</div>';
    h += '</section>';

    // Próximos vencimientos
    const proximas = S.tareas.filter((t) => abierta(t) && !t.vencida && t.estado !== 'bloqueada' && t.dias_restantes !== null && t.dias_restantes <= 14).sort(ordenTrabajo);
    h += `<section class="tarjeta sin-pad"><div class="tarjeta-cab"><h2>Vencen en los próximos 14 días</h2><span class="peq">${proximas.length} tareas</span></div>`;
    // Se muestran las 10 primeras para no alargar la vista; el resto con un botón
    const visibles = S.verTodasProximas ? proximas : proximas.slice(0, 10);
    h += proximas.length ? tablaTrabajo(visibles, true) : '<div class="vacio">Nada vence en los próximos 14 días.</div>';
    if (proximas.length > 10) h += `<div style="padding:12px 18px;border-top:1px solid var(--linea)"><button class="btn peq" data-accion="verProximas">${S.verTodasProximas ? 'Ver solo las 10 primeras' : 'Ver las ' + proximas.length}</button></div>`;
    h += '</section>';
    return h;
  }

  // Tabla de tareas de trabajo (vista general y por departamento)
  function tablaTrabajo(lista, conTienda, conDpto = true) {
    let h = '<div class="tabla-envoltura"><table class="tabla apilable"><thead><tr>';
    if (conTienda) h += '<th>Tienda</th>';
    h += '<th>Tarea</th>' + (conDpto ? '<th>Departamento</th>' : '') + '<th>Estado</th><th>Vence</th><th>Responsable</th></tr></thead><tbody>';
    lista.forEach((t) => {
      const ti = tiendaPorId(t.tienda_id) || {};
      h += `<tr class="fila-click ${esReciente(t.id) ? 'recien' : ''}" tabindex="0" data-tarea="${esc(t.id)}">`;
      if (conTienda) h += `<td data-et="Tienda" class="td-tienda"><b>${esc(ti.nombre)}</b></td>`;
      h += `<td class="td-tarea">${celdaTarea(t)}</td>`;
      if (conDpto) h += `<td data-et="Departamento">${esc(dptoNombre(t.departamento))}</td>`;
      h += `<td data-et="Estado">${celdaEstado(t)}</td>`;
      h += `<td data-et="Vence">${celdaVence(t)}</td>`;
      h += `<td data-et="Responsable">${esc(t.responsable_texto || '—')}</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }

  function celdaTarea(t) {
    let m = '';
    if (t.requisito) m += et('req', 'Requisito ' + t.requisito);
    else if (t.prioridad === 'critica') m += et('crit', 'Crítica');
    if (t.dependencias_pendientes > 0) m += et('pendiente', 'Espera a ' + t.dependencias_pendientes);
    if (S.cola.some((c) => c.id === t.id)) m += et('cola', 'Sin enviar');
    const nf = S.fotos.filter((f) => f.tarea_id === t.id).length;
    if (nf) m += et('foto', nf + (nf === 1 ? ' foto' : ' fotos'));
    if (t.estado === 'bloqueada' && t.motivo_bloqueo) m += `<span class="peq">Motivo: ${esc(t.motivo_bloqueo)}</span>`;
    return `<span class="cod">${esc(t.codigo)}</span> <span class="titulo-tarea">${esc(t.titulo)}</span>${m ? `<div class="marcas">${m}</div>` : ''}`;
  }

  // Estado: desplegable si el usuario puede editar; etiqueta si no
  function celdaEstado(t) {
    if (!puedeEditar(t.tienda_id)) return et(t.estado, ESTADO_TAREA[t.estado]);
    // Si hay un cambio de estado pendiente de enviar, se muestra el valor elegido
    const enCola = S.cola.find((c) => c.id === t.id && c.cambios.estado);
    const valor = enCola ? enCola.cambios.estado : t.estado;
    const ops = Object.entries(ESTADO_TAREA)
      .filter(([k]) => !(k === 'no_aplica' && t.requisito && !esAdmin()))
      .map(([k, v]) => `<option value="${k}" ${k === valor ? 'selected' : ''}>${v}</option>`).join('');
    return `<select class="estado-rapido" data-estado-tarea="${esc(t.id)}" aria-label="Estado de ${esc(t.codigo)}">${ops}</select>`;
  }

  function celdaVence(t) {
    const tarde = t.vencida;
    return `<span class="vence ${tarde ? 'tarde' : ''}">${fCorta(t.fecha_limite)}<span class="rel">${esc(relDias(t.dias_restantes, t.estado))}</span></span>`;
  }

  // ---------------------------------------------------------------
  // FICHA DE TIENDA
  // ---------------------------------------------------------------
  function vistaTienda(r) {
    const t = tiendaPorId(r.id);
    const req = S.requisitosTienda.filter((q) => q.tienda_id === t.id);
    const faltanFirma = req.filter((q) => !q.es_checklist && !q.cumplido).length;
    let h = `<div class="cabecera"><div><h1>${esc(t.nombre)}</h1><p class="sub">${esc([t.provincia, t.direccion].filter(Boolean).join(' · '))} · Responsable: <b>${esc(t.responsable_nombre || '—')}</b></p></div>
      <div>${esAdmin() ? '<button class="btn" data-accion="fechas">Cambiar fechas</button>' : ''}</div></div>`;

    // Cabecera con avance, requisitos y decisión de apertura
    h += `<section class="tarjeta"><div class="ficha-cab">
      <div>
        <div class="dato"><div class="et-dato">Estado</div>${etTienda(t)}${t.motivo_estado ? `<div class="peq" style="margin-top:4px">${esc(t.motivo_estado)}</div>` : ''}</div>
        <div class="dato"><div class="et-dato">Avance (${t.tareas_hechas}/${t.tareas_aplicables} necesidades)</div>${barra(t.avance)}<div class="valor num">${t.avance}%</div></div>
      </div>
      <div>
        <div class="dato"><div class="et-dato">Firma del contrato · Inicio de obra · Apertura</div><div class="valor">${t.fecha_inicio ? fLarga(t.fecha_inicio) : 'Sin firmar'} → ${fLarga(t.fecha_obra)} → ${fLarga(t.fecha_apertura)}</div>
          <div class="peq">${t.dias_restantes === null || t.dias_restantes === undefined ? '' : t.dias_restantes >= 0 ? 'Faltan ' + t.dias_restantes + ' días' : 'Hace ' + (-t.dias_restantes) + ' días'}</div></div>
        <div class="dato"><div class="et-dato">Requisitos de apertura</div>${barra(Math.round((100 * t.requisitos_cumplidos) / (t.requisitos_total || 1)), 'req')}<div class="valor num">${t.requisitos_cumplidos} de ${t.requisitos_total}</div></div>
      </div>
      <div class="decision">${bloqueDecision(t, faltanFirma)}</div>
    </div></section>`;

    // Línea de tiempo de hitos
    const hitos = S.hitosTienda.filter((x) => x.tienda_id === t.id);
    const actual = (hitos.find((x) => !x.cumplido) || {}).hito;
    h += `<section class="tarjeta"><h2>Hitos</h2><div class="linea-tiempo" style="--n:${hitos.length}">`;
    hitos.forEach((x) => {
      const cls = x.cumplido ? 'cumplido' : x.vencido ? 'vencido' : x.hito === actual ? 'actual' : '';
      const txt = x.cumplido ? 'Cumplido' : x.vencido ? 'Vencido' : x.hito === actual ? 'En curso' : 'Pendiente';
      h += `<div class="hito ${cls} ${S.filtros.hito === x.hito ? 'seleccionado' : ''}" tabindex="0" role="button" data-hito="${esc(x.hito)}" title="Ver las tareas de este hito">
        <div class="h-nombre">${esc(x.nombre)}</div><div class="h-fecha">${fCorta(x.fecha)}</div>
        <div class="h-estado">${et(x.cumplido ? 'cumplido' : x.vencido ? 'vencida' : 'pendiente', txt)} <span class="peq">${x.hechas}/${x.tareas}</span></div></div>`;
    });
    h += '</div></section>';

    // Pestañas
    h += '<section class="tarjeta sin-pad"><nav class="pestanas">';
    PESTANAS.forEach(([k, v]) => { h += `<a href="#tienda=${esc(t.id)}&p=${k}" class="${r.p === k ? 'activa' : ''}">${v}</a>`; });
    h += '</nav>';
    if (r.p === 'departamentos') h += pestanaDepartamentos(t);
    else if (r.p === 'requisitos') h += pestanaRequisitos(t, req, faltanFirma);
    else if (r.p === 'historial') h += '<div id="zonaHistorial" class="vacio">Cargando historial…</div>';
    else if (r.p === 'calendario') h += calendarioHTML(t, false);
    else h += pestanaTareas(t);
    h += '</section>';
    return h;
  }

  function bloqueDecision(t, faltanFirma) {
    let h = '<div class="et-dato peq">Autorización de apertura</div>';
    if (t.checklist_firmado_en) h += `<div style="margin:6px 0">${et('hecha', 'Checklist firmado')} <span class="peq">${esc(nombrePerfil(t.checklist_firmado_por))} · ${fHora(t.checklist_firmado_en)}</span></div>`;
    else h += `<div style="margin:6px 0">${et('pendiente', 'Checklist sin firmar')} <span class="peq">${faltanFirma ? 'Faltan ' + faltanFirma + ' requisitos' : 'Listo para firmar'}</span></div>`;
    if (t.go_decision === 'go') h += `<div style="margin:6px 0">${et('lista_para_abrir', 'Autorizada')} <span class="peq">${esc(nombrePerfil(t.go_por))} · ${fHora(t.go_en)}</span></div>`;
    else if (t.go_decision === 'no_go') h += `<div style="margin:6px 0">${et('bloqueada', 'Aplazada')} <span class="peq">${esc(t.go_motivo || '')} · ${esc(nombrePerfil(t.go_por))}</span></div>`;
    else h += `<div style="margin:6px 0">${et('pendiente', 'Sin decisión de Dirección')}</div>`;
    if (t.abierta_en) h += `<div style="margin:6px 0">${et('abierta', 'Abierta')} <span class="peq">${esc(nombrePerfil(t.abierta_por))} · ${fHora(t.abierta_en)}</span></div>`;
    h += '<div class="acciones">';
    if (puedeEditar(t.id) && t.go_decision === 'go' && !t.abierta_en) h += '<button class="btn primario" data-accion="abrir">Registrar apertura</button>';
    if (puedeEditar(t.id) && !t.checklist_firmado_en && t.estado !== 'abierta') h += `<button class="btn ${faltanFirma ? '' : 'primario'}" data-accion="firmar" ${faltanFirma ? 'aria-disabled="true"' : ''}>Firmar checklist</button>`;
    if (puedeDecidir() && t.estado !== 'abierta') {
      const listo = t.requisitos_cumplidos === t.requisitos_total;
      // Con la apertura ya autorizada solo queda la opción de aplazarla (revoca la autorización)
      if (t.go_decision !== 'go') h += `<button class="btn ${listo ? 'primario' : ''}" data-accion="go" ${listo ? '' : 'aria-disabled="true"'}>Autorizar apertura</button>`;
      h += `<button class="btn grave" data-accion="nogo">Aplazar</button>`;
    }
    return h + '</div>';
  }

  // Pestaña Tareas: filtros + tabla editable
  function pestanaTareas(t) {
    const f = S.filtros;
    let lista = S.tareas.filter((x) => x.tienda_id === t.id);
    if (f.dpto) lista = lista.filter((x) => x.departamento === f.dpto);
    if (f.hito) lista = lista.filter((x) => x.hito === f.hito);
    if (f.estado === 'pendientes') lista = lista.filter(abierta);
    else if (f.estado) lista = lista.filter((x) => x.estado === f.estado);
    if (f.vence === 'vencidas') lista = lista.filter((x) => x.vencida);
    else if (f.vence) lista = lista.filter((x) => abierta(x) && x.dias_restantes !== null && x.dias_restantes <= Number(f.vence));
    if (f.criticas) lista = lista.filter((x) => x.es_critica);
    if (f.texto) { const q = f.texto.toLowerCase(); lista = lista.filter((x) => (x.codigo + ' ' + x.titulo + ' ' + (x.responsable_texto || '')).toLowerCase().includes(q)); }
    // Las necesidades sin fecha (pendientes de la firma del contrato) van las primeras
    lista.sort((a, b) => String(a.fecha_limite || '0000').localeCompare(String(b.fecha_limite || '0000')) || a.orden - b.orden);
    const total = S.tareas.filter((x) => x.tienda_id === t.id).length;

    const opt = (v, txt, sel) => `<option value="${esc(v)}" ${sel === v ? 'selected' : ''}>${esc(txt)}</option>`;
    let h = `<div class="filtros">
      <div class="grupo"><label for="fDpto">Departamento</label><select id="fDpto" data-filtro="dpto">${opt('', 'Todos', f.dpto)}${S.departamentos.map((d) => opt(d.codigo, d.nombre, f.dpto)).join('')}</select></div>
      <div class="grupo"><label for="fEstado">Estado</label><select id="fEstado" data-filtro="estado">${opt('', 'Todos', f.estado)}${opt('pendientes', 'Pendientes (sin hechas)', f.estado)}${Object.entries(ESTADO_TAREA).map(([k, v]) => opt(k, v, f.estado)).join('')}</select></div>
      <div class="grupo"><label for="fHito">Hito</label><select id="fHito" data-filtro="hito">${opt('', 'Todos', f.hito)}${S.hitos.map((x) => opt(x.codigo, x.nombre, f.hito)).join('')}</select></div>
      <div class="grupo"><label for="fVence">Vencimiento</label><select id="fVence" data-filtro="vence">${opt('', 'Cualquiera', f.vence)}${opt('vencidas', 'Vencidas', f.vence)}${opt('7', 'Próximos 7 días', f.vence)}${opt('30', 'Próximos 30 días', f.vence)}</select></div>
      <div class="grupo grupo-ancho"><label for="fTexto">Buscar</label><input id="fTexto" data-filtro="texto" value="${esc(f.texto)}" placeholder="Código, tarea o responsable"></div>
      <div class="grupo check"><label><input type="checkbox" data-filtro="criticas" ${f.criticas ? 'checked' : ''}> Solo críticas</label></div>
      <button class="btn peq" data-accion="limpiar">Limpiar filtros</button>
      <span class="contador">${lista.length} de ${total} tareas</span></div>`;
    if (!lista.length) return h + '<div class="vacio">Ninguna tarea con estos filtros.</div>';
    h += '<div class="tabla-envoltura"><table class="tabla apilable"><thead><tr><th>Tarea</th><th>Departamento</th><th>Estado</th><th>Vence</th><th>Responsable</th></tr></thead><tbody>';
    lista.forEach((x) => {
      h += `<tr class="fila-click ${esReciente(x.id) ? 'recien' : ''}" tabindex="0" data-tarea="${esc(x.id)}"><td class="td-tarea">${celdaTarea(x)}</td>
        <td data-et="Departamento">${esc(dptoNombre(x.departamento))}</td><td data-et="Estado">${celdaEstado(x)}</td>
        <td data-et="Vence">${celdaVence(x)}</td><td data-et="Responsable">${esc(x.responsable_texto || '—')}</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }

  // Pestaña Departamentos: resumen por departamento
  function pestanaDepartamentos(t) {
    let h = '<div class="tabla-envoltura"><table class="tabla apilable"><thead><tr><th>Departamento</th><th style="min-width:160px">Avance</th><th>Hechas</th><th>Bloqueadas</th><th>Vencidas</th><th>Próximo vencimiento</th><th>Responsables</th></tr></thead><tbody>';
    S.departamentos.forEach((d) => {
      const ts = S.tareas.filter((x) => x.tienda_id === t.id && x.departamento === d.codigo);
      if (!ts.length) return;
      const ap = ts.filter((x) => x.estado !== 'no_aplica');
      const prox = ts.filter(abierta).sort((a, b) => String(a.fecha_limite).localeCompare(String(b.fecha_limite)))[0];
      const resp = [...new Set(ts.map((x) => x.responsable_texto).filter(Boolean))];
      const bloq = ts.filter((x) => x.estado === 'bloqueada').length;
      const venc = ts.filter((x) => x.vencida).length;
      const pct = avanceDe(ts);
      h += `<tr class="fila-click" tabindex="0" data-dpto-tienda="${esc(d.codigo)}">
        <td class="td-tarea"><b>${esc(d.nombre)}</b></td>
        <td data-et="Avance">${barra(pct, 'fina')}<span class="peq num">${pct}%</span></td>
        <td data-et="Hechas" class="num">${ap.filter((x) => x.estado === 'hecha').length}/${ap.length}</td>
        <td data-et="Bloqueadas">${bloq ? et('bloqueada', bloq) : '0'}</td>
        <td data-et="Vencidas">${venc ? et('vencida', venc) : '0'}</td>
        <td data-et="Próximo">${prox ? `${esc(prox.titulo)} <span class="peq">· ${fCorta(prox.fecha_limite)}</span>` : '<span class="peq">Todo hecho</span>'}</td>
        <td data-et="Responsables">${resp.length ? esc(resp.join(', ')) : '<span class="peq">Sin asignar</span>'}</td></tr>`;
    });
    return h + '</tbody></table></div>';
  }

  // Pestaña Requisitos: los imprescindibles y su estado
  function pestanaRequisitos(t, req, faltanFirma) {
    let h = `<div class="caja-info" style="margin:14px 18px">La tienda solo puede abrir con los ${req.length} requisitos cumplidos. El responsable firma el checklist cuando los demás están hechos, Dirección autoriza la apertura y el responsable la registra. ${faltanFirma ? `Faltan <b>${faltanFirma}</b> requisitos para poder firmar.` : 'Ya se puede firmar el checklist.'}</div>`;
    req.forEach((q) => {
      h += `<div class="req-fila"><span class="req-cod">${esc(q.requisito)}</span>
        <div><b>${esc(q.nombre)}</b><div class="peq">${q.es_checklist ? 'Responsable de tienda · se cumple al firmar' : esc(dptoNombre(q.departamento)) + ' · ' + q.hechas + '/' + q.tareas + ' necesidades'}</div>
        ${q.pendientes ? `<div class="peq">Pendiente: ${esc(q.pendientes)}</div>` : ''}</div>
        <div>${q.cumplido ? et('cumplido', 'Cumplido') : et('pendiente', 'Pendiente')}</div></div>`;
    });
    return h;
  }

  // Pestaña Historial
  async function cargarHistorial(tiendaId) {
    const { data, error } = await sb.from('historial').select('*').eq('tienda_id', tiendaId).order('creado_en', { ascending: false }).limit(400);
    const z = $('#zonaHistorial');
    if (!z) return;
    if (error) { z.textContent = 'No se ha podido cargar el historial: ' + textoError(error); return; }
    // Se omiten las altas automáticas de la carga inicial
    const filas = (data || []).filter((x) => !(x.accion === 'alta' && (x.entidad === 'tarea' || x.entidad === 'tienda')));
    if (!filas.length) { z.textContent = 'Todavía no hay cambios registrados.'; return; }
    let h = '<div class="tabla-envoltura"><table class="tabla apilable"><thead><tr><th>Fecha</th><th>Usuario</th><th>Tarea</th><th>Cambio</th></tr></thead><tbody>';
    filas.forEach((x) => { h += `<tr><td data-et="Fecha" class="num">${fHora(x.creado_en)}</td><td data-et="Usuario">${esc(x.usuario_nombre || 'Sistema')}</td><td data-et="Tarea">${x.tarea_codigo ? `<span class="cod">${esc(x.tarea_codigo)}</span>` : '—'}</td><td data-et="Cambio" class="hist-cambio">${textoCambio(x)}</td></tr>`; });
    z.outerHTML = h + '</tbody></table></div>';
  }

  // Describe un registro del historial en lenguaje claro
  function valorLegible(campo, v) {
    if (v === null || v === undefined || v === '') return '(vacío)';
    if (campo === 'estado') return ESTADO_TAREA[v] || v;
    if (campo === 'go_decision') return v === 'go' ? 'Autorizada' : 'Aplazada';
    if (/_por$/.test(campo)) return nombrePerfil(v) || v;
    if (/_en$/.test(campo)) return fHora(v);
    if (/fecha/.test(campo)) return fLarga(v);
    return v;
  }
  function textoCambio(x) {
    if (x.entidad === 'comentario') return 'Comentario: «' + esc(x.valor_nuevo) + '»';
    if (x.entidad === 'foto') return (x.accion === 'alta' ? 'Foto añadida' : 'Foto borrada') + (x.valor_nuevo && !/\.jpg$/.test(x.valor_nuevo) ? ': «' + esc(x.valor_nuevo) + '»' : '');
    if (x.entidad === 'decision') return '<b>' + esc(x.valor_nuevo || '') + '</b>' + (x.valor_anterior ? ' <span class="peq">(antes: ' + esc(x.valor_anterior) + ')</span>' : '');
    if (x.accion === 'cambio') return `${esc(CAMPO[x.campo] || x.campo)}: <del>${esc(valorLegible(x.campo, x.valor_anterior))}</del> → <b>${esc(valorLegible(x.campo, x.valor_nuevo))}</b>`;
    return esc(x.accion);
  }

  // ---------------------------------------------------------------
  // CALENDARIO (cronograma por semanas, como el Excel de calendarización)
  // Barra = ventana de trabajo de la tarea; marca = fecha límite.
  // Columnas destacadas: día de repaso (checklist) y día de apertura.
  // ---------------------------------------------------------------
  const DIA_MS = 864e5;
  const diasEntre = (a, b) => Math.round((aFecha(b) - aFecha(a)) / DIA_MS);
  const sumarDias = (s, n) => { const d = aFecha(s); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const lunesDe = (s) => { const d = aFecha(s); const w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return d.toISOString().slice(0, 10); };
  const hoyISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());

  function vistaCalendario(r) {
    const t = tiendaPorId(r.id) || tiendaPorId(S.yo.tienda_id) || S.tiendas[0];
    if (!t) return '<div class="vacio">Sin tiendas.</div>';
    let h = `<div class="cabecera"><div><h1>Calendario</h1><p class="sub">Cronograma por semanas, como el Excel de calendarización. Pulsa un bloque para ver sus tareas y una barra para abrir la tarea.</p></div></div>`;
    h += '<section class="tarjeta sin-pad">' + calendarioHTML(t, true) + '</section>';
    return h;
  }

  // % de un bloque = media de sus apartados (hecha 100, en curso 50, resto 0).
  // No cuentan las que no aplican ni las posteriores a la apertura (igual que el avance de la tienda).
  function mediaBloque(ts) {
    const v = ts.filter((x) => x.estado !== 'no_aplica' && !x.post_apertura);
    if (!v.length) return 0;
    return Math.round(v.reduce((s, x) => s + (x.estado === 'hecha' ? 100 : x.estado === 'en_curso' ? 50 : 0), 0) / v.length);
  }

  function calendarioHTML(t, conSelector) {
    const f = S.filtroCal;
    const ap = t.fecha_apertura;
    if (!ap) return '<div class="vacio">Esta tienda no tiene fecha de apertura.</div>';
    const hoy = hoyISO();
    // Sin contrato firmado, el calendario arranca hoy y las ventanas que empiezan con la firma se dibujan desde hoy
    const ini = t.fecha_inicio || hoy;
    const inicioBarra = (x) => {
      const a = x.fecha_inicio_ventana || (x.inicio_ancla === 'inicio' ? hoy : null);
      return a && a <= x.fecha_limite ? a : x.fecha_limite;
    };
    let tareas = S.tareas.filter((x) => x.tienda_id === t.id && x.fecha_limite);
    if (f.dpto) tareas = tareas.filter((x) => x.departamento === f.dpto);
    if (f.ocultarHechas) tareas = tareas.filter(abierta);
    // Rango: del lunes de la semana de inicio al domingo de la semana posterior a la apertura
    let fin = sumarDias(ap, 7);
    S.tareas.filter((x) => x.tienda_id === t.id && x.fecha_limite > fin).forEach((x) => { fin = x.fecha_limite; });
    const minIni = S.tareas.filter((x) => x.tienda_id === t.id).reduce((m, x) => (x.fecha_inicio_ventana && x.fecha_inicio_ventana < m ? x.fecha_inicio_ventana : m), ini);
    const desde = lunesDe(minIni);
    const semanas = Math.ceil((diasEntre(desde, fin) + 1) / 7);
    const totalDias = semanas * 7;
    const pos = (s) => (diasEntre(desde, s) / totalDias) * 100;        // % desde la izquierda
    const ancho = (a, b) => ((diasEntre(a, b) + 1) / totalDias) * 100;
    const checklist = (S.hitosTienda.find((x) => x.tienda_id === t.id && x.tipo === 'checklist') || {}).fecha;
    const opt = (v, txt, sel) => `<option value="${esc(v)}" ${sel === v ? 'selected' : ''}>${esc(txt)}</option>`;

    let h = '<div class="filtros no-imprimir">';
    if (conSelector) h += `<div class="grupo"><label for="calTienda">Tienda</label><select id="calTienda" data-cal="tienda">${S.tiendas.map((x) => opt(x.id, x.nombre, t.id)).join('')}</select></div>`;
    h += `<div class="grupo"><label for="calDpto">Departamento</label><select id="calDpto" data-cal="dpto">${opt('', 'Todos', f.dpto)}${S.departamentos.map((d) => opt(d.codigo, d.nombre, f.dpto)).join('')}</select></div>`;
    h += `<div class="grupo check"><label><input type="checkbox" data-cal="ocultarHechas" ${f.ocultarHechas ? 'checked' : ''}> Ocultar hechas</label></div>`;
    h += `<button class="btn peq" data-cal-todo="abrir">Desplegar todo</button><button class="btn peq" data-cal-todo="cerrar">Plegar todo</button>`;
    h += `<button class="btn peq" data-accion="imprimir">Imprimir</button><span class="contador">${esc(t.nombre)} · firma ${t.fecha_inicio ? fLarga(t.fecha_inicio) : 'pendiente'} · obra ${fLarga(t.fecha_obra)} · apertura ${fLarga(ap)}</span></div>`;

    // Leyenda (como la del Excel, más los estados)
    h += `<div class="cal-leyenda"><span><i class="cal-l bloque"><i></i></i>Bloque: el relleno es su % hecho</span><span><i class="cal-l ventana"></i>Ventana de trabajo</span><span><i class="cal-l limite"></i>Fecha límite</span>
      <span><i class="cal-l repaso"></i>Día de repaso (checklist)</span><span><i class="cal-l apertura"></i>Día de apertura</span><span><i class="cal-l hoy"></i>Hoy</span>
      <span><i class="cal-l b-hecha"></i>Hecha</span><span><i class="cal-l b-en_curso"></i>En curso</span><span><i class="cal-l b-bloqueada"></i>Bloqueada</span><span><i class="cal-l b-vencida"></i>Vencida</span></div>`;

    // Lista de hitos numerados (los números coinciden con las marcas de la línea de tiempo)
    h += '<div class="cal-lista-hitos">' + S.hitosTienda.filter((x) => x.tienda_id === t.id).map((x, i) =>
      `<span class="cal-chip ${x.cumplido ? 'cumplido' : x.vencido ? 'vencido' : ''}"><b>${i + 1}</b>${esc(x.nombre)} <small>${x.fecha ? fCorta(x.fecha) : 'sin fecha'}</small></span>`).join('') + '</div>';

    // Capas verticales comunes: repaso, apertura, hoy
    const capas = (checklist ? `<div class="cal-col repaso" style="left:${pos(checklist)}%;width:${ancho(checklist, checklist)}%"></div>` : '')
      + `<div class="cal-col apertura" style="left:${pos(ap)}%;width:${ancho(ap, ap)}%"></div>`
      + (hoy >= desde && hoy <= sumarDias(desde, totalDias - 1) ? `<div class="cal-hoy" style="left:${pos(hoy) + ancho(hoy, hoy) / 2}%"></div>` : '');

    h += `<div class="cal-envoltura"><div class="cal" style="--semanas:${semanas}">`;
    // Cabecera: meses y semanas
    let meses = '', sem = '';
    let mesActual = '', inicioMes = 0;
    for (let i = 0; i < semanas; i++) {
      const lunes = sumarDias(desde, i * 7);
      const dl = aFecha(lunes);
      const nm = new Intl.DateTimeFormat('es-ES', { month: 'long' }).format(dl);
      const m = nm.charAt(0).toUpperCase() + nm.slice(1) + ' ' + dl.getFullYear();
      if (m !== mesActual) {
        if (mesActual) meses += `<div class="cal-mes" style="grid-column:${inicioMes + 1} / ${i + 1}">${esc(mesActual)}</div>`;
        mesActual = m; inicioMes = i;
      }
      sem += `<div class="cal-sem ${lunes <= hoy && hoy <= sumarDias(lunes, 6) ? 'actual' : ''}" title="Semana ${i + 1}: del ${fLarga(lunes)} al ${fLarga(sumarDias(lunes, 6))}"><b>S${i + 1}</b><span>${fCorta(lunes)}</span></div>`;
    }
    meses += `<div class="cal-mes" style="grid-column:${inicioMes + 1} / ${semanas + 1}">${esc(mesActual)}</div>`;
    h += `<div class="cal-fila cal-cab"><div class="cal-et"></div><div class="cal-pista cal-rejilla">${meses}</div></div>`;
    h += `<div class="cal-fila cal-cab"><div class="cal-et">Tarea</div><div class="cal-pista cal-rejilla">${sem}</div></div>`;

    // Hitos
    // Se conserva el número de cada hito aunque alguno no tenga fecha (ese no se dibuja en la línea)
    const hitos = S.hitosTienda.filter((x) => x.tienda_id === t.id).map((x, i) => Object.assign({ num: i + 1 }, x)).filter((x) => x.fecha);
    // Cada hito se marca con su número en la línea de tiempo; nombres y fechas van en la lista de encima
    h += `<div class="cal-fila cal-hitos"><div class="cal-et"><b>Hitos</b></div><div class="cal-pista">${capas}${hitos.map((x, i) =>
      `<span class="cal-hito ${x.cumplido ? 'cumplido' : x.vencido ? 'vencido' : ''} ${i % 2 ? 'abajo' : ''}" style="left:${pos(x.fecha) + ancho(x.fecha, x.fecha) / 2}%" title="${x.num}. ${esc(x.nombre)} · ${fLarga(x.fecha)} · ${x.cumplido ? 'cumplido' : x.vencido ? 'vencido' : 'pendiente'}"><i>${x.num}</i></span>`).join('')}</div></div>`;

    // Bloques por departamento: plegados muestran nombre, % medio y barra resumen; desplegados, sus tareas
    S.departamentos.forEach((d) => {
      const ts = tareas.filter((x) => x.departamento === d.codigo).sort((a, b) => String(a.fecha_inicio_ventana).localeCompare(String(b.fecha_inicio_ventana)) || a.orden - b.orden);
      if (!ts.length) return;
      const todas = S.tareas.filter((x) => x.tienda_id === t.id && x.departamento === d.codigo);
      const pct = mediaBloque(todas);
      const abierto = f.dpto === d.codigo || S.calAbiertos.has(d.codigo);
      // Barra resumen: del primer inicio a la última fecha límite del bloque
      const ini0 = ts.reduce((m, x) => { const a = inicioBarra(x); return a < m ? a : m; }, '9999-12-31');
      const fin0 = ts.reduce((m, x) => (x.fecha_limite > m ? x.fecha_limite : m), '0000-01-01');
      const bloq = todas.filter((x) => x.estado === 'bloqueada').length;
      const venc = todas.filter((x) => x.vencida).length;
      const marcas = (bloq ? `<span class="et bloqueada">${bloq} bloq.</span>` : '') + (venc ? `<span class="et vencida">${venc} venc.</span>` : '');
      const claseResumen = bloq ? 'r-bloqueada' : venc ? 'r-vencida' : pct === 100 ? 'r-hecha' : '';
      h += `<div class="cal-fila cal-dpto ${abierto ? 'abierto' : ''}" role="button" tabindex="0" aria-expanded="${abierto}" data-cal-bloque="${esc(d.codigo)}" title="${abierto ? 'Plegar' : 'Desplegar'} ${esc(d.nombre)}">
        <div class="cal-et"><span class="cal-flecha" aria-hidden="true">▸</span><b>${esc(d.nombre)}</b> <span class="cal-pct">${pct}%</span> ${marcas}</div>
        <div class="cal-pista cal-rejilla-fondo">${capas}<div class="cal-resumen ${claseResumen}" style="left:${pos(ini0)}%;width:${ancho(ini0, fin0)}%" title="${esc(d.nombre)}: ${pct}% (media de ${todas.filter((x) => x.estado !== 'no_aplica' && !x.post_apertura).length} apartados) · ${fLarga(ini0)} → ${fLarga(fin0)}"><i style="width:${pct}%"></i></div></div></div>`;
      if (!abierto) return;
      ts.forEach((x) => {
        const a = inicioBarra(x);
        const estadoBarra = x.estado === 'hecha' ? 'hecha' : x.estado === 'bloqueada' ? 'bloqueada' : x.vencida ? 'vencida' : x.estado === 'en_curso' ? 'en_curso' : x.estado === 'no_aplica' ? 'no_aplica' : 'pendiente';
        const titulo = `${x.codigo} ${x.titulo}${x.requisito ? ' (requisito ' + x.requisito + ')' : ''} · ${ESTADO_TAREA[x.estado]} · ${fLarga(a)} → ${fLarga(x.fecha_limite)}${x.responsable_texto ? ' · ' + x.responsable_texto : ''}`;
        h += `<div class="cal-fila cal-tarea ${esReciente(x.id) ? 'recien' : ''}"><div class="cal-et" title="${esc(x.codigo + ' ' + x.titulo)}"><span class="cod">${esc(x.codigo)}</span> ${esc(x.titulo)}</div>
          <div class="cal-pista cal-rejilla-fondo">${capas}<div role="button" tabindex="0" class="cal-barra b-${estadoBarra}" data-tarea="${esc(x.id)}" style="left:${pos(a)}%;width:${ancho(a, x.fecha_limite)}%" title="${esc(titulo)}" aria-label="${esc(titulo)}"><span class="cal-limite"></span></div></div></div>`;
      });
    });
    if (!tareas.length) h += '<div class="vacio">Ninguna tarea con estos filtros.</div>';
    return h + '</div></div>';
  }

  // ---------------------------------------------------------------
  // VISTA POR DEPARTAMENTO
  // ---------------------------------------------------------------
  function vistaDepartamento(r) {
    const cod = r.codigo || (S.departamentos[0] || {}).codigo;
    const f = S.filtroDpto;
    let lista = S.tareas.filter((t) => t.departamento === cod);
    if (f.tienda) lista = lista.filter((t) => t.tienda_id === f.tienda);
    if (!f.verHechas) lista = lista.filter(abierta);
    lista.sort(ordenTrabajo);
    const todas = S.tareas.filter((t) => t.departamento === cod && (!f.tienda || t.tienda_id === f.tienda));
    const bloq = todas.filter((t) => t.estado === 'bloqueada').length;
    const venc = todas.filter((t) => t.vencida).length;
    const opt = (v, txt, sel) => `<option value="${esc(v)}" ${sel === v ? 'selected' : ''}>${esc(txt)}</option>`;
    let h = `<div class="cabecera"><div><h1>Por departamento</h1><p class="sub">Pendientes de las cuatro tiendas, ordenados por bloqueo, vencimiento y criticidad</p></div></div>`;
    h += '<section class="tarjeta sin-pad"><div class="filtros">';
    h += `<div class="grupo"><label for="dDpto">Departamento</label><select id="dDpto" data-dpto-sel>${S.departamentos.map((d) => opt(d.codigo, d.nombre, cod)).join('')}</select></div>`;
    h += `<div class="grupo"><label for="dTienda">Tienda</label><select id="dTienda" data-dpto-tienda-sel>${opt('', 'Las cuatro', f.tienda)}${S.tiendas.map((t) => opt(t.id, t.nombre, f.tienda)).join('')}</select></div>`;
    h += `<div class="grupo check"><label><input type="checkbox" data-dpto-hechas ${f.verHechas ? 'checked' : ''}> Mostrar hechas</label></div>`;
    h += `<span class="contador">${lista.length} tareas · ${bloq} bloqueadas · ${venc} vencidas</span></div>`;

    // Avance del departamento en cada tienda (comparación con barras)
    h += '<div class="dos-col" style="padding:14px 18px;border-bottom:1px solid var(--linea)">';
    S.tiendas.forEach((t) => {
      const ts = S.tareas.filter((x) => x.tienda_id === t.id && x.departamento === cod);
      const pct = avanceDe(ts);
      h += `<div><div class="peq"><b>${esc(t.nombre)}</b> · ${pct}%</div>${barra(pct, 'fina')}</div>`;
    });
    h += '</div>';
    h += lista.length ? tablaTrabajo(lista, true, false) : '<div class="vacio">Sin tareas pendientes en este departamento.</div>';
    return h + '</section>';
  }

  // ---------------------------------------------------------------
  // Eventos de cada vista
  // ---------------------------------------------------------------
  function enlazarVista(r) {
    const v = $('#vista');
    // Abrir tienda o tarea al pulsar una fila
    v.querySelectorAll('[data-ir]').forEach((el) => {
      const go = () => ir(el.dataset.ir);
      el.addEventListener('click', go);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });
    v.querySelectorAll('[data-tarea]').forEach((el) => {
      const abrir = (e) => { if (e.target.closest('select,a,button,input')) return; abrirTarea(el.dataset.tarea); };
      el.addEventListener('click', abrir);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') abrir(e); });
    });
    // Cambio rápido de estado desde la tabla
    v.querySelectorAll('[data-estado-tarea]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const t = tareaPorId(sel.dataset.estadoTarea);
        if (sel.value === 'bloqueada') { sel.value = t.estado; abrirTarea(t.id, { pedirBloqueo: true }); return; }
        sel.disabled = true;
        const res = await guardarTarea(t, { estado: sel.value });
        if (res.ok) { aviso(`${t.codigo}: ${ESTADO_TAREA[sel.value]}`, 'bien'); await cargarTodo(); }
        else if (res.red) { encolar(t, { estado: sel.value }); pintar(); }
        else { sel.value = t.estado; sel.disabled = false; aviso(res.mensaje, 'mal'); if (res.conflicto) await cargarTodo(); }
      });
    });
    // Filtros de la pestaña Tareas
    v.querySelectorAll('[data-filtro]').forEach((el) => {
      const ev = el.tagName === 'INPUT' && el.type !== 'checkbox' ? 'input' : 'change';
      el.addEventListener(ev, () => {
        S.filtros[el.dataset.filtro] = el.type === 'checkbox' ? el.checked : el.value;
        if (ev === 'input') { clearTimeout(enlazarVista.t); enlazarVista.t = setTimeout(() => { pintar(); const i = $('#fTexto'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
        else pintar();
      });
    });
    // Hitos de la línea de tiempo filtran la pestaña de tareas
    v.querySelectorAll('[data-hito]').forEach((el) => {
      const sel = () => { S.filtros.hito = S.filtros.hito === el.dataset.hito ? '' : el.dataset.hito; S.filtros.estado = ''; ir('#tienda=' + r.id + '&p=tareas'); };
      el.addEventListener('click', sel);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') sel(); });
    });
    v.querySelectorAll('[data-dpto-tienda]').forEach((el) => el.addEventListener('click', () => {
      S.filtros = { dpto: el.dataset.dptoTienda, estado: '', hito: '', vence: '', texto: '', criticas: false };
      ir('#tienda=' + r.id + '&p=tareas');
    }));
    // Vista por departamento
    const dSel = v.querySelector('[data-dpto-sel]');
    if (dSel) dSel.addEventListener('change', () => ir('#dpto=' + dSel.value));
    const tSel = v.querySelector('[data-dpto-tienda-sel]');
    if (tSel) tSel.addEventListener('change', () => { S.filtroDpto.tienda = tSel.value; pintar(); });
    const hChk = v.querySelector('[data-dpto-hechas]');
    if (hChk) hChk.addEventListener('change', () => { S.filtroDpto.verHechas = hChk.checked; pintar(); });
    // Plegar / desplegar bloques del calendario
    v.querySelectorAll('[data-cal-bloque]').forEach((el) => {
      const alternar = () => { const c = el.dataset.calBloque; if (S.calAbiertos.has(c)) S.calAbiertos.delete(c); else S.calAbiertos.add(c); pintar(); const n = $(`[data-cal-bloque="${c}"]`); if (n) n.focus(); };
      el.addEventListener('click', alternar);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar(); } });
    });
    v.querySelectorAll('[data-cal-todo]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.calTodo === 'abrir') S.departamentos.forEach((d) => S.calAbiertos.add(d.codigo)); else S.calAbiertos.clear();
      pintar();
    }));
    // Filtros del calendario
    v.querySelectorAll('[data-cal]').forEach((el) => el.addEventListener('change', () => {
      if (el.dataset.cal === 'tienda') { ir('#calendario=' + encodeURIComponent(el.value)); return; }
      S.filtroCal[el.dataset.cal] = el.type === 'checkbox' ? el.checked : el.value;
      pintar();
    }));
    // Botones de acción
    v.querySelectorAll('[data-accion]').forEach((b) => b.addEventListener('click', () => accion(b.dataset.accion, r, b)));
    // Abrir la tarea indicada en la URL
    if (r.tarea && tareaPorId(r.tarea) && $('#panelTarea').classList.contains('oculto')) abrirTarea(r.tarea);
  }

  async function accion(nombre, r, boton) {
    const t = tiendaPorId(r.id);
    if (nombre === 'limpiar') { S.filtros = { dpto: '', estado: 'pendientes', hito: '', vence: '', texto: '', criticas: false }; pintar(); return; }
    if (nombre === 'fechas') { modalFechas(t); return; }
    if (nombre === 'verProximas') { S.verTodasProximas = !S.verTodasProximas; pintar(); return; }
    if (nombre === 'imprimir') {
      // Al imprimir el calendario se oculta el resto de la página
      document.body.classList.add('imprimiendo-cal');
      window.addEventListener('afterprint', () => document.body.classList.remove('imprimiendo-cal'), { once: true });
      window.print();
      return;
    }
    if (boton.getAttribute('aria-disabled') === 'true') {
      if (nombre === 'firmar') aviso('Para firmar faltan requisitos. Revisa la pestaña «Requisitos de apertura».', 'mal');
      if (nombre === 'go') aviso('Solo se puede autorizar con todos los requisitos cumplidos y el checklist firmado.', 'mal');
      return;
    }
    if (nombre === 'firmar') {
      if (!(await confirmar('Firmar checklist', `Confirmas que en ${t.nombre} se ha revisado todo y funciona.`, 'Firmar'))) return;
      const { error } = await sb.rpc('firmar_checklist', { p_tienda: t.id });
      if (error) aviso(textoError(error), 'mal'); else { aviso('Checklist firmado', 'bien'); await cargarTodo(); }
    }
    if (nombre === 'abrir') {
      if (!(await confirmar('Registrar apertura', `Confirmas que ${t.nombre} ha abierto. No se puede deshacer desde el panel.`, 'Registrar apertura'))) return;
      const { error } = await sb.rpc('registrar_apertura', { p_tienda: t.id });
      if (error) aviso(textoError(error), 'mal'); else { aviso('Apertura registrada', 'bien'); await cargarTodo(); }
    }
    if (nombre === 'go') {
      if (!(await confirmar('Autorizar apertura', `Autorizas la apertura de ${t.nombre} el ${fLarga(t.fecha_apertura)}.`, 'Autorizar'))) return;
      const { error } = await sb.rpc('decidir_apertura', { p_tienda: t.id, p_decision: 'go', p_motivo: null });
      if (error) aviso(textoError(error), 'mal'); else { aviso('Apertura autorizada', 'bien'); await cargarTodo(); }
    }
    if (nombre === 'nogo') {
      const motivo = await pedirTexto('Aplazar apertura', `Indica por qué ${t.nombre} no puede abrir todavía.`, 'Aplazar');
      if (motivo === null) return;
      const { error } = await sb.rpc('decidir_apertura', { p_tienda: t.id, p_decision: 'no_go', p_motivo: motivo });
      if (error) aviso(textoError(error), 'mal'); else { aviso('Apertura aplazada', 'bien'); await cargarTodo(); }
    }
  }

  // ---------------------------------------------------------------
  // Guardado con control de versión
  // Devuelve { ok } o { ok:false, mensaje, conflicto, actual }
  // ---------------------------------------------------------------
  async function guardarTarea(t, cambios) {
    const { data, error } = await sb.from('tareas').update(cambios).eq('id', t.id).eq('version', t.version).select('id,version');
    if (error) return { ok: false, red: esErrorRed(error), mensaje: textoError(error) };
    if (data && data.length) return { ok: true, version: data[0].version };
    // No se actualizó ninguna fila: o alguien la cambió antes, o no hay permiso
    const { data: actual } = await sb.from('v_tareas').select('*').eq('id', t.id).maybeSingle();
    if (actual && actual.version !== t.version) {
      const quien = nombrePerfil(actual.actualizado_por) || 'Otra persona';
      return { ok: false, conflicto: true, actual, mensaje: `${quien} cambió esta tarea a las ${fHora(actual.actualizado_en)}. Tu cambio no se ha guardado.` };
    }
    return { ok: false, mensaje: 'No tienes permiso para editar esta tarea.' };
  }

  // ---------------------------------------------------------------
  // Panel de detalle de una tarea
  // ---------------------------------------------------------------
  async function abrirTarea(id, opciones = {}) {
    const t = tareaPorId(id);
    if (!t) return;
    S.tareaAbierta = t.id; S.versionAbierta = t.version; S.formSucio = false;
    const ti = tiendaPorId(t.tienda_id);
    const editable = puedeEditar(t.tienda_id);
    const deps = S.dependencias.filter((d) => d.tarea_id === t.id).map((d) => tareaPorId(d.depende_de_id)).filter(Boolean);
    const bloquea = S.dependencias.filter((d) => d.depende_de_id === t.id).map((d) => tareaPorId(d.tarea_id)).filter(Boolean);
    const estadoIni = opciones.pedirBloqueo ? 'bloqueada' : t.estado;
    const ops = Object.entries(ESTADO_TAREA).filter(([k]) => !(k === 'no_aplica' && t.requisito && !esAdmin()))
      .map(([k, v]) => `<option value="${k}" ${k === estadoIni ? 'selected' : ''}>${v}</option>`).join('');

    let h = `<div class="panel-cab"><div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
        <div><div class="peq">${esc(ti.nombre)} · <span class="cod">${esc(t.codigo)}</span></div><h2 style="margin:4px 0 6px">${esc(t.titulo)}</h2>
        <div class="marcas" style="display:flex;gap:4px;flex-wrap:wrap">${et(t.estado, ESTADO_TAREA[t.estado])}${t.requisito ? et('req', 'Requisito ' + t.requisito) : ''}${t.vencida ? et('vencida', relDias(t.dias_restantes, t.estado)) : ''}</div></div>
        <button class="btn-cerrar" data-cerrar aria-label="Cerrar">✕</button></div></div>
      <div class="panel-cuerpo">
      <dl class="ficha-datos">
        <dt>Departamento</dt><dd>${esc(dptoNombre(t.departamento))}</dd>
        <dt>Hito</dt><dd>${esc(hitoNombre(t.hito) || '—')}</dd>
        <dt>Prioridad</dt><dd>${esc(PRIORIDAD[t.prioridad])}</dd>
        <dt>Ventana</dt><dd>${fLarga(t.fecha_inicio_ventana)} → <b>${fLarga(t.fecha_limite)}</b>${t.fecha_limite_manual ? ' <span class="peq">(fecha ajustada)</span>' : ''} <span class="peq">${esc(relDias(t.dias_restantes, t.estado))}</span></dd>
        ${t.evidencia ? `<dt>Evidencia</dt><dd>${esc(t.evidencia)}</dd>` : ''}
        <dt>Última edición</dt><dd>${esc(nombrePerfil(t.actualizado_por) || 'Carga inicial')} · ${fHora(t.actualizado_en)}</dd>
      </dl>`;
    if (deps.length) {
      const pend = deps.filter(abierta).length;
      h += `<div class="panel-sec"><h3>Depende de</h3>${pend ? `<div class="caja-aviso">Hay ${pend} tareas previas sin terminar.</div>` : ''}<ul class="lista-dep">${deps.map((d) => `<li><span><span class="cod">${esc(d.codigo)}</span> ${esc(d.titulo)}</span>${et(d.estado, ESTADO_TAREA[d.estado])}</li>`).join('')}</ul></div>`;
    }
    if (bloquea.length) h += `<div class="panel-sec"><h3>Desbloquea</h3><ul class="lista-dep">${bloquea.map((d) => `<li><span><span class="cod">${esc(d.codigo)}</span> ${esc(d.titulo)}</span>${et(d.estado, ESTADO_TAREA[d.estado])}</li>`).join('')}</ul></div>`;

    // Formulario de seguimiento
    h += '<div class="panel-sec"><h3>Seguimiento</h3><div id="zonaConflicto"></div>';
    if (editable) {
      h += `<form id="formTarea">
        <label for="tEstado">Estado</label><select id="tEstado">${ops}</select>
        <div id="grupoMotivo" class="${estadoIni === 'bloqueada' ? '' : 'oculto'}"><label for="tMotivo">Motivo del bloqueo (obligatorio) y quién debe resolverlo</label><textarea id="tMotivo">${esc(t.motivo_bloqueo || '')}</textarea></div>
        <label for="tResp">Responsable (persona o proveedor)</label><input id="tResp" style="width:100%" value="${esc(t.responsable_texto || '')}">
        ${esAdmin() ? `<label for="tFecha">Fecha límite ajustada (vacío = la de la plantilla)</label><input id="tFecha" type="date" value="${esc(t.fecha_limite_manual || '')}">` : ''}
        <label for="tEnlace">Enlace a documento (https://…)</label><input id="tEnlace" type="url" style="width:100%" value="${esc(t.enlace || '')}">
        <label for="tNotas">Notas</label><textarea id="tNotas">${esc(t.notas || '')}</textarea>
        <p id="tError" class="error-linea" role="alert"></p>
        <div class="acciones"><button class="btn primario" type="submit">Guardar</button><button class="btn" type="button" data-cerrar>Cancelar</button></div></form>`;
    } else {
      h += `<dl class="ficha-datos"><dt>Responsable</dt><dd>${esc(t.responsable_texto || '—')}</dd>
        ${t.estado === 'bloqueada' ? `<dt>Motivo</dt><dd>${esc(t.motivo_bloqueo)}</dd>` : ''}
        <dt>Enlace</dt><dd>${enlaceSeguro(t.enlace) ? `<a href="${esc(t.enlace)}" target="_blank" rel="noopener noreferrer">${esc(t.enlace)}</a>` : esc(t.enlace || '—')}</dd>
        <dt>Notas</dt><dd style="white-space:pre-wrap">${esc(t.notas || '—')}</dd></dl>`;
      if (S.yo.rol === 'responsable') h += '<p class="peq">Solo puedes editar las tareas de tu tienda.</p>';
    }
    h += '</div>';
    if (editable && enlaceSeguro(t.enlace)) h += `<p class="peq"><a href="${esc(t.enlace)}" target="_blank" rel="noopener noreferrer">Abrir enlace</a></p>`;

    // Fotos de la tarea
    h += `<div class="panel-sec"><h3>Fotos</h3><div id="zonaFotos" class="peq">Cargando…</div>`;
    if (puedeSubirFoto(t.tienda_id)) {
      h += `<div class="subir-fotos">
        <label for="fotoComentario">Comentario para las fotos (opcional)</label><input id="fotoComentario" maxlength="200" style="width:100%" placeholder="Por ejemplo: rack instalado, falta etiquetar">
        <div class="acciones"><label class="btn" for="fotoArchivo">Añadir fotos</label><input id="fotoArchivo" type="file" accept="image/jpeg,image/png,image/webp,image/*" multiple class="oculto-visual"></div>
        <p id="fotoEstado" class="peq" role="status"></p>
        <p class="peq">Fotografía instalaciones y equipos, no personas. Las fotos se reducen antes de subirse.</p></div>`;
    }
    h += '</div>';

    // Comentarios e historial de la tarea
    h += `<div class="panel-sec"><h3>Comentarios</h3><div id="zonaComentarios" class="peq">Cargando…</div>
      ${puedeComentar(t.tienda_id) ? '<form id="formComentario"><label for="cTexto">Nuevo comentario</label><textarea id="cTexto"></textarea><div class="acciones"><button class="btn" type="submit">Añadir comentario</button></div></form>' : ''}</div>
      <div class="panel-sec"><h3>Cambios de esta tarea</h3><div id="zonaHistTarea" class="peq">Cargando…</div></div></div>`;

    const p = $('#panelTarea');
    p.innerHTML = h;
    p.classList.remove('oculto');
    $('#fondoPanel').classList.remove('oculto');
    p.querySelectorAll('[data-cerrar]').forEach((b) => b.addEventListener('click', cerrarTarea));
    const sel = $('#tEstado');
    if (sel) sel.addEventListener('change', () => $('#grupoMotivo').classList.toggle('oculto', sel.value !== 'bloqueada'));
    const f = $('#formTarea');
    if (f) f.addEventListener('submit', (e) => { e.preventDefault(); enviarTarea(t); });
    const fc = $('#formComentario');
    if (fc) fc.addEventListener('submit', (e) => { e.preventDefault(); enviarComentario(t); });
    if (f) f.addEventListener('input', () => { S.formSucio = true; });
    if (opciones.pedirBloqueo) { S.formSucio = true; setTimeout(() => $('#tMotivo') && $('#tMotivo').focus(), 50); }
    else if (!opciones.sinFoco) p.querySelector('[data-cerrar]').focus();
    const fa = $('#fotoArchivo');
    if (fa) fa.addEventListener('change', () => { if (fa.files.length) subirFotos(t, Array.from(fa.files)); });
    cargarComentarios(t);
    cargarHistTarea(t);
    cargarFotos(t);
  }

  // ---------------------------------------------------------------
  // Fotos: reducción en el navegador, subida, miniaturas, visor y borrado
  // ---------------------------------------------------------------

  // Reduce la imagen al lado máximo indicado y la convierte a JPEG
  async function reducirImagen(fichero, ladoMax, calidad) {
    let img;
    try { img = await createImageBitmap(fichero, { imageOrientation: 'from-image' }); }
    catch (e) { throw new Error(`No se puede leer «${fichero.name}». Usa fotos JPG o PNG (las HEIC del iPhone, mejor desde la cámara del propio panel).`); }
    const escala = Math.min(1, ladoMax / Math.max(img.width, img.height));
    const ancho = Math.round(img.width * escala), alto = Math.round(img.height * escala);
    const lienzo = document.createElement('canvas');
    lienzo.width = ancho; lienzo.height = alto;
    const ctx = lienzo.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, ancho, alto);   // fondo blanco para PNG con transparencia
    ctx.drawImage(img, 0, 0, ancho, alto);
    if (img.close) img.close();
    const blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad));
    if (!blob) throw new Error('No se ha podido procesar la imagen.');
    return { blob, ancho, alto };
  }

  async function subirFotos(t, ficheros) {
    const estado = $('#fotoEstado');
    const entrada = $('#fotoArchivo');
    const comentario = ($('#fotoComentario').value || '').trim();
    entrada.disabled = true;
    let subidas = 0;
    for (let i = 0; i < ficheros.length; i++) {
      const f = ficheros[i];
      estado.textContent = `Preparando ${i + 1} de ${ficheros.length}…`;
      try {
        if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) throw new Error(`«${f.name}» no es una imagen.`);
        const grande = await reducirImagen(f, 1600, 0.82);
        const mini = await reducirImagen(f, 360, 0.7);
        const base = `${t.tienda_id}/${t.codigo}/${crypto.randomUUID()}`;
        const ruta = base + '.jpg', rutaMini = base + '_min.jpg';
        estado.textContent = `Subiendo ${i + 1} de ${ficheros.length}…`;
        const alm = sb.storage.from(ALMACEN);
        const r1 = await alm.upload(ruta, await grande.blob.arrayBuffer(), { contentType: 'image/jpeg', upsert: false });
        if (r1.error) throw r1.error;
        const r2 = await alm.upload(rutaMini, await mini.blob.arrayBuffer(), { contentType: 'image/jpeg', upsert: false });
        if (r2.error) { await alm.remove([ruta]); throw r2.error; }
        const { error } = await sb.from('fotos').insert({ tarea_id: t.id, tienda_id: t.tienda_id, ruta, ruta_miniatura: rutaMini,
          comentario: comentario || null, ancho: grande.ancho, alto: grande.alto, bytes: grande.blob.size });
        if (error) { await alm.remove([ruta, rutaMini]); throw error; }   // sin datos, no se dejan ficheros huérfanos
        subidas++;
      } catch (e) {
        aviso(textoError(e), 'mal');
      }
    }
    entrada.disabled = false; entrada.value = '';
    estado.textContent = subidas ? `${subidas} ${subidas === 1 ? 'foto subida' : 'fotos subidas'}.` : '';
    if (subidas) {
      $('#fotoComentario').value = '';
      aviso(`${t.codigo}: ${subidas} ${subidas === 1 ? 'foto añadida' : 'fotos añadidas'}`, 'bien');
      await cargarTodo();
      const ta = tareaPorId(t.id);
      if (ta && !$('#panelTarea').classList.contains('oculto')) { cargarFotos(ta); cargarHistTarea(ta); }
    }
  }

  // Enlaces firmados (caducan en 1 hora; se reutilizan mientras duran)
  async function enlacesFirmados(rutas) {
    const ahora = Date.now();
    const faltan = rutas.filter((r) => !(S.urls[r] && S.urls[r].hasta > ahora + 60000));
    if (faltan.length) {
      const { data, error } = await sb.storage.from(ALMACEN).createSignedUrls(faltan, 3600);
      if (error) throw error;
      (data || []).forEach((d) => { if (d.signedUrl) S.urls[d.path] = { url: d.signedUrl, hasta: ahora + 3600 * 1000 }; });
    }
    const salida = {};
    rutas.forEach((r) => { if (S.urls[r]) salida[r] = S.urls[r].url; });
    return salida;
  }

  async function cargarFotos(t) {
    const z = $('#zonaFotos');
    if (!z) return;
    const lista = S.fotos.filter((f) => f.tarea_id === t.id);
    if (!lista.length) { z.textContent = 'Sin fotos.'; return; }
    let urls;
    try { urls = await enlacesFirmados(lista.map((f) => f.ruta_miniatura)); }
    catch (e) { z.textContent = 'No se han podido cargar las fotos: ' + textoError(e); return; }
    if (!$('#zonaFotos')) return;
    z.innerHTML = '<div class="fotos-rejilla">' + lista.map((f) => `<button type="button" class="foto-mini" data-foto="${esc(f.id)}" title="${esc(f.comentario || 'Ver foto')}">
        ${urls[f.ruta_miniatura] ? `<img src="${esc(urls[f.ruta_miniatura])}" alt="${esc(f.comentario || 'Foto de ' + t.codigo)}" loading="lazy">` : '<span class="peq">No disponible</span>'}
        <span class="foto-pie">${esc(nombrePerfil(f.autor) || '—')} · ${fHora(f.creado_en)}</span></button>`).join('') + '</div>';
    z.querySelectorAll('[data-foto]').forEach((b) => b.addEventListener('click', () => verFoto(b.dataset.foto)));
  }

  async function verFoto(id) {
    const f = S.fotos.find((x) => x.id === id);
    if (!f) return;
    const t = tareaPorId(f.tarea_id);
    let url = '';
    try { url = (await enlacesFirmados([f.ruta]))[f.ruta] || ''; } catch (e) { aviso(textoError(e), 'mal'); return; }
    const m = abrirModal(`<div class="visor"><img src="${esc(url)}" alt="${esc(f.comentario || 'Foto')}"></div>
      <p style="margin:10px 0 4px"><b>${esc(t ? t.codigo + ' · ' + t.titulo : '')}</b></p>
      ${f.comentario ? `<p style="margin:0 0 4px">${esc(f.comentario)}</p>` : ''}
      <p class="peq" style="margin:0">${esc(nombrePerfil(f.autor) || '—')} · ${fHora(f.creado_en)} · ${f.ancho}×${f.alto} px</p>
      <div class="acciones">${puedeBorrarFoto(f) ? '<button class="btn grave" data-r="borrar">Borrar foto</button>' : ''}
        <a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Abrir en pestaña nueva</a>
        <button class="btn primario" data-r="cerrar">Cerrar</button></div>`);
    m.querySelector('.modal-caja').classList.add('ancha');
    m.querySelector('[data-r="cerrar"]').addEventListener('click', cerrarModal);
    m.querySelector('[data-r="cerrar"]').focus();
    const bb = m.querySelector('[data-r="borrar"]');
    if (bb) bb.addEventListener('click', async () => { cerrarModal(); await borrarFoto(f); });
  }

  async function borrarFoto(f) {
    if (!(await confirmar('Borrar foto', 'La foto se borrará para todos. No se puede deshacer.', 'Borrar'))) return;
    // Primero los ficheros (la regla de borrado consulta la tabla) y después los datos
    const { data, error } = await sb.storage.from(ALMACEN).remove([f.ruta, f.ruta_miniatura]);
    if (error) { aviso(textoError(error), 'mal'); return; }
    if (!data || !data.length) { aviso('No tienes permiso para borrar esta foto.', 'mal'); return; }
    const r = await sb.from('fotos').delete().eq('id', f.id).select('id');
    if (r.error || !r.data || !r.data.length) { aviso(r.error ? textoError(r.error) : 'No se ha podido borrar el registro de la foto.', 'mal'); return; }
    delete S.urls[f.ruta]; delete S.urls[f.ruta_miniatura];
    aviso('Foto borrada', 'bien');
    await cargarTodo();
    const t = tareaPorId(f.tarea_id);
    if (t && !$('#panelTarea').classList.contains('oculto')) { cargarFotos(t); cargarHistTarea(t); }
  }

  function cerrarTarea() {
    $('#panelTarea').classList.add('oculto');
    $('#fondoPanel').classList.add('oculto');
    $('#panelTarea').innerHTML = '';
    S.tareaAbierta = null; S.formSucio = false;
    // Se quita la tarea de la dirección para que una recarga no la vuelva a abrir
    if (/[&#]tarea=/.test(location.hash)) history.replaceState(null, '', location.hash.replace(/&tarea=[^&]*/, ''));
  }
  $('#fondoPanel').addEventListener('click', cerrarTarea);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#panelAvisos').classList.contains('oculto')) { cerrarAvisos(); $('#btnAvisos').focus(); return; }
    if (!$('#modal').classList.contains('oculto')) { if ($('#modal .visor')) cerrarModal(); return; }
    if (!$('#panelTarea').classList.contains('oculto')) cerrarTarea();
    $('#menu').classList.remove('abierto');
  });

  // Lee el formulario y guarda solo los campos que han cambiado
  function cambiosFormulario(t) {
    const c = {};
    const val = (id) => ($(id) ? $(id).value : undefined);
    const estado = val('#tEstado');
    const motivo = (val('#tMotivo') || '').trim();
    const resp = (val('#tResp') || '').trim();
    const enlace = (val('#tEnlace') || '').trim();
    const notas = (val('#tNotas') || '').trim();
    if (estado !== t.estado) c.estado = estado;
    if (estado === 'bloqueada' && motivo !== (t.motivo_bloqueo || '')) c.motivo_bloqueo = motivo;
    if (resp !== (t.responsable_texto || '')) c.responsable_texto = resp || null;
    if (enlace !== (t.enlace || '')) c.enlace = enlace || null;
    if (notas !== (t.notas || '')) c.notas = notas || null;
    if ($('#tFecha')) { const fv = val('#tFecha') || null; if (fv !== (t.fecha_limite_manual || null)) c.fecha_limite_manual = fv; }
    return c;
  }

  async function enviarTarea(t, forzarVersion) {
    const err = $('#tError');
    err.textContent = '';
    const c = cambiosFormulario(t);
    if (!Object.keys(c).length) { cerrarTarea(); return; }
    if ((c.estado || t.estado) === 'bloqueada' && !($('#tMotivo').value || '').trim()) { err.textContent = 'Indica el motivo del bloqueo.'; $('#tMotivo').focus(); return; }
    if (c.enlace && !enlaceSeguro(c.enlace)) { err.textContent = 'El enlace debe empezar por https://'; return; }
    const base = forzarVersion ? Object.assign({}, t, { version: forzarVersion }) : t;
    const res = await guardarTarea(base, c);
    if (res.ok) { aviso(`${t.codigo} guardada`, 'bien'); S.formSucio = false; cerrarTarea(); await cargarTodo(); return; }
    if (res.red) { encolar(base, c); S.formSucio = false; cerrarTarea(); pintar(); return; }
    if (res.conflicto) {
      // Se muestra lo que cambió la otra persona y se deja decidir
      const a = res.actual;
      $('#zonaConflicto').innerHTML = `<div class="caja-aviso"><b>${esc(res.mensaje)}</b><br>Ahora: estado <b>${esc(ESTADO_TAREA[a.estado])}</b>${a.responsable_texto ? ', responsable ' + esc(a.responsable_texto) : ''}${a.notas ? ', notas «' + esc(a.notas) + '»' : ''}.
        <div class="acciones"><button class="btn primario peq" type="button" id="btnReaplicar">Guardar mis cambios encima</button><button class="btn peq" type="button" id="btnDescartar">Descartar los míos y ver lo actual</button></div></div>`;
      $('#btnReaplicar').addEventListener('click', () => enviarTarea(t, a.version));
      $('#btnDescartar').addEventListener('click', async () => { await cargarTodo(); abrirTarea(t.id); });
      return;
    }
    err.textContent = res.mensaje;
  }

  async function cargarComentarios(t) {
    const { data, error } = await sb.from('comentarios').select('*').eq('tarea_id', t.id).order('creado_en');
    const z = $('#zonaComentarios');
    if (!z) return;
    if (error) { z.textContent = textoError(error); return; }
    z.innerHTML = (data || []).length
      ? data.map((c) => `<div class="comentario"><div class="quien">${esc(nombrePerfil(c.autor) || '—')} · ${fHora(c.creado_en)}</div><div style="white-space:pre-wrap">${esc(c.texto)}</div></div>`).join('')
      : 'Sin comentarios.';
  }

  async function enviarComentario(t) {
    const txt = $('#cTexto').value.trim();
    if (!txt) return;
    const { error } = await sb.from('comentarios').insert({ tarea_id: t.id, tienda_id: t.tienda_id, texto: txt });
    if (error) { aviso(textoError(error), 'mal'); return; }
    $('#cTexto').value = '';
    cargarComentarios(t);
    cargarHistTarea(t);
  }

  async function cargarHistTarea(t) {
    const { data, error } = await sb.from('historial').select('*').eq('tarea_id', t.id).order('creado_en', { ascending: false }).limit(50);
    const z = $('#zonaHistTarea');
    if (!z) return;
    if (error) { z.textContent = textoError(error); return; }
    const filas = (data || []).filter((x) => x.accion !== 'alta' || x.entidad === 'comentario' || x.entidad === 'foto');
    z.innerHTML = filas.length ? filas.map((x) => `<div class="comentario"><div class="quien">${esc(x.usuario_nombre || 'Sistema')} · ${fHora(x.creado_en)}</div>${textoCambio(x)}</div>`).join('') : 'Sin cambios desde la carga inicial.';
  }

  // ---------------------------------------------------------------
  // Ventanas modales
  // ---------------------------------------------------------------
  function abrirModal(html) {
    const m = $('#modal');
    m.innerHTML = `<div class="modal-caja">${html}</div>`;
    m.classList.remove('oculto');
    return m;
  }
  function cerrarModal() { $('#modal').classList.add('oculto'); $('#modal').innerHTML = ''; }

  function confirmar(titulo, texto, boton) {
    return new Promise((resolver) => {
      const m = abrirModal(`<h2>${esc(titulo)}</h2><p>${esc(texto)}</p><div class="acciones"><button class="btn" data-r="0">Cancelar</button><button class="btn primario" data-r="1">${esc(boton)}</button></div>`);
      m.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => { cerrarModal(); resolver(b.dataset.r === '1'); }));
      m.querySelector('[data-r="1"]').focus();
    });
  }

  function pedirTexto(titulo, texto, boton) {
    return new Promise((resolver) => {
      const m = abrirModal(`<h2>${esc(titulo)}</h2><p>${esc(texto)}</p><textarea id="mTexto"></textarea><p id="mError" class="error-linea"></p><div class="acciones"><button class="btn" data-r="0">Cancelar</button><button class="btn primario" data-r="1">${esc(boton)}</button></div>`);
      $('#mTexto').focus();
      m.querySelector('[data-r="0"]').addEventListener('click', () => { cerrarModal(); resolver(null); });
      m.querySelector('[data-r="1"]').addEventListener('click', () => {
        const v = $('#mTexto').value.trim();
        if (!v) { $('#mError').textContent = 'Escribe el motivo.'; return; }
        cerrarModal(); resolver(v);
      });
    });
  }

  // Cambio de fechas de una tienda (solo admin): firma del contrato, inicio de obra y apertura
  function modalFechas(t) {
    const m = abrirModal(`<h2>Fechas de ${esc(t.nombre)}</h2>
      <p class="peq">Las fechas de las necesidades se recalculan solas. Las ajustadas a mano no se mueven.</p>
      <label for="mInicio">Firma del contrato (vacío = sin firmar)</label><input id="mInicio" type="date" value="${esc(t.fecha_inicio || '')}">
      <label for="mObra">Inicio de obra</label><input id="mObra" type="date" value="${esc(t.fecha_obra || '')}">
      <label for="mApertura">Apertura objetivo</label><input id="mApertura" type="date" value="${esc(t.fecha_apertura || '')}">
      <label><input type="checkbox" id="mTodas"> Aplicar el inicio de obra y la apertura a las cuatro tiendas (la firma es de cada tienda)</label>
      <p id="mError" class="error-linea"></p>
      <div class="acciones"><button class="btn" data-r="0">Cancelar</button><button class="btn primario" data-r="1">Guardar fechas</button></div>`);
    m.querySelector('[data-r="0"]').addEventListener('click', cerrarModal);
    m.querySelector('[data-r="1"]').addEventListener('click', async () => {
      const ini = $('#mInicio').value || null, obra = $('#mObra').value || null, ap = $('#mApertura').value || null;
      if (ini && obra && obra < ini) { $('#mError').textContent = 'El inicio de obra no puede ser anterior a la firma del contrato.'; return; }
      if (obra && ap && ap < obra) { $('#mError').textContent = 'La apertura no puede ser anterior al inicio de obra.'; return; }
      if (ini && ap && ap < ini) { $('#mError').textContent = 'La apertura no puede ser anterior a la firma del contrato.'; return; }
      const objetivo = $('#mTodas').checked ? S.tiendas : [t];
      for (const x of objetivo) {
        const cambios = x.id === t.id ? { fecha_inicio: ini, fecha_obra: obra, fecha_apertura: ap } : { fecha_obra: obra, fecha_apertura: ap };
        const { data, error } = await sb.from('tiendas').update(cambios).eq('id', x.id).eq('version', x.version).select('id');
        if (error) { $('#mError').textContent = textoError(error); return; }
        if (!data || !data.length) { $('#mError').textContent = `${x.nombre} ha cambiado mientras editabas. Pulsa Actualizar y repite.`; return; }
      }
      cerrarModal(); aviso('Fechas guardadas', 'bien'); await cargarTodo();
    });
  }

  // ---------------------------------------------------------------
  // TIEMPO REAL: los cambios de otros usuarios llegan sin recargar
  // ---------------------------------------------------------------
  function ponerVivo(estado) {
    S.vivo = estado;
    const el = $('#estadoVivo');
    el.className = 'estado-vivo ' + estado;
    const txt = { vivo: 'En vivo', reconectando: 'Reconectando…', 'sin-red': 'Sin conexión', conectando: 'Conectando…' }[estado] || estado;
    el.querySelector('.ev-texto').textContent = txt;
    el.title = estado === 'vivo' ? 'Los cambios de otras personas aparecen solos'
      : estado === 'sin-red' ? 'Sin conexión: los cambios se guardan en este navegador y se envían al volver la conexión'
      : 'Recuperando la conexión en vivo';
  }

  function suscribirse() {
    if (canal) sb.removeChannel(canal);
    const uid = S.yo.auth_uid;
    canal = sb.channel('aperturas-' + uid)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tareas' }, (p) => alCambiar('tareas', p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tiendas' }, (p) => alCambiar('tiendas', p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comentarios' }, (p) => alCambiar('comentarios', p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fotos' }, (p) => alCambiar('fotos', p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'avisos', filter: 'destinatario=eq.' + uid }, (p) => alAviso(p))
      .subscribe((estado) => {
        if (estado === 'SUBSCRIBED') {
          const veniaDeFuera = S.vivo !== 'vivo' && S.vivo !== 'conectando';
          ponerVivo('vivo');
          // Al recuperar la conexión se recogen los cambios que se hayan perdido
          if (veniaDeFuera) { programarRecarga(); cargarAvisos(); }
          procesarCola();
        } else if (estado === 'CHANNEL_ERROR' || estado === 'TIMED_OUT' || estado === 'CLOSED') {
          if (S.yo) ponerVivo(navigator.onLine ? 'reconectando' : 'sin-red');
        }
      });
  }

  const cambiosAbierta = { comentarios: false, fotos: false };
  function alCambiar(tabla, p) {
    const fila = p.new && Object.keys(p.new).length ? p.new : p.old || {};
    if (S.tareaAbierta && (tabla === 'comentarios' || tabla === 'fotos') && fila.tarea_id === S.tareaAbierta) cambiosAbierta[tabla] = true;
    programarRecarga();
  }

  let temporizadorRecarga = null;
  function programarRecarga() {
    clearTimeout(temporizadorRecarga);
    temporizadorRecarga = setTimeout(recargarEnVivo, 350);   // agrupa ráfagas de cambios
  }

  async function recargarEnVivo() {
    if (!S.yo) return;
    // Si el usuario está escribiendo o eligiendo en la vista, no se le cambia la pantalla bajo los dedos
    const foco = document.activeElement;
    const escribiendo = foco && $('#vista').contains(foco) && /^(INPUT|TEXTAREA|SELECT)$/.test(foco.tagName);
    const ok = await cargarTodo({ silencioso: true, sinPintar: escribiendo });
    if (!ok) return;
    if (escribiendo) S.pendienteRepintar = true;
    refrescarTareaAbierta();
  }
  // Repinta en cuanto el usuario deja el campo
  $('#vista').addEventListener('focusout', () => {
    setTimeout(() => {
      const foco = document.activeElement;
      if (S.pendienteRepintar && !(foco && $('#vista').contains(foco) && /^(INPUT|TEXTAREA|SELECT)$/.test(foco.tagName))) {
        S.pendienteRepintar = false; pintar();
      }
    }, 80);
  });

  function refrescarTareaAbierta() {
    if (!S.tareaAbierta || $('#panelTarea').classList.contains('oculto')) return;
    const t = tareaPorId(S.tareaAbierta);
    if (!t) return;
    if (t.version !== S.versionAbierta) {
      if (S.formSucio) {
        // No se pisa lo que el usuario está escribiendo: solo se le avisa
        const z = $('#zonaConflicto');
        if (z) z.innerHTML = `<div class="caja-aviso">${esc(nombrePerfil(t.actualizado_por) || 'Otra persona')} ha cambiado esta tarea mientras la editabas (ahora: <b>${esc(ESTADO_TAREA[t.estado])}</b>). Si guardas, te preguntaré qué hacer.</div>`;
      } else {
        const p = $('#panelTarea'), sc = p.scrollTop;
        abrirTarea(t.id, { sinFoco: true }).then(() => { p.scrollTop = sc; });
      }
      cambiosAbierta.comentarios = cambiosAbierta.fotos = false;
      return;
    }
    if (cambiosAbierta.comentarios) { cargarComentarios(t); cargarHistTarea(t); }
    if (cambiosAbierta.fotos) { cargarFotos(t); cargarHistTarea(t); }
    cambiosAbierta.comentarios = cambiosAbierta.fotos = false;
  }

  window.addEventListener('offline', () => { if (S.yo) ponerVivo('sin-red'); });
  window.addEventListener('online', () => { if (S.yo) { ponerVivo('reconectando'); procesarCola(); programarRecarga(); cargarAvisos(); } });
  // Red de seguridad: si la conexión en vivo no está activa, se consulta cada minuto
  setInterval(() => { if (S.yo && S.vivo !== 'vivo') { programarRecarga(); procesarCola(); } }, 60000);

  // ---------------------------------------------------------------
  // AVISOS (campana)
  // ---------------------------------------------------------------
  const TIPO_AVISO = { hito: 'Hito', requisito: 'Requisito', bloqueo: 'Bloqueo', checklist: 'Checklist', decision: 'Decisión',
    fecha: 'Fecha', vencimiento: 'Vencimiento', comentario: 'Comentario', foto: 'Fotos' };
  const CLASE_AVISO = { hito: 'cumplido', requisito: 'cumplido', bloqueo: 'bloqueada', checklist: 'en_curso', decision: 'lista_para_abrir',
    fecha: 'en_curso', vencimiento: 'vencida', comentario: 'pendiente', foto: 'pendiente' };

  async function cargarAvisos() {
    const { data, error } = await sb.from('avisos').select('*').order('creado_en', { ascending: false }).limit(100);
    if (error) return;
    S.avisos = data || [];
    pintarCampana();
    if (!$('#panelAvisos').classList.contains('oculto')) pintarListaAvisos();
  }

  function pintarCampana() {
    const n = S.avisos.filter((a) => !a.leido_en).length;
    const b = $('#numAvisos');
    b.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('oculto', n === 0);
    $('#btnAvisos').setAttribute('aria-label', n ? `Avisos: ${n} sin leer` : 'Avisos');
    document.title = (n ? `(${n}) ` : '') + 'Aperturas RETAbet · Seguimiento';
  }

  function hace(fecha) {
    const s = Math.round((Date.now() - new Date(fecha).getTime()) / 1000);
    if (s < 60) return 'ahora';
    if (s < 3600) return 'hace ' + Math.floor(s / 60) + ' min';
    if (s < 86400) return 'hace ' + Math.floor(s / 3600) + ' h';
    return fHora(fecha);
  }

  function pintarListaAvisos() {
    const pa = $('#panelAvisos');
    const n = S.avisos.filter((a) => !a.leido_en).length;
    let h = `<div class="avisos-cab"><h2>Avisos${n ? ` · ${n} sin leer` : ''}</h2>
      <div class="acciones" style="margin:0">${n ? '<button class="btn peq" data-avisos="todos">Marcar todo como leído</button>' : ''}<button class="btn-cerrar" data-avisos="cerrar" aria-label="Cerrar avisos">✕</button></div></div>`;
    if (!S.avisos.length) h += '<div class="vacio">No tienes avisos. Aquí aparecerán los hitos cumplidos, bloqueos, decisiones, comentarios y fotos de tus tiendas.</div>';
    S.avisos.forEach((a) => {
      h += `<button class="aviso-item ${a.leido_en ? '' : 'no-leido'}" data-aviso="${a.id}">
        <div class="a-titulo">${esc(a.titulo)}</div>${a.detalle ? `<div class="a-detalle">${esc(a.detalle)}</div>` : ''}
        <div class="a-pie">${et(CLASE_AVISO[a.tipo] || 'pendiente', TIPO_AVISO[a.tipo] || a.tipo)}<span>${esc(hace(a.creado_en))}</span></div></button>`;
    });
    pa.innerHTML = h;
  }

  function abrirAvisos() {
    pintarListaAvisos();
    $('#panelAvisos').classList.remove('oculto');
    $('#btnAvisos').setAttribute('aria-expanded', 'true');
    const primero = $('#panelAvisos .aviso-item, #panelAvisos [data-avisos]');
    if (primero) primero.focus();
  }
  function cerrarAvisos() {
    $('#panelAvisos').classList.add('oculto');
    $('#btnAvisos').setAttribute('aria-expanded', 'false');
  }
  $('#btnAvisos').addEventListener('click', (e) => {
    e.stopPropagation();
    if ($('#panelAvisos').classList.contains('oculto')) abrirAvisos(); else cerrarAvisos();
  });
  // Clic fuera de la lista: se cierra
  document.addEventListener('click', (e) => {
    if (!$('#panelAvisos').classList.contains('oculto') && !e.target.closest('#panelAvisos') && !e.target.closest('#btnAvisos')) cerrarAvisos();
  });
  $('#panelAvisos').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-avisos],[data-aviso]');
    if (!b) return;
    if (b.dataset.avisos === 'cerrar') { cerrarAvisos(); return; }
    if (b.dataset.avisos === 'todos') {
      const { error } = await sb.rpc('marcar_avisos_leidos', { p_ids: null });
      if (error) { aviso(textoError(error), 'mal'); return; }
      S.avisos.forEach((a) => { if (!a.leido_en) a.leido_en = new Date().toISOString(); });
      pintarCampana(); pintarListaAvisos();
      return;
    }
    const a = S.avisos.find((x) => String(x.id) === b.dataset.aviso);
    if (!a) return;
    if (!a.leido_en) {
      a.leido_en = new Date().toISOString();
      pintarCampana();
      // Las consultas de Supabase solo se envían al esperarlas: sin then() no llegarían al servidor
      sb.rpc('marcar_avisos_leidos', { p_ids: [a.id] }).then(({ error }) => { if (error) { a.leido_en = null; pintarCampana(); } });
    }
    cerrarAvisos();
    if (a.enlace) { cerrarTarea(); ir(a.enlace); }
  });

  // Si llegan varios avisos seguidos (p. ej. al cerrar muchas tareas) se muestra uno solo con el total
  let rafaga = [], temporizadorRafaga = null;
  function avisoAgrupado(titulo) {
    rafaga.push(titulo);
    clearTimeout(temporizadorRafaga);
    temporizadorRafaga = setTimeout(() => {
      if (rafaga.length <= 2) rafaga.forEach((x) => aviso('🔔 ' + x));
      else aviso(`🔔 ${rafaga.length} avisos nuevos. Ábrelos en la campana.`);
      rafaga = [];
    }, 600);
  }

  // Aviso nuevo en vivo: se añade a la campana y se muestra un momento
  function alAviso(p) {
    if (p.eventType === 'INSERT' && p.new && p.new.id) {
      if (!S.avisos.some((a) => a.id === p.new.id)) S.avisos.unshift(p.new);
      S.avisos = S.avisos.slice(0, 100);
      pintarCampana();
      if (!$('#panelAvisos').classList.contains('oculto')) pintarListaAvisos();
      avisoAgrupado(p.new.titulo);
    } else {
      cargarAvisos();   // p. ej. varias fotos agrupadas en un mismo aviso
    }
  }

  // ---------------------------------------------------------------
  // COLA DE CAMBIOS SIN CONEXIÓN
  // Se guarda en este navegador y se envía al volver la conexión.
  // Si alguien cambió la tarea mientras tanto, no se pisa: se avisa.
  // ---------------------------------------------------------------
  const claveCola = () => 'aperturas-cola-' + (S.yo ? S.yo.auth_uid : '');
  function leerCola() {
    try { return JSON.parse(localStorage.getItem(claveCola()) || '[]'); } catch (e) { return []; }
  }
  function guardarCola() {
    try { localStorage.setItem(claveCola(), JSON.stringify(S.cola)); } catch (e) { /* sin almacenamiento: la cola vive solo en memoria */ }
    pintarCola();
  }
  function pintarCola() {
    const b = $('#btnCola');
    b.classList.toggle('oculto', !S.cola.length);
    b.textContent = S.cola.length + (S.cola.length === 1 ? ' cambio sin enviar' : ' cambios sin enviar');
  }
  function encolar(t, cambios) {
    const tarea = tareaPorId(t.id) || t;
    const previo = S.cola.find((c) => c.id === t.id);
    if (previo) Object.assign(previo.cambios, cambios);   // varios cambios de la misma tarea se envían juntos
    else S.cola.push({ id: t.id, version: t.version, codigo: tarea.codigo, tienda: tarea.tienda_id, cambios: Object.assign({}, cambios), cuando: new Date().toISOString() });
    guardarCola();
    ponerVivo('sin-red');
    aviso(`Sin conexión: el cambio de ${tarea.codigo} se ha guardado en este navegador y se enviará al volver la conexión.`, 'mal');
  }

  let procesandoCola = false;
  async function procesarCola() {
    if (procesandoCola || !S.cola.length || !S.yo) return;
    procesandoCola = true;
    let enviados = 0;
    try {
      for (const item of [...S.cola]) {
        const res = await guardarTarea({ id: item.id, version: item.version }, item.cambios);
        if (res.red) break;                                  // sigue sin conexión: se reintentará
        S.cola = S.cola.filter((c) => c !== item);
        if (res.ok) enviados++;
        else aviso(`No se ha aplicado tu cambio de ${item.codigo}: ${res.mensaje} Revisa la tarea.`, 'mal');
        guardarCola();
      }
    } finally {
      procesandoCola = false;
    }
    if (enviados) { aviso(`${enviados} ${enviados === 1 ? 'cambio enviado' : 'cambios enviados'} al recuperar la conexión`, 'bien'); await cargarTodo({ silencioso: true }); }
  }
  $('#btnCola').addEventListener('click', async () => {
    const lista = S.cola.map((c) => `<li><span class="cod">${esc(c.codigo)}</span> ${esc(tiendaPorId(c.tienda) ? tiendaPorId(c.tienda).nombre : '')} · ${esc(Object.entries(c.cambios).map(([k, v]) => (CAMPO[k] || k) + ': ' + (k === 'estado' ? ESTADO_TAREA[v] : v || '(vacío)')).join(', '))}</li>`).join('');
    const m = abrirModal(`<h2>Cambios sin enviar</h2><p class="peq">Se guardaron sin conexión en este navegador. Se envían solos al volver la conexión.</p><ul class="lista-dep">${lista}</ul>
      <div class="acciones"><button class="btn grave" data-r="descartar">Descartar todos</button><button class="btn" data-r="reintentar">Reintentar ahora</button><button class="btn primario" data-r="cerrar">Cerrar</button></div>`);
    m.querySelector('[data-r=cerrar]').addEventListener('click', cerrarModal);
    m.querySelector('[data-r=reintentar]').addEventListener('click', () => { cerrarModal(); procesarCola(); });
    m.querySelector('[data-r=descartar]').addEventListener('click', async () => {
      cerrarModal();
      if (await confirmar('Descartar cambios', 'Los cambios sin enviar se perderán.', 'Descartar')) { S.cola = []; guardarCola(); pintar(); }
    });
  });

  iniciar();
})();
