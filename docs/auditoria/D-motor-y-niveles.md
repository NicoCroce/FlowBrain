# Auditoría D — Motor de consultas de FlowBrain (recorridos, niveles, trazabilidad, impacto, MCP)

Fecha: 2026-11-29. Commit auditado: `e8cb6e8` (main). Solo lectura: no se tocó nada en `my-brain` ni en los `.flowbrain` reales.
Scripts de medición (todos de solo lectura, corren el motor directo con `tsx`):
`/private/tmp/claude-501/-Users-nicolascroce--claude-spares-spare-weGv6j/1b688a6a-aa1d-4989-aba5-91233fdfc0cb/scratchpad/audit-motor/` (`medir.mts`, `grandes.mts`, `embudo*.mts`, `sintetico.mts`, `malla.mts`, `niveles.mts`, `huecos.mts`, `app.mts`, `multi.mts`, `nadie.mts`, `riesgo.mts`, `fid.mts`, `budget.mts`, `q2.mts`).

Leyenda de verificación: **[código]** verificado leyendo el código · **[medido]** reproducido/medido · **[sospecha]** sin verificar.

Brains medidos: gestDoc (`app`, `server`: 53 endpoints), Gloouds `nestjs-api` (170 endpoints, 9 035 invocaciones), Gloouds `newapi` (1 040 endpoints, 12 422 invocaciones, 201 tablas), Gloouds `web` (81 pantallas). Ojo: los índices de Gloouds los hizo un FlowBrain anterior (lo avisa `avisosIndice`); los números de tamaño dependen poco de eso, los de falsos negativos (handlers de Messenger, subscribers) podrían cambiar con un parser nuevo.

---

## Resumen por severidad

| # | Severidad | Hallazgo |
|---|---|---|
| 1 | **Crítico** | Sin techo de respuesta: `trazabilidad` devuelve hasta **1,24 M tokens**; 15 respuestas >100k en newapi; `trazabilidad` ni siquiera acepta `budget_tokens`; con varios cerebros el presupuesto no se respeta |
| 2 | **Crítico** | `trazabilidad` (MCP) corta la cadena en silencio: **978 de 1 040** cadenas de newapi tienen llamadas sin resolver y **0** muestran un hueco; la descripción de la herramienta promete lo contrario |
| 3 | **Alto** | `quien_llama`/`impacto`/`riesgo` dan «nadie lo llama / riesgo bajo» sin aviso para código que invoca el framework (handlers de mensajes, subscribers de Doctrine, comandos) |
| 4 | **Alto** | «Nivel» tiene tres definiciones distintas según la vista, ninguna es «capa» y la que se llama «call depth» no lo es; depende del orden del código y de un toggle del visor |
| 5 | **Alto** | Embudos que tocan datos (un helper de auth/permisos llamado inline) no se detectan: la trazabilidad de `tabla-country` arrastra **904 de 1 040** endpoints |
| 6 | **Alto** | MCP y visor divergen: el visor arma la trazabilidad con huecos y trazas entre cerebros, el MCP no; el Impacto del visor sigue `usan` y puentea al grafo, `quien_llama` no |
| 7 | Medio | Quedan topes silenciosos (dependeDe 8 niveles, 4 saltos entre cerebros, BFS de pantallas 3000/5000, hook 3 trazas/5 nodos, 20 notas, iteraciones 50/8…) |
| 8 | Medio | Fidelidad 0–100 mide «de lo que el parser vio, cuánto se unió», no «cuánto se entendió»: da 100 a llamadas HTTP que no van a ningún endpoint (40/40 archivos en gestDoc `app` solo) |
| 9 | Medio | Costos por consulta: con varios cerebros cada llamada paga 0,35–0,8 s de `anotar`; `budget_tokens` es O(n²) (6 s); el hook recarga el contexto entero en cada prompt |
| 10 | Medio | Las fichas repiten el subárbol compartido por cada endpoint: `features.json` crece O(endpoints × subárbol) sin tope (sintético: 154 MB) |
| 11 | Bajo | Recursión de JS en el recorrido: desborda la pila con ~2000 niveles (sintético) |
| 12 | Bajo | Documentación y avisos desalineados con el código (tope 150, «30 por pieza», `masFuncionalidades`, `PROFUNDIDAD_MAX`) |

Lo que **no** es un problema (verificado): no hay explosión combinatoria de caminos (ver §Q2), el motor es determinista, `graph.json` no se re-parsea en cada llamada.

---

## Respuestas a las preguntas

### Q1. ¿Qué es un «nivel»?

Hay **tres** conceptos con el mismo nombre:

1. **`recorrido` → `n` del paso** [código]: profundidad en el árbol de visita del DFS, **en la primera visita**, y después re-numerada por `podar` contando solo los ancestros *visibles* (`funcionalidades.ts:407-434`, en especial `:428`). El DFS visita las invocaciones en el orden en que están en `invoca` (orden de fuente) (`funcionalidades.ts:651-679`). Si el método aparece otra vez se emite un paso `repite` en la profundidad de *esa* aparición y no se expande (`:626-631`). No es el camino más corto ni el más largo: es el del primer camino que el DFS tomó.
2. **`trazabilidad` → `nivel`** (MCP y Diagrama 2D) [código]: `vistaDeTraza` calcula, **dentro de cada grupo (cerebro, capa)**, el **camino más largo** desde los métodos que nadie del grupo llama, ignorando aristas de vuelta del DFS (`trazabilidad.ts:485-506`). Se calcula sobre la **unión** de las aristas de la traza (todos los recorridos que pasan por ella), no por camino. La descripción del MCP dice «Methods carry `nivel`, their call depth» (`mcp/src/server.ts:244`): es falso, es el camino más largo.
3. **`quien_llama` → `nivel`** [código]: distancia BFS hacia arriba (`codigo.ts:852-869`); **`impacto` → `nivel`** de piezas del grafo: distancia BFS (`impacto.ts:72-95`).

Nada de eso es una capa arquitectónica, aunque la capa ya se calcula por archivo: `capaDe` (`funcionalidades.ts:135-140`, por sufijo y carpeta) va en cada paso (`:625`) y en cada nodo de la trazabilidad como `capaCodigo` (`trazabilidad.ts:314`), pero **la herramienta MCP no la devuelve** (`trazabilidad.ts:675-683` solo pone `capa` de tipo de pieza, `nivel` y `transversal`).

Casos pedidos:
- **Mismo método alcanzado a dos profundidades** [medido, `niveles.mts`]: `H1` llama a `A` y a `R`; `A→B→R`. Si en el código de `H1` la llamada a `A` va primero, el recorrido pone `R.get@n3` (y `R.get@n1 (repite)`); si `R` va primero, `R.get@n1` (y `@n3 repite`). La trazabilidad dice `R.get@3` en los dos casos.
- **Dos endpoints** [medido]: `E2` llama directo a `R` (profundidad 1), pero en la trazabilidad de la tabla `R.get` sale con `nivel 3` (el máximo de la unión). Hay **un nivel por traza**, que es global sobre todos los recorridos que la traza incluye; no hay nivel por camino.
- **Recursión / ciclo A→B→A** [código]: el recorrido marca `repite: "ciclo"` y no expande (`funcionalidades.ts:612, 626-628`); la vista ignora las aristas que vuelven a un nodo abierto (`trazabilidad.ts:496-502`), así que en un ciclo sin raíz el nivel lo decide qué nodo arranca el DFS: el primero por orden `capa, dist, nombre` (`:316, 503-504`), o sea, el nombre alfabético. Las autollamadas se descartan (`trazabilidad.ts:79`, `:491`; y `codigo.ts:1940` en los datos del visor).
- **Callback** [código + DECISIONS 244 «Sin resolver»]: lo que se llama dentro de una lambda se atribuye al método que la contiene; un `withTransaction(cb)` aparece como hermano de lo que corre dentro, no como padre, y un `queue.process(job => handler())` se ve como flujo síncrono del método que registra.
- **Estabilidad entre vistas** [código]: no es estable. (a) `recorrido.n` ≠ `trazabilidad.nivel` (ejemplo de arriba). (b) En el 2D el nivel cambia con el toggle «Mostrar transversales» (`viewer-traza.ts:55`: `vistaDeTraza(r, IX.recs, verTodo)`; ocultar ejecutores reemplaza aristas por atajos y cambia los caminos más largos), y el MCP siempre lo calcula con transversales ocultas (`trazabilidad.ts:670`). (c) Con varios cerebros el visor arma la red con `cruzado` (`viewer-3d.ts:489`) y el MCP no (`trazabilidad.ts:614-619`): la traza tiene otros nodos, otros niveles. (d) El 3D no tiene niveles.
- **Malla** [medido, `malla.mts`]: con 300 métodos que se llaman entre sí (grado 3), el recorrido da **nivel máximo 178** cuando el camino más corto a cualquiera es ~5; con 3000 métodos, 1688. En código real (newapi, nestjs) el máximo fue 13 y 17, así que hoy no se nota, pero el número no significa «profundidad de llamada».

**Diseño mejor** [propuesta]: separar dos ejes y nombrarlos distinto: `capa` (controlador/servicio/caso de uso/repositorio/adaptador, ya la calcula `capaDe` y se puede reforzar con el rol detectado por el parser: decoradores, sufijos, interfaces implementadas) para las columnas del 2D, y `profundidad` = distancia mínima desde el dueño **por recorrido** (BFS sobre `recs`, no sobre la unión), con `profundidadMax` si se quiere el largo. El filtro de niveles del 2D debería ir por capa, que es lo que una persona quiere apagar («no me muestres los repositorios»), y no cambiar con otros toggles.

### Q2. ¿Cómo se recorre? ¿Hay explosión combinatoria?

[código] `recorrido`: **DFS recursivo con memo por recorrido** (`resumen`, clave `archivo#símbolo|ligaduras`, `funcionalidades.ts:612-632`). Cada método se expande **una vez por ligadura** dentro de un recorrido; una segunda llegada deja un paso `repite: "antes"` con el resumen de lo que tocó (sin subárbol). Ciclos: `resumen.set(k, null)` mientras se recorre → `repite: "ciclo"`. Un método llamado desde 3 lugares aparece 3 veces, pero solo una con subárbol.
`quien_llama`/`riesgo`: BFS por niveles con `expandidos` (`codigo.ts:850-869`, `:1136-1151`). `trazabilidad`: BFS con visitados y re-expansión cuando se suman dueños (`trazabilidad.ts:252-293`); devuelve cada nodo y cada arista **una vez** (forma compacta).

[medido, `sintetico.mts`] Diamantes completos de K capas × W de ancho (W^K caminos):

| Caso | caminos | pasos del recorrido | tiempo recorrido | trazabilidad (tabla) | quien_llama |
|---|---|---|---|---|---|
| K=30 W=2 | 2^30 | 119 | 1 ms | 6,9k tok | 0 ms |
| K=60 W=2 | 2^60 | 239 | 1 ms | 13,8k tok | 1 ms |
| K=40 W=10 | 10^40 | 3 911 | 19 ms | 153k tok, 2 ms | 57 ms, 68k tok |
| K=40 W=30 | 30^40 | 35 131 | 165 ms (2,0 M tok) | 1,3 M tok, 23 ms | **3 702 ms**, 632k tok |

**No hay explosión exponencial**: el costo es lineal en aristas (cada llamada repetida deja un paso `repite`). Lo que sí crece sin tope es el **tamaño** (lineal en aristas, pero sin techo) y hay tramos **cuadráticos**: `quien_llama` deduplica con `llamadas.some(...)` en cada inserción (`codigo.ts:858`) → 3,7 s para 34k llamadas; `podar` busca el padre visible con `[...pila].reverse().find` (`funcionalidades.ts:426`) y el «camino» recorre hacia atrás desde cada paso con toque (`:411-420`); `marcarHuecos` recorre hacia adelante desde cada paso de repositorio (`:479`); el resumen de cada método recorre todo su subárbol (`pasos.slice(desdeI)` + `total.some`, `:703-705`).

Datos reales sin topes [medido, `profundidad.mts`]: newapi 1 040 recorridos = 40 138 pasos (5 934 `repite`), 11 MB, 126 ms, nivel máx. 13; nestjs 7 698 pasos, nivel máx. 17; gestDoc server 479 pasos.

### Q3. Ejecutores compartidos (dec. 259)

[código] La solución **depende de reconocer el patrón**: solo actúa si el parser (TS/PHP) o un extractor emitió `despacho` en la invocación del ejecutor a la candidata y `liga` en cada llamada al ejecutor (`subir.ts:15-26`, `funcionalidades.ts:660-673`). Sin eso:
- `subirPorLlamada` «sigue» la llamada (lo que no se sabe no se descarta, `subir.ts:19-25`) → sube a todos los llamadores.
- La trazabilidad sí restringe por **dueños de arista** y **pilas de recorrido** (`trazabilidad.ts:207-222, 266-275`), que es general (no depende del patrón) **mientras el origen sea un método**; desde una tabla o un endpoint no restringe (`camino` es `null`, `:246`), por diseño.
- `vistaDeTraza` marca como transversal solo un método al que llaman ≥2 piezas **y cuyas salidas son todas métodos** (`trazabilidad.ts:392`). Un embudo que **toca datos él mismo** nunca es transversal.

Embudos que producen el mismo sobre-reporte [medido / sospecha]:
- **Helper de permisos llamado inline** [medido]: `RoleRepository.getRoleByUserAndDefaultClub` (newapi) lee `tabla-country` por un join y lo llaman (indirectamente) **889 endpoints**. Resultado: `trazabilidad(tabla-country)` = 1 913 nodos, **904 de 1 040 endpoints**, 372k tokens (`embudo.mts`, `embudo2.mts`). Es «verdad del código» pero inútil: el agente que pregunta «quién usa country» recibe toda la API.
- `Helpers.saveEntity` (427 llamadores directos), `cn` en web (559) [medido]: `quien_llama Helpers` = 992 endpoints, 5 662 llamadas, **247k tokens**; `quien_llama cn` = 149k tokens.
- `BaseRepository.save`, `httpClient.request`, `logger`, `EventBus.publish`, `withTransaction(cb)` [sospecha razonada]: los genéricos sin despacho (un `save(entity)` que escribe la tabla según el tipo de la entidad, un `request(url)`) atribuyen los toques al embudo, y desde ahí se sube a todos; `withTransaction(cb)` no sobre-reporta porque el cuerpo de la lambda se atribuye al llamador. Un `publish(evento)` se une por la clave del evento (`via`): solo sobre-reporta si la clave no se resuelve.
- `quien_llama`/`impacto`/`riesgo` **solo** son sensibles al contexto en llamadas marcadas con `despacho`/`liga` (`codigo.ts:856`, `:1143`). No hay sensibilidad general al contexto (no usan las pilas de recorrido al subir).

Arreglo genérico [propuesta]: (1) detectar embudos por **fan-in** + **fan-out a datos** (≥N llamadores de ≥M funcionalidades) y tratarlos como transversales también cuando tocan datos («utilidad con datos»: se muestra el toque una vez, no se sube por ella salvo que el origen sea ella); (2) en `trazabilidad` desde una tabla, ordenar/agrupar por método que toca y devolver primero los caminos cortos; (3) en `quien_llama`, agrupar por endpoint y devolver conteos, con detalle paginado.

### Q4. Tamaño de lo que recibe el agente

[código] Sin `budget_tokens` no hay recorte (`codigo.ts:269-272`, `herramientas.ts:20-21`). `trazabilidad` **no tiene parámetro de presupuesto** (`mcp/src/server.ts:245-249`), solo `tope` de nodos. No hay paginación, ni resumen jerárquico, ni forma compacta en `recorrido` (repite los pasos `repite` con su resumen de toques).

[medido, `medir.mts`, `grandes.mts`] Peor respuesta por herramienta (tokens ≈ caracteres/4):

| Brain | recorrido | impacto | funcionalidad | pantalla | trazabilidad | quien_llama |
|---|---|---|---|---|---|---|
| gestDoc server | 2,9k | 3,6k | 3,9k | — | **80,5k** (svc) | 11k |
| nestjs-api | 18,5k | 13,8k | 13,6k | — | **372k** (svc), 108k (feat-payments) | 56k |
| newapi | 27k | 57k (tabla-user) | 9,2k | — | **1 238 593** (svc), 420k (tabla-role), 414k (tabla-club) | 80k (saveEntity), **247k** (`Helpers`) |
| web | — | — | 6,4k | 7,4k | 16k | **149k** (`cn`) |

newapi: 49 trazabilidades >25k y **15 >100k**; 23 impactos >25k; 8 de los 15 `quien_llama` más llamados >25k.

Con varios cerebros (`multi.mts`, como lo hace el servidor) las respuestas crecen: `trazabilidad tabla-role` **473k tokens**; `impacto tabla-user` 88k. Y el único freno no funciona:
- `impacto tabla-user` con `budget_tokens: 2000` → **33 110 tokens**: `anotar` agrega `enOtrosCerebros` **después** del recorte (`mcp/src/server.ts:165-167`, `multi.ts:275-280`).
- Aunque haya un solo cerebro, `ajustarLista` solo recorta las listas que se le nombran; `avisos` no está entre ellas. `recorrido` de `synchronize` con `budget_tokens: 1000` → **3 237 tokens**, con los 486 pasos quitados y 3 170 tokens de avisos: el recorte saca el flujo y deja el ruido (`budget.mts`).
- El recorte es O(n²): cada `pop()` re-serializa la respuesta entera (`codigo.ts:275-283`). `quien_llama Helpers` con `budget_tokens: 2000`: **5 993 ms** (sin presupuesto, 601 ms); `cn`: 2 855 ms vs 248 ms.

¿Cómo convive con «frugal en tokens»? Hoy no conviven: la dec. 260 resolvió el «no se ve» quitando el techo, sin agregar otra forma de ver todo. Arreglo genérico [propuesta]: respuesta **por defecto compacta y completa en conteos** (cada pieza una vez, totales por tipo/capa/funcionalidad, los N caminos más cortos con evidencia) + **paginación explícita** (`pagina`, `cursor`) y **drill-down** (`expandir: <id>`); `budget_tokens` debe poder aplicarse a `trazabilidad` y aplicarse **al final** (después de `anotar`), recortando por prioridad (avisos agrupados por motivo con conteo, no uno por línea) y con búsqueda binaria en vez de pop-y-medir.

### Q5. Topes que quedan

Ver la **tabla completa** al final. Lo que corta **sin avisar** y afecta al flujo o al alcance:
- `DEPENDE_JS`: `niveles.length < (tope || 8)` (`impacto.ts:107`), llamado sin `tope` por `impactoDe` (`codigo.ts:1037`) y por el visor (`viewer-mapa.ts:391`). La dec. 260 dice que se sacó «el tope de 8 niveles» del visor, pero eso fue en `dependeDeCodigo`; el del grafo sigue. En los brains medidos ninguna pieza llegó a 8 (`grandes.mts`), porque un servicio alcanzado no se expande; es silencioso igual.
- `SALTOS = 4` entre cerebros (`multi.ts:145`), sin aviso si quedaba frente.
- `llamadasDePantalla` corta a 5 000 símbolos y `pantallasSinLlamadas` a **3 000** (`codigo.ts:1735`, `:1789`): un árbol de componentes más grande se declara «pantalla sin llamadas» (falso hueco que baja la fidelidad y entra en `llamadas_por_resolver`).
- Hook `UserPromptSubmit`: presupuesto 1 500 (`hooks/src/index.ts:5`; el default del core es 2 000, `prompt.ts:7`). Recorta dentro de cada sección con `ajustar` (marca `truncado`/`omitidos` en el JSON) y cuenta las secciones que no entran («(N sections omitted due to budget)», `prompt.ts:156`). **No avisa** que descartó la 4.ª ruta en adelante (`MAX_TRAZAS = 3`, `prompt.ts:15, 117`) ni la 6.ª mención de nodo (`MAX_NODOS = 5`, `:16, 126`). Además corre `trazar` **sin presupuesto** solo para validar cada candidato (`prompt.ts:119`).
- `contextoHumano` deja 20 notas (`codigo.ts:994`) sin decir cuántas había.
- `vistaDeTraza`: 50 vueltas para propagar utilidades y 8 intentos para cerrar ejecutores (`trazabilidad.ts:397`, `:424`); si no converge, queda a medio clasificar sin aviso.

### Q6. ¿Por qué relaciones suben `impacto`/`quien_llama`/`riesgo`?

[código]
- `quien_llama`: solo `llamadores` (= `invoca`, incluye `via` evento/cola y `siFalla`) (`codigo.ts:855`). **No** sigue `usan` (referencias a tipos/constantes), **no** sube por HTTP (lista `porHttp` de un nivel, `:886-888`, sin seguir hacia arriba desde el llamador), **no** sube por la envoltura (solo la reporta si lo alcanzado es una, `:872-874`). `impacto` sobre un símbolo delega en `quien_llama` (`:1024`).
- `riesgo`: `llamadores` + `usan` (`:1142`); pantallas por componentes y por `llama_a` directo del grafo (`:1166-1170`); funcionalidades por dueña de archivo e `implementa`; otros repos por HTTP a un nivel.
- `impacto` sobre una pieza del grafo: BFS inverso por `llama_a, publica_en, consume_de, lee_de, escribe_en, depende_de, usa` + `implementa` solo desde el origen + `alimenta` (`impacto.ts:16`, `:28-61`, `:72-95`). No sigue `navega_a`, `contiene`, ni métodos.

Falsos negativos [medido, `nadie.mts`, `riesgo.mts`]: en newapi **5 015 de 10 034** métodos/funciones no tienen ningún llamador ni endpoint. `quien_llama` de `SendClubAgreementPostSignMessageHandler.__invoke` (Messenger) y de `ClubCountryIdSubscriber.prePersist` (Doctrine) → 0 llamadas, 0 endpoints, y el único aviso es el de índice viejo. **`riesgo` del subscriber de Doctrine → `nivel: bajo`, sin motivos, 0 endpoints**, aunque corre en cada persist de un club. El único aviso de llamadores invisibles es `sinResolverConNombre` (`codigo.ts:393-405`): busca llamadas sin resolver con **el mismo nombre de método**, que no cubre despacho del framework (atributos, config YAML, convenciones de nombres, reflexión, `$this->$method()`).

Arreglo [propuesta]: cuando lo alcanzado no tiene llamadores ni endpoint, decirlo («punto de entrada sin llamador conocido: puede invocarlo el framework») y clasificarlo por señales (atributo `#[AsMessageHandler]`, `implements EventSubscriberInterface`, `@EventListener`, `Command`, `__invoke`) en el parser, con una arista `dispara` desde la cola/evento/CLI; `riesgo` nunca debería decir `bajo` si el cambio cae en un símbolo sin llamadores conocidos fuera de tests.

### Q7. ¿Qué pasa en `trazabilidad` cuando un eslabón falta?

[código] La red del MCP se arma con `redDelGrafo` (`trazabilidad.ts:614-619`), que **no pasa `huecos` ni `cruzado`** a `redDeFlujo`. Los huecos `sin_resolver:` solo se cargan desde `d.huecos` (`:192-196`), así que en el MCP nunca aparecen. Las llamadas HTTP no unidas no están en `toca` (son `pendientes` de la extracción, no aristas), así que tampoco generan `fuera_del_grafo`. El visor sí pasa ambos (`viewer-3d.ts:479-489`).

[medido, `huecos.mts`, `app.mts`]
- newapi: **978 de 1 040** trazabilidades de endpoint tienen métodos con llamadas sin resolver en la cadena; **0** tienen un hueco que lo diga. 9 cadenas con HTTP saliente sin unir: 0 huecos. nestjs: 8/170 y 1/170, 0 huecos.
- gestDoc `app` (consultado como cerebro): la pantalla `/admin/dashboard` alcanza **14 llamadas HTTP** (pendientes, las atiende `server`), pero `trazabilidad` = 4 nodos y **0 huecos**, y `pantalla` = `llamaAlBack: []` y **0 avisos**. Con varios cerebros, `anotar` agrega `llamaAOtrosCerebros` como lista aparte (`multi.ts:286-296`); sin la comunicación activa, o con el back sin indexar, no queda rastro. Además, en las fichas de pantalla `soloCamino` poda los pasos que no tocan nada (`funcionalidades.ts:436-446`), así que el hook que solo hace una llamada HTTP sin unir desaparece de la cadena.
- La descripción de la herramienta promete «`huecos` lists known gaps (… unresolved call)» (`mcp/src/server.ts:244`). El `recorrido` sí lo dice en `avisos` (`codigo.ts:701`): mismo dato, dos respuestas.

Arreglo [propuesta]: `trazabilidadDe` debe armar la red con `huecos` (las `sinResolver` de los pasos y las `llamadasPendientes` con ruta) y, con varios cerebros, con `cruzado` (lo mismo que el visor); y `pantalla`/`recorrido` deberían contar los HTTP pendientes como `toca` con `endpoint: null` y `sinDestino: true`.

### Q8. ¿Cómo se calcula la fidelidad 0–100?

[código] Por archivo: promedio ponderado de 9 señales, cada una `ok/total` solo si aplica (`fidelidad.ts:20-24`, `:365-372`). Pesos fijos 2/2/2/2/1/1/1/1/1. Sin ninguna señal: «incierta», fuera del promedio (`:359-363`).

¿Defendible? Como «cobertura de unión» sí; como «cuánto se entendió», no:
- El denominador es lo que el parser **vio**. Lo que no vio (llamadas por reflexión, strings, framework) no resta. [código]
- Con un solo cerebro, una llamada HTTP **con ruta cuenta como OK aunque no la atienda ningún endpoint** (`fidelidad.ts:217-218`; está documentado en `QUE_MIDE.http`, `:29`). [medido, `fid.mts`] gestDoc `app` solo: **40 de 40** archivos con llamadas HTTP no unidas tienen **100**; todo el cerebro da 100 (125/125).
- `errores` y `envoltura` son binarias: una sola llamada marcada `siFalla` en el archivo pone todas sus llamadas en OK (`:323-326`); un endpoint con envoltura pone todos en OK (`:342-343`).
- Una llamada mal resuelta (a otra clase por nombre) cuenta como OK: no hay verificación de corrección.
- [medido] 33 archivos de gestDoc `app` y 24 de newapi tienen 100 medido sobre **una sola relación**.

Sí puede dar 100 a algo mal entendido. Arreglo [propuesta]: separar «cobertura» (lo que hoy mide) de «confianza» (penaliza muestras chicas con un intervalo, p. ej. Wilson, y no da 100 sin al menos N relaciones), contar HTTP sin destino como falta también con un solo cerebro (salvo que se declare externo), y hacer proporcionales las señales binarias.

### Q9. Rendimiento por consulta

[código + medido]
- `graph.json` **no** se re-parsea en cada llamada: caché por `mtime` (`mcp/src/server.ts:44-53`); en cada llamada sí hace `stat` y relee el HEAD de cada clon (`:51`, `codigo.ts:233-240`). Carga inicial: newapi 196 ms, nestjs 113 ms (`medir.mts`).
- **Con varios cerebros**, cada llamada corre `anotar`: recalcula `crucesDelRegistro` de todos los cerebros (`multi.ts:84-91`, sin caché), `usosEntreCerebros`, y hace `JSON.stringify(resultado)` + `texto.includes(...)` por cada cruce/componente (`multi.ts:252-258, 284-286`). [medido, Gloouds] **337–801 ms** de `anotar` por llamada, contra 2–6 ms del motor (`multi.ts` en el scratchpad). Con un `impacto`, además, `impactoEnCadena` corre `riesgo` por cada servicio llamador (`multi.ts:158-171`).
- **Hook**: el CLI llama `cargarContexto` en **cada prompt** (`cli/src/main.ts:777`), sin caché entre procesos: arranque de Node + 196 ms en newapi.
- Búsquedas lineales dentro de bucles [código]: `dueñas` recorre todas las fichas por cada símbolo alcanzado (`codigo.ts:266`, usado en `:876`, `:1172-1173`); `riesgo` hace `endpoints.includes` por arista del grafo (`:1170`, `:1174`); `pantalla` filtra `graph.edges` entero (`:799`, `:815`); `quien_llama` dedup O(n²) (`:858`); `ajustarLista` O(n²) (`:280`). Al construir el índice, `[...(m.get(k) ?? []), x]` copia la lista en cada inserción (`codigo.ts:140, 143, 147`; `funcionalidades.ts:594, 599`): O(fan-in²) por destino; con los tamaños medidos no pesa (cn: 559 llamadores).
- Medido: `quien_llama Helpers` 601 ms; `trazabilidad svc newapi` 614 ms; `fidelidad` newapi 168 ms.

### Q10. Determinismo y coherencia MCP/CLI/visor

[código] Determinista: todo se ordena con `cmp`, los directorios se leen ordenados (`contexto.ts:67, 80`), y no hay fuentes de azar. Lo que es **arbitrario aunque estable**: los niveles del recorrido dependen del orden de las llamadas en el fuente; en un ciclo, el nivel depende del nombre alfabético del nodo donde arranca el DFS.

Coherencia:
- Una sola implementación compartida (embebida como `String.raw`): `RED_FLUJO_JS`, `TRAZABILIDAD_JS`, `VISTA_TRAZA_JS`, `IMPACTO_JS`, `DEPENDE_JS`, `SUBIR_JS`, `BAJAR_JS` (`viewer-3d.ts:9-13`, `viewer-mapa.ts:1-15`). Bien.
- **Pero las entradas difieren**: el visor arma la red con `cruzado` y `huecos` (`viewer-3d.ts:489`), el MCP sin ellos (`trazabilidad.ts:614-619`) → cadenas, huecos y niveles distintos para el mismo nodo.
- **Lógica duplicada**: el Impacto de un símbolo del visor (`impactoDeCodigo`, `viewer-mapa.ts:245-286`) es otra implementación de `quien_llama`: sigue llamadas **y `usan`** (`viewer-mapa.ts:31-33`) y desde cada endpoint/funcionalidad alcanzado continúa con el impacto del grafo (`:279-284`); `quien_llama` solo sigue llamadas y no continúa por el grafo. Mismo símbolo, conjuntos distintos.
- `riesgo` sí sigue `usan`; `impacto` sobre un símbolo no (delega en `quien_llama`). Tres respuestas a «qué rompo si cambio X».

---

## Hallazgos detallados

### H1 — Respuestas sin techo y presupuesto que no se respeta · **Crítico**
- **Evidencia**: `codigo.ts:269-287` (sin presupuesto, todo), `herramientas.ts:20-21`, `mcp/src/server.ts:245-249` (`trazabilidad` sin `budget_tokens`), `mcp/src/server.ts:165-167` + `multi.ts:275-280` (extras después del recorte), `codigo.ts:275-283` (recorte O(n²)).
- **Escenario**: un agente pide `trazabilidad svc-gloouds-newapi` o la de una tabla central (`tabla-role`), o `quien_llama Helpers`, o `impacto tabla-user` con `budget_tokens: 2000` en el servidor con varios cerebros.
- **Qué produce**: 1,24 M / 473k / 247k / 33k tokens. Sobre una ventana de 200k, revienta el contexto o fuerza al cliente a truncar a ciegas (sin `truncado` del lado de FlowBrain). Con presupuesto, `quien_llama` tarda 6 s.
- **Verificado**: medido (`medir.mts`, `grandes.mts`, `multi.mts`, `budget.mts`).
- **Arreglo genérico**: forma por defecto compacta (conteos por capa/tipo/funcionalidad + N caminos más cortos con evidencia), paginación con cursor y drill-down; `budget_tokens` en todas las herramientas, aplicado **al final** (después de `anotar`), con prioridades (avisos agrupados por motivo), y recorte por búsqueda binaria. Un techo duro de seguridad (p. ej. 50k) que, si se pasa, devuelve el resumen + cómo pedir el resto, y lo dice.

### H2 — `trazabilidad` corta la cadena en silencio · **Crítico**
- **Evidencia**: `trazabilidad.ts:614-619` (sin `huecos`/`cruzado`), `:192-196` (único origen de `sin_resolver`), `mcp/src/server.ts:244` (la descripción promete `unresolved call`), `funcionalidades.ts:436-446` (`soloCamino` poda), `codigo.ts:792-797` (`llamaAlBack` solo de `toca`).
- **Escenario**: preguntar la cadena de un endpoint con un `$repo->find()` sin tipo, o de una pantalla cuyo hook llama a un back no indexado o no comunicado.
- **Qué produce**: la cadena termina antes y `huecos: []`. El agente concluye «no toca más tablas» o «la pantalla no llama al back». 978/1 040 en newapi; `/admin/dashboard` de gestDoc `app`: 14 llamadas → 0.
- **Verificado**: medido (`huecos.mts`, `app.mts`) y código.
- **Arreglo**: armar la red del MCP igual que la del visor (con `huecos` desde `sinResolver` + `llamadasPendientes`, y `cruzado` con varios cerebros); los HTTP pendientes como `toca` con `sinDestino`, para que `soloCamino` no pode el paso y `pantalla.llamaAlBack` los cuente.

### H3 — «Nadie lo llama» y «riesgo bajo» para código del framework · **Alto**
- **Evidencia**: `codigo.ts:837-898` (solo `llamadores`), `:393-405` (único aviso, por nombre), `:1192` (`nivel` bajo si no hay endpoints/pantallas/feats).
- **Escenario**: cambiar un subscriber de Doctrine, un handler de Messenger, un listener, un comando de consola.
- **Qué produce**: `quien_llama` vacío sin aviso; `riesgo` = `bajo` sin motivos (`ClubCountryIdSubscriber.php`).
- **Verificado**: medido (`nadie.mts`, `riesgo.mts`); caveat: índice de newapi hecho por un FlowBrain anterior.
- **Arreglo**: ver Q6 (aviso explícito de «punto de entrada sin llamador conocido», detección de entradas del framework, `riesgo` nunca `bajo` en ese caso).

### H4 — «Nivel» inconsistente y mal nombrado · **Alto**
- **Evidencia**: `funcionalidades.ts:407-434, 614-679` (DFS primera visita + podar), `trazabilidad.ts:485-506` (camino más largo por cerebro y capa, sobre la unión), `mcp/src/server.ts:244` («call depth»), `viewer-traza.ts:55-66` (cambia con `verTodo`).
- **Escenario**: un agente compara el `n` del recorrido con el `nivel` de la trazabilidad, o una persona apaga «niveles 4 a 7» en el 2D y después muestra las transversales.
- **Qué produce**: el mismo método con 1 y 3 (`niveles.mts`); en una malla de 300 métodos, nivel 178 (`malla.mts`); los chips del filtro cambian de significado según otro toggle.
- **Verificado**: medido + código.
- **Arreglo**: ver Q1 (capa detectada como eje de columnas y filtro; profundidad mínima por recorrido como número; devolver `capaCodigo` en el MCP).

### H5 — Embudos que tocan datos no se pliegan · **Alto**
- **Evidencia**: `trazabilidad.ts:392` (transversal solo si todas sus salidas son métodos), `:246` (sin restricción por camino desde tabla/endpoint), `subir.ts:19-25` (sin `liga`, se sigue).
- **Escenario**: un chequeo de permisos/rol, un `saveEntity` genérico, un `cn()`: cualquier método llamado por casi todo que además lee una tabla.
- **Qué produce**: `trazabilidad(tabla-country)` = 904/1 040 endpoints; `quien_llama Helpers` = 992 endpoints.
- **Verificado**: medido (`embudo.mts`, `embudo2.mts`, `q2.mts`).
- **Arreglo**: ver Q3 (clasificar por fan-in/fan-out también con datos; agrupar y resumir; no subir por el embudo salvo que sea el origen).

### H6 — MCP y visor divergen · **Alto**
- **Evidencia**: `trazabilidad.ts:614-619` vs `viewer-3d.ts:479-489`; `codigo.ts:855` vs `viewer-mapa.ts:31-33, 245-286`; `codigo.ts:1024` (impacto de símbolo = quien_llama) vs `:1142` (riesgo con `usan`).
- **Escenario**: la persona ve en el visor huecos y la cadena cruzando al back; el agente, por MCP, no. La persona ve en Impacto los usos de un tipo; el agente no.
- **Qué produce**: dos verdades; viola el principio «el visor solo controla» (memoria `brain-prioridad-agente`).
- **Verificado**: código.
- **Arreglo**: una función del core por pregunta (`impactoDeSimbolo`) que use el visor embebida, como ya se hace con `IMPACTO_JS`; la red del MCP armada con las mismas entradas que la del visor.

### H7 — Topes silenciosos que quedan · **Medio**
Ver la tabla. Los que importan: `DEPENDE_JS` 8 niveles, `SALTOS = 4`, BFS de pantallas 3000/5000, hook 3/5, notas 20, `vuelta < 50`/`intento < 8`. Arreglo: o se sacan, o cada uno agrega `truncado`/aviso con el total, como ya hacen `buscar_nodo`, `fidelidad`, `llamadas_por_resolver`.

### H8 — Fidelidad: 100 no quiere decir entendido · **Medio**
Evidencia, escenario y arreglo en Q8. Medido: 40/40 archivos con HTTP sin destino a 100 en gestDoc `app` solo; 33 archivos a 100 con una sola relación.

### H9 — Costos fijos por llamada · **Medio**
`anotar` 0,35–0,8 s por llamada con varios cerebros (sin caché de cruces); recorte por presupuesto O(n²) (6 s); hook que recarga el contexto en cada prompt; dedup O(n²) en `quien_llama`. Arreglo: cachear `crucesDelRegistro` y `usosEntreCerebros` por `mtime` de todos los cerebros (como `livianos`); indexar ids de la respuesta en un `Set` en vez de `texto.includes`; `Set` para dedup; búsqueda binaria para el recorte; el hook podría hablar con el servidor MCP ya cargado o cachear en disco.

### H10 — Fichas que repiten el subárbol compartido · **Medio**
- **Evidencia**: el memo del recorrido es por recorrido (`funcionalidades.ts:612`); las fichas guardan el recorrido de cada endpoint entero (`fichasDeFuncionalidades`, `:769`); `features.json` no tiene tope desde la dec. 260.
- **Qué produce** [medido, sintético]: 500 endpoints que comparten un subgrafo de 10×10 → 455 500 pasos, **154 MB** de recorridos; 1 000 endpoints × 20×10 → `JSON.stringify` falla («Invalid string length»). Real hoy: newapi 11 MB sin topes (el `features.json` en disco, de antes de la dec. 260, pesa 12,6 MB). La red y la vista también escalan con eso (vista 884 ms en el caso de 500).
- **Arreglo**: guardar los recorridos como DAG compartido (cada método una vez + pilas por dueño como referencias), que es lo que ya usa la red (`recs`).

### H11 — Desborde de pila · **Bajo**
`visitar` es recursivo (`funcionalidades.ts:614-706`); `llegaADatos` y `dfs` de la vista también (`trazabilidad.ts:376-383, 496-502`). Sintético: una cadena de 2 000 métodos tira `RangeError: Maximum call stack size exceeded` (`sintetico.mts`). Antes de la dec. 260 el tope de 12 niveles lo impedía. En código real no se vio (máximo 17), pero la malla muestra que el DFS puede bajar a cientos de niveles. Arreglo: pila explícita.

### H12 — Documentación desalineada · **Bajo**
- `TrazabilidadParams.tope`: «por defecto 150» (`trazabilidad.ts:639`), y es infinito (`:650`).
- `envuelveA`: comentario «como mucho 30 por pieza» (`codigo.ts:329`) sin recorte; en `trazabilidadDe` sí recorta a 30 con «… N more» (`trazabilidad.ts:690`), contra la dec. 260 («las envolturas con todos sus endpoints»).
- `masFuncionalidades` (`multi.ts:181`) dice que hay más de 30, pero la lista va entera.
- `trazabilidad.nivel` descrito como «call depth» (`mcp/src/server.ts:244`).
- `PROFUNDIDAD_MAX = Infinity` en `trazar` (`herramientas.ts:396`): sin tope, bien, pero sin `profundidad` como parámetro del agente.

---

## Tabla completa de topes que quedan (core, mcp, hooks, cli, viewer)

Orden: primero los que **cortan algo del flujo o del alcance**, después los de listas/ejemplos. «Avisa» = el agente o la persona ve que se cortó (contador, `truncado`, «and N more»).

| Archivo:línea | Qué recorta | Valor | ¿Avisa? |
|---|---|---|---|
| `core/src/impacto.ts:107` (`DEPENDE_JS`), llamado en `codigo.ts:1037` y `viewer-mapa.ts:391` | niveles de `dependeDe` (de qué depende una pieza) en `impacto` y en el visor | 8 | **No** |
| `mcp/src/multi.ts:145` | saltos del impacto entre cerebros | 4 | **No** |
| `core/src/engine/codigo.ts:1789` | símbolos recorridos para decidir si una pantalla llama al back (`pantallasSinLlamadas` → fidelidad, `llamadas_por_resolver`) | 3 000 | **No** (y la declara «sin llamadas») |
| `core/src/engine/codigo.ts:1735` | símbolos recorridos en `llamadasDePantalla` (controles de `coverage`) | 5 000 | **No** |
| `core/src/engine/prompt.ts:15, 117` | rutas/archivos del prompt que se trazan en el hook | 3 | **No** |
| `core/src/engine/prompt.ts:16, 126` | nodos mencionados en el prompt | 5 | **No** |
| `hooks/src/index.ts:5` / `core/src/engine/prompt.ts:7` | tokens del contexto inyectado | 1 500 (hook) / 2 000 | Sí: `truncado`/`omitidos` por sección y «N sections omitted» |
| `core/src/trazabilidad.ts:397` | vueltas para propagar utilidades ocultas | 50 | **No** |
| `core/src/trazabilidad.ts:424` | intentos para cerrar ejecutores compartidos | 8 | **No** |
| `core/src/funcionalidades.ts:468` | distancia decorador → método para hallar el handler de un endpoint | 40 líneas | Indirecto («the method serving some endpoint was not found») |
| `core/src/trazabilidad.ts:690` | endpoints por envoltura en `trazabilidad` | 30 | Sí («… N more» + `total`) |
| `core/src/engine/codigo.ts:994` | notas sin revisar en `impacto`/`riesgo` | 20 | **No** |
| `core/src/engine/codigo.ts:1596` | tipos por motivo no comparable en `deriva` | 5 | **No** (hay `llamadas`) |
| `core/src/engine/codigo.ts:1868` | `masRepetidas` en `llamadas_por_resolver` | 15 | **No** |
| `core/src/engine/codigo.ts:1854` | pantallas por funcionalidad sin llamadas | 6 | **No** |
| `core/src/engine/codigo.ts:1899` | declaraciones de `calls.yaml` que faltan | 10 | Parcial (`total`, `enElIndice`) |
| `core/src/engine/codigo.ts:1835` | llamadas sin resolver por endpoint (`llamadas_por_resolver`) | 8 | Sí (`mas`) |
| `core/src/engine/codigo.ts:1857, 1884-1885` | grupos de `llamadas_por_resolver` | `limite` 20 | Sí (`gruposOmitidos`) |
| `core/src/engine/codigo.ts:1879` | endpoints sin método (ejemplos) | 5 | Sí (`total`) |
| `core/src/engine/codigo.ts:1893, 1897` | HTTP sin ruta (ejemplos) | `limite` | Sí (`total`) |
| `core/src/engine/codigo.ts:1489` | ejemplos por cerebro en `deriva` | 5 | Sí (`llamadas`, `endpoints`) |
| `core/src/engine/codigo.ts:1563` | ejemplos por motivo no comparable | 3 | Sí (`llamadas`) |
| `core/src/engine/codigo.ts:647` | casos de test sin especificación | 40 | Sí (`total`) |
| `core/src/engine/codigo.ts:448` | ejemplos de casos de test por archivo | 5 | Sí (`casos`) |
| `core/src/engine/codigo.ts:361, 424, 786`; `trazabilidad.ts:663` | sugerencias en errores «no existe» | 8 / 6 | No (es un error) |
| `core/src/funcionalidades.ts:686` | candidatas nombradas en el aviso de despacho | 6 | Sí («…» + `candidatos`) |
| `core/src/engine/herramientas.ts:134, 155, 158` | `buscar_nodo` | `limite` 10 | Sí (`total`, `simbolosOmitidos`) |
| `core/src/engine/herramientas.ts:200` | `recorrer_grafo` | `profundidad` 1 por defecto | Es parámetro |
| `core/src/engine/cerebros.ts:220` | nodos por pista en otros cerebros | 3 | Sí (`coincidencias`) |
| `core/src/engine/fidelidad.ts:159, 282, 306, 315, 336, 338, 355` | líneas/ejemplos en `faltas` | 6 / 3 / 5 / 4 | Sí («and N more», «…») |
| `core/src/engine/fidelidad.ts` (`limite`) / `mcp/src/server.ts:204` | archivos listados | 30 (plan 40) | Sí (totales) |
| `core/src/engine/cobertura.ts:177, 179, 184, 185, 187, 190, 192` | ejemplos de `coverage` | 10/20/20/20/20/30/20 | Sí (totales) |
| `core/src/registro.ts:14` | cerebros por proyecto | 8 | Sí (error de validación) |
| `cli/src/main.ts:402, 731` | errores de compilación / nodos sin verificar | 10 / 20 | Sí («and N more») |
| `cli/src/edicion.ts:86, 97, 129-132` | entradas, candidatos y bytes/líneas de código mostrados | 6 / 30 / TOPE_* | Parcial (`total: null` si pasa bytes) |
| `cli/src/evidencia.ts:41, 56, 86, 139` | bytes por archivo, identificadores, evidencias | 400 kB / 4 / 6 / 3 | **No** (archivo grande se saltea) |
| `cli/src/agente.ts:544-559` | pasos/trabajos del agente y tandas | 60 / 400 / 30 / 10 / … | Interno (cola) |
| `cli/src/servidor-visor.ts:182, 198, 220, 229, 240, 263, 309` | tamaño de pedidos del visor | 3 000 / 50 | Sí (HTTP 400) |
| `viewer/src/viewer-3d.ts:1081` | huecos de la cadena mostrados | 30 | Sí («and N more») |
| `viewer/src/viewer-3d.ts:953` | tablas en la ficha de un nodo | 12 | Sí |
| `viewer/src/viewer-3d.ts:957, 1036` | filas por grupo/capa | 30 / 40 | Sí («Show all N») |
| `viewer/src/viewer-3d.ts:544` | etiquetas dibujadas | 36 | No (visual) |
| `viewer/src/viewer-pantallas.ts:84, 115` | filas de la traza de una pantalla | 240 / 3 000 con filtro | Parcial (cuenta `hay`) |
| `viewer/src/viewer-mapa.ts:123, 157` | lista de inicio del Impacto | 50 / 10 por columna | Sí («ver más») |
| `viewer/src/viewer-traza.ts:621-629` | ids en una lista | 12 | Sí («and N more») |
| `viewer/src/viewer-sin-asociar.ts:44`, `viewer-pedido.ts:72` | ítems por pedido al agente | 80 / 3 000 | Sí |

Notas sobre `limite`/`profundidad`/`tope` en la API (no recortan por defecto): `quien_llama.profundidad`, `riesgo.profundidad`, `trazabilidad.tope` (infinito por defecto, avisa con `truncado`). `trazar` y `recorrer_grafo` sin máximo (`PROFUNDIDAD_MAX = Infinity`).
