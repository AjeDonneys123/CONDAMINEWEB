# Invitación de Don Robert

Invitación estática preparada para GitHub Pages, con un backend privado en Google Drive mediante Google Apps Script.

## Personalizar la invitación

Edita `config.js` para completar fecha, hora, lugar, mapa, foto principal y canciones. Las canciones usan este formato:

```js
playlist: [
  { title: "Título", artist: "Artista", url: "https://..." }
]
```

La foto principal puede ser una URL pública (`mainPhotoUrl`) o un archivo añadido a esta carpeta y referenciado como `./foto.jpg`.

## Conectar Google Drive

1. Abre [script.google.com](https://script.google.com) con la cuenta de Gmail que será propietaria del álbum.
2. Crea un proyecto y copia el contenido de `google-apps-script/Code.gs`.
3. Selecciona **Implementar → Nueva implementación → Aplicación web**.
4. Ejecuta la aplicación como el propietario y permite acceso a **Cualquier persona**.
5. Autoriza Drive y Google Sheets, copia la URL terminada en `/exec` y pégala en `config.js` como `appsScriptUrl`.
6. Envía una prueba. Drive creará la carpeta `Cumpleaños Don Robert`, una subcarpeta para fotos y una hoja para mensajes y canciones.

No publiques credenciales ni claves de Google en el repositorio. La URL del Web App se puede rotar creando una nueva implementación.

## Publicar en GitHub Pages

En GitHub, abre **Settings → Pages**, elige **Deploy from a branch**, selecciona la rama `main` y la carpeta `/docs` si se mueve allí, o configura una GitHub Action para publicar directamente la carpeta `don-robert`.

Para usar un repositorio independiente (recomendado), copia el contenido de esta carpeta a la raíz de un repositorio nuevo y activa Pages desde `main / (root)`.
