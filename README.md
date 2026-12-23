# Planificación Semanal de Ventas

Plantilla en línea para que cada representante comercial programe su semana de trabajo
(ubicación, cliente, trabajo a realizar, venta a concretar) y reporte lo ejecutado
(estado, venta realizada, observaciones). Acceso desde celular o laptop, con login real:
**cada vendedor solo ve y edita sus propias filas; el administrador ve la programación de todos.**

## Requisitos
- Node.js 18+ (ya disponible en este equipo). Sin dependencias externas.

## Ejecutar en local
```bash
cd planificacion-ventas
node server.js
```
Abre **http://localhost:3000** en el navegador. Para usar desde el celular en la misma
red WiFi, abre `http://<IP-local-del-equipo>:3000` (ej. `http://192.168.1.20:3000`).
La IP local la ves con `ipconfig` (Windows) en "IPv4".

## Acceso desde Internet (para que los vendedores entren desde cualquier lugar)
El servidor debe quedar alojado (hosting). Opciones sencillas y gratuitas:
- **Render / Railway / Fly.io**: sube esta carpeta como proyecto Node, comando de arranque
  `node server.js`, y se genera un link público (https).
- **VPS propio**: corre `node server.js` y expón el puerto 3000 (con nginx + HTTPS recomendado).
- Rápido para probar: tunnel `cloudflared` o `ngrok` apuntando al puerto 3000.

## Credenciales iniciales (cámbialas en el panel de administrador)
- Administrador: `hector` / `rainbow2026`
- Vendedores: `marco`, `antony`, `joan`, `alfredo` / `ventas2026`

## Gestión de vendedores
Como administrador (botón **Gestionar vendedores**) puedes:
- **Agregar** un vendedor o administrador más.
- **Renombrar** (nombre y usuario).
- **Cambiar la contraseña** temporal.
- **Retirar** un vendedor (sus actividades se eliminan con él).

Esto cubre "agregar, retirar o renombrar vendedores" sin tocar código.

## Campos de cada actividad
Representante (automático), Semana, Día, Ubicación, Cliente, **Tipo de Actividad**,
Producto a promocionar, **Descripcion de la actividad** (antes «Trabajo a realizar»),
Venta a concretar (US$), Estado (En curso / Realizado / No realizado),
Venta realizada (US$), Observaciones del representante. En el detalle, el supervisor y el administrador pueden agregar **Observaciones del responsable** a las actividades de su alcance; además, un vendedor (`retail` o `kam`) puede escribirlas en las actividades de los promotores que tiene directamente a cargo. El representante las consulta y el calendario muestra un signo rojo `!` cuando hay una instrucción. Este campo es independiente y no reemplaza las observaciones anteriores del representante. El **Tipo de Actividad** es una lista
desplegable con 16 opciones en orden alfabético, con «Otros» al final (Charla técnica,
Cierre de venta, Cobranza, Día de campo, Evaluación de ensayo, Negociación de venta,
Presentación de la línea Rainbow, Promoción en mostrador, Recojo de documentación,
Recojo mercadería, Sell-out, Trabajo de gabinete, Transporte de mercadería,
Validación producto en campo, Visita agricultores, Otros); también está disponible
al asignar tareas ToDo.
La **Semana** se calcula sola desde la fecha
y no es editable; el **Estado** no aparece en el formulario (todo registro nace
«En curso») y se resuelve en el detalle junto con si la venta se concretó, el
motivo cuando no se logró y el monto real de la venta.

## Panel superior de metas (app unificada)
En `/` y `/app`, arriba de la barra de herramientas de Ventas se muestra:
- 4 KPIs y una barra de avance. Para un **vendedor** son su meta personal
  (Mi meta / Realizado / Falta / % Cumplimiento). Para un **supervisor,
  coordinador o administrador** —roles que *no* tienen meta de ventas propia—
  los KPIs resumen a todo su equipo («Meta del equipo»), en lugar de mostrar
  «Mi meta US$ 0,00 / Sin meta asignada».
- Tabla **Vendedor / Meta / Realizado / Falta / %** con total del equipo y una
  mini barra por vendedor. Los vendedores (`retail`, `kam`) aparecen como filas
  principales; los promotores vinculados se consultan desplegando la flecha junto
  al vendedor (efecto cortina), no como integrantes paralelos del equipo. La meta
  interna del promotor se muestra en su desglose pero no se suma a **Meta del
  equipo**. Sus ventas sí se agregan al realizado y avance de su vendedor. Un
  promotor sin vendedor asociado queda bajo un grupo separado para no ocultarlo.
  Un clic en un nombre abre el **Calendario** de esa persona, selecciona su nombre,
  muestra solo sus actividades y desplaza la pantalla hasta esa vista. Al entrar
  después a **Plan del mes**, se abre el plan del mismo representante y periodo.
- En la cabecera del **Calendario** se eligen el **Vendedor (equipo)** y el
  **mes** desde listas desplegables; se conservan «Anterior», «Hoy» y
  «Siguiente». Para supervisor/admin quedan ocultos los filtros secundarios de
  semana, estado y origen; sus controles se conservan internamente.
- Pestañas **TOTAL** (suma anual) + Ene…Dic, selector de año y botón para plegar
  el panel (la preferencia se recuerda en el navegador).

### Escala de avance (una sola barra)
Hay **una única** barra, bajo los 4 KPIs; se eliminó la barra repetida que iba
debajo de la tabla. La escala completa (0–100%) siempre está visible con
**rojo 0–50% / ámbar 51–85% / verde 86–100%** y transiciones degradadas suaves
para que no se vean bloques. El tramo ya logrado se muestra con los colores
intensos, el resto va atenuado por un velo, y una marca vertical señala el
porcentaje actual. Las mini barras de cada representante y las barras de metas
de `/index.html` usan exactamente el mismo componente y la misma escala.

El alcance lo fija el servidor: `/api/users`, `/api/goals` y las filas visibles ya
aplican `idsVisiblesPara()`, de modo que **cada supervisor ve únicamente las ventas
de su equipo**. `ventaRealizada` se suma por `dia` dentro del periodo elegido;
cuando no hay meta asignada se muestra «—» en lugar de un 0% engañoso.

## ToDo visible
Debajo de la barra de herramientas hay una tarjeta **ToDo** permanente, con el
número de tareas pendientes (también como contador en el botón de la barra):
- El **representante** ve únicamente las tareas que le asignaron y puede pulsar
  «Programar» para cargarlas en el formulario.
- El **supervisor / coordinador / administrador** ve las de su equipo, con el
  nombre del asignado, y además puede usar «+ Asignar tarea».
- El alta y el borrado siguen siendo exclusivos de jefes de equipo; el modal
  «Tareas ToDo» se conserva para asignar. Al guardar la actividad programada
  la tarea se elimina sola.

## Plan del mes
El selector de vistas de Ventas pasa a ser **Calendario / Plan del mes / Resumen**
(el botón «Lista» queda oculto). El botón «Productos» se elimina de la barra:
el catálogo de **Key Products** vive ahora dentro del **Gestor de parámetros**.

**Plan Key Product**
- Selecciona un **Key Product habilitado** y busca un **cliente del maestro**.
  «Crear plan Sell-out» guarda y abre una ficha plegable para ese par.
- Puedes repetir un producto con otros clientes o seleccionar otros productos
  con el mismo cliente. El mismo par no se duplica para el representante y mes.
- Cada ficha tiene **Venta planificada del mes (US$)** y **Comentarios del
  supervisor**. Solo supervisor/admin pueden editar el comentario; el
  representante lo puede leer. «Guardar datos del plan» persiste esos campos.
- Dentro de la ficha puedes agregar varias actividades con fecha del mismo mes,
  tipo configurable en el Gestor y descripción. Se crean como filas reales de
  Ventas con la etiqueta **P · Plan del mes** y el producto y cliente de la ficha.
  El monto mensual se guarda una sola vez en la ficha, no en cada actividad.
- Al agregar una actividad se puede solicitar apoyo, opcionalmente, a Josselyn
  (Marketing), Dayana (Desarrollo) o Hector (Marketing y Desarrollo). Cada persona
  seleccionada recibe una fila vinculada en su propio Calendario; la solicitud
  queda identificada en la actividad original. Al borrar la actividad o su ficha,
  también se retiran únicamente esas filas de apoyo vinculadas.
- Al desplegar una ficha editable, **Eliminar plan** pide confirmación e identifica
  el producto y el cliente. Al confirmar, se borran solo esa ficha y sus actividades
  vinculadas del Calendario, incluso si ya fueron reportadas. No se eliminan otras
  fichas, actividades manuales ni registros históricos. El representante puede
  eliminar sus fichas; supervisor/admin, las de su alcance. Coordinación solo consulta.
- «Plan anterior · solo consulta» mantiene visibles los datos históricos cuando
  existen. El cambio de interfaz no borra sus registros del calendario.

**Gestor de parámetros** (solo supervisor/admin, pestaña dentro de Plan del mes)
- Alta, baja y renombrado de actividades KEY.
- Clientes destacados (estrella y orden arriba en la elección del rep).
- **Productos Key disponibles**: marcas cuáles podrá elegir el representante en
  «Elegir Key Product». Sin marcas, se ofrecen todos los Key Products activos.
- Catálogo de productos con estrella: alta, baja lógica, recategorización y
  exportación a Excel.

Datos en `data/plan-mes.json` y `data/plan-config.json`, incluidos en
backup/restore. El rep edita solo su plan; supervisor/admin editan parámetros y
ven los planes de su equipo; el coordinador solo consulta.

## Campañas de incentivo (pestaña «Incentivos» de Ventas)
Sistema separado de las actividades y de las metas: no altera el calendario ni los
registros existentes. Datos en `data/campanas.json` y `data/incentivos.json`,
incluidos en el snapshot de backup/restore.

- **Supervisor / admin**: crean campañas con rango de fechas y seleccionan un
  **Tipo de bono** (Bono por campaña, Bono por oportunidad, Bono por obsolescencia,
  Bono por producto u Otros). Seleccionan productos desde el catálogo activo; por
  producto de campaña fijan la unidad (kg o L) y el precio base. Definen condiciones
  libres y participantes. El porcentaje lo fija el jefe (ej. 50% vendedor / 50%
  promotor) y el promotor se asigna
  **por vendedor**. En cada venta sin pago, el supervisor puede pulsar **Editar**
  para elegir **Aprobar** o **Rechazar**; al rechazar debe escribir el
  **motivo** en una ventana flotante (obligatorio, se muestra en la tabla y en el
  Excel). Las ventas con algún pago registrado quedan protegidas. Cierran campañas
  y registran el pago de bonificación **por persona y campaña** (fecha = fecha de
  bonificación).
- **Coordinador**: ve **todas** las campañas y **todas** las ventas de todos los
  representantes (consolida resultados y presenta los avances, aunque no tenga
  vendedores asignados como responsable) y puede **exportar un Excel consolidado**
  de todas las campañas activas visibles (`Campañas activas`, `Detalle` y `Liquidacion`).
  El detalle conserva el nombre real de quien revisó/aprobó las ventas procesadas.
  En las pendientes muestra el supervisor asignado al vendedor; si no hay uno
  asignado, solo usa al creador de la campaña cuando también es supervisor. Si
  no existe supervisor identificable, indica «No asignado» en vez de «Pendiente
  de revisión». No configura, no aprueba y no registra pagos.
- **Módulo Recursos Humanos**: disponible para los roles administrador y coordinador,
  con la primera y única pestaña **INCENTIVOS**. Reutiliza la consulta de campañas y
  ventas, y el mismo Excel consolidado de campañas activas visible para Josselyn; es
  de solo lectura y no muestra las herramientas genéricas de creación/edición del módulo.
- **Representante / promotor**: ven las **condiciones de la campaña** (tipo de
  bono, vigencia, productos, precios base y su reparto) y cargan sus ventas con
  cliente, número de factura obligatorio (visible en el detalle y Excel), fecha dentro del rango, producto,
  cantidad y precio facturado **sin IGV**. El precio base se muestra en solo lectura;
  el servidor calcula con el valor fijado en la campaña, ignorando cualquier valor que
  enviara el navegador. Cada venta nace
  `Pendiente`: el incentivo se calcula y se muestra,
  pero no entra al total pagable hasta la aprobación del supervisor.

El incentivo lo calcula **el servidor**, con el precio base y el porcentaje
guardados al cargar (si la campaña cambia después, las ventas antiguas no se
alteran): `(precio facturado − precio base) × cantidad`, repartido según los
porcentajes. Si el precio facturado es menor al base, el incentivo es 0.
Dos decimales y moneda US$. Borrar una campaña con ventas exige `confirmar:
"BORRAR"` y elimina también sus ventas en cascada.

## Apariencia
Fondo de página claro (`--page`) y verde oscuro (`--bg`) reservado para cabeceras,
pestaña activa y acentos, de modo que el encabezado del panel de metas ya no se
confunde con el fondo. Tarjetas con sombra, cabecera con filete verde y botones
secundarios en verde suave. Aplica a Ventas, I+D, Marketing y a `/index.html`.

## Colores de estado en Ventas
`En curso` = **gris claro** (`#D1D5DB`) con texto oscuro; `Realizado` = verde (✓) y
`No realizado` = rojo (✗). En el calendario con el filtro «Todos» el color de la
pastilla identifica al representante y la marca gris ● identifica «En curso».

### Oportunidades de venta en el calendario
Toda actividad con **Venta a concretar (US$) > 0** lleva un distintivo **$** ámbar al
inicio de la pastilla, tanto con el filtro «Todos» como con un representante
seleccionado. El `$` se coloca antes del nombre del cliente para que no quede
oculto por el recorte de textos largos; al pasar el cursor se ve el monto
programado. La leyenda del calendario explica el símbolo y resume cuántas
oportunidades hay en el mes visible y por cuánto dinero, siempre sobre las
filas que el usuario tiene permiso de ver (servidor mediante `idsVisiblesPara()`).
El distintivo es informativo: no sustituye la marca ✓ / ✗ / ● del estado.

## Seguridad
- Contraseñas hasheadas (scrypt) y sesión por cookie HttpOnly.
- **Aislamiento a nivel de servidor**: la API filtra las filas por dueño; un vendedor
  no puede leer ni modificar las actividades de otro (se probó: devuelve 403).
- El administrador tiene vista "Todos" y puede filtrar por vendedor, además de crear
  actividades a nombre de un vendedor.

## Datos
Se guardan en `data.json` (mismo carpeta). Haz respaldo de ese archivo.
Para empezar de cero, borra `data.json` y reinicia el servidor (resembra los usuarios).

## Personalización
- Moneda: en `server.js` los montos son numéricos; el símbolo "US$" se muestra en el
  frontend (`index.html`). Para otra moneda, cambia "US$" en `index.html`.
- Más campos: agrégalos en `cleanRowInput()` (server.js) y en el formulario (index.html).
