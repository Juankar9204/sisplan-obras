/* =====================================================================
   SISPLAN web — EL CAMPO: lo que suben los residentes (§3.B.120)

   Juan: «los datos de obra de los residentes SÍ tienen que poder ingresar
   desde el celular», con fotos de la cámara, reportes diarios y registros
   de volqueta, «para poder leerlo los de planilla».

   - Tres formularios: REPORTE DIARIO, VOLQUETA y TRAMO (este con los mismos
     campos de la hoja de ingreso del programa, que publica el .exe).
   - Fotos de la cámara o de la galería, achicadas en el teléfono (≈200 KB)
     y con un sello de obra, fecha y hora pintado en la foto.
   - SIN SEÑAL NO SE PIERDE NADA: todo se guarda primero en el teléfono
     (IndexedDB, la «bandeja») y se envía solo cuando vuelve el internet.
     El id lo pone el teléfono: reenviar no duplica.
   - El planillador ACEPTA o RECHAZA con motivo; el residente ve el motivo
     y corrige. Lo aceptado lo baja el programa, y los tramos pasan a la
     matriz desde allí: nada entra a la matriz sin que alguien lo acepte.
   ===================================================================== */
"use strict";

const TIPOS = {
  DIARIO: { nombre: "Reporte diario", corto: "Diario" },
  VOLQUETA: { nombre: "Volqueta", corto: "Volqueta" },
  TRAMO: { nombre: "Tramo de la matriz", corto: "Tramo" },
};
const CLIMAS = ["Soleado", "Nublado", "Lluvia ligera", "Lluvia fuerte"];
const MATERIALES = [
  "Desalojo de material excedente", "Desalojo de fango", "Desalojo de escombros",
  "Mejoramiento", "Subbase", "Base", "Arena", "Arenisca", "Piedra bola", "Lastre",
  "Material de sitio", "Otro",
];
const OBLIGATORIOS_TRAMO = ["responsable", "fecha", "sector", "frente"];
const UNA_REFERENCIA = ["manzana", "referencia_principal", "referencia_1", "referencia_2"];
const LADO_FOTO = 1600;          // px del lado mayor al achicar
const CALIDAD_FOTO = 0.72;

E.campo = null;                  // {obra, lista, error, filtro}
E.form = null;                   // el formulario abierto
E.bandeja = [];                  // lo que espera señal
E.fotosURL = {};                 // ruta -> objectURL ya bajada
E.sincronizando = false;
E.aviso = "";

const puedeRevisar = () => ["ADMIN", "PLANILLADOR"].includes(E.perfil?.rol);
const veTodo = () => ["ADMIN", "PLANILLADOR", "LECTURA"].includes(E.perfil?.rol);
const puedeSubir = () => E.perfil?.rol !== "LECTURA";
const hoyISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
  "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/* ---------------------------------------------------- la bandeja (IDB) --- */
const IDB = {
  db: null,
  abrir() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((ok, mal) => {
      const r = indexedDB.open("sisplan", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("bandeja", { keyPath: "id" });
        r.result.createObjectStore("demo", { keyPath: "id" });
      };
      r.onsuccess = () => ok((this.db = r.result));
      r.onerror = () => mal(r.error);
    });
  },
  async op(almacen, modo, fn) {
    const d = await this.abrir();
    return new Promise((ok, mal) => {
      const q = fn(d.transaction(almacen, modo).objectStore(almacen));
      q.onsuccess = () => ok(q.result);
      q.onerror = () => mal(q.error);
    });
  },
  todo(a) { return this.op(a, "readonly", (s) => s.getAll()); },
  poner(a, v) { return this.op(a, "readwrite", (s) => s.put(v)); },
  quitar(a, id) { return this.op(a, "readwrite", (s) => s.delete(id)); },
};

async function leerBandeja() {
  try {
    E.bandeja = (await IDB.todo("bandeja")).filter((x) => x.correo === E.usuario?.email);
  } catch (e) { E.bandeja = []; }
  return E.bandeja;
}

/* --------------------------------------------------------- las fotos --- */
function selloFoto(tipo, cuando) {
  const o = E.obras.find((x) => x.obra_id === E.form?.obra);
  const d = new Date(cuando || Date.now());
  const p = (n) => String(n).padStart(2, "0");
  return `${o?.obra_id || ""} · ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())} · ${TIPOS[tipo]?.corto || ""} · ${E.perfil?.nombre || ""}`;
}

// Achica la foto y le pinta el sello abajo. Un <img> ya respeta la
// orientación EXIF en Safari y Chrome, así que la foto no sale de lado.
async function comprimir(archivo, sello) {
  const url = URL.createObjectURL(archivo);
  try {
    const img = await new Promise((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error("No se pudo leer la foto."));
      i.src = url;
    });
    const k = Math.min(1, LADO_FOTO / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, w, h);
    const fs = Math.max(14, Math.round(w / 40)), banda = Math.round(fs * 1.9);
    g.fillStyle = "rgba(0,0,0,.55)";
    g.fillRect(0, h - banda, w, banda);
    g.fillStyle = "#fff";
    g.font = `600 ${fs}px -apple-system, system-ui, sans-serif`;
    g.textBaseline = "middle";
    g.fillText(sello, Math.round(fs * 0.6), h - banda / 2, w - fs * 1.2);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", CALIDAD_FOTO));
    if (!blob) throw new Error("No se pudo preparar la foto.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function urlFoto(ruta, reg) {
  if (E.fotosURL[ruta]) return E.fotosURL[ruta];
  let blob = null;
  if (reg && reg._blobs && reg._blobs[ruta]) blob = reg._blobs[ruta];
  else if (!DEMO) {
    const { data, error } = await E.sb.storage.from("campo").download(ruta);
    if (error) throw error;
    blob = data;
  }
  if (!blob) throw new Error("sin foto");
  return (E.fotosURL[ruta] = URL.createObjectURL(blob));
}

/* ------------------------------------------------------------ enviar --- */
function esPermanente(e) {
  return /row-level|42501|check constraint|P0001|violates|bucket not found|mime|solo quien|aceptado|permiso/i
    .test(String(e?.message || e?.error || e || ""));
}

async function enviarUno(it) {
  const fotos = [];
  const blobs = {};
  for (const f of it.fotos) {
    if (f.ruta && !f.blob) { fotos.push({ ruta: f.ruta, nota: f.nota || "" }); continue; }
    const ruta = `${it.obra_id}/${it.fecha.slice(0, 7)}/${it.id}-${f.n}.jpg`;
    if (DEMO) blobs[ruta] = f.blob;
    else {
      const { error } = await E.sb.storage.from("campo").upload(ruta, f.blob,
        { contentType: "image/jpeg", upsert: false });
      // Si ya estaba (un envío anterior se cortó después de subirla), vale.
      if (error && !/exist|duplicate|409/i.test(`${error.message} ${error.statusCode || ""}`)) throw error;
    }
    fotos.push({ ruta, nota: f.nota || "" });
  }
  const fila = { id: it.id, obra_id: it.obra_id, tipo: it.tipo, fecha: it.fecha,
                 frente: it.frente, hoja: it.hoja || "", datos: it.datos, fotos };
  if (DEMO) {
    const viejo = (await IDB.todo("demo")).find((x) => x.id === it.id);
    await IDB.poner("demo", { ...(viejo || {}), ...fila, estado: "PENDIENTE", motivo: "",
      autor: E.perfil.nombre, creado: viejo?.creado || new Date().toISOString(),
      creado_por: E.usuario.id, _blobs: { ...(viejo?._blobs || {}), ...blobs } });
    return;
  }
  if (it.modo === "editar") {
    const { data, error } = await E.sb.from("campo")
      .update({ fecha: fila.fecha, frente: fila.frente, hoja: fila.hoja, datos: fila.datos, fotos })
      .eq("id", it.id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("Su usuario no tiene permiso para corregir ese registro.");
  } else {
    const { error } = await E.sb.from("campo").upsert(fila, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw error;
  }
}

// Solo: lo que espera señal. A mano («Enviar ahora»): también lo que falló,
// por si el fallo ya se arregló (un permiso que el administrador acaba de dar).
async function sincronizar(aMano = false) {
  if (E.sincronizando || !E.usuario) return;
  await leerBandeja();
  const items = E.bandeja.filter((x) => aMano || !x.error);
  if (!items.length) return;
  if (!DEMO && navigator.onLine === false) return;
  E.sincronizando = true;
  let enviados = 0;
  for (const it of items) {
    try {
      await enviarUno(it);
      await IDB.quitar("bandeja", it.id);
      delete it.error;
      enviados++;
    } catch (e) {
      if (esPermanente(e)) { it.error = mensajeError(e); await IDB.poner("bandeja", it); }
      else break;                 // sin señal: se reintenta después
    }
  }
  E.sincronizando = false;
  await leerBandeja();
  if (enviados) {
    E.aviso = enviados === 1 ? "Enviado a la nube." : `${enviados} registros enviados a la nube.`;
    E.campo = null;
  }
  pintar();
}
window.addEventListener("online", () => sincronizar());

/* ------------------------------------------------------------- leer --- */
async function cargarCampo(obra) {
  E.campo = { obra, lista: null, error: "", filtro: E.campo?.filtro || (puedeRevisar() ? "PENDIENTE" : "TODOS") };
  try {
    let lista;
    if (DEMO) lista = (await IDB.todo("demo")).filter((x) => x.obra_id === obra);
    else {
      const { data, error } = await E.sb.from("campo").select("*").eq("obra_id", obra)
        .order("fecha", { ascending: false }).limit(400);
      if (error) throw error;
      lista = data || [];
    }
    lista.sort((a, b) => (b.fecha + (b.creado || "")).localeCompare(a.fecha + (a.creado || "")));
    E.campo.lista = lista;
    localStorage.setItem("sisplan.campo." + obra, JSON.stringify(lista.map((x) => ({ ...x, _blobs: undefined }))));
  } catch (e) {
    const c = JSON.parse(localStorage.getItem("sisplan.campo." + obra) || "null");
    E.campo.lista = c || [];
    E.campo.error = c ? "Sin conexión: enseñando lo último que se vio." : mensajeError(e);
  }
  await leerBandeja();
}

/* ---------------------------------------------------------- pantallas --- */
const CHIP_ESTADO = {
  PENDIENTE: '<span class="chip pend">Por revisar</span>',
  ACEPTADO: '<span class="chip ok">Aceptado</span>',
  RECHAZADO: '<span class="chip mal">Rechazado</span>',
};

function resumenDe(r) {
  const d = r.datos || {};
  if (r.tipo === "VOLQUETA") {
    const vol = (Number(d.capacidad) || 0) * (Number(d.viajes) || 0);
    return `${esc(d.placa || "")} · ${esc(d.material || "")} · ${num(vol, 1)} m³ (${esc(d.viajes || 0)} viaje${Number(d.viajes) === 1 ? "" : "s"})`;
  }
  if (r.tipo === "TRAMO") {
    return `${esc(r.hoja)} · ${esc(d.sector || "")} · ${esc(d.manzana || d.referencia_principal || "")}`;
  }
  return esc(String(d.actividades || "").slice(0, 90));
}

function vistaCampo(id) {
  const o = E.obras.find((x) => x.obra_id === id);
  if (!E.campo || E.campo.obra !== id) {
    cargarCampo(id).then(pintar);
    return `<div class="cargando">Cargando…</div>`;
  }
  const C = E.campo;
  const hojas = o?.formulario?.hojas || [];
  let h = "";
  if (E.aviso) { h += `<div class="exito-banda">${esc(E.aviso)}</div>`; E.aviso = ""; }
  if (puedeSubir()) h += `<div class="botones-campo">
      <button class="boton" data-accion="nuevo" data-t="DIARIO">${ICONO_CAMPO.DIARIO}<span>Reporte diario</span></button>
      <button class="boton" data-accion="nuevo" data-t="VOLQUETA">${ICONO_CAMPO.VOLQUETA}<span>Volqueta</span></button>
      <button class="boton" data-accion="nuevo" data-t="TRAMO" ${hojas.length ? "" : "disabled"}>${ICONO_CAMPO.TRAMO}<span>Tramo</span></button>
    </div>`;
  if (puedeSubir() && !hojas.length) h += `<p class="tenue">Para subir tramos, el planillador tiene que publicar la obra desde el programa (menú Nube).</p>`;
  const mias = E.bandeja.filter((x) => x.obra_id === id);
  if (mias.length) {
    const malos = mias.filter((x) => x.error);
    h += `<div class="aviso-banda"><b>${mias.length} sin enviar</b> — se guardaron en el teléfono y se envían solos cuando haya señal.
      ${malos.length ? `<br>${malos.length} no se pudieron enviar: ${esc(malos[0].error)}` : ""}
      <button class="boton sec" style="margin-top:8px" data-accion="sincronizar" ${E.sincronizando ? "disabled" : ""}>${E.sincronizando ? "Enviando…" : "Enviar ahora"}</button></div>`;
    h += `<div class="lista">` + mias.map((r) => itemCampo(r, true)).join("") + `</div>`;
  }
  if (C.error) h += `<div class="aviso-banda">${esc(C.error)}</div>`;
  const filtros = puedeRevisar() || veTodo()
    ? [["PENDIENTE", "Por revisar"], ["RECHAZADO", "Rechazados"], ["TODOS", "Todos"]]
    : [["TODOS", "Lo mío"], ["RECHAZADO", "Rechazados"]];
  h += `<div class="selector">${filtros.map(([k, t]) => {
    const n = k === "TODOS" ? C.lista.length : C.lista.filter((x) => x.estado === k).length;
    return `<button class="${C.filtro === k ? "activo" : ""}" data-accion="filtro-campo" data-f="${k}">${t} (${n})</button>`;
  }).join("")}</div>`;
  const vis = C.lista.filter((x) => C.filtro === "TODOS" || x.estado === C.filtro);
  if (!vis.length) {
    h += `<div class="tarjeta"><div class="sub">${C.filtro === "PENDIENTE" ? "Nada por revisar." :
      C.filtro === "RECHAZADO" ? "Nada rechazado." : "Todavía no hay nada subido en esta obra."}</div></div>`;
  } else {
    let dia = "";
    let abierto = false;
    for (const r of vis) {
      if (r.fecha !== dia) {
        if (abierto) h += `</div>`;
        dia = r.fecha;
        h += `<div class="seccion">${esc(fecha(dia))}</div><div class="lista">`;
        abierto = true;
      }
      h += itemCampo(r, false);
    }
    if (abierto) h += `</div>`;
  }
  return h;
}

function itemCampo(r, local) {
  const nf = (r.fotos || []).length;
  return `<button class="item item-btn" data-accion="ver" data-id="${esc(r.id)}">
    <span class="icono-tipo">${ICONO_CAMPO[r.tipo]}</span>
    <div class="cuerpo"><div class="t1">${esc(TIPOS[r.tipo]?.nombre)}${r.frente ? ` · Frente ${esc(r.frente)}` : ""}</div>
      <div class="t2">${resumenDe(r)}</div>
      <div class="t2">${local ? "en el teléfono" : esc(r.autor || "")}${nf ? ` · ${nf} foto${nf > 1 ? "s" : ""}` : ""}</div></div>
    <div>${local ? `<span class="chip ${r.error ? "mal" : "info"}">${r.error ? "Error" : "Sin enviar"}</span>` : CHIP_ESTADO[r.estado] || ""}</div>
  </button>`;
}

const ICONO_CAMPO = {
  DIARIO: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  VOLQUETA: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 15V8h10l2 3h6l2 4v2H2z"/><circle cx="6.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/></svg>',
  TRAMO: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 18 9 6h6l6 12"/><path d="M6 12h12"/></svg>',
  campo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

/* --------------------------------------------------------- ver uno --- */
function buscarRegistro(id) {
  return E.bandeja.find((x) => x.id === id) || E.campo?.lista?.find((x) => x.id === id);
}

function filasDatos(r, o) {
  const d = r.datos || {};
  const kv = (eti, val) => (val === undefined || val === null || val === "" ? "" : filaKV(eti, esc(val)));
  if (r.tipo === "DIARIO") {
    return kv("Clima", d.clima) + kv("Jornada", d.inicio || d.fin ? `${d.inicio || "?"} – ${d.fin || "?"}` : "") +
      kv("Obreros", d.obreros) + kv("Maestros", d.maestros) +
      ["equipos", "actividades", "materiales", "novedades"].filter((k) => d[k]).map((k) =>
        `<div class="texto-largo"><span class="eti">${{ equipos: "Equipos", actividades: "Actividades", materiales: "Materiales recibidos", novedades: "Novedades" }[k]}</span>${esc(d[k])}</div>`).join("");
  }
  if (r.tipo === "VOLQUETA") {
    const vol = (Number(d.capacidad) || 0) * (Number(d.viajes) || 0);
    return kv("Hora", d.hora) + kv("Placa", d.placa) + kv("Chofer", d.chofer) + kv("Material", d.material) +
      kv("Capacidad", d.capacidad ? `${num(d.capacidad, 2)} m³` : "") + kv("Viajes", d.viajes) +
      filaKV("Volumen", `<b>${num(vol, 2)} m³</b>`) + kv("Origen", d.origen) + kv("Destino", d.destino) +
      kv("Guía / ticket", d.guia) + kv("Nota", d.nota);
  }
  const hoja = (o?.formulario?.hojas || []).find((x) => x.hoja === r.hoja);
  const campos = hoja ? hoja.campos : Object.keys(d).map((k) => ({ clave: k, etiqueta: k }));
  return kv("Hoja", r.hoja) + campos.filter((c) => d[c.clave] !== undefined && d[c.clave] !== "" && d[c.clave] !== 0 && c.clave !== "fecha")
    .map((c) => kv(c.etiqueta, `${valorTramo(c, d[c.clave])}${c.unidad ? " " + c.unidad : ""}`)).join("");
}
// Los números como en el programa: coma decimal y 2 decimales; los enteros
// (cajas, horas) sin decimales.
function valorTramo(c, v) {
  if (c.tipo === "entero") return num(v, 0);
  if (c.tipo === "num" && v !== "" && !isNaN(Number(v))) return num(Number(v), 2);
  return v;
}

function vistaVer(id, rid) {
  const o = E.obras.find((x) => x.obra_id === id);
  const r = buscarRegistro(rid);
  if (!r) return `<div class="tarjeta"><div class="sub">Ese registro ya no está en la lista.</div></div>`;
  const local = E.bandeja.includes(r);
  const d = r.datos || {};
  let h = `<div class="tarjeta"><div class="fila"><h2 style="margin:0">${esc(TIPOS[r.tipo].nombre)}</h2>
      ${local ? '<span class="chip info">Sin enviar</span>' : CHIP_ESTADO[r.estado] || ""}</div>
    ${filaKV("Fecha", esc(fecha(r.fecha)))}${r.frente ? filaKV("Frente", esc(r.frente)) : ""}
    ${!local ? filaKV("Subido por", esc(r.autor || "")) : ""}
    ${filasDatos(r, o)}
    ${d.ubicacion?.lat ? filaKV("Ubicación", `<a href="https://maps.google.com/?q=${Number(d.ubicacion.lat)},${Number(d.ubicacion.lon)}" target="_blank" rel="noopener">ver en el mapa (±${num(d.ubicacion.precision || 0, 0)} m)</a>`) : ""}
    ${r.estado === "RECHAZADO" && r.motivo ? `<div class="error" style="margin-top:10px"><b>Motivo del rechazo:</b> ${esc(r.motivo)}</div>` : ""}
    ${r.revisor ? `<p class="tenue">${r.estado === "ACEPTADO" ? "Aceptado" : "Revisado"} por ${esc(r.revisor)} ${esc(hace(r.revisado))}.</p>` : ""}
    ${r.archivado ? `<p class="tenue">Las fotos ya solo están en el PC (carpeta del campo de la obra).</p>` : ""}
    ${r.error ? `<div class="error">${esc(r.error)}</div>` : ""}
  </div>`;
  const fotos = r.fotos || [];
  if (fotos.length) {
    h += `<div class="seccion">Fotos</div><div class="galeria">` + fotos.map((f, i) => {
      const src = f.blob ? (E.fotosURL["local:" + r.id + i] ||= URL.createObjectURL(f.blob)) : E.fotosURL[f.ruta];
      return `<figure>${src ? `<a href="${src}" target="_blank"><img src="${src}" alt=""></a>` :
        `<div class="foto-carga" data-ruta="${esc(f.ruta)}">${r.archivado ? "En el PC" : "Cargando…"}</div>`}
        ${f.nota ? `<figcaption>${esc(f.nota)}</figcaption>` : ""}</figure>`;
    }).join("") + `</div>`;
    if (!r.archivado) {
      const faltan = fotos.filter((f) => f.ruta && !f.blob && !E.fotosURL[f.ruta]);
      if (faltan.length) Promise.all(faltan.map((f) => urlFoto(f.ruta, r).catch(() => null))).then(() => {
        if (location.hash.includes(rid)) pintar();
      });
    }
  }
  const mio = local || r.creado_por === E.usuario?.id;
  if (!local && puedeRevisar() && r.estado === "PENDIENTE" && !DEMO_SOLO_LECTURA()) {
    h += `<div class="tarjeta"><h2>Revisión</h2>
      <button class="boton" data-accion="aceptar" data-id="${esc(r.id)}" style="margin-bottom:10px">Aceptar</button>
      <label class="campo"><span>Motivo del rechazo (lo lee el residente)</span><textarea id="motivo" rows="2"></textarea></label>
      <button class="boton peligro" data-accion="rechazar" data-id="${esc(r.id)}">Rechazar</button></div>`;
  }
  if (mio && (local || r.estado !== "ACEPTADO")) {
    h += `<button class="boton sec" data-accion="corregir" data-id="${esc(r.id)}" style="margin-bottom:10px">Corregir</button>`;
  }
  if (local) h += `<button class="boton peligro" data-accion="descartar" data-id="${esc(r.id)}">Descartar (no enviar)</button>`;
  return h;
}
const DEMO_SOLO_LECTURA = () => false;

async function decidir(rid, estado) {
  const motivo = estado === "RECHAZADO" ? (document.getElementById("motivo")?.value || "").trim() : "";
  if (estado === "RECHAZADO" && !motivo) { alert("Escriba el motivo: el residente tiene que saber qué corregir."); return; }
  try {
    if (DEMO) {
      const r = (await IDB.todo("demo")).find((x) => x.id === rid);
      Object.assign(r, { estado, motivo, revisor: E.perfil.nombre, revisado: new Date().toISOString() });
      await IDB.poner("demo", r);
    } else {
      const { data, error } = await E.sb.from("campo").update({ estado, motivo }).eq("id", rid).select("id");
      if (error) throw error;
      if (!data || !data.length) throw new Error("Su usuario no tiene permiso para eso.");
    }
    E.aviso = estado === "ACEPTADO" ? "Aceptado." : "Rechazado: el residente verá el motivo.";
    E.campo = null;
    history.back();
  } catch (e) { alert(mensajeError(e)); }
}

/* ------------------------------------------------------ el formulario --- */
function abrirFormulario(obra, tipo, base) {
  const o = E.obras.find((x) => x.obra_id === obra);
  const hojas = o?.formulario?.hojas || [];
  E.form = {
    obra, tipo, id: base?.id || uuid(), modo: base ? (E.bandeja.includes(base) ? base.modo : "editar") : "nuevo",
    // La hoja: la del registro, la última que usó en esta obra, o la que más
    // tramos tiene (AASSDATOS en el G3), no la primera por orden alfabético.
    hoja: base?.hoja || [localStorage.getItem("sisplan.hoja." + obra)].find((h) => hojas.some((x) => x.hoja === h)) ||
      hojas.slice().sort((a, b) => (b.tramos || 0) - (a.tramos || 0))[0]?.hoja || "",
    datos: { ...(base?.datos || {}) },
    fecha: base?.fecha || hoyISO(),
    frente: base?.frente ?? (E.ultimoFrente || ""),
    fotos: (base?.fotos || []).map((f, i) => ({ ...f, n: f.n || Number((f.ruta || "").match(/-(\d+)\.jpg$/)?.[1]) || i + 1 })),
    error: "",
  };
  if (tipo === "VOLQUETA") {
    E.form.datos.capacidad ??= 8;
    E.form.datos.viajes ??= 1;
  }
  if (tipo === "TRAMO" && !base) {
    E.form.datos.responsable = E.perfil?.nombre || "";
  }
}

function inputCampo(clave, etiqueta, valor, tipo = "text", extra = "") {
  return `<label class="campo"><span>${esc(etiqueta)}</span><input name="${esc(clave)}" type="${tipo}" value="${esc(valor ?? "")}" ${extra}></label>`;
}
function textoLargo(clave, etiqueta, valor, extra = "") {
  return `<label class="campo"><span>${esc(etiqueta)}</span><textarea name="${esc(clave)}" rows="3" ${extra}>${esc(valor ?? "")}</textarea></label>`;
}
function seleccion(clave, etiqueta, valor, opciones) {
  return `<label class="campo"><span>${esc(etiqueta)}</span><select name="${esc(clave)}">
    <option value=""></option>${opciones.map((x) => `<option ${x === valor ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>`;
}

function camposTramo(o) {
  const F = E.form, d = F.datos;
  const hojas = o?.formulario?.hojas || [];
  const hoja = hojas.find((x) => x.hoja === F.hoja) || hojas[0];
  if (!hoja) return `<div class="error">La obra no tiene hojas publicadas.</div>`;
  const sug = o.formulario.sugerencias || {};
  let h = hojas.length > 1 ? `<label class="campo"><span>Hoja de la matriz</span><select name="_hoja">${hojas.map((x) =>
    `<option value="${esc(x.hoja)}" ${x.hoja === hoja.hoja ? "selected" : ""}>${esc(x.hoja)} (${x.esquema === "AAPP" ? "agua potable" : "alcantarillado"}, ${num(x.tramos || 0, 0)} tramos)</option>`).join("")}</select></label>` : "";
  const grupos = [];
  for (const c of hoja.campos) {
    let g = grupos.find((x) => x.nombre === c.grupo);
    if (!g) grupos.push((g = { nombre: c.grupo, campos: [] }));
    g.campos.push(c);
  }
  for (const g of grupos) {
    const primero = g.nombre === "Identificación";
    const llenos = g.campos.filter((c) => d[c.clave] !== undefined && d[c.clave] !== "" && Number(d[c.clave]) !== 0).length;
    h += `<details class="grupo" ${primero || llenos ? "open" : ""}><summary>${esc(g.nombre)}${llenos ? ` <span class="chip info">${llenos}</span>` : ""}</summary>`;
    for (const c of g.campos) {
      const obl = OBLIGATORIOS_TRAMO.includes(c.clave);
      const et = c.etiqueta + (c.unidad ? ` (${c.unidad})` : "") + (obl ? " *" : "");
      if (c.clave === "fecha") { h += inputCampo("fecha", et, F.fecha, "date", "required"); continue; }
      if (c.clave === "frente") { h += inputCampo("frente", et, F.frente, "number", 'inputmode="numeric" min="0" step="1"'); continue; }
      if (c.tipo === "texto") {
        const lista = sug[c.clave] ? `list="sug-${esc(c.clave)}"` : "";
        h += inputCampo(c.clave, et, d[c.clave], "text", lista + ' autocapitalize="characters"');
        if (sug[c.clave]) h += `<datalist id="sug-${esc(c.clave)}">${sug[c.clave].map((v) => `<option value="${esc(v)}">`).join("")}</datalist>`;
      } else {
        const paso = c.tipo === "entero" ? 'step="1" inputmode="numeric"' : 'step="any" inputmode="decimal"';
        h += inputCampo(c.clave, et, d[c.clave] === 0 ? "" : d[c.clave], "number", paso);
      }
    }
    h += `</details>`;
  }
  return h;
}

function vistaFormulario(id) {
  const F = E.form;
  if (!F || F.obra !== id) { ir(`#/obra/${encodeURIComponent(id)}/campo`); return ""; }
  const o = E.obras.find((x) => x.obra_id === id);
  const d = F.datos;
  let h = `<form id="f-campo" novalidate>`;
  if (F.tipo !== "TRAMO") {
    h += `<div class="rejilla-2">${inputCampo("fecha", "Fecha", F.fecha, "date", "required")}
      ${inputCampo("frente", "Frente", F.frente, "number", 'inputmode="numeric" min="0" step="1"')}</div>`;
  }
  if (F.tipo === "DIARIO") {
    h += seleccion("clima", "Clima", d.clima, CLIMAS) +
      `<div class="rejilla-2">${inputCampo("inicio", "Inicio de jornada", d.inicio, "time")}${inputCampo("fin", "Fin de jornada", d.fin, "time")}</div>
       <div class="rejilla-2">${inputCampo("obreros", "Obreros", d.obreros, "number", 'inputmode="numeric" min="0"')}${inputCampo("maestros", "Maestros", d.maestros, "number", 'inputmode="numeric" min="0"')}</div>` +
      textoLargo("actividades", "Actividades del día *", d.actividades) +
      textoLargo("equipos", "Equipos y maquinaria", d.equipos) +
      textoLargo("materiales", "Materiales recibidos", d.materiales) +
      textoLargo("novedades", "Novedades (lluvia, daños, visitas, paralizaciones)", d.novedades);
  } else if (F.tipo === "VOLQUETA") {
    const vol = (Number(d.capacidad) || 0) * (Number(d.viajes) || 0);
    h += `<div class="rejilla-2">${inputCampo("hora", "Hora", d.hora, "time")}${inputCampo("placa", "Placa *", d.placa, "text", 'autocapitalize="characters" list="sug-placa"')}</div>
      <datalist id="sug-placa">${[...new Set((E.campo?.lista || []).filter((x) => x.tipo === "VOLQUETA").map((x) => x.datos?.placa).filter(Boolean))].map((v) => `<option value="${esc(v)}">`).join("")}</datalist>` +
      inputCampo("chofer", "Chofer", d.chofer, "text", 'autocapitalize="words"') +
      seleccion("material", "Material *", d.material, MATERIALES) +
      `<div class="rejilla-2">${inputCampo("capacidad", "Capacidad (m³) *", d.capacidad, "number", 'step="any" inputmode="decimal" min="0"')}
        ${inputCampo("viajes", "Viajes *", d.viajes, "number", 'inputmode="numeric" min="1" step="1"')}</div>
      <div class="tarjeta volumen"><span class="eti">Volumen</span><b id="volumen">${num(vol, 2)} m³</b></div>` +
      inputCampo("origen", "Origen (calle, manzana, pozo)", d.origen) +
      inputCampo("destino", "Destino (botadero, mina)", d.destino) +
      inputCampo("guia", "N.º de guía o ticket", d.guia) +
      textoLargo("nota", "Nota", d.nota);
  } else {
    h += camposTramo(o);
  }
  h += `<div class="seccion">Fotos${F.tipo === "VOLQUETA" ? " (la guía, la volqueta cargada)" : ""}</div>
    <div id="fotos">${pintarFotos()}</div>
    <div class="rejilla-2">
      <label class="boton sec boton-archivo">${ICONO_CAMPO.campo} Tomar foto<input type="file" accept="image/*" capture="environment" data-accion="foto"></label>
      <label class="boton sec boton-archivo">Galería<input type="file" accept="image/*" multiple data-accion="foto"></label>
    </div>
    <div id="ubicacion" class="tenue" style="margin:10px 0">${pintarUbicacion()}</div>
    ${F.error ? `<div class="error" role="alert">${esc(F.error)}</div>` : ""}
    <button class="boton" type="submit" ${F.ocupado ? "disabled" : ""}>${F.ocupado ? "Guardando…" : F.modo === "editar" ? "Guardar la corrección" : "Guardar y enviar"}</button>
    <p class="tenue" style="text-align:center">Sin señal se guarda en el teléfono y se envía solo después.</p>
  </form>`;
  return h;
}

function pintarFotos() {
  const F = E.form;
  if (!F.fotos.length) return `<p class="tenue">Sin fotos todavía.</p>`;
  return `<div class="galeria editable">` + F.fotos.map((f, i) => {
    const src = f.blob ? (f.url ||= URL.createObjectURL(f.blob)) : E.fotosURL[f.ruta] || "";
    return `<figure>${src ? `<img src="${src}" alt="">` : `<div class="foto-carga">Foto ${f.n}</div>`}
      <button type="button" class="quitar" data-accion="quitar-foto" data-i="${i}" aria-label="Quitar">×</button>
      <input class="nota-foto" data-i="${i}" placeholder="Nota de la foto" value="${esc(f.nota || "")}"></figure>`;
  }).join("") + `</div>`;
}

function pintarUbicacion() {
  const u = E.form.datos.ubicacion;
  if (u?.lat) return `📍 Ubicación agregada (±${num(u.precision || 0, 0)} m). <button type="button" class="enlace" data-accion="sin-ubicacion">Quitar</button>`;
  return `<button type="button" class="enlace" data-accion="ubicacion">📍 Agregar la ubicación del GPS</button>`;
}

function leerFormulario() {
  const F = E.form, f = document.getElementById("f-campo");
  if (!f) return;
  const o = E.obras.find((x) => x.obra_id === F.obra);
  const hoja = (o?.formulario?.hojas || []).find((x) => x.hoja === F.hoja);
  const tipos = {};
  if (hoja) for (const c of hoja.campos) tipos[c.clave] = c.tipo;
  for (const el of f.querySelectorAll("[name]")) {
    const k = el.name, v = el.value;
    if (k === "fecha") F.fecha = v;
    else if (k === "frente") F.frente = v === "" ? "" : parseInt(v, 10);
    else if (k === "_hoja") F.hoja = v;
    else if (el.type === "number") F.datos[k] = v === "" ? (F.tipo === "TRAMO" ? 0 : "") : Number(v);
    else F.datos[k] = v.trim();
  }
  for (const el of f.querySelectorAll(".nota-foto")) F.fotos[+el.dataset.i].nota = el.value.trim();
}

function validar() {
  const F = E.form, d = F.datos;
  if (!F.fecha) return "Falta la fecha.";
  if (F.fecha > hoyISO()) return "La fecha no puede ser futura.";
  if (F.tipo === "DIARIO" && !d.actividades) return "Escriba las actividades del día.";
  if (F.tipo === "VOLQUETA") {
    if (!d.placa) return "Falta la placa.";
    if (!d.material) return "Elija el material.";
    if (!(Number(d.capacidad) > 0)) return "La capacidad tiene que ser mayor que cero.";
    if (!(Number(d.viajes) >= 1)) return "Al menos un viaje.";
  }
  if (F.tipo === "TRAMO") {
    const falta = OBLIGATORIOS_TRAMO.filter((k) => k === "fecha" ? !F.fecha : k === "frente" ? !F.frente : !d[k]);
    if (falta.length) return "Falta: " + falta.join(", ") + ".";
    if (!UNA_REFERENCIA.some((k) => String(d[k] || "").trim())) return "Falta al menos una referencia o la manzana.";
  }
  return "";
}

async function guardarFormulario() {
  leerFormulario();
  const F = E.form;
  F.error = validar();
  if (F.error) { pintar(); window.scrollTo(0, document.body.scrollHeight); return; }
  if (F.tipo === "TRAMO") { F.datos.fecha = F.fecha; F.datos.frente = F.frente; }
  const it = {
    id: F.id, obra_id: F.obra, tipo: F.tipo, fecha: F.fecha,
    frente: F.frente === "" ? null : Number(F.frente), hoja: F.tipo === "TRAMO" ? F.hoja : "",
    datos: F.datos, fotos: F.fotos.map(({ n, blob, ruta, nota }) => ({ n, blob, ruta, nota })),
    modo: F.modo, correo: E.usuario.email, guardado: new Date().toISOString(),
  };
  F.ocupado = true; pintar();
  try {
    await IDB.poner("bandeja", it);
  } catch (e) {
    F.ocupado = false; F.error = "No se pudo guardar en el teléfono: " + mensajeError(e); pintar(); return;
  }
  E.ultimoFrente = it.frente ?? "";
  if (it.hoja) localStorage.setItem("sisplan.hoja." + it.obra_id, it.hoja);
  E.form = null;
  E.aviso = "Guardado en el teléfono. Enviando…";
  await leerBandeja();
  ir(`#/obra/${encodeURIComponent(it.obra_id)}/campo`);
  sincronizar();
}

/* ------------------------------------------------------------ eventos --- */
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-accion]");
  if (!b) return;
  const r = ruta();
  switch (b.dataset.accion) {
    case "nuevo":
      abrirFormulario(r.id, b.dataset.t, null);
      ir(`#/obra/${encodeURIComponent(r.id)}/nuevo/${b.dataset.t}`);
      break;
    case "ver": ir(`#/obra/${encodeURIComponent(r.id)}/ver/${b.dataset.id}`); window.scrollTo(0, 0); break;
    case "filtro-campo": E.campo.filtro = b.dataset.f; pintar(); break;
    case "sincronizar": sincronizar(true); break;
    case "aceptar": decidir(b.dataset.id, "ACEPTADO"); break;
    case "rechazar": decidir(b.dataset.id, "RECHAZADO"); break;
    case "corregir": {
      const reg = buscarRegistro(b.dataset.id);
      abrirFormulario(r.id, reg.tipo, reg);
      ir(`#/obra/${encodeURIComponent(r.id)}/nuevo/${reg.tipo}`);
      break;
    }
    case "descartar":
      if (confirm("¿Descartar este registro? Se borra del teléfono y no se envía.")) {
        await IDB.quitar("bandeja", b.dataset.id); await leerBandeja();
        ir(`#/obra/${encodeURIComponent(r.id)}/campo`);
      }
      break;
    case "quitar-foto":
      leerFormulario(); E.form.fotos.splice(+b.dataset.i, 1);
      document.getElementById("fotos").innerHTML = pintarFotos();
      break;
    case "ubicacion":
      if (!navigator.geolocation) { alert("Este teléfono no da la ubicación."); break; }
      b.textContent = "Buscando la ubicación…";
      navigator.geolocation.getCurrentPosition((p) => {
        E.form.datos.ubicacion = { lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6), precision: Math.round(p.coords.accuracy) };
        document.getElementById("ubicacion").innerHTML = pintarUbicacion();
      }, () => {
        document.getElementById("ubicacion").innerHTML = pintarUbicacion();
        alert("No se pudo obtener la ubicación (¿permiso negado o sin GPS?). Se puede guardar sin ella.");
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
      break;
    case "sin-ubicacion":
      delete E.form.datos.ubicacion;
      document.getElementById("ubicacion").innerHTML = pintarUbicacion();
      break;
  }
});

document.addEventListener("submit", (ev) => {
  if (ev.target.id !== "f-campo") return;
  ev.preventDefault();
  guardarFormulario();
});

document.addEventListener("input", (ev) => {
  if (!E.form || !ev.target.closest("#f-campo")) return;
  const n = ev.target.name;
  if (E.form.tipo === "VOLQUETA" && (n === "capacidad" || n === "viajes")) {
    leerFormulario();
    const v = (Number(E.form.datos.capacidad) || 0) * (Number(E.form.datos.viajes) || 0);
    const el = document.getElementById("volumen");
    if (el) el.textContent = num(v, 2) + " m³";
  }
});

document.addEventListener("change", async (ev) => {
  const el = ev.target;
  if (el.name === "_hoja" && E.form) { leerFormulario(); pintar(); return; }
  if (el.dataset.accion !== "foto" || !E.form) return;
  leerFormulario();
  const archivos = [...(el.files || [])];
  el.value = "";
  const cont = document.getElementById("fotos");
  if (cont) cont.insertAdjacentHTML("beforeend", `<p class="tenue" id="preparando">Preparando ${archivos.length} foto${archivos.length > 1 ? "s" : ""}…</p>`);
  for (const a of archivos) {
    try {
      const blob = await comprimir(a, selloFoto(E.form.tipo, a.lastModified));
      const n = Math.max(0, ...E.form.fotos.map((f) => f.n || 0)) + 1;
      E.form.fotos.push({ n, blob, nota: "" });
    } catch (e) { alert(mensajeError(e)); }
  }
  if (document.getElementById("fotos")) document.getElementById("fotos").innerHTML = pintarFotos();
});
