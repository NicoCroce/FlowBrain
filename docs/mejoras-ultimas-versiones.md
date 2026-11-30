# FlowBrain · Mejoras de las últimas versiones

Resumen de lo que cambió en `@nicocroce/flowbrain` desde la 0.4.0 hasta lo que todavía no se publicó (la próxima 0.8.0). La fuente es [`packages/flowbrain/CHANGELOG.md`](../packages/flowbrain/CHANGELOG.md); el porqué de cada cambio está en [`docs/DECISIONS.md`](DECISIONS.md) (número de decisión entre paréntesis).

| Versión | Fecha | Tema principal |
|---|---|---|
| **Sin publicar (0.8.0)** | — | Visibilidad completa, camino de error, envoltura, ejecutores compartidos |
| 0.7.0 | 2026-11-29 | Efectos externos, diagrama por niveles, ficha única |
| 0.6.0 | 2026-11-29 | Despacho dinámico por sitio de llamada, columnas por cadena |
| 0.5.0 | 2026-11-28 | Botón Agente, trazabilidad completa (2D/3D) |
| 0.4.0 | 2026-11-27 | Un solo pedido al agente, pantalla Borradores |

---

## Sin publicar · próxima 0.8.0

### Para el agente (MCP) y el índice

- **No se recorta nada de lo que FlowBrain entiende del proyecto** (dec. 260). Desde la primera versión había topes:
  - Fichas (de ellas salen el 2D, el 3D y `trazabilidad`): 25 pasos y 6 niveles.
  - Agente: 200 pasos y 12 niveles.
  - Pantallas: 300 pasos y 12 niveles.
  - Entre cerebros: 60 pasos y 10 niveles.
  - Respuestas del MCP: unos 2000 tokens por defecto.
  - `trazabilidad`: 150 nodos.
  - `quien_llama`: 3 niveles.
  - `recorrer_grafo` y `trazar`: 5 niveles.
  - `recorrido`: 3 endpoints.

  Ahora todo va entero. Solo se recorta si el agente pide un presupuesto o una profundidad. En gestDoc, `dailyReport.generateManual` recupera 13 métodos y una tabla, y el `recorrido` del MCP pasa de 34 pasos (con 18 omitidos) a 52. Indexar no tarda más.
- **Camino de error (`siFalla`)** (dec. 256). Una llamada hecha solo cuando algo falla ya no es un paso del flujo. Cuenta así lo que está dentro de un `catch`/`except`/`rescue`, de un `.catch(…)`, de un `onError` o de un `if err != nil`. Aparece aparte, y los adaptadores de errores, logs de error y rollbacks quedan marcados como piezas de manejo de errores.
  - Lenguajes: TS/JS y PHP por árbol; Python, Ruby, Go, Java, Kotlin, C#, Scala, Swift y Dart por texto. Los extractores pueden marcar (`si_falla`) o corregir.
  - En gestDoc, `TRPCErrorAdapter.adapt` deja de ocupar 10 pasos del recorrido.
  - Coverage cuenta el camino de error, y Fidelidad avisa cuando un lenguaje no se puede leer.
- **Envoltura de endpoints (`envueltoPor`)** (dec. 257). Middleware, guardas, interceptores, validación y filtros forman la envoltura del endpoint, en orden y cada uno con su rol (por ejemplo `cors → cookieParser → pinoHttp → isAuthed → input → handler`).
  - `impacto` sobre un middleware llega a todos los endpoints que envuelve. En gestDoc, la guarda de tRPC envuelve 47 de 53 endpoints.
  - Frameworks: Express, Koa, Fastify, Hono, tRPC, NestJS, Next.js, Laravel, Django, Flask, FastAPI, Spring, ASP.NET, Go (gin, chi, echo) y Rails. Los demás se declaran con extractores (`envuelve`).
- **Ejecutores compartidos sin caminos ajenos** (dec. 259). Subir o bajar por un `executeUseCase`, un mediador o un bus sigue solo los caminos reales. Aplica a `trazabilidad`, `quien_llama`, `impacto` y `riesgo`. En gestDoc, `quien_llama GetExpiringLicenses.execute` pasa de 51 endpoints a 1.
- Los proyectos ya indexados se reindexan solos.

### En el visor

- **Filtro «Niveles de métodos»** en el Diagrama (2D) (dec. 260). Cada nivel se prende y se apaga por separado.
  - El inicio (funcionalidad, pantalla, endpoint) y el final (tablas, externos, colas) se ven siempre.
  - Lo oculto deja una flecha punteada que pasa por encima («pasa por 3 métodos ocultos: …»). Se ocultan piezas, nunca relaciones.
- **«Mostrar transversales»** ya no aparece cuando hay 0.
- **Resaltado real al elegir un método** (dec. 259). En gestDoc, `getExpiringLicenses` encendía 22 métodos y ahora 6, el camino real hasta el endpoint. Lo mismo vale en la trazabilidad completa, el 3D y la vista Impacto.
- **Insignias de error y tira de envoltura** (dec. 258).
  - «⚠ adapt» marca, en la caja de un método, lo que llama si falla.
  - El endpoint muestra su envoltura en chips de color por rol («cors · cookieParser · pinoHttp · +2»).
  - Al pasar el mouse se ilumina quién lo usa, y el clic abre la ficha.
  - Fichas nuevas: «Envoltura», «Si falla», «La usan si falla N piezas» y «Envuelve a N endpoints». En el 3D, «⚠» y «◆» marcan esas piezas.
- **«Ver su trazabilidad completa →»** en la ficha de una funcionalidad o pantalla (dec. 254). Abre directo el 2D, con un enlace compartible `#/traza/<id>`.
- **Punto de salida de flechas** (dec. 255). Cada caja tiene un punto de su color donde sale cada flecha, así ya no se confunde con una flecha que solo pasa al lado.

---

## 0.7.0 · 2026-11-29

### Para el agente y el índice

- **Efectos externos** (dec. 251). FlowBrain detecta las llamadas a SDKs y a APIs de terceros: mail, archivos, cobros, mensajes, caché e IA. Funciona en TS/JS, Python, Go, Java/Kotlin y PHP, cruzando el manifiesto con los clientes creados o inyectados.
  - Crea un nodo externo por proveedor («SMTP · nodemailer», «AWS S3»), con su categoría y sus variables de entorno.
  - `impacto` sobre un proveedor llega a sus funcionalidades.
  - Lo que no se reconoce queda como hueco de fidelidad para el agente, y los extractores pueden declarar o quitar efectos (`efectos`).
- **Reindexado automático de índices viejos**:
  - `flowbrain status` los marca;
  - `flowbrain sync` los reindexa aunque el código no haya cambiado;
  - el menú lo propone;
  - el MCP avisa en cada respuesta.

  `flowbrain coverage` cuenta los efectos externos y los que quedaron sin clasificar.
- **`trazabilidad` del MCP lee el camino principal** (dec. 247). Marca las piezas transversales (`shared_executor`, `utility`), el nivel de cada método y los `atajos` a través de ejecutores. Es la misma función que usa el visor.

### En el visor

- **Diagrama (2D) por niveles** (dec. 246). Los métodos van en columnas (controlador, servicio, caso de uso, repositorio…) con flechas hacia la derecha.
  - Los ejecutores compartidos y las utilidades se ocultan como transversales: quedan una flecha «vía …» o un «+N», y «Mostrar transversales» las vuelve a dibujar.
  - El hover o la selección ilumina la trazabilidad completa de la pieza (dec. 248).
- **3D de la traza sin transversales** (dec. 250).
- **Tablas en la ficha del método** (dec. 249). Hay un bloque por tabla que el método lee o escribe, con columnas «lee/escribe», «lee 4 de 15» y la grilla completa.
- **Ficha de tabla filtrada por método** dentro de la traza. Tiene chips por método, «Toda la cadena» y el conteo de métodos por columna.
- **Ficha única de pieza** (dec. 253). Es la misma en el Mapa 3D y en la traza (2D/3D), con secciones fijas en este orden:
  1. Qué es
  2. Dónde vive
  3. Confianza
  4. Si cambia
  5. Conexiones
  6. Acciones

  Solo cambia el encabezado. Ver código y Pedir al agente también llegan al mapa.

---

## 0.6.0 · 2026-11-29

### Para el agente y el índice

- **Despacho dinámico resuelto por sitio de llamada** (dec. 244). Antes, `executeUseCase({ useCase })` → `useCase.execute()`, un `handler.handle()`, una estrategia o un bus iban a todas las implementaciones, y cada endpoint parecía tocar las tablas de todos.
  - Ahora cada endpoint baja solo por el caso de uso que le pasa su servicio.
  - `bus.execute(new X())` va al manejador de `X`.
  - Lo que no se puede saber queda como un paso con aviso y sus candidatos.
  - TS y PHP lo resuelve el parser; Java, C#, Python, Go y el resto, un extractor con `despacho`/`liga`.
- **Despachos sin resolver como huecos** en Cobertura y Fidelidad, con una tarea para el agente. Las guías enseñan a detectarlos y completarlos en cualquier tecnología.
- **Accesos a tablas que se perdían.** Llamadas como `Modelo.findOne<Modelo>(` o las partidas en varias líneas ya se recuperan: el índice aprende de lo que ya reconoce qué receptor va a qué tabla.
- **`trazabilidad` del MCP** devuelve las columnas de cada acceso.

### En el visor

- **«Mostrar trazabilidad completa» y «Trazar desde acá»** siguen solo los recorridos que pasan por el camino trazado.
- **Columnas por cadena en la ficha de tabla** («Esta cadena escribe 2 de 15 columnas · lee 3»). Las columnas tocadas van primero, una columna que no está en el esquema se marca así, y «Quién la lee/escribe» muestra las columnas de cada uno.
- **Barra lateral plegable** en el Mapa 3D. Ctrl/⌘+B la alterna, se asoma al pasar el mouse por el borde y recuerda su estado.
- **«Ver los cambios»** en «A revisar» ya no desborda el panel.

---

## 0.5.0 · 2026-11-28

- **Botón Agente único**, como un carrito, con tres etapas: «Por pedir», «Trabajando» y «A revisar». Reemplaza la bandeja «Pedido (N)», el aviso de borradores y la pestaña Borradores. En «A revisar» se acepta, se descarta o se pide corrección sin cambiar de pantalla.
- **«Mostrar trazabilidad completa»** en cualquier nodo del Mapa 3D. Muestra la cadena de punta a punta (funcionalidad → pantalla → hook → endpoint → método → tabla), en las dos direcciones y entre cerebros, en dos vistas:
  - **Diagrama (2D)**: una caja por cerebro y una columna por capa.
  - **En los cerebros (3D)**.

  Cada pieza tiene su ficha (evidencia, fidelidad, impacto, lo propio de su tipo) con Ver código, Trazar desde acá y Pedir al agente. Abajo van la lista con evidencia `repo:ruta#Ln`, los huecos y lo que quedó afuera. El MCP suma la herramienta `trazabilidad`.
- **Lotes con el agente probados con un agente real**:
  - encuentra la carpeta de cada repo;
  - en «Trabajando», lo que corre va primero;
  - un lote cancelado ya no muestra US$ 0.000.

---

## 0.4.0 · 2026-11-27

- **Un solo pedido al agente** para todo el visor: la bandeja «Pedido (N)» junta tests y archivos con el costo estimado por tipo, y «Pedir todos» manda un lote por tipo.
- **Sin asociar**: hay «Pedir», «Pedir los N» por carpeta o lista, envío en tandas de hasta 30 archivos por cerebro, y «Descargar .md».
- **Especificaciones**: agrupar o escribir casos de uso y las correcciones se suman al pedido, sin recuadros para copiar.
- **Fidelidad**: «Pedir» por archivo o lista. El agente solo declara en la carpeta del cerebro, y al terminar se reindexa.
- **Contratos**: cada problema de deriva se pide. El agente nunca borra. Un endpoint se puede marcar «Sin uso a propósito», también para el MCP.
- **Pantalla Borradores**: muestra lo que el agente dejó en `_drafts/` y qué cambia, con Aceptar (como `flowbrain promote`, y se deshace si el cerebro deja de compilar), Descartar y Pedir corrección.
- **Funcionalidades**: hay «Pedir descripción», «Pedir casos de uso y especificaciones», «Pedir las N» y «Pedir que proponga las funcionalidades». Todo va a borradores en `_drafts/product/`.
- **Resultado de cada ítem** al terminar un lote: «✔ Resuelto por el agente» con lo que cambió, o «No lo pudo resolver» con el motivo y «Pedir de nuevo». El visor trae solo los datos nuevos, sin recargar.

---

## Topes que todavía quedan (para tenerlos a la vista)

**Corrección del 2026-11-29:** esta sección decía que después de la dec. 260 solo quedaban paginados los listados de reportes. La auditoría ([`docs/auditoria/informe.md`](auditoria/informe.md)) encontró que no es así. Estos topes siguen cortando relaciones o alcance, y no avisan:

| Dónde | Qué corta | Valor |
|---|---|---|
| `packages/core/src/finas.ts:24` | Recorrido de cada endpoint al compilar (relaciones endpoint→tabla del grafo) | 200 pasos, 12 niveles |
| `packages/core/src/impacto.ts:107` | Niveles de «de qué depende» en `impacto` y en el visor | 8 |
| `packages/mcp/src/multi.ts:145` | Saltos del impacto entre cerebros | 4 |
| `packages/core/src/engine/codigo.ts:1789` | Símbolos recorridos para decidir si una pantalla llama al back | 3.000 |
| `packages/core/src/engine/codigo.ts:1735` | Símbolos recorridos en las llamadas de una pantalla | 5.000 |
| `packages/core/src/pantallas.ts:69` | Profundidad para atribuir navegaciones a una pantalla | 8 |
| `packages/parsers/src/ts-parser.ts:2396` | Vueltas para descubrir envolturas HTTP anidadas | 3 |

El primero pierde relaciones en proyectos reales: 48 relaciones endpoint→tabla en un back NestJS y 55 en uno Symfony.

Además siguen paginados los listados de reportes (`fidelidad`, `sin_asociar`, el `limite` de `buscar_nodo`, los ejemplos de coverage); esos sí avisan con un total.

Y al sacar el presupuesto por defecto apareció el problema inverso: hay respuestas de más de 100.000 tokens (`trazabilidad` de una tabla llegó a 502.000), que un agente no puede recibir.

**Actualización del 2026-11-30 (fase 0, dec. 262-269):** los siete topes de la tabla se sacaron (cada recorrido termina porque no repite piezas), y también los de `trazabilidad` (30 endpoints por envoltura, 50 vueltas y 8 intentos de la vista), las 20 notas de `impacto`/`riesgo` y los ejemplos sin total de `llamadas_por_resolver` y `deriva`; el hook dice qué rutas y nodos mencionados no trazó. Medido sobre copias reindexadas: las relaciones endpoint→tabla recuperadas son 49 en 13 endpoints del back Symfony y 60 en 6 endpoints del NestJS. Las respuestas del MCP ahora vienen por páginas de hasta 20.000 tokens, con el total y cómo pedir el resto: `trazabilidad` de un servicio pasó de 1.238.593 tokens a páginas de menos de 18.000. Un test (`packages/core/test/topes.test.ts`) falla si aparece un tope numérico nuevo en `core`, `mcp` o `parsers` sin estar en su lista con el motivo y el aviso que deja.

**Importante:** lo de «Sin publicar» todavía no está en npm. Quien usa la 0.7.0 sigue con los topes de recorrido hasta que se publique la 0.8.0.
