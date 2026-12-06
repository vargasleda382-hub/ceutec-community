# Ceutec Community

Red social universitaria hecha con HTML, CSS y JavaScript. Las relaciones entre estudiantes
(seguir, dejar de seguir, seguidores, seguidos, mapa de la red, grados de separación) se manejan
con la clase `Grafo` de `grafo.js`.

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La aplicación (pantallas, estilos y lógica) |
| `grafo.js` | La clase `Grafo` (no se modifica) |
| `nube.js` | Conexión con Supabase: guarda y sincroniza los datos en línea |
| `config.js` | Dirección y clave pública (anon key) del proyecto de Supabase |
| `supabase.sql` | Tablas y reglas de seguridad de la base de datos |
| `sw.js`, `manifest.json` | Notificaciones e instalación como app en el teléfono |
| `servidor.ps1`, `abrir.bat` | Servidor local para probar en la computadora |

## Modos

- **Local** (`config.js` vacío): todo se guarda en el navegador. Sirve para probar y presentar.
- **En línea** (`config.js` con los datos de Supabase): las cuentas, publicaciones, seguidores y
  chats se ven en cualquier teléfono, tablet o computadora.

## Poner en línea

1. Crear un proyecto en [supabase.com](https://supabase.com).
2. En **SQL Editor**, pegar todo `supabase.sql` y ejecutarlo (**Run**).
3. En **Authentication → URL Configuration**, poner la dirección pública de la app como **Site URL**.
4. Copiar **Project URL** y la clave **anon public** en `config.js`.
