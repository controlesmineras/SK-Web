# SK Escritorio · Pruebas

Aplicación portable de Windows x64 para consultar el inventario de SK por bodega, revisar históricos locales y preparar conteos. Esta edición se conecta exclusivamente a un laboratorio de pruebas. No contiene una URL de producción y no publica ni aplica cambios al inventario.

## Uso en Windows

Extrae toda la carpeta del ZIP y abre `SK-Escritorio-Pruebas.exe`. Conserva juntos el ejecutable, la carpeta `resources` y los demás archivos. No necesitas instalar Node.js.

- **Inventario general:** conecta un Apps Script de pruebas o abre una copia JSON compatible con `inventory-overview-v1`. Verás Plaza B., Producción, DESMIN, Obras Civiles y Selectivos. Un dato desconocido aparece como `—`. El total corresponde a un solo elemento; para activos fijos muestra las fichas disponibles. Los préstamos se consultan aparte, con responsable y cantidad pendiente.
- **Conectar:** usa la URL de la implementación de pruebas que termina en `/exec` y una cuenta administradora del laboratorio. Antes de enviar el usuario y la contraseña, la aplicación hace una consulta GET y exige `environment: "test"` y `labId`. El acceso y el inventario deben devolver el mismo laboratorio. Al actualizar vuelve a comprobarlo.
- **Copias:** puedes abrir y guardar JSON de hasta 25 MiB. Una copia local sin marcador de laboratorio sirve para análisis offline. Abrirla cierra la conexión y se muestra como consulta local. Cargar o actualizar una copia descarta la revisión de importación anterior.
- **Histórico:** abre una copia `.sqlite`, `.sqlite3` o `.db` exportada por SK Web. Se consulta en lectura, sin migrarla ni modificarla. La búsqueda y las fechas filtran el archivo completo; la pantalla muestra páginas. Exportar guarda todos los resultados del filtro en CSV para Excel.
- **Preparar importación:** descarga la plantilla CSV, completa `cantidadFisica` y elimina las filas que no hayas contado. Las columnas son `itemId;bodega;cantidadFisica;nombre`; el nombre es informativo. No cambies los identificadores. Usa `0` cuando hayas contado cero, y decimales sin separador de miles cuando el elemento lo permita. Abre el CSV (hasta 5 MiB), corrige los errores y revisa las diferencias. Los activos fijos se registran por ficha en SK Web y no admiten conteos por cantidad. **Exportar revisión solo guarda un JSON `inventory-import-v1`** para revisarlo posteriormente en SK Web; esta aplicación no lo envía ni lo aplica.

La URL elegida y la última copia válida se guardan en `%APPDATA%\SK-Escritorio-Pruebas`. La contraseña y el token de sesión permanecen en memoria y se descartan al cerrar o desconectar. Los archivos exportados se guardan únicamente donde elijas. La copia puede contener nombres de responsables de préstamos.

El botón **Abrir SK Web Admin** permanece sin destino hasta que el paquete tenga un enlace explícito al sitio de pruebas. La consulta de escritorio funciona sin ese enlace.

## Desarrollo

Desde la carpeta `desktop`, con una versión de Node.js compatible con `node:sqlite`:

```sh
npm ci
npm test
npm start
npm run package:windows
```

Versiones fijadas: Electron 45.7.0 y `@electron/packager` 20.3.1. El paquete Windows x64 se genera en `desktop/dist/SK Escritorio Pruebas-win32-x64`. Empaqueta esa carpeta completa en un ZIP. El empaquetador usa edición de recursos en JavaScript; no requiere Wine. La primera compilación descarga Electron para Windows si no está en caché.

El renderer no tiene acceso a Node ni a HTTP. El proceso principal valida los archivos, limita las acciones de red a acceso y consulta, y permite IPC solo desde su ventana local. El histórico usa SQLite en lectura. No se incluyen datos reales, perfiles de usuario ni credenciales en el paquete.

Para habilitar el enlace de Admin, crea opcionalmente `desktop/lab-config.json` antes de empaquetar, con las tres propiedades siguientes y los valores del laboratorio aprobado:

```json
{
  "environment": "test",
  "labId": "ID-DEL-LABORATORIO",
  "adminUrl": "https://TU-USUARIO.github.io/sk-web-pruebas/"
}
```

El enlace debe ser HTTPS en GitHub Pages y tener una ruta explícita de pruebas. Si hay una sesión abierta, su `labId` debe coincidir. Este archivo configura únicamente el enlace al sitio: la URL de Apps Script continúa vacía hasta que se escriba en Conectar.
