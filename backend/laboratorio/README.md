# SK Web — laboratorio de inventario

Esta edición se instala en un proyecto nuevo de Apps Script. Conserva una copia exacta de cada fuente y otra copia para trabajar. Las aplicaciones de operación y sus colas locales no se conectan a este proyecto.

## Qué se conserva

- El commit de origen del código queda en Git.
- Los JSON originales existentes se copian sin cambiar sus identificadores internos. Si una bodega todavía no tiene archivo, se conserva una constancia explícita de esa ausencia; no se crea una base vacía ni se supone saldo cero.
- La carpeta «Referencia original» guarda los JSON, sus huellas SHA-256 y el manifiesto de procedencia.
- Si una fuente ya usa el histórico operativo, se exige su SQLite vigente. Se conserva la copia exacta y se genera otra para pruebas, cambiando únicamente el identificador de fuente de la tabla `fuente`.
- La carpeta de pruebas conserva también las versiones de histórico que el servicio normal hubiera enviado a la papelera.
- La captura exige dos lecturas coincidentes de las fuentes. No reemplaza el cierre y la conciliación necesarios antes de una migración productiva.

Los datos y las propiedades con IDs reales permanecen en Drive/Apps Script. No se suben al repositorio.

## Preparación

1. Crear un proyecto independiente, por ejemplo «SK Web — Laboratorio inventario».
2. Registrar las fuentes en Git, ejecutar `node backend/laboratorio/empaquetar.cjs` e instalar todos los archivos del paquete generado. `PaqueteLaboratorio.gs` registra el commit y las huellas del código; un árbol con cambios sin registrar deja la comparación en revisión.
3. En propiedades del proyecto de pruebas indicar:
   - `SK_LAB_SOURCE_SCRIPT_ID`: ID del proyecto original, distinto del nuevo.
   - `SK_LAB_SOURCE_IDS`: objeto JSON con los IDs explícitos de los archivos originales existentes. Las claves admitidas son `central`, `production`, `desmin`, `obras` y `selectivos`; `central` siempre es obligatoria.
   - `SK_LAB_MISSING_SOURCES`, solo si faltan archivos: arreglo JSON con las claves ausentes, por ejemplo `["desmin","obras","selectivos"]`. Cada fuente debe figurar exactamente una vez, como ID existente o como ausencia declarada. El preparador verifica por nombre exacto que no haya candidatos antes y después de copiar los datos.
   - `SK_LAB_PRODUCTION_SETTINGS`: copia de los valores `enabled`, `allowSpareDelivery` y `transferStartAt` de la configuración original de Producción.
   - `SK_LAB_HISTORY_IDS`, si existe histórico operativo: objeto por fuente con `id` y `sha256` del SQLite vigente.
4. Si todavía se desconocen los IDs de los cinco JSON, ejecutar `inspeccionarFuentesLaboratorio` desde el editor del proyecto nuevo. Devuelve los candidatos exactos y sus características; no selecciona archivos ni modifica propiedades. Revisar los resultados antes de completar `SK_LAB_SOURCE_IDS`.
5. Ejecutar `prepararLaboratorioInventario`. Si cualquier comprobación falla, el proyecto no habilita acceso a los datos. Conservar cualquier carpeta parcial para diagnóstico. Se comprueba que el SQLite incluya cada registro retirado del JSON operativo, con su versión y contenido correctos. Los pendientes entre bodegas reconstruyen únicamente las señales de recuperación del laboratorio. Una bodega declarada ausente queda sin acceso operativo y con cantidades desconocidas en la consulta.
6. Ejecutar `ejecutarMigracionLaboratorio` para generar la propuesta y el informe. No aplica cambios de inventario.
7. Para conectar el escritorio al servicio, definir una contraseña exclusiva de pruebas de al menos 12 caracteres en `SK_LAB_ADMIN_PASSWORD` y ejecutar `crearAdministradorLaboratorio`. La propiedad temporal se elimina; el usuario es `laboratorio`.
8. Implementar este proyecto con su propia URL. Su respuesta de salud debe indicar `environment: "test"` y un `labId` no vacío. SK Escritorio de pruebas comprueba ambos antes de enviar credenciales.

No copiar las propiedades de autenticación, sesiones, invitaciones ni puentes del proyecto original. El preparador genera claves diferentes para el laboratorio.

## Aislamiento

El empaquetador sustituye los accesos a Drive del backend por un adaptador. El adaptador solo resuelve los IDs de trabajo presentes en el manifiesto y los históricos de su carpeta propia. No hace búsquedas globales por nombre, no abre originales ni copias de referencia y no crea bases vacías como alternativa. Rechaza toda operación sobre una fuente declarada ausente. Si falta configuración, falla sin acceder a Drive.

`comprobarReferenciasLaboratorio` verifica que las copias de referencia siguen iguales y señala qué copias de trabajo cambiaron. No modifica los originales ni restaura automáticamente una copia sobre otra.

## Comparación de la migración

Cada ejecución crea cinco archivos nuevos en «Comparaciones»: el snapshot de entrada, una consulta compatible con el escritorio, el candidato de inventario unificado, el reporte y el manifiesto final con huellas. La ausencia del manifiesto final señala una ejecución incompleta. No se sobreescriben resultados anteriores.

El archivo `consulta-escritorio-…json` se abre directamente en SK Escritorio. Contiene el catálogo, las cantidades disponibles, préstamos y traslados de la consulta, con el identificador del laboratorio; no incluye la copia completa del registro de personal ni credenciales. Permite analizar los datos antes de implementar una URL de servicio.

El candidato conserva un catálogo común, aperturas de cantidades por bodega, fichas individuales de activos, préstamos y traslados separados. Las cantidades de activos se derivan de las fichas; no se crean saldos manuales para ellos. Los movimientos anteriores se conservan en las referencias originales: la migración no inventa transacciones para reconstruirlos.

El reporte compara saldos, responsables de préstamos e identidades de activos y clasifica el resultado como `ready`, `review` o `blocked`. Una fuente desconocida, un saldo diferente, un criterio ambiguo o una copia que cambie durante la lectura impiden dar el resultado por listo. `ready` significa que el candidato se pudo verificar; nunca significa que se aplicó a una aplicación.

Las ausencias documentadas bloquean la aprobación completa, pero no se confunden con archivos que desaparecieron o cambiaron durante la migración. Se conservan sus comprobaciones en el manifiesto y no se generan aperturas para esas bodegas.

## Alcance de esta etapa

La primera aplicación de escritorio consulta el catálogo común, saldos por bodega, préstamos e histórico, y prepara importaciones. Las confirmaciones de cambios corresponden a SK Web. La nueva representación de inventario se evalúa sobre las copias; instalar este paquete no cambia el modelo de escritura de las aplicaciones originales.
