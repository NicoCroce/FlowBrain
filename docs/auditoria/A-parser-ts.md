# Auditoría A — ts-parser: interpretación de TS/JS y resolución de llamadas

Alcance: `packages/parsers/src/ts-parser.ts` (leído entero), `alias.ts`, `entradas.ts`, `rutas-archivo.ts`, `accesos-aprendidos.ts`, `url.ts`, `tipos.ts`, `repo.ts` y la orquestación en `indexar.ts`. Solo lectura sobre el repo; todo lo temporal está en `scratchpad/audit-ts/`.

Leyenda de verificación: **[R]** reproducido con un repo sintético; **[L]** verificado leyendo el código; **[S]** sospecha sin verificar.

## Cómo se reprodujo

- Repos sintéticos: `scratchpad/audit-ts/repo` (monorepo api/web/shared), `repo2` (encadenados, Nest, namespaces, error de sintaxis, worker), `repo3` (clientes HTTP del front), `repo4` (envolturas anidadas), `repo5` (paths solo en el tsconfig raíz), `repo6` (CommonJS), `big2000/5000/20000` (rendimiento).
- `scratchpad/audit-ts/run.mts`: llama `tsParser.extract(leerRepo(dir))` y vuelca endpoints, llamadas, tablas, símbolos, `invoca` y `sinResolver`.
- `scratchpad/audit-ts/full.mts`: corre `indexar` + `escribirIndex` + `compileDir` + `recorrido` del core sobre un brain temporal (para ver lo que vería el agente por MCP).
- Salidas en `scratchpad/audit-ts/out*.json`.

## Respuesta corta a la pregunta 1 (modelo de análisis)

[L] Usa el **type checker real**: un único `ts.Program` para todo el repo (`ts-parser.ts:151-226`) y `programa.getTypeChecker()` (`:239`); las llamadas se resuelven con `checker.getSymbolAtLocation` + `getAliasedSymbol` (`:264-275`, `:708`, `:1133`). Pero con tres recortes deliberados que explican casi todos los agujeros de abajo:
1. `noLib: true, types: []` (`:153`, `:161`): no hay `Promise`, `Array`, `Map`, DOM ni tipos de `node_modules`.
2. Resolución de módulos restringida a archivos del repo fuera de `node_modules` (`:188-199`), y `paths` solo de tsconfigs ubicados exactamente en la carpeta del paquete (`:168-186`).
3. Símbolos solo de sentencias de nivel superior: funciones, clases con nombre, `const` con función o con objeto de funciones (`:2477-2517`).

Identidad de símbolo: `archivo` + `Clase.metodo` / `funcion` / `objeto.metodo` (`destinos`, `:810-834`). Dos clases homónimas en carpetas distintas se distinguen bien **[R]** (`repo2`: `Uso.promiseAll -> src/b/users.service.ts#UsersService.find`, no la de `src/a`). Dos clases con el mismo nombre de método también (va por la declaración, no por el nombre).

---

## Hallazgos

### 1. Handlers de Express escritos en línea: el endpoint existe pero su recorrido está vacío — CRÍTICO

- Evidencia: `ts-parser.ts:2698-2738` registra el endpoint en la línea del `router.get(...)`; pero `invocacionesDe` solo se corre sobre símbolos de nivel superior (`:2477-2517`) y sobre el `default` de archivos de ruta (`:2526-2533`). Una sentencia `router.get("/x", (req, res) => …)` no es un símbolo: lo que llama su flecha no queda en `invoca` de nadie. Solo los handlers *con nombre* mueven la evidencia a su declaración (`:2721-2727`).
- Ejemplo mínimo:
  ```ts
  const router = Router();
  router.get("/:id", (req, res) => res.json(ctrl.ver(Number(req.params.id))));
  ```
- Qué produce [R] (`repo`, `full.mts`): `recorrido("GET /{id}")` → `pasos: []` con el aviso *"the method serving some endpoint was not found (another unsupported language or framework?)"*. Lo mismo `GET /api/ping`. El aviso además engaña: Express sí está soportado.
- Por qué importa: es el estilo más común de Express/Fastify/Koa en proyectos reales; los fixtures del repo usan siempre handlers con nombre (`fixtures/repos/*/routes/*.ts`), por eso no salta en los tests.
- Arreglo genérico: tratar cada función literal pasada a un registro de ruta (y en general cualquier función literal de nivel superior que sea argumento) como símbolo sintético (`GET /x` o `handler@L6`) con su rango, y correr `invocacionesDe` sobre ella, igual que ya se hace con `default`. Corregir el texto del aviso para distinguir “handler en línea sin símbolo” de “framework no soportado”.

### 2. Prefijos de montaje y de framework: rutas equivocadas y llamadas del front que no se unen — CRÍTICO

- Evidencia [L]: Express/Fastify solo leen el literal del propio `x.get("/…")` (`:2702-2703`); no existe composición de `app.use("/api/users", router)`, `fastify.register(plugin, { prefix })`, `setGlobalPrefix`, `RouterModule`, `enableVersioning` (grep sin resultados en `packages/*/src` salvo `envuelve.ts`, que usa el prefijo solo para middlewares). Nest: `argTexto` acepta solo un literal en el primer argumento (`:3014-3018`).
- Ejemplos y salida [R]:
  - `app.use("/api/users", usersRouter)` + `router.get("/:id")` → endpoint `GET /{id}` (debería ser `/api/users/{id}`). El front `http.get(API.user(id))` = `/api/users/{param}` queda **pendiente**: *"ningún endpoint conocido coincide con GET /api/users/{param}"* (`endpointsAlcanzables` en `indexar.ts` tolera que el endpoint sea más largo que la llamada, no al revés).
  - Nest `@Controller({ path: "ordenes", version: "1" })` + `@Get(":id")` → `GET /{id}`.
  - Nest `@Controller(BASE)` con `const BASE = "pedidos"` → `POST /` (falso: colisiona con cualquier otro `/`).
  - Nest `@Get(["a","b"])` → `GET /` (ruta inventada).
  - Nest `@All("todo")` → no aparece (`DECORADORES_NEST`, `:103`, no tiene `All`; `METODOS_HTTP`, `:49`, no tiene `all`).
  - `app.setGlobalPrefix("api")` → ignorado.
- Arreglo genérico: (a) evaluar rutas y prefijos con el `evaluar()` que ya existe (constantes, objetos, templates) en vez de exigir literal; (b) para Nest, leer `{ path }`, arreglos (un endpoint por elemento) y `@All`; (c) un grafo de montaje: cada `use(prefijo, X)`/`register(X, { prefix })`/`RouterModule.register` resuelve `X` con el checker a la instancia de router (también por `export default`) y antepone el prefijo transitivamente; prefijo global y versión como prefijo del paquete. Cuando un prefijo no se pueda evaluar, marcar el endpoint con `prefijo: desconocido` en vez de publicar una ruta corta que parece cierta.

### 3. Imports entre paquetes de un monorepo: nunca se resuelven, y en silencio — CRÍTICO

- Evidencia [L]: `ts-parser.ts:194` descarta toda resolución con `isExternalLibraryImport` o que pase por `/node_modules/`, que es exactamente como se resuelve un paquete de workspace (`@acme/shared` → symlink en `node_modules`). `paths` solo se leen de tsconfigs en la carpeta exacta del paquete (`:169-171`), y en un workspace la raíz deja de ser paquete (`repo.ts:47`).
- Ejemplos y salida [R]:
  - `import { helperCompartido } from "@acme/shared"` (paquete del mismo monorepo, `main: src/index.ts`, con y sin symlink en `node_modules`, y con `main: dist/index.js` + `.d.ts`): **ninguna** arista `UsersController.ver -> shared/src/index.ts#helperCompartido`; `importa` no lo lista.
  - `repo5`: `paths` `@app/*` declarado solo en el `tsconfig.json` raíz y el paquete `api/` sin tsconfig propio → `import { UsersService } from "@app/users"` no se resuelve: desaparece la arista `UsersController.ver -> UsersService.buscar` y `importa` queda vacío. Con el tsconfig dentro de `api/` sí funciona.
- Silencio: un import no resuelto no deja ni `sinResolver` ni aviso: el receptor queda sin tipo y `receptorAny` (`:839-845`) solo marca anotaciones explícitas `any`.
- Arreglo genérico: mapa `nombre de paquete → entrada en el repo` a partir de los `package.json` del workspace (`exports`/`types`/`main`, y si apuntan a `dist/` volver a la fuente por `rootDir/outDir` del tsconfig o `src/index.*`); aceptar una resolución cuyo `realpath` cae dentro del repo y fuera de `node_modules` aunque TS la marque externa. Para `paths`, buscar el tsconfig más cercano subiendo desde el paquete hasta la raíz (como hace `tsc`), seguir `extends` y `references`. Y reportar cada import relativo/alias que no resuelve como `sinResolver` con motivo.

### 4. `noLib`: lo que pasa por `await`, `Promise`, arreglos o `.then` se pierde — ALTO

- Evidencia [L]: `ts-parser.ts:153` (`noLib: true`). Sin `lib`, `Promise<T>` y `T[]` no tienen miembros: `await x` y `arr.map(u => …)` dan `any`. El propio código lo admite en `:837` (“sin lib, todo eso es desconocido”).
- Ejemplo y salida [R] (`repo2/src/misc/usa.ts`):
  ```ts
  const u = await this.repo.buscar(); return u.guardar();          // u.guardar perdido
  (await this.repo.todos()).map((u) => u.auditar());               // u.auditar perdido
  const [u] = await Promise.all([this.repo.buscar(), …]); u.guardar(); // perdido
  this.repo.buscar().then((u) => u.auditar());                     // perdido
  ```
  Solo queda `-> Repo.buscar`/`Repo.todos`; las escrituras a `User`/`Audit` de `guardar`/`auditar` no aparecen en el recorrido y no hay `sinResolver`.
- Arreglo genérico: cargar las `lib.*.d.ts` que trae el paquete `typescript` fijado en el `package.json` (son deterministas por versión; `lib: ["es2022", "dom"]`), manteniendo `types: []` para no depender de `node_modules`. Costo: parsear la lib una vez. Si se quiere mantener `noLib`, al menos marcar en `sinResolver` las llamadas sobre receptores de tipo error/`any` inferido (hoy solo se marcan los `any` explícitos).

### 5. Override en clase base concreta: se va al método de la base (tabla equivocada) — ALTO

- Evidencia [L]: `destinos` (`:825-832`) solo abre implementaciones si el miembro es abstracto o de interfaz; un método concreto redefinido en una subclase se atribuye siempre a la clase del tipo declarado.
- Ejemplo y salida [R]:
  ```ts
  class BaseRepository<T> { guardar(x) { return prisma.user.create(…) } }
  class OrdersRepository extends BaseRepository<…> { guardar(x) { return prisma.order.create(…) } }
  class OrdersService { constructor(private generico: BaseRepository<any>) {}
    guardarVirtual() { return this.generico.guardar({ id: 1 }) } }
  ```
  `recorrido("OrdersService.guardarVirtual")` → `BaseRepository.guardar [escribe_en tabla-user]`. Falso positivo (User) y faltante (Order), sin aviso.
- Relacionado [R]: el patrón `BaseRepository<T>` con delegado genérico (`this.delegate.findMany()`) pierde la tabla; en este caso sí queda en `sinResolver` porque el delegado está anotado `any`.
- Arreglo genérico: al llamar un método concreto, sumar como candidatas las subclases del repo que lo redefinen (ya existe `implementan` para herencia, `:710-724`); si hay más de una, tratarlo como despacho (decisión 244) y no como una sola arista cierta.

### 6. Interfaz inyectada en un campo (`this.x`): abanico a todas las implementaciones, sin aviso — ALTO

- Evidencia [L]: `despachar` (`:1070-1097`) solo marca `despacho` si el receptor es un parámetro de la función o una variable local; `this.pasarela` (inyección por constructor, el caso más común en Nest/Inversify) no es ninguno → `agregar` normal → `destinos` devuelve todas las implementaciones (`:829-830`).
- Ejemplo y salida [R]: `PagosService.pagar` con `constructor(private readonly pasarela: Pasarela)` y dos clases `implements Pasarela` → recorrido `MPPasarela.cobrar` + `StripePasarela.cobrar [escribe_en tabla-payment]`, ambos como pasos ciertos, sin aviso de despacho. La decisión 244 arregló esto para parámetros, no para campos.
- También [R]: una clase que cumple la interfaz estructuralmente sin `implements` (`DuckPasarela`) no aparece. [R] `{ provide: TOKEN, useFactory: () => new EmailNotificador() }` + `@Inject(TOKEN) notif: Notificador` → la llamada queda en la firma de la interfaz (bien marcada en `sinResolver` como huérfana, pero sin destino); solo `useClass/useExisting` (`:748`) y `bind().to()` (`:751-754`) ligan.
- Arreglo genérico: aplicar `despacho` también a receptores `this.campo` cuyo tipo es abstracto con ≥2 candidatas, con `por: "this.campo"`, y ligar por los providers del módulo (incluyendo `useFactory` leyendo su `return`/`new`). Para implementaciones estructurales, opcionalmente `checker.isTypeAssignableTo(clase, interfaz)` sobre las clases del repo.

### 7. CommonJS: Express, axios y `exports.x` no se ven — ALTO

- Evidencia [L]: `moduloDe` (`:278-286`) solo reconoce `ImportDeclaration`; `require("express")`/`require("axios")` no cuentan → `frameworkDeInstancia` y `clienteDe` devuelven `null`. `importa` solo mira `import/export … from` (`:2518-2521`). Símbolos solo de declaraciones (`:2477-2517`): `exports.x = function…` y `module.exports.x = …` no son símbolos.
- Salida [R] (`repo/api/src/legacy`, `repo6`): `const app = express()` con `require` → `app.get("/legacy/items", …)` **no** es endpoint; `axios.get("/externo/v1/cosas")` con `require` **no** es llamada; `exports.otra = function` sin símbolo y `svc.otra()` sin arista; `importa` vacío en archivos con `require`. Sí funciona: `require("./svc")` + `module.exports = { listar, crear }` con funciones declaradas (`a -> svc.js#listar`, `#crear`).
- Arreglo genérico: en `moduloDe`, aceptar `VariableDeclaration` cuyo inicializador es `require("m")` (o `require("m").x`); sumar `require` literal a `importa`; registrar como símbolos las asignaciones de nivel superior `exports.x =`/`module.exports.x =`/`module.exports = function`.

### 8. Registro de rutas que no es `instancia.metodo("/literal")` — ALTO

- Evidencia [L]: `ruta` (`:2698-2705`) exige receptor identificador con inicializador `express()`/`Router()`/`fastify()` y primer argumento literal.
- Salida [R]:
  - `router.post(RUTAS.crear, …)` (constante importada) → no hay endpoint.
  - `router.route("/:id/orders").get(…)` → no hay endpoint.
  - `export function registrar(r: Router) { r.get("/health", …) }` → no hay endpoint (parámetro, sin inicializador).
  - Plugin de Fastify `export default async function (app: FastifyInstance) { app.get("/fast/items", …) }` → no hay endpoint. Es la forma canónica de Fastify.
- Ningún aviso en ninguno de los cuatro.
- Arreglo genérico: reconocer el framework también por el **tipo anotado** del receptor (`Router`, `Express`, `FastifyInstance`, importados del módulo), como ya se hace con `HttpClient` de Angular (`:324`); seguir `.route(p).get()`; evaluar la ruta con `evaluar()`.

### 9. Frameworks de servidor y de cliente sin soporte — ALTO (por alcance)

- [L] No hay código para Koa/`@koa/router`, Hono, Hapi, tRPC (servidor y cliente), Remix `loader`/`action`, Next.js server actions (`"use server"`), resolvers GraphQL (Nest `@Resolver/@Query/@Mutation`, Apollo) ni clientes GraphQL (grep en `ts-parser.ts`/`rutas-archivo.ts`: sin coincidencias; solo aparecen en la lista de librerías de `efectos.ts:128-137`). Next `pages/api`, `app/**/route.ts`, Nuxt server, SvelteKit `+server` y Expo `+api` sí están (`:2585-2615`, `rutas-archivo.ts`).
- Front [R] (`repo3`):
  - Envoltura en clase con base en una propiedad (`class Api { get(path) { return fetch(this.base + path) } }` y `api.get("/usuarios")`) → solo dos llamadas en la envoltura con `ruta: null` (`${this.base}${path}`); las llamadas reales del front **desaparecen**. Causa: `parametroDe` solo reconoce la URL si es *exactamente* un parámetro (`:2362-2371`).
  - Envoltura con el método como parámetro: `request("DELETE", \`/api/usuarios/${id}\`)` → registrada como **GET** (el método se toma del `fetch` interno, cuyo `method` no es literal → default `GET`, `:2131`, `:2408`). Dato falso, no solo faltante.
  - `useSWR("/api/usuarios", fetcher)` → nada (la URL es la clave, el fetcher no se invoca en el código).
  - RTK Query (`createApi` + `fetchBaseQuery({ baseUrl })` + `query: (id) => \`usuarios/${id}\``) → nada.
  - Enum (`Rutas.Orders = "/api/…"`) y `static readonly PING = "/api/ping"` → `ruta: null` (`evaluar` solo sigue `PropertyAssignment`, `:526-527`).
- Funciona bien [R]: constante objeto importada `API.users`, helper `API.user(id)` → `/api/users/{param}`, `import.meta.env` como base dinámica, `axios.create({ baseURL })`.
- Arreglo genérico: (a) en una envoltura, buscar el parámetro dentro de la expresión de URL (binaria/template) y registrar el resto como base; (b) si el `method` del fetch interno es un parámetro, ligar al argumento del llamador; si no se sabe, `metodo: null` en vez de `GET`; (c) `evaluar` sobre `EnumMember` y `static readonly` con inicializador; (d) adaptadores declarativos para SWR/React Query (`queryFn`/clave), RTK Query, tRPC y GraphQL (operación como contrato).

### 10. Accesos a tablas: solo Prisma y Kysely; SQL crudo y los demás ORMs, nada — ALTO

- [L] Accesos de lectura/escritura en el parser: Prisma `x.<modelo>.<op>()` (`:2783-2793`), Kysely solo si está en algún `package.json` (`:553-555`, `:2796-2810`) y su etiqueta `sql\`…\`` importada de `kysely` (`:2813-2836`). TypeORM (`repo.find/save`, `getRepository`, `QueryBuilder`), Sequelize, Mongoose, Drizzle (`db.select().from(t)`), Knex (`knex("t")`), MikroORM y `pg/mysql2` (`pool.query("SELECT …")`) no generan accesos: `esquema-orm.ts` solo extrae **modelos/columnas**, no usos. `accesos-aprendidos.ts` solo replica receptores que ya aparecen ≥2 veces en accesos existentes (`:83-87`), así que no arranca sin una semilla.
- [R] `exports.listar = () => db.query("SELECT * FROM items")` → ninguna tabla. Existe `tablasDeSql` (`:64-88`), pero solo se aplica a la etiqueta `sql` de Kysely.
- Prisma [L]: faltan `createManyAndReturn`, `updateManyAndReturn`, `findRaw`, `aggregateRaw` en los conjuntos de operaciones (`:50`, `:102`) → esas llamadas se descartan; `$queryRaw/$executeRaw` no pasan por `tablasDeSql`. Sin columnas en ningún caso (el parser nunca llena `columnas`).
- Lectura/escritura: correcta donde hay detección (Prisma, Kysely, SQL).
- Arreglo genérico: aplicar `tablasDeSql` a todo literal/template que se pase a `.query/.execute/.raw/$queryRaw/$executeRaw/sequelize.query`; adaptadores por ORM con el checker (tipo `Repository<Entidad>`/`Model<…>`/`PgTable` del repo → tabla de la entidad; op → verbo); columnas desde `select/where/data` literales.

### 11. Funciones como valor: `.bind`, variable local, desestructurado de `this`, objetos de fábrica — MEDIO

- Evidencia [L]: `comoValor` (`:847-858`) y `esFuncion` (`:1025-1029`).
- Salida [R] (`repo/api/src/users/callbacks.ts`):
  - `ids.map(this.procesar)` → bien. `{ a: this.procesar, b: this.borrar }[tipo]()` → bien (ambos). `setTimeout(() => this.borrar(id))` → bien.
  - `ids.forEach(this.borrar.bind(this))` → **perdido** (`this.borrar` cuelga de `.bind`, que sin lib no tiene declaración).
  - `const fn = this.procesar; fn(id)` → **perdido**.
  - `const { procesar } = this; procesar(id)` → **perdido**.
  - `const svc = crearServicio(); svc.listar()` con `crearServicio` que devuelve `{ listar() {…} }` → solo `-> crearServicio`; el método del objeto devuelto no es símbolo (`destinos` exige objeto de nivel superior, `:816-820`). El mecanismo de hooks (`exposicionDeHook`) resuelve exactamente esto pero solo para funciones `use*`.
- Arreglo genérico: desenvolver `.bind/.call/.apply`; seguir variables locales cuyo inicializador es una referencia a función; desestructurado de `this`; generalizar `exposicionDeHook` a cualquier fábrica del repo que devuelva un objeto literal de funciones.

### 12. Consumidores de colas, workers y websockets no son puntos de entrada — MEDIO

- Evidencia [L]: los decoradores `@OnEvent/@Process/@EventPattern/@MessagePattern/@SqsMessageHandler…` (`:1604`) y `on/subscribe/process…` (`:1603`) solo crean aristas cuando hay una publicación con la misma clave **en el mismo repo** (`:2848-2855`). Un consumidor de un mensaje que publica otro servicio queda sin entrada: nadie llega a él en `recorrido`/`trazabilidad`. Cron y gRPC sí son entradas (`:1725-1803`, `:2865-2884`).
- [R] `new Worker("auditoria", procesar)` (BullMQ) → `procesar` no es entrada, no hay evento ni CRON; la escritura a `Audit` queda colgada del archivo sin camino.
- [L] `@WebSocketGateway`/`@SubscribeMessage`, `io.on("connection")`, `new Worker` de BullMQ y `worker_threads` no tienen tratamiento.
- Arreglo genérico: emitir un endpoint `EVENTO`/`COLA`/`WS` por cada consumidor reconocido (clave como ruta), igual que CRON/GRPC; sumar constructores (`new Worker(q, fn)`, `new Consumer`) y gateways.

### 13. Errores silenciosos: sintaxis rota, archivos ilegibles, tsconfig inválido, imports sin resolver — MEDIO

- [R] Un archivo con error de sintaxis (`export function roto( { return prisma.audit.findMany(); }`) se indexa a medias sin aviso: el acceso de la línea 6 desaparece, los de las líneas 3 y 9 quedan. El parser nunca llama a `getSyntacticDiagnostics`/`getPreEmitDiagnostics` (grep: sin coincidencias).
- [L] Archivo que no se puede leer: `host.getSourceFile` devuelve `undefined` y el programa sigue (`:201-209`), sin registro. tsconfig con error: `continue` silencioso (`:177`, `alias.ts:30`). Imports que no resuelven: sin rastro (ver hallazgo 3).
- [L] `try/catch` que tragan: `:270` (alias sin resolver, razonable), `:575-579` (package.json ilegible → “no es librería”), `accesos-aprendidos.ts:52-56`, varios en `indexar.ts` (páginas ilegibles “las reporta compile”).
- Arreglo genérico: por archivo, contar diagnósticos sintácticos e imports no resueltos y publicarlos en `fidelidad`/avisos del índice (`archivo: N errores de sintaxis, M imports sin resolver`).

### 14. Código que no está en una sentencia de nivel superior con nombre — MEDIO

- [R] `export namespace Utiles { export function hacer() {…} }` → sin símbolo; `export default class { correr() {…} }` (fuera de archivos de ruta) → sin símbolo; sus llamadas no existen en el grafo.
- [L] Tampoco: `const X = class {…}`, clases anidadas, métodos de Vue Options API (`export default { methods: { … } }`) — en `.vue` se atribuyen al componente entero (`:2544-2554`), en `.js/.ts` se pierden. Código suelto de nivel superior (bootstrap, registros) no tiene dueño.
- Arreglo genérico: recorrer `ModuleDeclaration` con nombre calificado (`Utiles.hacer`), nombrar el default anónimo por el archivo (como ya se hace con SFC, `nombreSfc`), y un símbolo sintético `<archivo>:modulo` para el código suelto.

### 15. Escala: un solo `Program` en memoria — MEDIO (medido + sospecha)

- [L] Cada archivo se parsea una vez (un `Program`), luego hay ~10 recorridos completos de AST: implementaciones (`:711`), ligaduras (`:744`, `:763`), manejadores (`:1006`), proveedores (`:1359`), hooks (`:2451`), 3 vueltas de envolturas (`:2396-2417`, cada una llama `formaSaliente` → checker en cada `CallExpression`), y el recorrido final (`:2465`). Todo lineal; no encontré O(n²) sobre archivos. Cuadráticos locales menores: `pantallas` busca el uso de una variable de rutas recorriendo el archivo entero por cada objeto de ruta (`:2041-2046`); `dueño()` recorre todos los símbolos por cada JSX (`:654-658`).
- [R] Medido en sintéticos (archivos de ~55 líneas, solo el parser TS): 2.000 archivos 2,4 s / 560 MB RSS; 5.000 → 5,6 s / 957 MB; 20.000 (78 MB de fuente) → 24 s / **2,67 GB RSS**. Límite de heap de Node en esta máquina: 4,4 GB.
- [S] Un repo real de 20.000 archivos de tamaño típico (100–200 MB de fuente) probablemente supere el heap y aborte todo el índice (no hay modo por lotes ni degradación). Además `indexar` vuelve a leer los archivos como texto en otras pasadas (efectos, envolturas, accesos aprendidos).
- Arreglo genérico: medir RSS en un repo grande real; si se confirma, partir el `Program` por paquete (las referencias entre paquetes ya se tratan aparte) o liberar el `Program` antes de las pasadas de texto; avisar con un error claro en vez de OOM.

### 16. Topes y descartes escondidos — BAJO (pero contra la regla de “visibilidad completa”)

- [R] Envolturas HTTP anidadas: 3 vueltas (`:2396`); con los archivos en orden alfabético inverso a la cadena, una llamada a través de 5 envolturas (`n5("/profundo")`) desaparece mientras que una a través de 2 (`n2("/medio")`) se ve. El resultado depende del orden de los nombres de archivo.
- [L] Profundidades fijas sin aviso: `declaracion` 3 (`:290`), `clienteDe` 4 (`:327`), `tipoDeRetorno` 4 (`:420`), `evaluar` 4 (`:526-537`), herencia `cadenaDe` 8 (`:918`), `clasesDe` 3 (`:932`), `seguir` 3 (`:1100`), `objetoDe`/`exposicionDeValor` 4 (`:1296`, `:1422`), fragmentos SQL 3 (`:2822`), rutas relativas 4 vueltas (`:2941`); campos de una forma cortados a 60 (`:2270`); tests > 1 MB ignorados (`indexar.ts:226`).
- [L] `repo.ts:7` ignora carpetas llamadas `bin`, `out`, `var`, `tmp`, `build`, `target`, `obj`, `vendor`… **en cualquier nivel** (no solo en la raíz), y `repo.ts:26` salta archivos con espacio, `#` o `:` en el nombre. Todo sin aviso.
- Arreglo genérico: que cada tope que corta deje una marca (`truncado`/`sinResolver` con motivo); envolturas hasta punto fijo (iterar mientras haya nuevas, con un límite alto y aviso); `IGNORAR` anclado a la raíz del paquete o a lo que diga `.gitignore`, y listar lo saltado en el informe del índice.

### 17. Evidencia y determinismo — BAJO (está bien, con matices)

- [R] Dos corridas sobre el mismo repo dan salida idéntica byte a byte (sin `ms`). Orden total en `ordenar` (`:3053-3062`) y en `invoca` (`:2964`).
- [L] Líneas: `getStart()` sin trivia (`:241`), métodos en la línea del nombre y no del decorador (`:2488`), SFC conservando saltos (`:114-127`), handler con nombre llevado a su declaración con `declarado` apuntando al registro (`:2735`). Correcto.
- Matiz [R]: endpoints con handler en línea apuntan a la línea del `router.get`, que no pertenece a ningún símbolo (ver hallazgo 1). Las constantes `require` de nivel superior (`express@1`, `axios@2`) aparecen como símbolos “constante”: ruido menor.

---

## Lo que está sólido

- Resolución con el type checker, no por nombre: clases homónimas en carpetas distintas y métodos homónimos se distinguen bien [R].
- Barrels (`export * from`) y alias de `paths` cuando el tsconfig está en la carpeta del paquete [R].
- Imports relativos ESM y `require` relativo de funciones declaradas en JS [R].
- Callbacks por referencia (`.map(this.x)`), funciones guardadas en un objeto, `setTimeout` con flecha [R].
- Despacho por parámetro (ejecutores genéricos, decisión 244) y bus de comandos `@CommandHandler` [L, cubierto por `despacho.test.ts`].
- `implements`/clases abstractas con varias implementaciones, `useClass`/`bind().to()` [R/L].
- URLs del front con constantes en objetos, helpers que arman la ruta, `import.meta.env`/`process.env` como base, `axios.create({ baseURL })` [R].
- Prisma dentro de `$transaction(tx => tx.x.op())` (es sintáctico) [L]; lectura vs. escritura correcta donde hay detección [R].
- Cron de Nest, node-cron, node-schedule, agenda y gRPC como entradas [L].
- Determinismo y líneas de evidencia [R].
- Rendimiento lineal; sin O(n²) sobre archivos [R].
