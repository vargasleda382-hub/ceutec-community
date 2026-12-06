// =====================================================================
//  Ceutec Community · servidor en línea (Railway)
//  Node.js sin librerías externas. Hace tres cosas:
//    1) sirve la app (index.html, grafo.js, imágenes...);
//    2) guarda los datos de todos (cuentas, seguidores, publicaciones,
//       chats) en la carpeta de datos (en Railway, un "Volume");
//    3) avisa al instante a todos los aparatos conectados cuando algo
//       cambia (Server-Sent Events), así el chat llega en vivo.
//  Los seguidores se guardan como filas (seguidor, seguido); en la app
//  se cargan en la clase Grafo con union() e ingresarPeso().
//  Arrancar en la computadora:  node servidor.js   → http://localhost:3000
// =====================================================================

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PUERTO = Number(process.env.PORT) || 3000;
const CARPETA_APP = __dirname;
const CARPETA_DATOS = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, "datos");
const ARCHIVO_DATOS = path.join(CARPETA_DATOS, "ceutec.json");
const CARPETA_MEDIA = path.join(CARPETA_DATOS, "media");
const MAX_ARCHIVO = 40 * 1024 * 1024;   // fotos y videos: 40 MB
const MAX_JSON = 2 * 1024 * 1024;       // pedidos normales (la foto de perfil va recortada)

fs.mkdirSync(CARPETA_MEDIA, { recursive: true });

// ---------- Datos ----------

const TABLAS = ["perfiles", "seguimientos", "solicitudes", "contenidos", "likes", "comentarios", "guardados", "notificaciones", "mensajes"];
const LLAVES = {
    perfiles: ["usuario"], seguimientos: ["seguidor", "seguido"], solicitudes: ["de", "para"], contenidos: ["id"],
    likes: ["contenido", "usuario"], comentarios: ["id"], guardados: ["usuario", "contenido"], notificaciones: ["id"], mensajes: ["id"]
};

let db = { cuentas: {}, sesiones: {} };
TABLAS.forEach(function (t) { db[t] = []; });
try {
    const leido = JSON.parse(fs.readFileSync(ARCHIVO_DATOS, "utf8"));
    db = Object.assign(db, leido);
    console.log("Datos cargados de " + ARCHIVO_DATOS + ": " + db.perfiles.length + " estudiantes.");
} catch (e) {
    console.log("Sin datos previos; se empieza vacío en " + ARCHIVO_DATOS);
}

let guardadoPendiente = null;
function guardarDatos() {
    clearTimeout(guardadoPendiente);
    guardadoPendiente = setTimeout(function () {
        const temporal = ARCHIVO_DATOS + ".tmp";
        fs.writeFile(temporal, JSON.stringify(db), function (err) {
            if (err) return console.error("No se pudo guardar:", err);
            fs.rename(temporal, ARCHIVO_DATOS, function (e2) { if (e2) console.error("No se pudo guardar:", e2); });
        });
    }, 150);
}

function llave(tabla, fila) {
    return LLAVES[tabla].map(function (k) { return fila[k]; }).join("\u0001");
}
function buscar(tabla, fila) {
    const k = llave(tabla, fila);
    return db[tabla].find(function (x) { return llave(tabla, x) === k; }) || null;
}
function perfil(u) { return db.perfiles.find(function (p) { return p.usuario === u; }) || null; }
function esPrivada(u) { const p = perfil(u); return !!(p && p.privada); }
function sigue(a, b) { return db.seguimientos.some(function (s) { return s.seguidor === a && s.seguido === b; }); }
function puedeVer(yo, u) { return u === yo || !esPrivada(u) || sigue(yo, u); }
function texto(v, max) { return String(v == null ? "" : v).slice(0, max); }

// ---------- Contraseñas y sesiones ----------

function cifrarClave(clave) {
    const sal = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(clave, sal, 64).toString("hex");
    return sal + ":" + hash;
}
function claveCorrecta(clave, guardada) {
    const [sal, hash] = String(guardada).split(":");
    if (!sal || !hash) return false;
    const intento = crypto.scryptSync(clave, sal, 64);
    return crypto.timingSafeEqual(intento, Buffer.from(hash, "hex"));
}
function resumen(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
function nuevaSesion(usuario) {
    const token = crypto.randomBytes(32).toString("hex");
    db.sesiones[resumen(token)] = { usuario: usuario, creada: Date.now() };
    guardarDatos();
    return token;
}
function usuarioDe(req, url) {
    const cab = req.headers.authorization || "";
    const token = cab.startsWith("Bearer ") ? cab.slice(7) : (url.searchParams.get("token") || "");
    if (!token) return null;
    const s = db.sesiones[resumen(token)];
    if (!s || !perfil(s.usuario)) return null;
    return s.usuario;
}

// Freno simple para quien prueba muchas contraseñas seguidas
const intentos = {};
function demasiadosIntentos(ip) {
    const ahora = Date.now();
    const lista = (intentos[ip] || []).filter(function (t) { return ahora - t < 10 * 60 * 1000; });
    intentos[ip] = lista;
    return lista.length >= 20;
}

// ---------- Avisos en vivo (Server-Sent Events) ----------

const conectados = new Set();
function avisarATodos() {
    conectados.forEach(function (res) {
        try { res.write("data: cambio\n\n"); } catch (e) { conectados.delete(res); }
    });
}
setInterval(function () {
    conectados.forEach(function (res) { try { res.write(": sigo aqui\n\n"); } catch (e) { conectados.delete(res); } });
}, 25000);

// ---------- Lo que cada estudiante puede ver ----------

function datosPara(yo) {
    const visibles = db.contenidos.filter(function (c) { return puedeVer(yo, c.autor); });
    const ids = new Set(visibles.map(function (c) { return c.id; }));
    const cuenta = db.cuentas[yo] || {};
    return {
        yo: { usuario: yo, correo: cuenta.correo || "" },
        perfiles: db.perfiles,
        seguimientos: db.seguimientos,
        solicitudes: db.solicitudes.filter(function (s) { return s.de === yo || s.para === yo; }),
        contenidos: visibles,
        likes: db.likes.filter(function (l) { return ids.has(l.contenido); }),
        comentarios: db.comentarios.filter(function (k) { return ids.has(k.contenido); }),
        guardados: db.guardados.filter(function (g) { return g.usuario === yo; }),
        notificaciones: db.notificaciones.filter(function (n) { return n.para === yo || n.de === yo; }),
        mensajes: db.mensajes.filter(function (m) { return m.de === yo || m.para === yo; })
    };
}

// ---------- Cambios que manda la app (con las mismas reglas que las de Supabase) ----------

function limpiarFila(tabla, f) {
    switch (tabla) {
        case "perfiles": return { usuario: f.usuario, nombre: texto(f.nombre, 60), carrera: texto(f.carrera, 80), bio: texto(f.bio, 100), privada: !!f.privada, foto: texto(f.foto, 400000), color: texto(f.color, 20) };
        case "seguimientos": return { seguidor: f.seguidor, seguido: f.seguido, fecha: Number(f.fecha) || Date.now() };
        case "solicitudes": return { de: f.de, para: f.para };
        case "contenidos": return {
            id: texto(f.id, 40), autor: f.autor, tipo: ["publicacion", "historia", "reel"].indexOf(f.tipo) !== -1 ? f.tipo : "publicacion",
            media: f.media === "video" ? "video" : "imagen", url: texto(f.url, 2000), youtube: texto(f.youtube, 20),
            descargable: f.descargable !== false, texto: texto(f.texto, 200), fecha: Number(f.fecha) || Date.now()
        };
        case "likes": return { contenido: f.contenido, usuario: f.usuario };
        case "comentarios": return { id: texto(f.id, 120), contenido: f.contenido, autor: f.autor, texto: texto(f.texto, 500), fecha: Number(f.fecha) || Date.now() };
        case "guardados": return { usuario: f.usuario, contenido: f.contenido };
        case "notificaciones": return { id: texto(f.id, 40), para: f.para, de: f.de, tipo: texto(f.tipo, 20), contenido: texto(f.contenido, 40), texto: texto(f.texto, 500), fecha: Number(f.fecha) || Date.now(), leida: !!f.leida };
        case "mensajes": return { id: texto(f.id, 120), de: f.de, para: f.para, texto: texto(f.texto, 1000), fecha: Number(f.fecha) || Date.now(), leido: !!f.leido };
    }
    return null;
}

function permitido(tabla, op, f, yo) {
    const contenido = function (id) { return db.contenidos.find(function (c) { return c.id === id; }) || null; };
    switch (tabla) {
        case "perfiles": return op === "cambio" && f.usuario === yo;
        case "seguimientos":
            if (op === "alta") {
                if (!perfil(f.seguidor) || !perfil(f.seguido) || f.seguidor === f.seguido) return false;
                return (f.seguidor === yo && !esPrivada(f.seguido))
                    || (f.seguido === yo && db.solicitudes.some(function (s) { return s.de === f.seguidor && s.para === yo; }));
            }
            return op === "baja" && (f.seguidor === yo || f.seguido === yo);
        case "solicitudes":
            if (op === "alta") return f.de === yo && !!perfil(f.para) && f.para !== yo;
            return op === "baja" && (f.de === yo || f.para === yo);
        case "contenidos":
            if (op === "alta") return f.autor === yo && !!f.id;
            const c = contenido(f.id);
            return !!c && c.autor === yo;
        case "likes":
            if (op === "alta") { const c2 = contenido(f.contenido); return f.usuario === yo && !!c2 && puedeVer(yo, c2.autor); }
            return op === "baja" && f.usuario === yo;
        case "comentarios":
            if (op === "alta") { const c3 = contenido(f.contenido); return f.autor === yo && !!c3 && puedeVer(yo, c3.autor) && f.texto.trim() !== ""; }
            if (op === "baja") { const k = buscar("comentarios", f); const c4 = k && contenido(k.contenido); return !!k && (k.autor === yo || (c4 && c4.autor === yo)); }
            return false;
        case "guardados":
            if (op === "alta") return f.usuario === yo && !!contenido(f.contenido);
            return op === "baja" && f.usuario === yo;
        case "notificaciones":
            if (op === "alta") return f.de === yo && !!perfil(f.para);
            if (op === "cambio") { const n = buscar("notificaciones", f); return !!n && n.para === yo; }
            { const n2 = buscar("notificaciones", f); return !!n2 && (n2.de === yo || n2.para === yo); }
        case "mensajes":
            if (op === "alta") return f.de === yo && !!perfil(f.para) && f.para !== yo && f.texto.trim() !== "";
            if (op === "cambio") { const m = buscar("mensajes", f); return !!m && m.para === yo; }
            return false;
    }
    return false;
}

function borrarContenido(id) {
    const c = db.contenidos.find(function (x) { return x.id === id; });
    db.contenidos = db.contenidos.filter(function (x) { return x.id !== id; });
    ["likes", "comentarios", "guardados"].forEach(function (t) {
        db[t] = db[t].filter(function (x) { return x.contenido !== id; });
    });
    if (c && c.url && c.url.indexOf("/media/" + c.autor + "/") === 0) {
        fs.unlink(path.join(CARPETA_MEDIA, c.url.slice("/media/".length)), function () { });
    }
}

function aplicarCambios(yo, cuerpo) {
    const rechazos = [];
    const orden = ["perfiles", "contenidos", "seguimientos", "solicitudes", "likes", "comentarios", "guardados", "notificaciones", "mensajes"];
    const tomar = function (grupo, t) { return Array.isArray(cuerpo[grupo] && cuerpo[grupo][t]) ? cuerpo[grupo][t] : []; };
    // 1) altas
    orden.forEach(function (t) {
        tomar("altas", t).forEach(function (bruta) {
            const f = limpiarFila(t, bruta);
            if (!f || buscar(t, f)) return; // repetida: no pasa nada
            if (!permitido(t, "alta", f, yo)) return rechazos.push("alta " + t);
            db[t].push(f);
        });
    });
    // 2) cambios (solo los campos que cada quien puede tocar)
    orden.forEach(function (t) {
        tomar("cambios", t).forEach(function (bruta) {
            const f = limpiarFila(t, bruta);
            const actual = f && buscar(t, f);
            if (!actual) return;
            if (!permitido(t, "cambio", f, yo)) return rechazos.push("cambio " + t);
            if (t === "perfiles") Object.assign(actual, { nombre: f.nombre, carrera: f.carrera, bio: f.bio, privada: f.privada, foto: f.foto, color: f.color });
            else if (t === "contenidos") Object.assign(actual, { texto: f.texto, descargable: f.descargable });
            else if (t === "notificaciones") actual.leida = f.leida;
            else if (t === "mensajes") actual.leido = f.leido;
        });
    });
    // 3) bajas
    ["likes", "comentarios", "guardados", "notificaciones", "solicitudes", "seguimientos", "contenidos"].forEach(function (t) {
        tomar("bajas", t).forEach(function (bruta) {
            const f = limpiarFila(t, bruta);
            if (!f || !buscar(t, f)) return;
            if (!permitido(t, "baja", f, yo)) return rechazos.push("baja " + t);
            if (t === "contenidos") return borrarContenido(f.id);
            const k = llave(t, f);
            db[t] = db[t].filter(function (x) { return llave(t, x) !== k; });
        });
    });
    // Al hacerse pública una cuenta, sus solicitudes pendientes ya no tienen sentido
    return rechazos;
}

function borrarCuenta(u) {
    db.contenidos.filter(function (c) { return c.autor === u; }).forEach(function (c) { borrarContenido(c.id); });
    db.perfiles = db.perfiles.filter(function (p) { return p.usuario !== u; });
    db.seguimientos = db.seguimientos.filter(function (s) { return s.seguidor !== u && s.seguido !== u; });
    db.solicitudes = db.solicitudes.filter(function (s) { return s.de !== u && s.para !== u; });
    db.likes = db.likes.filter(function (l) { return l.usuario !== u; });
    db.comentarios = db.comentarios.filter(function (k) { return k.autor !== u; });
    db.guardados = db.guardados.filter(function (g) { return g.usuario !== u; });
    db.notificaciones = db.notificaciones.filter(function (n) { return n.de !== u && n.para !== u; });
    db.mensajes = db.mensajes.filter(function (m) { return m.de !== u && m.para !== u; });
    delete db.cuentas[u];
    Object.keys(db.sesiones).forEach(function (k) { if (db.sesiones[k].usuario === u) delete db.sesiones[k]; });
    fs.rm(path.join(CARPETA_MEDIA, u), { recursive: true, force: true }, function () { });
}

// ---------- HTTP ----------

const TIPOS = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".mp4": "video/mp4", ".webm": "video/webm",
    ".mov": "video/quicktime", ".ogg": "video/ogg", ".m4v": "video/mp4", ".heic": "image/heic"
};
const PUBLICOS = new Set(["index.html", "grafo.js", "nube.js", "sw.js", "manifest.json", "logo.png", "icono.png"]);

function responder(res, estado, datos) {
    const cuerpo = JSON.stringify(datos);
    res.writeHead(estado, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(cuerpo);
}

function leerCuerpo(req, max) {
    return new Promise(function (ok, mal) {
        const partes = [];
        let total = 0;
        req.on("data", function (p) {
            total += p.length;
            if (total > max) { mal(new Error("demasiado grande")); req.destroy(); return; }
            partes.push(p);
        });
        req.on("end", function () { ok(Buffer.concat(partes)); });
        req.on("error", mal);
    });
}
async function leerJson(req) {
    const b = await leerCuerpo(req, MAX_JSON);
    return b.length ? JSON.parse(b.toString("utf8")) : {};
}

function enviarArchivo(req, res, archivo, extraCache) {
    fs.stat(archivo, function (err, info) {
        if (err || !info.isFile()) { res.writeHead(404); return res.end("No encontrado"); }
        const tipo = TIPOS[path.extname(archivo).toLowerCase()] || "application/octet-stream";
        const cabeceras = { "Content-Type": tipo, "Accept-Ranges": "bytes", "Cache-Control": extraCache || "no-cache" };
        // Los videos se piden por pedazos (Range): necesario para iPhone/iPad
        const rango = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
        if (rango) {
            const inicio = rango[1] ? Number(rango[1]) : 0;
            const fin = rango[2] ? Math.min(Number(rango[2]), info.size - 1) : info.size - 1;
            if (inicio >= info.size || inicio > fin) { res.writeHead(416, { "Content-Range": "bytes */" + info.size }); return res.end(); }
            res.writeHead(206, Object.assign(cabeceras, { "Content-Range": "bytes " + inicio + "-" + fin + "/" + info.size, "Content-Length": fin - inicio + 1 }));
            return fs.createReadStream(archivo, { start: inicio, end: fin }).pipe(res);
        }
        res.writeHead(200, Object.assign(cabeceras, { "Content-Length": info.size }));
        fs.createReadStream(archivo).pipe(res);
    });
}

const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USUARIO_VALIDO = /^[A-Za-z0-9._]{1,20}$/;

const servidor = http.createServer(async function (req, res) {
    const url = new URL(req.url, "http://localhost");
    const ruta = url.pathname;
    const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
    try {
        // config.js: le dice a la app que use este servidor
        if (ruta === "/config.js") {
            res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
            return res.end("window.CEUTEC_SERVIDOR = { api: \"\" };\n");
        }
        if (ruta === "/api/estado") return responder(res, 200, { ok: true, estudiantes: db.perfiles.length });

        if (ruta === "/api/usuario-libre") {
            const u = String(url.searchParams.get("u") || "").toLowerCase();
            return responder(res, 200, { libre: !db.perfiles.some(function (p) { return p.usuario.toLowerCase() === u; }) });
        }

        if (ruta === "/api/registro" && req.method === "POST") {
            if (demasiadosIntentos(ip)) return responder(res, 429, { error: "Demasiados intentos. Espera unos minutos." });
            intentos[ip].push(Date.now());
            const d = await leerJson(req);
            const usuario = texto(d.usuario, 20).trim();
            const correo = texto(d.correo, 120).trim().toLowerCase();
            const clave = String(d.clave || "");
            if (!USUARIO_VALIDO.test(usuario)) return responder(res, 400, { error: "Usuario no válido.", campo: "usuario" });
            if (db.perfiles.some(function (p) { return p.usuario.toLowerCase() === usuario.toLowerCase(); })) return responder(res, 409, { error: "Ese usuario ya existe.", campo: "usuario" });
            if (!CORREO_VALIDO.test(correo)) return responder(res, 400, { error: "Correo no válido.", campo: "correo" });
            if (Object.keys(db.cuentas).some(function (u) { return db.cuentas[u].correo === correo; })) return responder(res, 409, { error: "Ese correo ya está unido a otra cuenta.", campo: "correo" });
            if (clave.length < 6) return responder(res, 400, { error: "La contraseña debe tener al menos 6 caracteres.", campo: "clave" });
            db.cuentas[usuario] = { correo: correo, clave: cifrarClave(clave), creada: Date.now() };
            db.perfiles.push(limpiarFila("perfiles", { usuario: usuario, nombre: d.nombre, carrera: d.carrera, bio: d.bio, privada: false, foto: d.foto, color: d.color }));
            guardarDatos();
            avisarATodos();
            return responder(res, 200, { token: nuevaSesion(usuario) });
        }

        if (ruta === "/api/ingresar" && req.method === "POST") {
            if (demasiadosIntentos(ip)) return responder(res, 429, { error: "Demasiados intentos. Espera unos minutos." });
            const d = await leerJson(req);
            const quien = texto(d.usuario, 120).trim().toLowerCase().replace(/^@/, "");
            const u = Object.keys(db.cuentas).find(function (x) { return x.toLowerCase() === quien || db.cuentas[x].correo === quien; });
            if (!u || !claveCorrecta(String(d.clave || ""), db.cuentas[u].clave)) {
                intentos[ip].push(Date.now());
                return responder(res, 401, { error: "El usuario, el correo o la contraseña no son correctos." });
            }
            return responder(res, 200, { token: nuevaSesion(u) });
        }

        if (ruta.indexOf("/api/") === 0) {
            const yo = usuarioDe(req, url);
            if (!yo) return responder(res, 401, { error: "Inicia sesión otra vez." });

            if (ruta === "/api/eventos") {
                res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
                res.write("retry: 3000\n\n");
                conectados.add(res);
                req.on("close", function () { conectados.delete(res); });
                return;
            }
            if (ruta === "/api/datos") return responder(res, 200, datosPara(yo));
            if (ruta === "/api/cambios" && req.method === "POST") {
                const rechazos = aplicarCambios(yo, await leerJson(req));
                guardarDatos();
                avisarATodos();
                return responder(res, rechazos.length ? 403 : 200, rechazos.length ? { error: "Algunos cambios no estaban permitidos: " + rechazos.join(", ") } : { ok: true });
            }
            if (ruta === "/api/salir" && req.method === "POST") {
                const cab = req.headers.authorization || "";
                delete db.sesiones[resumen(cab.slice(7))];
                guardarDatos();
                return responder(res, 200, { ok: true });
            }
            if (ruta === "/api/cuenta" && req.method === "POST") {
                const d = await leerJson(req);
                const cuenta = db.cuentas[yo];
                if (d.correo !== undefined) {
                    const correo = texto(d.correo, 120).trim().toLowerCase();
                    if (!CORREO_VALIDO.test(correo)) return responder(res, 400, { error: "Correo no válido." });
                    if (Object.keys(db.cuentas).some(function (u) { return u !== yo && db.cuentas[u].correo === correo; })) return responder(res, 409, { error: "Ese correo ya está unido a otra cuenta." });
                    cuenta.correo = correo;
                }
                if (d.clave) {
                    if (String(d.clave).length < 6) return responder(res, 400, { error: "La contraseña debe tener al menos 6 caracteres." });
                    cuenta.clave = cifrarClave(String(d.clave));
                }
                guardarDatos();
                return responder(res, 200, { ok: true, correo: cuenta.correo });
            }
            if (ruta === "/api/cuenta" && req.method === "DELETE") {
                borrarCuenta(yo);
                guardarDatos();
                avisarATodos();
                return responder(res, 200, { ok: true });
            }
            if (ruta === "/api/archivo" && req.method === "POST") {
                const ext = String(url.searchParams.get("ext") || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
                const id = String(url.searchParams.get("id") || crypto.randomBytes(8).toString("hex")).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
                const datos = await leerCuerpo(req, MAX_ARCHIVO);
                fs.mkdirSync(path.join(CARPETA_MEDIA, yo), { recursive: true });
                fs.writeFileSync(path.join(CARPETA_MEDIA, yo, id + "." + ext), datos);
                return responder(res, 200, { url: "/media/" + encodeURIComponent(yo) + "/" + id + "." + ext });
            }
            return responder(res, 404, { error: "No existe." });
        }

        // Fotos y videos subidos
        if (ruta.indexOf("/media/") === 0) {
            const relativa = decodeURIComponent(ruta.slice("/media/".length));
            const archivo = path.resolve(CARPETA_MEDIA, relativa);
            if (!archivo.startsWith(path.resolve(CARPETA_MEDIA) + path.sep)) { res.writeHead(403); return res.end(); }
            return enviarArchivo(req, res, archivo, "public, max-age=31536000, immutable");
        }

        // La app
        const nombre = ruta === "/" ? "index.html" : decodeURIComponent(ruta.slice(1));
        if (!PUBLICOS.has(nombre)) { res.writeHead(404); return res.end("No encontrado"); }
        return enviarArchivo(req, res, path.join(CARPETA_APP, nombre));
    } catch (e) {
        console.error(e);
        if (!res.headersSent) responder(res, e.message === "demasiado grande" ? 413 : 500, { error: e.message === "demasiado grande" ? "El archivo es demasiado grande (máximo 40 MB)." : "Error en el servidor." });
    }
});

servidor.listen(PUERTO, function () {
    console.log("Ceutec Community en http://localhost:" + PUERTO + "  (datos en " + CARPETA_DATOS + ")");
});
