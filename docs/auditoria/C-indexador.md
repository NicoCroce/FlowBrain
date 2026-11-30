# Auditoría C — Indexador y compilador de FlowBrain

Alcance: `packages/parsers/src/{indexar,repo,url,extractores}.ts`, `packages/core/src/{compile,llamadas,schema,canonical,funcionalidades,finas,pantallas,externos,verificar,git,fs}.ts`, `packages/core/src/engine/{contexto,codigo,cerebros}.ts`, `packages/cli/src/{main,estado}.ts`, `packages/mcp/src/{server,multi,main}.ts`. Commit auditado: `e8cb6e8` (main, posterior a v0.7.0).

Leyenda de cómo se verificó cada cosa:
- **[código]** verificado leyendo el código (con `archivo:línea`).
- **[reproducido]** reproducido con un mini-repo sintético en `scratchpad/audit-index/` (brain `brain/`, repos `api/`, `web/`, `mono/`, `big/`).
- **[medido]** medido sobre el proyecto real gestDoc (`/Users/nicolascroce/Personal/Macrosistemas/gestDoc/.flowbrain`, solo lectura; la compilación se hizo sobre una copia en el scratchpad).
- **[sospecha]** sin verificar del todo.

No se modificó nada en el repo de FlowBrain ni en gestDoc.

---

## Números medidos

### gestDoc (3 cerebros: app, server, design; un monorepo pnpm)

| cerebro | nodos | aristas | graph.json | `_build/` | archivos indexados | commit en `_build/files` |
|---|---|---|---|---|---|---|
| app | 326 (296 archivo, 15 pantalla, 11 feat) | 361 (311 `contiene`, 1 `llama_a`) | 412 KB | 2,5 MB | 296 | **ninguno** |
| server | 871 (563 archivo, 215 componente, 53 endpoint, 19 tabla) | 917 (174 `lee_de`, 36 `escribe_en`, 15 `llama_a`) | 917 KB | 5,4 MB | 563 | **ninguno** |
| design | 375 | 189 | 250 KB | 5,2 MB | 187 | 1b21309 |

- app: **52 llamadas HTTP pendientes dentro de su cerebro, 0 unidas a endpoints**; entre cerebros (`flowbrain connections`) se unen 51 al server por la conexión declarada `VITE_URL_SERVER` (`origen: modelo`); 1 queda sin resolver (`POST /images`, servicio no indexado).
- **Las 51 llamadas del front salen de un extractor escrito por un modelo** (`app/extractors/repo-app/30-llamadas.mjs`, 51 aceptadas). **52 de los 53 endpoints del server salen del extractor** `40-endpoints.mjs`; 159 accesos a tablas de `60-tablas.mjs`; 248 invocaciones de `50-capas.mjs`. El parser nativo no ve tRPC: lo modela un extractor como `POST /api/<router>.<proc>`.
- `flowbrain status` en app y server: `no commit (indexed —, clone —)`. Frescura indetectable (ver A1).
- 0 aristas `dudoso`; no hay `_build/verification.json`: `verify` no se usa en la práctica.
- Compilar una copia de `server`: 1,1 s, 360 MB RSS. `graph.json` y `features.json` idénticos byte a byte al original (determinismo del compilador OK).
- No hay rutas absolutas filtradas en los JSON (las apariciones de `/Users/` son la carpeta `src/domains/Users`).

### Escala sintética (repo TS generado, 1 servicio Express)

| archivos | index | RSS index | compile | RSS compile | graph.json | extraction | viewer.html |
|---|---|---|---|---|---|---|---|
| 5.000 | 2,3 s | 437 MB | 0,9 s | 397 MB | — | — | — |
| 20.000 (2.000 endpoints, 2.000 fetch) | 7,1 s | 813 MB | 1,4 s | 583 MB | 15,5 MB | 14 MB | 15,3 MB |

`status` (carga completa del contexto, lo mismo que hace el MCP al recargar) en 20k: 0,93 s / 450 MB. No hay SQLite (DECISIONS:34 y PRD.es.md:170 lo prevén >10k nodos; no existe). Con archivos triviales escala bien; con código real el costo crece por los bucles O(F×A) (ver B5).

---

## CRÍTICO

### C1. Aristas front→back inventadas, incluso con confianza 0.9
**Evidencia:** `packages/parsers/src/indexar.ts:492-503` (host literal), `:493` (el host se parte en etiquetas), `:510-517` (base dinámica: se buscan endpoints antes de ver si es un externo), `:298-319` (`endpointsAlcanzables`, coincidencia por sufijo).

**Escenario y resultado [reproducido]** (`audit-index/web/src/api.ts`, back con `/api/users/:id`, `/api/v1/customers`, `/api/articles`):
- `fetch("https://api.mercadopago.com/v1/payments")` → el host se parte en `api`, `mercadopago`, `com`; `api` coincide con `svc-api` (el id sin prefijo) → **`svc-web llama_a svc-api`, origen `parser`, confianza 0.9**, evidencia la línea de Mercado Pago. Cualquier servicio llamado `svc-api`, `svc-auth`, `svc-graph`, etc. atrae todas las llamadas a `api.*`, `auth.*`, `graph.*` de terceros.
- `` fetch(`${process.env.STRAPI_URL}/articles`) `` (CMS externo) → **inferido hacia `svc-api:GET:/api/articles`** (sufijo).
- `` fetch(`${process.env.STRIPE_API_URL}/v1/customers`, POST) `` → **inferido hacia `svc-api:POST:/api/v1/customers`**. La clasificación como externo (`efectoHttp`, `:471-478`) solo se intenta si no hubo candidatos (`:517`), así que un endpoint propio con la misma cola de ruta siempre gana.

En el grafo compilado quedan como `llama_a` vigentes, alimentan funcionalidad→servicio, impacto, trazabilidad y `deriva`. Un agente que pregunte «¿quién llama a /api/articles?» recibe el front con una evidencia que en realidad apunta a Strapi.

**Arreglo genérico:** (1) en host literal, comparar el host completo (o host+puerto) contra hosts declarados (infra, `.env.example`, `flowbrain.yaml`), nunca etiquetas sueltas; si solo coincide una etiqueta, dejarla pendiente con candidatos. (2) En base dinámica, resolver primero la variable de la base: si su nombre o su valor de ejemplo apunta a un host externo o a una variable no asociada al servicio destino, no unir por sufijo. (3) Exigir que la base dinámica esté ligada a ese servicio (conexión o prefijo aprendido) antes de aceptar una coincidencia por sufijo; si no, `inferido` debería salir como pendiente con candidato, no como arista.

### C2. Compilación fallida deja el grafo viejo marcado «al día»
**Evidencia:** `packages/cli/src/estado.ts:65-75` (sync escribe el índice y después compila; si compila con error, el índice ya quedó escrito), `packages/core/src/compile.ts:474` (cualquier error aborta toda la compilación), `:442` (una relación curada con `endpoint:` que ya no existe es error), `packages/mcp/src/server.ts:59-63` (en `serve --sync` el error se traga y se responde con el contexto viejo).

**Escenario [reproducido]:** una página tiene `relaciones: [{verbo: llama_a, destino: svc-api, endpoint: "GET /api/articles"}]`. En el back se renombra la ruta a `/api/posts` y se commitea. `flowbrain sync` → `technology/svc-web.md:12: endpoint not in the contract of svc-api: GET /api/articles`. Después: `status` dice `repo-api: up to date`, `_build/contracts/svc-api.json` tiene `/api/posts`, pero `graph.json` sigue con `/api/articles` (5 apariciones) y sin `/api/posts`. El MCP sirve ese grafo sin ningún aviso (el commit de `_build/files` coincide con HEAD).

Lo mismo pasa con cualquier error de compilación (ver A4: una ruta de extractor sin normalizar también lo dispara).

**Arreglo genérico:** guardar en `graph.json` la huella de las entradas con que se compiló (commit e índice de cada repo, hash de `_build/*`) y comparar eso, no `_build/files`, para decir «al día». Que una referencia curada rota sea una advertencia (relación `dudoso` con motivo), no un error que aborte todo. Si la compilación falla, `sync` debe terminar con código ≠ 0 y el MCP debe avisar «el grafo no corresponde al índice».

---

## ALTO

### A1. Frescura indetectable en monorepos (subcarpetas sin `.git`) y repos sin git
**Evidencia:** `packages/core/src/git.ts:8-14` (solo mira `<raiz>/.git`, no sube a los padres), `packages/core/src/engine/codigo.ts:243-248` (`avisosIndice` exige `actuales[r]`), `packages/cli/src/estado.ts:46` (estado `sin commit`).

**Escenario [medido]:** gestDoc indexa `packages/app` y `packages/server`, cuyo `.git` está en la raíz del monorepo. `commitDe` devuelve null → `_build/files` sin `commit` → `status`: `no commit`. Consecuencias: el MCP nunca avisa «índice viejo», `serve --sync` nunca dispara el reindexado (no hay HEAD que comparar), y `sync` manual reindexa siempre (corre todos los extractores cada vez, hasta 180 s cada uno). Es exactamente la forma de instalación que se usa en el proyecto real.

**Arreglo:** buscar `.git` hacia arriba (como `git rev-parse --show-toplevel`) y guardar el commit del repo que contiene la carpeta, más el hash del árbol de esa subcarpeta (`git rev-parse HEAD:packages/app`) para no reindexar cuando cambió otra carpeta.

### A2. El índice lee el working tree (y lo ignorado por git), pero se etiqueta con el commit de HEAD
**Evidencia:** `packages/parsers/src/repo.ts:19-35` (`readdirSync` del disco, sin `git ls-files` ni `.gitignore`; solo la lista fija `IGNORAR`), `packages/parsers/src/indexar.ts:331` (commit de HEAD), `packages/mcp/src/server.ts:118` y `docs/CONTEXTO.md:69,78` («lo que no está commiteado no se ve»).

**Escenario [reproducido]:** se agrega una llamada en `web/src/api.ts` sin commitear y un `generated/gen.ts` listado en `.gitignore`. `sync` dice «up to date» (HEAD no cambió) y no reindexa. Un `flowbrain index` manual (o el reindexado que dispara otro repo) sí los mete: el grafo contiene la línea 7 no commiteada y `generated/gen.ts`, etiquetados con el commit `04a282d`. Además, en la deduplicación ganó la evidencia del archivo ignorado (`repo-web:generated/gen.ts#L1` para `GET /api/users/{id}`). El agente cree, por la instrucción del MCP, que el grafo es el commit; no lo es.

**Arreglo:** indexar desde git (`git ls-files` + contenido de `HEAD` o del índice) o, si se mantiene el working tree, registrar «sucio» (hash de `git status --porcelain`) y respetar `.gitignore`; y alinear la instrucción del MCP con lo que realmente hace.

### A3. La frescura solo mira el HEAD del propio repo; el resultado depende de otros repos, páginas, extractores y `calls.yaml`
**Evidencia:** `packages/parsers/src/indexar.ts:333` (páginas), `:445-447` (contratos de los otros repos leídos del disco), `:377` (`calls.yaml`), `:364` (extractores); `packages/cli/src/estado.ts:64-72` (se reindexa por commit, en orden alfabético del manifiesto, sin propagar a dependientes); `packages/core/src/finas.ts:40` (un endpoint inexistente se convierte en `null`).

**Escenarios:**
- **[reproducido]** Se borra/renombra `GET /api/articles` en el back. El front no se reindexa (su HEAD no cambió). Su llamada `repo-web:src/api.ts#L3` sigue en la extracción con `endpoint: svc-api:GET:/api/articles`; al compilar, `finas` anula el endpoint y la llamada se funde con la arista a nivel servicio: **desaparece en silencio**, no queda pendiente, `deriva` no la ve como «llamada que nadie atiende», `status` dice todo al día.
- **[código]** En un `sync` donde cambian los dos, se indexan en orden alfabético: si el front se llama `repo-a-web` y el back `repo-b-api`, el front se resuelve contra el contrato **viejo** del back.
- **[código]** Crear una página `tabla-x`, `queue-y` o `ext-z`, editar un extractor o `calls.yaml`: nada se re-resuelve hasta que el repo tenga un commit nuevo o `sync --force`.

**Arreglo:** que la resolución entre repos (llamada→endpoint, acceso→tabla, evento→cola) se haga en `compile`, no en `index`: `index` guarda llamadas crudas y `compile` las une con los contratos vigentes. Si se mantiene en `index`, guardar la huella de las entradas usadas (contratos, páginas, extractores, `calls.yaml`) y reindexar cuando cambie cualquiera.

### A4. Rutas de extractores y de `calls.yaml` sin normalizar: rompen la compilación o dejan endpoints huérfanos
**Evidencia:** `packages/parsers/src/extractores.ts:299` (endpoint con `ruta` cruda), `:312` (llamada cruda), `packages/core/src/llamadas.ts:72` (http declarada cruda), `packages/parsers/src/indexar.ts:448` (`epId` sin normalizar) frente a `packages/core/src/compile.ts:213-214` (el nodo sí se normaliza), `indexar.ts:251` (deduplicación por ruta cruda).

**Escenarios [reproducido]:**
- Extractor declara `GET /pedidos/:id/` y el parser ya tenía `/pedidos/{id}` → el contrato queda con los dos → `compile` falla entero: `_build/contracts/svc-api.json: duplicate id: svc-api:GET:/pedidos/{id}`. Con C2, el grafo se congela.
- Extractor declara solo `GET /orders/:id` → nodo `svc-api:GET:/orders/{id}`, pero la llamada del front se une a `svc-api:GET:/orders/:id` (id que no existe): en el grafo la llamada pierde el endpoint y la cadena pantalla→endpoint→método se corta.
- Lo mismo con `?query`, barra final o mayúsculas en un extractor o en `calls.yaml`.

**Arreglo:** pasar por `normalizarRuta` toda ruta que entre por extractor, `calls.yaml` o pantallas/navegaciones de extractor, y construir siempre los ids con `endpointId` (que normaliza). Deduplicar endpoints por ruta normalizada.

### A5. Dos paquetes en el mismo servicio: un contrato pisa al otro y se pierden endpoints
**Evidencia:** `packages/parsers/src/indexar.ts:397-401` (el paquete raíz `""` se asigna a todos los servicios del repo), `:421-444` (un contrato por par paquete-servicio), `:799` (se escribe `contracts/<svc>.json` una vez por contrato: el último gana).

**Escenario [reproducido]:** repo con `package.json` y `src/server.ts` (`GET /root-only`) en la raíz y `apps/api/` (`GET /api-only`), no-workspace, con `svc-api` apuntando a `apps/api/src/main.ts`. `index` dice «2 contracts» pero escribe un solo archivo; `GET /root-only` no existe en el grafo. Ningún aviso.

**Arreglo:** juntar los endpoints de todos los paquetes de un mismo servicio en un solo contrato (o error explícito si dos paquetes reclaman el mismo svc), y no asignar el paquete raíz a todos los servicios cuando hay paquetes más específicos.

### A6. Lo que aportan extractores escritos por un modelo sale como `parser` con confianza 0.9
**Evidencia:** `packages/parsers/src/extractores.ts:299-333` (endpoints, llamadas y accesos se mezclan en `x.*` sin marca de procedencia), `packages/parsers/src/indexar.ts:502,533` (`origen: "parser"`), `packages/core/src/schema.ts:40` (`parser: 0.9`).

**[medido]** En gestDoc, toda la cadena front→back→tabla del producto (51 llamadas, 52 endpoints, 159 accesos, 248 invocaciones) sale de extractores generados por un modelo y figura con la misma confianza que lo que lee el compilador de TypeScript. El extractor solo se valida en que archivo y línea existan (`extractores.ts:207-208`), no en que la línea contenga la llamada o la ruta. Un extractor desactualizado o equivocado no baja la confianza de nada.

**Arreglo:** marcar `origen: "extractor"` (o `inferido`) y llevar el nombre del extractor a la arista; mostrar en `fidelidad` qué parte de una cadena depende de extractores; validar que la línea citada contenga algo de la ruta/método/tabla declarada.

### A7. Escrituras no atómicas, sin bloqueo, y extracciones ilegibles ignoradas en silencio
**Evidencia:** `packages/core/src/fs.ts:51-52` y `packages/parsers/src/indexar.ts:811-812` (`writeFile` directo, sin archivo temporal + `rename`); no hay ningún lock en el código (`grep` de `lock|rename|O_EXCL`); `packages/core/src/funcionalidades.ts:386-398` y `:253-265`, `packages/core/src/externos.ts:30`, `packages/core/src/engine/codigo.ts:216-221` (`catch { /* ignorado */ }` al parsear extracciones).

**Escenarios:**
- **[reproducido]** Un lector parseando `graph.json` (15 MB) mientras se compila 8 veces: **19 de 1225 lecturas obtuvieron JSON inválido**. `cargarContexto` (`engine/contexto.ts:76`) lanza → la consulta MCP falla.
- **[reproducido]** Con `_build/extraction/repo-web.json` truncado, `compile` **termina con éxito** y escribe un grafo con 11 aristas en vez de 15 (se perdieron las `llama_a`). Sin error ni aviso.
- **[código]** Dos agentes con `serve --sync` sobre el mismo brain (o un `sync` manual y un MCP) reindexan y compilan a la vez: uno puede compilar leyendo la extracción a medio escribir del otro, y por el punto anterior el resultado es un grafo incompleto escrito como bueno.

**Arreglo:** escribir a `*.tmp` y `rename` (atómico en el mismo FS); un lock de brain (`_build/.lock` con PID) para index/compile/sync; que un JSON de `_build` ilegible sea error de compilación, no se ignore.

---

## MEDIO

### M1. El verificador casi no degrada nada
**Evidencia:** `packages/core/src/verificar.ts:70-85`.
- Para la gran mayoría de las aristas finas (llamadas, accesos a tablas: la evidencia es una línea dentro de un método), no hay símbolo registrado en esa línea → solo comprueba que el archivo exista y tenga al menos esa cantidad de líneas.
- Cuando hay símbolo, compara por **subcadena** del nombre del método (`includes`), así que `get`, `run`, `handle` pasan casi siempre.
- Compara contra `_build/files` del mismo índice: si el repo se reindexó, el índice y el archivo coinciden por construcción; solo sirve cuando el clon avanzó sin reindexar.
- No corre en `sync` ni en el MCP; en gestDoc nunca se corrió (0 dudosas).
- Lo bueno [código]: una evidencia de carpeta (`codigo` de una feat) que ya no existe sí queda dudosa (`:162`).

**Arreglo:** verificar contra el contenido citado (guardar en la arista un fragmento/hash de la línea: el nombre de la tabla, el método HTTP+ruta) y comparar eso; correrlo al final de `sync`.

### M2. Tabla ↔ modelo ↔ acceso: colisiones entre paquetes y entre bases
**Evidencia:** `packages/parsers/src/indexar.ts:528` (`m.paquete === t.paquete || true`: el filtro por paquete está anulado), `:454` y `:530` (se busca entre **todas** las páginas `tabla` del brain, sin mirar a qué `db` pertenece ni qué servicio la usa), `:612-616` (comparación sin `_`/`-`), `packages/parsers/src/esquema-orm.ts:34-38` (plural ingenuo: `Person`→`Persons`, no `People` como Sequelize/Mongoose).
- **[código]** Dos paquetes con un modelo `User` mapeado a tablas distintas: se usa el primero para los dos.
- **[código]** Dos servicios con su propia tabla `users` en bases distintas y solo una con página: los accesos del otro servicio se unen a la tabla equivocada con confianza 0.9. Si las dos tienen página con el mismo `nombre`, todos los accesos quedan «modelo ambiguo» (pendientes, al menos informados).

**Arreglo:** resolver acceso→tabla por (servicio → db que usa → tablas de esa db), filtrar modelos por paquete, y usar la pluralización real de cada ORM (o el nombre que el ORM declara).

### M3. Eventos y colas: se pierden los consumidores típicos entre repos
**Evidencia:** `packages/parsers/src/ts-parser.ts:1555-1564` (`claveMensaje`: una constante sin literal en el repo o `process.env.X` da una clave que no es texto o null), `:1602-1603` (verbos), `:2885-2891` (filtro: solo los verbos «fuertes» con literal, o la misma clave publicada y consumida **en el mismo repo**), `packages/parsers/src/indexar.ts:429` (cola por nombre literal normalizado contra las páginas `queue`).
- **[código]** Publicador en el repo A (`emit("pedido.creado")`, fuerte) y consumidor en el repo B con `on`/`subscribe`/`consume`/`process` (débiles): el consumidor se descarta porque en B no se publica esa clave. La mitad consumidora del flujo desaparece.
- **[código]** Tópico desde env o desde una constante de otro paquete: se descarta, o queda pendiente con el texto de la expresión (`TOPICS.X`) que nunca coincide con una página.
- `ORDER_CREATED` vs `order.created`: no coinciden.
- **[sospecha]** `ctx.emit("update")` de componentes Vue/Socket.IO del front entran como eventos «fuertes» y generan pendientes `cola sin nodo`.
- Kafka (`consumer.subscribe({ topic })`, objeto) no se reconoce. Socket.IO, WebSockets, GraphQL y tRPC no tienen soporte nativo como transporte (solo aparecen en la lista de dependencias de `efectos.ts:128,137`); en gestDoc tRPC funciona solo por el extractor.

**Arreglo:** guardar consumidores débiles como candidatos y confirmarlos en `compile` si existe un publicador de esa clave en cualquier repo del brain; resolver constantes entre paquetes; normalizar nombres de tópico.

### M4. Host literal resuelto: el endpoint se elige con `.find` sin exigir un literal
**Evidencia:** `packages/parsers/src/indexar.ts:501`.
**[código]** Con el host ya unido a un servicio, el endpoint es el primero de la lista con `rutasCoinciden` (comodín en ambos lados), sin el requisito de «al menos un segmento literal» que sí aplica la rama dinámica (`:316-318`). `` `https://api.miempresa.com/${recurso}` `` → `/{param}` coincide con el primer endpoint de un segmento del método (`GET /health`, `GET /`) y la arista sale con origen `parser`.
**Arreglo:** usar `endpointsAlcanzables` también aquí.

### M5. Topes que recortan relaciones sin avisar (contradicen DECISIONS 260)
**Evidencia:** `packages/core/src/finas.ts:24` (`LIMITES_ENDPOINT = { pasos: 200, nivel: 12 }`) y `:77` (se ignora `truncado`); `packages/core/src/pantallas.ts:69` (`PROFUNDIDAD = 8` para atribuir navegaciones a una pantalla).
**[código]** Un handler cuyo acceso a la tabla está a más de 12 niveles (cadenas controller→service→usecase→repository→base genérica→ORM, con despachos) o después de 200 pasos visibles **no genera la arista endpoint→tabla** en el grafo, sin marca. Lo mismo con navegaciones de pantalla a más de 8 llamadas.
**Arreglo:** sin topes en lo que va al grafo, o un atributo `truncado` en el endpoint/pantalla que llegue a `fidelidad` y a las respuestas.

### M6. Compatibilidad entre versiones: estricta hacia adelante, nula para `graph.json`
**Evidencia:** `packages/core/src/schema.ts:355-478` (todos los objetos de `_build/files` y contratos con `.strict()`), `git show v0.7.0:packages/core/src/schema.ts:344-356` (`invoca` estricto sin `siFalla`), `packages/core/src/engine/contexto.ts:76` (`graph.json` se lee con `as Graph`, sin validar), `compile.ts:491` (`version: 1` fija en todas las versiones).
- Lo que sí funciona [código]: un `_build/files` de 0.4–0.7 (`version` 1 o 2 < `VERSION_INDICE` 4) aparece como `version anterior`, el MCP avisa (`codigo.ts:248`) y `sync` reindexa. Los JSON viejos validan porque los campos nuevos son opcionales. Extractores y `calls.yaml` mantienen su formato.
- **[código]** Hacia adelante: un brain indexado con la 0.8 (que escribe `siFalla` en `invoca`) compilado por un compañero con la 0.7 → `compile` falla con `unknown field`. gestDoc versiona `.flowbrain/` en git (hay páginas modificadas en `git status`), así que equipos con versiones mezcladas es el caso normal.
- `graph.json` de otra versión se consume sin validar; si cambió la forma de `atributos`, el motor lee datos incompatibles en silencio.

**Arreglo:** versión de formato en `graph.json` y en cada JSON de `_build`, verificada al cargar (error claro «compilado por FlowBrain X, recompilá»); `.passthrough()` o un aviso en vez de error para campos desconocidos.

### M7. `serve --sync` puede bloquear una consulta durante minutos y traga los fallos
**Evidencia:** `packages/mcp/src/server.ts:54-66` (la consulta espera `alDesfase()`: reindexar todos los repos movidos y compilar), `packages/parsers/src/extractores.ts:99` (`TIEMPO_MS = 180_000` por extractor), `:61-63` (cualquier error → contexto viejo, sin aviso).
**[código]** La primera consulta tras un commit espera parsers + todos los extractores (gestDoc tiene 4 en app y 4 en server; hasta 180 s cada uno) + compilar. **[sospecha]** El cliente MCP puede cortar por timeout antes. Si falla, la respuesta sale del grafo viejo sin decirlo (y por C2 tampoco dice «desactualizado»).
**Arreglo:** reindexar en segundo plano y responder ya con `avisos: ["reindexando…"]`; si el reindexado falló, devolver el error en `avisos`.

### M8. El caché del MCP solo mira el mtime de `graph.json`
**Evidencia:** `packages/mcp/src/server.ts:48-49`.
**[código; no reproducido]** `_build/files` (símbolos, líneas, invocaciones), `_build/extraction` y `features.json` se cargan una vez; si un reindexado cambia líneas de archivos sin aristas propias y `graph.json` sale igual byte a byte (`escribirSalidas` no lo reescribe, `fs.ts:50`), el MCP sigue citando líneas viejas en `recorrido`/`quien_llama`.
**Arreglo:** clave de caché con el mtime (o hash) de todos los JSON de `_build`.

### M9. `sync` no aísla fallos por repo y un manifiesto ilegible hace desaparecer el repo
**Evidencia:** `packages/cli/src/estado.ts:65-72` (sin try por repo), `:35-39` (`catch { continue }`).
**[código]** Un repo que tira excepción (ver B4) aborta el `sync` de los repos siguientes y la compilación. Un `_build/files/<repo>.json` truncado (A7) hace que el repo no aparezca en `status` ni se reindexe nunca más, sin aviso. (`brains apply` sí aísla fallos; `sync`, que es lo que usa el MCP, no.)

### M10. El `codigo` de una funcionalidad que ya no existe sigue «implementado»
**Evidencia:** `packages/core/src/compile.ts:400-415` (la arista `svc implementa feat` se crea por el texto de `codigo`, sin mirar si hay archivos debajo), `packages/cli/src/estado.ts:124` (el hueco «funcionalidades sin código» se calcula por esas aristas).
**[código]** Se mueve `src/premios/` a `src/rewards/`: la página sigue diciendo `repo-x:src/premios`; la funcionalidad se queda sin archivos, endpoints ni tablas, pero conserva su arista `implementa` y `status` no la lista como hueco. Solo `verify` lo detecta (M1), y no se corre. Las `especificaciones` sí marcan `rotos` (`funcionalidades.ts:338-374`). Todo el vínculo funcionalidad↔código depende de esas rutas, que escribe un modelo con `/flowbrain-features`.
**Arreglo:** en `compile`, una ruta de `codigo` sin archivos indexados → aviso en la ficha y hueco en `status`; no generar `implementa` para ella.

---

## BAJO

### B1. Salida no determinista del informe de extractores
`packages/parsers/src/extractores.ts:192-201` guarda `ms` en `_build/extractors/<repo>.json`. **[reproducido]** dos `index` seguidos sin cambios: el segundo reescribe ese archivo. En `sync` eso marca `cambios = true` (`estado.ts:71`) y fuerza una recompilación, y ensucia `git diff` en brains versionados. El resto es determinista: `graph.json` y `features.json` idénticos byte a byte en gestDoc; `readdir` ordenado (`repo.ts:23`, `fs.ts:17`); sin `Date`/`Math.random` en compile. **Arreglo:** sacar `ms` del archivo versionado.

### B2. Rutas sensibles a mayúsculas y motivo engañoso
`normalizarRuta` (`schema.ts:156-164`) no baja a minúsculas (Express y la mayoría de routers no distinguen). **[reproducido]** `fetch("/Api/Users/5")` queda pendiente con el motivo «base dinámica y ningún endpoint…» aunque la base es relativa (`indexar.ts:519`). Informado, no inventado.

### B3. Declaraciones de `calls.yaml` que dejan de validar se descartan sin aviso al indexar
`packages/parsers/src/indexar.ts:379` usa solo `.validas`; `:686` descarta el resultado de `aplicarLlamadasDeclaradas`. Si se renombra el método de `desde`, la llamada declarada (por una persona o un modelo) desaparece y la cadena se corta. `flowbrain calls` muestra las mal formadas (`main.ts:880`) pero no las http que dejaron de validar.

### B4. Una excepción de un parser aborta el repo entero
`packages/parsers/src/indexar.ts:358` sin try. **[reproducido, sintético]** 2.000 archivos con una cadena de imports lineal (`m0→m1→…`) → `RangeError: Maximum call stack size exceeded` dentro de `ts.createProgram` (`ts-parser.ts:225`); no se indexa nada. Es un caso extremo, pero cualquier excepción de parser tiene el mismo efecto y, con M9, frena todo el `sync`.

### B5. Escala: todo en memoria, sin SQLite, bucles cuadráticos
Medido arriba: 20k archivos → 15 MB de `graph.json`, 813 MB de RSS al indexar. El MCP relee todo (`graph.json`, todos los `_build/files`, extracciones, cada página) cada vez que cambia `graph.json` (`engine/contexto.ts:75-102`), y en modo multi-cerebro recalcula `crucesDelRegistro` en cada consulta (`mcp/src/multi.ts:84-91`). En `compile`: `fichasDeFuncionalidades` y `aristasFinas` recorren todas las aristas por cada funcionalidad (`finas.ts:100-109`, `funcionalidades.ts:795+`); `pantallasDe` recorre cada pantalla por funcionalidad sin memo; `destinosPorClave` (`indexar.ts:454`) recalcula `clavesDe` de todos los nodos por cada llamada/acceso; en el recorredor y en `llamadasPorSvc`, las listas se copian en cada inserción (`funcionalidades.ts:594`, `indexar.ts:420`). No se midió un monorepo real de 20k archivos con extractores; con archivos triviales anduvo.

### B6. `:` dentro de un segmento vuelve comodín el segmento
`normalizarRuta` reemplaza `:([A-Za-z0-9_]+)` en cualquier posición: `/v1/{name}:cancel` → `/v1/{name}{cancel}`, que `esParam` (`indexar.ts:278`) trata como parámetro → coincide con cualquier segmento (rutas estilo Google AIP, `/at/10:30`).

### B7. Otras identidades frágiles [código / sospecha]
- Servicio nuevo sin página: id `svc-<basename del paquete>` (`indexar.ts:406`): `apps/web` y `packages/web` colisionan en `svc-web`.
- Ids de endpoint por ruta: renombrar una ruta cambia el id; las relaciones curadas con `endpoint:` rompen la compilación (C2).
- Ids de archivo/método por ruta: mover un archivo rompe `codigo` (M10), `calls.yaml` (B3) y especificaciones (marcadas `rotos`).
- `compile` reescribe las páginas curadas (`fs.ts:40`, inyecta backlinks): **[sospecha]** carrera con un agente editando la misma página.

---

## Respuestas directas a las preguntas

1. **Front→back HTTP:** método exacto + ruta normalizada (`{param}` comodín a ambos lados), exacta y si no por sufijo (prefijo literal aportado por la base); gana la de más literales iguales; desempate por el prefijo aprendido de cada base (`indexar.ts:455-467`). Base por env: sí, por sufijo. Prefijo puesto por proxy/rewrites que **quita** segmentos: no se modela (`nginx proxy_pass` solo se registra como infra) → queda pendiente. `:id`/`${id}`/`{id}`: OK en parsers, **no** en extractores/`calls.yaml` (A4). Query string: se corta (`url.ts:18-30`). Barra final: OK. Mayúsculas: no (B2). Dos servicios con la misma ruta: pendiente «varios endpoints coinciden», no elige en silencio dentro de un cerebro; entre cerebros queda en `entreCerebros` (`engine/cerebros.ts:331-335`). BFF que reenvía: el BFF es un servicio más; su llamada saliente se resuelve igual. Helpers que arman la URL: depende de que el parser evalúe la URL; si no, pendiente «URL sin ruta reconocible» o extractor. Pendientes: `_build/extraction/*.json` → `llamadasPendientes`, `deriva`, `connections`. **Sí puede crear aristas falsas, incluso con 0.9** (C1, M4).
2. **Otros transportes:** gRPC y cron sí (endpoints `GRPC`/`CRON`). tRPC, GraphQL, Socket.IO/WebSockets, server actions: sin soporte nativo (cortan la cadena salvo extractor). Eventos: por nombre literal; constantes de otro paquete o env se pierden; consumidores débiles en otro repo se descartan (M3). Webhooks entrantes: son endpoints; quien los llama es externo (no hay arista).
3. **Identidad:** endpoint `svc:MÉTODO:ruta`, archivo `repo:ruta`, método `repo:ruta#Clase.metodo`, tabla = id de la página. Colisiones y estabilidad: A5, M2, B6, B7.
4. **Tabla/modelo/acceso:** M2.
5. **Funcionalidades:** por rutas de `codigo` en la página (curadas por un modelo o una persona); endpoint→feat si el handler cae dentro; pantalla→feat si su componente cae dentro. Código movido: M10.
6. **Frescura:** C2, A1, A2, A3, A7, M7, M8. Reindexado: siempre el repo entero (no incremental). Ramas: cambian HEAD → reindexa. Worktrees: soportados (`git.ts:18-20`). Submódulos/repos anidados: se saltean (`repo.ts:30`) y se indexan aparte.
7. **Migración 0.4–0.7 → 0.8:** se detecta por `version` y se pide `sync`; no falla ruidoso ni lee datos incompatibles en `_build/files`. Al revés (0.7 leyendo 0.8) falla la compilación. `graph.json` no se valida (M6).
8. **Determinismo:** compilador determinista (medido); excepción `ms` (B1).
9. **Verificador:** M1.
10. **Rendimiento:** B5.
11. **Topes y `catch`:** M5, A7, M9, B3; además `MAX_ENDPOINTS_INFRA = 40` (`indexar.ts:96`, informado con `endpointsTotal`) y `motivos` de extractores recortados a 15 (informado con el conteo).
