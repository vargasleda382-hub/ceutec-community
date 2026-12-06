// =====================================================================
//  Ceutec Community · modo en línea (servidor propio en Railway)
//  Cuando la app se abre desde el servidor (servidor.js), config.js trae
//  window.CEUTEC_SERVIDOR y todo se guarda allá: así se ven los mismos
//  usuarios, publicaciones y chats en cualquier teléfono, tablet o
//  computadora. Si no (archivo local o GitHub Pages), funciona local.
//
//  La app sigue trabajando igual por dentro (estudiantes, contenidos,
//  mensajes... y el grafo con la clase Grafo). Este archivo solo:
//    1) descarga los datos del servidor y arma esas variables
//       (los seguidores se cargan en el grafo con union e ingresarPeso);
//    2) cada vez que la app guarda, compara con lo último que había en
//       el servidor y le manda solo lo que cambió;
//    3) escucha los avisos en vivo del servidor (mensajes, likes...).
// =====================================================================

const SERVIDOR = window.CEUTEC_SERVIDOR || null;
const EN_LINEA = SERVIDOR !== null;
const API = SERVIDOR ? (SERVIDOR.api || "") : "";
const CLAVE_TOKEN = "ceutecToken";
const TABLAS_NUBE = ["perfiles", "seguimientos", "solicitudes", "contenidos", "likes", "comentarios", "guardados", "notificaciones", "mensajes"];

let instantaneaNube = null;   // lo último que se sabe que hay en el servidor (filas por tabla)
let colaNube = Promise.resolve();
let subidaPendiente = false;
let recargaPendiente = null;
let primeraCargaNube = true;
let cambiosLocales = 0;       // cuenta los cambios hechos aquí, para no pisarlos con una recarga a medias
let firmaLocal = "";

function tokenNube() { return localStorage.getItem(CLAVE_TOKEN) || ""; }

async function api(ruta, opciones) {
    opciones = opciones || {};
    const cabeceras = Object.assign({}, opciones.headers || {});
    if (tokenNube()) cabeceras.Authorization = "Bearer " + tokenNube();
    let cuerpo = opciones.body;
    if (cuerpo !== undefined && !(cuerpo instanceof Blob)) {
        cabeceras["Content-Type"] = "application/json";
        cuerpo = JSON.stringify(cuerpo);
    }
    let r;
    try {
        r = await fetch(API + ruta, { method: opciones.method || (cuerpo !== undefined ? "POST" : "GET"), headers: cabeceras, body: cuerpo });
    } catch (e) {
        throw { mensaje: "No hay conexión con el servidor. Revisa tu internet.", estado: 0 };
    }
    let datos = {};
    try { datos = await r.json(); } catch (e) { }
    if (!r.ok) {
        if (r.status === 401 && ruta !== "/api/ingresar") sesionVencida();
        throw { mensaje: datos.error || "Error " + r.status, campo: datos.campo, estado: r.status };
    }
    return datos;
}

function claveComentario(c, k) { return k.id || (c.id + "|" + k.autor + "|" + k.fecha); }
function claveMensaje(m) { return m.id || (m.de + "|" + m.fecha); }

// Las variables de la app convertidas a filas de cada tabla
function filasLocales() {
    const f = {};
    TABLAS_NUBE.forEach(function (t) { f[t] = {}; });
    Object.keys(estudiantes).forEach(function (u) {
        const e = estudiantes[u];
        f.perfiles[u] = { usuario: u, nombre: e.nombre || "", carrera: e.carrera || "", bio: e.bio || "", privada: !!e.privada, foto: e.foto || "", color: e.color || "#212529" };
        siguiendoDe(u).forEach(function (b) {
            f.seguimientos[u + ">" + b] = { seguidor: u, seguido: b, fecha: Number(grafo.vertices[SIGUE + u][SEGUIDOR + b]) || 0 };
        });
    });
    solicitudes.forEach(function (s) { f.solicitudes[s.de + ">" + s.para] = { de: s.de, para: s.para }; });
    contenidos.forEach(function (c) {
        f.contenidos[c.id] = {
            id: c.id, autor: c.autor, tipo: c.tipo, media: c.media || "imagen", url: c.url || "", youtube: c.youtube || "",
            descargable: c.descargable !== false, texto: c.texto || "", fecha: c.fecha
        };
        (c.likes || []).forEach(function (u) { f.likes[c.id + ">" + u] = { contenido: c.id, usuario: u }; });
        (c.comentarios || []).forEach(function (k) {
            const id = claveComentario(c, k);
            f.comentarios[id] = { id: id, contenido: c.id, autor: k.autor, texto: k.texto, fecha: k.fecha };
        });
    });
    if (activo !== "" && estudiantes[activo]) {
        (estudiantes[activo].guardados || []).forEach(function (id) { f.guardados[activo + ">" + id] = { usuario: activo, contenido: id }; });
    }
    notificaciones.forEach(function (n) {
        f.notificaciones[n.id] = { id: n.id, para: n.para, de: n.de, tipo: n.tipo, contenido: n.contenido || "", texto: n.texto || "", fecha: n.fecha, leida: !!n.leida };
    });
    mensajes.forEach(function (m) {
        const id = claveMensaje(m);
        f.mensajes[id] = { id: id, de: m.de, para: m.para, texto: m.texto, fecha: m.fecha, leido: !!m.leido };
    });
    return f;
}

// Qué filas puedo cambiar yo (el servidor lo vuelve a revisar)
function esMiFila(tabla, fila, operacion) {
    const yo = activo;
    switch (tabla) {
        case "perfiles": return operacion === "cambio" && fila.usuario === yo;
        case "seguimientos": return operacion !== "cambio" && (fila.seguidor === yo || fila.seguido === yo);
        case "solicitudes": return operacion !== "cambio" && (fila.de === yo || fila.para === yo);
        case "contenidos": return fila.autor === yo;
        case "likes": return operacion !== "cambio" && fila.usuario === yo;
        case "comentarios":
            if (operacion === "alta") return fila.autor === yo;
            if (operacion === "baja") {
                const c = instantaneaNube.contenidos[fila.contenido];
                return fila.autor === yo || (c && c.autor === yo);
            }
            return false;
        case "guardados": return operacion !== "cambio" && fila.usuario === yo;
        case "notificaciones":
            if (operacion === "alta") return fila.de === yo;
            if (operacion === "cambio") return fila.para === yo;
            return fila.de === yo || fila.para === yo;
        case "mensajes":
            if (operacion === "alta") return fila.de === yo;
            if (operacion === "cambio") return fila.para === yo;
            return false;
    }
    return false;
}

// Manda al servidor solo lo que cambió desde la última vez
async function subirCambiosNube() {
    if (!EN_LINEA || instantaneaNube === null || activo === "") return;
    const ahora = filasLocales();
    const antes = instantaneaNube;
    const paquete = { altas: {}, cambios: {}, bajas: {} };
    let hay = false;
    TABLAS_NUBE.forEach(function (t) {
        paquete.altas[t] = []; paquete.cambios[t] = []; paquete.bajas[t] = [];
        Object.keys(ahora[t]).forEach(function (k) {
            const fila = ahora[t][k];
            if (!(k in antes[t])) {
                if (esMiFila(t, fila, "alta")) { paquete.altas[t].push(fila); hay = true; }
            } else if (JSON.stringify(antes[t][k]) !== JSON.stringify(fila)) {
                if (esMiFila(t, fila, "cambio")) { paquete.cambios[t].push(fila); hay = true; }
            }
        });
        Object.keys(antes[t]).forEach(function (k) {
            if (!(k in ahora[t]) && esMiFila(t, antes[t][k], "baja")) { paquete.bajas[t].push(antes[t][k]); hay = true; }
        });
    });
    if (!hay) return;
    try {
        await api("/api/cambios", { body: paquete });
        instantaneaNube = ahora;
    } catch (error) {
        console.error("Servidor:", error);
        mostrarMensaje("No se pudo guardar: " + error.mensaje + ". Se recargan los datos.", true);
        programarRecargaNube(0);
    }
}

// guardar() de la app llama aquí: los cambios se mandan en orden, uno detrás de otro
function programarSubidaNube() {
    if (!EN_LINEA || instantaneaNube === null) return;
    const firma = JSON.stringify(filasLocales());
    if (firma !== firmaLocal) {
        firmaLocal = firma;
        cambiosLocales++;
    }
    if (subidaPendiente) return;
    subidaPendiente = true;
    colaNube = colaNube.then(function () {
        subidaPendiente = false;
        return subirCambiosNube();
    });
}

// Descarga los datos del servidor y arma las variables de la app (y el grafo)
async function recargarNube() {
    if (!EN_LINEA || !tokenNube()) return;
    await colaNube; // primero terminar de mandar lo pendiente
    const version = cambiosLocales;
    let datos;
    try {
        datos = await api("/api/datos");
    } catch (e) {
        if (e.estado !== 401) mostrarMensaje(e.mensaje, true);
        return;
    }
    if (cambiosLocales !== version && !primeraCargaNube) {
        programarRecargaNube(300); // mientras se descargaba, la persona hizo algo: se manda primero
        return;
    }
    const yo = datos.yo.usuario;
    const vistos = {};
    mensajes.forEach(function (m) { vistos[claveMensaje(m)] = true; });

    estudiantes = {};
    datos.perfiles.forEach(function (p) {
        estudiantes[p.usuario] = { nombre: p.nombre, usuario: p.usuario, carrera: p.carrera, bio: p.bio, privada: p.privada, foto: p.foto, color: p.color, guardados: [] };
    });
    estudiantes[yo].correo = datos.yo.correo;
    estudiantes[yo].guardados = datos.guardados.map(function (g) { return g.contenido; });

    // Grafo: se vacía y se vuelve a armar SOLO con los métodos de la clase Grafo
    Object.keys(grafo.vertices).forEach(function (v) { grafo.borrarVertice(v); });
    datos.perfiles.forEach(function (p) {
        grafo.añadirVertice(SIGUE + p.usuario);
        grafo.añadirVertice(SEGUIDOR + p.usuario);
    });
    datos.seguimientos.forEach(function (s) {
        grafo.union(SIGUE + s.seguidor, SEGUIDOR + s.seguido);
        grafo.ingresarPeso(SIGUE + s.seguidor, SEGUIDOR + s.seguido, Number(s.fecha) || 1);
    });

    solicitudes = datos.solicitudes.map(function (s) { return { de: s.de, para: s.para }; });
    const porContenido = {};
    datos.contenidos.forEach(function (c) { porContenido[c.id] = { likes: [], comentarios: [] }; });
    datos.likes.forEach(function (l) { if (porContenido[l.contenido]) porContenido[l.contenido].likes.push(l.usuario); });
    datos.comentarios.slice().sort(function (a, b) { return a.fecha - b.fecha; }).forEach(function (k) {
        if (porContenido[k.contenido]) porContenido[k.contenido].comentarios.push({ id: k.id, autor: k.autor, texto: k.texto, fecha: Number(k.fecha) });
    });
    contenidos = datos.contenidos.map(function (c) {
        return {
            id: c.id, autor: c.autor, tipo: c.tipo, media: c.media, mediaId: "", url: c.url, youtube: c.youtube,
            descargable: c.descargable, texto: c.texto, fecha: Number(c.fecha),
            likes: porContenido[c.id].likes, comentarios: porContenido[c.id].comentarios
        };
    }).sort(function (a, b) { return a.fecha - b.fecha; });
    notificaciones = datos.notificaciones.map(function (n) {
        return { id: n.id, para: n.para, de: n.de, tipo: n.tipo, contenido: n.contenido, texto: n.texto, fecha: Number(n.fecha), leida: n.leida };
    });
    mensajes = datos.mensajes.map(function (m) {
        return { id: m.id, de: m.de, para: m.para, texto: m.texto, fecha: Number(m.fecha), leido: m.leido };
    });

    const eraPrimera = primeraCargaNube;
    primeraCargaNube = false;
    const cambioDeUsuario = activo !== yo;
    activo = yo;
    instantaneaNube = filasLocales();
    firmaLocal = JSON.stringify(instantaneaNube);

    if (eraPrimera || cambioDeUsuario) {
        verPerfil = activo;
        actualizarTodo();
        if (SIN_SESION.indexOf(pantalla) !== -1) mimostrar("inicio");
        prepararNotificaciones();
        escucharNube();
        return;
    }
    // Recargas siguientes: avisar mensajes nuevos y redibujar sin borrar lo que se esté escribiendo
    const nuevos = mensajes.filter(function (m) { return m.para === activo && !m.leido && !vistos[claveMensaje(m)]; });
    redibujarSinMolestar();
    nuevos.forEach(avisarMensaje);
}

function redibujarSinMolestar() {
    guardar(); // manda lo que haya cambiado al redibujar (por ejemplo, mensajes que quedaron leídos)
    actualizarBadge();
    const seccion = document.getElementById("seccion" + pantalla);
    const enfocado = document.activeElement;
    const escribiendo = enfocado && seccion && seccion.contains(enfocado) && /INPUT|TEXTAREA/.test(enfocado.tagName) && pantalla !== "chat";
    if (!escribiendo && ["crear", "cuenta", "tecnico", "red", "acceso"].indexOf(pantalla) === -1) {
        dibujarPantalla();
    }
    if (overlayDibujar === null) {
        dibujarLateral();
    }
}

function programarRecargaNube(espera) {
    if (!EN_LINEA || !tokenNube()) return;
    clearTimeout(recargaPendiente);
    recargaPendiente = setTimeout(function () {
        recargarNube().catch(function (e) { console.error("Servidor:", e); });
    }, espera === undefined ? 300 : espera);
}

// Avisos en vivo: el servidor dice "cambio" y la app vuelve a pedir los datos
let eventosNube = null;
let respaldoNube = null;

function escucharNube() {
    if (eventosNube || !tokenNube()) return;
    eventosNube = new EventSource(API + "/api/eventos?token=" + encodeURIComponent(tokenNube()));
    eventosNube.onmessage = function () { programarRecargaNube(); };
    eventosNube.onopen = function () { programarRecargaNube(0); }; // al reconectarse, ponerse al día
    if (respaldoNube === null) {
        // Respaldo por si la conexión en vivo se corta: revisar cada 20 segundos y al volver a la pestaña
        respaldoNube = setInterval(function () { if (document.visibilityState === "visible") programarRecargaNube(0); }, 20000);
        document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "visible") programarRecargaNube(0);
        });
    }
}

function dejarDeEscuchar() {
    if (eventosNube) eventosNube.close();
    eventosNube = null;
}

function sesionVencida() {
    if (!tokenNube()) return;
    localStorage.removeItem(CLAVE_TOKEN);
    dejarDeEscuchar();
    limpiarDatosNube();
    activo = "";
    verPerfil = "";
    actualizarTodo();
    mimostrar("acceso");
    mostrarMensaje("Tu sesión terminó. Inicia sesión otra vez.", true);
}

function limpiarDatosNube() {
    instantaneaNube = null;
    primeraCargaNube = true;
    estudiantes = {};
    solicitudes = [];
    notificaciones = [];
    contenidos = [];
    mensajes = [];
    Object.keys(grafo.vertices).forEach(function (v) { grafo.borrarVertice(v); });
}

// ---------- Cuentas ----------

async function iniciarNube() {
    if (tokenNube()) {
        await recargarNube();
        if (activo === "") {
            actualizarTodo();
            mimostrar("acceso");
        }
    } else {
        actualizarTodo();
        mimostrar("acceso");
    }
}

async function ingresarNube(usuarioOCorreo, clave) {
    try {
        const r = await api("/api/ingresar", { body: { usuario: usuarioOCorreo, clave: clave } });
        localStorage.setItem(CLAVE_TOKEN, r.token);
    } catch (e) {
        marcarError("loginClave", e.mensaje);
        return;
    }
    txtLoginUsuario.value = "";
    txtLoginClave.value = "";
    primeraCargaNube = true;
    await recargarNube();
    mimostrar("inicio");
    mostrarMensaje("Hola, " + estudiantes[activo].nombre + ".");
}

async function registrarNube(datos) {
    try {
        const r = await api("/api/registro", { body: datos });
        localStorage.setItem(CLAVE_TOKEN, r.token);
    } catch (e) {
        if (e.campo && document.getElementById(e.campo)) marcarError(e.campo, e.mensaje);
        mostrarMensaje(e.mensaje, true);
        return;
    }
    vaciarCampos();
    primeraCargaNube = true;
    await recargarNube();
    mimostrar("perfil");
    mostrarMensaje("Bienvenido a Ceutec Community, " + datos.nombre + ".");
}

async function cerrarSesionNube() {
    try { await api("/api/salir", { body: {} }); } catch (e) { }
    localStorage.removeItem(CLAVE_TOKEN);
    dejarDeEscuchar();
    limpiarDatosNube();
}

async function cambiarAccesoNube(correoNuevo, claveNueva) {
    const cambios = {};
    if (correoNuevo && correoNuevo !== (estudiantes[activo].correo || "")) cambios.correo = correoNuevo;
    if (claveNueva) cambios.clave = claveNueva;
    if (!cambios.correo && !cambios.clave) return;
    try {
        const r = await api("/api/cuenta", { body: cambios });
        estudiantes[activo].correo = r.correo;
    } catch (e) {
        mostrarMensaje("No se pudo cambiar el correo o la contraseña: " + e.mensaje, true);
    }
}

async function borrarCuentaNube() {
    try {
        await api("/api/cuenta", { method: "DELETE" });
    } catch (e) {
        mostrarMensaje("No se pudo eliminar la cuenta: " + e.mensaje, true);
        return false;
    }
    localStorage.removeItem(CLAVE_TOKEN);
    dejarDeEscuchar();
    limpiarDatosNube();
    return true;
}

// Fotos y videos: se suben al servidor y la publicación guarda el enlace
async function subirArchivoNube(archivo, id) {
    const ext = ((archivo.name || "").split(".").pop() || (archivo.type.split("/")[1] || "bin")).toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
    const r = await api("/api/archivo?id=" + encodeURIComponent(id) + "&ext=" + encodeURIComponent(ext), {
        method: "POST", body: archivo, headers: { "Content-Type": archivo.type || "application/octet-stream" }
    }).catch(function (e) { throw new Error(e.mensaje); });
    return r.url;
}
