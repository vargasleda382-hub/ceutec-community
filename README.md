# Ceutec Community

Red social universitaria hecha con HTML, CSS y JavaScript. Las relaciones entre estudiantes
(seguir, dejar de seguir, seguidores, seguidos, mapa de la red, grados de separación) se manejan
con la clase `Grafo` de `grafo.js`.

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La aplicación (pantallas, estilos y lógica) |
| `grafo.js` | La clase `Grafo` (no se modifica) |
| `nube.js` | Modo en línea: manda y recibe los datos del servidor |
| `servidor.js` | Servidor Node.js (Railway): cuentas, datos, fotos/videos y avisos en vivo |
| `config.js` | Vacío = modo local; el servidor lo reemplaza para activar el modo en línea |
| `sw.js`, `manifest.json` | Notificaciones e instalación como app en el teléfono |
| `servidor.ps1`, `abrir.bat` | Servidor local sencillo para probar en la computadora (modo local) |

## Modos

- **Local** (abrir con `abrir.bat`): todo se guarda en el navegador.
- **En línea** (`node servidor.js` o Railway): cuentas, publicaciones, seguidores y chats se ven
  en cualquier teléfono, tablet o computadora.

## Probar el servidor en la computadora

```
node servidor.js
```

y abrir http://localhost:3000. Los datos quedan en la carpeta `datos/`.

## Railway

1. **New Project → Deploy from GitHub repo →** este repositorio (arranca solo con `npm start`).
2. En el servicio: **Settings → Networking → Generate Domain** (la dirección pública).
3. Clic derecho en el servicio → **Attach Volume**, ruta **`/data`** (ahí se guardan cuentas,
   fotos y chats; sin volumen se borran en cada actualización).
