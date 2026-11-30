# FlowBrain · Auditoría del análisis de código (2026-11-29)

Alcance: cómo se interpretan los archivos, cómo se resuelven las llamadas, cómo se calculan los niveles y cómo se arma la cadena de punta a punta; más la robustez como librería. La interfaz gráfica queda para la etapa siguiente.

Se auditó el commit `e8cb6e8` (lo que sería la 0.8.0, sin publicar). No se cambió nada del código.

## Veredicto

**La base es buena y no hace falta reescribirla.** El grafo es determinista, cada dato cita su línea, TypeScript se analiza con el type checker real, el motor responde en milisegundos y los 659 tests pasan.

**Lo que hoy no se sostiene es la promesa.** FlowBrain dice «esto es lo que hace tu sistema, con evidencia», y hay cuatro formas en las que eso falla sin que el usuario se entere:

1. **Afirma cosas falsas con confianza alta.** Relaciones inventadas, rutas equivocadas, guardas de seguridad que no existen.
2. **Pierde flujo real en silencio.** El camino de error saca lógica de negocio; quedan topes sin avisar; la trazabilidad no muestra sus huecos.
3. **Promete lenguajes que no lee.** Fuera de TS/JS y PHP no hay parser: todo sale de extractores que escribe un modelo y que nadie valida.
4. **Entrega respuestas que el agente no puede usar.** Sin presupuesto por defecto hay respuestas de 100.000 a 1.200.000 tokens.

**Recomendación: no publicar la 0.8.0 como está.** Arregla un problema real (los topes) y abre otro igual de visible (punto 4). La fase 0 de abajo es lo mínimo para publicarla.

El cambio radical que hace falta no es de arquitectura. Es de método: medir contra una verdad conocida, distinguir lo que leyó el parser de lo que declaró un modelo, y que cada límite se diga.

## Cómo se hizo

- Cinco auditorías independientes, cada una leyó su parte entera y reprodujo lo que pudo con repos sintéticos. Informes completos, con evidencia `archivo:línea` por hallazgo: [A · parser TS/JS](A-parser-ts.md), [B · otros lenguajes](B-otros-lenguajes.md), [C · indexador](C-indexador.md), [D · motor y niveles](D-motor-y-niveles.md), [E · librería](E-libreria.md).
- Mediciones sobre proyectos reales (gestDoc y los cuatro repos grandes de Gloouds), siempre sobre copias: no se tocó ningún `.flowbrain` real.

Marca de cada hallazgo:

- **[V]** lo verifiqué yo: leí el código citado, o lo reproduje o medí por mi cuenta.
- **[R]** lo reprodujo la auditoría con un caso sintético; no lo repetí.
- **[L]** la auditoría lo leyó en el código; no se ejecutó.
- **[S]** sospecha sin verificar.

## Cómo funciona hoy

**Lectura de archivos.**
- TS/JS: un solo `ts.Program` para todo el repo, con el type checker. Tres recortes deliberados explican casi todos sus agujeros: `noLib` (no conoce `Promise`, `Array` ni `Map`), solo resuelve archivos del repo fuera de `node_modules`, y solo crea símbolos para sentencias de nivel superior.
- PHP: tree-sitter (WASM, sin compilar nada nativo).
- Todo lo demás (Python, Go, Java, Kotlin, C#, Ruby, Scala, Swift, Dart): **no hay parser**. Solo se lee por texto el esquema SQL, la infraestructura y los manifiestos.

**Llamadas entre símbolos.** Un símbolo es `archivo` + `Clase.metodo`. El checker resuelve imports relativos, barrels, alias del `tsconfig` del paquete, callbacks por referencia y despacho por parámetro (dec. 244). Lo que no resuelve queda en `sinResolver`, pero varios casos se pierden sin dejar ni eso.

**Extractores.** Para lo que el parser no ve, un modelo escribe un programa (Node, Python, sh, Ruby o PHP) dentro de `.flowbrain/<cerebro>/extractors/`. Corre en cada indexación y declara símbolos, llamadas, endpoints y accesos.

**Unión front ↔ back.** Por método + ruta normalizada, con el host o la variable de base para elegir el servicio. Entre cerebros, por las conexiones declaradas en `flowbrain.yaml`.

**Niveles.** No son capas de arquitectura. Hay tres cálculos distintos con el mismo nombre (ver sección 4).

**Cadena de punta a punta.** `compile` recorre cada endpoint y escribe en el grafo las relaciones endpoint→tabla. `recorrido` hace un DFS con memoria; `trazabilidad`, un BFS con visitados. No hay explosión combinatoria.

## Números medidos

Todos **[V]**, sobre copias reindexadas con el código actual.

| Repo | Archivos | Indexar | Compilar | Memoria pico |
|---|---|---|---|---|
| gestDoc server (TS, tRPC) | 581 | 2,8 s | 1,3 s | 0,4 GB |
| Gloouds nestjs-api (TS, NestJS) | 1.382 | 6,0 s | 1,9 s | 0,7 GB |
| Gloouds newapi (PHP, Symfony) | 1.595 | 13,1 s | 4,0 s | 0,85 GB |
| Gloouds web (TS, React) | 3.007 | 11,7 s | 1,7 s | 0,75 GB |

Indexar no es el problema. No hay indexado incremental: siempre se relee el repo entero. Con 20.000 archivos sintéticos chicos la auditoría midió 24 s y 2,7 GB **[R]**; un repo real de ese tamaño puede quedarse sin memoria **[S]**.

Tamaño de las respuestas sin presupuesto, en tokens (≈4 caracteres por token):

| Consulta | Repo | Mediana | Máximo | Respuestas de más de 25.000 |
|---|---|---|---|---|
| `recorrido` de un endpoint | newapi | 1.500 | 27.000 | 1 de 1.040 |
| `trazabilidad` de un endpoint | newapi | 4.000 | 75.000 | 39 de 1.040 |
| `trazabilidad` de una funcionalidad | newapi | 39.000 | 175.000 | 25 de 40 |
| `trazabilidad` de una tabla | newapi | 5.500 | 502.000 | 41 de 201 |
| `trazabilidad` de una funcionalidad | nestjs-api | 21.000 | 210.000 | 9 de 21 |
| `impacto` de una tabla | newapi | 1.900 | 57.000 | 23 de 201 |
| `trazabilidad` de una tabla | gestDoc | 9.500 | 34.000 | 1 de 19 |

La auditoría midió además `trazabilidad` del servicio de newapi: 1.238.593 tokens **[R]**.

---

## Hallazgos

### 1. Datos falsos en el grafo

Un dato falso cuesta más que uno faltante: el agente lo cree y actúa.

| # | Qué pasa | Marca |
|---|---|---|
| 1.1 | `fetch("https://api.mercadopago.com/…")` queda como `svc-web llama_a svc-api`, origen parser, confianza 0,9. El host se parte por puntos y «api» coincide con el nombre del servicio (`indexar.ts:493`). | **[V]** |
| 1.2 | `app.use("/api/users", router)` no compone el prefijo: el endpoint sale `GET /{id}` y la llamada del front a `/api/users/{id}` queda sin unir. | **[V]** |
| 1.3 | NestJS: `@Controller(CONSTANTE)` y `@Controller({ path })` pierden el prefijo; `@Get(["a","b"])` produce `GET /`, una ruta que no existe; `@All` no se detecta; `setGlobalPrefix` y el versionado se ignoran. | [R] |
| 1.4 | Guardas falsas: aparecen como guarda de un endpoint público el `AuthenticationMiddleware` de Django, `UseAuthentication` de ASP.NET, un `SecurityFilterChain` con `permitAll`, `passport.initialize`, el `APP_GUARD` de Nest con `@Public()`. Da falsa sensación de seguridad. | [R] |
| 1.5 | Lo que declara un extractor entra como `origen: parser`, confianza 0,9. La validación solo mira que el archivo y la línea existan (`extractores.ts:206`), no que la línea diga eso. Un endpoint en una línea en blanco y una escritura inventada a `payments` entraron con 0 rechazos. | **[V]** el código, [R] el caso |
| 1.6 | Cuando una subclase redefine un método, la llamada va al método de la base y el recorrido marca la tabla equivocada. | [R] |
| 1.7 | Un `openapi.yaml` en el paquete reemplaza al endpoint del código y le borra el método que lo atiende. | [R] |
| 1.8 | PHP ignora los namespaces: una ruta de `Api\UserController` terminó en `Admin\UserController`. | [R] |
| 1.9 | Accesos «aprendidos»: atribuyen la tabla por el nombre de la variable en todo el repo. `db.Query("… FROM invoices")` quedó como lectura de `users`. | [R] |
| 1.10 | Una envoltura HTTP que recibe el método por parámetro registra un `DELETE` como `GET`. | [R] |
| 1.11 | Tablas con el mismo nombre en servicios o bases distintas se funden en una. | [R] |

### 2. Flujo real que se pierde sin aviso

| # | Qué pasa | Marca |
|---|---|---|
| 2.1 | **El camino de error saca lógica de negocio.** Lo que se llama dentro de un `catch` no se recorre (`funcionalidades.ts:648`). Caso real en nestjs-api: `PaymentService.insert` atrapa el duplicado y busca el pago existente; `PaymentRepository.findBySourceAndPayId` quedó marcado como «manejo de errores» y fuera del flujo. El «buscar o crear» de Python y el `if err != nil { insert }` de Go dejan la escritura afuera, y `impacto` dice que el endpoint solo lee. | **[V]** |
| 2.2 | **Handlers en línea.** `router.get("/x", (req, res) => …)` crea el endpoint pero su recorrido sale vacío, con el aviso «¿framework no soportado?». Es la forma más común de escribir Express. Los fixtures solo usan handlers con nombre. | **[V]** |
| 2.3 | **Monorepos.** Los imports entre paquetes del workspace (`@acme/shared`) nunca se resuelven, y los `paths` declarados solo en el `tsconfig` raíz se ignoran. No queda aviso. | [R] |
| 2.4 | **`noLib`.** Se pierde lo que pasa por `await x`, `.then`, `.map` sobre arreglos o desestructurar un `Promise.all`. Tampoco queda en `sinResolver`. | [R] |
| 2.5 | **`trazabilidad` no muestra sus huecos por MCP.** En newapi, 978 de 1.040 cadenas tienen llamadas sin resolver y ninguna lo dice. `redDelGrafo` no pasa los huecos (`trazabilidad.ts:614`); el visor sí. La descripción de la herramienta promete que `huecos` las lista. | **[V]** el código, [R] el conteo |
| 2.6 | **Código que invoca el framework.** En newapi, 5.015 de 10.034 métodos no tienen llamador. `quien_llama` de un handler de Messenger o de un subscriber de Doctrine devuelve 0, y `riesgo` de ese archivo dice «bajo». newapi tiene 38 comandos de consola y 12 handlers de mensajes, y el grafo no tiene ningún nodo de job ni de cola. | [R], conteo **[V]** |
| 2.7 | **Interfaz inyectada en un campo.** `this.pasarela.cobrar()` se abre a todas las implementaciones como pasos ciertos, sin aviso. La dec. 244 lo resolvió solo para parámetros. | [R] |
| 2.8 | **CommonJS.** `require("express")` y `require("axios")` no se reconocen: sin endpoints ni llamadas. `exports.x = function` no crea símbolo. | [R] |
| 2.9 | **Accesos a tablas en TS.** Solo Prisma y Kysely. TypeORM, Sequelize, Mongoose, Drizzle, Knex y el SQL crudo no dan accesos. En nestjs-api solo el 51 % de los accesos tiene columnas. | [L], porcentaje **[V]** |
| 2.10 | **Symfony sin envoltura.** En newapi, 0 de 1.035 endpoints tienen envoltura. | **[V]** |
| 2.11 | **Front.** SWR, RTK Query, enums y `static readonly` no dan ruta. Sin soporte nativo: tRPC, GraphQL, server actions, Koa, Hono, Remix, Socket.IO. | [R] / [L] |
| 2.12 | **Embudos que tocan datos.** Un método como `RoleRepository.getRoleByUserAndDefaultClub`, llamado desde 889 endpoints, hace que la trazabilidad de `tabla-country` incluya 904 de 1.040 endpoints. La dec. 259 solo cubre ejecutores cuyas salidas son todas métodos. | [R] |
| 2.13 | Un archivo con error de sintaxis se indexa a medias sin aviso. Las carpetas `bin`, `build`, `out`, `var`, `tmp` y los archivos con espacios en el nombre se saltan en cualquier nivel, sin aviso. | [R] |

### 3. Lenguajes: lo que se dice y lo que hay

| Lenguaje | Símbolos, llamadas, endpoints, accesos | Envoltura y camino de error |
|---|---|---|
| TS/JS | parser | parser / texto |
| PHP | parser (parcial: sin namespaces, traits, facades ni `Route::resource`) | parser / texto |
| Python, Go, Java, Kotlin, C#, Ruby, Scala, Swift, Dart | **solo con extractor** | texto, **y solo sobre lo que ya declaró un extractor** |

- Con cinco repos de prueba (FastAPI, Go con chi, Spring, Rails, ASP.NET), `propose` dice «no recognized code» en los cinco, el grafo queda con cinco servicios vacíos, y `coverage` y `fidelity` no avisan nada. **[R]**
- En gestDoc, 52 de 53 endpoints, 159 accesos a tablas, 248 llamadas y las 51 llamadas del front salen de extractores, porque el parser no ve tRPC. **[R]**
- El changelog y los docs listan Python, Go, Java, C# y Ruby para camino de error, envoltura y efectos como si funcionaran solos. `docs/PARSERS.md` sí dice la verdad.
- Un extractor que queda viejo no se detecta: con el código corrido 5 líneas hubo 0 rechazos y la evidencia apuntó a otra función. **[R]**

### 4. Niveles

«Nivel» tiene tres definiciones con el mismo nombre **[R]**, **[L]**:

1. En `recorrido`: la profundidad de la **primera visita** del DFS. Depende del orden en que están escritas las llamadas. El mismo método sale en nivel 1 o 3 según qué línea va primero.
2. En `trazabilidad` y en el 2D: el **camino más largo** dentro de cada grupo, sobre la unión de todos los recorridos de la traza. El MCP lo describe como «call depth» y no lo es. En el 2D cambia al prender «Mostrar transversales».
3. En `quien_llama` e `impacto`: distancia BFS.

Ninguno es una capa de arquitectura, que es lo que una persona espera apagar («no me muestres los repositorios»). La capa ya se calcula por archivo (`capaDe`) y el MCP no la devuelve.

Propuesta: dos ejes con nombres distintos. `capa` (controlador, servicio, caso de uso, repositorio, adaptador) para las columnas y el filtro del 2D; `profundidad` como distancia mínima desde el inicio, por recorrido. Estables entre MCP, 2D y 3D.

### 5. Topes que quedan después de la decisión 260

El changelog dice «ahora todo va entero». No es así. Estos **cortan relaciones o alcance y no avisan** **[V]**:

| Dónde | Qué corta | Valor |
|---|---|---|
| `core/src/finas.ts:24` | Recorrido de cada endpoint al compilar: de ahí salen las relaciones endpoint→tabla del grafo | 200 pasos, 12 niveles |
| `core/src/impacto.ts:107` | Niveles de «de qué depende» en `impacto` y en el visor | 8 |
| `mcp/src/multi.ts:145` | Saltos del impacto entre cerebros | 4 |
| `core/src/engine/codigo.ts:1789` | Símbolos recorridos para decidir si una pantalla llama al back; pasado el tope queda «sin llamadas» | 3.000 |
| `core/src/engine/codigo.ts:1735` | Símbolos recorridos en las llamadas de una pantalla | 5.000 |
| `core/src/pantallas.ts:69` | Profundidad para atribuir navegaciones a una pantalla | 8 |
| `parsers/src/ts-parser.ts:2396` | Vueltas para descubrir envolturas HTTP anidadas: una llamada a través de 5 envolturas desaparece | 3 |

El primero es el mismo error que encontraste, todavía vivo. Medido: en nestjs-api, 12 endpoints pasan los 200 pasos (máximo 352) y 11 pasan el nivel 12 (máximo 17); **9 endpoints pierden 48 relaciones con tablas**. En newapi, **15 endpoints pierden 55**. Eso significa que `impacto` de esas tablas no nombra a esos endpoints.

Además quedan unos 40 topes de listas y ejemplos; la mayoría avisa con un total. La tabla completa está en [D · motor y niveles](D-motor-y-niveles.md).

### 6. Lo que recibe el agente

- Sin presupuesto por defecto, 25 de 40 funcionalidades de newapi devuelven más de 25.000 tokens y hay tablas de 500.000. **[V]**
- Claude Code corta por defecto las respuestas MCP en unos 25.000 tokens. Esto no lo probé contra el cliente. Una respuesta mayor llega cortada por el cliente, sin `truncado`, o no llega. **[S]**
- Las fichas repiten el subárbol compartido por cada endpoint que lo usa, en vez de nombrar cada método una vez. **[R]**
- `trazabilidad` no acepta `budget_tokens`. Con varios cerebros, `impacto` con presupuesto 2.000 devuelve 33.000, porque se agregan datos después de recortar. Los `avisos` no se recortan nunca. **[R]**
- El norte original era «frugal en tokens» y la dec. 260 era «no ocultar nada». Se pueden cumplir los dos: respuesta compacta por defecto (conteos por capa, cada método una vez, caminos principales con evidencia) con paginación explícita. Nada se oculta: el agente ve cuánto hay y pide el resto.

### 7. Frescura y estado

| # | Qué pasa | Marca |
|---|---|---|
| 7.1 | El índice no es «solo lo commiteado»: lee el disco con `readdirSync`, incluidos archivos sin commitear y los que ignora `.gitignore` (`repo.ts:19`), y lo etiqueta con el commit de HEAD. Las instrucciones del MCP dicen lo contrario. | **[V]** |
| 7.2 | Si `compile` falla, `status` dice «up to date» y el grafo sigue viejo. Con `serve --sync` el error se traga. | [R] |
| 7.3 | En un monorepo donde el cerebro apunta a una subcarpeta sin `.git` propio (el caso de gestDoc), el commit no se encuentra: nunca avisa que el índice está viejo y `--sync` nunca dispara. | [R] |
| 7.4 | Si el back borra un endpoint, la llamada del front desaparece en silencio. `sync` indexa en orden alfabético: un front puede resolverse contra el contrato viejo del back. | [R] |
| 7.5 | Escrituras no atómicas y sin bloqueo: un lector encontró `graph.json` roto en 19 de 1.225 lecturas durante una compilación. | [R] |
| 7.6 | La 0.7 no compila un cerebro indexado por la 0.8 (esquema estricto). `graph.json` se carga sin validar versión. Un equipo con versiones mezcladas es el caso normal si `.flowbrain/` va a git. | [L] |
| 7.7 | `verify` casi solo comprueba que el archivo y la línea existan, y no corre en `sync`. | [L] |

### 8. Seguridad

| # | Qué pasa | Marca |
|---|---|---|
| 8.1 | **Los extractores son código del repo que se ejecuta al indexar, sin pedir permiso.** El sandbox existe solo en macOS (`extractores.ts:133`); en Linux y Windows corren con red y escritura. `SCHEMA.md` promete «sin red y sin escribir en disco». Con `serve --sync`, un extractor que llega por `git pull` corre en la próxima consulta. | **[V]** el código, [R] en macOS |
| 8.2 | Un archivo ignorado por git con un token en una URL terminó en `flowbrain.html` y en `_drafts/`, que se versiona. | [R] |
| 8.3 | El agente del visor: los pedidos de tests corren con edición aceptada y `npm test` permitido, lo que alcanza para ejecutar cualquier cosa. El README dice que el visor «solo escribe dentro de `.flowbrain/`» y no es cierto para tests y deriva. Sin tope de costo ni de tiempo. | [R] |
| 8.4 | `install` escribe hooks en `~/.claude` sin preguntar y no existe `uninstall`. El hook corre en cada prompt de cada proyecto (0,8 s en caliente, 5,9 s en frío). | [R] |

A favor: el servidor del visor está bien protegido (solo `127.0.0.1`, token, chequeo de origen), no hay telemetría y no hay dependencias nativas.

### 9. Robustez como librería

- **Sin verdad conocida.** `coverage` mide cuánto de lo detectado quedó conectado, no cuánto del sistema se detectó. La fidelidad da 100 a 40 archivos de gestDoc con llamadas HTTP que no llegan a ningún endpoint. No hay un proyecto etiquetado a mano contra el que medir precisión y recall. **[R]**
- **Tests.** 659 pasan en 8,6 s **[R]**. Solo TS y PHP tienen una app de muestra; el resto son micro-fixtures de 1 a 5 archivos. No hay golden de punta a punta, ni tests de escala, ni de migración de índice. Las evals tienen 4 preguntas sintéticas y no corren en CI.
- **Un archivo rompe todo.** Un `.js` minificado de 9 MB o un symlink en bucle dejan el repo entero sin indexar. **[R]**
- **Release.** Se publica desde la máquina local sin esperar la CI, directo a `latest`. La 0.8.0 cambia la forma y el tamaño de las respuestas del MCP y el changelog no lo marca como incompatible.
- **Ritmo.** 238 commits en 14 días y 7 versiones en 6 días, con cadenas de corrección sobre el mismo núcleo (dec. 244 → 246 → 247 → 250 → 259), validadas con fixtures chicos.
- **Documentación.** 12 contradicciones con el código. `CONTEXTO.md` sigue hablando de 2.000 tokens y 12 niveles.
- **Windows.** `--repos` se parte por `:`, los comandos usan comillas POSIX y `/bin/sh`. La CI corre solo en Ubuntu. [S]
- **Código.** La lógica de trazabilidad e impacto es JavaScript dentro de strings evaluado con `new Function`: `tsc` no la revisa.

## Lo que está sólido

- Determinismo: dos corridas dan salida idéntica byte a byte.
- Evidencia: las líneas citadas son correctas.
- Type checker real en TS, barrels, alias locales, callbacks por referencia, despacho por parámetro.
- Motor sin explosión combinatoria: diamantes con 30^40 caminos se resuelven en 165 ms.
- La ambigüedad entre dos servicios se informa, no se elige en silencio.
- Los índices de 0.4 a 0.7 se detectan y se pide `sync`.

---

## Plan propuesto

### Fase 0 · Antes de publicar la 0.8.0

1. **Respuestas del MCP.** Forma compacta por defecto (cada método una vez, conteos por capa, caminos principales), paginación con total explícito, `budget_tokens` en todas las herramientas y aplicado al final. Nada se oculta; se entrega por partes.
2. **Sacar los siete topes de la sección 5**, o que cada uno deje una marca que llegue a la respuesta y a la fidelidad.
3. **`trazabilidad` por MCP con huecos**, armada con las mismas entradas que el visor.
4. **Camino de error.** Lo que se llama al fallar se sigue recorriendo y sus tablas cuentan para `impacto`; se marca `siFalla` en vez de excluirse.
5. **Extractores.** Origen propio (`extractor`) y confianza menor; validar que la línea citada contenga el símbolo; pedir aprobación por contenido antes de correr uno nuevo o cambiado; fuera de macOS, no correr sin aceptación explícita; nunca correr uno cambiado desde `serve --sync`.
6. **Relaciones falsas.** Emparejar el host entero, no sus partes. Una pieza es «guarda» solo si rechaza pedidos.
7. **Listar archivos con `git ls-files`.** Arregla de una vez el secreto filtrado, el minificado que rompe el índice y la promesa de «solo lo commiteado». Más un tope de tamaño por archivo, con aviso.
8. **Documentación honesta.** Una matriz lenguaje × capacidad en el README, corregir las 12 contradicciones y marcar la 0.8.0 como incompatible.

### Fase 1 · Exactitud en TS/JS, donde está la mayoría de los usuarios

Handlers en línea, prefijos de montaje y de NestJS, imports de workspace y `tsconfig` hacia arriba, tipos mínimos de `Promise` y `Array`, métodos redefinidos, interfaz inyectada en campo con aviso, CommonJS, accesos de TypeORM, Sequelize, Mongoose, Drizzle, Knex y SQL crudo, puntos de entrada del framework (colas, workers, comandos, subscribers, cron), y aviso por cada archivo con error de sintaxis o import sin resolver.

### Fase 2 · Niveles

Separar `capa` de `profundidad`, devolver las dos por MCP, y que el filtro del 2D vaya por capa.

La capa sale del perfil del proyecto (fase 3, dec. 261). Mientras el perfil no exista, de `capaDe`.

### Fase 3 · Lenguajes

**Decidido el 2026-11-29 (dec. 261): el tercer camino, más abajo.** Los dos que se habían planteado:

- **Parser nativo** con tree-sitter para Python, Go y Java (ya se usa en PHP, en WASM). Es el camino serio.
- **Asistido por extractor**, dicho así en la documentación, con los archivos de un lenguaje sin parser marcados como hueco de fidelidad.

#### Tercer camino (aprobado el 2026-11-29, dec. 261): base sintáctica + perfil del proyecto

Sale de una pregunta del usuario: si cada proyecto tiene su arquitectura (DDD, hexagonal, capas propias), ¿hace falta parser nativo o conviene que el modelo genere los parsers del proyecto en cada corrida?

La respuesta separa dos cosas que hoy están mezcladas:

- **La sintaxis del lenguaje es igual en todos los proyectos.** Qué es una función, una llamada, un import o un decorador no depende del proyecto. Eso lo da una gramática de tree-sitter, sin modelo, con posición exacta. No hace falta un parser con tipos por lenguaje: alcanza una base común (símbolos, llamadas, imports, anotaciones, literales) más resolución de nombres por imports.
- **La arquitectura es propia de cada proyecto.** Qué carpeta es dominio, qué clase es un caso de uso, cómo se une un comando con su handler, qué decorador declara una ruta, qué bus o contenedor reparte las llamadas. Ningún parser nativo lo va a cubrir (gestDoc: 52 de 53 endpoints salen de extractores, y es TypeScript). Acá el modelo es la herramienta correcta.

Propuesta:

1. **Base sintáctica por lenguaje** (tree-sitter), determinista. Entrega hechos crudos con evidencia.
2. **Perfil del proyecto**, generado por el modelo después de estudiar el repo. Son **reglas declarativas sobre la base**, no programas: «clase con decorador X bajo `application/` es un caso de uso», «`bus.dispatch(new XCommand)` llama a `XHandler.handle`», «`domain/`, `application/`, `infrastructure/` son las capas». El perfil también define las capas del punto de niveles (fase 2).
3. **Verificación de cada regla** contra el repo: cuántas coincidencias tuvo, con qué evidencia, y contraste con una verdad externa cuando existe (la lista de rutas del framework). Lo que sale del perfil lleva origen `perfil` y su confianza, nunca `parser`.
4. **El perfil se guarda y se versiona en el repo; no se regenera en cada corrida.** En cada corrida se comprueba, sin modelo, si quedó viejo: reglas que dejaron de coincidir, archivos que ninguna regla cubre, dependencias nuevas en el manifiesto, caída de cobertura. Solo entonces se le pide al modelo que estudie lo que cambió.

Por qué no regenerar siempre: dos corridas darían dos grafos distintos, y `riesgo`, `deriva` e `impacto` dejan de ser comparables entre ayer y hoy. Tampoco correría en CI sin un modelo.

Qué resuelve respecto de los extractores de hoy: dejan de ser código que se ejecuta (problema de seguridad A5), dejan de citar líneas fijas que se corren (M1), dejan de entrar como dato del parser (C1) y ya no tienen que resolver ellos las llamadas entre métodos, que es lo que un script escrito por un modelo hace peor.

Límite que hay que decir: la base por texto no conoce tipos. En lenguajes dinámicos, `self.repo.save()` se resuelve por nombre e imports, no por tipo; lo que no se pueda resolver tiene que quedar como hueco avisado, no como arista.

### Fase 4 · Confianza medible

- **Banco de verdad conocida:** un proyecto chico por stack con el grafo esperado etiquetado a mano. Precisión y recall por tipo de relación, en CI. Ninguna heurística entra sin mover ese número.
- Golden de punta a punta (parsers → grafo → respuesta MCP), tests de escala y de migración de índice.
- Estado de frescura fiable: `status` dice la verdad, escrituras atómicas, versión de formato en cada JSON.
- Release por canal `next` antes de `latest`, esperando la CI.
- Separar en la fidelidad «cobertura» de «confianza».

### Fase 5 · Interfaz gráfica

Lo que sigue, cuando cierres esta parte.

## Lo que agrego por mi cuenta

- **Chequeo de rutas contra el framework.** Un `flowbrain check --routes` que reciba la lista que da el propio framework (`debug:router` de Symfony, `route:list` de Laravel, el mapa de rutas de Nest) y la compare con los endpoints del grafo. Es recall medido en el proyecto real del usuario, sin etiquetar nada a mano.
- **Lista de bloqueo de publicación.** Un test que falle si aparece un tope numérico nuevo sin aviso en `core`, `mcp` o `parsers`.
- **Corregí la sección «Topes que todavía quedan»** de `docs/mejoras-ultimas-versiones.md`, que afirmaba que solo quedaban listados.
