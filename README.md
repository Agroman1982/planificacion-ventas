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
Venta realizada (US$), Observaciones. El **Tipo de Actividad** es una lista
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
  mini barra por representante. **Sólo aparecen vendedores** (`retail`, `kam`,
  `promotor`): los jefes no se listan ni se cuentan en el Total. Un clic en un
  vendedor aplica el filtro a Calendario, Lista y Resumen.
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

## Campañas de incentivo (pestaña «Incentivos» de Ventas)
Sistema separado de las actividades y de las metas: no altera el calendario ni los
registros existentes. Datos en `data/campanas.json` y `data/incentivos.json`,
incluidos en el snapshot de backup/restore.

- **Supervisor / admin**: crean campañas con rango de fechas, varios productos
  (precio base y unidad kg o L por producto), condiciones libres y participantes.
  El porcentaje lo fija el jefe (ej. 50% vendedor / 50% promotor) y el promotor se
  asigna **por vendedor**. Aprueban ventas o, al **rechazar**, deben escribir el
  **motivo** en una ventana flotante (obligatorio, se muestra en la tabla y en el
  Excel). Cierran campañas y registran el pago de bonificación **por persona y
  campaña** (fecha = fecha de bonificación).
- **Coordinador**: ve **todas** las campañas y **todas** las ventas de todos los
  representantes (consolida resultados y presenta los avances, aunque no tenga
  vendedores asignados como responsable) y puede **exportar el Excel**
  (`Detalle` + `Liquidación`) para encargarse de la liquidación. No configura,
  no aprueba y no registra pagos.
- **Representante / promotor**: ven las **condiciones de la campaña** (vigencia,
  productos, precios base y su reparto) y cargan sus
  ventas: cliente, fecha dentro del rango, producto, cantidad y precio facturado
  **sin IGV**. Cada venta nace `Pendiente`: el incentivo se calcula y se muestra,
  pero no entra al total pagable hasta la aprobación del supervisor.

El incentivo lo calcula **el servidor**, con el precio base y el porcentaje
guardados al cargar (si la campaña cambia después, las ventas antiguas no se
alteran): `(precio facturado − precio base) × cantidad`, repartido según los
porcentajes. Si el precio facturado es menor al base, el incentivo es 0.
Dos decimales y moneda US$. Borrar una campaña con ventas exige `confirmar:
"BORRAR"` y elimina también sus ventas en cascada.

## Plan de mes (de la meta al calendario)
Cada representante puede armar su **cartera objetivo** a inicio de mes: elige
clientes con autocompletado, producto del catálogo, monto esperado y número de
contactos. El panel muestra dos coberturas: **total** (sobre la meta) y
**diferenciada** (sobre la cuota mínima de productos diferenciados). La cuota
por defecto es 30%, es editable por el supervisor y se guarda también dentro de
cada meta (`cuotaDiferenciadaPct`). Guardar el borrador **no** crea nada en el
calendario: las actividades se crean solo al pulsar **Generar actividades**.

**Ciclo generado** (días configurables, por defecto 17 al 23, sin importar el día
de la semana):

| Fase | Cuándo | Contenido |
|---|---|---|
| `demanda` / `seguimiento` | Días 1 a 16 | Promoción de diferenciados; mínimo 2 contactos, sin monto |
| `activacion` | Día 17 | Oferta, promoción, bonificación, descuento o envío gratis al cliente |
| `cierre` | Día 23 | Visita de cierre con el monto completo en `ventaConcretar` |
| `oportunidad` | Cualquier día | Ventas que aparecen en el mes; suman al realizado sin borrar el plan |

Los genéricos tienen pedido base + cierre, sin obligación de demanda. Solo el
cierre carga el monto, para no contar dos veces la misma venta. Las actividades
son **filas normales de Ventas** con `planId`, `targetId`, `planFase`,
`esDiferenciado` y `productoId`, por lo que calendario, listas, resumen, Excel y
permisos siguen funcionando igual. El calendario añade una letra de fase (D, S,
A, C) junto al `$` de venta programada.

**Eliminar actividades**: la pestaña *Actividades* del plan muestra las filas ya
generadas con fecha, fase, cliente, producto, monto, estado y un botón `×`.
Ese botón retira la actividad del calendario y actualiza el contador del plan;
si se elimina una activación con bono pendiente, el bono también se retira de
*Incentivos*. Solo se pueden borrar actividades `En curso` sin venta realizada;
lo ya concretado, aprobado o pagado conserva su historial.

**Bonificaciones**: en la pestaña *Bonificaciones* se define la mecánica para el
cliente y, si aplica, un **monto libre para el vendedor**. Ese bono se crea en
`incentivos.json` con `tipo: "bonoActivacion"`, nace `Pendiente` y sigue el ciclo
Pendiente → Aprobado → Pagado igual que una venta de campaña. Si se elige una
campaña existente, el reparto de esa campaña se aplica al bono. La pestaña
**Incentivos** muestra el consolidado: ventas de campaña + bonos de activación,
con su propia tabla, aprobación, pago y hoja «Bonos de activación» en el Excel.
El monto del bono **no** suma a la meta: es incentivo, no facturación.

**Catálogo de productos**: botón *Productos* (solo supervisor/admin). Carga
inicial: 84 productos del Excel, 31 diferenciados y 53 genéricos. Permite
agregar, retirar (baja lógica: `activo: false`, nunca borrado) y recategorizar.
La categoría se resuelve siempre desde el catálogo al generar; las actividades
ya creadas conservan la categoría vigente en ese momento. Se puede exportar a
Excel. Los representantes solo ven el desplegable de productos activos.

**Configuración**: el supervisor edita desde el panel la ventana de cierre,
la cuota por defecto, los contactos mínimos y el `order` de los botones. La
ubicación de *Plan de mes* y *Productos* es configuración (`botones[].order`),
no código fijo: moverlos no migrar datos. Si la meta cambia a mitad de mes, el
plan guarda `metaSnapshot`; regenerar solo reemplaza lo aún no realizado ni
pagado. Datos en `data/planes.json`, `data/catalogo-productos.json` y
`data/plan-config.json`, incluidos en backup/restore.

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
