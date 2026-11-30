# Auditoría B · FlowBrain fuera de TS/JS y heurísticas por texto

Alcance: `packages/parsers/src/{php-parser,extractores,si-falla,envuelve,efectos,esquema-orm,esquema-parser,openapi-parser,accesos-aprendidos,indexar,repo}.ts`, guía de extractores (`packages/cli/src/guia.ts`), y lo que consume el core (`packages/core/src/funcionalidades.ts`, `engine/cobertura.ts`). Repo auditado en el estado de `main` @ `e8cb6e8` (sin tocar nada del repo).

Marcas de verificación:
- **[R] reproducido**: corrí el CLI real (`tsx packages/cli/src/main.ts`, `brains propose` + `brains apply` + `flow`/`impact`/`coverage`/`fidelity`/`status`) o las funciones exportadas del paquete sobre repos sintéticos.
- **[L] verificado leyendo el código** (con `archivo:línea`).
- **[S] sospecha sin verificar**.

Todo lo reproducible está en `/private/tmp/claude-501/-Users-nicolascroce--claude-spares-spare-weGv6j/1b688a6a-aa1d-4989-aba5-91233fdfc0cb/scratchpad/audit-lang/`:
- `repos/{py-api,go-api,java-api,rails-api,cs-api}` (FastAPI+SQLAlchemy, Go chi, Spring, Rails, ASP.NET) y su registro `reg/` (cerebro `reg/repos`, extractores en `reg/repos/extractors/`).
- `repos2/php-api` (Laravel) y su registro `reg2/`.
- `envrepos/{django,express,laravel,nest}` (envoltura), `schemarepo/` (esquema).
- `scripts/sifalla.mts`, `scripts/envuelve.mts`, `scripts/esquema.mts` (se corren con `node_modules/.bin/tsx` desde `packages/parsers`).
- `fb.sh` envuelve el CLI con `HOME` aislado.

---

## 0. Respuesta corta a la pregunta 1: qué obtiene un proyecto que no es TS/JS ni PHP

**Nada del flujo.** El indexador solo registra cinco parsers: `PARSERS = [tsParser, phpParser, openapiParser, esquemaParser, infraParser]` (`packages/parsers/src/indexar.ts:23`). Ninguno produce símbolos, invocaciones, endpoints ni accesos a tablas para Python, Go, Java/Kotlin, C#, Ruby, Scala, Swift o Dart. Las capas «por texto» (`si_falla`, `envuelve`) **no leen código por su cuenta**: trabajan sobre lo que ya trajo un extractor.
- `marcarSiFallaPorTexto` solo recorre `a.invoca` (`si-falla.ts:140-155`). Sin invocaciones, no marca nada.
- `envolturasDelRepo` empieza con `if (!eps.length) return;` (`envuelve.ts:1059-1060`). Sin endpoints, no hay envoltura.

[R] Corrí `brains propose` + `brains apply` sobre 5 repos sintéticos (FastAPI con 2 endpoints y SQLAlchemy, Go con chi, Spring con `@GetMapping`/JPA, Rails con `resources` y `schema.rb`, ASP.NET con controlador). Resultado:
- `propose`: los 5 salen `no recognized code; 0 endpoints, 0 screens` (`lenguajes: []`, `pila: []`, aun con `requirements.txt`, `go.mod`, `pom.xml`, `Gemfile` y `.csproj`).
- Grafo: 14 nodos. Hay 5 repos, 5 svc, 1 `tabla-users` (las 4 tablas `users` de 4 servicios distintos fundidas en una, con las columnas de `schema.rb` de Rails) y 2 `ext` (Stripe y `api.partner-crm.com`, colgados del **servicio** Python, no de un método). El único nodo `archivo` del grafo es `repo-go-api:migrations_test.go`, un test.
- `coverage`: `avisos: []`, `endpoints.total: 0`, `caminoDeError.sinLector: []`, `envoltura.sinLector: []`.
- `fidelity`: `medidos: 0`, `lista: []`, `puntaje: null`. **Los 13 archivos de código no aparecen ni como «sin medir».**
- `status`: solo dice «tables nobody reads or writes».

Es decir: el usuario recibe un vacío casi mudo. La única señal es el «no recognized code» de `propose`. `coverage`, `fidelity` y `status` no dicen «este repo no tiene ni un símbolo porque su lenguaje no se lee». Choca con la regla interna «visor sin vacíos mudos».

### Tabla lenguaje × capacidad (sin escribir extractores)

Leyenda: **árbol** = parser con tree-sitter/TS compiler · **texto** = heurística por regex que corre sola · **texto\*** = heurística por texto que **solo actúa sobre datos de un extractor** · **ext** = solo con extractor · **—** = nada.

| Lenguaje | Símbolos | Llamadas método→método | Endpoints | Accesos a tablas | Esquema (columnas) | Eventos | Envoltura | si_falla | Efectos externos |
|---|---|---|---|---|---|---|---|---|---|
| TS/JS | árbol | árbol | árbol | árbol | texto (DDL, Prisma, Drizzle, Kysely, Knex, TypeORM, Sequelize, Mongoose) | árbol | texto | árbol | texto |
| PHP | árbol (sin namespaces, ver B3) | árbol (solo receptor tipado) | árbol (Laravel get/post/put/patch/delete/options en `routes/*.php`; Symfony atributos/anotaciones) | árbol (Eloquent estático, Doctrine `persist`/`getRepository`) | texto (Laravel `Schema::`, Doctrine) | — (`eventos` solo los llena ts-parser, docs/PARSERS.md:23) | texto | árbol | texto |
| Python | ext | ext | ext (o spec OpenAPI → endpoint sin handler) | ext | texto (Django, SQLAlchemy; sin Alembic `op.*`, sin migraciones Django) | ext | texto\* | texto\* | texto, atribuido al servicio (al método solo si un extractor declara símbolos) |
| Go | ext | ext | ext | ext | texto (GORM; DDL en strings) | ext | texto\* | texto\* | texto, igual que Python |
| Java/Kotlin | ext | ext | ext | ext | texto (JPA) | ext | texto\* | texto\* | texto, igual que Python |
| C# | ext | ext | ext | ext | solo DDL SQL literal (sin EF Core) | ext | texto\* | texto\* | — (no está en `LENGUAJES`, efectos.ts:26-32) |
| Ruby | ext | ext | ext | ext | texto (`create_table`/`schema.rb`) | ext | texto\* (solo `before_action`/`config.middleware`) | texto\* | — |
| Scala | ext | ext | ext | ext | — (`.scala` no está en `CON_DDL`, esquema-parser.ts:14) | ext | — | texto\* | texto (regex jvm) |
| Swift / Dart | ext | ext | ext | ext | — | ext | — | texto\* | — |
| Cualquiera | — | — | infra serverless (texto) | — | DDL en `.sql` | — | — | — | — |

---

## 1. Hallazgos por severidad

### CRÍTICO

#### C1. Los extractores solo validan que el archivo y la línea existan: los datos inventados entran como si fueran del parser
- **Evidencia [L]:**
  - `cita()` comprueba solo que el archivo exista y que la línea sea ≤ el largo del archivo (`extractores.ts:207-208`).
  - `simbolos` no verifica que el nombre aparezca en la línea (`:219-233`).
  - `invocaciones` solo verifica que los dos símbolos existan (pueden ser los recién declarados) y que la línea caiga dentro del rango del llamador (`:234-241`). No verifica que el nombre del destino esté escrito en esa línea.
  - `endpoints` no verifica que la ruta aparezca (`:286-295`).
  - `accesos` no verifica que la tabla aparezca (`:368-373`).
  - `efectos` y `envuelve` tampoco verifican el contenido (`:446-449`, `:532-551`).
  - Solo `componentes` y `usos` miran la línea (`nombraEn`, `:414-418`), y `esquema` busca la tabla **o cualquier columna** en **cualquier parte** del archivo (`:571-576`; una columna `id` siempre aparece).
  - Lo aceptado no lleva marca de origen: la arista sale `origen: "parser"`, `confianza: 0.9`.
- **Ejemplo [R]** (`reg/repos/extractors/repo-py-api/10-all.mjs`):
  - Un símbolo `PaymentsService.charge` en las líneas 1-3 de `app/main.py` (son `import os`/`import requests`/`import stripe`).
  - Una invocación desde `upsert_user` en la línea 22 (`try:`).
  - Un endpoint `DELETE /everything` en la línea 13 (en blanco).
  - Una escritura a la tabla `payments` en la línea 2 (en blanco).
  - Resultado: `coverage` da `rechazados: 0`. `flow "POST /users"` muestra el paso `PaymentsService.charge … toca: escribe_en tabla-payments`. El grafo tiene `svc-py-api:POST:/users → tabla-payments escribe_en` con `o: parser, c: 0.9`, y se creó la página `technology/tabla-payments.md` con `origen: curado`. `DELETE /everything` existe como endpoint y hasta hereda la envoltura `get_repo` de la función de abajo. La fidelidad de `app/repo.py` da 100.
- **Por qué es crítico:** para todo lenguaje que no sea TS/PHP, el grafo **es** lo que escribe el LLM del usuario. El README promete que FlowBrain lo «verifica dato por dato» (`README.es.md:26`), pero lo que verifica es que la cita apunte a una línea existente, no que diga lo que se afirma. El agente que consulta por MCP no puede distinguir un dato inventado de uno leído por un parser.
- **Arreglo genérico:**
  1. Exigir que el token afirmado esté en la línea citada (o en `linea..fin`): el nombre corto del símbolo en su línea de declaración, el nombre corto de `hacia` en la línea de la invocación, la ruta o su último segmento literal en el endpoint, el nombre de tabla o del modelo en el acceso, el `nombre` de la envoltura.
  2. Lo que no pase queda como «no verificable», con otra confianza.
  3. Marcar todo dato de extractor con `origen: "extractor"` (y el nombre del extractor) en aristas y nodos, y exponerlo en el MCP.
  4. Las páginas creadas desde datos de extractor no deberían salir como `curado`.

#### C2. `si_falla` saca del flujo llamadas de negocio que viven en un `except`/`catch`/`if err != nil`, y con ellas sus escrituras
- **Evidencia [L]:**
  - El recorredor no baja por las invocaciones `siFalla`: solo las anota en el paso (`core/src/funcionalidades.ts:648-657`). Lo que esas funciones tocan (tablas, efectos, llamadas) desaparece del recorrido, de la trazabilidad y del impacto por endpoint.
  - Python: todo el bloque `except` es camino de error (`si-falla.ts:85-101`). Go: todo el bloque de `if err… != nil {` (`:110`). PHP por árbol: todo el cuerpo de un `catch_clause` (`php-parser.ts:31-37`). TS hace lo mismo por árbol (DEC 256, `docs/DECISIONS.md:1222-1223`).
  - El criterio es sintáctico. No distingue un fallback que **es** el camino principal (EAFP en Python, «buscar o crear», un upsert en Go, `findOrFail` + `create` en Laravel).
- **Ejemplo [R]:**
  - `py-api/app/main.py:22-25`: `try: existing = repo.find_by_email(email) / except LookupError: existing = repo.create(email)`. `flow "POST /users"` deja `UserRepo.create` en `siFalla` con `rol: manejo_errores`, y la escritura a `users` desaparece. `impact tabla-users` dice que `POST /users` solo **lee** `users`.
  - `go-api/handlers.go:25-29`: `u, err := findByEmail(email); if err != nil { u, err = insertUser(email); notifyCreated(u) }`. `POST /admin/users` queda «lee users». `coverage.caminoDeError.manejadores` lista `insertUser` y `notifyCreated` como manejadores de errores.
- **Falsos positivos por el lector de texto [R]** (`scripts/sifalla.mts`):
  - Java/Kotlin text block con `{` dentro de un `catch`: `log.error("""\n failed {\n """);`. `sinTextos` no entiende `"""` (`si-falla.ts:50-63`: abre y cierra comillas por línea), la llave queda sin cerrar y el rango se come el resto del método. `repo.save(x)` y `mailer.send(x)`, que están **después** del `catch`, salen como `si_falla`.
  - C# cadena verbatim `@"C:\dir\"` dentro de un `catch`: la `\` se toma como escape, el `"` final no cierra y `Save()`, la línea siguiente al `catch`, sale como `si_falla`.
- **Falsos negativos [R]** (menos graves): el `x rescue y` de Ruby (documentado en DEC 256) y un `"""` multilínea dentro de un `except` de Python, que corta el bloque antes (`rollback()` no se marca).
- **Arreglo genérico:**
  1. No podar: dejar las invocaciones `siFalla` **como pasos con marca** (o seguir sus `toca` bajo el paso) para que impacto y trazabilidad sigan viendo las tablas y efectos que alcanzan. Separar en presentación, no en el grafo de impacto.
  2. Limitar el marcado automático a destinos que parecen manejo de errores (que relanzan, loguean o mapean, o que ya tienen `rol: manejo_errores` por uso), y tratar las demás llamadas en un `except` como «flujo alternativo».
  3. En el lector de texto, reconocer las cadenas triples (`"""`, `'''`, text blocks), las verbatim de C# (`@"…"` con `""` como escape) y las raw strings de Rust/Swift/Kotlin. Ante llaves que no cierran antes del fin del método, no marcar nada.

#### C3. La envoltura atribuye guardas a endpoints públicos (falso sentido de seguridad)
DEC 257 la vende para responder «¿qué endpoints quedan sin autenticación?» (`docs/DECISIONS.md:1232`). [R] con `scripts/envuelve.mts` y el CLI:

| Caso | Qué dice FlowBrain | Qué pasa en realidad | Código |
|---|---|---|---|
| Django, vista pública sin `@login_required` | `AuthenticationMiddleware (guarda, global)` | Ese middleware solo adjunta `request.user`; no exige nada | `envuelve.ts:814-819` toma cada entrada de `MIDDLEWARE`; el rol sale de la palabra `auth` (`:51`) |
| ASP.NET, `app.UseAuthentication(); app.UseAuthorization();` y controlador sin `[Authorize]` | `Authentication (guarda) → Authorization (guarda)` | No se exige autenticación sin `[Authorize]` ni política por defecto | `envuelve.ts:880-885` fuerza `guarda` |
| Spring, `SecurityFilterChain` con `requestMatchers("/public/**").permitAll()` | `GET /public/users: filterChain (guarda, global)` | Público | `envuelve.ts:856`: cualquier bean `SecurityFilterChain` es una guarda global de todo el paquete; `permitAll` no se lee |
| Go chi, `r.Group(func(r chi.Router){ r.Use(RequireAdmin); r.Post("/admin/users", …) })` y después `r.Get("/public/users", …)` | `GET /public/users: RequireAdmin (guarda, global)` | La guarda solo vale dentro del grupo | El `r` interno coincide con el raíz (`raices`, `envuelve.ts:927-941`); sin scope léxico, es global para todo lo que viene después en el archivo (`:1085-1090`) |
| Express, `app.use(passport.initialize()); app.use("/public", publicRouter); app.use(requireAuth);` con las rutas en otro archivo | `GET /catalog: passport.initialize (guarda) → requireAuth (guarda)` | `passport.initialize` no protege nada, y `requireAuth` registrado después del montaje no se ejecuta para `/public/*` | La regla «registrado después no aplica» solo funciona dentro del **mismo archivo** (`:1086`) |
| Nest, `APP_GUARD` `JwtAuthGuard` y `@Public()` en el handler | `GET /health: JwtAuthGuard (guarda, global)` | Público | `@Public`/`AllowAnonymous`/`SkipAuth` solo quitan guardas **de clase** (`:723`), nunca las globales |

También hay falsos negativos [R]:
- Laravel con `$this->middleware('auth:sanctum')` en el constructor del controlador: el endpoint queda **sin** guarda (`registrosPhp` no lo lee, `:730-789`).
- DRF `DEFAULT_PERMISSION_CLASSES` en settings y Rails `authenticate :user do` en rutas no se leen [L].
- Otros roles por palabra [L] (`envuelve.ts:49-60`, `:78`): `authorLoader` → `guarda` («auth» es prefijo de «author»), `loginLimiter` → `guarda` (no `limite`), `validateSession` → `validacion`.
- FastAPI: `Depends(get_db)` sale como envoltura `middleware` [R] (`get_repo (middleware, ruta)` en `POST /users`).

- **Arreglo genérico:**
  1. Separar «registra identidad» de «exige identidad». Una pieza solo es `guarda` si el nombre o la API dicen que **exige** (`login_required`, `[Authorize]`, `RequireAuthorization`, `authenticated()`, `isAuthed`); `Authentication*Middleware`, `UseAuthentication`, `passport.initialize/session` pasan a `middleware` (o a un rol `identidad`).
  2. Leer las exclusiones: `permitAll`/`requestMatchers`, `excludePathPatterns`, `@Public` y `[AllowAnonymous]` sobre globales, `.unless()` de express-jwt.
  3. Ámbito léxico para grupos con closure (`r.Group(func…)`, `r.Route(…)`, `Route::group(fn)`): el rango del cuerpo de la closure, como ya se hace en PHP (`rango`).
  4. Cuando la cadena incluye una guarda **global** inferida por heurística, marcarla con confianza baja y que `coverage` avise de «guarda global sobre endpoints de prefijo /public, /health, /webhook».

### ALTO

#### A1. Un `openapi.yaml` en el paquete borra el handler de cada endpoint que documenta
- **Evidencia [L]:** `fusionar` deja solo la versión de la spec cuando la clave `(paquete, método, ruta)` coincide (`indexar.ts:249-257`). El endpoint de la spec apunta al `.yaml` (`openapi-parser.ts:89`), así que el recorrido no encuentra el método que atiende.
- **Ejemplo [R]:** en `repos2/php-api`, `flow "PUT /api/categories/{id}"` resolvía `CategoryController.update` con su acceso a tabla. Al agregar un `openapi.yaml` con ese path y reindexar: `atiende: null`, `pasos: []`, y `avisos: "the method serving some endpoint was not found (another unsupported language or framework?)"`, un aviso que culpa a otra cosa. `coverage.endpoints.pctConMetodo` cae de 100 a 50.
- **Impacto:** cualquier proyecto Nest/Laravel/Spring que commitea su spec pierde los recorridos de los endpoints documentados.
- **Arreglo:** la spec tiene que **completar** tipos y request/response del endpoint del código y conservar su `archivo`/`linea`/`declarado`. Solo reemplazarlo cuando el código no lo declara.

#### A2. PHP ignora namespaces e imports: rutas y llamadas van a la clase equivocada
- **Evidencia [L]:**
  - Las clases se indexan por nombre corto y gana la primera (`php-parser.ts:220`, `if (!clases.has(nombre))`). `ultimo()` descarta el namespace (`:66`).
  - Las rutas toman `ultimo()` del `X::class` (`:512`) y los tipos de los parámetros también (`:142`). Las sentencias `use` no se leen.
- **Ejemplo [R]:** `Admin\UserController` y `Api\UserController` tienen los dos `show()`. La ruta `Route::get('/users/{id}', [\App\Http\Controllers\Api\UserController::class, 'show'])` se resolvió a `app/Http/Controllers/Admin/UserController.php#L8`, y el recorrido dice «escribe tabla-categorys» (lo que hace el de Admin) en lugar de «lee users».
- **Arreglo:** indexar por FQCN (`namespace` + nombre) y resolver `use`/alias por archivo. Ante un nombre corto ambiguo y sin `use`, dejar `sinResolver` con candidatos en vez de elegir el primero.

#### A3. Esquema: el orden lexicográfico de rutas aplica migraciones fuera de orden, un `DROP TABLE` en un test borra la tabla, RENAME no existe y los esquemas se funden
- **Evidencia [L]:**
  - Todo el repo se procesa en orden de ruta (`esquema-parser.ts:287-298`, `repo.ts:34`).
  - `DROP` borra del mapa global (`:168-170`).
  - Del nombre calificado se descarta el esquema: `NOMBRE` captura `schema.tabla` y solo se usa `m[3]` (`:20`, `:166`).
  - `RENAME TO`/`RENAME COLUMN`/`ALTER COLUMN … TYPE` no se reconocen (`:186-205`), y la migración incremental de Alembic (`op.create_table`/`op.add_column`) no existe en `esquema-orm.ts:431-452`.
  - Los archivos de test no se excluyen.
- **Ejemplo [R]** (`schemarepo`, `scripts/esquema.mts`):
  - Flyway `V1__init.sql`, `V2__orders.sql`, `V10__orders_status.sql`: `V10` (agrega `status`) se aplica antes que `V2` (crea `orders`) y la columna `status` se pierde.
  - `tests/test_db.py` con `conn.execute("DROP TABLE IF EXISTS orders")`: la tabla `orders` **desaparece** del esquema final.
  - `ALTER TABLE customers RENAME COLUMN name TO full_name` y `ALTER TABLE legacy_orders RENAME TO archived_orders`: siguen `name` y `legacy_orders`, y `archived_orders` no existe.
  - `billing/schema.sql` con `billing.customers (id uuid, stripe_id)`: queda pisada por `customers` de `db/`.
  - Una clase Django que hereda de un modelo abstracto propio (`class Invoice(TimeStampedModel)`) no produce tabla (`esquema-orm.ts:358` exige `\bModel\b` en las bases).
- **Arreglo:**
  1. Ordenar migraciones por la convención de cada herramienta (versión numérica de Flyway/Liquibase, timestamp, cadena `down_revision` de Alembic) y no por ruta.
  2. Excluir tests y fixtures del esquema (`esArchivoDeTest` ya existe en indexar).
  3. Clave de tabla `(paquete o base, esquema, nombre)`.
  4. Soportar `RENAME`, `ALTER COLUMN TYPE` y `CREATE VIEW` (como nodo de vista).
  5. En Django, resolver la herencia de modelos del repo.

#### A4. Los «accesos aprendidos» atribuyen la tabla por el nombre del receptor en todo el repo
- **Evidencia [L]:** de cada acceso conocido se aprende `receptor → tabla` si ese receptor se vio ≥2 veces con una sola tabla (`accesos-aprendidos.ts:74-80`). Después, **toda** llamada `receptor.op(` de cualquier archivo con la misma extensión se suma como acceso a esa tabla (`:89-118`), sin mirar el SQL ni el ámbito. Sale como dato del parser.
- **Ejemplo [R]:** el extractor de Go declaró dos `s.db.Query("SELECT … FROM users …")` (`store.go:8,12`). `store.go:16` `s.db.Query("SELECT id, total FROM invoices")` quedó como `Store.Invoices lee_de tabla-users` (en `impact tabla-users` → `tocadaPor`, y en `_build/extraction/repo-go-api.json` con `origen: "parser"`).
- **Arreglo:**
  1. No aprender receptores genéricos de cliente de base (`db`, `conn`, `session`, `tx`, `client`, `pool`) ni receptores cuyos accesos conocidos sean SQL crudo.
  2. Exigir que el modelo o la tabla aprendidos aparezcan entre los paréntesis de la llamada.
  3. Limitar el aprendizaje al mismo archivo o a la misma clase.
  4. Marcar `origen: "inferido"`.

#### A5. El «sandbox» de los extractores existe solo en macOS, y la guía lo promete en general
- **Evidencia [L]:**
  - `correr()` usa `sandbox-exec` solo si `process.platform === "darwin"` (`extractores.ts:131-139`). En Linux/Windows corre `node`/`python3`/`sh`/`ruby`/`php` con red, escritura en disco y acceso a todo el home; solo se recorta el entorno.
  - Aun en macOS el perfil es `(allow default)` y bloquea red y escritura, pero deja leer todo salvo `.env*` (`:121-128`): `~/.ssh`, `~/.aws/credentials`, cookies.
  - La guía que lee el modelo y el usuario afirma: «It runs without network, without being able to write to disk and with a time limit» (`packages/cli/src/guia.ts:399`).
  - Los extractores viven en `.flowbrain/<cerebro>/extractors/`, que el README invita a versionar (`README.es.md:100`), y corren en cada `index`/`brains apply`/`sync`. El MCP recomendado es `serve --sync` a nivel usuario (`cli/src/main.ts:501`), y `sync` reindexa cuando el clon avanzó (`cli/src/estado.ts:59-74`).
- **[S]:** un `git pull` que trae un extractor modificado por otra persona se ejecuta en la próxima consulta MCP. No lo reproduje de punta a punta. Sí verifiqué por lectura que un clon recién bajado sin `_build/` no dispara `sync`.
- **Arreglo:**
  1. Decir la verdad en la guía y el README («en Linux no hay aislamiento»).
  2. En Linux, usar `bwrap`/`unshare`/`firejail` si están, o pedir confirmación explícita antes de correr extractores que cambiaron desde la última corrida aprobada (hash por archivo en `_build`).
  3. Negar también la lectura de `~/.ssh`, `~/.aws`, `~/.config` en el perfil de macOS.

#### A6. Las capacidades «por texto» se anuncian por lenguaje como si funcionaran solas
- **Evidencia [L]:**
  - `docs/mejoras-ultimas-versiones.md:32`: «TS/JS y PHP por árbol; Python, Ruby, Go, Java, Kotlin, C#, Scala, Swift y Dart por texto».
  - Envoltura: «Frameworks: … Django, Flask, FastAPI, Spring, ASP.NET, Go (gin, chi, echo) y Rails» (`:35`).
  - Efectos: «Funciona en TS/JS, Python, Go, Java/Kotlin y PHP».
  - Para Python, Go, Java, C# y Ruby las tres dependen de que un extractor haya declarado antes los endpoints y las invocaciones (sección 0). Los tests lo confirman: los de envoltura de Python, Go, Java, C# y Ruby crean los endpoints a mano «como los declara un extractor» (`packages/parsers/test/envuelve.test.ts:16-22`), y las mediciones de DEC 256/257 son solo de gestDoc (TS).
  - `docs/PARSERS.md:46` (interno) sí dice la verdad: «Hoy el código se analiza en TypeScript/JavaScript y PHP… Python y Go vía tree-sitter [pendientes]».
  - `README.es.md:51` pone de ejemplo un impacto «Go → Vue pasando por una API en Python», que sin extractores no existe.
- **Atenuante:** el README sí dice que Go/Python/Ruby los completa un modelo (`README.es.md:26`).
- **Arreglo:** en README y changelog, una tabla como la de la sección 0 con «requiere extractor» explícito. En `coverage`/`fidelity`/`status`, un aviso por repo del tipo «N archivos `.py` y 0 símbolos: el lenguaje no tiene parser; corré /flowbrain-study».

#### A7. Silencio cuando el lenguaje no se lee: ni `coverage` ni `fidelity` ni `status` lo dicen
- **Evidencia [R]:** ver sección 0 (`avisos: []`, `fidelity.medidos: 0`, `lista: []`).
- **[L]:** `cobertura.ts:142` solo cuenta `sinLector` sobre archivos que **ya tienen** invocaciones, y `LEE_CAMINO_DE_ERROR`/`LEE_ENVOLTURA` (`core/src/funcionalidades.ts:163,169`) incluyen `.py`/`.go`/`.java`/`.cs`/`.rb`. Aunque haya invocaciones, esos lenguajes cuentan como «se lee», así que la señal `errores`/`envoltura` no se dispara.
- **Arreglo:** un hueco de fidelidad por archivo de código sin parser ni datos de extractor («archivo de lenguaje X sin leer»). Sacar `py|go|java|kt|cs|rb|…` de `LEE_*` mientras no haya lector propio de símbolos.

### MEDIO

#### M1. Un extractor desactualizado no se detecta: la evidencia queda corrida en silencio
- **Evidencia [L]:** la única alarma es `caida`: total aceptado <70% del anterior y ≥10 antes (`extractores.ts:593-599`). La validación de C1 no detecta corrimientos.
- **Ejemplo [R]:** inserté 5 líneas de comentario al principio de `go-api/handlers.go`, commit y `brains apply`. El extractor (con líneas fijas, como los ejemplos de la propia guía y los tests) dio `rechazados: 0`, sin `caida` ni avisos. `flow "POST /admin/users"` sigue diciendo `CreateUser @ handlers.go#L23`, que ahora es `func ListUsers`, con `findByEmail#L35`/`insertUser#L36` corridos.
- **Arreglo:**
  1. Lo de C1 (token en la línea) detecta los corrimientos.
  2. Guardar un hash de la línea citada por dato y avisar cuando cambia sin que cambie el extractor.
  3. En la guía, prohibir literales de línea y exigir que el extractor lea el código.

#### M2. Eloquent y Laravel: escrituras leídas como lecturas, operaciones de instancia invisibles y nombres de tabla mal pluralizados
- **Evidencia [L]:**
  - Solo se miran llamadas **estáticas** `Modelo::op` (`php-parser.ts:636-642`). En `Category::where(...)->update([...])` gana `where` (lectura) y el `update` encadenado se ignora. `$c->save()`/`->delete()`/`->update()` de instancia, `DB::table('x')` y `DB::select(...)` no se detectan.
  - La tabla por convención es `snakePlural` = agregar «s» (`:164`): `Category` da `categorys`. El lector de migraciones sí usa `plural()` con `y → ies` (`esquema-orm.ts:34-38`).
- **Ejemplo [R]** (`repos2/php-api`): `flow "PUT /api/categories/{id}"` → `toca: ['lee_de tabla-categorys']` (aunque hace `update` y `delete`), con un aviso de llamada sin resolver en el `update`. `status`: `tabla-categories` (de la migración) «nobody reads or writes» y aparece la tabla fantasma `tabla-categorys`.
- **Arreglo:**
  1. Clasificar el verbo por el **último** eslabón de la cadena que arranca en el modelo.
  2. Seguir instancias creadas desde el modelo (`$x = Modelo::find()`, `new Modelo`).
  3. Leer `DB::table('t')`.
  4. Una sola función de pluralización (la de Laravel: irregulares, `y → ies`).

#### M3. Rutas de Laravel incompletas
- **Evidencia [L]:** `METODOS = get/post/put/patch/delete/options` (`php-parser.ts:20`), y solo en `routes/*.php` (`:533-534`). No se leen:
  - `Route::resource`/`apiResource` [R: `apiResource('posts', …)` no produjo ningún endpoint], `match`, `any`, `view`, `redirect`.
  - Controladores invocables (`[X::class]` sin acción, o `X::class`).
  - `Route::controller(X::class)->group(...)` con acción en string sin `@`.
  - Archivos de rutas incluidos con prefijo desde un provider.
  - El prefijo `api` está fijo para `routes/api.php` (`:538`).
- Las closures como handler crean endpoint sin método, porque solo los métodos de clase tienen invocaciones (`:225-410`).
- **Arreglo:** expandir `resource`/`apiResource` a sus 5-7 acciones, soportar invocables y `controller()->group`, y tratar las closures como símbolos anónimos con invocaciones.

#### M4. PHP: traits, facades, contenedor y helpers no se resuelven
- **Evidencia [L]:**
  - Los métodos de traits no entran en `clases` (solo `class_declaration`, `php-parser.ts:182-213`). `$this->metodoDelTrait()` no resuelve y queda sin aviso si no hay otra clase con ese método (`:362-381`).
  - `app(X::class)->m()`, `resolve()`, facades propias y `$this->app->bind(I::class, Impl::class)` no se leen; `concreta()` solo resuelve una interfaz con una única implementación (`:234`).
  - Las funciones sueltas no tienen `fin` (`:214-216`), así que lo que llaman no se atribuye.
  - Las relaciones y scopes de Eloquent (`$user->posts()->create()`) no se modelan.
- **Arreglo:** incorporar los métodos de traits a las clases que los usan (`use T;`), leer los bindings del contenedor y dar rango a las funciones.

#### M5. Tablas homónimas de servicios distintos se funden dentro de un cerebro
- **Ejemplo [R]:** con 4 servicios (Python, Go, Java, Rails) en el cerebro que propone `brains propose` por defecto, `tabla-users` es **una** tabla con las columnas de `rails-api:db/schema.rb#L2`, y `impact tabla-users` mezcla lectores de Go y de Python. El modelo SQLAlchemy de Python (`id Integer, email String`) se perdió.
- **[L]:** la clave es solo el nombre, también dentro de un repo (A3).
- **Arreglo:** el `vive_en` de la tabla tiene que salir del paquete o la base que la define. Ante dos definiciones distintas con el mismo nombre en paquetes distintos, separarlas o avisar del conflicto.

#### M6. Efectos externos: lista cerrada, sin C#/Ruby, y el HTTP sin host literal se descarta en silencio
- **Evidencia [L]:**
  - Lenguajes: `js|py|go|jvm|php` (`efectos.ts:26-32`). C#, Ruby, Swift, Dart y Rust no tienen nada.
  - En Python/Go/JVM/PHP, una llamada con cliente HTTP es efecto solo si la URL trae un host externo literal o una variable de entorno con palabra de categoría (`MAIL`, `STRIPE`…). Si no, `continue`, sin hueco ni aviso (`efectos.ts:664-679`). `requests.post(f"{PARTNER_API_URL}/v1/x")` o `httpx` contra otro servicio propio desaparecen, y fuera de TS/PHP tampoco son `llamadas` entre servicios.
  - Un SDK que no está en el catálogo ni en la exclusión aparece como `libreria` sin clasificar solo si el método es un verbo de salida (`VERBO_SALIDA`, `:169`). Un wrapper propio (`PartnerClient.createContact`) sobre `requests` cae en la regla del HTTP: descartado.
- **[R]:** Stripe y `api.partner-crm.com` se detectaron en Python, pero colgados del **servicio** (sin extractor no hay método). El `requests.post` está dentro del `except` y, al revés que en C2, queda en el flujo del endpoint (inconsistencia ya documentada en DEC 256).
- **Arreglo:** registrar como hueco («HTTP a destino no resuelto») toda llamada de cliente HTTP sin clasificar, en vez de descartarla. Sumar C#/Ruby al catálogo (HttpClient, RestSharp, Net::HTTP, Faraday).

### BAJO

- **B1. Contratos de Go/Python/etc. etiquetados `fuente: "ts-parser"`** [R]: `svc-go-api:contrato` y `svc-py-api:contrato` → `"fuente":"ts-parser"`, por el `: "ts-parser"` final de `indexar.ts:434`. Arreglo: `"extractor"` cuando el endpoint vino de un extractor.
- **B2. El orden de la envoltura global entre archivos es alfabético por archivo, no de registro** [L]: `envuelve.ts:1123` (`a.archivo.localeCompare(b.archivo)`). Un `app.use(cors)` en `z.ts` registrado antes que uno de `a.ts` sale después. Arreglo: seguir el orden de import/llamada desde el entrypoint, o declarar el orden como «desconocido» entre archivos.
- **B3. Archivos con espacios, `#` o `:` en el nombre se omiten en silencio** [L] (`repo.ts:26`), igual que las carpetas `bin`, `obj`, `out`, `var`, `tmp`, `build`, `target` (`repo.ts:7`), que en algunos proyectos son código (Rails `bin/`, Go `build/`). Arreglo: contarlos y avisar.
- **B4. Topes y ventanas fijas** [L] que pueden recortar sin aviso:
  - `TIEMPO_MS = 180_000` por extractor (`extractores.ts:97`). Al pasarlo, el extractor «no aportó nada»: sale en `coverage.avisos`, pero el grafo pierde todo lo suyo.
  - Candidatos de `sinResolver` PHP `slice(0, 6)` (`php-parser.ts:376`).
  - Ventana de `ALTER` de 4000 caracteres (`esquema-parser.ts:184`).
  - `declaracionDesde` baja 40 líneas de decoradores (`envuelve.ts:534`).
  - La herencia PHP sube 8 niveles (`php-parser.ts:236`) y las implementaciones 4 (`:262`).
  - `envoltorioDeHandler` llega a 5 niveles (`envuelve.ts:508`).
  - Los motivos de rechazo de extractor se cortan en 15 (es una muestra; el contador está completo).
  - Ninguno es grave solo, pero varios contradicen la regla «sin topes» sin avisar al frente.
- **B5. `catch` vacíos que esconden errores de lectura** [L]: `si-falla.ts:146-150` y `envuelve.ts:139-143` tragan el error de leer el archivo. En `extractores.ts:180` (`lineasDe`) no hay `try`: si un archivo del listado no se puede leer, se cae la corrida del extractor completo.
- **B6. El `rescue` modificador de Ruby, el `"""` de Python dentro de un `except` y el `if err := f(); err != nil { g() }` en una línea** [R]/[L]: falsos negativos de `si_falla`, ya reconocidos en DEC 256 (`docs/DECISIONS.md:1230`).
- **B7. Un endpoint de extractor en una línea en blanco hereda los decoradores de la función siguiente** [R]: `DELETE /everything` (`main.py:13`) quedó envuelto por `get_repo` de `main.py:16`, por `declaracionDesde`, que salta líneas en blanco (`envuelve.ts:536-539`).

---

## 2. Extractores (pregunta 2)

- **Qué son [L]:** programas del proyecto en `.flowbrain/<cerebro>/extractors/<repo-id>/` (`.mjs`/`.js`/`.cjs`/`.py`/`.sh`/`.rb`/`.php`, `extractores.ts:96`). Reciben la ruta del repo e imprimen un JSON con 16 secciones (`:98`).
- **Quién los escribe:** el LLM del usuario siguiendo `/flowbrain-study` (`guia.ts:316-420`). FlowBrain no trae ni elige modelo (`README.es.md:61`).
- **Cómo corren:** código arbitrario con el intérprete del sistema y `cwd` en el repo, 180 s y 256 MB de salida por extractor, en orden alfabético. Aislamiento: ver A5.
- **Validación:** solo que la cita exista (C1), más algo de estructura (`despacho`, `liga`, roles, categorías).
- **Si fallan:** el error queda en `_build/extractors/<repo>.json` y en `coverage.avisos` (`core/src/engine/cobertura.ts:124-126`). Ese extractor no aporta nada, pero el resto del grafo sigue.
- **Si devuelven datos falsos:** entran (C1, reproducido).
- **Si quedan viejos:** solo se detecta una caída fuerte del volumen (M1, reproducido).
- **Determinismo:** pedido en la guía (`guia.ts:343`) pero no comprobado. FlowBrain no ordena todas las secciones ni corre dos veces para comparar.
- **¿El grafo de un lenguaje no soportado depende de que un LLM escriba bien un extractor?** **Sí, enteramente** (sección 0).
- **¿Cómo se entera el usuario de la calidad?** Por `coverage` (cuánto se aceptó o rechazó) y por la «verificación de diez muestras» que la guía le pide al mismo modelo (`guia.ts:568-569`). No hay ninguna señal de calidad independiente: los datos de extractor no se distinguen de los de parser en el grafo ni en el MCP (`origen: "parser"`, C1), y la fidelidad puede dar 100 con datos inventados.

## 3. PHP frente a TS (pregunta 3), en resumen

| Aspecto | Estado |
|---|---|
| Namespaces/`use` | No (A2) |
| DI del contenedor, `app()`, bindings | No (M4) |
| Facades | Solo `Http::`, y `Mail`/`Cache`/`Storage`/`Redis` como efectos |
| Eloquent | Estático sí; instancia, cadena, relaciones y scopes no (M2, M4) |
| Traits | No (M4) |
| Herencia | Sí, por nombre corto, 8 niveles |
| Rutas | Grupos y prefijos sí; resource, invocables y closures no (M3) |
| Middleware | De ruta y de grupo sí; de constructor no (C3) |
| Symfony | `#[Route]`/`@Route` sí, prefijo de clase sí; `security.yaml` no |
| Closures | Sin invocaciones |
| Despacho dinámico por parámetro con interfaz | Sí, mejor que lo esperable |
| `si_falla` por árbol | Sí, con el problema semántico de C2 |

## 4. Lo que sí está bien (para no inflar)

- DEC 256 documenta varias de sus limitaciones con honestidad (`docs/DECISIONS.md:1230`).
- Los errores de extractor sí llegan a `coverage`.
- `quitar`/`si_falla:false` permite corregir.
- El despacho dinámico de PHP está bien resuelto.
- El rollback (`down`) de las migraciones se blanquea antes de aplicar el DDL (`esquema-parser.ts:108-159`).
- El README no oculta que Go/Python/Ruby requieren un modelo.
