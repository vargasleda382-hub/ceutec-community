// =====================================================================
//  Ceutec Community · modo en línea (Supabase)
//  Si config.js trae la url y la anonKey de Supabase, la app guarda todo
//  allá: así se ven los mismos usuarios, publicaciones y chats en
//  cualquier teléfono, tablet o computadora, sin depender de ninguna
//  computadora prendida. Si no, la app funciona en modo local.
//
//  La app sigue trabajando igual por dentro (estudiantes, contenidos,
//  mensajes... y el grafo con la clase Grafo). Este archivo solo:
//    1) descarga los datos de Supabase y arma esas variables
//       (los seguidores se cargan en el grafo con union e ingresarPeso);
//    2) cada vez que la app guarda, compara con lo último que había en
//       Supabase y sube solo lo que cambió;
//    3) escucha los cambios en tiempo real (mensajes, seguidores, likes...).
// =====================================================================

const CONFIG_NUBE = window.CEUTEC_SUPABASE || {};
const NUBE = (CONFIG_NUBE.url && CONFIG_NUBE.anonKey && window.supabase)
    ? window.supabase.createClient(CONFIG_NUBE.url, CONFIG_NUBE.anonKey)
    : null;
const EN_LINEA = NUBE !== null;
const TABLAS_NUBE = ["perfiles", "seguimientos", "solicitudes", "contenidos", "likes", "comentarios", "guardados", "notificaciones", "mensajes"];
const LLAVES_NUBE = {
    perfiles: ["usuario"], seguimientos: ["seguidor", "seguido"], solicitudes: ["de", "para"],
    contenidos: ["id"], likes: ["contenido", "usuario"], comentarios: ["id"], guardados: ["usuario", "contenido"],
    notificaciones: ["id"], mensajes: ["id"]
};

let instantaneaNube = null;   // lo último que se sabe que hay en Supabase (filas por tabla)
let colaNube = Promise.resolve();
let subidaPendiente = false;
let recargaPendiente = null;
let usuarioNube = null;       // usuario de Supabase Auth con la sesión abierta
let primeraCargaNube = true;
let cambiosLocales = 0;       // cuenta los cambios hechos aquí, para no pisarlos con una recarga a medias
let firmaLocal = "";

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

// Qué filas puedo cambiar yo (las reglas de Supabase lo vuelven a revisar)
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

function llaveDe(tabla, fila) {
    const m = {};
    LLAVES_NUBE[tabla].forEach(function (k) { m[k] = fila[k]; });
    return m;
}

function rutaEnStorage(url) {
    const marca = "/storage/v1/object/public/media/";
    const i = (url || "").indexOf(marca);
    return i === -1 ? "" : decodeURIComponent(url.slice(i + marca.length).split("?")[0]);
}

async function exigir(consulta) {
    const r = await consulta;
    if (r.error) throw r.error;
    return r;
}

// Sube a Supabase solo lo que cambió desde la última vez
async function subirCambiosNube() {
    if (!EN_LINEA || instantaneaNube === null || activo === "") return;
    const ahora = filasLocales();
    const antes = instantaneaNube;
    const altas = {}, cambios = {}, bajas = {};
    let hay = false;
    TABLAS_NUBE.forEach(function (t) {
        altas[t] = []; cambios[t] = []; bajas[t] = [];
        Object.keys(ahora[t]).forEach(function (k) {
            const fila = ahora[t][k];
            if (!(k in antes[t])) {
                if (esMiFila(t, fila, "alta")) { altas[t].push(fila); hay = true; }
            } else if (JSON.stringify(antes[t][k]) !== JSON.stringify(fila)) {
                if (esMiFila(t, fila, "cambio")) { cambios[t].push(fila); hay = true; }
            }
        });
        Object.keys(antes[t]).forEach(function (k) {
            if (!(k in ahora[t]) && esMiFila(t, antes[t][k], "baja")) { bajas[t].push(antes[t][k]); hay = true; }
        });
    });
    if (!hay) return;
    try {
        // Orden: primero lo que otras filas necesitan (perfil, publicaciones), después altas, al final bajas
        for (const fila of cambios.perfiles) await exigir(NUBE.from("perfiles").update(fila).eq("usuario", fila.usuario));
        if (altas.contenidos.length) await exigir(NUBE.from("contenidos").insert(altas.contenidos));
        for (const fila of cambios.contenidos) await exigir(NUBE.from("contenidos").update(fila).eq("id", fila.id));
        for (const t of ["seguimientos", "solicitudes", "likes", "comentarios", "guardados", "notificaciones", "mensajes"]) {
            if (altas[t].length) await exigir(NUBE.from(t).insert(altas[t]));
        }
        for (const t of ["notificaciones", "mensajes"]) {
            for (const fila of cambios[t]) await exigir(NUBE.from(t).update(fila).match(llaveDe(t, fila)));
        }
        for (const t of ["likes", "comentarios", "guardados", "notificaciones", "solicitudes", "seguimientos", "contenidos"]) {
            for (const fila of bajas[t]) await exigir(NUBE.from(t).delete().match(llaveDe(t, fila)));
        }
        // Los archivos de las publicaciones borradas también se quitan de Storage
        const archivos = bajas.contenidos.map(function (c) { return rutaEnStorage(c.url); }).filter(Boolean);
        if (archivos.length) NUBE.storage.from("media").remove(archivos);
        instantaneaNube = ahora;
    } catch (error) {
        console.error("Supabase:", error);
        mostrarMensaje("No se pudo guardar en línea: " + (error.message || error) + ". Se recargan los datos.", true);
        programarRecargaNube(0);
    }
}

// guardar() de la app llama aquí: los cambios se suben en orden, uno detrás de otro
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

// Descarga todo de Supabase y arma las variables de la app (y el grafo)
async function recargarNube() {
    if (!EN_LINEA || usuarioNube === null) return;
    await colaNube; // primero terminar de subir lo pendiente
    const version = cambiosLocales;
    const resp = await Promise.all(TABLAS_NUBE.map(function (t) { return NUBE.from(t).select("*").limit(10000); }));
    if (cambiosLocales !== version && !primeraCargaNube) {
        programarRecargaNube(300); // mientras se descargaba, la persona hizo algo: se sube primero
        return;
    }
    const datos = {};
    for (let i = 0; i < TABLAS_NUBE.length; i++) {
        if (resp[i].error) {
            console.error("Supabase:", resp[i].error);
            mostrarMensaje("No se pudieron leer los datos en línea (" + resp[i].error.message + ").", true);
            return;
        }
        datos[TABLAS_NUBE[i]] = resp[i].data;
    }
    let miPerfil = datos.perfiles.filter(function (p) { return p.id === usuarioNube.id; })[0];
    if (!miPerfil) {
        // Por si el perfil no se creó al registrarse: se crea ahora con los datos del registro
        const meta = usuarioNube.user_metadata || {};
        const r = await NUBE.from("perfiles").insert({
            id: usuarioNube.id, usuario: meta.usuario, nombre: meta.nombre || "", carrera: meta.carrera || "", bio: meta.bio || "", color: meta.color || "#212529"
        }).select().single();
        if (r.error) {
            mostrarMensaje("No se pudo crear tu perfil: " + r.error.message, true);
            return;
        }
        miPerfil = r.data;
        datos.perfiles.push(miPerfil);
    }
    const yo = miPerfil.usuario;
    const vistos = {};
    mensajes.forEach(function (m) { vistos[claveMensaje(m)] = true; });
    const avisosVistos = {};
    notificaciones.forEach(function (n) { avisosVistos[n.id] = true; });

    estudiantes = {};
    datos.perfiles.forEach(function (p) {
        estudiantes[p.usuario] = { nombre: p.nombre, usuario: p.usuario, carrera: p.carrera, bio: p.bio, privada: p.privada, foto: p.foto, color: p.color, guardados: [] };
    });
    estudiantes[yo].correo = (usuarioNube.email || "").toLowerCase();
    estudiantes[yo].guardados = datos.guardados.filter(function (g) { return g.usuario === yo; }).map(function (g) { return g.contenido; });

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
    // Me gusta, comentarios, seguidores nuevos... (se miran antes de redibujar, porque al ver la pantalla quedan leídos)
    const avisosNuevos = notificaciones.filter(function (n) { return n.para === activo && !n.leida && !avisosVistos[n.id]; });
    nuevos.forEach(function (m) { delete escribiendoDe[m.de]; }); // ya llegó su mensaje: fuera los puntitos
    redibujarSinMolestar();
    nuevos.forEach(avisarMensaje);
    avisosNuevos.forEach(avisarNotificacion);
}

function redibujarSinMolestar() {
    guardar(); // sube lo que haya cambiado al redibujar (por ejemplo, mensajes que quedaron leídos)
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
    pintarHojaComentarios(false); // si la ventana de comentarios está abierta, aparecen los nuevos
}

function programarRecargaNube(espera) {
    if (!EN_LINEA || usuarioNube === null) return;
    clearTimeout(recargaPendiente);
    recargaPendiente = setTimeout(function () {
        recargarNube().catch(function (e) { console.error("Supabase:", e); });
    }, espera === undefined ? 300 : espera);
}

// Tiempo real: Supabase avisa cuando algo cambia y la app vuelve a pedir los datos
let canalNube = null;
let respaldoNube = null;

function escucharNube() {
    if (canalNube) return;
    canalNube = NUBE.channel("ceutec-cambios", { config: { broadcast: { self: false } } })
        .on("postgres_changes", { event: "*", schema: "public" }, function () { programarRecargaNube(); })
        // "Escribiendo...": aviso al momento, no se guarda en la base de datos
        .on("broadcast", { event: "escribiendo" }, function (m) { recibirEscribiendo(m.payload); })
        .subscribe(function (estado) { if (estado === "SUBSCRIBED") programarRecargaNube(0); });
    if (respaldoNube === null) {
        // Respaldo por si el tiempo real se corta: revisar cada 20 segundos y al volver a la pestaña
        respaldoNube = setInterval(function () { if (document.visibilityState === "visible") programarRecargaNube(0); }, 20000);
        document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "visible") programarRecargaNube(0);
        });
    }
}

function enviarEscribiendoNube(datos) {
    if (canalNube) {
        canalNube.send({ type: "broadcast", event: "escribiendo", payload: datos }).catch(function () {});
    }
}

function dejarDeEscuchar() {
    if (canalNube) NUBE.removeChannel(canalNube);
    canalNube = null;
}

function limpiarDatosNube() {
    usuarioNube = null;
    instantaneaNube = null;
    primeraCargaNube = true;
    estudiantes = {};
    solicitudes = [];
    notificaciones = [];
    contenidos = [];
    mensajes = [];
    Object.keys(grafo.vertices).forEach(function (v) { grafo.borrarVertice(v); });
}

// ---------- Cuentas (Supabase Auth: correo + contraseña cifrada) ----------

async function iniciarNube() {
    NUBE.auth.onAuthStateChange(function (evento, sesion) {
        if (evento === "SIGNED_OUT" && activo !== "") {
            // Se cerró la sesión en otra pestaña de este aparato
            setTimeout(function () {
                dejarDeEscuchar();
                limpiarDatosNube();
                activo = "";
                verPerfil = "";
                actualizarTodo();
                mimostrar("acceso");
            }, 0);
        } else if (sesion && sesion.user && usuarioNube !== null) {
            usuarioNube = sesion.user;
        }
    });
    const r = await NUBE.auth.getSession();
    if (r.data && r.data.session) {
        usuarioNube = r.data.session.user;
        await recargarNube();
    }
    if (activo === "") {
        actualizarTodo();
        mimostrar("acceso");
    }
}

// Se puede entrar con el usuario o con el correo
async function ingresarNube(usuarioOCorreo, clave) {
    let correo = usuarioOCorreo.trim().toLowerCase();
    if (correo.indexOf("@") === -1) {
        const c = await NUBE.rpc("correo_de_usuario", { u: correo });
        if (c.error) {
            marcarError("loginClave", "No hay conexión con la base de datos. Revisa tu internet.");
            return;
        }
        if (!c.data) {
            marcarError("loginClave", "El usuario o la contraseña no son correctos.");
            return;
        }
        correo = c.data;
    }
    const r = await NUBE.auth.signInWithPassword({ email: correo, password: clave });
    if (r.error) {
        marcarError("loginClave", /fetch|network/i.test(r.error.message)
            ? "No hay conexión con la base de datos. Revisa tu internet."
            : "El usuario o la contraseña no son correctos.");
        return;
    }
    txtLoginUsuario.value = "";
    txtLoginClave.value = "";
    usuarioNube = r.data.user;
    primeraCargaNube = true;
    await recargarNube();
    mimostrar("inicio");
    if (activo) mostrarMensaje("Hola, " + estudiantes[activo].nombre + ".");
}

async function registrarNube(datos) {
    const libre = await NUBE.rpc("usuario_libre", { u: datos.usuario });
    if (libre.error) {
        mostrarMensaje("No se pudo conectar con la base de datos: " + libre.error.message, true);
        return;
    }
    if (libre.data === false) {
        marcarError("usuario", "Ese usuario ya existe.");
        mostrarMensaje("Revise los campos marcados en rojo.", true);
        return;
    }
    const r = await NUBE.auth.signUp({
        email: datos.correo,
        password: datos.clave,
        options: {
            emailRedirectTo: location.origin + location.pathname,
            data: { usuario: datos.usuario, nombre: datos.nombre, carrera: datos.carrera, bio: datos.bio, color: datos.color }
        }
    });
    if (r.error) {
        if (/registered|exists/i.test(r.error.message)) {
            marcarError("correo", "Ese correo ya tiene una cuenta.");
            mostrarMensaje("Ese correo ya tiene una cuenta. Inicia sesión.", true);
        } else if (/database error/i.test(r.error.message)) {
            marcarError("usuario", "Ese usuario ya existe.");
            mostrarMensaje("Revise los campos marcados en rojo.", true);
        } else if (/password/i.test(r.error.message)) {
            marcarError("clave", "La contraseña debe tener al menos 6 caracteres.");
            mostrarMensaje("La contraseña no es válida.", true);
        } else {
            mostrarMensaje("No se pudo crear la cuenta: " + r.error.message, true);
        }
        return;
    }
    if (!r.data.session) {
        // Con correo ya registrado Supabase no avisa: devuelve un usuario sin sesión
        marcarError("correo", "Ese correo ya tiene una cuenta.");
        mostrarMensaje("Ese correo ya tiene una cuenta. Inicia sesión.", true);
        return;
    }
    vaciarCampos();
    usuarioNube = r.data.user;
    primeraCargaNube = true;
    await recargarNube();
    if (datos.foto && activo) {
        estudiantes[activo].foto = datos.foto;
        guardar();
        actualizarTodo();
    }
    mimostrar("perfil");
    mostrarMensaje("Bienvenido a Ceutec Community, " + datos.nombre + ".");
}

async function cerrarSesionNube() {
    dejarDeEscuchar();
    limpiarDatosNube(); // antes de signOut, para que el aviso SIGNED_OUT no vuelva a redibujar
    await NUBE.auth.signOut();
}

async function cambiarAccesoNube(correoNuevo, claveNueva) {
    const cambios = {};
    if (correoNuevo && usuarioNube && correoNuevo !== (usuarioNube.email || "").toLowerCase()) cambios.email = correoNuevo;
    if (claveNueva) cambios.password = claveNueva;
    if (!cambios.email && !cambios.password) return;
    const r = await NUBE.auth.updateUser(cambios, { emailRedirectTo: location.origin + location.pathname });
    if (r.error) {
        mostrarMensaje("No se pudo cambiar el correo o la contraseña: " + r.error.message, true);
        return;
    }
    usuarioNube = r.data.user;
    estudiantes[activo].correo = (usuarioNube.email || correoNuevo || "").toLowerCase();
}

async function borrarCuentaNube() {
    // Primero sus fotos y videos, después la cuenta (todo lo demás se borra en cascada)
    // (las reglas no dejan listar la carpeta, así que se borran por el enlace de cada publicación)
    const yo = activo;
    try {
        const archivos = contenidos.filter(function (c) { return c.autor === yo; })
            .map(function (c) { return rutaEnStorage(c.url); }).filter(Boolean);
        if (archivos.length) {
            await NUBE.storage.from("media").remove(archivos);
        }
    } catch (e) { }
    const r = await NUBE.rpc("borrar_mi_cuenta");
    if (r.error) {
        mostrarMensaje("No se pudo eliminar la cuenta: " + r.error.message, true);
        return false;
    }
    await cerrarSesionNube();
    return true;
}

// Fotos y videos: se suben a Storage y la publicación guarda el enlace
async function subirArchivoNube(archivo, id) {
    if (archivo.size > 50 * 1024 * 1024) throw new Error("El archivo pesa más de 50 MB");
    const ext = ((archivo.name || "").split(".").pop() || (archivo.type.split("/")[1] || "bin")).toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
    const ruta = activo + "/" + id + "." + ext;
    const r = await NUBE.storage.from("media").upload(ruta, archivo, { contentType: archivo.type || undefined, upsert: false });
    if (r.error) throw new Error(r.error.message);
    return NUBE.storage.from("media").getPublicUrl(ruta).data.publicUrl;
}
