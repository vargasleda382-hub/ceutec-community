// Service worker de Ceutec Community: solo se usa para las notificaciones del sistema
// (en Android, Chrome no deja mostrarlas desde la página; hay que hacerlo desde aquí).
// No guarda nada en caché, así siempre se carga la versión más nueva de la app.

self.addEventListener("install", function () {
    self.skipWaiting();
});

self.addEventListener("activate", function (e) {
    e.waitUntil(self.clients.claim());
});

// Al tocar la notificación: abrir (o traer al frente) la app y abrir ese chat,
// o la publicación que recibió el me gusta o el comentario
self.addEventListener("notificationclick", function (e) {
    e.notification.close();
    const datos = e.notification.data || {};
    const de = datos.de || "";
    e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (lista) {
        for (const cliente of lista) {
            if ("focus" in cliente) {
                cliente.postMessage(de ? { abrirChat: de } : datos.contenido ? { abrirContenido: datos.contenido } : { abrirActividad: true });
                return cliente.focus();
            }
        }
        return self.clients.openWindow("./index.html" + (de ? "#chat=" + encodeURIComponent(de) : ""));
    }));
});
