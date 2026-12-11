/* =====================================================================
   SISPLAN web — la obra en el celular (§3.B.119)

   Lee la «foto» que publica el programa de escritorio (menú Nube) desde
   Supabase y la enseña: avance, curva S, planillas y alertas. No calcula
   ninguna cifra: si aquí saliera un número distinto del programa, el error
   estaría en la foto, no en la app.

   JavaScript sin marcos ni compilación: se sube tal cual a GitHub Pages.
   Todo texto que viene de la base pasa por esc() antes de ir al HTML.
   ===================================================================== */
"use strict";

const VERSION = "1.1 · 09/12/2026 · con el campo";
const CFG = window.SISPLAN_CONFIG || {};
const DEMO = !CFG.supabaseUrl || !CFG.clavePublica;
const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
const CLAVE_CACHE = "sisplan.obras";
const ROLES = ["ADMIN", "PLANILLADOR", "LECTURA", "BODEGA", "RESIDENTE"];
const CLASES = {
  PRINCIPAL: "Contrato principal",
  COMPLEMENTARIO: "Contrato complementario",
  INCREMENTO: "Incremento de cantidades",
  COSTO_MAS_PCT: "Costo más porcentaje",
};

const E = {
  sb: null, usuario: null, perfil: null, obras: [], sinConexion: null,
  error: "", ocupado: false, curva: null, admin: null,
};

/* ------------------------------------------------------------ formato --- */
function esc(t) {
  return String(t ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function num(n, d = 2) {
  const v = Number(n) || 0;
  let [e, f] = Math.abs(v).toFixed(d).split(".");
  e = e.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (v < 0 ? "−" : "") + e + (d ? "," + f : "");
}
const usd = (n) => "$" + num(n);
const pct = (x) => num((Number(x) || 0) * 100, 2) + " %";
function corto(n) {
  const a = Math.abs(Number(n) || 0);
  if (a >= 1e6) return num(n / 1e6, 2) + " M";
  if (a >= 1e3) return num(n / 1e3, 0) + " mil";
  return num(n, 0);
}
function fecha(t) {
  if (!t) return "—";
  const m = String(t).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(t);
}
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
function mesCorto(m) {
  const [a, mm] = String(m).split("-");
  return `${MESES[(+mm || 1) - 1]} ${String(a).slice(2)}`;
}
function hace(iso) {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "hace un momento";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  if (s < 86400 * 30) return `hace ${Math.round(s / 86400)} días`;
  return "el " + fecha(new Date(iso).toISOString());
}
function mensajeError(e) {
  const t = String((e && (e.message || e.error_description || e.msg)) || e || "");
  if (/invalid login|invalid_credentials/i.test(t)) return "Correo o contraseña incorrectos.";
  if (/email not confirmed/i.test(t)) return "El correo de este usuario no está confirmado. Pídale al administrador que lo confirme en Supabase.";
  if (/failed to fetch|network|load failed/i.test(t)) return "Sin conexión. Revise el internet e intente otra vez.";
  if (/row-level security|42501/i.test(t)) return "Su usuario no tiene permiso para eso.";
  return t || "Algo falló. Intente otra vez.";
}

/* -------------------------------------------------------------- datos --- */
function cargarScript(src) {
  return new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => mal(new Error("Failed to fetch " + src));
    document.head.appendChild(s);
  });
}

async function conectar() {
  if (DEMO || E.sb) return;
  if (!window.supabase) await cargarScript(SUPABASE_JS);
  E.sb = window.supabase.createClient(CFG.supabaseUrl, CFG.clavePublica, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "sisplan.sesion" },
  });
  E.sb.auth.onAuthStateChange((evento) => {
    if (evento === "SIGNED_OUT") { E.usuario = null; E.perfil = null; E.obras = []; ir("#/"); }
  });
}

async function leerPerfil() {
  const { data, error } = await E.sb.from("perfil").select("nombre,rol,activo").eq("id", E.usuario.id);
  if (error) throw error;
  if (!data || !data.length) throw new Error("Su usuario no tiene perfil en SISPLAN. Hable con el administrador.");
  if (data[0].activo === false) throw new Error("Su usuario está desactivado. Hable con el administrador.");
  E.perfil = data[0];
}

async function cargarObras() {
  E.sinConexion = null;
  if (DEMO) {
    const r = await fetch("demo.json", { cache: "no-cache" });
    const f = await r.json();
    E.obras = [{ obra_id: f.obra.id, nombre: f.obra.nombre, foto: f, corte: f.corte,
                 publicado: f.generado, formulario: f.formulario || null }];
    return;
  }
  try {
    // Las obras a las que entra (también el residente, que no ve la foto
    // porque lleva dinero), la foto si su rol la ve, y el formulario de
    // tramos del campo. Si la nube aún no tiene 06_campo.sql, sin formulario.
    const [ob, fo, fm] = await Promise.all([
      E.sb.from("obra").select("id,nombre").order("id"),
      E.sb.from("obra_foto").select("obra_id,foto,corte,publicado"),
      E.sb.from("obra_formulario").select("obra_id,hojas,sugerencias"),
    ]);
    if (ob.error) throw ob.error;
    if (fo.error) throw fo.error;
    const fotos = Object.fromEntries((fo.data || []).map((x) => [x.obra_id, x]));
    const forms = fm.error ? {} : Object.fromEntries((fm.data || []).map((x) => [x.obra_id, x]));
    E.obras = (ob.data || []).map((x) => ({
      obra_id: x.id, nombre: x.nombre, foto: fotos[x.id]?.foto || null,
      corte: fotos[x.id]?.corte, publicado: fotos[x.id]?.publicado, formulario: forms[x.id] || null,
    }));
    localStorage.setItem(CLAVE_CACHE, JSON.stringify({ cuando: Date.now(), correo: E.usuario.email, perfil: E.perfil, obras: E.obras }));
  } catch (e) {
    // Sin señal: lo último que se vio, diciendo de cuándo es.
    const c = JSON.parse(localStorage.getItem(CLAVE_CACHE) || "null");
    if (c && c.correo === E.usuario.email) { E.obras = c.obras; E.sinConexion = c.cuando; }
    else throw e;
  }
}

async function entrar(correo, clave) {
  if (DEMO) {
    E.usuario = { id: "demo", email: correo || "demo@sisplan" };
    E.perfil = { nombre: "Demostración", rol: "PLANILLADOR" };
    await cargarObras();
    return;
  }
  await conectar();
  const { data, error } = await E.sb.auth.signInWithPassword({ email: correo.trim(), password: clave });
  if (error) throw error;
  E.usuario = data.user;
  await leerPerfil();
  await cargarObras();
}

async function salir() {
  const pendientes = (await leerBandeja()).length;
  if (pendientes && !confirm(`Hay ${pendientes} registro${pendientes > 1 ? "s" : ""} del campo sin enviar. Se quedan guardados en este teléfono y se envían cuando vuelva a entrar con el mismo usuario. ¿Cerrar sesión?`)) return;
  localStorage.removeItem(CLAVE_CACHE);
  for (const k of Object.keys(localStorage)) if (k.startsWith("sisplan.campo.")) localStorage.removeItem(k);
  E.campo = null; E.form = null;
  if (E.sb) { try { await E.sb.auth.signOut(); } catch (e) { /* sin red: se borra igual */ } }
  E.usuario = null; E.perfil = null; E.obras = []; E.admin = null;
  ir("#/");
}

/* -------------------------------------------------------- navegación --- */
function ir(h) { if (location.hash !== h) location.hash = h; else pintar(); }
window.addEventListener("hashchange", () => pintar());

function ruta() {
  const p = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  return { pantalla: p[0] || "obras", id: p[1], pestana: p[2] || "resumen", sub: p[3] };
}

/* --------------------------------------------------------- pantallas --- */
const $app = () => document.getElementById("app");

function pintar() {
  if (!E.usuario) return pintarEntrar();
  const r = ruta();
  if (r.pantalla === "obra") return pintarObra(r.id, r.pestana, r.sub);
  if (r.pantalla === "ajustes") return pintarAjustes();
  if (r.pantalla === "usuarios") return pintarUsuarios();
  return pintarObras();
}

function cabecera(titulo, izq = "", der = "") {
  return `<header class="barra">${izq || '<span class="icono-btn"></span>'}<h1>${esc(titulo)}</h1>${der || '<span class="icono-btn"></span>'}</header>`;
}
function bandas() {
  let h = "";
  if (DEMO) h += `<div class="demo-banda"><b>Modo demostración.</b> Datos ficticios: la app aún no está conectada a Supabase (config.js).</div>`;
  if (E.sinConexion) h += `<div class="aviso-banda">Sin conexión. Enseñando lo guardado ${esc(hace(new Date(E.sinConexion).toISOString()))}.</div>`;
  return h;
}

function pintarEntrar() {
  $app().innerHTML = `
  <main><div class="formulario">
    <img class="logo" src="icons/icon-192.png" alt="">
    <h1>SISPLAN</h1>
    <p class="sub">${esc(CFG.empresa || "")}</p>
    ${DEMO ? '<div class="demo-banda">Modo demostración: entre con cualquier correo y contraseña.</div>' : ""}
    <form id="f-entrar" autocomplete="on">
      <label class="campo"><span>Correo</span>
        <input type="email" name="correo" autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false" ${DEMO ? "" : "required"}></label>
      <label class="campo"><span>Contraseña</span>
        <input type="password" name="clave" autocomplete="current-password" ${DEMO ? "" : "required"}></label>
      ${E.error ? `<div class="error" role="alert">${esc(E.error)}</div>` : ""}
      <button class="boton" type="submit" ${E.ocupado ? "disabled" : ""}>${E.ocupado ? "Entrando…" : "Entrar"}</button>
    </form>
    <p class="tenue" style="text-align:center;margin-top:18px">No hay registro: los usuarios los crea el administrador.<br>Si olvidó su contraseña, pídale que se la cambie.</p>
  </div></main>`;
}

function chipsAlertas(f) {
  const a = (f.alertas || []);
  const p = a.filter((x) => x.nivel === "PELIGRO").length;
  const v = a.filter((x) => x.nivel === "AVISO").length;
  return (p ? `<span class="chip mal">${p} grave${p > 1 ? "s" : ""}</span> ` : "") +
         (v ? `<span class="chip pend">${v} aviso${v > 1 ? "s" : ""}</span>` : "") ||
         `<span class="chip ok">Sin alertas</span>`;
}

function instalarHTML() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const instalada = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  if (!ios || instalada || localStorage.getItem("sisplan.instalar-visto")) return "";
  return `<div class="tarjeta"><h2>Instálela en el iPhone</h2>
    <div class="sub">En Safari, toque <b>Compartir</b> y luego <b>Agregar a pantalla de inicio</b>. Se abrirá como una app.</div>
    <button class="boton sec" style="margin-top:10px" data-accion="instalar-visto">Entendido</button></div>`;
}

function pintarObras() {
  const lista = E.obras.map((o) => {
    const sinEnviar = (E.bandeja || []).filter((x) => x.obra_id === o.obra_id).length;
    if (!o.foto) {
      return `<button class="tarjeta obra" data-accion="abrir" data-id="${esc(o.obra_id)}">
        <div class="nombre">${esc(o.nombre || o.obra_id)}</div>
        <div class="codigo">${esc(o.obra_id)}</div>
        <div class="fila" style="margin-top:8px"><span>Reportes diarios, volquetas y tramos</span>
          ${sinEnviar ? `<span class="chip info">${sinEnviar} sin enviar</span>` : ""}</div>
      </button>`;
    }
    const f = o.foto, c = f.cabecera || {}, ob = f.obra || {};
    const av = Math.min(1, c.avance || 0);
    return `<button class="tarjeta obra" data-accion="abrir" data-id="${esc(o.obra_id)}">
      <div class="nombre">${esc(ob.nombre || o.obra_id)}</div>
      <div class="codigo">${esc(ob.codigo || o.obra_id)}</div>
      <div class="fila"><span class="grande" style="font-size:28px">${pct(c.avance)}</span><span>${chipsAlertas(f)}</span></div>
      <div class="barra-avance"><span style="width:${(av * 100).toFixed(2)}%"></span></div>
      <div class="fila"><span class="eti">Ejecutado</span><span class="val">${usd(c.ejecutado)}</span></div>
      <div class="fila"><span class="eti">Contrato</span><span class="val">${usd(ob.monto)}</span></div>
      <div class="tenue" style="margin-top:8px">Corte ${fecha(f.corte)} · publicado ${esc(hace(o.publicado))}${sinEnviar ? ` · <span class="chip info">${sinEnviar} sin enviar</span>` : ""}</div>
    </button>`;
  }).join("");
  const sinDinero = ["RESIDENTE", "BODEGA"].includes(E.perfil?.rol);
  const vacio = sinDinero
    ? `<div class="tarjeta"><h2>Sin obras</h2><div class="sub">Todavía no tiene ninguna obra asignada. Pídale al
       administrador que le dé acceso a la suya: ahí subirá sus reportes diarios, volquetas y tramos.</div></div>`
    : `<div class="tarjeta"><h2>Sin obras</h2><div class="sub">Todavía no tiene obras a la vista.
    Una obra aparece aquí cuando alguien la publica desde el programa (menú <b>Nube</b>) y el administrador
    le da acceso a usted.</div></div>`;
  $app().innerHTML = cabecera("", "", `<button class="icono-btn der" data-accion="ajustes">Ajustes</button>`) +
    `<div class="titulo-grande">Obras</div><main>${bandas()}${instalarHTML()}${lista || vacio}
     <p class="tenue" style="text-align:center">${esc(E.perfil?.nombre || "")} · ${esc(E.perfil?.rol || "")}</p></main>`;
}

/* ------------------------------------------------------------ la obra --- */
const ICONOS = {
  resumen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
  curva: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 20h18M4 18c5 0 6-12 16-13"/></svg>',
  planillas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/></svg>',
  alertas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/></svg>',
  campo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

function pintarObra(id, pestana, sub) {
  const o = E.obras.find((x) => x.obra_id === id);
  if (!o) return ir("#/");
  const f = o.foto;
  // Sin foto (residente, bodega, o una obra aún sin publicar) solo hay campo.
  if (!f && !["campo", "nuevo", "ver"].includes(pestana)) return ir(`#/obra/${encodeURIComponent(id)}/campo`);
  const nombre = f?.obra?.nombre || o.nombre || id;
  const titulo = nombre.length > 32 ? id : nombre;
  const volverObra = `<button class="icono-btn" data-accion="pestana" data-p="campo">‹ Campo</button>`;
  if (pestana === "nuevo" || pestana === "ver") {
    const t = pestana === "nuevo" ? (E.form?.modo === "editar" ? "Corregir" : TIPOS[sub]?.nombre || "Nuevo") : "Registro";
    $app().innerHTML = cabecera(t, volverObra) +
      `<main>${bandas()}${pestana === "nuevo" ? vistaFormulario(id) : vistaVer(id, sub)}</main>`;
    return;
  }
  let cuerpo;
  if (pestana === "campo") cuerpo = vistaCampo(id);
  else cuerpo = ({ curva: vistaCurva, planillas: vistaPlanillas, alertas: vistaAlertas }[pestana] || vistaResumen)(f, o);
  const pest = (k, t, insignia) => `<button class="${pestana === k ? "activa" : ""}" data-accion="pestana" data-p="${k}">
      <span class="insignia">${ICONOS[k]}${insignia ? `<i>${insignia}</i>` : ""}</span>${t}</button>`;
  const porRevisar = puedeRevisar() && E.campo?.obra === id ? E.campo.lista?.filter((x) => x.estado === "PENDIENTE").length : 0;
  const sinEnviar = (E.bandeja || []).filter((x) => x.obra_id === id).length;
  const nav = f
    ? `<nav class="pestanas">${pest("resumen", "Resumen")}${pest("curva", "Curva S")}${pest("planillas", "Planillas")}${pest("campo", "Campo", porRevisar || sinEnviar)}${pest("alertas", "Alertas", (f.alertas || []).filter((a) => a.nivel !== "INFO").length)}</nav>`
    : "";
  $app().innerHTML =
    cabecera(titulo, `<button class="icono-btn" data-accion="volver">‹ Obras</button>`,
             `<button class="icono-btn der" data-accion="refrescar">${E.ocupado ? "…" : "Actualizar"}</button>`) +
    `<main class="${f ? "" : "sin-pestanas"}">${bandas()}${cuerpo}</main>${nav}`;
}

function filaKV(eti, val, clase = "") {
  return `<div class="fila"><span class="eti">${esc(eti)}</span><span class="val ${clase}">${val}</span></div>`;
}

function vistaResumen(f, o) {
  const c = f.cabecera || {}, ob = f.obra || {}, pl = f.plazo || {}, ex = f.expediente;
  const av = Math.min(1, c.avance || 0);
  let h = `<div class="tarjeta">
    <h2>Avance del contrato principal</h2>
    <div class="grande">${pct(c.avance)}</div>
    <div class="barra-avance"><span style="width:${(av * 100).toFixed(2)}%"></span></div>
    <div class="sub">${usd(c.ejecutado)} de ${usd(ob.monto)}</div></div>
  <div class="rejilla">
    <div class="kpi"><div class="eti">Saldo</div><div class="val">${corto(c.saldo)}</div><div class="nota">${usd(c.saldo)}</div></div>
    <div class="kpi"><div class="eti">Aprobadas</div><div class="val">${c.aprobadas ?? "—"}</div><div class="nota">planillas en el programa</div></div>
    <div class="kpi"><div class="eti">Próxima</div><div class="val">N.º ${c.proxima ?? "—"}</div><div class="nota">la que toca preparar</div></div>
    ${ob.anticipo ? `<div class="kpi"><div class="eti">Anticipo</div><div class="val">${corto(ob.anticipo)}</div><div class="nota">${usd(ob.anticipo)}</div></div>` : ""}
  </div>`;
  if (pl.inicio) {
    const rest = pl.restantes;
    h += `<div class="tarjeta" style="margin-top:12px"><h2>Plazo</h2>
      ${filaKV("Inicio", fecha(pl.inicio))}
      ${filaKV("Vence", fecha(pl.fin))}
      ${filaKV("Días del contrato", `${pl.dias}${pl.prorroga ? ` + ${pl.prorroga} de prórroga` : ""}`)}
      ${rest != null ? filaKV("Quedan", `<span class="chip ${rest < 0 ? "mal" : rest <= 30 ? "pend" : "ok"}">${rest < 0 ? `vencido hace ${-rest} días` : `${rest} días`}</span>`) : ""}
    </div>`;
  }
  if (ex && ex.clases && ex.clases.length) {
    h += `<div class="seccion">Por contrato</div>`;
    for (const k of ex.clases) {
      const pasa = k.avance > 1;
      h += `<div class="tarjeta">
        <div class="fila"><b>${esc(k.nombre)}</b><span class="val">${pct(k.avance)}</span></div>
        <div class="barra-avance ${pasa ? "peligro" : ""}"><span style="width:${Math.min(100, k.avance * 100).toFixed(2)}%"></span></div>
        ${filaKV("Contrato", usd(k.contrato))}
        ${filaKV("Ejecutado", usd(k.ejecutado))}
        ${filaKV("Saldo", usd(k.saldo), k.saldo < 0 ? "neg" : "")}
        ${filaKV("Planillas", `${k.planillas}${k.pendientes ? ` <span class="chip pend">${k.pendientes} pendiente${k.pendientes > 1 ? "s" : ""}</span>` : ""}`)}
      </div>`;
    }
    if (ex.total) {
      h += `<div class="tarjeta"><h2>Total de la obra</h2>
        ${filaKV("Contratos", usd(ex.total.contrato))}
        ${filaKV("Ejecutado", usd(ex.total.ejecutado))}
        ${filaKV("Avance", pct(ex.total.avance))}
        ${filaKV("Saldo", usd(ex.total.saldo))}</div>`;
    }
  }
  const m = f.matriz || {};
  h += `<p class="tenue" style="text-align:center">Datos del programa al ${fecha(f.corte)}, publicados ${esc(hace(o.publicado))}.
        ${m.hasta ? `<br>Matriz de campo hasta el ${fecha(m.hasta)} (${num(m.tramos, 0)} tramos).` : ""}</p>`;
  return h;
}

function vistaCurva(f) {
  const cs = f.cronogramas || [];
  if (!cs.length) return `<div class="tarjeta"><h2>Curva S</h2><div class="sub">Esta obra no tiene cronograma cargado en el programa.</div></div>`;
  const i = Math.min(cs.length - 1, E.curva ?? (cs.findIndex((c) => c.tipo === "VIGENTE") >= 0 ? cs.findIndex((c) => c.tipo === "VIGENTE") : 0));
  const c = cs[i];
  const nombreCorto = (x) => x.tipo === "LINEA_BASE" ? "Línea base" : "Vigente";
  let h = cs.length > 1 ? `<div class="selector">${cs.map((x, j) =>
      `<button class="${j === i ? "activo" : ""}" data-accion="curva" data-i="${j}">${nombreCorto(x)}</button>`).join("")}</div>` : "";
  const dif = c.desviacion;
  h += `<div class="rejilla">
    <div class="kpi"><div class="eti">Planificado a hoy</div><div class="val">${corto(c.planificado)}</div><div class="nota">${usd(c.planificado)}</div></div>
    <div class="kpi"><div class="eti">Ejecutado</div><div class="val">${corto(c.ejecutado)}</div><div class="nota">${usd(c.ejecutado)}</div></div>
    <div class="kpi"><div class="eti">${dif < 0 ? "Atraso" : "Adelanto"}</div><div class="val ${dif < 0 ? "neg" : "pos"}">${corto(Math.abs(dif))}</div><div class="nota">${usd(dif)}</div></div>
    <div class="kpi"><div class="eti">Índice de plazo</div><div class="val ${c.irp < 1 ? "neg" : "pos"}">${num(c.irp, 2)}</div><div class="nota">menos de 1 es atraso</div></div>
  </div>`;
  h += `<div class="tarjeta curva" style="margin-top:12px"><h2>${esc(c.nombre)}</h2>${svgCurva(cs, i)}
    <div class="leyenda"><span><i style="background:var(--vigente)"></i>Plan (${esc(nombreCorto(c))})</span>
      ${cs.length > 1 ? `<span><i style="background:var(--plan);opacity:.6"></i>${esc(nombreCorto(cs[1 - i] || cs[0]))}</span>` : ""}
      <span><i style="background:var(--real);height:4px"></i>Real (cobrado y medido)</span></div></div>`;
  h += `<div class="tarjeta"><h2>Mes a mes, acumulado</h2><table class="meses"><thead><tr><th>Mes</th><th>Plan</th><th>Real</th><th>Dif.</th></tr></thead><tbody>
    ${c.meses.map((m) => `<tr class="${m.es_real ? "" : "futuro"}"><td>${mesCorto(m.mes)}</td><td>${corto(m.plan_acum)}</td>
      <td>${m.es_real ? corto(m.real_acum) : "—"}</td>
      <td class="${m.es_real ? (m.real_acum - m.plan_acum < 0 ? "neg" : "pos") : ""}">${m.es_real ? corto(m.real_acum - m.plan_acum) : ""}</td></tr>`).join("")}
  </tbody></table></div>`;
  return h;
}

function svgCurva(cs, i) {
  const W = 340, H = 220, L = 44, R = 8, T = 10, B = 26;
  const meses = [...new Set(cs.flatMap((c) => c.meses.map((m) => m.mes)))].sort();
  const n = Math.max(2, meses.length);
  const max = Math.max(1, ...cs.map((c) => c.total || 0), ...cs.flatMap((c) => c.meses.map((m) => Math.max(m.plan_acum, m.real_acum)))) * 1.05;
  const x = (mes) => L + (meses.indexOf(mes) / (n - 1)) * (W - L - R);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const linea = (pts) => pts.map((p, k) => `${k ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Curva S">`;
  for (let k = 0; k <= 4; k++) {
    const v = (max / 1.05) * k / 4, yy = y(v);
    s += `<line class="eje" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text class="txt" x="${L - 4}" y="${yy + 3}" text-anchor="end">${corto(v)}</text>`;
  }
  const paso = Math.ceil(n / 6);
  meses.forEach((m, k) => {
    // El último va pegado al borde derecho: anclado al final para que no se corte.
    if (k === n - 1) s += `<text class="txt" x="${x(m)}" y="${H - 8}" text-anchor="end">${mesCorto(m)}</text>`;
    else if (k % paso === 0 && k < n - paso / 2) s += `<text class="txt" x="${x(m)}" y="${H - 8}" text-anchor="${k ? "middle" : "start"}">${mesCorto(m)}</text>`;
  });
  cs.forEach((c, j) => {
    if (j === i) return;
    s += `<path d="${linea(c.meses.map((m) => [x(m.mes), y(m.plan_acum)]))}" fill="none" stroke="var(--plan)" stroke-width="1.5" stroke-dasharray="4 3" opacity=".7"/>`;
  });
  const c = cs[i];
  s += `<path d="${linea(c.meses.map((m) => [x(m.mes), y(m.plan_acum)]))}" fill="none" stroke="var(--vigente)" stroke-width="2" stroke-dasharray="6 3"/>`;
  const reales = c.meses.filter((m) => m.es_real);
  if (reales.length) {
    s += `<path d="${linea(reales.map((m) => [x(m.mes), y(m.real_acum)]))}" fill="none" stroke="var(--real)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    const u = reales[reales.length - 1];
    s += `<circle cx="${x(u.mes)}" cy="${y(u.real_acum)}" r="4" fill="var(--real)"/>`;
  }
  return s + "</svg>";
}

function vistaPlanillas(f) {
  const ex = f.expediente;
  const chip = (e) => e === "PENDIENTE" ? `<span class="chip pend">Pendiente</span>` : `<span class="chip ok">Aprobada</span>`;
  if (ex && ex.entregas && ex.entregas.length) {
    let h = "";
    for (const clase of Object.keys(CLASES)) {
      const suyas = ex.entregas.filter((x) => x.clase === clase).sort((a, b) => (b.numero || 0) - (a.numero || 0));
      if (!suyas.length) continue;
      h += `<div class="seccion">${esc(CLASES[clase])}</div><div class="lista">` + suyas.map((x) => `
        <div class="item"><div class="cuerpo">
          <div class="t1">${esc(x.nombre)}</div>
          <div class="t2">${x.desde ? `${esc(fecha(x.desde))} – ${esc(fecha(x.hasta))} · ` : ""}acum. ${usd(x.acumulado)}</div>
          <div style="margin-top:4px">${chip(x.estado)}${x.descuadre ? ` <span class="chip mal">descuadre ${usd(x.descuadre)}</span>` : ""}</div>
        </div><div class="monto"><b>${usd(x.periodo)}</b><div class="tenue">del período</div></div></div>`).join("") + `</div>`;
    }
    return h;
  }
  const ps = (f.planillas || []).slice().sort((a, b) => b.numero - a.numero);
  if (!ps.length) return `<div class="tarjeta"><div class="sub">Esta obra no tiene planillas en el programa.</div></div>`;
  return `<div class="seccion">Planillas del programa</div><div class="lista">` + ps.map((x) => `
    <div class="item"><div class="cuerpo"><div class="t1">Planilla ${x.numero}</div>
      <div class="t2">${fecha(x.desde)} – ${fecha(x.hasta)}</div>
      <div style="margin-top:4px"><span class="chip ${x.estado === "APROBADA" ? "ok" : "info"}">${esc(x.estado)}</span></div></div>
      <div class="monto"><b>${usd(x.total)}</b></div></div>`).join("") + `</div>`;
}

function vistaAlertas(f) {
  const a = f.alertas || [];
  if (!a.length) return `<div class="tarjeta"><h2>Alertas</h2><div class="sub">Sin alertas: todo cuadra.</div></div>`;
  const nombre = { PELIGRO: "Grave", AVISO: "Aviso", INFO: "Para saber" };
  return a.map((x) => `<div class="alerta ${esc(x.nivel)}"><b>${esc(nombre[x.nivel] || x.nivel)}</b>${esc(x.texto)}</div>`).join("") +
    `<p class="tenue" style="text-align:center">Las alertas las calcula el programa al publicar.</p>`;
}

/* ----------------------------------------------------------- ajustes --- */
function pintarAjustes() {
  const admin = !DEMO && E.perfil?.rol === "ADMIN";
  $app().innerHTML = cabecera("Ajustes", `<button class="icono-btn" data-accion="volver">‹ Obras</button>`) + `<main>
    <div class="tarjeta"><h2>Usuario</h2>
      ${filaKV("Nombre", esc(E.perfil?.nombre || ""))}
      ${filaKV("Correo", esc(E.usuario?.email || ""))}
      ${filaKV("Rol", esc(E.perfil?.rol || ""))}</div>
    ${admin ? `<button class="boton sec" data-accion="usuarios" style="margin-bottom:12px">Usuarios y accesos</button>` : ""}
    <button class="boton sec" data-accion="refrescar" style="margin-bottom:12px">Actualizar los datos</button>
    <div class="tarjeta"><h2>Instalar como app</h2>
      <div class="sub"><b>iPhone:</b> en Safari, Compartir → Agregar a pantalla de inicio.<br>
      <b>Android:</b> en Chrome, menú ⋮ → Instalar app (o Agregar a la pantalla principal).</div></div>
    <button class="boton peligro" data-accion="salir">Cerrar sesión</button>
    <p class="tenue" style="text-align:center;margin-top:16px">SISPLAN web ${esc(VERSION)}${DEMO ? " · demostración" : ""}</p>
  </main>`;
}

async function cargarAdmin() {
  const [p, o, a] = await Promise.all([
    E.sb.from("perfil").select("id,nombre,rol,activo,cedula").order("nombre"),
    E.sb.from("obra").select("id,nombre").order("id"),
    E.sb.from("acceso").select("usuario_id,obra_id"),
  ]);
  for (const r of [p, o, a]) if (r.error) throw r.error;
  E.admin = { perfiles: p.data, obras: o.data, acceso: a.data, aviso: "" };
}

function pintarUsuarios() {
  if (DEMO || E.perfil?.rol !== "ADMIN") return ir("#/ajustes");
  if (!E.admin) {
    $app().innerHTML = cabecera("Usuarios", `<button class="icono-btn" data-accion="ajustes">‹ Ajustes</button>`) + `<main><div class="cargando">Cargando…</div></main>`;
    cargarAdmin().then(pintar).catch((e) => { E.admin = { perfiles: [], obras: [], acceso: [], aviso: mensajeError(e) }; pintar(); });
    return;
  }
  const A = E.admin;
  const tiene = (u, o) => A.acceso.some((x) => x.usuario_id === u && x.obra_id === o);
  $app().innerHTML = cabecera("Usuarios", `<button class="icono-btn" data-accion="ajustes">‹ Ajustes</button>`) + `<main>
    <div class="tarjeta"><div class="sub">Para <b>crear</b> un usuario: Supabase → Authentication → Users → <b>Add user</b>
      (marque «Auto Confirm User»). Aparece aquí como RESIDENTE: dele su rol y sus obras.<br>
      <b>LECTURA</b> ve el avance; <b>PLANILLADOR</b> además publica y respalda desde el programa.</div></div>
    ${A.aviso ? `<div class="error">${esc(A.aviso)}</div>` : ""}
    ${A.perfiles.map((u) => {
      const yo = u.id === E.usuario.id;
      return `<div class="tarjeta">
        <div class="fila"><b>${esc(u.nombre)}${yo ? " (usted)" : ""}</b>
          <select class="rol" data-accion="rol" data-u="${esc(u.id)}" ${yo ? "disabled" : ""}>
            ${ROLES.map((r) => `<option ${r === u.rol ? "selected" : ""}>${r}</option>`).join("")}</select></div>
        <div style="margin:8px 0"><label class="interruptor"><input type="checkbox" data-accion="activo" data-u="${esc(u.id)}" ${u.activo ? "checked" : ""} ${yo ? "disabled" : ""}> Activo</label></div>
        ${u.rol === "ADMIN" ? `<div class="tenue">El administrador entra a todas las obras.</div>` :
          A.obras.map((o) => `<label class="interruptor" style="margin-right:14px"><input type="checkbox" data-accion="acceso" data-u="${esc(u.id)}" data-o="${esc(o.id)}" ${tiene(u.id, o.id) ? "checked" : ""}> ${esc(o.id)}</label>`).join("") ||
          `<div class="tenue">Aún no hay obras: se crean al publicar la primera vez desde el programa.</div>`}
      </div>`;
    }).join("")}
  </main>`;
}

async function cambiarAdmin(el) {
  const A = E.admin, u = el.dataset.u;
  try {
    if (el.dataset.accion === "rol") {
      const { error } = await E.sb.from("perfil").update({ rol: el.value }).eq("id", u);
      if (error) throw error;
    } else if (el.dataset.accion === "activo") {
      const { error } = await E.sb.from("perfil").update({ activo: el.checked }).eq("id", u);
      if (error) throw error;
    } else if (el.dataset.accion === "acceso") {
      const o = el.dataset.o;
      const r = el.checked
        ? await E.sb.from("acceso").insert({ usuario_id: u, obra_id: o })
        : await E.sb.from("acceso").delete().eq("usuario_id", u).eq("obra_id", o);
      if (r.error) throw r.error;
    }
    await cargarAdmin();
  } catch (e) {
    A.aviso = mensajeError(e);
  }
  pintar();
}

/* ------------------------------------------------------------ eventos --- */
document.addEventListener("submit", async (ev) => {
  if (ev.target.id !== "f-entrar") return;
  ev.preventDefault();
  const d = new FormData(ev.target);
  E.ocupado = true; E.error = ""; pintar();
  try {
    await entrar(String(d.get("correo") || ""), String(d.get("clave") || ""));
    E.ocupado = false;
    await leerBandeja();
    const una = E.obras.length === 1 ? E.obras[0] : null;
    ir(una ? "#/obra/" + encodeURIComponent(una.obra_id) + (una.foto ? "/resumen" : "/campo") : "#/obras");
    sincronizar();
  } catch (e) {
    E.ocupado = false; E.error = mensajeError(e); E.usuario = null; pintar();
  }
});

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-accion]");
  if (!b || b.tagName === "SELECT" || b.type === "checkbox") return;
  const r = ruta();
  switch (b.dataset.accion) {
    case "abrir": {
      E.curva = null;
      const o = E.obras.find((x) => x.obra_id === b.dataset.id);
      ir("#/obra/" + encodeURIComponent(b.dataset.id) + (o?.foto ? "/resumen" : "/campo"));
      break;
    }
    case "pestana": ir(`#/obra/${encodeURIComponent(r.id)}/${b.dataset.p}`); window.scrollTo(0, 0); break;
    case "curva": E.curva = +b.dataset.i; pintar(); break;
    case "volver": ir("#/obras"); break;
    case "ajustes": ir("#/ajustes"); break;
    case "usuarios": E.admin = null; ir("#/usuarios"); break;
    case "salir": await salir(); break;
    case "instalar-visto": localStorage.setItem("sisplan.instalar-visto", "1"); pintar(); break;
    case "refrescar":
      E.ocupado = true; pintar();
      try { await cargarObras(); } catch (e) { alert(mensajeError(e)); }
      E.campo = null; E.ocupado = false; pintar(); sincronizar(); break;
  }
});

document.addEventListener("change", (ev) => {
  const el = ev.target;
  if (["rol", "activo", "acceso"].includes(el.dataset.accion)) cambiarAdmin(el);
});

/* ------------------------------------------------------------ arranque --- */
async function arrancar() {
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  if (DEMO) return pintar();
  try {
    await conectar();
    const { data } = await E.sb.auth.getSession();
    if (data && data.session) {
      E.usuario = data.session.user;
      await leerPerfil();
      await cargarObras();
    }
  } catch (e) {
    // Sin red al abrir: si había sesión y datos guardados, se enseñan.
    const c = JSON.parse(localStorage.getItem(CLAVE_CACHE) || "null");
    const s = JSON.parse(localStorage.getItem("sisplan.sesion") || "null");
    if (c && s && s.user && c.correo === s.user.email) {
      E.usuario = s.user; E.perfil = c.perfil || { nombre: s.user.email, rol: "" };
      E.obras = c.obras; E.sinConexion = c.cuando;
    } else {
      E.usuario = null; E.error = mensajeError(e);
    }
  }
  if (E.usuario) await leerBandeja();
  pintar();
  if (E.usuario) sincronizar();
}
// campo.js se carga después de este archivo: se arranca cuando ya están los dos.
window.addEventListener("DOMContentLoaded", arrancar);
