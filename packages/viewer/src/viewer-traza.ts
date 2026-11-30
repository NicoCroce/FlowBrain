/**
 * Las vistas de la trazabilidad completa del Mapa 3D (dec. 238), que van DENTRO de la función del mapa
 * (`GRAFO3D_JS`): comparten su alcance (D, porId, by, TZ, RED, CEREBROS, colorC, L, esc…).
 *
 * - «Diagrama (2D)»: la cadena como diagrama de flujo de izquierda a derecha, en SVG y sin librerías. Cada cerebro es
 *   una caja con borde neón de su color (el mismo del mapa 3D); adentro, una columna por tipo de pieza (Funcionalidad →
 *   Pantalla → Hook / Componente → Archivo | Endpoint → Método → Tabla | Cola; los métodos, por capa de arquitectura). Las cajas siguen el sentido de los
 *   saltos; dentro de cada columna, el orden baja los cruces (baricentro). Los saltos entre cerebros van en dorado con
 *   su rótulo («→ nestjs-api · HTTP»); las aristas internas, grises con trazos que corren. Arrastrar desplaza, la rueda
 *   acerca, y −, + y «Ajustar» hacen lo mismo con botones.
 * - La ficha del nodo: lo que el grafo sabe de una pieza de la cadena, por tipo, con «Ver código», «Trazar desde acá»
 *   y «Pedir al agente». Muestra SOLO lo que el grafo tiene; lo que falta se dice que falta.
 *
 * JavaScript plano dentro de `String.raw`: sin backticks ni `${`.
 */
export const TRAZA_VISTAS_JS = String.raw`
  // ---------- Diagrama (2D) ----------
  var DG = null;
  var DG_NW = 206, DG_NH = 46, DG_GY = 12, DG_GX = 58, DG_PAD = 26, DG_TIT = 46, DG_GB = 150, DG_FILAS = 14;
  /** Los cerebros de la cadena en el sentido de los saltos: primero el que más llama a otros y menos recibe. */
  function cerebrosEnOrden(r) {
    var cs = [], balance = {}, idx = {};
    r.nodos.forEach(function (x) { idx[x.id] = x; if (cs.indexOf(x.c) < 0) cs.push(x.c); });
    r.aristas.forEach(function (a) { if (!a.cruza) return; var ca = idx[a.desde], cb = idx[a.hasta]; if (!ca || !cb) return; balance[ca.c] = (balance[ca.c] || 0) - 1; balance[cb.c] = (balance[cb.c] || 0) + 1; });
    return cs.sort(function (a, b) { return (balance[a] || 0) - (balance[b] || 0) || a - b; });
  }
  var nombreCerebro = function (c) { return CEREBROS[c] ? CEREBROS[c].nombre : ""; };
  /** Qué es cada pieza, para el rótulo de su caja: un paso del front es un hook o función; uno del back, un método. */
  function tipoTxt(x) {
    if (x.tipo === "metodo") return x.capa === 2 ? L("Hook / function", "Hook / función") : L("Method", "Método");
    if (x.tipo === "envoltura") return L("Wrapper", "Envoltura") + " · " + rolTxt(x.rol);
    return TIPO[x.tipo] ? TIPO[x.tipo].uno : x.tipo;
  }
  var nombreCorto = function (x) { return x.tipo === "archivo" || x.tipo === "test" ? x.nombre.slice(x.nombre.lastIndexOf("/") + 1) : x.nombre; };
  /** Qué viaja en un salto entre cerebros: por una cola, un evento o HTTP. */
  function clasePorSalto(a, idx) {
    var p = idx[a.desde], q = idx[a.hasta];
    if ((p && p.tipo === "queue") || (q && q.tipo === "queue") || a.verbo === "publica_en" || a.verbo === "consume_de") return L("queue", "cola");
    if (/evento|emite|event/.test(a.verbo || "")) return L("event", "evento");
    return "HTTP";
  }
  function el(tag, at, padre) {
    // El espacio de nombres de SVG sale del <svg> que el HTML ya armó (así la página no nombra ninguna URL).
    var e = document.createElementNS(DG.svg.namespaceURI, tag);
    Object.keys(at || {}).forEach(function (k) { e.setAttribute(k, at[k]); });
    if (padre) padre.appendChild(e);
    return e;
  }
  /**
   * Lo que dibuja el diagrama (dec. 246-247): la lectura del core (vistaDeTraza: sin piezas transversales, con los
   * métodos por nivel), con la columna de cada pieza.
   */
  // Las capas de arquitectura de los métodos (dec. 280), en el orden del flujo: [id, inglés, español, qué agrupa].
  var CAPAS_ARQ = [
    ["interfaz", "Interface", "Interfaz", "components and views", "componentes y vistas"],
    ["entrada", "Entry", "Entrada", "controllers, routes, resolvers", "controladores, rutas, resolvers"],
    ["logica", "Logic", "Lógica", "services, use cases, handlers", "servicios, casos de uso, handlers"],
    ["dominio", "Domain", "Dominio", "entities, models, types", "entidades, modelos, tipos"],
    ["datos", "Data", "Datos", "repositories, clients, adapters", "repositorios, clientes, adaptadores"],
    ["sin_capa", "No layer", "Sin capa", "neither the project nor the file's name or folder says which layer it is: it is shown as it is, not forced into one", "ni el proyecto ni el nombre o la carpeta del archivo dicen de qué capa es: se muestra así, no se la mete en una"]
  ];
  var capaArq = function (c) { for (var i = 0; i < CAPAS_ARQ.length; i++) if (CAPAS_ARQ[i][0] === c) return CAPAS_ARQ[i]; return CAPAS_ARQ[CAPAS_ARQ.length - 1]; };
  var capaTxt = function (c) { var k = capaArq(c); return L(k[1], k[2]); };
  var capaQue = function (c) { var k = capaArq(c); return L(k[3], k[4]); };
  /** Los métodos de las capas apagadas (los ids que vistaDeTraza oculta); los usan el diagrama y el 3D. */
  function ocultarPorCapa(v0, off) {
    off = off || (DG && DG.capaOff) || {};
    return Object.keys(v0.columna).filter(function (id) { return off[v0.columna[id].capa]; });
  }
  /** La profundidad de una pieza, en palabras (dec. 281). */
  function profTxt(x) {
    if (x.lado === "origen") return L("Depth 0: it is the start", "Profundidad 0: es el inicio");
    return L("Depth " + x.profundidad + (x.lado === "arriba" ? " above" : " below") + " the start (fewest hops)", "Profundidad " + x.profundidad + (x.lado === "arriba" ? " por encima" : " por debajo") + " del inicio (la menor cantidad de saltos)");
  }
  /** capaOff: las capas apagadas (por defecto, las del diagrama). */
  function vistaDiagrama(r, verTodo, capaOff) {
    indices();
    var v0 = vistaDeTraza(r, IX.recs, verTodo), v = v0;
    // Las capas de los métodos de la cadena y cuántos hay en cada una (con todo a la vista).
    var cuenta = {};
    Object.keys(v0.columna).forEach(function (id) { var c = v0.columna[id].capa; cuenta[c] = (cuenta[c] || 0) + 1; });
    // Sin diagrama armado (una prueba, la lectura sola), no hay capas apagadas.
    var est = DG || {};
    est.capas = CAPAS_ARQ.filter(function (k) { return cuenta[k[0]]; }).map(function (k) { return { c: k[0], cuantos: cuenta[k[0]] }; });
    est.capaOff = capaOff || est.capaOff || {};
    // Las capas apagadas se van, sus relaciones no: el core puentea de lo que queda a la vista a lo que tocaban (dec. 260, 282).
    var ocultar = ocultarPorCapa(v0, est.capaOff);
    if (ocultar.length) v = vistaDeTraza(r, IX.recs, verTodo, ocultar);
    // La columna: el tipo de pieza y, en los métodos, su capa y el orden de las llamadas dentro de ella (core, dec. 282).
    v.nodos.forEach(function (x) { var k = v0.columna[x.id]; x._cc = k; x._col = k ? x.capa + k.clave / 10 + (k.orden + 1) / 1e6 : x.capa; });
    return v;
  }
  /** Ubica cada pieza: una caja por cerebro, una columna por tipo (los métodos, por capa de arquitectura), el orden por baricentro. */
  function acomodarDiagrama(r) {
    var idx = {}, vec = {};
    r.nodos.forEach(function (x, i) { idx[x.id] = x; x._i = i; vec[x.id] = []; });
    r.aristas.forEach(function (a) { if (vec[a.desde] && vec[a.hasta]) { vec[a.desde].push(a.hasta); vec[a.hasta].push(a.desde); } });
    var orden = cerebrosEnOrden(r), cols = [], cajas = [];
    orden.forEach(function (c) {
      var porCapa = {};
      r.nodos.forEach(function (x) { var k = x._col === undefined ? x.capa : x._col; if (x.c === c) (porCapa[k] = porCapa[k] || []).push(x); });
      var ks = Object.keys(porCapa).map(Number).sort(function (a, b) { return a - b; });
      var caja = { c: c, cols: [] };
      ks.forEach(function (k) {
        var l = porCapa[k].sort(function (p, q) { var lp = p.lado === "arriba" ? 0 : p.lado === "origen" ? 1 : 2, lq = q.lado === "arriba" ? 0 : q.lado === "origen" ? 1 : 2; return lp - lq || p.dist - q.dist || p._i - q._i; });
        var col = { capa: Math.floor(k), cc: l[0]._cc, nodos: l, caja: caja };
        caja.cols.push(col); cols.push(col);
      });
      cajas.push(caja);
    });
    // Baricentro: cada columna se ordena por la fila media de sus vecinos ya ubicados (ida, vuelta e ida).
    var fila = {};
    var numerar = function () { cols.forEach(function (col) { col.nodos.forEach(function (x, i) { fila[x.id] = i - (col.nodos.length - 1) / 2; }); }); };
    numerar();
    var barrer = function (lista) {
      lista.forEach(function (col) {
        var peso = {};
        col.nodos.forEach(function (x) {
          var vs = vec[x.id].filter(function (v) { return fila[v] !== undefined && idx[v].capa !== x.capa; });
          peso[x.id] = vs.length ? vs.reduce(function (s, v) { return s + fila[v]; }, 0) / vs.length : fila[x.id];
        });
        col.nodos.sort(function (p, q) { return peso[p.id] - peso[q.id] || p._i - q._i; });
        col.nodos.forEach(function (x, i) { fila[x.id] = i - (col.nodos.length - 1) / 2; });
      });
    };
    barrer(cols); barrer(cols.slice().reverse()); barrer(cols);
    // Medidas: una columna larga se parte en sub-columnas de DG_FILAS.
    var pos = {}, x0 = 0, altoMax = 0;
    cajas.forEach(function (caja) {
      var x = x0 + DG_PAD, alto = 0;
      caja.cols.forEach(function (col) {
        col.sub = Math.ceil(col.nodos.length / DG_FILAS);
        col.filas = Math.min(DG_FILAS, col.nodos.length);
        col.x = x; col.ancho = col.sub * DG_NW + (col.sub - 1) * 16;
        // Un endpoint con envoltura lleva su tira adentro de la caja: la fila de su columna crece para todos.
        col.extra = 0;
        col.nodos.forEach(function (n) { n._tira = n.tipo === "endpoint" ? tiraDe(n.id) : null; if (n._tira) col.extra = Math.max(col.extra, n._tira.filas * DG_TIRA_FILA + 9); });
        col.rh = DG_NH + col.extra;
        x += col.ancho + DG_GX;
        alto = Math.max(alto, col.filas * (col.rh + DG_GY) - DG_GY);
      });
      caja.x = x0; caja.ancho = x - DG_GX + DG_PAD - x0; caja.altoCuerpo = alto;
      caja.alto = alto + DG_TIT + DG_PAD + 22;
      altoMax = Math.max(altoMax, caja.alto);
      x0 += caja.ancho + DG_GB;
    });
    cajas.forEach(function (caja) {
      caja.y = (altoMax - caja.alto) / 2;
      caja.cols.forEach(function (col) {
        var h = col.filas * (col.rh + DG_GY) - DG_GY, y0 = caja.y + DG_TIT + 22 + (caja.altoCuerpo - h) / 2;
        col.y = caja.y + DG_TIT + 6;
        col.nodos.forEach(function (x, i) { pos[x.id] = { x: col.x + Math.floor(i / DG_FILAS) * (DG_NW + 16), y: y0 + (i % DG_FILAS) * (col.rh + DG_GY), w: DG_NW, h: x._tira ? col.rh : DG_NH, n: x }; });
      });
    });
    return { idx: idx, pos: pos, cajas: cajas, ancho: Math.max(1, x0 - DG_GB), alto: altoMax };
  }
  function hostDiagrama() {
    if (DG && DG.host) return DG.host;
    var padre = canvas.parentElement, host = document.createElement("div");
    host.id = "tz-dg"; host.hidden = true;
    host.innerHTML = '<svg class="tz-svg" role="group"></svg><div class="tz-dg-barra"><button type="button" class="ov" data-dg="menos">−</button><button type="button" class="ov" data-dg="mas">+</button><button type="button" class="ov" data-dg="ajustar"></button><button type="button" class="ov" data-dg="transv" hidden></button></div><div class="tz-dg-niveles"></div><div class="tz-dg-guia"></div>';
    padre.appendChild(host);
    DG = { host: host, svg: host.querySelector("svg"), k: 1, x: 0, y: 0, mapa: null };
    var svg = DG.svg, arr = null;
    // La pieza se toma al apretar: con el puntero capturado, al soltar el destino es el <svg>.
    // Una insignia o un chip de la tira es su propia pieza (la ficha de lo que llama si falla, o de la envoltura).
    var bajo = function (t) { var z = t.closest ? t.closest("[data-pz]") || t.closest("[data-id]") : null; return z ? z.getAttribute("data-pz") || z.getAttribute("data-id") : null; };
    svg.addEventListener("pointerdown", function (ev) { arr = { x: ev.clientX, y: ev.clientY, ox: DG.x, oy: DG.y, movio: false, id: bajo(ev.target) }; svg.setPointerCapture(ev.pointerId); });
    svg.addEventListener("pointermove", function (ev) {
      if (!arr) return;
      var dx = ev.clientX - arr.x, dy = ev.clientY - arr.y;
      if (!arr.movio && Math.abs(dx) + Math.abs(dy) < 4) return;
      arr.movio = true; host.classList.add("arrastra");
      DG.x = arr.ox + dx; DG.y = arr.oy + dy; transformar();
    });
    svg.addEventListener("pointerup", function (ev) {
      var a = arr; arr = null; host.classList.remove("arrastra");
      if (!a || a.movio || !a.id) return;
      if (TZ && (TZ.idx[a.id] || fichaPieza(a.id))) elegirEnTraza(a.id);
    });
    // Teclado: cada caja es un botón (Tab llega, Enter o Espacio la eligen), como un clic.
    svg.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      var id = bajo(ev.target);
      if (!id) return;
      ev.preventDefault();
      if (TZ && (TZ.idx[id] || fichaPieza(id))) elegirEnTraza(id);
    });
    // Con Tab, la caja enfocada se ilumina y, si está fuera de la vista, el diagrama se corre hasta ella.
    svg.addEventListener("focusin", function (ev) {
      var id = bajo(ev.target);
      marcarDiagrama(id);
      var c = id && DG.cajasN && DG.cajasN[id], r = c && c.getBoundingClientRect ? c.getBoundingClientRect() : null, s = svg.getBoundingClientRect();
      if (r && (r.left < s.left || r.right > s.right || r.top < s.top || r.bottom > s.bottom)) centrarEn(id, false);
    });
    // Al cambiar de idioma se rehacen los rótulos del diagrama abierto (tipos, capas, profundidad), sin moverlo.
    if (window.brainI18n && window.brainI18n.alCambiar) window.brainI18n.alCambiar(function () { if (DG && DG.host && !DG.host.hidden && TZ) armarDiagrama(); });
    svg.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var r = svg.getBoundingClientRect();
      zoomEn(DG.k * Math.exp(-ev.deltaY * 0.0015), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    host.addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest("[data-dg]") : null;
      if (!b) return;
      var r = svg.getBoundingClientRect();
      if (b.dataset.dg === "mas") zoomEn(DG.k * 1.25, r.width / 2, r.height / 2);
      else if (b.dataset.dg === "menos") zoomEn(DG.k / 1.25, r.width / 2, r.height / 2);
      else if (b.dataset.dg === "transv") { DG.verTodo = !DG.verTodo; armarDiagrama(); ajustarDiagrama(); if (typeof rehacer3D === "function") rehacer3D(); }
      else if (b.dataset.dg === "capa") {
        var c = b.dataset.c;
        if (c === "todas") DG.capaOff = {};
        else if (DG.capaOff[c]) delete DG.capaOff[c];
        else DG.capaOff[c] = true;
        // El mismo filtro en «En los cerebros (3D)»: lo apagado no se prende y las líneas pasan por encima.
        armarDiagrama(); ajustarDiagrama(); if (typeof rehacer3D === "function") rehacer3D();
      }
      else ajustarDiagrama();
    });
    // Al pasar sobre una pieza se ilumina su camino y el resto se apaga.
    svg.addEventListener("pointerover", function (ev) { if (arr && arr.movio) return; marcarDiagrama(bajo(ev.target)); });
    svg.addEventListener("pointerleave", function () { marcarDiagrama(null); });
    return host;
  }
  function transformar() { if (DG && DG.raiz) DG.raiz.setAttribute("transform", "translate(" + DG.x.toFixed(1) + "," + DG.y.toFixed(1) + ") scale(" + DG.k.toFixed(4) + ")"); }
  function zoomEn(k, px, py) {
    k = Math.max(0.12, Math.min(2.6, k));
    DG.x = px - (px - DG.x) * k / DG.k; DG.y = py - (py - DG.y) * k / DG.k; DG.k = k;
    transformar();
  }
  function medidaSvg() { var r = DG.svg.getBoundingClientRect(); return { w: r.width || 800, h: r.height || 600 }; }
  function ajustarDiagrama() {
    if (!DG || !DG.mapa) return;
    var m = medidaSvg(), M = DG.mapa, k = Math.min(1.2, Math.min((m.w - 80) / M.ancho, (m.h - 120) / M.alto));
    DG.k = Math.max(0.12, k); DG.x = (m.w - M.ancho * DG.k) / 2; DG.y = (m.h - M.alto * DG.k) / 2 + 18;
    transformar();
  }
  /** Centra una pieza; si todo el diagrama entra a un tamaño legible, lo muestra entero. */
  function centrarEn(id, siEntraTodo) {
    if (!DG || !DG.mapa) return;
    var m = medidaSvg(), M = DG.mapa, p = M.pos[id], kTodo = Math.min((m.w - 80) / M.ancho, (m.h - 120) / M.alto);
    if (siEntraTodo && kTodo >= 0.62) { ajustarDiagrama(); return; }
    // Una pieza sin caja (una insignia, un chip de la tira): se va a la primera caja que la usa, o el diagrama queda como está.
    if (!p && DG.usos && DG.usos[id]) p = M.pos[DG.usos[id][0]];
    if (!p) { if (siEntraTodo) ajustarDiagrama(); return; }
    if (siEntraTodo) DG.k = Math.max(0.5, Math.min(1, kTodo));
    DG.x = m.w / 2 - (p.x + p.w / 2) * DG.k; DG.y = m.h / 2 - (p.y + p.h / 2) * DG.k;
    transformar();
  }
  function curvaDg(a, b) {
    var sx = a.x + a.w, sy = a.y + a.h / 2, tx = b.x, ty = b.y + b.h / 2;
    if (Math.abs(a.x - b.x) < 4) { sx = a.x + a.w; tx = b.x + b.w; var o = 46 + Math.min(80, Math.abs(ty - sy) * 0.2); return { d: "M" + sx + "," + sy + " C" + (sx + o) + "," + sy + " " + (tx + o) + "," + ty + " " + tx + "," + ty, mx: sx + o * 0.75, my: (sy + ty) / 2, sx: sx, sy: sy }; }
    if (tx < sx) { sx = a.x; tx = b.x + b.w; }
    var dx = Math.max(50, Math.abs(tx - sx) / 2), s = tx >= sx ? 1 : -1;
    return { d: "M" + sx + "," + sy + " C" + (sx + s * dx) + "," + sy + " " + (tx - s * dx) + "," + ty + " " + tx + "," + ty, mx: (sx + tx) / 2, my: (sy + ty) / 2, sx: sx, sy: sy };
  }
  function cortar(t, n) { return t.length > n ? t.slice(0, n - 1) + "…" : t; }
  // ---------- Camino de error y envoltura (dec. 256-258) ----------
  // Lo que corre solo si algo falla (si_falla) y lo que envuelve al handler de un endpoint (envuelve) no son pasos del
  // flujo: en el diagrama no van como cajas ni flechas, sino como insignias en la caja del método y como una tira de
  // chips en la del endpoint. Cada insignia o chip es una pieza con su ficha.
  /** Cómo se dice cada rol de una envoltura, y su color (chip de la tira, ficha). */
  var ROL_ENV = {
    guarda: ["guard", "guarda", "#F2906B"], validacion: ["validation", "validación", "#8FD3FF"], log: ["log", "log", "#AEB8CC"],
    manejo_errores: ["error handling", "manejo de errores", "#F5B94A"], cors: ["CORS", "CORS", "#C792EA"], parseo: ["parsing", "parseo", "#7DD3FC"],
    limite: ["rate limit", "límite", "#FB7185"], seguridad: ["security", "seguridad", "#C792EA"], cache: ["cache", "caché", "#5EDBB0"],
    transaccion: ["transaction", "transacción", "#A3E635"], middleware: ["middleware", "middleware", "#A9B3C6"],
  };
  var rolTxt = function (r) { var x = ROL_ENV[r]; return x ? L(x[0], x[1]) : r || L("no role", "sin rol"); };
  var rolColor = function (r) { return (ROL_ENV[r] || ROL_ENV.middleware)[2]; };
  var ALCANCE_ENV = {
    global: ["global: every endpoint of the package", "global: todos los endpoints del paquete"], grupo: ["group: the routes of its router or group", "grupo: las rutas de su router o grupo"],
    clase: ["class: every route of its controller", "clase: todas las rutas de su controlador"], ruta: ["route: this route only", "ruta: solo esta ruta"],
  };
  var alcanceTxt = function (a) { var x = ALCANCE_ENV[a]; return x ? L(x[0], x[1]) : a || "?"; };
  var lineaDe = function (ev) { var m = /#L(\d+)/.exec(ev || ""); return m ? "L" + m[1] : ""; };
  var cortoSim = function (nm) { return String(nm).slice(String(nm).lastIndexOf(".") + 1); };
  var ENV = null;
  /** La clave de una pieza de envoltura: su nombre y dónde se registra, con el prefijo del cerebro del endpoint. */
  function claveEnv(w, ep) {
    var p0 = MULTI && ep.indexOf("/") > 0 ? ep.slice(0, ep.indexOf("/") + 1) : "";
    return "w:" + p0 + w.nombre + "@" + w.evidencia;
  }
  /** Cada pieza de envoltura del proyecto, por clave, con los endpoints que envuelve (de la red de flujo). */
  function envolturas() {
    if (ENV && ENV.red === RED) return ENV.por;
    var por = {}, ev = (RED && RED.envuelve) || {};
    Object.keys(ev).forEach(function (ep) {
      ev[ep].forEach(function (w) {
        var k = claveEnv(w, ep), p0 = k.slice(2, k.length - (w.nombre + "@" + w.evidencia).length);
        var x = por[k] = por[k] || { clave: k, nombre: w.nombre, rol: w.rol, alcance: w.alcance, ev: w.evidencia, codigo: w.simbolo ? "m:" + p0 + w.simbolo : null, c: RED.cer[ep], endpoints: [] };
        if (x.endpoints.indexOf(ep) < 0) x.endpoints.push(ep);
      });
    });
    ENV = { red: RED, por: por };
    return por;
  }
  var DG_TIRA_ANCHO = DG_NW - 20, DG_TIRA_FILA = 17;
  var anchoChip = function (t) { return Math.round(t.length * 5.4 + 12); };
  /**
   * La tira de envoltura de un endpoint, acomodada en hasta dos filas de chips dentro de su caja, en orden; lo que no
   * entra va en un «+N» al final (su título dice cuáles). Null si el endpoint no tiene envoltura.
   */
  function tiraDe(id) {
    var ws = (RED && RED.envuelve && RED.envuelve[id]) || [];
    if (!ws.length) return null;
    var chips = [], x = 0, fila = 0;
    for (var i = 0; i < ws.length; i++) {
      var t = cortar(ws[i].nombre, 14), w = anchoChip(t);
      if (x + w > DG_TIRA_ANCHO) { if (fila === 1) break; fila = 1; x = 0; }
      chips.push({ clave: claveEnv(ws[i], id), w: ws[i], n: i + 1, txt: t, x: x, fila: fila, ancho: w });
      x += w + 4;
    }
    var fuera = ws.slice(chips.length), mas = null;
    if (fuera.length) {
      // Sin lugar para el «+N» al final de la segunda fila, el último chip también pasa al «+N».
      var u = function () { return chips[chips.length - 1]; };
      while (chips.length && u().fila === 1 && u().x + u().ancho + 4 + anchoChip("+" + (fuera.length + 1)) > DG_TIRA_ANCHO) fuera.unshift(chips.pop().w);
      var ult = u(), mx = ult && ult.fila === 1 ? ult.x + ult.ancho + 4 : 0;
      mas = { txt: "+" + fuera.length, x: mx, fila: 1, ancho: anchoChip("+" + fuera.length), fuera: fuera };
    }
    return { chips: chips, mas: mas, total: ws.length, filas: mas || chips.some(function (c) { return c.fila === 1; }) ? 2 : 1 };
  }
  /**
   * Las marcas de cada caja del diagrama: las insignias (lo que llama solo si algo falla, y las piezas clasificadas
   * —manejo de errores, código de una envoltura— que llama en el flujo y que la vista oculta) y el «+N» de respaldo,
   * solo con lo que no está clasificado.
   */
  function marcasDiagrama(r, v) {
    var idx = {}, vis = {}, ins = {}, chips = {}, clasif = {};
    r.nodos.forEach(function (x) { idx[x.id] = x; });
    v.nodos.forEach(function (x) { vis[x.id] = true; });
    var poner = function (id, b) { var l = ins[id] = ins[id] || []; if (!l.some(function (y) { return y.clave === b.clave; })) l.push(b); };
    (r.siFalla || []).forEach(function (f) { if (vis[f.en]) poner(f.en, { clave: f.hasta, nombre: f.nombre, ev: f.ev, rol: f.rol || null, falla: true }); });
    r.aristas.forEach(function (a) {
      var y = idx[a.hasta];
      if (!vis[a.desde] || vis[a.hasta] || !y || (y.rol !== "manejo_errores" && !y.envoltura)) return;
      (clasif[a.desde] = clasif[a.desde] || {})[y.nombre] = true;
      poner(a.desde, { clave: y.id, nombre: y.nombre, ev: a.ev, rol: y.rol || y.envoltura, falla: y.rol === "manejo_errores", enFlujo: true });
    });
    Object.keys(v.chips || {}).forEach(function (id) { var l = v.chips[id].filter(function (n) { return !(clasif[id] && clasif[id][n]); }); if (l.length) chips[id] = l; });
    return { insignias: ins, chips: chips };
  }
  /** El título de una insignia: qué llama, cuándo y dónde. */
  function tituloInsignia(b) {
    var donde = (b.ev ? " · " + lineaDe(b.ev) : "") + (b.rol ? " (" + rolTxt(b.rol) + ")" : "");
    if (b.falla && !b.enFlujo) return L("if it fails → ", "si falla → ") + b.nombre + donde;
    if (b.falla) return L("calls error handling (not part of the flow) → ", "llama al manejo de errores (no es parte del flujo) → ") + b.nombre + donde;
    return L("calls the code of a wrapper (not part of the flow) → ", "llama al código de una envoltura (no es parte del flujo) → ") + b.nombre + donde;
  }
  /** Dibuja el diagrama de la trazabilidad puesta (de cero: se llama al entrar y al cambiar de origen). */
  function armarDiagrama() {
    hostDiagrama();
    var svg = DG.svg, r = vistaDiagrama(TZ.r, DG.verTodo), M = acomodarDiagrama(r);
    DG.vista = r;
    DG.mapa = M;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var defs = el("defs", {}, svg);
    var f = el("filter", { id: "tz-neon", x: "-30%", y: "-30%", width: "160%", height: "160%" }, defs); el("feGaussianBlur", { stdDeviation: "6" }, f);
    var f2 = el("filter", { id: "tz-brillo", x: "-30%", y: "-60%", width: "160%", height: "220%" }, defs); el("feGaussianBlur", { stdDeviation: "3" }, f2);
    [["tz-fl", "#7D8699"], ["tz-fl-oro", "#F5B94A"], ["tz-fl-luz", "#C7D4FF"]].forEach(function (m) {
      var mk = el("marker", { id: m[0], viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" }, defs);
      el("path", { d: "M0,0 L10,5 L0,10 z", fill: m[1] }, mk);
    });
    var raiz = el("g", {}, svg); DG.raiz = raiz;
    // Cajas de los cerebros: borde y título neón del color del cerebro.
    M.cajas.forEach(function (caja) {
      var cc = MULTI ? colorC(caja.c) : colorC(0);
      el("rect", { x: caja.x, y: caja.y, width: caja.ancho, height: caja.alto, rx: 18, fill: "none", stroke: cc, "stroke-width": 4, opacity: 0.85, filter: "url(#tz-neon)" }, raiz);
      el("rect", { x: caja.x, y: caja.y, width: caja.ancho, height: caja.alto, rx: 18, fill: cc, "fill-opacity": 0.04, stroke: cc, "stroke-width": 1.6 }, raiz);
      var tt = nombreCerebro(caja.c) || L("This brain", "Este cerebro");
      var t1 = el("text", { x: caja.x + DG_PAD, y: caja.y + 30, fill: cc, "class": "tz-dg-cer", filter: "url(#tz-brillo)" }, raiz); t1.textContent = tt;
      var t2 = el("text", { x: caja.x + DG_PAD, y: caja.y + 30, fill: cc, "class": "tz-dg-cer" }, raiz); t2.textContent = tt;
      caja.cols.forEach(function (col) {
        var h = el("text", { x: col.x, y: col.y + 12, "class": "tz-dg-capa" }, raiz);
        h.textContent = (!col.cc ? L(CAPAS_TZ[col.capa][0], CAPAS_TZ[col.capa][1]) : (col.capa === 2 ? L("Hook / function", "Hook / función") : L("Method", "Método")) + " · " + capaTxt(col.cc.capa)).toUpperCase() + "  " + col.nodos.length;
      });
    });
    // Aristas: las internas grises con trazos que corren; los saltos entre cerebros, dorados con brillo y rótulo.
    var capaA = el("g", {}, raiz), capaS = el("g", {}, raiz), rotulos = el("g", {}, raiz), ya = {}, puestos = [];
    // Dónde sale cada flecha de su caja (en el borde): un punto del color de la caja, para no confundirla con las que
    // solo pasan por al lado.
    var salidas = {};
    DG.aristas = [];
    r.aristas.forEach(function (a) {
      var p = M.pos[a.desde], q = M.pos[a.hasta];
      if (!p || !q) return;
      var cv = curvaDg(p, q), k = a.desde + "\u0000" + a.hasta;
      if (ya[k]) return; ya[k] = true;
      var sl = salidas[a.desde] = salidas[a.desde] || {};
      sl[(cv.sx - p.x) + "," + (cv.sy - p.y)] = true;
      if (a.cruza) {
        el("path", { d: cv.d, fill: "none", stroke: "#F5B94A", "stroke-width": 5, opacity: 0.45, filter: "url(#tz-brillo)" }, capaS);
        var pa = el("path", { d: cv.d, fill: "none", stroke: "#F5B94A", "stroke-width": 2, "marker-end": "url(#tz-fl-oro)", "class": "tz-dg-salto" }, capaS);
        var txt = "→ " + nombreCerebro(q.n.c) + " · " + clasePorSalto(a, M.idx), w = txt.length * 6.3 + 18;
        // Rótulos que se pisarían bajan hasta tener lugar.
        var choca = function () { return puestos.some(function (q) { return Math.abs(q.x - cv.mx) < (q.w + w) / 2 + 4 && Math.abs(q.y - cv.my) < 24; }); };
        for (var vueltas = 0; vueltas < 12 && choca(); vueltas++) cv.my += 26;
        puestos.push({ x: cv.mx, y: cv.my, w: w });
        var gr = el("g", { "class": "tz-dg-rot" }, rotulos);
        el("rect", { x: cv.mx - w / 2, y: cv.my - 11, width: w, height: 22, rx: 11, fill: "rgba(18,22,32,.95)", stroke: "#F5B94A", "stroke-width": 1.2 }, gr);
        var tr = el("text", { x: cv.mx, y: cv.my + 4, "text-anchor": "middle" }, gr); tr.textContent = txt;
        DG.aristas.push({ a: a, el: pa });
      } else {
        var pi = el("path", { d: cv.d, fill: "none", stroke: "#7D8699", "stroke-width": 1.2, opacity: 0.75, "marker-end": "url(#tz-fl)", "class": "tz-dg-flujo" + (a.por ? " tz-dg-via" : "") }, capaA);
        var ti = el("title", {}, pi); ti.textContent = a.porCapa ? L("Through " + a.por.length + " hidden " + (a.por.length === 1 ? "method" : "methods") + ": ", "Pasa por " + a.por.length + (a.por.length === 1 ? " método oculto" : " métodos ocultos") + ": ") + a.por.join(", ") : a.por ? L("through ", "vía ") + a.por.join(", ") : a.verbo + (a.ev ? " · " + a.ev : "");
        DG.aristas.push({ a: a, el: pi });
      }
    });
    // Piezas: fondo oscuro, borde y tipo del color del cerebro, nombre claro; el origen con borde grueso y brillo.
    var capaN = el("g", {}, raiz), mc = marcasDiagrama(TZ.r, r);
    DG.cajasN = {}; DG.pzs = []; DG.usos = {};
    // Quién usa cada pieza de una insignia o de una tira: al pasar sobre ella se iluminan todos.
    var usa = function (clave, id) { var l = DG.usos[clave] = DG.usos[clave] || []; if (l.indexOf(id) < 0) l.push(id); };
    var pieza = function (g, clave, titulo) { var e = el("g", { "class": "tz-dg-pz", "data-pz": clave }, g); el("title", {}, e).textContent = titulo; DG.pzs.push({ clave: clave, el: e }); return e; };
    Object.keys(M.pos).forEach(function (id) {
      var p = M.pos[id], x = p.n, cc = MULTI ? colorC(x.c) : colorC(0), origen = x.lado === "origen";
      var g = el("g", { "class": "tz-dg-n" + (origen ? " origen" : ""), "data-id": id, transform: "translate(" + p.x + "," + p.y + ")", tabindex: "0", role: "button", "aria-label": tipoTxt(x) + ": " + x.nombre }, capaN);
      var ch = mc.chips[id];
      var tt = el("title", {}, g); tt.textContent = x.nombre + (x.ev ? "\n" + x.ev : "") + (x._cc ? "\n" + L("Layer: ", "Capa: ") + capaTxt(x._cc.capa) : "") + (origen ? "" : "\n" + profTxt(x)) + (ch ? "\n" + L("Also calls (cross-cutting, hidden): ", "También llama (transversales, ocultas): ") + ch.join(", ") : "");
      if (origen) el("rect", { x: -2, y: -2, width: p.w + 4, height: p.h + 4, rx: 11, fill: "none", stroke: cc, "stroke-width": 4, opacity: 0.8, filter: "url(#tz-neon)" }, g);
      el("rect", { width: p.w, height: p.h, rx: 9, fill: "#121621", stroke: cc, "stroke-width": origen ? 2.6 : 1.1, "class": "tz-dg-caja" }, g);
      var t1 = el("text", { x: 11, y: 17, fill: cc, "class": "tz-dg-tipo" }, g); t1.textContent = cortar(tipoTxt(x).toUpperCase(), 30);
      var t2 = el("text", { x: 11, y: 35, "class": "tz-dg-nom" }, g); t2.textContent = cortar(nombreCorto(x), 29);
      if (ch) { var t3 = el("text", { x: p.w - 9, y: 17, "text-anchor": "end", "class": "tz-dg-chip" }, g); t3.textContent = "+" + ch.length; }
      // La profundidad, como dato de la pieza (dec. 281): ↓ bajando desde el origen, ↑ subiendo.
      if (!origen && x.profundidad !== undefined) { var t4 = el("text", { x: p.w - 9, y: 35, "text-anchor": "end", "class": "tz-dg-prof" }, g); t4.textContent = (x.lado === "arriba" ? "↑" : "↓") + x.profundidad; }
      Object.keys(salidas[id] || {}).forEach(function (k) { var xy = k.split(","); el("circle", { cx: xy[0], cy: xy[1], r: 3.2, fill: cc, stroke: "#121621", "stroke-width": 1, "class": "tz-dg-sale" }, g); });
      // La tira de envoltura del endpoint: los chips en orden (global → grupo → clase → ruta), sin flechas.
      var tr = x._tira;
      if (tr) {
        var chipT = function (c, colorT, clave, titulo) {
          var e = clave ? pieza(g, clave, titulo) : el("g", { "class": "tz-dg-mas" }, g), y = 45 + c.fila * DG_TIRA_FILA;
          if (!clave) el("title", {}, e).textContent = titulo;
          el("rect", { x: 10 + c.x, y: y, width: c.ancho, height: 14, rx: 7, fill: "#0E121B", stroke: colorT, "stroke-width": 1, "class": "tz-dg-pz-fondo" }, e);
          var t = el("text", { x: 10 + c.x + c.ancho / 2, y: y + 10.2, "text-anchor": "middle", fill: colorT, "class": "tz-dg-tira" }, e); t.textContent = c.txt;
        };
        tr.chips.forEach(function (c) {
          usa(c.clave, id);
          chipT(c, rolColor(c.w.rol), c.clave, L("Wrapping " + c.n + " of " + tr.total + ": ", "Envoltura " + c.n + " de " + tr.total + ": ") + c.w.nombre + " · " + rolTxt(c.w.rol) + " · " + alcanceTxt(c.w.alcance) + "\n" + c.w.evidencia);
        });
        if (tr.mas) tr.mas.fuera.forEach(function (w) { usa(claveEnv(w, id), id); });
        if (tr.mas) chipT(tr.mas, "#9AA4B8", null, L("Also wraps it, in this order: ", "También lo envuelven, en este orden: ") + tr.mas.fuera.map(function (w) { return w.nombre + " (" + rolTxt(w.rol) + ")"; }).join(" → ") + L(". Its card lists the whole chain.", ". Su ficha lista la cadena entera."));
      }
      // Insignias: lo que llama solo si algo falla (o una pieza clasificada que la vista oculta), sobre el borde de
      // arriba, a la derecha; hasta dos, y el resto en «+N».
      var ins = mc.insignias[id] || [], xr = p.w - 8;
      ins.slice(0, ins.length > 2 ? 1 : 2).forEach(function (b) {
        usa(b.clave, id);
        var txt = (b.falla ? "⚠ " : "◆ ") + cortar(cortoSim(b.nombre), 12), w = anchoChip(txt) + 2, colorB = b.falla ? "#F5B94A" : rolColor(b.rol);
        var e = pieza(g, b.clave, tituloInsignia(b) + (b.ev ? "\n" + b.ev : ""));
        e.setAttribute("class", "tz-dg-pz tz-dg-ins");
        el("rect", { x: xr - w, y: -8, width: w, height: 15, rx: 7.5, fill: "#121621", stroke: colorB, "stroke-width": 1.1, "class": "tz-dg-pz-fondo" }, e);
        var t = el("text", { x: xr - w / 2, y: 3.2, "text-anchor": "middle", fill: colorB, "class": "tz-dg-tira" }, e); t.textContent = txt;
        xr -= w + 4;
      });
      if (ins.length > 2) {
        var resto = ins.slice(1), tm = "⚠ +" + resto.length, wm = anchoChip(tm), em = el("g", { "class": "tz-dg-mas" }, g);
        resto.forEach(function (b) { usa(b.clave, id); });
        el("title", {}, em).textContent = resto.map(tituloInsignia).join("\n") + L("\nIts card lists them all.", "\nSu ficha las lista todas.");
        el("rect", { x: xr - wm, y: -8, width: wm, height: 15, rx: 7.5, fill: "#121621", stroke: "#F5B94A", "stroke-width": 1.1 }, em);
        el("text", { x: xr - wm / 2, y: 3.2, "text-anchor": "middle", fill: "#F5B94A", "class": "tz-dg-tira" }, em).textContent = tm;
      }
      DG.cajasN[id] = g;
    });
    var guia = DG.host.querySelector(".tz-dg-guia");
    guia.innerHTML = '<span><i class="tz-l-int"></i>' + L("call inside a brain", "llamada dentro de un cerebro") + "</span>" +
      (r.aristas.some(function (a) { return a.por && !a.porCapa; }) ? '<span><i class="tz-l-via"></i>' + L("through a shared executor (hidden)", "vía un ejecutor compartido (oculto)") + "</span>" : "") +
      (r.aristas.some(function (a) { return a.porCapa; }) ? '<span><i class="tz-l-via"></i>' + L("through hidden layers (hover it to see which methods)", "pasa por capas ocultas (pasá el mouse para ver qué métodos)") + "</span>" : "") +
      '<span><i class="tz-l-oro"></i>' + L("jump between brains", "salto entre cerebros") + "</span>" +
      (Object.keys(mc.insignias).length ? '<span><b class="tz-l-ins">⚠</b>' + L("only if something fails (no arrow): hover it to see who else uses it", "solo si algo falla (sin flecha): pasá el mouse para ver quién más la usa") + "</span>" : "") +
      (Object.keys(M.pos).some(function (id) { return M.pos[id].n._tira; }) ? '<span><i class="tz-l-tira"></i>' + L("endpoint wrapping, in order (middleware, guards, validation…), no arrows", "envoltura del endpoint, en orden (middleware, guardas, validación…), sin flechas") + "</span>" : "") + "<span>" + L("Drag to move · scroll to zoom · click a piece for its card", "Arrastrá para mover · rueda para acercar · clic en una pieza para su ficha") + "</span>";
    DG.host.querySelector('[data-dg="ajustar"]').textContent = L("Fit", "Ajustar");
    DG.host.querySelector('[data-dg="menos"]').setAttribute("aria-label", L("Zoom out", "Alejar"));
    DG.host.querySelector('[data-dg="mas"]').setAttribute("aria-label", L("Zoom in", "Acercar"));
    DG.svg.setAttribute("aria-label", L("Traceability diagram: Tab goes through the pieces, Enter opens the card", "Diagrama de trazabilidad: Tab recorre las piezas, Enter abre la ficha"));
    var bt = DG.host.querySelector('[data-dg="transv"]');
    bt.hidden = !DG.verTodo && !r.nTransv;
    // Sin piezas para ocultar, el botón no aparece (el CSS de .ov le gana al atributo hidden).
    bt.style.display = bt.hidden ? "none" : "";
    // Filtro por capa (dec. 282): cada capa de arquitectura de los métodos se prende o se apaga; el inicio
    // (funcionalidad, endpoint, pantalla) y el final (tablas, externos, colas, endpoints que llama) siempre se ven, y
    // las flechas pasan por lo que se apagó. Sin métodos en la cadena no hay capas que filtrar, y se dice.
    var nv = DG.host.querySelector(".tz-dg-niveles"), apagadas = (DG.capas || []).filter(function (x) { return DG.capaOff[x.c]; });
    nv.style.display = "";
    nv.innerHTML = '<span class="tz-dg-niv-t">' + L("Layers", "Capas") + "</span>" +
      ((DG.capas || []).length ? (DG.capas || []).map(function (x) {
        var on = !DG.capaOff[x.c], n = x.cuantos + " " + L(x.cuantos === 1 ? "method" : "methods", x.cuantos === 1 ? "método" : "métodos");
        return '<button type="button" class="tz-dg-niv' + (on ? " on" : "") + (x.c === "sin_capa" ? " sin" : "") + '" data-dg="capa" data-c="' + x.c + '" aria-pressed="' + on + '" title="' + esc(capaTxt(x.c) + " (" + capaQue(x.c) + "): " + n + ". " + (on ? L("Click to hide them: the arrows pass through.", "Clic para ocultarlos: las flechas pasan igual.") : L("Hidden: the arrows that go through them say which ones. Click to show them.", "Ocultos: las flechas que pasan por ellos dicen cuáles. Clic para mostrarlos."))) + '">' + esc(capaTxt(x.c)) + " <small>" + x.cuantos + "</small></button>";
      }).join("") : '<span class="tz-dg-niv-v">' + esc(L("no methods in this chain: nothing to filter by layer", "sin métodos en esta cadena: no hay capas para filtrar")) + "</span>") +
      (apagadas.length ? '<button type="button" class="tz-dg-niv todos" data-dg="capa" data-c="todas" title="' + esc(L("Show every layer again", "Volver a mostrar todas las capas")) + '">' + L("Show all", "Ver todas") + "</button>" : "");
    bt.textContent = DG.verTodo ? L("Hide cross-cutting", "Ocultar transversales") : L("Show cross-cutting (" + r.nTransv + ")", "Mostrar transversales (" + r.nTransv + ")");
    bt.title = L("Pieces many others call and the index didn't classify (a shared executor, a helper): hidden so the main path reads better. Error handling and wrapping go as badges and strips.", "Piezas que llaman muchas otras y que el índice no clasificó (un ejecutor compartido, una utilidad): se ocultan para que el camino principal se lea mejor. El manejo de errores y la envoltura van como insignias y tiras.");
    marcarDiagrama();
  }
  /** Marca en el diagrama la pieza de la ficha y sus aristas. */
  /**
   * La trazabilidad completa de una pieza dentro del diagrama: todo lo que llega a ella (hasta la funcionalidad, el
   * endpoint o la pantalla) y todo lo que sale de ella (hasta las tablas). Devuelve las piezas y las flechas de esos
   * caminos (clave desde + NUL + hasta).
   */
  function caminoDiagrama(id, aristas) {
    var sale = {}, entra = {}, nodos = {}, flechas = {};
    aristas.forEach(function (a) { (sale[a.desde] = sale[a.desde] || []).push(a); (entra[a.hasta] = entra[a.hasta] || []).push(a); });
    nodos[id] = true;
    // Entre métodos, solo por los caminos reales de la pieza (sus pilas en los recorridos): un ejecutor compartido no
    // enciende a todos sus llamadores ni todo lo que corre para otros (dec. 259). Como la trazabilidad del core.
    var esM = function (x) { return x.indexOf("m:") === 0; }, sel = {};
    sel[id] = true;
    var camino = esM(id) ? enCaminosDe(IX.recs, sel) : null;
    var correr = function (abajo) {
      var cola = [id], visto = {}, libre = {};
      visto[id] = true;
      for (var i = 0; i < cola.length; i++) {
        var x = cola[i];
        ((abajo ? sale : entra)[x] || []).forEach(function (a) {
          var y = abajo ? a.hasta : a.desde;
          // Pasando por un endpoint o una pantalla (otro recorrido, otro cerebro), ya no se restringe.
          if (camino && !libre[x] && esM(x) && esM(y) && !camino[y]) return;
          if (camino && (libre[x] || !esM(x)) && !libre[y]) { libre[y] = true; if (visto[y]) cola.push(y); }
          flechas[a.desde + "\u0000" + a.hasta] = true;
          nodos[y] = true;
          if (!visto[y]) { visto[y] = true; cola.push(y); }
        });
      }
    };
    correr(true); correr(false);
    return { nodos: nodos, flechas: flechas };
  }
  /**
   * Marca en el diagrama la pieza elegida (o la que está bajo el cursor) con toda su trazabilidad: sus flechas, en
   * blanco, y sus piezas, a pleno; el resto baja de opacidad. Al pasar sobre una pieza manda ella; al salir, la elegida.
   */
  function marcarDiagrama(hov) {
    if (!DG || !DG.cajasN || !TZ) return;
    var f = hov || TZ.ficha, c = f && DG.cajasN[f] ? caminoDiagrama(f, (DG.aristas || []).map(function (x) { return x.a; })) : null;
    // Una pieza de una insignia o de una tira (lo que llama si falla, una envoltura): se iluminan todas las cajas que la
    // usan, y sus insignias o chips.
    if (!c && f && DG.usos && DG.usos[f]) { c = { nodos: {}, flechas: {} }; DG.usos[f].forEach(function (id) { c.nodos[id] = true; }); }
    (DG.pzs || []).forEach(function (x) { x.el.classList.toggle("foco", x.clave === f); });
    Object.keys(DG.cajasN).forEach(function (id) {
      DG.cajasN[id].classList.toggle("elegida", id === TZ.ficha);
      DG.cajasN[id].classList.toggle("apagada", !!c && !c.nodos[id]);
    });
    (DG.aristas || []).forEach(function (x) { x.el.classList.toggle("foco", !!c && !!c.flechas[x.a.desde + "\u0000" + x.a.hasta]); });
    DG.svg.classList.toggle("tz-hov", !!c);
  }
  function verDiagrama(on) {
    var host = hostDiagrama();
    host.hidden = !on;
    if (on) { armarDiagrama(); requestAnimationFrame(function () { centrarEn(TZ.id, true); }); }
  }
  /** Una pieza elegida (en el diagrama, el mapa o la lista): su ficha en el panel. */
  function elegirEnTraza(id) {
    if (!TZ) return;
    // Una tabla elegida justo después de un método que la toca abre filtrada por ese método (su ficha muestra solo lo
    // suyo); elegir otra pieza quita el filtro.
    var prev = TZ.ficha;
    if (RED.tipo[id] === "tabla") {
      if (!(TZ.filtro && TZ.filtro.tabla === id)) TZ.filtro = prev && RED.tipo[prev] === "metodo" && tablasDeMetodo(prev).por[id] ? { tabla: id, metodo: prev } : null;
    } else TZ.filtro = null;
    TZ.ficha = id; TZ.codigo = null;
    var n3 = en3(id);
    if (n3) TZ.hov = n3;
    marcarDiagrama();
    ui();
    var d = $("m3-detalle");
    if (d && d.scrollTo) d.scrollTo(0, 0);
  }

  // ---------- Ficha del nodo ----------
  // La ficha es una sola, con o sin trazabilidad puesta: sin traza lee de una cadena vacía (y guarda acá el código
  // abierto), así cada sección dice qué le falta en vez de romperse.
  var SIN_TRAZA = { id: null, idx: {}, r: { nodos: [], aristas: [], huecos: [] }, ficha: null, filtro: null, codigo: null };
  var tz = function () { return TZ || SIN_TRAZA; };
  var IX = null;
  /** Índices de la página para la ficha, armados una vez. */
  function indices() {
    if (IX) return IX;
    IX = { recs: [], fid: {}, sinAs: {}, pant: {}, llegan: {}, feat: {}, paso: {}, sims: {}, llamanA: {}, llamaDe: {}, simsArch: {}, svcInfra: {} };
    ((D.fidelidad && D.fidelidad.archivos) || []).forEach(function (x) { IX.fid[x.a] = x; });
    (D.sinAsociar || []).forEach(function (x) { IX.sinAs[x.a] = x; });
    (D.pantallas || []).forEach(function (p) {
      IX.pant[p.id] = p;
      (p.sale || []).forEach(function (s) { (IX.llegan[s.a] = IX.llegan[s.a] || []).push({ desde: p.id, ruta: p.ruta, tipo: s.tipo, ev: s.evidencia }); });
    });
    (D.funcionalidades || []).forEach(function (f) { IX.feat[f.id] = f; });
    // Cada paso de un recorrido, con lo que toca y lo que llama debajo: la misma regla de ids que redDeFlujo.
    var pref = function (id) { if (!MULTI) return ""; var i = id.indexOf("/"); return i > 0 ? id.slice(0, i + 1) : ""; };
    var recorrer = function (duenio, pasos) {
      // Cada recorrido entero, con el id de cada paso: el diagrama lo usa para unir a cada llamador con lo que un
      // ejecutor compartido llamó para él.
      if (pasos && pasos.length) IX.recs.push({ duenio: duenio, pasos: pasos, mids: pasos.map(function (p) { return "m:" + pref(duenio) + p.evidencia.split("#")[0] + "#" + p.simbolo; }) });
      (pasos || []).forEach(function (p, i) {
        var mid = "m:" + pref(duenio) + p.evidencia.split("#")[0] + "#" + p.simbolo;
        if (IX.paso[mid]) return;
        var debajo = [];
        for (var j = i + 1; j < pasos.length && pasos[j].nivel > p.nivel; j++) debajo.push(pasos[j]);
        IX.paso[mid] = { p: p, duenio: duenio, debajo: debajo };
      });
    };
    (D.funcionalidades || []).forEach(function (f) {
      (f.recorridos || []).forEach(function (r) { recorrer(r.endpoint, r.pasos); });
      (f.pantallas || []).forEach(function (p) { if (p.recorrido) recorrer(p.id, p.recorrido.pasos); });
    });
    var cz = D.cruzado || {};
    Object.keys(cz.pantallas || {}).forEach(function (id) { recorrer(id, cz.pantallas[id].pasos); });
    Object.keys(cz.backs || {}).forEach(function (id) { recorrer(id, cz.backs[id].pasos); });
    // Índice de código: símbolos de cada archivo y quién llama a quién.
    if (D.codigo) {
      var S0 = [];
      D.codigo.archivos.forEach(function (a) { IX.simsArch[a[0]] = []; a[1].forEach(function (s) { var y = { n: s[0], t: s[1], l: s[2], a: a[0], i: S0.length }; S0.push(y); IX.simsArch[a[0]].push(y); }); });
      IX.sims = S0;
      D.codigo.llaman.concat(D.codigo.usan).forEach(function (r) { (IX.llamanA[r[0]] = IX.llamanA[r[0]] || []).push({ o: r[1], l: r[2] }); (IX.llamaDe[r[1]] = IX.llamaDe[r[1]] || []).push({ o: r[0], l: r[2] }); });
    }
    return IX;
  }
  var prefC = function (c) { return MULTI && CEREBROS[c] ? CEREBROS[c].nombre + "/" : ""; };
  // Piezas que no viven en un archivo propio: su fidelidad no se mide por archivo.
  var SIN_ARCHIVO = { tabla: 1, queue: 1, feat: 1, svc: 1, ext: 1, db: 1 };
  /** El archivo (id del grafo) donde vive una pieza, si se sabe. */
  function archivoDePieza(x) {
    if (x.tipo === "archivo" || x.tipo === "test") return x.id;
    if (SIN_ARCHIVO[x.tipo]) return null;
    if (x.tipo === "metodo") { var m = RED.metodo[x.id]; if (m && m.archivo) return m.archivo; }
    var n = porId[x.id], ev = x.ev || (n && n.at && (n.at.evidencia || n.at.archivo)) || "";
    if (n && n.t === "componente" && n.at && n.at.archivo) ev = n.at.archivo;
    if (x.tipo === "pantalla" && IX.pant[x.id] && IX.pant[x.id].componentes && IX.pant[x.id].componentes[0]) ev = IX.pant[x.id].componentes[0];
    if (!ev) return null;
    var a = String(ev).split("#")[0];
    if (a.indexOf(prefC(x.c)) !== 0 || !prefC(x.c)) a = prefC(x.c) + a;
    return porId[a] || IX.fid[a] || IX.simsArch[a] ? a : null;
  }
  function evDePieza(x) {
    var n = porId[x.id];
    if (x.tipo === "pantalla" && IX.pant[x.id] && IX.pant[x.id].evidencia) return IX.pant[x.id].evidencia;
    if (x.tipo === "archivo" || x.tipo === "test") return x.id.slice(prefC(x.c).length);
    if (x.tipo === "feat") return n && n.p ? n.p : null;
    if (x.ev) return x.ev;
    if (n && n.at && n.at.evidencia) return n.at.evidencia;
    var e = null;
    tz().r.aristas.forEach(function (a) { if (!e && a.ev && (a.hasta === x.id || a.desde === x.id)) e = a.ev; });
    return e;
  }
  var fx = function (et, html, ancho) { return '<div class="tz-fx' + (ancho ? " tz-fx-ancho" : "") + '"><span class="tz-fx-et">' + esc(et) + '</span><div class="tz-fx-v">' + html + "</div></div>"; };
  /** Un bloque plegado con su cifra a la vista en el título. */
  var plegado = function (titulo, html) { return '<details class="tz-pl"><summary>' + esc(titulo) + "</summary>" + html + "</details>"; };
  var falta = function (txt) { return '<span class="tz-falta">' + esc(txt) + "</span>"; };
  var codigo = function (t) { return "<code>" + esc(t) + "</code>"; };
  var chipN = function (id, txt) { return '<button type="button" class="chip tz-ir" data-tz-ir="' + esc(id) + '" title="' + esc(txt) + '">' + esc(txt) + "</button>"; };
  /** Un chip que se puede elegir: en la traza, si la pieza está en la cadena; en el mapa, si tiene su punto. */
  var chipPieza = function (id, txt, titulo) {
    var t = ' title="' + esc(titulo || txt) + '"';
    if (TZ) return TZ.idx[id] ? chipN(id, txt) : '<span class="chip"' + t + ">" + esc(txt) + "</span>";
    return by[id] ? '<button type="button" class="chip tz-ir" data-pick="' + esc(id) + '"' + t + ">" + esc(txt) + "</button>" : '<span class="chip"' + t + ">" + esc(txt) + "</span>";
  };
  /** Un chip de una pieza que puede no estar en la cadena (lo que llama si falla, una envoltura): en la traza abre su ficha. */
  var chipPz = function (id, txt, titulo) {
    var t = titulo ? ' title="' + esc(titulo) + '"' : "";
    if (TZ ? TZ.idx[id] || fichaPieza(id) : by[id]) return TZ ? '<button type="button" class="chip tz-ir" data-tz-ir="' + esc(id) + '"' + t + ">" + esc(txt) + "</button>" : chipPieza(id, txt, titulo);
    return '<span class="chip"' + (titulo || !TZ ? ' title="' + esc((titulo ? titulo + "\n" : "") + (TZ ? "" : L("Its card opens inside a traceability (Show full traceability).", "Su ficha se abre dentro de una trazabilidad (Mostrar trazabilidad completa)."))) + '"' : "") + ">" + esc(txt) + "</span>";
  };
  var rolChip = function (r) { return '<span class="chip tz-rol" style="color:' + rolColor(r) + ";border-color:" + rolColor(r) + '">' + esc(rolTxt(r)) + "</span>"; };
  /** La evidencia como enlace compacto (archivo y línea) que abre el código. */
  var verEv = function (ev) { if (!ev) return ""; var a = String(ev).replace(/^[^:]+:/, ""), corto = a.slice(a.lastIndexOf("/") + 1); return ' <button type="button" class="tz-evb" data-acc="tz-codigo-ev" data-ev="' + esc(ev) + '" title="' + esc(L("See code: ", "Ver código: ") + a) + '">' + esc(corto) + "</button>"; };
  var nombreDeId = function (id) { var x = tz().idx[id]; if (x) return nombreCorto(x); var n = porId[id]; if (n) return n.n; var w = envolturas()[id]; return w ? w.nombre : RED.nombre[id] || (RED.fallaDe && RED.fallaDe[id] ? RED.fallaDe[id].nombre : id); };
  /** Lista corta de ids como chips (los que están en la cadena se pueden elegir). */
  function listaIds(ids, tope) {
    // Todas (sin tope, como el resto de la ficha). Dos piezas con el mismo nombre (una funcionalidad en dos cerebros)
    // llevan el cerebro al lado.
    var nombres = ids.map(nombreDeId);
    var xs = ids.map(function (id, i) {
      var c = tz().idx[id] ? tz().idx[id].c : porId[id] ? porId[id].c : null, t = nombres[i] + (MULTI && c !== null && c !== undefined && nombres.indexOf(nombres[i]) !== nombres.lastIndexOf(nombres[i]) ? " · " + nombreCerebro(c) : "");
      return chipPieza(id, t);
    }).join("");
    return xs;
  }
  /** Funcionalidades a las que pertenece: las del archivo (Fidelidad) o las que la implementan o usan (dependencias). */
  function featsDe(x, arch) {
    var fs = [];
    if (x.tipo === "feat") return [x.id];
    if (arch && IX.fid[arch]) fs = IX.fid[arch].f.slice();
    (D.dependencias || []).forEach(function (d) { if (d[1] === x.id && porId[d[0]] && porId[d[0]].t === "feat" && fs.indexOf(d[0]) < 0) fs.push(d[0]); });
    return fs;
  }
  function verificadoTxt(x) {
    var n = porId[x.id];
    if (x.tipo === "envoltura") return L("Verified: read from the code by the parser (how the framework registers it), or declared by an extractor.", "Verificado: lo leyó el parser del código (cómo lo registra el framework), o lo declaró un extractor.");
    if (x.tipo === "metodo" && x.lado === "fuera") return L("Verified: read from the code by the parser (the error path or the wrapping of the pieces that use it).", "Verificado: lo leyó el parser del código (el camino de error o la envoltura de las piezas que lo usan).");
    if (x.tipo === "metodo") return L("Verified: read from the code by the parser (walk of its endpoint or screen).", "Verificado: lo leyó el parser del código (recorrido de su endpoint o pantalla).");
    if (!n) return L("Verified: found by the parser in a walk (the table has no page in the brain).", "Verificado: lo encontró el parser en un recorrido (la tabla no tiene página en el brain).");
    var base = n.o === "curado" ? L("Verified: curated page in the brain", "Verificado: página curada en el brain") : n.o === "parser" ? L("Verified: read from the code by the parser", "Verificado: lo leyó el parser del código") : n.o === "perfil" ? L("Joined by a rule of the project profile (profiles/<repo>.yaml): the parser read the code, the rule said what it is", "Lo unió una regla del perfil del proyecto (profiles/<repo>.yaml): el parser leyó el código y la regla dijo qué es") : n.o === "extractor" ? L("Declared by a project extractor (the cited line was checked, the parser did not read it)", "Lo declaró un extractor del proyecto (se comprobó la línea citada; el parser no lo leyó)") : n.o === "texto" ? L("Read with text patterns (no syntax tree for this language)", "Leído con patrones de texto (sin árbol sintáctico para este lenguaje)") : L("Inferred (", "Inferido (") + esc(n.o || "?") + ")";
    var infer = (D.edges || []).filter(function (e) { return (e.s === x.id || e.h === x.id) && e.o === "inferido"; }).length;
    return base + (infer ? L(" · " + num(infer) + " of its relations are inferred", " · " + num(infer) + " de sus relaciones son inferidas") : "") + ".";
  }
  function fidelidadHtml(arch, x) {
    if (x.tipo === "feat") {
      var fs = ((D.fidelidad && D.fidelidad.archivos) || []).filter(function (y) { return y.f.indexOf(x.id) >= 0; });
      if (!fs.length) return falta(L("None of its files has a fidelity measurement.", "Ninguno de sus archivos tiene medición de fidelidad."));
      var prom = Math.floor(fs.reduce(function (s0, y) { return s0 + y.p; }, 0) / fs.length), con = fs.filter(function (y) { return y.t.length; }).length;
      return L("average ", "promedio ") + "<b>" + prom + "/100</b> " + L("in " + fs.length + pl(fs.length, " file", " files") + " · " + con + " with gaps", "en " + fs.length + (fs.length === 1 ? " archivo" : " archivos") + " · " + con + " con faltas");
    }
    if (SIN_ARCHIVO[x.tipo]) return falta(L("Fidelity is measured per file, and this piece has no file of its own.", "La fidelidad se mide por archivo, y esta pieza no tiene uno propio."));
    var f = arch && IX.fid[arch];
    if (!f) return falta(arch ? L("This file has no fidelity measurement.", "Este archivo no tiene medición de fidelidad.") : L("Its file isn't known, so there is no fidelity measurement.", "No se sabe su archivo: no hay medición de fidelidad."));
    // Los mismos tramos y colores que la vista Fidelidad: un 85 es verde en las dos.
    var tono = function (p) { return p < 40 ? "var(--mal)" : p < 80 ? "var(--atencion)" : "var(--bien)"; };
    return '<span class="chip" style="color:' + tono(f.p) + ";border-color:" + tono(f.p) + '" title="' + esc(L("Coverage: how much of the file was read and linked", "Cobertura: cuánto del archivo se leyó y quedó unido")) + '">' + f.p + "/100</span>" +
      (f.cf != null ? ' <span class="chip" style="color:' + tono(f.cf) + ";border-color:" + tono(f.cf) + '" title="' + esc(L("Confidence: how sure what is linked is, by origin", "Confianza: qué tan seguro es lo unido, por origen") + (f.o ? " — " + Object.keys(f.o).map(function (k) { return f.o[k] + " " + k; }).join(", ") : "")) + '">' + L("confidence ", "confianza ") + f.cf + "</span>" : "") +
      (f.t.length ? plegado(L(f.t.length + pl(f.t.length, " gap", " gaps"), f.t.length + (f.t.length === 1 ? " falta" : " faltas")), '<ul class="tz-ul">' + f.t.map(function (t) { return "<li>" + esc(t[2]) + (t[4] && t[4].length ? " <small>L" + t[4].join(", L") + "</small>" : "") + "</li>"; }).join("") + "</ul>") : ' <span class="tz-ok">' + L("nothing missing", "no le falta nada") + "</span>");
  }
  /** Lo que cambiaría: funcionalidades alcanzadas por impacto() sobre las dependencias del grafo. */
  function afectadasHtml(x) {
    var deps = D.dependencias || [], tiene = function (id) { return deps.some(function (d) { return d[0] === id || d[1] === id; }); };
    if (typeof impacto !== "function") return falta(L("Impact isn't available on this page.", "El impacto no está disponible en esta página."));
    // Un paso o un archivo no están en las dependencias: cuenta lo que alcanza su endpoint o pantalla dueños.
    var ids = [x.id], por = [];
    if (!tiene(x.id)) {
      var ms = x.tipo === "metodo" ? [x.id] : RED.porArchivo[x.id] || [];
      ids = [];
      var sumar = function (id) { if (tiene(id) && ids.indexOf(id) < 0) ids.push(id); };
      // Los dueños de un paso: todos los endpoints o pantallas cuyo recorrido pasa por él (un método compartido tiene muchos).
      var duenios = function (m) { var ps = IX.paso[m]; if (ps) sumar(ps.duenio); IX.recs.forEach(function (w) { if (w.mids.indexOf(m) >= 0) sumar(w.duenio); }); };
      ms.forEach(duenios);
      // Lo que envuelve (una envoltura o su código) y quienes la usan si algo les falla también cambian con ella.
      var w = envolturas()[x.id], fd = RED.fallaDe && RED.fallaDe[x.id];
      if (w) w.endpoints.forEach(sumar);
      ((RED.envuelvePor && RED.envuelvePor[x.id]) || []).forEach(function (y) { y.endpoints.forEach(sumar); });
      if (fd) fd.desde.forEach(function (u) { duenios(u.id); });
      por = ids;
    }
    if (!ids.length) return falta(L("The graph has no dependencies recorded for this piece.", "El grafo no registra dependencias de esta pieza."));
    var fs = [];
    ids.forEach(function (id) { if (porId[id] && porId[id].t === "feat" && id !== x.id) fs.push(id); impacto(deps, id).forEach(function (nv) { nv.forEach(function (y) { if (porId[y.id] && porId[y.id].t === "feat" && fs.indexOf(y.id) < 0) fs.push(y.id); }); }); });
    var via = por.length ? "<br><small>" + L("through ", "por ") + por.map(function (id) { return esc(nombreDeId(id)); }).join(", ") + "</small>" : "";
    return (fs.length ? "<b>" + fs.length + "</b> " + L(pl(fs.length, "feature", "features"), fs.length === 1 ? "funcionalidad" : "funcionalidades") + " · " + (fs.length > 6 ? plegado(L("see them", "verlas"), listaIds(fs, 60)) : listaIds(fs, 6)) + ' <a href="#/impacto/' + encodeURIComponent(ids[0]) + '">' + L("See impact", "Ver impacto") + "</a>"
      : L("No feature depends on it.", "Ninguna funcionalidad depende de ella.")) + via;
  }
  function entraSale(id, verbos, lado) {
    var l = (lado === "entra" ? RED.entra[id] : RED.sale[id]) || [];
    return l.filter(function (a) { return !verbos || verbos[a.v]; }).map(function (a) { return lado === "entra" ? a.a : a.b; }).filter(function (v, i, xs) { return xs.indexOf(v) === i; });
  }
  function seccionPantalla(x) {
    var p = IX.pant[x.id], out = "";
    if (!p) return fx(L("Screen", "Pantalla"), falta(L("The graph has no screen attributes for it.", "El grafo no tiene atributos de pantalla para ella.")));
    out += fx(L("Route", "Ruta"), codigo(p.ruta || "?"));
    out += fx(L("Component", "Componente"), (p.componentes || []).length ? p.componentes.map(function (c) { return codigo(c.slice(c.lastIndexOf("#") + 1)); }).join(" ") : falta(L("not detected", "no se detectó")));
    out += fx(L("Wrapped by", "Envolturas"), (p.envuelta || []).length ? p.envuelta.map(function (e) { var nm = e.componente.slice(e.componente.lastIndexOf("#") + 1); return codigo(nm) + (e.sale && e.sale.length ? " <small>" + e.sale.map(function (s) { return (s.tipo === "redirige" ? L("redirects to ", "redirige a ") : "→ ") + esc(s.ruta); }).join(", ") + "</small>" : ""); }).join("<br>") : L("none (layouts or guards)", "ninguna (layouts ni guardas)"));
    out += fx(L("Navigates to", "Navega a"), (p.sale || []).length ? p.sale.map(function (s) { return '<span class="chip">' + esc(s.ruta) + "</span>"; }).join("") : L("nothing detected", "nada detectado"));
    var lleg = IX.llegan[x.id] || [];
    out += fx(L("Reached from", "Llega desde"), lleg.length ? lleg.map(function (s) { return '<span class="chip">' + esc(s.ruta || s.desde) + "</span>"; }).join("") : L("no other screen links to it", "ninguna otra pantalla enlaza a ella"));
    var cz = D.cruzado && D.cruzado.pantallas && D.cruzado.pantallas[x.id], eps = cz && cz.endpoints ? cz.endpoints.slice() : [];
    entraSale(x.id, null, "sale").forEach(function (id) { if (RED.tipo[id] === "endpoint" && eps.indexOf(id) < 0) eps.push(id); });
    tz().r.nodos.forEach(function (y) { if (y.tipo === "endpoint" && y.lado === "abajo" && eps.indexOf(y.id) < 0 && y.dist <= 4) eps.push(y.id); });
    out += fx(L("Endpoints it calls", "Endpoints que llama"), eps.length ? listaIds(eps, 10) : L("none detected", "ninguno detectado"));
    return out;
  }
  function simbolosDe(arch) { return (arch && IX.simsArch[arch]) || null; }
  function simboloDeMetodo(m, arch) {
    var ss = simbolosDe(arch);
    if (!ss) return null;
    var nm = m.simbolo, corto = nm.slice(nm.lastIndexOf(".") + 1), cl = nm.indexOf(".") > 0 ? nm.slice(0, nm.indexOf(".")) : nm;
    return ss.filter(function (s) { return s.n === nm; })[0] || ss.filter(function (s) { return s.n === corto; })[0] || ss.filter(function (s) { return s.n === cl; })[0] || null;
  }
  function quienUsa(sims) {
    var otros = {};
    sims.forEach(function (s) { (IX.llamanA[s.i] || []).forEach(function (q) { var o = IX.sims[q.o]; if (o && o.a !== s.a) otros[o.a] = (otros[o.a] || 0) + 1; }); });
    return Object.keys(otros).sort(function (a, b) { return otros[b] - otros[a]; });
  }
  function aQuienLlama(sims) {
    var otros = {};
    sims.forEach(function (s) { (IX.llamaDe[s.i] || []).forEach(function (q) { var o = IX.sims[q.o]; if (o && o.a !== s.a) otros[o.a] = (otros[o.a] || 0) + 1; }); });
    return Object.keys(otros).sort(function (a, b) { return otros[b] - otros[a]; });
  }
  var archCorto = function (a) { var s = a.slice(a.indexOf(":") + 1); return s.slice(s.lastIndexOf("/") + 1); };
  var listaArchivos = function (as, tope) { tope = tope || 10; return as.slice(0, tope).map(function (a) { return chipPieza(a, archCorto(a), a); }).join("") + (as.length > tope ? ' <span class="tz-mas">' + L("and " + (as.length - tope) + " more", "y " + (as.length - tope) + " más") + "</span>" : ""); };
  /** «Si falla» de un método: lo que llama solo cuando algo falla, con su línea. */
  function siFallaHtml(id) {
    var sf = (RED.siFalla && RED.siFalla[id]) || [];
    if (!sf.length) return L("calls nothing only when something fails (in its walk)", "no llama a nada solo cuando algo falla (en su recorrido)");
    return '<ul class="tz-ul">' + sf.map(function (f) { return "<li>" + chipPz(f.id, f.nombre, f.ev) + (f.rol ? rolChip(f.rol) : "") + verEv(f.ev) + "</li>"; }).join("") + "</ul>";
  }
  /** Lo que una pieza es fuera del flujo: quiénes la usan si algo les falla y a qué endpoints envuelve su código. */
  function fueraDelFlujoHtml(x) {
    var out = "", fd = RED.fallaDe && RED.fallaDe[x.id], wp = (RED.envuelvePor && RED.envuelvePor[x.id]) || [], rol = x.rol || (RED.metodo[x.id] || {}).rol || (fd && fd.rol) || null;
    if (rol || x.envoltura) out += fx(L("Role", "Rol"), (rol ? rolChip(rol) : "") + (x.envoltura ? rolChip(x.envoltura) + " <small>" + L("code of a wrapper", "código de una envoltura") + "</small>" : "") +
      (rol === "manejo_errores" ? " <small>" + L("half or more of its calls are on the error path, or only error handlers call it", "la mitad o más de sus llamadas están en el camino de error, o solo la llaman manejadores") + "</small>" : ""));
    if (fd) {
      var n = fd.desde.length;
      out += fx(L("Used on failure", "La usan si falla"), plegado(L("Used on failure by " + n + pl(n, " piece", " pieces"), "La usan si falla " + n + (n === 1 ? " pieza" : " piezas")),
        '<ul class="tz-ul">' + fd.desde.map(function (u) { return "<li>" + chipPz(u.id, u.nombre) + verEv(u.ev) + "</li>"; }).join("") + "</ul>"), true);
    }
    wp.forEach(function (w) {
      var k = w.endpoints.length;
      out += fx(L("Wraps", "Envuelve a"), "<b>" + esc(w.nombre) + "</b> " + rolChip(w.rol) + plegado(L("Wraps " + k + pl(k, " endpoint", " endpoints"), "Envuelve a " + k + (k === 1 ? " endpoint" : " endpoints")), listaIds(w.endpoints.slice().sort(), 60)), true);
    });
    return out;
  }
  function seccionEnvoltura(x) {
    var w = envolturas()[x.id], out = "";
    if (!w) return fx(L("Wrapper", "Envoltura"), falta(L("Not found in the wrapping of any endpoint.", "No está en la envoltura de ningún endpoint.")));
    out += fx(L("Role", "Rol"), rolChip(w.rol) + " <small>" + L("by how it's registered or the words in its name", "por cómo se registra o por las palabras de su nombre") + "</small>");
    out += fx(L("Scope", "Alcance"), esc(alcanceTxt(w.alcance)));
    out += fx(L("Its code", "Su código"), w.codigo ? chipPz(w.codigo, w.codigo.slice(w.codigo.lastIndexOf("#") + 1), L("The function that holds its code in the repo", "La función que tiene su código en el repo")) : L("a library or a function outside the repo: the index has no code of its own for it (its evidence is where it's registered)", "una librería o una función de afuera del repo: el índice no tiene código propio de ella (su evidencia es dónde se registra)"));
    var k = w.endpoints.length;
    out += fx(L("Wraps", "Envuelve a"), plegado(L("Wraps " + k + pl(k, " endpoint", " endpoints"), "Envuelve a " + k + (k === 1 ? " endpoint" : " endpoints")), listaIds(w.endpoints.slice().sort(), 60)), true);
    return out;
  }
  /** La envoltura de un endpoint, en orden (global → grupo → clase → ruta), antes de su handler. */
  function envolturaHtml(ep) {
    var ws = (RED.envuelve && RED.envuelve[ep]) || [];
    if (!ws.length) return falta(L("None recorded: either nothing runs before its handler, or the index doesn't recognize how this framework registers middleware. An extractor can declare it (envuelve); Fidelity says whether this language has a reader.", "Ninguna registrada: o no corre nada antes de su handler, o el índice no reconoce cómo registra el middleware este framework. Un extractor la puede declarar (envuelve); Fidelidad dice si este lenguaje tiene lector."));
    return '<ol class="tz-ol tz-env">' + ws.map(function (w) {
      return "<li>" + chipPz(claveEnv(w, ep), w.nombre, w.evidencia) + rolChip(w.rol) + " <small>" + esc(alcanceTxt(w.alcance).split(":")[0]) + "</small>" + verEv(w.evidencia) + "</li>";
    }).join("") + '<li class="tz-env-fin"><small>→ ' + L("its handler", "su handler") + "</small></li></ol>";
  }
  function seccionMetodo(x, arch) {
    // Una pieza que no es paso de ningún recorrido (lo que se llama si algo falla, el código de una envoltura): dice
    // por qué y qué es, sin las secciones de un paso.
    if (!RED.metodo[x.id]) {
      return fx(L("Walk", "Recorrido"), falta(L("It isn't a step of any walk: the index sees it only on the error path or as the code of a wrapper, so it doesn't draw it as part of the flow.", "No es un paso de ningún recorrido: el índice la ve solo en el camino de error o como código de una envoltura, así que no la dibuja como parte del flujo."))) + fueraDelFlujoHtml(x);
    }
    var m = RED.metodo[x.id], out = "", ps = IX.paso[x.id], s = simboloDeMetodo(m, arch);
    // Capa de arquitectura y profundidad: dos datos distintos de la pieza (dec. 280-281).
    var cm = !m.capa || m.capa === "otros" ? "sin_capa" : m.capa;
    out += fx(L("Layer and depth", "Capa y profundidad"), esc(capaTxt(cm)) + " <small>(" + esc(capaQue(cm)) + ")</small><br>" + esc(profTxt(x)));
    if (x.capa === 2) {
      var ss = simbolosDe(arch);
      out += fx(L("Exposes", "Expone"), ss ? ss.filter(function (y) { return y.t !== "constante" && y.t !== "tipo" && y.t !== "interfaz"; }).map(function (y) { return codigo(y.n) + " <small>" + esc(y.t) + "</small>"; }).join(" · ") || L("nothing besides types and constants", "nada aparte de tipos y constantes") : falta(L("Its file isn't in the code index.", "Su archivo no está en el índice de código.")));
      var usan = s ? quienUsa([s]) : [];
      out += fx(L("Who uses it", "Quién lo usa"), s ? (usan.length ? listaArchivos(usan) : L("no other file calls it", "ningún otro archivo lo llama")) : falta(L("The symbol isn't in the code index.", "El símbolo no está en el índice de código.")));
    } else {
      out += fx(L("Walk", "Recorrido"), ps ? '<ol class="tz-ol">' + [ps.p].concat(ps.debajo).map(function (p) { return '<li style="margin-left:' + Math.min(5, p.nivel - ps.p.nivel) * 12 + 'px">' + codigo(p.simbolo) + (p.capa ? " <small>" + esc(capaTxt(p.capa === "otros" ? "sin_capa" : p.capa)) + "</small>" : "") + "</li>"; }).join("") + "</ol>" : falta(L("Its walk isn't in the page.", "Su recorrido no está en la página.")));
      var ef = efectosDeMetodo(x.id), th = tablasMetodoHtml(x.id);
      out += fx(L("External effects", "Efectos externos"), ef.length ? efectosHtml(ef) : L("none detected: it calls no SDK, library or third-party API that the index recognizes", "ninguno detectado: no llama a un SDK, una librería ni una API de terceros que el índice reconozca"));
      out += fx(L("If it fails", "Si falla"), siFallaHtml(x.id));
      out += fx(L("Tables read and written", "Tablas que lee y escribe"), th || (ef.length ? L("touches no table (in its walk); what it does goes to the external systems above", "no toca tablas (en su recorrido); lo que hace va a los sistemas externos de arriba") : L("touches no table and calls no external system (in its walk). If it should, the access may be hand-built SQL or an unclassified SDK: the file's fidelity says so.", "no toca tablas ni llama a sistemas externos (en su recorrido). Si debería, el acceso puede ser SQL armado a mano o un SDK sin clasificar: lo dice la fidelidad de su archivo.")), !!th);
    }
    out += fueraDelFlujoHtml(x);
    // Dos clases de hueco: una llamada HTTP sin endpoint y una llamada interna que el parser no resolvió.
    var hs = tz().r.huecos.filter(function (h) { return h.en === x.id && (h.texto.indexOf("sin_resolver:") === 0 || h.texto.indexOf("sin_resolver_codigo:") === 0); });
    out += fx(L("Unresolved calls", "Llamadas sin resolver"), hs.length ? '<ul class="tz-ul">' + hs.map(function (h) {
      var cod = h.texto.indexOf("sin_resolver_codigo:") === 0;
      return "<li>" + codigo(h.texto.slice(cod ? 20 : 13)) + " <small>" + (cod ? L("the parser could not tell which method it calls: the flow may continue there", "el parser no supo a qué método llama: el recorrido puede seguir por ahí") : L("no endpoint serves that path, in this brain or the connected ones", "ningún endpoint atiende esa ruta, en este cerebro ni en los conectados")) + (h.ev ? " · " + esc(h.ev) : "") + "</small></li>";
    }).join("") + "</ul>" : L("none", "ninguna"));
    return out;
  }
  function seccionArchivo(x, arch) {
    var ss = simbolosDe(arch), out = "";
    out += fx(L("Calls", "Llama a"), ss ? (aQuienLlama(ss).length ? listaArchivos(aQuienLlama(ss)) : L("no other file", "ningún otro archivo")) : falta(L("The file isn't in the code index.", "El archivo no está en el índice de código.")));
    out += fx(L("Used by", "Lo usan"), ss ? (quienUsa(ss).length ? listaArchivos(quienUsa(ss)) : L("no other file", "ningún otro archivo")) : falta(L("The file isn't in the code index.", "El archivo no está en el índice de código.")));
    var pasos = (RED.porArchivo[x.id] || []).filter(function (m) { return tz().idx[m]; });
    if (pasos.length) out += fx(L("Steps of the chain here", "Pasos de la cadena acá"), listaIds(pasos, 10));
    // Lo que manda y espera: las llamadas de este archivo que la deriva comparó con el back.
    var loc = arch ? arch.slice(prefC(x.c).length) : "", difs = [];
    (D.deriva || []).forEach(function (d) { if (d) (d.difieren || []).forEach(function (f) { if (String(f.ev).split("#")[0] === loc) difs.push(f); }); });
    out += fx(L("What it sends and expects", "Lo que manda y espera"), difs.length ? difsHtml(difs) : falta(L("The graph has no compared fields for its calls (only calls whose fields differ are recorded).", "El grafo no tiene campos comparados de sus llamadas (solo se guardan las llamadas cuyos campos difieren).")));
    return out;
  }
  function difsHtml(difs) {
    return '<ul class="tz-ul">' + difs.map(function (f) {
      var lados = ["cuerpo", "query", "respuesta"].filter(function (k) { return f[k]; }).map(function (k) {
        var v = f[k], txt = (k === "cuerpo" ? L("body", "cuerpo") : k === "query" ? "query" : L("response", "respuesta")) + ": " + esc(v.front || "?") + " ↔ " + esc(v.back || "?");
        var probs = [];
        Object.keys(v).forEach(function (kk) { if (Array.isArray(v[kk]) && v[kk].length) probs.push(esc(kk) + " " + v[kk].map(function (c) { return codigo(String(c)); }).join(" ")); });
        return "<div><small>" + txt + "</small>" + (probs.length ? "<br><small>" + probs.join(" · ") + "</small>" : "") + "</div>";
      }).join("");
      return "<li>" + codigo(f.l) + lados + "</li>";
    }).join("") + "</ul>";
  }
  function seccionEndpoint(x) {
    var n = porId[x.id], a = (n && n.at) || {}, out = "";
    out += fx(L("Method and route", "Método y ruta"), a.metodo || a.ruta ? codigo((a.metodo || "") + " " + (a.ruta || "")) : falta(L("not recorded", "no registrado")));
    out += fx(L("Wrapping", "Envoltura"), envolturaHtml(x.id), true);
    out += fx(L("Receives", "Recibe"), a.request ? codigo(a.request) + (a.query ? " · query " + codigo(a.query) : "") + ' <small class="tz-falta">' + L("its fields aren't in the graph", "sus campos no están en el grafo") + "</small>" : falta(L("no declared request type", "sin tipo de request declarado")));
    out += fx(L("Returns", "Devuelve"), a.response ? codigo(a.response) + ' <small class="tz-falta">' + L("its fields aren't in the graph", "sus campos no están en el grafo") + "</small>" : falta(L("no declared response type", "sin tipo de respuesta declarado")));
    var llaman = entraSale(x.id, { llama_a: 1 }, "entra"), otros = llaman.filter(function (id) { return RED.cer[id] !== x.c; });
    out += fx(L("Who calls it", "Quién lo llama"), llaman.length ? listaIds(llaman, 10) + (otros.length && MULTI ? "<br><small>" + L(otros.length + " from other brains", otros.length + " desde otros cerebros") + "</small>" : "") : L("nobody in the graph", "nadie en el grafo"));
    var loc = x.id.slice(prefC(x.c).length), difs = [];
    (D.deriva || []).forEach(function (d) { if (d) (d.difieren || []).forEach(function (f) { if (f.e === loc) difs.push(f); }); });
    out += fx(L("Fields that don't match", "Campos que no coinciden"), difs.length ? difsHtml(difs) : L("none recorded", "ninguno registrado"));
    var svc = porId[x.id.slice(0, x.id.indexOf(":"))], inf = svc && svc.at && svc.at.infra;
    out += fx(L("Infrastructure", "Infraestructura"), inf && inf.length ? '<ul class="tz-ul">' + inf.filter(function (i) { return i.clase !== "variables"; }).map(function (i) { return "<li><b>" + esc(i.clase) + "</b> " + esc(i.nombre) + (i.detalle && i.detalle.length ? " <small>" + esc(i.detalle.join(" · ")) + "</small>" : "") + "</li>"; }).join("") + "</ul>" : falta(L("The graph has no infrastructure for its service.", "El grafo no tiene infraestructura de su servicio.")));
    var hs = tz().r.huecos.filter(function (h) { return h.en === x.id; });
    if (hs.length) out += fx(L("Gaps", "Huecos"), hs.map(function (h) { return '<span class="tz-hueco">' + esc(huecoTxt(h.texto)) + "</span>"; }).join("<br>"));
    return out;
  }
  /** El id de una tabla que nombra un paso («toca.hasta»), con el prefijo de su cerebro si hace falta. */
  function idDeTabla(hasta, c) {
    var p = prefC(c);
    if (p && (porId[p + hasta] || RED.tipo[p + hasta])) return p + hasta;
    if (porId[hasta] || RED.tipo[hasta]) return hasta;
    if (RED.tipo["t:" + p + hasta]) return "t:" + p + hasta;
    return p + hasta;
  }
  /**
   * Lo que un método lee y escribe, por tabla: él y lo que llama en su recorrido (un caso de uso junta lo de sus
   * repositorios). «sinCols»: los verbos con accesos de los que no se detectó ninguna columna.
   */
  function tablasDeMetodo(mid) {
    indices();
    var ps = IX.paso[mid], x = tz().idx[mid] || {}, por = {}, orden = [];
    var sumar = function (tabla, verbo, cols) {
      var t = por[tabla];
      if (!t) { t = por[tabla] = { tabla: tabla, lee: [], escribe: [], hay: {}, sinCols: [] }; orden.push(tabla); }
      t.hay[verbo] = true;
      var l = verbo === "escribe_en" ? t.escribe : t.lee;
      (cols || []).forEach(function (c) { if (l.indexOf(c) < 0) l.push(c); });
    };
    if (ps) [ps.p].concat(ps.debajo).forEach(function (p) { (p.toca || []).forEach(function (k) { if (k.verbo === "lee_de" || k.verbo === "escribe_en") sumar(idDeTabla(k.hasta, x.c), k.verbo, k.columnas); }); });
    else tz().r.aristas.forEach(function (a) { if (a.desde === mid && (a.verbo === "lee_de" || a.verbo === "escribe_en")) sumar(a.hasta, a.verbo, a.columnas); });
    orden.forEach(function (k) {
      var t = por[k];
      t.lee.sort(); t.escribe.sort();
      if (t.hay.lee_de && !t.lee.length) t.sinCols.push("lee_de");
      if (t.hay.escribe_en && !t.escribe.length) t.sinCols.push("escribe_en");
    });
    return { por: por, orden: orden };
  }
  /**
   * Lo que la cadena puesta hace con una tabla: por columna, si la lee o la escribe y quién («quien»), y los accesos
   * sin columnas. Con «metodo», solo lo de ese método (y lo que llama en su recorrido).
   */
  function usoEnTraza(id, metodo) {
    var uso = {}, orden = [], sinCols = [], quien = {}, hay = false;
    var marcar = function (c, verbo, desde) {
      if (!uso[c]) { uso[c] = { lee: false, escribe: false }; orden.push(c); quien[c] = { lee: [], escribe: [] }; }
      var k = verbo === "escribe_en" ? "escribe" : "lee";
      uso[c][k] = true;
      if (desde && quien[c][k].indexOf(desde) < 0) quien[c][k].push(desde);
    };
    if (metodo) {
      var tm = tablasDeMetodo(metodo).por[id];
      if (!tm) return null;
      hay = true;
      tm.escribe.forEach(function (c) { marcar(c, "escribe_en", null); });
      tm.lee.forEach(function (c) { marcar(c, "lee_de", null); });
      tm.sinCols.forEach(function (v) { sinCols.push({ verbo: v, desde: metodo }); });
      quien = null;
    } else {
      tz().r.aristas.forEach(function (a) {
        if (a.hasta !== id || (a.verbo !== "lee_de" && a.verbo !== "escribe_en")) return;
        hay = true;
        if (!a.columnas || !a.columnas.length) { sinCols.push(a); return; }
        a.columnas.forEach(function (c) { marcar(c, a.verbo, a.desde); });
      });
    }
    return hay ? { uso: uso, orden: orden.sort(), sinCols: sinCols, quien: quien } : null;
  }
  function marcaUso(u) {
    return (u.escribe ? '<span class="tz-uso esc">' + L("writes", "escribe") + "</span>" : "") + (u.lee ? '<span class="tz-uso lee">' + L("reads", "lee") + "</span>" : "");
  }
  /** El nombre corto de un método (sin la clase), para no llenar la grilla. */
  var cortoM = function (id) { var nm = nombreDeId(id); return nm.slice(nm.lastIndexOf(".") + 1); };
  /**
   * La grilla de columnas de una tabla. Con «t» (lo que una cadena o un método toca): las tocadas primero, resaltadas
   * y marcadas; las que el esquema no tiene, marcadas; y, si se sabe, quién toca cada una.
   */
  function grillaColumnas(cols, t, titulo) {
    var uso = t ? t.uso : {};
    var filas = cols.map(function (c) { return { c: c, u: uso[c.nombre] || null }; });
    if (t) {
      var esq = {};
      cols.forEach(function (c) { esq[c.nombre] = true; });
      t.orden.forEach(function (c) { if (!esq[c]) filas.push({ c: { nombre: c }, u: uso[c], fuera: true }); });
      filas = filas.filter(function (f) { return f.u && !f.fuera; }).concat(filas.filter(function (f) { return f.fuera; }), filas.filter(function (f) { return !f.u; }));
    }
    // Quién toca cada columna: el número de su chip en «En esta cadena» (el nombre entero, al pasar el mouse).
    var quienDe = function (nombre) {
      var q = t && t.quien && t.quien[nombre];
      if (!q) return "";
      var ms = q.escribe.concat(q.lee.filter(function (m) { return q.escribe.indexOf(m) < 0; }));
      ms.sort(function (a, b) { return ((t.numero || {})[a] || 99) - ((t.numero || {})[b] || 99); });
      return ms.length ? '<span class="tz-qn">' + ms.map(function (m) { var k = (t.numero || {})[m]; return '<span class="tz-num" title="' + esc(nombreDeId(m)) + '">' + esc(k ? String(k) : cortoM(m)) + "</span>"; }).join("") + "</span>" : "";
    };
    var fila = function (f) {
      var c = f.c;
      return "<tr" + (f.u ? ' class="tz-toca"' : "") + "><td>" + esc(c.nombre) + (f.fuera ? ' <small class="tz-falta">' + L("not in the schema", "no está en el esquema") + "</small>" : "") + "</td>" + (t ? '<td class="tz-cad">' + (f.u ? marcaUso(f.u) + quienDe(c.nombre) : "") + "</td>" : "") +
        "<td>" + esc(f.fuera ? "?" : c.tipo || "?") + "</td><td>" + (c.nulo ? "✓" : "") + "</td><td>" + (c.pk ? "✓" : "") + "</td></tr>";
    };
    return '<table class="tz-tabla"><tr><th>' + L("name", "nombre") + "</th>" + (t ? "<th>" + (titulo || L("chain", "cadena")) + "</th>" : "") + "<th>" + L("type", "tipo") + "</th><th>" + L("null", "nulo") + "</th><th>pk</th></tr>" + filas.map(fila).join("") + "</table>";
  }
  var CAMINO_COLS = function () { return L("To complete them, teach the index how this code names the columns: an extractor of accesos with columnas (flowbrain coverage --guide), or run /flowbrain-study.", "Para completarlas, enseñale al índice cómo nombra este código las columnas: un extractor de accesos con columnas (flowbrain coverage --guide), o corré /flowbrain-study."); };
  /**
   * Ficha de un método: un bloque por tabla que lee o escribe (él y lo que llama), con sus columnas, cuántas de las
   * del esquema y el esquema desplegable con las suyas resaltadas. El nombre de la tabla abre su ficha filtrada por él.
   */
  function tablasMetodoHtml(mid) {
    var tm = tablasDeMetodo(mid);
    if (!tm.orden.length) return "";
    return tm.orden.map(function (tid) {
      var t = tm.por[tid], n = porId[tid], cols = (n && n.at && n.at.columnas) || [], de = cols.length ? L(" of " + cols.length, " de " + cols.length) : "";
      var x = tz().idx[tid], cc = MULTI ? colorC(x ? x.c : (n && n.c) || 0) : colorC(0), nombre = nombreDeId(tid), cuenta = [];
      if (t.hay.escribe_en) cuenta.push(L("writes ", "escribe ") + "<b>" + t.escribe.length + "</b>" + de);
      if (t.hay.lee_de) cuenta.push(L("reads ", "lee ") + "<b>" + t.lee.length + "</b>" + de);
      // La cabecera, como la caja de la tabla en el diagrama: el tipo en el color del cerebro y el nombre grande.
      var cab = '<div class="tz-tbm-cab"><span class="tz-tbm-tipo" style="color:' + cc + '">' + L("Table", "Tabla") + "</span>" +
        (x ? '<button type="button" class="tz-tbm-nom tz-ir" data-tz-ir="' + esc(tid) + '" title="' + L("Open the table card, filtered by this method", "Abrir la ficha de la tabla, filtrada por este método") + '">' + esc(nombre) + "</button>" : '<span class="tz-tbm-nom">' + esc(nombre) + "</span>") +
        '<span class="tz-tbm-n">' + cuenta.join(" · ") + "</span></div>";
      var sin = t.sinCols.length ? '<div class="tz-hueco-cols"><small>' + (t.sinCols.length === 2 ? L("Columns not detected (reads and writes). ", "Sin columnas detectadas (lee y escribe). ") : t.sinCols[0] === "lee_de" ? L("Read columns not detected. ", "Sin columnas detectadas de lo que lee. ") : L("Written columns not detected. ", "Sin columnas detectadas de lo que escribe. ")) + CAMINO_COLS() + "</small></div>" : "";
      var u = { uso: {}, orden: [], quien: null };
      t.escribe.concat(t.lee).forEach(function (c) { if (!u.uso[c]) { u.uso[c] = { lee: false, escribe: false }; u.orden.push(c); } });
      t.escribe.forEach(function (c) { u.uso[c].escribe = true; });
      t.lee.forEach(function (c) { u.uso[c].lee = true; });
      u.orden.sort();
      // La grilla siempre a la vista: las suyas primero, resaltadas; sin esquema, solo las que toca.
      var grilla = cols.length || u.orden.length ? grillaColumnas(cols, u, L("method", "método")) : "";
      return '<div class="tz-tbm" style="border-color:' + cc + '">' + cab + sin + grilla + "</div>";
    }).join("");
  }
  /** «Quién la lee» / «Quién la escribe»: cada método o pieza con las columnas que toca, si se conocen. */
  function quienTocaHtml(id, verbo) {
    var por = {}, ids = [];
    (RED.entra[id] || []).forEach(function (a) {
      if (a.v !== verbo) return;
      if (!por[a.a]) { por[a.a] = []; ids.push(a.a); }
      (a.col || []).forEach(function (c) { if (por[a.a].indexOf(c) < 0) por[a.a].push(c); });
    });
    if (!ids.length) return L("nobody in the graph", "nadie en el grafo");
    return '<div class="tz-quien">' + ids.map(function (y) { var cs = por[y].sort(); return "<div>" + listaIds([y], 1) + (cs.length ? " <small>" + esc(cs.join(", ")) + "</small>" : "") + "</div>"; }).join("") + "</div>";
  }
  function seccionTabla(x) {
    var n = porId[x.id], a = (n && n.at) || {}, out = "";
    var cols = a.columnas || [], enTraza = x.lado !== "fuera" && !!tz().idx[x.id];
    // Abierta desde una traza: lo que esta cadena (o un método de ella) lee y escribe de la tabla va arriba y marcado.
    var filtro = enTraza && tz().filtro && tz().filtro.tabla === x.id ? tz().filtro.metodo : null;
    var t = enTraza ? usoEnTraza(x.id, filtro) : null;
    if (enTraza) {
      // Los métodos de la cadena que la tocan: elegir uno muestra solo lo suyo.
      var ms = [];
      tz().r.aristas.forEach(function (e) { if (e.hasta === x.id && (e.verbo === "lee_de" || e.verbo === "escribe_en") && ms.indexOf(e.desde) < 0 && RED.tipo[e.desde] === "metodo") ms.push(e.desde); });
      if (filtro && ms.indexOf(filtro) < 0) ms.unshift(filtro);
      var numero = {};
      ms.forEach(function (m, i) { numero[m] = i + 1; });
      if (t) t.numero = numero;
      var boton = function (m, txt, on) { return '<button type="button" class="chip tz-filtro' + (on ? " on" : "") + '" data-acc="tz-filtro" data-m="' + esc(m) + '"' + (m ? ' title="' + esc(nombreDeId(m)) + '"' : "") + ">" + (m ? '<span class="tz-num">' + numero[m] + "</span>" : "") + esc(txt) + "</button>"; };
      var filtros = ms.length > 1 || filtro ? '<div class="tz-filtros">' + boton("", L("Whole chain", "Toda la cadena"), !filtro) + ms.map(function (m) { return boton(m, cortoM(m), m === filtro); }).join("") + "</div>" : "";
      var res;
      if (!t) res = falta(L("This method doesn't touch the table in its walk.", "Este método no toca la tabla en su recorrido."));
      else {
        var uso = t.uso, enEsq = {}, nEsc = 0, nLee = 0, fuera = [];
        cols.forEach(function (c) { enEsq[c.nombre] = true; });
        t.orden.forEach(function (c) { if (uso[c].escribe) nEsc++; if (uso[c].lee) nLee++; if (cols.length && !enEsq[c]) fuera.push(c); });
        var de = cols.length ? L(" of " + cols.length, " de " + cols.length) : "";
        var sujeto = filtro ? codigo(cortoM(filtro)) + " " + L("writes ", "escribe ") : L("This chain writes ", "Esta cadena escribe ");
        res = t.orden.length
          ? sujeto + "<b>" + nEsc + "</b>" + de + L(pl(cols.length || nEsc, " column", " columns"), (cols.length || nEsc) === 1 ? " columna" : " columnas") + " · " + L("reads ", "lee ") + "<b>" + nLee + "</b>" +
            (fuera.length ? ' <small class="tz-falta">· ' + L(fuera.length + " not in the schema", fuera.length + " no " + (fuera.length === 1 ? "está" : "están") + " en el esquema") + "</small>" : "")
          : falta(filtro ? L("This method touches the table, but no access says which columns.", "Este método toca la tabla, pero ningún acceso dice qué columnas.") : L("This chain reaches the table, but no access says which columns it touches.", "Esta cadena llega a la tabla, pero ningún acceso dice qué columnas toca."));
        if (t.sinCols.length) {
          var quien = t.sinCols.map(function (e) { return (e.verbo === "escribe_en" ? L("writes: ", "escribe: ") : L("reads: ", "lee: ")) + nombreDeId(e.desde); }).filter(function (v, i, xs) { return xs.indexOf(v) === i; });
          res += '<div class="tz-hueco-cols"><small>' + L("Columns not detected in ", "Sin columnas detectadas en ") + quien.map(function (q) { return codigo(q); }).join(" ") + "<br>" + CAMINO_COLS() + "</small></div>";
        }
      }
      out += fx(L("In this chain", "En esta cadena"), filtros + res, true);
    }
    var vacio = n ? L("The graph has no columns for it.", "El grafo no tiene sus columnas.") : L("It has no page in the brain: only its name is known.", "No tiene página en el brain: solo se sabe su nombre.");
    var hayFilas = cols.length || (t && t.orden.length);
    out += fx(L("Columns", "Columnas"), hayFilas ? (cols.length ? "" : falta(vacio) + "<br>") + grillaColumnas(cols, t) : falta(vacio), enTraza);
    out += fx(L("Foreign keys", "Claves foráneas"), falta(L("The graph doesn't record foreign keys.", "El grafo no registra claves foráneas.")));
    out += fx(L("Who reads it", "Quién la lee"), quienTocaHtml(x.id, "lee_de"), true);
    out += fx(L("Who writes it", "Quién la escribe"), quienTocaHtml(x.id, "escribe_en"), true);
    return out;
  }
  /** Qué hace un efecto, por su categoría. */
  var VERBO_EFECTO = {
    mail: ["sends mail via", "envía mail por"], almacenamiento: ["stores or reads files in", "guarda o lee archivos en"], pagos: ["charges through", "cobra por"],
    mensajeria: ["sends messages via", "manda mensajes por"], cache: ["uses the cache", "usa la caché"], ia: ["asks the model", "le pregunta al modelo"],
    http_externo: ["calls the API", "llama a la API"], libreria: ["calls the library (unclassified)", "llama a la librería (sin clasificar)"],
  };
  var CATEGORIA_EFECTO = {
    mail: ["Mail", "Mail"], almacenamiento: ["Storage", "Almacenamiento"], pagos: ["Payments", "Pagos"], mensajeria: ["Messaging", "Mensajería"],
    cache: ["Cache", "Caché"], ia: ["AI", "IA"], http_externo: ["Third-party API", "API de terceros"], libreria: ["Unclassified library", "Librería sin clasificar"],
  };
  var efectoDe = function (id) { var n = porId[id]; return (n && n.at && n.at.efecto) || null; };
  /** Lo que un método llama fuera del sistema (él y lo que llama en su recorrido): externo, llamada y línea. */
  function efectosDeMetodo(mid) {
    indices();
    var ps = IX.paso[mid], x = tz().idx[mid] || {}, out = [], arch = String((ps && ps.p && ps.p.evidencia) || "").split("#")[0];
    var esExt = function (id) { return (porId[id] && porId[id].t === "ext") || RED.tipo[id] === "ext"; };
    if (ps) [ps.p].concat(ps.debajo).forEach(function (p) {
      (p.toca || []).forEach(function (k) {
        if (k.verbo !== "llama_a") return;
        var id = idDeTabla(k.hasta, x.c);
        if (!esExt(id) || out.some(function (o) { return o.id === id && o.llamada === k.llamada; })) return;
        var a = String(p.evidencia).split("#")[0];
        out.push({ id: id, llamada: k.llamada || null, linea: k.linea || null, ev: k.linea ? a + "#L" + k.linea : p.evidencia, propio: a === arch && p === ps.p });
      });
    });
    else (RED.sale[mid] || []).forEach(function (a) { if (a.v === "llama_a" && esExt(a.b)) out.push({ id: a.b, llamada: null, linea: null, ev: a.ev, propio: true }); });
    return out;
  }
  function efectosHtml(ef) {
    return '<ul class="tz-ul">' + ef.map(function (e) {
      var f = efectoDe(e.id), cat = (f && f.categoria) || "http_externo", vb = VERBO_EFECTO[cat] || VERBO_EFECTO.libreria;
      var nom = tz().idx[e.id] ? '<button type="button" class="tz-tbm-nom tz-ir" style="font-size:12.5px" data-tz-ir="' + esc(e.id) + '">' + esc(nombreDeId(e.id)) + "</button>" : "<b>" + esc(nombreDeId(e.id)) + "</b>";
      return "<li>" + L(vb[0], vb[1]) + " " + nom + (e.linea ? " · L" + e.linea : "") + (e.llamada ? " " + codigo(e.llamada) : "") +
        (f && f.clasificado === false ? ' <small class="tz-falta">' + L("unclassified: ask the agent to classify it", "sin clasificar: pedile al agente que la clasifique") + "</small>" : "") +
        (e.ev ? ' <button type="button" class="btn tz-mini" data-acc="tz-codigo-ev" data-ev="' + esc(e.ev) + '">' + L("See code", "Ver código") + "</button>" : "") + "</li>";
    }).join("") + "</ul>";
  }
  /** La ficha de un sistema externo: qué es, cómo se configura y quién lo usa en la cadena. */
  function seccionExterno(x) {
    var f = efectoDe(x.id), n = porId[x.id], out = "";
    if (!f) return fx(L("External system", "Sistema externo"), L("Written by hand: the index found no call to it in the code. ", "Escrito a mano: el índice no encontró llamadas a él en el código. ") + falta(L("If the code uses it, its SDK or host isn't recognized: ask the agent to add it with an extractor (efectos).", "Si el código lo usa, su SDK o su host no se reconocen: pedile al agente que lo sume con un extractor (efectos).")));
    var c = CATEGORIA_EFECTO[f.categoria] || [f.categoria, f.categoria];
    out += fx(L("What it is", "Qué es"), '<span class="chip">' + L(c[0], c[1]) + "</span> " + codigo(f.dependencia === "http" ? "HTTP" : f.dependencia) + (f.host ? " · " + codigo(f.host) : "") +
      " <small>" + (n && n.p ? L("its page replaces the generated node", "su página reemplaza al nodo generado") : L("generated by the index (no page: write an ext- page to describe it)", "generado por el índice (sin página: escribí una página ext- para describirlo)")) + "</small>" +
      (f.clasificado === false ? '<br><small class="tz-falta">' + L("Third-party dependency the catalog doesn't recognize: a gap for the agent to classify (extractor «efectos») or exclude («quitar»).", "Dependencia de terceros que el catálogo no reconoce: un hueco para que el agente la clasifique (extractor «efectos») o la excluya («quitar»).") + "</small>" : ""));
    out += fx(L("Configuration", "Configuración"), f.env && f.env.length ? f.env.map(function (v) { return codigo(v); }).join(" ") + " <small>" + L("environment variables (names only)", "variables de entorno (solo nombres)") + "</small>" : falta(L("No environment variable configures it in the code the index read (it may come from a file or a secret manager).", "Ninguna variable de entorno lo configura en el código que leyó el índice (puede venir de un archivo o de un gestor de secretos).")));
    var quien = entraSale(x.id, { llama_a: 1 }, "entra");
    out += fx(L("Who uses it", "Quién lo usa"), quien.length ? listaIds(quien, 12) : L("nobody in this chain", "nadie en esta cadena"));
    var usos = f.usos || [];
    out += fx(L("Calls in the code", "Llamadas en el código"), usos.length ? '<ul class="tz-ul">' + usos.map(function (u) { return "<li>" + codigo(u.llamada) + " <small>" + esc(String(u.evidencia).replace(/^[^:]+:/, "")) + '</small> <button type="button" class="btn tz-mini" data-acc="tz-codigo-ev" data-ev="' + esc(String(u.evidencia).replace(/^[^:]+:/, "")) + '">' + L("See code", "Ver código") + "</button></li>"; }).join("") + "</ul>" : L("none recorded", "ninguna registrada"));
    return out;
  }
  function seccionCola(x) {
    var pub = [], con = [];
    (D.edges || []).forEach(function (e) { if (e.h !== x.id) return; if (e.v === "publica_en") pub.push(e.s); else if (e.v === "consume_de") con.push(e.s); });
    return fx(L("Publishers", "Publican"), pub.length ? listaIds(pub, 10) : L("nobody in the graph", "nadie en el grafo")) + fx(L("Consumers", "Consumen"), con.length ? listaIds(con, 10) : L("nobody in the graph", "nadie en el grafo"));
  }
  function seccionFeat(x) {
    var f = IX.feat[x.id], out = "";
    if (!f) return fx(L("Card", "Ficha"), falta(L("The feature has no card in the page.", "La funcionalidad no tiene ficha en la página.")));
    var es = f.especificaciones || [], prob = es.filter(function (e) { return e.tests && e.tests.length; }).length;
    out += fx(L("Specifications", "Especificaciones"), es.length ? "<b>" + es.length + "</b> · " + L(prob + " tested", prob + " con test") + '<ul class="tz-ul">' + es.map(function (e) { return "<li>" + esc(e.texto) + (e.tests && e.tests.length ? ' <small class="tz-ok">✓ ' + e.tests.length + "</small>" : ' <small class="tz-falta">' + L("no test", "sin test") + "</small>") + "</li>"; }).join("") + "</ul>" : falta(L("It has no specifications yet.", "Todavía no tiene especificaciones.")));
    out += fx(L("Use cases", "Casos de uso"), (f.casos || []).length ? '<ul class="tz-ul">' + f.casos.map(function (c) { return "<li>" + esc(c.nombre) + (c.quien ? " <small>" + esc(c.quien) + "</small>" : "") + "</li>"; }).join("") + "</ul>" : falta(L("It has no use cases yet.", "Todavía no tiene casos de uso.")));
    out += fx(L("Screens", "Pantallas"), (f.pantallas || []).length ? f.pantallas.map(function (p) { return tz().idx[p.id] ? chipN(p.id, p.ruta || p.id) : '<span class="chip">' + esc(p.ruta || p.id) + "</span>"; }).join("") : falta(L("None: no screen of the graph belongs to it. Either it has no front end (a back-end job or API), or the front isn't indexed, or its screens aren't assigned to it (Unassigned).", "Ninguna: ninguna pantalla del grafo es suya. O no tiene front (un job o una API del back), o el front no está indexado, o sus pantallas no están asociadas (Sin asociar).")));
    return out;
  }
  /** «Pedir al agente»: lo que el panel único del agente ya sabe pedir para esta pieza (su archivo). */
  function pedirHtml(arch) {
    var PD = window.brainPedido, b = [];
    if (!PD || !arch) return "";
    var f = IX.fid[arch];
    if (f && f.t.length) b.push(PD.boton({ tipo: "fidelidad", k: "a|" + arch, et: L("Request: bring its file to 100", "Pedir: llevar su archivo a 100") }));
    if (IX.sinAs[arch]) b.push(PD.boton({ tipo: "asociar", k: "a|" + arch, et: L("Request: assign its file to a feature", "Pedir: asociar su archivo a una funcionalidad") }));
    return b.join("");
  }
  function codigoHtml() {
    var c = tz().codigo;
    if (!c) return "";
    if (c.error) return '<p class="tz-falta">' + L("Could not read the file: ", "No se pudo leer el archivo: ") + esc(c.error) + "</p>";
    if (!c.d) return '<p class="vacio">' + L("Reading the file…", "Leyendo el archivo…") + "</p>";
    if (c.d.error) return '<p class="tz-falta">' + esc(c.d.error) + "</p>";
    var ls = c.d.lineas || [], l0 = Math.max(0, c.linea - 8), l1 = Math.min(ls.length, c.linea + 22);
    if (!c.linea) { l0 = 0; l1 = Math.min(ls.length, 40); }
    return '<pre class="tz-pre">' + ls.slice(l0, l1).map(function (t, i) { var n = l0 + i + 1; return '<span class="tz-ln' + (n === c.linea ? " on" : "") + '">' + n + "</span>" + esc(t); }).join("\n") + "</pre>";
  }
  function verCodigo(x) {
    var ED = window.FLOWBRAIN_EDICION || null, ev = evDePieza(x);
    if (!ev) return;
    var arch = String(ev).split("#")[0], m = /#L(\d+)/.exec(ev), cer = nombreCerebro(x.c);
    if (tz().codigo && tz().codigo.ev === ev) { tz().codigo = null; ui(); return; }
    tz().codigo = { ev: ev, linea: m ? Number(m[1]) : 0, d: null };
    if (!ED) { tz().codigo.error = L("open this page with flowbrain viewer --serve to read the code", "abrí esta página con flowbrain viewer --serve para leer el código"); ui(); return; }
    ui();
    var pedido = tz().codigo;
    fetch("/api/archivo?cerebro=" + encodeURIComponent(cer) + "&archivo=" + encodeURIComponent(arch) + "&contenido=1", { method: "GET", headers: { "x-flowbrain-token": ED.token } })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L("the server responded ", "el servidor respondió ") + r.status); return j; }); })
      .then(function (d) { if (tz().codigo === pedido) { pedido.d = d; ui(); } })
      .catch(function (e) { if (tz().codigo === pedido) { pedido.error = e.message; ui(); } });
  }
  /** Una pieza que no está en la cadena pero sí en el mapa (un archivo donde viven pasos): su ficha igual se arma. */
  /**
   * Una pieza que no está en la cadena pero sí en el mapa (un archivo donde viven pasos), o que no es un paso del flujo:
   * lo que se llama solo si algo falla, el código de una envoltura o una envoltura sin código del repo (cors). Su
   * ficha igual se arma.
   */
  function fichaPieza(id) {
    var n = by[id];
    if (n) return { id: id, tipo: n.tipo, nombre: n.nombre, c: n.c, capa: 3, lado: "fuera", dist: 99 };
    if (!RED) return null;
    var w = envolturas()[id];
    if (w) return { id: id, tipo: "envoltura", nombre: w.nombre, c: w.c, capa: 5, lado: "fuera", dist: 99, ev: w.ev, rol: w.rol };
    var m = RED.metodo[id], fd = RED.fallaDe && RED.fallaDe[id], wp = RED.envuelvePor && RED.envuelvePor[id];
    if (!m && !fd && !wp) return null;
    var nombre = m ? m.simbolo : fd ? fd.nombre : id.slice(id.lastIndexOf("#") + 1), c = m ? m.c : fd && fd.desde[0] ? RED.cer[fd.desde[0].id] : wp ? RED.cer[wp[0].endpoints[0]] : 0;
    var ev = m ? m.ev : null;
    if (!ev) {
      // La línea donde se declara, del índice de código si está.
      var arch = fd ? fd.archivo : id.slice(2, id.lastIndexOf("#")), s = simboloDeMetodo({ simbolo: nombre }, arch);
      ev = arch.slice(prefC(c).length) + (s ? "#L" + s.l : "");
    }
    return { id: id, tipo: "metodo", nombre: nombre, c: c, capa: m && m.front ? 2 : 5, lado: "fuera", dist: 99, ev: ev, rol: (m && m.rol) || (fd && fd.rol) || null, envoltura: wp ? wp[0].rol : null };
  }
  /**
   * La ficha de una pieza: una sola, igual en el mapa (pieza elegida sin traza) y en la trazabilidad (2D y 3D). Arriba
   * de ella va el encabezado de cada contexto; la ficha siempre tiene las mismas secciones y en el mismo orden: Qué es,
   * Dónde vive, Confianza, Si cambia, Conexiones y Acciones. Lo que solo existe con traza (lo que la cadena hace con una
   * tabla, los pasos de la cadena en un archivo, «Trazar desde acá») aparece cuando hay traza.
   */
  function fichaDe(id) {
    // Sin traza puesta, la red de flujo puede no estar armada todavía: la ficha la necesita igual.
    if (!RED && typeof redFlujo === "function") redFlujo();
    indices();
    var T = tz(), x = T.idx[id] || fichaPieza(id);
    if (!x) return "";
    // Sin traza, el código abierto es de la pieza elegida: al cambiar de pieza se cierra.
    if (!TZ && SIN_TRAZA.ficha !== id) { SIN_TRAZA.ficha = id; SIN_TRAZA.codigo = null; }
    var n = porId[id], arch = archivoDePieza(x), ev = evDePieza(x), cc = MULTI ? colorC(x.c) : colorC(0), fs = featsDe(x, arch), cuerpo = "";
    if (x.tipo === "pantalla") cuerpo = seccionPantalla(x);
    else if (x.tipo === "metodo") cuerpo = seccionMetodo(x, arch);
    else if (x.tipo === "archivo" || x.tipo === "test" || x.tipo === "componente") cuerpo = (x.tipo === "componente" ? fx(L("File", "Archivo"), arch ? codigo(arch.slice(prefC(x.c).length)) : falta(L("not known", "no se sabe"))) : "") + seccionArchivo(x, arch);
    else if (x.tipo === "endpoint") cuerpo = seccionEndpoint(x);
    else if (x.tipo === "tabla") cuerpo = seccionTabla(x);
    else if (x.tipo === "queue") cuerpo = seccionCola(x);
    else if (x.tipo === "ext") cuerpo = seccionExterno(x);
    else if (x.tipo === "feat") cuerpo = seccionFeat(x);
    else if (x.tipo === "envoltura") cuerpo = seccionEnvoltura(x);
    if (!cuerpo) cuerpo = '<p class="tz-falta">' + L("This kind of piece has no data of its own in the graph: what is known is under Where it lives and Connections.", "Este tipo de pieza no tiene datos propios en el grafo: lo que se sabe está en Dónde vive y en Conexiones.") + "</p>";
    var sec = function (t) { return '<h4 class="tz-sec">' + esc(t) + "</h4>"; };
    var resumen = n && n.r && !/^Borrador:/.test(n.r) ? '<p class="tz-fi-res">' + esc(n.r) + "</p>" : "";
    var enlaces = [];
    if (x.tipo === "feat" && IX.feat[x.id]) enlaces.push('<a href="#/f/' + encodeURIComponent(x.id) + '">' + L("Open the feature card", "Abrir la ficha de la funcionalidad") + "</a>");
    if (n && n.p) enlaces.push('<a href="../' + esc(n.p) + '">' + L("Page in the brain", "Página en el brain") + "</a>");
    var pedir = pedirHtml(arch);
    var conexiones = typeof conexionesEnMapa === "function" ? conexionesEnMapa(x) : falta(L("Connections are counted on the 3D map, which isn't on this page.", "Las conexiones se cuentan en el mapa 3D, que no está en esta página."));
    return '<div class="m3-caja tz-ficha" style="border-color:' + cc + '">' +
      // 1. Qué es: tipo, nombre, cerebro y el cuerpo según el tipo.
      '<div class="tz-ficha-cab"><span class="tz-fi-tipo" style="color:' + cc + '">' + esc(tipoTxt(x)) + "</span>" + (MULTI ? '<span class="mc" style="color:' + cc + ";border-color:" + cc + '">' + esc(nombreCerebro(x.c)) + "</span>" : "") + '<button type="button" class="tz-cerrar" data-acc="' + (TZ ? "tz-ficha-cerrar" : "close") + '" aria-label="' + L("Close card", "Cerrar ficha") + '">×</button></div>' +
      '<h3 class="tz-fi-nom">' + esc(x.nombre) + '</h3><code class="tz-fi-id">' + esc(x.id) + "</code>" + resumen +
      sec(L("What it is", "Qué es")) + cuerpo +
      // 2. Dónde vive: evidencia y funcionalidad.
      sec(L("Where it lives", "Dónde vive")) +
      fx(L("Evidence", "Evidencia"), ev ? codigo(ev) : falta(L("no evidence in the graph", "sin evidencia en el grafo"))) +
      (x.tipo === "feat" ? "" : fx(SIN_ARCHIVO[x.tipo] ? L("Used by features", "La usan") : L("Feature", "Funcionalidad"), fs.length ? listaIds(fs, 6) : falta(SIN_ARCHIVO[x.tipo] ? L("no feature", "ninguna funcionalidad") : L("belongs to no feature", "no pertenece a ninguna funcionalidad")))) +
      (enlaces.length ? '<div class="tz-enlaces">' + enlaces.join("") + "</div>" : "") +
      // 3. Confianza: fidelidad (las faltas, plegadas) y origen.
      sec(L("Confidence", "Confianza")) +
      fx(L("Fidelity", "Fidelidad"), fidelidadHtml(arch, x)) +
      fx(L("Source", "Origen"), verificadoTxt(x)) +
      // 4. Si cambia: funcionalidades afectadas y Ver impacto.
      sec(L("If it changes", "Si cambia")) +
      fx(L("Affects", "Afecta a"), afectadasHtml(x)) +
      // 5. Conexiones: la línea de cifras y lo plegado del mapa.
      sec(L("Connections", "Conexiones")) + conexiones +
      // 6. Acciones.
      sec(L("Actions", "Acciones")) +
      '<div class="m3-acciones tz-fi-acc">' + (ev ? '<button type="button" class="btn' + (T.codigo ? " on" : "") + '" data-acc="tz-codigo">' + L("See code", "Ver código") + "</button>" : "") +
      (TZ && id !== TZ.id ? '<button type="button" class="btn" data-acc="tz-desde">' + L("Trace from here", "Trazar desde acá") + "</button>" : "") + "</div>" +
      (ev ? "" : '<p class="tz-falta">' + L("No See code: the graph has no evidence (file and line) for this piece.", "Sin Ver código: el grafo no tiene evidencia (archivo y línea) de esta pieza.") + "</p>") +
      (pedir ? '<div class="tz-pedir"><span class="lbl">' + L("Ask the agent", "Pedir al agente") + "</span>" + pedir + "</div>"
        : '<p class="tz-falta">' + L("Nothing to ask the agent: the graph shows no gap in its file (fidelity at 100 and assigned to a feature), or its file isn't known.", "Nada para pedir al agente: el grafo no muestra faltas en su archivo (fidelidad en 100 y asociado a una funcionalidad), o no se sabe su archivo.") + "</p>") +
      codigoHtml() + "</div>";
  }
`;

/** Estilos de las vistas de la trazabilidad (se inyectan con el resto de los del mapa). */
export const TRAZA_CSS =
  "#tz-dg{position:absolute;inset:0;background:var(--fondo);z-index:3;overflow:hidden}#tz-dg[hidden]{display:none}" +
  ".tz-svg{width:100%;height:100%;display:block;cursor:grab;touch-action:none;user-select:none}.tz-dg-n:focus{outline:none}.tz-dg-n:focus-visible .tz-dg-caja{stroke:#C7D4FF;stroke-width:3}#tz-dg.arrastra .tz-svg{cursor:grabbing}" +
  ".tz-dg-barra{position:absolute;top:14px;right:14px;display:flex;gap:8px}.tz-dg-barra .ov{min-width:36px;justify-content:center}" +
  ".tz-dg-niveles{flex-wrap:wrap;justify-content:flex-end;max-width:calc(100% - 28px)}.tz-dg-niv{white-space:nowrap}.tz-dg-niv.sin{border-style:dashed}.tz-dg-niv small{opacity:.7;font-weight:500;margin-left:3px}.tz-dg-niv-v{color:var(--suave);font:500 11px var(--sans)}.tz-dg-prof{fill:#7D8699;font:600 10px var(--sans)}" +
  ".tz-dg-niveles{position:absolute;top:58px;right:14px;display:flex;align-items:center;gap:6px;padding:6px 8px;border:1px solid #262C3A;border-radius:10px;background:rgba(14,17,24,.86);backdrop-filter:blur(6px)}" +
  ".tz-dg-niv-t{color:var(--suave);font:600 10.5px var(--sans);text-transform:uppercase;letter-spacing:.06em;margin-right:2px}" +
  ".tz-dg-niv{min-width:26px;height:24px;padding:0 7px;border:1px solid #2E3546;border-radius:7px;background:none;color:var(--suave);font:600 11.5px var(--sans);cursor:pointer}" +
  ".tz-dg-niv.on{border-color:var(--primario);color:var(--sel-texto);background:rgba(124,140,255,.12)}.tz-dg-niv:hover{color:#FFFFFF}.tz-dg-niv.todos{color:var(--claro)}" +
  ".tz-dg-guia{position:absolute;left:14px;bottom:14px;display:flex;gap:14px;flex-wrap:wrap;padding:8px 12px;border:1px solid var(--borde);border-radius:10px;background:rgba(14,17,24,.82);font-size:12px;color:var(--medio);pointer-events:none}" +
  ".tz-dg-guia span{display:inline-flex;align-items:center;gap:7px}.tz-dg-guia i{display:inline-block;width:22px;height:0;border-top:2px dashed #7D8699}.tz-dg-guia i.tz-l-oro{border-top:2px solid #F5B94A;box-shadow:0 0 6px #F5B94A}" +
  ".tz-dg-cer{font:700 15px var(--sans);letter-spacing:.02em}.tz-dg-capa{font:600 10px var(--sans);letter-spacing:.08em;fill:#6E788C}" +
  ".tz-dg-tipo{font:700 9.5px var(--sans);letter-spacing:.07em}.tz-dg-nom{font:500 12.5px var(--sans);fill:#E6EAF2}" +
  ".tz-dg-n{cursor:pointer}.tz-dg-n:hover .tz-dg-caja{fill:#1A2030}.tz-dg-n.elegida .tz-dg-caja{stroke:#FFE08A;stroke-width:2.4}" +
  ".tz-dg-flujo{stroke-dasharray:6 6;animation:tz-corre 1.1s linear infinite}.tz-dg-flujo.foco{stroke:#C7D4FF;opacity:1;stroke-width:1.8;marker-end:url(#tz-fl-luz)}" +
  ".tz-dg-salto{stroke-dasharray:10 6;animation:tz-corre .9s linear infinite}.tz-dg-salto.foco{stroke-width:3}" +
  "@keyframes tz-corre{to{stroke-dashoffset:-24}}@media (prefers-reduced-motion:reduce){.tz-dg-flujo,.tz-dg-salto{animation:none}}" +
  ".tz-dg-rot text{font:600 11px var(--sans);fill:#F5D08A}" +
  ".tz-dg-flujo.tz-dg-via{stroke-dasharray:2 5}.tz-dg-guia i.tz-l-via{border-top:2px dotted #7D8699}.tz-dg-chip{font:700 10px var(--sans);fill:#9AA4B8}" +
  ".tz-hov .tz-dg-flujo:not(.foco),.tz-hov .tz-dg-salto:not(.foco){opacity:.12}.tz-dg-n.apagada{opacity:.3}.tz-dg-n{transition:opacity .15s}" +
  ".tz-ficha{display:flex;flex-direction:column;gap:8px;border-width:1px;border-style:solid}.tz-ficha-cab{display:flex;align-items:center;gap:8px}" +
  ".tz-fi-tipo{font:700 10.5px var(--sans);letter-spacing:.08em;text-transform:uppercase}.tz-cerrar{margin-left:auto;border:0;background:transparent;color:var(--suave);font-size:18px;cursor:pointer;line-height:1}" +
  ".tz-fi-nom{margin:0;font:600 15px var(--sans);color:#FFFFFF;word-break:break-word}" +
  ".tz-fi-id{font:400 11px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--suave);word-break:break-all;margin-top:-4px}.tz-fi-res{margin:0;font-size:12.5px;color:var(--medio)}" +
  ".tz-sec{margin:6px 0 0;padding-top:8px;border-top:1px solid var(--borde);font:700 10.5px var(--sans);letter-spacing:.08em;text-transform:uppercase;color:var(--suave)}" +
  ".tz-pl{margin-top:4px}.tz-pl>summary{cursor:pointer;color:var(--medio);font-size:12px}.tz-pl[open]>summary{margin-bottom:4px}" +
  ".tz-enlaces{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12.5px}.tz-cnx{font-size:12.5px;color:var(--claro)}.tz-cnx b{font-weight:600}" +
  ".tz-fx{display:grid;grid-template-columns:96px 1fr;gap:8px;font-size:12.5px;align-items:baseline}.tz-fx-et{color:var(--suave);font-size:11.5px}.tz-fx-v{min-width:0;color:var(--claro);word-break:break-word}" +
  ".tz-fx-v code{font:400 11.5px ui-monospace,SFMono-Regular,Menlo,monospace}.tz-fx-v .chip{margin:0 4px 4px 0;max-width:100%;word-break:normal}.tz-fx-v button.chip{display:inline-block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:28px}.tz-ir{cursor:pointer;background:transparent;font:inherit}" +
  ".tz-falta{color:var(--suave);font-style:italic}.tz-ok{color:#5EDBB0}.tz-mas{color:var(--suave);font-size:11.5px}" +
  ".tz-ul,.tz-ol{margin:4px 0 0;padding-left:16px}.tz-ul li,.tz-ol li{margin:2px 0}" +
  ".tz-fx-ancho{grid-template-columns:1fr;gap:4px}.tz-tabla td,.tz-tabla th{word-break:normal;white-space:nowrap}.tz-tabla td:first-child{white-space:normal;overflow-wrap:anywhere}" +
  ".tz-mini{padding:1px 7px;font-size:10.5px;margin-left:4px}" +
  ".tz-tabla{border-collapse:collapse;font-size:11.5px;width:100%}.tz-tabla th{color:var(--suave);font-weight:500;text-align:left}.tz-tabla td,.tz-tabla th{padding:2px 6px 2px 0;border-bottom:1px solid var(--borde)}" +
  ".tz-tabla tr.tz-toca td{background:rgba(245,185,74,.10);color:#FFFFFF}.tz-tabla tr.tz-toca td:first-child{box-shadow:inset 2px 0 0 #F5B94A;padding-left:6px}" +
  ".tz-uso{display:inline-block;margin:0 4px 0 0;padding:0 6px;border:1px solid;border-radius:9px;font:600 10px var(--sans);letter-spacing:.04em}.tz-uso.esc{color:#F5B94A;border-color:#F5B94A}.tz-uso.lee{color:#8FD3FF;border-color:#8FD3FF}" +
  ".tz-tabla td.tz-cad{white-space:normal}.tz-qn{display:inline-flex;gap:3px;margin-left:4px;vertical-align:middle}.tz-num{display:inline-block;min-width:15px;padding:0 3px;border-radius:7px;background:#232A3A;color:#C9D1E0;font:600 10px/15px var(--sans);text-align:center}.tz-filtro .tz-num{margin-right:5px}" +
  ".tz-filtros{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}.tz-filtro{cursor:pointer;font-size:11px}.tz-filtro.on{border-color:#FFE08A;color:#FFE08A}" +
  ".tz-tbm{border:1px solid;border-radius:10px;padding:9px 10px 6px;margin:0 0 10px;background:#121621}" +
  ".tz-tbm-cab{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:6px}.tz-tbm-tipo{font:700 10px var(--sans);letter-spacing:.08em;text-transform:uppercase}" +
  ".tz-tbm-nom{border:0;background:none;padding:0;color:#FFFFFF;font:600 14px var(--sans);cursor:pointer}button.tz-tbm-nom:hover{text-decoration:underline}.tz-tbm-n{margin-left:auto;color:var(--suave);font-size:11.5px}" +
  ".tz-hueco-cols{margin-top:6px;color:var(--suave)}.tz-quien>div{margin:0 0 4px}.tz-quien small{color:var(--suave)}" +
  ".tz-pedir{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.tz-pedir .lbl{width:100%}" +
  ".tz-pre{max-height:340px;overflow:auto;margin:0;padding:8px;border:1px solid var(--borde);border-radius:8px;background:#0B0E14;font:400 11.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}" +
  ".tz-ln{display:inline-block;width:38px;color:#566074;user-select:none}.tz-ln.on{color:#FFE08A}" +
  // Insignias (lo que llama si falla) y la tira de envoltura del endpoint (dec. 258).
  ".tz-dg-tira{font:600 9.5px var(--sans);pointer-events:none}.tz-dg-pz{cursor:pointer}.tz-dg-pz:hover .tz-dg-pz-fondo,.tz-dg-pz.foco .tz-dg-pz-fondo{fill:#232A3A;stroke-width:1.8}" +
  ".tz-dg-pz.foco .tz-dg-tira{fill:#FFFFFF}.tz-dg-mas{cursor:help}" +
  ".tz-dg-guia b.tz-l-ins{color:#F5B94A;font-weight:600}.tz-dg-guia i.tz-l-tira{width:26px;height:9px;border:1px solid #F2906B;border-radius:5px;box-shadow:8px 0 0 -3px #8FD3FF}" +
  ".tz-rol{font-size:10.5px;padding:0 6px}.tz-env li{margin:3px 0}.tz-env .chip{margin:0 4px 2px 0}.tz-env-fin{list-style:none;color:var(--suave)}" +
  ".tz-evb{border:0;background:none;padding:0;margin-left:2px;color:var(--suave);font:400 11px ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;text-decoration:underline dotted}.tz-evb:hover{color:var(--claro)}";
