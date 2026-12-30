## Acceso sin conexión

Después de instalar esta versión, inicia sesión con internet en cada aplicación y dispositivo que vas a usar. Espera la sincronización y revisa la fecha de la copia antes de bajar a la mina. Cada cuenta necesita su propia validación en ese navegador o perfil de Windows. Por seguridad, al recargar o cerrar la aplicación se vuelve a pedir la contraseña.

- El plazo local es de hasta 24 horas desde la última validación en línea o sincronización correcta. Volver a entrar sin red, cambiar de turno o abrir la pantalla de inicio no renueva el permiso.
- Las bodegas y Labor requieren además que siga vigente la sesión de la central. Las nuevas sesiones de la central duran 24 horas. Una versión antigua de la central o una sesión anterior a la actualización puede vencer antes.
- SK Admin puede seguir trabajando localmente hasta 24 horas desde la última confirmación. Si la sesión central ya venció, vuelve a ingresar con internet para enviar pendientes.
- Análisis muestra los resúmenes descargados para la cuenta. Comprueba la fecha del corte. Los datos ya consultados son de solo lectura y no se actualizan al abrirlos sin conexión.
- Al tercer error consecutivo quedan dos intentos. Al cuarto queda uno. El quinto elimina la autorización de ingreso sin conexión para esa cuenta y aplicación en ese dispositivo. Solo un nuevo acceso correcto con internet permite volver a usarla. Un ingreso correcto antes del quinto error reinicia el contador. Un error de red por sí solo no consume intentos.

## Cambio de turno y recuperación

Usa Salir en cada módulo. Volver al inicio puede dejar sesiones abiertas. Evita guardar contraseñas en el navegador de una tablet compartida. La actualización retira los comprobantes de acceso del formato anterior. No borres los datos del sitio ni el perfil del equipo.

La sesión se guarda cifrada con AES-GCM, con una clave derivada mediante PBKDF2-SHA-256 y 600 000 iteraciones y una segunda clave no exportable del navegador. Las claves se generan con aleatoriedad independiente. El contador se conserva al reiniciar. El aislamiento del perfil, el bloqueo de pantalla y el cifrado del equipo siguen siendo necesarios. Una revocación central no puede conocerse hasta recuperar comunicación.

La base de credenciales está separada de los registros y borradores. El vencimiento, el bloqueo y la salida no eliminan los movimientos guardados. Se conserva la política de sincronización de registros anteriores, sin establecer un límite de antigüedad. Un formulario aún sin guardar no equivale a una operación confirmada en el dispositivo.
