# Ceutec Community

Red social universitaria hecha con HTML, CSS y JavaScript. Las relaciones entre estudiantes
(seguir, dejar de seguir, seguidores, seguidos, mapa de la red, grados de separación) se manejan
con la clase `Grafo` de `grafo.js`.

**Abrir la app:** https://vargasleda382-hub.github.io/ceutec-community/

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La aplicación (pantallas, estilos y lógica) |
| `grafo.js` | La clase `Grafo` (no se modifica) |
| `nube.js` | Modo en línea: manda y recibe los datos de Supabase |
| `config.js` | Dirección y clave pública del proyecto de Supabase |
| `supabase.sql` | Tablas, reglas de seguridad y espacio para fotos/videos en Supabase |
| `sw.js`, `manifest.json` | Notificaciones e instalación como app en el teléfono |
| `servidor.ps1`, `abrir.bat` | Servidor sencillo para abrir la app en la computadora |

## Cómo funciona en línea

- La página está publicada gratis en GitHub Pages.
- Las cuentas (correo y contraseña cifrada), publicaciones, fotos, seguidores y chats se guardan
  en Supabase (plan gratuito), así que se ven en cualquier teléfono, tablet o computadora,
  sin depender de ninguna computadora prendida.
- Los cambios llegan al instante (tiempo real de Supabase).
- Si el proyecto de Supabase pasa 7 días sin uso, se pausa: se reactiva con un clic en
  supabase.com y no se pierde nada.

Para usar la app solo en un navegador (modo local), deja `window.CEUTEC_SUPABASE = null;` en `config.js`.
