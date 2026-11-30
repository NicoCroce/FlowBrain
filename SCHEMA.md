# SCHEMA — FlowBrain v0.1

Contrato del grafo. El compilador lo hace cumplir y el motor responde según él. Si algo no está acá, es inválido.

## 1. Identificadores

**IDs de página** (nodos escritos por humanos): slug `^[a-z]+-[a-z0-9]+(-[a-z0-9]+)*$`. El prefijo es el tipo: `svc-`, `repo-`, `lib-`, `db-`, `queue-`, `ext-`, `tabla-`, `feat-`, `team-`, `decision-`. El nombre del archivo es `<id>.md` y el `tipo` del frontmatter tiene que coincidir con el prefijo.

**IDs generados** (nodos que salen de los JSON de los parsers): `<id-padre>:<sufijo>`.

| Tipo | Forma | Ejemplo |
|---|---|---|
| `contrato` | `<svc-id>:contrato` | `svc-bff:contrato` |
| `endpoint` | `<svc-id>:<MÉTODO>:<ruta>` | `svc-bff:POST:/checkout` |
| `archivo` | `<repo-id>:<ruta/relativa>` | `repo-tienda:apps/bff/src/main.ts` |
| `pantalla` | `<svc-id>:pantalla:<ruta>` | `svc-web:pantalla:/perfil/{id}` |
| `componente` | `<svc-id o repo-id>:componente:<Nombre>` | `svc-ui:componente:Boton` |

Las rutas de endpoint se normalizan a `/segmento/{param}`: `:id`, `[id]` y `{id}` se escriben `{id}`, sin barra final, y el método va en mayúsculas.

Además de los métodos HTTP, un endpoint puede ser una **entrada que no es HTTP** (decisión 197): `CRON` (una tarea programada: `svc-x:CRON:/limpiar-pedidos`) o `GRPC` (un rpc: `svc-x:GRPC:/pedidos.v1.Pedidos/Crear`, la ruta que usa HTTP/2). Se escriben igual en `endpoint` de una relación y en las consultas (`"CRON /limpiar-pedidos"`).

Un ID duplicado hace fallar la compilación.

## 2. Tipos de nodo

| Tipo | Carpeta | Se escribe en | Campos propios (`atributos`) |
|---|---|---|---|
| `repo` | `technology/` | página | — |
| `svc` | `technology/` | página | `puntos_de_entrada` |
| `lib` | `technology/` | página | — |
| `db` | `technology/` | página | — |
| `queue` | `technology/` | página | — |
| `ext` | `technology/` | página, o generado por `compile` desde los `externos` de la extracción | `efecto` (`categoria`, `dependencia`, `host`, `env`, `clasificado`, `usos`) |
| `tabla` | `technology/` | página | — |
| `feat` | `product/` | página | — |
| `team` | `product/` | página | — |
| `decision` | `product/` | página | — |
| `contrato` | — | `_build/contracts/<svc-id>.json` | `svc`, `fuente` |
| `endpoint` | — | `_build/contracts/<svc-id>.json` | `metodo`, `ruta`, `request`, `response`, `evidencia` (y `horario` en `CRON`, `proto` en `GRPC`, `envuelve` si tiene envoltura) |
| `archivo` | — | `_build/files/<repo-id>.json` | `repo`, `ruta`, `lenguaje` |
| `pantalla` | — | `_build/files/<repo-id>.json` | `ruta`, `componentes`, `evidencia`, `envuelta`, `sale`, `desdeEnvolturas` |
| `componente` | — | `_build/files/<repo-id>.json` | `paquete`, `archivo`, `evidencia` |

**Externos generados.** Un `ext` sin página lo crea `compile` por cada sistema externo que detectó el índice (SDK, librería que ejecuta algo, API de terceros): id `ext-<proveedor>` (`ext-smtp-nodemailer`, `ext-aws-s3`, `ext-<etiqueta del host>`, `ext-<variable>` para una URL que sale entera de una variable de un proveedor), nombre «SMTP · nodemailer», `origen: parser`, `pagina: null` y el atributo `efecto`: `categoria` (`mail`, `almacenamiento`, `pagos`, `mensajeria`, `cache`, `ia`, `http_externo`, o `libreria` si no se reconoce), `dependencia` (paquete del manifiesto, o `http`), `host`, `env` (nombres de las variables que lo configuran, nunca valores), `clasificado` (`false`: dependencia de terceros sin clasificar, un hueco) y `usos` (cada llamada: `evidencia` y `llamada`). Cada servicio que lo usa lo `llama_a`, y las relaciones finas suman endpoint → ext y funcionalidad → ext. Una página `ext-` escrita a mano que coincide por id, nombre o alias con el paquete, el proveedor o el host lo reemplaza: el índice resuelve las llamadas a ella y `compile` le suma el atributo `efecto`.

**Tipos propios.** Una página puede declarar un `tipo` que no está en la tabla (`job`, `worker`, `bucket`, `webhook`): una palabra en minúsculas (`[a-z][a-z0-9_-]*`) que no sea un tipo generado (`contrato`, `endpoint`, `archivo`, `pantalla`, `componente`, `metodo`). Va en `technology/` o en `product/`, admite los verbos de datos y de dependencia (`lee_de`, `escribe_en`, `llama_a`, `publica_en`, `consume_de`, `depende_de`, `usa`, `vive_en`), sale al final del índice y en el mapa 3D con un color propio, y entra en el impacto en las dos direcciones como cualquier otro nodo.

`svc` incluye todo proceso que se despliega: APIs, workers, crons y también frontends (SPA, app mobile). Un mismo repo puede tener varios `svc`, por ejemplo un monorepo o el mismo código desplegado con distintos roles.

## 3. Verbos

Toda arista va de `desde` a `hasta`.

| Verbo | desde | hasta | Dónde se escribe | Lleva datos |
|---|---|---|---|---|
| `llama_a` | svc, lib, ext; endpoint, pantalla, feat | svc, ext | `relaciones` (endpoint y pantalla: lo genera el compilador) | sí |
| `publica_en` | svc; endpoint, feat | queue | `relaciones` (endpoint: lo genera el compilador) | sí |
| `consume_de` | svc; endpoint, feat | queue | `relaciones` (endpoint: lo genera el compilador) | sí |
| `lee_de` | svc; endpoint, feat | db, tabla | `relaciones` (endpoint: lo genera el compilador) | sí |
| `escribe_en` | svc; endpoint, feat | db, tabla | `relaciones` (endpoint: lo genera el compilador) | sí |
| `depende_de` | repo, svc, lib → repo, svc, lib, db, queue, ext · feat → feat · tabla → tabla (clave foránea, la genera el compilador) | | `relaciones` | no |
| `implementa` | svc, lib, repo; pantalla, endpoint | feat | `relaciones` (pantalla y endpoint: lo genera el compilador) | no |
| `decidido_por` | cualquiera salvo generados | decision | `relaciones` | no |
| `vive_en` | svc, lib → repo · tabla → db | | campo `vive_en` | no |
| `pertenece_a` | repo, svc, lib, db, queue, ext, feat, tabla | team | campo `pertenece_a` | no |
| `expone` | svc | contrato | solo el compilador | no |
| `contiene` | repo → archivo · svc → endpoint · svc, repo → pantalla | | solo el compilador | no |
| `navega_a` | pantalla | pantalla | solo el compilador | no |
| `usa` | pantalla, svc, repo, lib, componente | componente | solo el compilador | no |

Reglas:
- `vive_en` y `pertenece_a` se escriben solo como campos de primer nivel, nunca dentro de `relaciones`.
- `expone`, `contiene` y `navega_a` los genera el compilador a partir de los JSON. Si aparecen en una página, la compilación falla.
- Se permite `desde == hasta`: un servicio que se llama a sí mismo por HTTP.
- **Relaciones finas.** Además de las aristas entre servicios, `compile` genera las de endpoints, pantallas y funcionalidades a partir de la extracción (`_build/extraction`) y de los recorridos del código. Cada una cita la línea del acceso o de la llamada y hereda su origen y su `dato` (una llamada `inferido` da una relación `inferido`):
  - endpoint → tabla (`lee_de`/`escribe_en`) y endpoint → servicio o externo (`llama_a`, con `endpoint` si se conoce): lo que toca el método que lo atiende y todo lo que llama dentro de su servicio, sin cruzar HTTP.
  - pantalla → servicio o externo (`llama_a`, con `endpoint`): las llamadas en el árbol de sus componentes.
  - endpoint → funcionalidad (`implementa`): el handler está en el `codigo` de la funcionalidad.
  - funcionalidad → tabla, servicio o externo: accesos y llamadas dentro de su `codigo` (sin archivos de test).
  - funcionalidad → funcionalidad (`depende_de`): llama a un endpoint que implementa la otra.
  - endpoint → cola y funcionalidad → cola (`publica_en`/`consume_de`): los mensajes de su recorrido o de su `codigo`, cuando la cola tiene página.

  Una funcionalidad también puede declararlas a mano en `relaciones`; si coinciden, gana la curada. Sin extracción no se genera ninguna. Como en todo `llama_a`, el destino es el servicio y el endpoint va en el campo `endpoint`.
- **`depende_de` en consultas es un superverbo:** `recorrer_grafo` con `verbos: [depende_de]` incluye también `llama_a`, `publica_en`, `consume_de`, `lee_de` y `escribe_en`. La arista explícita `depende_de` queda para dependencias que no son llamadas, como librerías o infraestructura.

## 4. Estados, orígenes y confianza

**Estados:** `vigente` (por defecto), `dudoso` (lo asigna `flowbrain verify` cuando falta la evidencia) y `deprecado` (lo marca un humano).

**Orígenes y su confianza:**

| origen | confianza | Evidencia |
|---|---|---|
| `curado` | 1.0 | opcional |
| `parser` | 0.9 | obligatoria |
| `inferido` | 0.5 | obligatoria |

La confianza se deriva del origen y no se escribe a mano.

**Aristas duplicadas:** se considera la misma arista cuando coinciden `(desde, verbo, hasta, endpoint)`. Se conserva la de mayor confianza. Si esa no tiene evidencia y otra sí, se toma la evidencia de la otra.

## 5. Evidencia

Formato: `<repo-id>:<ruta/relativa>[#L<n>[-L<m>]]`, con la expresión regular `^repo-[a-z0-9-]+:[^\s#:]+(#L\d+(-L\d+)?)?$`.

- El `repo-id` tiene que existir como nodo.
- No se aceptan rutas absolutas, `..`, `./` ni barras iniciales.
- El compilador solo valida el formato. Que el archivo exista lo comprueba `flowbrain verify`.

## 6. Frontmatter de página

```yaml
id: svc-payments                  # obligatorio, igual al nombre del archivo
tipo: svc                         # obligatorio, igual al prefijo del id
nombre: Servicio de pagos         # obligatorio
resumen: Cobra pedidos y registra pagos.   # obligatorio, una línea, ≤ 140 caracteres
aliases: [payments, pagos]        # opcional
estado: vigente                   # opcional, por defecto vigente
origen: curado                    # opcional, por defecto curado
actualizado: 2026-11-15           # opcional, YYYY-MM-DD
verificado: 2026-11-15            # opcional, YYYY-MM-DD
tecnologia: [typescript, express] # opcional
vive_en: [repo-tienda]            # opcional
pertenece_a: [team-plataforma]    # opcional
puntos_de_entrada:                # solo para svc; rutas relativas al único repo de vive_en
  arranque: apps/payments/src/main.ts
codigo:                           # para feat y lib: carpetas (o archivos) que la componen, en uno o varios repos
  - repo-tienda:apps/web/src/features/checkout
especificaciones:                 # solo para feat: requisitos de negocio y de producto, en llano
  - id: tarjeta-vencida           # obligatorio, único en la funcionalidad (minúsculas, números y guiones)
    texto: No se puede pagar con una tarjeta vencida.   # obligatorio, hasta 400 caracteres
    tipo: negocio                 # obligatorio: negocio | producto
    archivos:                     # opcional: dónde se cumple, repo:ruta con #Ln opcional
      - repo-tienda:apps/bff/src/pagos/validar.ts#L18
    tests:                        # opcional: repo:ruta::nombre del caso, o repo:ruta (el archivo entero)
      - repo-tienda:apps/bff/test/validar.test.ts::rechaza una tarjeta vencida
    estado: propuesta             # opcional: propuesta (por defecto) | confirmada
relaciones:                       # opcional
  - verbo: llama_a                # obligatorio
    destino: svc-auth             # obligatorio, id existente, nunca null
    endpoint: "POST /tokens"      # opcional, solo con llama_a hacia un svc con contrato; tiene que existir
    dato: CargoPasarela           # opcional, nombre del tipo que viaja cuando no hay endpoint
    evidencia: "repo-x:src/clients/auth.ts#L12"
    origen: parser                # opcional, por defecto curado
    estado: vigente               # opcional
```

Un campo desconocido, un enum fuera de rango, un destino inexistente o un verbo que no admite ese par de tipos hacen fallar la compilación. El error indica archivo y línea.

Si una página tiene `puntos_de_entrada`, su `vive_en` tiene que tener exactamente un repo.

**`codigo` en una `lib`:** las carpetas o archivos que son de la librería (código compartido, núcleo, sistema de diseño). No genera `implementa`. `compile` genera `depende_de` desde cada funcionalidad (u otra librería) que tenga un archivo que importa o llama a uno de la librería, con ese archivo como evidencia; así `impacto` sobre la librería alcanza a las funcionalidades que la usan. Queda en el atributo `codigo` del nodo.

**`codigo` (en `feat`):** cada entrada es `<repo-id>:<ruta>`, sin línea, con el repo existente. El compilador genera `implementa` (origen `parser`, evidencia = la entrada) desde cada servicio de ese repo hacia la funcionalidad. En un monorepo, solo desde los servicios cuya raíz (la carpeta común de sus `puntos_de_entrada`) contiene la ruta o está dentro de ella; si ninguno, desde todos los del repo; si el repo no tiene servicios, desde el repo. También genera `implementa` desde cada `pantalla` hacia la funcionalidad cuyo `codigo` contiene el archivo de su componente (evidencia = ese archivo).

Los destinos sin resolver nunca llegan a una página compilada. Van como prosa en la sección `## Preguntas abiertas`.

**Cuerpo de la página:** prosa libre en Markdown, compatible con Obsidian (`[[id]]`). El compilador escribe la sección de backlinks entre `<!-- brain:backlinks:inicio -->` y `<!-- brain:backlinks:fin -->`, y no toca nada fuera de esos marcadores.

## 7. JSON generado por los parsers

**`_build/contracts/<svc-id>.json`**

```json
{
  "endpoints": [
    { "evidencia": "repo-x:src/routes/a.ts#L3", "metodo": "POST", "request": "TipoReq", "response": "TipoRes", "ruta": "/a" }
  ],
  "eventos": [
    { "cola": "queue-x", "direccion": "publica", "evidencia": "repo-x:src/b.ts#L9", "nombre": "pago.aprobado", "payload": "TipoEvt" }
  ],
  "fuente": "ts-parser",
  "svc": "svc-x",
  "tipos": { "TipoReq": { "campo": "string" } }
}
```

`eventos` lista lo que el servicio publica y consume, uno por (nombre, dirección) con la primera evidencia. `nombre` es la clave del mensaje (el literal o el valor de la constante; si la clave no es un texto, su nombre en el código). `cola` es la página `queue` con ese nombre o alias, o `null` si no hay ninguna: el evento se registra igual. `payload` hoy es siempre `null`. Se cuentan los mensajes de forma inequívoca (`emit`, `publish`, `enqueue`, `produce`, `dispatch` con clave de texto; decoradores de suscripción) y, de los dudosos (`send`, `add`, `on`…), solo los que se publican y se consumen con la misma clave dentro del repo. Un servicio sin endpoints pero con eventos también tiene contrato. Hoy los detecta el ts-parser.

Un endpoint puede traer `query`: el tipo de sus parámetros de query (un DTO, o la forma `<Clase.metodo>:query` si se declaran de a uno). Ausente si no se determinó.

**Envoltura (`envuelve`, decisión 257).** Un endpoint HTTP puede traer `envuelve`: lo que corre antes o alrededor de su handler (middleware, guardas, interceptores, pipes de validación, filtros, decoradores, un envoltorio del handler), en el orden en que corre: primero lo `global` (registrado en la aplicación), después lo de `grupo` (un router, un grupo de rutas, un procedimiento base de tRPC), lo de `clase` (decoradores o atributos del controlador, `before_action`, `permission_classes`) y lo de `ruta` (la ruta misma o el método que la atiende). Cada pieza: `nombre` (el de la función, la clase, el texto de Laravel —`auth:sanctum`— o `(anonymous)`), `rol` (`guarda`, `validacion`, `log`, `manejo_errores`, `cors`, `parseo`, `limite`, `seguridad`, `cache`, `transaccion` o `middleware`; por cómo se registra —`@UseGuards` es `guarda`, `@UsePipes` `validacion`, `@UseFilters` `manejo_errores`, `.input()` de tRPC `validacion`— o por las palabras de su nombre), `alcance`, `evidencia` (dónde se registra) y `simbolo` (`repo:ruta#Símbolo` con su código, si es del repo: por nombre en el mismo archivo o único en el repo; una función escrita en el lugar va al símbolo que la contiene). No es un paso del flujo ni una arista: el recorrido no la sigue. La lee por texto `packages/parsers/src/envuelve.ts`, igual para todos: Express/Koa/Fastify/Hono (`app.use`/`router.use` con su prefijo, middleware de la ruta, `addHook` y `preHandler`; un `app.use` que monta un router o archivos estáticos no cuenta), tRPC (`x = t.procedure.use(mw)` encadenados, `.use`/`.input` de la ruta y el envoltorio del handler), NestJS (`@UseGuards`, `@UseInterceptors`, `@UsePipes`, `@UseFilters` de clase y método, `useGlobal*`, `APP_GUARD`…, `consumer.apply().forRoutes()`), Next.js (`middleware.ts`/`proxy.ts` con su `matcher`), Laravel (Kernel `$middleware` y `$middlewareGroups` por archivo de rutas, `bootstrap/app.php`, `Route::middleware()->group()`, `Route::group(['middleware' => …])`, `->middleware()`/`->withoutMiddleware()`/`->can()`), Django (`MIDDLEWARE`, decoradores, DRF `permission_classes`), Flask (`before_request` de la app o del blueprint, decoradores), FastAPI (`add_middleware`, `@app.middleware`, `dependencies` de la app, del router y de la ruta, `Depends`/`Security` en los parámetros), Spring (filtros de servlet, `HandlerInterceptor` con `addPathPatterns`, `@ControllerAdvice`, `SecurityFilterChain`, `@PreAuthorize`/`@Secured`/`@RolesAllowed`, `@Transactional`, `@Valid`), ASP.NET (`app.Use…` sin los de infraestructura, `UseMiddleware<T>`, filtros globales, `[Authorize]`, `[ServiceFilter]`, `[AllowAnonymous]` que saca la guarda de la clase, `MapGroup(…).RequireAuthorization()`, `.AddEndpointFilter<T>()`), Go (`r.Use` del router raíz o de un grupo, `r.Group("/x", mw)`, middleware de la ruta —después del handler en echo—, `r.With(mw)` de chi, cadenas `auth(log(h))`, `gin.Default()`) y Rails (`before_action`/`around_action` con `only`/`except`, heredados de `ApplicationController`, `skip_before_action`, `config.middleware.use`). Lo global aplica a los endpoints del paquete salvo los que se declaran antes en el mismo archivo (y, con prefijo, solo a las rutas que empiezan así); lo de un router, a sus rutas declaradas después en el mismo archivo; lo de un grupo con cuerpo, a las rutas de adentro. Los decoradores y atributos cuentan solo si envuelven por definición o su nombre dice un rol (los de mapeo y documentación no). Un extractor declara lo que el texto no ve (`envuelve`: `nombre`, `archivo`, `linea`, `rol`, `simbolo`, `metodo`, `ruta` —con `*` final, un prefijo—, `alcance`) y quita lo que leyó de más (`quitar` con `tipo: "envuelve"` y `nombre`). El nodo del endpoint la guarda en `atributos.envuelve`.

**Entradas que no son HTTP** (decisión 197). Son endpoints con método `CRON` o `GRPC` cuya `evidencia` es el método que las ejecuta, así `recorrido`, `impacto`, `riesgo`, `trazar`, `quien_llama` y la ficha los recorren como a cualquier endpoint:

- **`CRON`** trae `horario`: cuándo corre, como lo escribe el código (`0 3 * * *`, `cada 60000 ms`, `CronExpression.EVERY_HOUR`, `dailyAt(09:00)`, `cada 1 hour`, `rate(1 day)`; `(valor en tiempo de ejecución)` si sale de la configuración). La ruta es `/` más el nombre de la tarea (el que le da el código, el comando o el trabajo; si no tiene, el método que la ejecuta), con lo que no sea letra, número, `.`, `_`, `~`, `@` o `-` cambiado por `-` (`recordatorios:enviar` → `/recordatorios-enviar`); repetido en un servicio, con `-2`, `-3`. `request` y `response` son `null`. Se leen:
  - ts-parser: `@Cron`, `@Interval` y `@Timeout` de NestJS; `cron.schedule(expr, fn)` (node-cron), `scheduleJob([nombre,] expr, fn)` (node-schedule), `new CronJob(expr, fn)` y `CronJob.from({ cronTime, onTick })` (cron); y un trabajo repetible por la clave del mensaje que lo ejecuta: `queue.add("x", datos, { repeat: { cron | every | pattern } })` con `process("x", …)` (bull), `agenda.every("5 minutes", "x")` con `define("x", …)`, o un programador propio (`schedule(JOB, datos, { everyMs })`) con quien se suscribe a `JOB` (`register(JOB, { handle })`). Una función en línea que llama a un solo método queda en ese método; si llama a varios, en la función que la agenda.
  - php-parser: `$schedule->command|job|call(…)` en `Kernel.php` y `Schedule::…`/`Artisan::command(…)` en `routes/console.php` (Laravel), con la frecuencia que sigue en la cadena; `#[AsCronTask]`, `#[AsPeriodicTask]` y `RecurringMessage::cron|every(…, new Mensaje())` atendido por el `#[AsMessageHandler]` de ese mensaje (Symfony Scheduler); y las líneas de crontab del repo (un `crontab`, un `.cron`, un Dockerfile, `.ebextensions`, un `.sh`) que corren un comando de consola suyo (`bin/console app:x`, `artisan x`; el comando por `#[AsCommand]`, `$defaultName`, `setName`, `$signature` o `$name`). Las líneas comentadas y los comandos que no son del repo no cuentan.
  - infra-parser: los eventos `schedule` de Serverless y `Schedule`/`ScheduleV2` de SAM, atendidos por la función del handler.
  
  `deriva` no las lista entre los endpoints sin llamadas (las dispara un horario, no una llamada) y lo dice en `avisos`; la fidelidad no les pide tipo de respuesta.
- **`GRPC`** sale de un rpc de un `.proto` del repo (`service X { rpc Y (A) returns (B) }`) implementado por un método de NestJS (`@GrpcMethod("X", "Y")`, `@GrpcStreamMethod`; sin argumentos, la clase y el método con mayúscula) o de `@grpc/grpc-js` (`server.addService(proto.pkg.X.service, { y: impl })`, con el objeto literal, una variable con uno o `new Clase()`). La ruta es `/paquete.X/Y`, `request` y `response` los mensajes (`stream A` si es un stream), `proto` la línea del rpc (`repo:ruta#Ln`) y los mensajes entran a `tipos` como formas (`repeated` → `T[]`, `optional` → `T | undefined`, `map<K,V>` → `Record<K, V>`). Sin el `.proto` en el repo la ruta es `/X/Y` y los tipos quedan en `null`. Un cliente (`client.getService("X")` de NestJS, `new proto.pkg.X(dirección, …)` o `new XClient(…)` de grpc-js) que llama a un rpc de su servicio es una llamada con método `GRPC` y esa ruta: se une al rpc como una llamada HTTP de base relativa, en el brain y entre cerebros comunicados. `deriva` no compara sus campos (lo dice en `avisos`).

`request` y `response` pueden ser `null` (no se pudo determinar: es un hueco, no "sin cuerpo"). Son el nombre de un tipo, `T[]`, un genérico con su texto (`Record<string, unknown>`) o varios unidos con ` | `. `tipos` es un mapa de nombre a forma, con tipos expresados como strings estilo TS; incluye interfaces, tipos y clases de datos (propiedades públicas). Si un handler devuelve un objeto literal sin tipo, su forma se guarda como `<Clase.metodo>:respuesta` (con varios `return` literales, la unión de sus claves: la que falta en alguno lleva `?`), con `unknown` en lo que no se sabe y la clave `…` si esparce otro objeto. Cuando hay `openapi-parser`, prevalece sobre cualquier tipo inferido.

**`_build/files/<repo-id>.json`**

```json
{
  "archivos": [
    {
      "importa": ["src/pagos/pago.service.ts"],
      "invoca": [{ "archivo": "src/pagos/pago.service.ts", "desde": "PagoController.crear", "linea": 8, "simbolo": "PagoService.crear" }],
      "lenguaje": "typescript",
      "referencias": [{ "archivo": "src/pagos/pago.dto.ts", "desde": "PagoController.crear", "linea": 7, "simbolo": "CrearPagoDto" }],
      "ruta": "src/pagos/pago.controller.ts",
      "simbolos": [
        { "fin": 10, "linea": 3, "nombre": "PagoController", "tipo": "clase" },
        { "fin": 9, "linea": 7, "nombre": "PagoController.crear", "tipo": "metodo" }
      ]
    }
  ],
  "repo": "repo-x"
}
```

- `commit` (opcional): commit de HEAD del clon al indexar, leído de `.git` sin ejecutar git.
- `simbolos`: funciones, clases, métodos (`Clase.metodo`, en la línea del nombre), interfaces, tipos, enums, objetos con funciones (`objeto`, sus funciones son métodos `obj.f`) y constantes de nivel superior que no son funciones (`constante`: `const LIMITE = 10`, `const ESTADOS = {…}`); `fin` es la última línea, si el parser la conoce. El php-parser registra clases (con `fin`), métodos, funciones, interfaces, enums y traits (como `clase`).
- `esquema` (opcional, raíz del JSON): por cada tabla con página, `tabla` (id), `evidencia` (dónde se crea), `columnas` (`nombre`, `tipo`, `nulo`, `pk`) y `fks` (`columnas`, `hasta` = id de la tabla referenciada, `columnasRef`, `evidencia`). `compile` deja `columnas` y `esquema` en los atributos del nodo de la tabla y genera `depende_de` de tabla a tabla por cada clave foránea, con `dato` = `columna → columna referenciada`. Lo genera el esquema-parser: lee DDL (`CREATE`/`ALTER`/`DROP TABLE`) en archivos `.sql` y dentro del texto de archivos de código (migraciones), y modelos de `schema.prisma`; aplica las sentencias en orden de ruta. Las tablas sin página y las claves foráneas hacia tablas sin página se omiten.
- `infra` (opcional, raíz del JSON): infraestructura declarada en el repo. Cada entrada tiene `de` (nodo dueño), `clase` (`imagen`, `servicio`, `pipeline`, `variables`, `proxy`, `kubernetes`, `helm`, `terraform`, `funcion`), `nombre`, `detalle` (lista de textos: puertos, comandos, pasos, nombres de variables) y `evidencia`; un servicio de compose puede traer `dependeDe` (ids). `compile` la deja en el atributo `infra` del nodo dueño y genera `depende_de` por cada `dependeDe`. La genera el infra-parser a partir de Dockerfile, compose, pipelines de CI (Bitbucket, GitHub Actions, GitLab), archivos de variables de ejemplo (`.env.example` y similares) y configuración de nginx. **Nunca se lee un `.env` real ni se guarda un valor:** de las variables, solo los nombres. Dueño: el servicio de compose cuyo nombre coincide con una página (svc, db, queue, ext); si no, el servicio del paquete donde está el archivo; si no, el repo.
  - **Kubernetes, Helm, Terraform y serverless** (sin nodos nuevos; más `clase`): `kubernetes` (un ítem por objeto: `Deployment api` con réplicas, contenedores, imagen, puertos, comando y nombres de variables, de qué `Secret` o `ConfigMap` salen; `Service` con tipo y puertos; un ítem por ruta de `Ingress`; `ConfigMap` y `Secret` con solo sus claves; cualquier otro `kind` por nombre), `helm` (un ítem por `Chart.yaml`: versión, dependencias, y de `values.yaml` imagen, réplicas, puerto, rutas de ingreso y nombres de variables; las plantillas solo por los `kind` que declaran, **sin renderizar**, y lo dice), `terraform` (cada `resource` y `module` con atributos conocidos —`name`, `handler`, `runtime`, `image`, `route_key`, `source`…— y nombres de variables de entorno; `variables de <archivo>` con nombre y tipo, nunca el valor por defecto; `salidas de <archivo>`) y `funcion` (`serverless.yml` y plantillas SAM/CloudFormation: el servicio, y cada función con su `handler`, runtime, eventos http, programados, colas y temas, y variables). Un YAML se reconoce por su contenido (`apiVersion` + `kind`, o `Resources` con una función de AWS), en cualquier carpeta.
  - **Dueño por nombre:** `kubernetes` por la etiqueta `app` (o `app.kubernetes.io/name`, o el nombre); un chart por su nombre; un recurso de Terraform por su `name` o `function_name` literal, o por su etiqueta si no es genérica (`this`, `main`). Una ruta de `Ingress` es del servicio al que deriva (`backend`); si ese servicio no tiene página, queda en el servicio del paquete o el repo y su `detalle` lo dice.
  - **`endpoints`** (opcional, ids): a qué endpoints del dueño llega una ruta de `Ingress`, de ingreso de Helm, un evento http de una función o un `route_key` de Terraform. Con método y ruta, exacta; con prefijo (`pathType: Prefix`, `{proxy+}`, `ANY`), todos los que cuelgan de él; con `rewrite-target`, todos los del servicio. Hasta 40, con `endpointsTotal` si hay más. `compile` descarta los que ya no existen.
  - **`atiende`** (opcional): `{ simbolo, evidencia }`, la función del código que nombra el `handler` (`src/h/usuarios.listar` → `export const listar` en `src/h/usuarios.ts`; `app.lambda_handler` → `def lambda_handler` en `app.py`; `paquete.Clase::metodo` en Java), con el símbolo del índice si hay uno en esa línea.
  - **Lo que suma al contrato:** cada evento http de una función (método conocido, sin `{proxy+}`) es un endpoint del servicio con evidencia en la función del handler —así `recorrido`, `quien_llama`, `deriva` y `riesgo` lo tratan como cualquier otro—, y si todos los endpoints del servicio vienen de ahí, `fuente` es `infra-parser`. Una cola (`sqs`, `SQS`) o un tema (`sns`, `SNS`) de los que consume, por ARN, `!GetAtt`, `Fn::GetAtt` o el `QueueName`/`TopicName` del recurso de la misma plantilla, es un evento consumido por la función. Un evento programado (`schedule`, `Schedule`, `ScheduleV2`) es una entrada `CRON` con su `horario`, atendida por el handler; las rutas de un `Ingress` o de un evento http nunca llegan a una entrada `CRON` o `GRPC`.
- `componentes` (opcional, por archivo): componentes de interfaz que exporta (`nombre`, `linea`), solo si el archivo es de una librería: un paquete cuyo `package.json` tiene `name` y dice por dónde se entra (`main`, `module`, `exports`, `types` o `svelte`). Son funciones, clases y constantes exportadas con nombre de componente (`Boton`), y el archivo entero en un componente de un solo archivo (`.vue`, `.svelte`, `.astro`). También es una librería una carpeta que se importa con un alias exacto del tsconfig (`"@ds": ["./design-system/src"]`, con un `index`), con el alias de nombre; uno que apunta a la raíz o a `src` del paquete es un atajo a toda la app y no cuenta. Quedan afuera historias, tests y páginas de muestra (`.page`, `.demo`, `examples/`).
- `usaPaquetes` (opcional, por archivo): componentes que toma de otro paquete (`desde`, el símbolo que lo dibuja o `null`; `paquete`, el nombre sin subruta; `simbolo`, el nombre exportado; `linea`). Cuenta lo que se dibuja: una etiqueta JSX, o, en un componente de un solo archivo, lo importado que el `<script>` no usa como valor (lo dibuja el template). Una clase o un decorador con mayúscula no cuenta. Un import que el repo resuelve a otra librería del mismo monorepo cuenta con el nombre de esa librería.
- `paquetes` (opcional, raíz del JSON): cada manifiesto del repo (`package.json`, `composer.json`, `pubspec.yaml`, `go.mod`, `pyproject.toml`, `Cargo.toml`, en la raíz y en cada paquete, más cada librería por alias, cuyo `manifiesto` es el tsconfig) con `carpeta`, `manifiesto`, `nombre` (con el que se publica) y `dependeDe` (`nombre` y `linea` de cada dependencia declarada).
- `importa` (opcional): archivos del mismo repo que importa. `invoca` (opcional): llamadas de cada método o función a símbolos de otros archivos o clases del repo; una llamada a una interfaz o método abstracto se atribuye a las clases que lo implementan. **Despacho dinámico (ejecutores genéricos):** si el receptor es un parámetro de la función (o un campo destructurado de él, `({ useCase }) => useCase.execute()`) o una variable local, y su tipo es una interfaz, clase abstracta o genérico con dos o más implementaciones, cada invocación a una candidata lleva `despacho` (`por`: el índice del parámetro, `0`, o con el campo, `0.useCase`; `?` si es una variable que no se resuelve —con un inicializador `new X()` va solo a esa—; `abstracto`, `candidatos` y `llamada`). Cada llamada a un ejecutor así lleva `liga`: por cada `por`, las clases concretas que pasa (`a`: cadenas `archivo#Clase` con sus bases, de un campo inyectado con su clase, `new X()`, la clase misma, un token de DI ligado o el tipo declarado) o `de`, el parámetro del llamador que pasa de largo. El recorrido sigue solo la candidata ligada; sin ligadura deja un paso `aviso` (`unresolved dynamic dispatch: … can go to N implementations (…)`) en vez de abrir todas. Un mensaje para un bus (`bus.execute(new X())`) va al manejador registrado para `X` (`@CommandHandler`, `@QueryHandler`, `@EventsHandler`). Lo hacen el ts-parser y el php-parser (parámetro tipado con una interfaz que implementan varias clases; liga con `$this->prop`, `new X` o el parámetro del llamador); en otros lenguajes, un extractor (`despacho` y `liga` en `invocaciones`). Hoy los genera el ts-parser. **Camino de error (`siFalla`, dec. 256):** una invocación que solo ocurre si algo falla lleva `siFalla: true`: dentro del bloque de un `catch` (no el `try` ni el `finally`), de la función pasada a `.catch(…)` o como segundo argumento de `.then(ok, error)`, o de un manejador de errores por nombre (`onError`, `onFailure`, `onRejected`, `errorHandler`, `handleError`, como propiedad, método o atributo JSX). La leen el ts-parser y el php-parser por su árbol (en PHP también `->otherwise(…)`/`->catch(…)`); en Python (`except`, también en la misma línea), Ruby (`rescue`), Go (`if err != nil { … }` con cualquier `err…`; la llamada del `if x, err := f(); …` es del flujo) y Java, Kotlin (`.onFailure { … }`), Scala, Groovy, C# (`catch … when (…)`), Swift y Dart (`catch { … }`), por texto, sobre las invocaciones que trae un extractor y no dicen nada. Un extractor la marca (`"si_falla": true` en `invocaciones`) o la quita (`"si_falla": false`, o `quitar` con `tipo: "si_falla"`); el índice guarda solo `true`. No es un paso del flujo: el recorrido no la sigue y la anota en el paso que llama (`siFalla`), la trazabilidad la informa aparte y `quien_llama`/`impacto` sí la siguen (marcada `siFalla`). Una pieza llamada mayormente así (la mitad o más de sus llamadas son `siFalla`), o llamada solo por piezas así, tiene rol `manejo_errores`. `referencias` (opcional): los tipos, interfaces, enums, clases y constantes del repo que cada símbolo nombra sin llamarlos (`desde`, `archivo`, `simbolo`, `linea` de la primera mención), sin repetir lo que ya está en `invoca`. Cuentan la firma y el cuerpo de una función o método, un tipo dentro de otro tipo, y la herencia, los decoradores, las propiedades y el constructor de una clase (que son de la clase, no de un método). El código suelto de nivel superior no es de ningún símbolo y no cuenta, salvo en un componente de un solo archivo, donde es del componente. Las generan el ts-parser (con el verificador de tipos: `a.b` no cuenta `b`) y el php-parser (un nombre en un tipo, `new`, `X::`, `instanceof`, `catch`, un atributo, `extends` o `implements`; si dos archivos declaran el mismo nombre, no se adivina); un extractor puede sumarlas.
  - **Funciones de un hook o de un contexto.** Una función que un hook del repo (`use…`) devuelve en un objeto (`return { cargar, guardar, borrar: (id) => … }`) o que un componente publica en un contexto (`createContext` + `<C.Provider value={{ entrar, cerrar: salir }}>`, o `<C value>` de React 19, con el valor literal, en una variable o armado con `useMemo`) es un símbolo propio `Dueño.funcion` (`usePedidos.cargar`, `SesionProvider.salir`), tipo `funcion`, con su rango; acepta flechas, `function` y `useCallback`. Las demás funciones declaradas en el cuerpo de ese hook o Provider también, aunque no se publiquen, para que las cadenas de adentro sigan (`entrar` → `guardarToken`). Cada una tiene sus llamadas en `invoca`, y el dueño la `invoca` en la línea donde se declara (lo que alcanzaba el dueño lo sigue alcanzando). Quien la usa la `invoca` en la línea del uso: `const { guardar: grabar } = usePedidos(); grabar()`, `const p = usePedidos(); p.borrar(id)`, `useContext(SesionContext).cerrar`, un hook que devuelve el contexto (`return useContext(C)`, con o sin `throw`), con desestructuración, con punto, pasada como valor (`onClick={sesion.cerrar}`) o en un objeto abreviado (`f({ guardar })`); un hook que reexporta lo de otro también. **Datos del contexto:** `useContext(C)` también `invoca` lo que el Provider llama para armar los valores que no son funciones, siguiendo sus variables (`data: filtradas` ← `filas` ← `useReporte()`): leer el contexto es depender de esos datos. Así un Provider dibujado arriba del router alcanza a las pantallas que lo consumen. En `sinResolver`, `motivo` dice por qué no se resolvió una llamada a uno de esos objetos: el hook o el contexto no expone esa clave (solo si se leyó entero: con un `...useQuery()` o un `return query` la clave puede venir de ahí y no se dice nada), o ningún componente del repo provee el contexto. Una clave que existe pero no es una función del repo (un `setX` de `useState`, el `refetch` de una query) no tiene destino y no es un hueco.
- `casos` (opcional): si es un archivo de test, sus casos: `[{ "nombre": "rechaza una tarjeta vencida", "linea": 12, "grupo": "Pago › con tarjeta" }]`. Se leen del texto, en cualquier lenguaje: llamadas con el nombre como texto (`it("…")`, `test "…" do`), marcas antes de la función (`@Test`, `#[Test]`, `[Fact]`) y funciones que se llaman `test…`. Un nombre de función se pasa a palabras. Es un test seguro por ubicación o nombre (`x.test.ts`, `tests/`), y entonces `casos` viene aunque quede vacío (no se le pudieron leer); por sufijo solo (`XTest.php`, `test_x.py`) cuenta si adentro hay casos. Un test de un lenguaje sin parser entra igual, sin símbolos.

- `pantallas` (opcional): rutas del router del front con `ruta` (normalizada como las de endpoint), `archivo` y `linea` donde se declaran, `componente` (`{archivo, simbolo}` o `null`) y `envuelta` (componentes de las rutas contenedoras: layouts y guardas, de afuera hacia adentro).
  - **Pantallas por archivo** (Next `pages/` y `app/`, Nuxt `pages/`, SvelteKit `src/routes/`, Expo Router `app/`): el framework se detecta por paquete, por su dependencia en `package.json` (`next`, `nuxt`, `@sveltejs/kit`, `expo-router`) o su archivo de configuración, y por la carpeta de rutas que existe (con o sin `src/`; Nuxt 4 `app/pages/`). Cada archivo de ruta es una pantalla con la ruta que sale de su camino: `index` es la carpeta; `[id]`, `[...slug]`, `[[...opt]]`, `[[opt]]`, `[id=matcher]` (SvelteKit) y `_id` (Nuxt 2) son `{id}`; `(grupo)` y `@slot` no suman segmento; con un segmento opcional se registran las dos rutas, con y sin él. No son pantallas: `_app`, `_document`, `_error` y lo que empieza con `_` en Next `pages/`; en Next `app/` todo lo que no es `page` (`loading`, `error`, `not-found`), las carpetas `_privadas` y las rutas interceptoras `(.)x`; `+error` en SvelteKit; `+not-found`, `+html` y `_*` en Expo. El sufijo de plataforma (`.ios`, `.web`) no cambia la ruta. `archivo` y `linea` son los del archivo de ruta y su `export default`; `componente` es ese `export default` (`default` si no tiene nombre) o el archivo mismo si es `.vue`/`.svelte`. `envuelta` son los layouts de su carpeta y de las de arriba (Next `layout`/`template`, SvelteKit `+layout.svelte`, Expo `_layout`), Next `pages/_app`, y en Nuxt el `x.vue` hermano de la carpeta `x/` (que deja de ser pantalla si hay `x/index.vue`). La carga de datos es parte del componente: el `load` de `+page.ts`/`+page.server.ts` (y de `+layout`) y `getServerSideProps`/`getStaticProps`/`getInitialProps` en Next `pages/` figuran en `invoca` como llamadas suyas. Una ruta que ya declara un router no se repite.
  - **Endpoints por archivo:** Next `app/**/route.ts`, SvelteKit `+server.ts` y Expo `x+api.ts` por los `GET`, `POST`… que exportan; Next `pages/api/**` y Nuxt `server/api/**` (con `/api`) y `server/routes/**` (sin él) por su `export default` (`defineEventHandler`). El método de Nuxt sale del nombre (`[id].get.ts`); si no, de lo que el código compara (`req.method === "POST"`, `case "PUT":`, `isMethod(event, "PATCH")`); y si no compara nada, el handler atiende cualquiera y se registran `GET` y `POST`. Lo atiende la función del `export default` (`default` si no tiene nombre).
  - **Rutas relativas de un componente** (rutas descendientes de React Router 6: `<Routes><Route path="usuarios">` dentro de `Admin`; en el 5, `` <Route path={`${path}/listas`}> `` con el `path` o el `url` de `useRouteMatch`): cuelgan de cada ruta que monta a ese componente, sin el `/*` final (`/admin/*` + `usuarios` = `/admin/usuarios`), y la envuelven los layouts de esa ruta más el componente. Varias vueltas para las descendientes de descendientes. Si nadie monta al componente, una relativa de React Router 6 queda desde la raíz (es el `<Routes>` de la app); una de `useRouteMatch` queda con `/{path}/…` y `pendiente` (texto: por qué no se pudo armar).
- `navegaciones` (opcional): `{paquete, archivo, linea, desde, ruta, tipo}`, con `tipo` `navega` (`navigate(…)`), `enlace` (`<Link to>`, ítems de menú) o `redirige` (`<Navigate>`); `desde` es la función que navega, o `null` si es un dato suelto del archivo.

`compile` crea un nodo `pantalla` por ruta y servicio. Una pantalla `navega_a` otra si su componente, o algo que llama o dibuja (hasta 8 niveles), navega a esa ruta; los datos sueltos cuentan si su archivo es parte del recorrido o lo importa. Lo que navegan los layouts y las guardas queda en `envuelta[].sale` y, del lado del destino, en `desdeEnvolturas`. Lo que **llaman** los layouts y las guardas, en cambio, es de cada pantalla que envuelven: un layout que pide la sesión la pide al abrir cualquier pantalla de adentro. Las consultas que recorren una pantalla (`pantalla`, `recorrido`, la ficha de la funcionalidad, `impacto`, las trazas y las llamadas entre cerebros, las pantallas sin llamadas) parten de sus componentes y de sus envolturas; una envoltura que no llega a nada no suma pasos, y `pantalla` avisa cuáles se sumaron. Una pantalla con `pendiente` lo dice en sus avisos (`ruta sin resolver: …`).

`compile` también crea un nodo `componente` por cada componente que exporta una librería con nombre (el paquete que lo contiene, según `paquetes`). Una pantalla `usa` un componente si su componente, o algo que llama o dibuja, lo dibuja; si el uso no es de ninguna pantalla, lo `usa` el servicio (o repo) dueño del archivo. Un servicio `depende_de` el dueño del paquete si lo importa o si lo declara en su manifiesto (`dato` es el nombre del paquete). Funciona igual en un monorepo (cada paquete del workspace) y entre repos del mismo cerebro.

Los símbolos se quedan en este JSON y no pasan a `graph.json`. `flowbrain verify` los usa para comprobar que la línea citada por una evidencia todavía nombre al símbolo (en un método, su nombre sin la clase); `compile`, para la sección "cómo está construida" de cada funcionalidad.

### `_build/verification.json` (escrito por `flowbrain verify`)

```json
{
  "dudosas": [
    { "desde": "svc-x", "endpoint": null, "evidencia": "repo-x:src/a.ts#L3", "hasta": "ext-y", "motivo": "archivo inexistente", "verbo": "llama_a" }
  ],
  "version": 1
}
```

`compile` marca `estado: dudoso` en cada arista cuya `(desde, verbo, hasta, endpoint, evidencia)` aparezca acá, salvo que esté `deprecado`. Si la evidencia de la página cambia, la arista deja de coincidir y vuelve a `vigente` hasta la próxima verificación.

### `_build/features.json` (escrito por `flowbrain compile`)

Vista de producto de cada `feat`, derivada de las rutas de `codigo` y de `_build/extraction/*.json`: su campo `accesos` conserva cada llamada y cada acceso con su evidencia (`aristas` deja uno por par, para los borradores), y `pendientes` los accesos a tablas sin página. Se escribe solo si hay alguna `feat`.

`_build/extraction/<repo-id>.json` trae además `externos` (opcional): cada sistema externo que usa el repo (`id`, `nombre`, `categoria`, `dependencia`, `host`, `env`, `clasificado`, `pagina` —si resolvió a una página—, `desde` —los servicios— y `usos`). Cada llamada es además un acceso `llama_a` del servicio al externo, con su evidencia, `llamada` (`transporter.sendMail`) y `sinClasificar` si corresponde; los que van a un externo generado no entran en `aristas` (los borradores no proponen relaciones hacia un nodo sin página). En los recorridos, el paso que hace la llamada lo tiene en `toca` con `llamada` y `linea`. Lo detecta el índice en cualquier lenguaje que conoce (TS/JS, Python, Go, Java/Kotlin, PHP): cruza las dependencias de los manifiestos (`package.json`, `requirements*.txt`, `pyproject.toml`, `Pipfile`, `go.mod`, `pom.xml`, `build.gradle`, `composer.json`) con lo que el código importa, con los clientes creados a partir de eso (`createX()`, `new Client()`, `boto3.client("s3")`, en un campo, una variable, un `with`, exportados desde otro archivo o inyectados por tipo) y con las llamadas sobre ellos; un catálogo chico da la categoría y una exclusión (logging, utilidades, validación, fechas, ORM y drivers, frameworks) más una heurística por nombre deja afuera lo que no es un efecto. Una dependencia de terceros que no reconoce y se usa para mandar algo queda como `libreria` sin clasificar. HTTP: una llamada a un host de internet que no es de ningún nodo (en JS/TS, del ts-parser; en otros lenguajes, del cliente HTTP con la URL en la llamada) o a una URL que sale entera de la variable de un proveedor (`EMAIL_HOST`) es un efecto `http_externo` (o de la categoría de la variable); un host interno (sin dominio, `localhost`, `.internal`) no. La configuración sale de las variables de entorno del tramo que crea el cliente, del archivo y de los módulos de configuración que importa, filtradas por el proveedor.

`_build/extraction/<repo-id>.json` trae además `campos`: lo que cada llamada HTTP manda y espera, por su evidencia, esté unida a un endpoint o no. Cada llamada puede tener `envia` (el cuerpo), `query` (los parámetros de query) y `espera` (el tipo con que el código lee la respuesta), cada uno `{ "tipo": "Pedido", "forma": { "id": "string", "nota?": "string" } }`: los campos de primer nivel, con `?` en la clave si son opcionales. Sin `forma`, el tipo no tiene campos que comparar (`FormData`, un primitivo, un arreglo, `any`, un tipo de librería o de claves libres). Un lado ausente es que no se sabe. Lo llena el ts-parser con el verificador de tipos (el cuerpo de cada cliente HTTP, la query de su config —`params` en axios y Angular, `searchParams` en ky, `query` o `params` en `$fetch`/`useFetch`— y el genérico `<T>` de la llamada, o el de `.json<T>()` en ky) y cualquier extractor (`envia`, `query` y `espera` en una llamada). Una extracción sin `campos` es de un índice anterior: `deriva` pide reindexar.

Clientes HTTP que el ts-parser reconoce como llamadas salientes (método, URL con su base y `campos`): `fetch` (global o inyectado), `axios` y `axios.create({ baseURL })`; Angular `HttpClient` inyectado por constructor, propiedad o `inject(HttpClient)` (`get/post/put/patch/delete<T>(url, body?, { params })`, `request("PUT", url, { body })`, `delete(url, { body })`); `ky` (`ky.get(url)`, `ky(url, { method })`, `ky.create`/`.extend({ prefixUrl })`, que heredan la base, `json` como cuerpo); y `$fetch`/`ofetch` (global de Nuxt o importado), `ofetch.create({ baseURL })`, `useFetch`/`useLazyFetch` de Nuxt (la URL puede ser una función) y `useAsyncData` por el `$fetch` que envuelve, con `baseURL` de la llamada. Un `$fetch` o `useFetch` declarado en el repo no es el de Nuxt. Una URL armada en tiempo de ejecución queda como llamada sin ruta.

```json
{ "campos": { "repo-web:src/api.ts#L25": { "envia": { "tipo": "NuevoPedido", "forma": { "cantidad": "number", "nota?": "string" } }, "espera": { "tipo": "Pedido", "forma": { "id": "string" } } } } }
```

```json
{
  "funcionalidades": [
    {
      "archivos": 12,
      "codigo": ["repo-tienda:apps/web/src/features/checkout"],
      "cuerpo": "# Checkout\n\nEl cliente confirma el carrito…",
      "datos": [{ "escribe": 1, "evidencia": "repo-tienda:apps/bff/src/routes/checkout.ts#L30", "lee": 0, "tabla": "tabla-pagos" }],
      "expone": ["svc-bff:POST:/checkout"],
      "id": "feat-checkout",
      "implementan": ["svc-bff"],
      "usa": [{ "endpoint": "svc-payments:POST:/charges", "evidencia": "repo-tienda:apps/bff/src/routes/checkout.ts#L18", "hasta": "svc-payments", "veces": 1 }],
      "usadaPor": ["feat-carrito"],
      "usaFuncionalidades": ["feat-pagos"]
    }
  ],
  "version": 1
}
```

- `expone`: endpoints cuya evidencia cae dentro de `codigo`. `usa`: llamadas (`llama_a`) hechas desde `codigo`, agrupadas por destino y endpoint. `datos`: accesos a tablas desde `codigo`.
- `usaFuncionalidades`: las `feat` dueñas (por `codigo`) de los endpoints que esta llama. `usadaPor` es la inversa.
- `cuerpo`: el Markdown de la página sin la sección de backlinks.
- `recorridos`: por cada endpoint de `expone`, los pasos desde el método que lo atiende siguiendo `invoca`, enteros (sin tope de pasos ni de niveles; los ciclos y los métodos ya recorridos se marcan con `repite`, dec. 260), cada uno con su `capa`, `evidencia`, `nivel`, quién lo llama (`desde`) y lo que `toca` (`lee_de`/`escribe_en` una tabla o `llama_a` un servicio, si la línea de la extracción cae dentro del método; `sinPagina: true` si la tabla no tiene página). Se omiten funciones sueltas que no tocan nada. Un paso de repositorio (`*Repository*`, `*.dao.*`, `*.sql.*`) que no toca ninguna tabla, ni él ni lo que llama, lleva `aviso`; un recorrido cortado lleva `truncado: true`. Un despacho dinámico se resuelve por sitio de llamada: un ejecutor genérico (`executeUseCase`, `UseCaseExecutor.run`) baja solo a la implementación que le pasa ese llamador (la `liga` de la invocación, encadenada si el llamador la recibió por parámetro); el resumen de un ejecutor ya visitado va por ligadura. Sin ligadura, un paso con el miembro abstracto (`IUseCase.execute`) y `aviso` que empieza con `unresolved dynamic dispatch`. Lo que un paso llama solo en su camino de error (`siFalla` de la invocación) no es un paso: va en `siFalla` del paso que llama (`simbolo`, `archivo` del llamado, `evidencia` de la llamada y `rol: manejo_errores` si corresponde), salvo que el mismo método también se llame en el flujo. Un paso que es una pieza de manejo de errores lleva `rol: manejo_errores`; una función suelta que no toca nada pero tiene `siFalla` no se omite.
- `tests`: archivos de test de la funcionalidad, cada uno con sus `casos` y `por`: `ubicacion` (vive dentro de su `codigo`) o `importa` (vive afuera y de ninguna otra funcionalidad importa más archivos; si empatan, es de todas ellas). Un test dentro del código de una funcionalidad es solo de esa.
- `especificaciones`: las de la página, cruzadas con el índice. `tests` trae cada caso encontrado (`archivo`, `caso`, `linea`) o el archivo entero con cuántos `casos` tiene; el caso se busca por nombre (o `grupo › nombre`), sin distinguir mayúsculas ni espacios, porque la línea se corre con cada cambio. `rotos`: archivos y casos que el índice no encuentra. De un repo sin indexar no se marca nada. `estado` es `propuesta` salvo que la página diga `confirmada`.
- `dominio`: archivos de capa `dominio` de `codigo` o importados por ella o por los pasos de los recorridos, con sus clases, interfaces, tipos y enums (`elementos`), cuántas funciones tienen, la `feat` dueña si es otra (`de`) y las demás que también lo usan (`usadoPor`).

### `_drafts/` (fuera de la compilación)

- `_drafts/<repo-id>/technology/*.md`: páginas propuestas por `flowbrain draft`, con el mismo formato que `technology/` y `resumen: "Borrador: completar resumen."` donde falta. Lo no resuelto va en una sección `## Preguntas abiertas`.
- `_drafts/product/feat-*.md`: funcionalidades propuestas por `flowbrain draft`, una por cada hija de una carpeta `features/`, `modules/` o `domains/` (hasta 4 niveles, salvo debajo de `shared/`, `core/`, `common/` y similares). Si ya hay una página o un borrador con el mismo id, se le suma la ruta a `codigo`: la misma carpeta en dos repos queda en una sola funcionalidad.
- `_drafts/<repo-id>/PROMPT.md`: instrucciones fijas para que un agente refine los borradores.
- `_drafts/notes/<id>.md`: notas de contradicciones entre el código y el brain (`flowbrain note` o el hook `SessionEnd`).

`compile` nunca lee `_drafts/`. Un humano mueve los borradores a `technology/` y `product/` tras revisarlos.

## 8. `graph.json`

```json
{ "edges": [ ... ], "nodes": [ ... ], "version": 1 }
```

**Nodo:** `actualizado`, `aliases`, `atributos`, `estado`, `id`, `nombre`, `origen`, `pagina`, `resumen`, `tecnologia`, `tipo`, `verificado`. Todos los campos están siempre presentes y valen `null`, `[]` o `{}` cuando faltan. `pagina` es la ruta relativa al `.md` o `null` en los nodos generados.

**Arista:** `confianza`, `dato`, `desde`, `endpoint` (ID del endpoint o `null`), `estado`, `evidencia`, `hasta`, `origen`, `verbo`. Todos los campos están siempre presentes.

**Serialización canónica (rige para toda salida JSON del sistema):**
- Claves de objeto en orden alfabético por code unit, a cualquier profundidad.
- Nodos ordenados por `id`. Aristas ordenadas por `(desde, verbo, hasta, endpoint ?? "")`.
- Las comparaciones de strings usan code units UTF-16 (`<` de JS), nunca `localeCompare`.
- Indentación de 2 espacios, `\n` al final y UTF-8 sin BOM.
- Sin timestamps de compilación, sin rutas absolutas y sin depender del orden del filesystem.
- Los arrays escritos por un autor (`aliases`, `tecnologia`) conservan su orden. El resto se ordena.

## 9. Proyecciones

| Proyección | Contenido |
|---|---|
| `resumen` | `id`, `tipo`, `nombre`, `estado`, `resumen` |
| `relaciones` | `resumen` más las aristas entrantes y salientes, con verbo, extremo, endpoint, evidencia, confianza y estado |
| `contrato` | `relaciones` más los endpoints con sus tipos expandidos desde `tipos` |
| `completo` | `contrato` más la prosa de la página, sin la sección de backlinks |

**Presupuesto:** `tokens(s) = ceil(s.length / 4)` sobre la serialización canónica compacta de la salida (sin indentación).

**Orden de recorte cuando se excede el presupuesto:**
1. Prosa.
2. Endpoints.
3. Aristas, de menor a mayor confianza y, con la misma confianza, en orden inverso al canónico.

Si con todo eso sigue sin entrar, se quitan nodos desde el final y, en `trazar`, saltos desde el final. La salida incluye `truncado: boolean` y `omitidos: { aristas, endpoints, nodos, prosa, saltos }`. Sin `budget_tokens` la respuesta va entera, sin recorte (dec. 260); el recorte solo corre si quien consulta pide un presupuesto (la CLI). El MCP no recorta nunca: reparte en páginas (dec. 262). Todas sus herramientas aceptan `budget_tokens` (por defecto 20.000 tokens por página; `null`, todo junto) y `pagina`; el presupuesto no llega al motor, se aplica al final sobre la respuesta completa (con varios cerebros, después de `anotar`). Si no entra, cada lista de más de un elemento que no está dentro de otra lista se corta en tramos del mismo largo (`porPagina`, el mayor con el que todas las páginas entran) y la página `n` trae el tramo `n` de cada una; los campos sueltos van en todas. `_paginacion` (al frente) da `pagina`, `paginas`, `porPagina`, `budget_tokens`, `listas` (por ruta: `total` y `enEstaPagina`), `siguiente` y, si un solo elemento no entra, `excede`. El contexto que el hook inyecta en cada mensaje tiene su propio presupuesto (1.500); las rutas y nodos mencionados que no traza (más de 3 rutas o de 5 nodos) los nombra en una línea.

La proyección `relaciones` no muestra `contiene` ni `expone` (se ven con `contrato`).

## 10. Semántica de consultas

Todas las herramientas ordenan sus resultados por confianza descendente y después por id ascendente.

- **`buscar_nodo`:** orden de coincidencia: `exacta` con id, nombre o alias; `prefijo`; `contiene` (el texto está dentro del nombre o de un alias; de un archivo, solo en su nombre sin carpetas); `difusa` (distancia de Levenshtein ≤ 2 sobre id, nombre y aliases); `texto` (aparece en el resumen o en la prosa de la página). `contiene` y `texto` piden al menos 3 caracteres. La comparación ignora mayúsculas y acentos (NFD sin marcas).
  - **Símbolos de código.** Si el brain tiene índice de código, la respuesta suma `simbolos`: clases, métodos, funciones y tipos cuyo nombre coincide (`exacta`, `prefijo` o `contiene`; un método también por su nombre sin la clase), cada uno con `tipo` y `ev` (`repo:ruta#Ln` de su definición), y `totalSimbolos`. No son nodos del grafo: sirven para pasarlos a `recorrido`, `quien_llama` o `impacto`. `tipos: ["simbolo"]` devuelve solo símbolos; cualquier otro filtro de tipos los deja afuera. Con presupuesto excedido se recortan desde el final y se informa `simbolosOmitidos`.
- **Serialización.** El MCP responde JSON compacto, que es el texto sobre el que se mide `budget_tokens` (caracteres / 4). La CLI devuelve el mismo JSON indentado.
- **`recorrer_grafo`:** BFS por niveles desde el nodo, con profundidad por defecto 1 y sin máximo. Sin `verbos`, usa todos menos `contiene` y `expone`. La raíz va como nivel 0; cada nodo aparece una sola vez, en el primer nivel donde se lo alcanza, con `nivel` y `via` (la arista de mayor confianza que lo alcanzó).
- **`contrato_de`:** acepta un svc o un endpoint; proyección por defecto `resumen`, pero siempre incluye los endpoints (tipos expandidos y `llamado_por`) y los eventos.
- **`trazar`:**
  1. `desde` se resuelve a un nodo: un id, una URL o ruta (contra la `ruta` de los endpoints, con `{param}` como comodín) o un archivo.
  2. Si es un endpoint, el nivel 1 son las aristas `llama_a` que lo tienen como `endpoint`, y se sigue desde el svc dueño.
  3. Después se hace BFS sobre los verbos que llevan datos, siguiendo `publica_en` hacia la cola y, desde una cola, las aristas `consume_de` en sentido inverso.
  4. Cada arista se incluye una sola vez y cada nodo se expande una sola vez. No hay profundidad máxima.
  5. Cada salto informa `desde`, `hasta`, `verbo`, `endpoint`, `dato` (`request → response` si hay endpoint, o el `dato` de la arista), `evidencia`, `confianza` y `nivel`.
  6. Con `hasta`, se devuelven solo los saltos de los caminos más cortos.

Consultas de código y producto (necesitan `flowbrain index` + `flowbrain compile`; sin índice, error `parametro_invalido`). Todas devuelven `avisos` (huecos conocidos: falta de dato, no "no pasa nada") e `indice` (repo → commit de HEAD al indexar, 12 caracteres). Con presupuesto excedido recortan listas desde el final y agregan `truncado: true` y `omitidos: n`.

- **`especificaciones`:** sin argumentos, por funcionalidad: cuántas tiene, cuántas confirmadas, cuántas sin test, sus casos de test y cuántos de esos casos no verifican ninguna (`casosSinEspecificacion`). Con `funcionalidad`: cada requisito con `archivos`, `tests`, `sinTest` y `rotos`, y los casos sueltos (hasta 40). Filtros: `estado`, `tipo`, `sin_test`. Un caso cuenta como verificador si una especificación lo nombra o nombra su archivo entero.
- **`sin_asociar`:** archivos del índice (sin los tests) que no caen en el `codigo` de ninguna `feat` ni `lib`, agrupados por carpeta. A cada uno le recomienda la funcionalidad con más indicios, con el motivo: atiende un endpoint que esa funcionalidad llama (peso 4), lo importan archivos suyos (3), importa archivos suyos (2), sus vecinos de carpeta son de ella (1 cada uno, hasta 5; la mitad si son de la carpeta de arriba). `otras`: hasta 2 con al menos el 40 % de los puntos de la primera. `compartido`: lo importan dos o más funcionalidades y ninguna junta el 60 % de los usos; no se recomienda ninguna. `carpetaLibre`: ningún archivo de su carpeta ni de las de adentro tiene dueño. La carpeta lleva `recomendada` solo si la tienen más de la mitad de sus archivos. Filtros: `carpeta`, `funcionalidad` (`ninguna`: los que no tienen pista). No tener funcionalidad no entra en el puntaje de `fidelidad`.
- **`fidelidad` e inciertos:** el puntaje de un archivo es el promedio pesado de las signals que le aplican (`llamadas`, `http`, `datos`, `entradas` pesan 2; `contrato`, `pantallas`, `efectos`, `errores` y `envoltura`, 1). `envoltura` solo aplica a un archivo que atiende endpoints HTTP en un lenguaje cuya envoltura FlowBrain no lee (`LEE_ENVOLTURA`): vale si un extractor declaró alguna, y si no es una falta con tarea para el agente. `efectos` mide las llamadas a sistemas externos que están clasificadas: una dependencia de terceros sin clasificar es una falta con tarea para el agente (clasificarla con un extractor `efectos` o quitarla). Un archivo sin ninguna signal es de fidelidad incierta: no tiene puntaje ni entra al promedio, con motivo `sin_nada` (el índice no vio símbolos) o `sin_relaciones` (vio código pero ninguna relación). `inciertos: true` los lista.
- **`funcionalidad`:** por id, sufijo (`billing` → `feat-billing`) o nombre. Endpoints que expone con el método que atiende cada uno, lo que consume (y de qué funcionalidad), tablas con su evidencia, relaciones y el dominio compartido con otras.
- **`recorrido`:** desde un endpoint (id, `MÉTODO /ruta` o `/ruta`; todos si coinciden varios) o un símbolo (`Clase.metodo`, `funcion`, `ruta#Simbolo`). Pasos `{n, simbolo, ev, toca?, aviso?, rol?, siFalla?, soloSiFalla?}` en orden de llamada; `toca` es `verbo destino`, con `(tabla sin página en el brain)` si la tabla existe en el código pero no tiene página. `siFalla`: lo que el paso llama solo si algo falla (`llama`, `ev` de la llamada, `rol`). Eso también se recorre, después del flujo del paso, con `soloSiFalla: true` en cada paso al que solo se llega así (dec. 265): lo que tocan cuenta para las relaciones del endpoint y para `impacto` (un «buscar o crear» que inserta en el `catch` escribe de verdad). Desde un endpoint, `envueltoPor` es su envoltura en orden, una línea por pieza (`nombre (rol, alcance) @ dónde se registra · code Símbolo`); desde el símbolo de una envoltura, `envuelveA` dice a qué endpoints envuelve.
- **`trazabilidad`:** la cadena de punta a punta que pasa por un nodo, en las dos direcciones y solo por relaciones de flujo; si el origen es un método (o un archivo con métodos), de un método a otro solo por las pilas de los recorridos que pasan por él (`enCaminosDe`: quién lo llamó hasta el dueño y lo que cuelga de él), así un ejecutor compartido no suma a todos sus llamadores; pasando por un endpoint o una pantalla deja de restringir (dec. 259) (`resumen` con las piezas por capa y los huecos por tipo, `cadena`, `aristas`, `huecos`, la lectura del camino principal con `transversal`, `nivel` y `atajos`). La red del MCP se arma con las mismas entradas que la del visor (dec. 263): `huecos` incluye cada llamada HTTP pendiente del índice y cada llamada sin resolver de un método de la cadena (`sin_resolver:`) y, con varios cerebros, cada llamada que atiende otro cerebro (`otro_cerebro:<cerebro>/<endpoint>`, por donde sigue la cadena consultando ese cerebro). El camino de error también se sigue: las piezas a las que solo se llega por él llevan `siFalla: true` (dec. 265), y `siFalla` lista lo que cada pieza llama solo si algo falla (`en`, `llama`, `ev`, `rol`) y `usadoSiFalla`, si el nodo es (o contiene) un manejador de errores, quiénes lo llaman cuando algo les falla. Un método de la cadena con rol `manejo_errores` lo lleva en `rol`, y la lectura del camino principal lo oculta como utilidad si no llega a datos; la regla de transversales queda para lo no clasificado. La envoltura tampoco es parte de la cadena: `envueltoPor` la lista aparte, agrupando los endpoints de la cadena con la misma (`endpoints`, `cadena` en orden, una línea por pieza), y `envuelveA`, si el nodo es (o contiene) el código de una envoltura —también por su nombre o su símbolo, `isAuthed`, `protectedProcedure`—, a qué endpoints envuelve (`total` y todos). En la red de flujo (`RED_FLUJO_JS`) van `envuelve` por endpoint y `envuelvePor` por método (`m:repo:ruta#Símbolo`) y por archivo; un método de la cadena que es código de una envoltura lleva `envoltura` (su rol) y se oculta como utilidad si no llega a datos.
- **`quien_llama`:** BFS inverso sobre `invoca` (sin tope de profundidad: hasta el último llamador; `profundidad` opcional para cortar); una clase incluye sus métodos. Por encima de un ejecutor genérico (una invocación con `despacho`) solo sigue a los llamadores cuya `liga` le pasa la clase por la que se llegó (o la encadena con `de`); una llamada que no dice nada de ese parámetro se sigue (dec. 259). Lo mismo `riesgo` e `impacto` sobre un símbolo. Devuelve las llamadas con la línea de cada una (`siFalla: true` si ocurre solo en el camino de error del que llama: así el impacto de un adaptador de errores llega a quienes lo usan), los endpoints alcanzados (por el método que los atiende), las funcionalidades dueñas del código alcanzado y las que consumen esos endpoints. El código de una envoltura (un middleware, una guarda) no lo llama nadie del repo: `envuelve` lista las piezas que registra, con su rol, dónde y a qué endpoints, que se suman a los alcanzados (y sus funcionalidades).
- **`riesgo`:** alcance de un cambio concreto. Entrada: `diff` (diff unificado) y/o `archivos` (`ruta` o `repo:ruta`), con `repo` opcional para las rutas. De cada archivo toma los símbolos cuyas líneas toca el diff (el archivo entero si no hay rangos): métodos y funciones; tipos, interfaces, enums y constantes; y una clase o un objeto solo si el cambio cae en una línea suya fuera de sus métodos (una propiedad, un decorador, la herencia). Sube por quienes los llaman (`invoca`) y quienes los nombran (`referencias`), en la misma búsqueda (`profundidad` 1–6, por defecto 4), y devuelve `cambia`, `usos` (quién nombra directamente cada tipo o constante cambiado, con su línea), `llamadores` (todo lo alcanzado que no cambió), `endpoints`, `pantallas` (las que dibujan un componente alcanzado o llaman a un endpoint alcanzado), `funcionalidades`, `tablas` (las que tocan directamente los símbolos cambiados), `otrosRepos` (repos que consumen esos endpoints por HTTP), y `decisiones` y `equipos` si los hay. `nivel` mide alcance, no probabilidad de error: `alto` si lo consume otro repo, alcanza 3 o más funcionalidades o cambia código que escribe en una tabla; `medio` si alcanza algún endpoint o pantalla, o 2 funcionalidades; si no, `bajo`. `motivos` lo explica. `avisos`: archivos fuera del índice, cambios que no caen en ningún símbolo (imports, código suelto de nivel superior, configuración), tipos o constantes cambiados que ningún símbolo indexado nombra (si se usan, es fuera del código analizado), repos cuyo índice no trae `referencias` (indexados con una versión anterior, o un parser que no las sigue: hay que reindexar) y llamadas sin resolver.
- **`deriva`:** diferencias entre lo que se llama y lo que se atiende, de un servicio (`nodo`) o de todos. `llamadasSinEndpoint`: llamadas cuya ruta ningún endpoint conocido atiende, con `existeConOtroMetodo` si la ruta existe con otro verbo HTTP. `llamadasAmbiguas`: coinciden con varios endpoints. `endpointsSinLlamadasDetectadas`: endpoints de servicios con algún consumidor indexado a los que nadie llama. `consumidoresIndexados` dice qué servicios llaman a cada uno; sin consumidores indexados no se listan endpoints sin uso. Las llamadas con URL armada en tiempo de ejecución no se analizan y se cuentan en `avisos`.
  Con varios cerebros cruza por los cruces del registro: `atendidasEnOtrosCerebros` (llamadas que atiende un endpoint de otro cerebro; no son deriva), `disputadasEntreCerebros` (coinciden con endpoints de más de un cerebro), `comunicadoCon`, y los consumidores de otros cerebros como `cerebro/servicio`. `llamadasSinEndpoint` queda con las que no atiende ningún cerebro comunicado.
  Compara campos: cada llamada unida a un endpoint, de este cerebro o de uno comunicado, contra el contrato del endpoint (`request`, `query`, `response` y sus `tipos`), con los `campos` de la extracción del lado que llama. `camposQueNoCoinciden` lista, por llamada (`ev` de la llamada, `evEndpoint` de donde se atiende, `cerebro` si es de otro), en `cuerpo` y `query`: `mandaYElBackNoDeclara`, `requeridosQueNoManda` y `opcionalesQueElBackRequiere`; en `respuesta`: `esperaYNoViene` (requeridos para quien llama) y `opcionalesQueNoVienen`; y en los tres `distintoNombre` (`playerId ↔ player_id`). Primero las que tienen requeridos que no se mandan o esperados que no vienen. `campos` resume cuántas llamadas unidas hay, cuántas se compararon (algún lado con forma de los dos lados), cuántas sin diferencias, y `noComparables` agrupa por lado y motivo lo que no se pudo comparar (la llamada no tipa la respuesta, manda un tipo sin campos, el back no declara el tipo o el contrato no tiene su forma), con los tipos y ejemplos: nunca cuenta como coincidencia. Se compara el primer nivel del objeto y por nombre; una unión del back junta los campos de sus partes. Los campos de las llamadas que llegan de otros cerebros se comparan en la deriva del cerebro que llama.
- **`paridad`:** compara dos servicios, `viejo` y `nuevo`. Para endpoints y para pantallas: `total` (cuántos de cada lado y cuántos migrados), `faltan` (están en el viejo y no en el nuevo), `soloEnNuevo` y `difierenEnTablas` (pares emparejados cuyas tablas leídas o escritas no coinciden). `tablasSinMigrar`: tablas que toca el viejo y el nuevo no. Empareja por método y ruta, sin importar el nombre de los parámetros ni mayúsculas, y descuenta un prefijo fijo de un lado si así coinciden más. No necesita índice de código, pero las tablas por endpoint salen de las relaciones finas.
  Con varios cerebros, cada lado puede estar en el suyo: `cerebro/svc-x`, o `cerebro` si tiene un único servicio con endpoints o pantallas. La respuesta suma `cerebros: {viejo, nuevo}`. Entre cerebros las tablas se comparan por nombre sin separadores ni mayúsculas (cada cerebro le pone su id a la página); no depende de la comunicación.
- **`infra`:** infraestructura de un nodo (`nodo`, opcional) filtrada por `texto` (opcional): `items` con `de`, `clase`, `nombre`, `detalle` y `ev`, y `endpoints`, `endpointsTotal` y `atiende` cuando los hay. Para un servicio suma lo del repo donde vive; para un repo, lo de sus servicios; para un endpoint, las piezas cuyas `endpoints` lo incluyen (si ninguna, lo avisa); sin nodo, todo el brain. `texto` busca también en los endpoints y en el símbolo que atiende. Con `texto`, `detalle` trae solo las líneas que coinciden. No necesita índice de código. Para una tabla, `impacto` trae además `columnas`.
- **`impacto`:** recorrido inverso del modelo de dependencias (ver el visor) desde una tabla, endpoint, servicio, externo o funcionalidad, con el porqué de cada afectado; para una tabla, además, `tocadaPor` (métodos que la leen o escriben). Si la pieza tiene decisiones (`decidido_por`) las trae en `decisiones`; `equipos` lista los equipos dueños (`pertenece_a`) de la pieza y de lo afectado. Con un símbolo de código responde como `quien_llama` (con `envuelve` si es el código de una envoltura). Con el nombre de una envoltura que no es un símbolo del repo (`cors`, `auth:sanctum`, una función escrita en el lugar), `tipo: "envoltura"`: los endpoints que envuelve, las funcionalidades que los exponen y las que los consumen. Con varios cerebros comunicados suma `enOtrosCerebros`: por cada cerebro que llama a un endpoint alcanzado, sus `funcionalidades` (con cuántas pantallas llegan), sus `pantallas` (con los endpoints y la evidencia) y `servicios` (llamadas que no salen de una pantalla; un solo salto: lo que siga se consulta en ese cerebro).

## 11. Varios cerebros

Un registro (`flowbrain.yaml` en una carpeta) agrupa hasta 8 cerebros. Cada cerebro es un brain como el descrito arriba, en su propia carpeta (por defecto, una subcarpeta con su nombre). Nada de lo que sigue se guarda en los grafos: se calcula al consultar.

- **`cerebros`:** `nombre` (minúsculas, números y guiones), `repos` (cada uno con `ruta`, relativa al registro o absoluta, e `id` opcional), `carpeta` y `descripcion` opcionales, y `curado` (por defecto `true`; con `false` las respuestas de ese cerebro llevan `sinRevisar: true`).
- **`comunicacion`:** pares `entre: [a, b]` con `activa`. Sin un par activo, dos cerebros no se ven.
- **`conexiones`:** `desde` y `hacia` como `cerebro/svc-id`, y `por` opcional (texto que debe estar en la base de la URL de la llamada: una variable o un host).
- **Respuestas con varios cerebros:** cada una lleva `cerebro`. Con vecinos comunicados puede sumar `otrosCerebros` (`cerebro`, `coincidencias`, `nodos`: algo que se llama exactamente igual que lo consultado) y `llamadoDesdeOtrosCerebros` (`total` y hasta 10 `llamadas` con `endpoint`, `cerebro`, `desde`, `ev` y, si las hay, hasta 3 `pantallas` que llegan a esa llamada: llamadas HTTP de otro cerebro a un endpoint nombrado en la respuesta).
- **Por consola:** con varios cerebros, `flowbrain search|traverse|contract|trace|feature|flow|screen|callers|impact|risk|drift|infra` agregan a su respuesta `cerebro` y las mismas anotaciones entre cerebros que el MCP; `parity` acepta `cerebro/svc-x` de cada lado.
- **`internas`:** llamadas que un servicio le hace a su propio servidor (traducciones, configuración, un archivo estático): `{ de: cerebro/svc-id, por? }`. Sin `por`, todas las de URL relativa (base vacía); con `por`, las que lo llevan en la base de la URL o al principio de la ruta. No se cruzan con ningún cerebro, no figuran en `deriva` como llamadas sin endpoint (se cuentan en `internasDelServicio`) y en la fidelidad del visor cuentan como unidas. Admiten `origen`, `evidencia` y `nota`, como las conexiones.
- **Archivos estáticos:** una llamada cuyo último segmento es un archivo de sitio (`.json`, `.js`, `.css`, `.svg`, `.png`…) solo se une a un endpoint que lo nombre literal: un parámetro de ruta (`/api/{token}`) no lo atiende. Vale dentro de un brain y entre cerebros.
- **Por paquetes:** un componente que un cerebro toma de un paquete que publica otro cerebro (por `paquete` y nombre) se une al nodo `componente` de ese cerebro, con las pantallas que lo dibujan; una dependencia declarada en un manifiesto hacia ese paquete une al servicio (o repo) con el dueño del paquete. No depende de `comunicacion`: un import nombra el paquete sin ambigüedad. Si dos cerebros publican el mismo nombre, no se une. En el visor son aristas `usa` y `depende_de` entre cerebros (y `usa` desde las funcionalidades de esas pantallas, para el impacto); en el MCP, `usadoEnOtrosCerebros` (pantallas y funcionalidades de otro cerebro que dibujan componentes de la respuesta, también en `impacto`), `usaDeOtrosCerebros` (componentes de otro cerebro que dibujan las pantallas de la respuesta) y `dependenDesdeOtrosCerebros`; en `conexiones`, `porPaquetes`.
- **Cruce:** una llamada HTTP pendiente de un cerebro (no se pudo unir a un endpoint propio) se une al endpoint de un cerebro comunicado con el mismo método y la misma ruta, o cuya ruta termina igual. Si coincide con varios, no se une y se cuenta como ambigua. Si el servicio que llama tiene conexiones declaradas hacia ese cerebro, solo se intenta contra los servicios declarados y, con `por`, solo con las llamadas que van por esa base. Cada cruce dice desde qué pantallas se llega a la llamada (el árbol de componentes y hooks de la pantalla, según `_build/files`); si no es de ninguna, queda a nombre del servicio.
- **Visor:** `flowbrain.html` en la carpeta del registro une los datos de todos los cerebros compilados; cada id va como `cerebro/id` y cada nodo lleva `c` (índice de su cerebro). Las relaciones entre cerebros son los cruces, agregados por (servicio que llama, endpoint que atiende).
- **Conexión declarada:** además de `desde`, `hacia` y `por`, admite `origen` (`persona`, por defecto, o `modelo`), `evidencia` (lista de `repo/ruta#Ln` o frases) y `nota`. El resumen de conexiones devuelve el `origen`.
- **Llamada disputada:** una llamada se cruza contra todos los cerebros comunicados con el suyo a la vez. Si coincide con un endpoint en más de uno y ninguna conexión declarada dice a cuál va, no se une a ninguno. Con una conexión que aplica (sin `por`, o con un `por` contenido en la base), solo se busca en los servicios declarados.
- **`flowbrain evidence`:** informe para decidir destinos, sin decidir nada. Por servicio que llama y base de URL: `llamadas`, `ejemplos`, `coincide` (servicios de otros cerebros con los que coincide por método y ruta, y cuántas `soloAhi`), `sinDestino`, `definiciones` (dónde se define cada identificador de la base) y `declaradas`; y `disputadas` por base. Lee los repos al correr; nunca abre archivos de entorno reales, solo los de ejemplo, y oculta el texto de las líneas que parecen llevar un secreto.
- **`conexiones`** (herramienta): por par de servicios, `llamadas`, `endpoints`, `pantallas` (cuántas pantallas distintas originan esas llamadas), `declarada`, `por` y `ejemplos`; `avisos` con las declaradas sin respaldo, las detectadas sin declarar y las ambiguas.

## 12. Lo que completa el índice de un brain

Además de las páginas y de lo que extraen los parsers, un brain puede tener, en su raíz:

- **`profile.md`:** cómo está hecho cada repo (framework, rutas, pantallas, llamadas; capas, endpoints, acceso a datos), con archivo y línea de ejemplo. Lo escribe quien estudia el repo; es lo que justifica cada extractor.
- **`extractors/<repo-id>/`:** programas que completan lo que los parsers no entienden. Reciben la ruta del repo, imprimen un JSON (`simbolos`, `invocaciones`, `referencias` con el mismo formato que `invocaciones` (`desde`, `hacia`, `linea`) hacia un tipo o constante que nombra, `endpoints` con un `handler` opcional que dice qué método los atiende, `llamadas` con un `host` opcional, `pantallas`, `navegaciones` con `desde` como símbolo o como ruta de la pantalla, `accesos` con `columnas`, `esquema` con las columnas vigentes de una tabla, `eventos` publicados o consumidos por su clave, `efectos` —llamadas a sistemas externos con `categoria`, `servicio`, `dependencia`, `llamada`, `host` y `env`, que reemplazan al efecto que el índice vio en esa línea—, `importa` entre archivos, y `componentes` y `usos` de una librería de interfaz, con `paquete` y `simbolo`; el nombre tiene que estar escrito en la línea citada; una invocación puede llevar `despacho` —`{ por, llamada?, abstracto? }`, en la del ejecutor genérico a cada implementación— o `liga` —`[{ por, a: ["archivo#Clase"] } | { por, de }]`, en la llamada al ejecutor—, que corrigen o completan lo que leyó el parser en esa llamada; `quitar` acepta `invocacion` con `archivo`, `desde`, `hacia` y `linea`) y corren en cada indexación, en orden alfabético. Son código del repo que se ejecuta (dec. 266): uno nuevo o cambiado no corre hasta que una persona aprueba su contenido (`flowbrain extractors` lista cada uno con su sha256 y su estado; `flowbrain extractors approve` guarda el hash en `_build/extractores-aprobados.json`, que no se versiona; `--approve-extractors` aprueba al indexar a mano). Desde `serve --sync` nunca corre uno sin aprobar. En macOS corren con `sandbox-exec` (sin escribir en el disco; pueden leerlo y lanzar procesos); donde no hay sandbox, además necesitan `FLOWBRAIN_EXTRACTORES_SIN_SANDBOX=1` o `approve --without-sandbox`. Uno bloqueado reusa su última salida aprobada, validada de nuevo, y el aviso llega a `coverage`, `index`, `sync` y `brains apply`. Cada dato cita archivo y línea reales, y la línea citada (o las 2 siguientes) tiene que contener lo que afirma: el nombre del símbolo, el destino de la invocación (o su `llamada`), la ruta, su último segmento, el método HTTP o el handler del endpoint, la tabla o su modelo del acceso, el nombre de la envoltura; una línea en blanco nunca vale. Lo que no se comprueba se descarta y se cuenta en `rechazados`. Todo lo que aporta un extractor sale con origen `extractor` (confianza 0,7, entre `parser` 0,9 e `inferido` 0,5). Un extractor también corrige lo que leyó un parser: su llamada reemplaza a las del parser en la misma línea, su pantalla con una ruta existente reemplaza el componente y las envolturas, su `esquema` reemplaza el que un parser leyó para esa tabla (la tabla o alguna columna tiene que aparecer en el archivo citado), y `quitar` (`tipo`: `llamada`, `pantalla`, `navegacion`, `endpoint`, `acceso`, `evento` o `efecto`, con `archivo` y `linea`, `ruta`, `metodo`, `tabla` o `nombre`) borra lo inventado; lo que sumó otro extractor no se toca. El informe de cada corrida queda en `_build/extractors/<repo>.json`.
- **`calls.yaml`:** casos sueltos resueltos a mano: `llamadas` entre métodos y `http` salientes. Una de `llamadas` en la línea de un despacho dinámico sin resolver (`despacho.por: ?`) reemplaza a sus candidatas. Una `http` reemplaza a las llamadas que haya en su línea; dos en la misma línea conviven.
- **`not-product.yaml`:** lo que no es código de producto (tests, configuración, scripts, generados): una lista `no_producto` de `entrada` (`repo-x:ruta`, archivo o carpeta), `motivo` (`test`, `config`, `script`, `generado` u `otro`) y `origen`. Lo que cubre no se lista en «Sin asociar» ni en `sin_asociar`, que dicen cuántos quedan ocultos. Se escribe desde el visor («No es de producto») o a mano; sacar la entrada lo deshace.
- **`checks.yaml`:** `controles` (`endpoint`, `pantalla`, `llamada`, `traza` de endpoint a tabla, `alcanza` de pantalla a llamada): hechos verificados que tienen que seguir saliendo.

**Colas.** Un evento une a quien publica y a quien consume por la cola (`publica_en`, `consume_de`); si cambia quien publica, el impacto llega a quien consume (y no a los demás que publican). Una cola sin página va como pendiente (`cola sin nodo`) y el borrador la propone. Una tabla del esquema sin página también se propone.

**Paquetes.** Además de `package.json` y `composer.json`, cualquier manifiesto conocido (`go.mod`, `pyproject.toml`, `requirements.txt`, `pom.xml`, `build.gradle`, `Gemfile`, `*.csproj`, `pubspec.yaml`, `Package.swift`, `Cargo.toml`, `mix.exs`) marca un paquete candidato; queda solo si el índice le encuentra algo. Un subdirectorio con su propio `.git` es otro repo y no se lee.

`flowbrain coverage` mide cuánto quedó conectado (pantallas con llamadas, llamadas con ruta, endpoints con método y que llegan a una tabla, accesos con columnas, `despachos` dinámicos y cuántos quedaron sin resolver: una variable que no se resuelve o una llamada a un ejecutor genérico que no dice qué le pasa; `fidelity` los cuenta como llamadas sin resolver del archivo, con una tarea para el agente), cómo anduvo cada extractor y qué controles fallan. Un acceso a una tabla puede llevar `columnas`: las que ese acceso lee o escribe. `caminoDeError` cuenta las invocaciones (`llamadas`), las del camino de error (`siFalla`), las piezas con rol `manejo_errores` (`manejadores`, `totalManejadores`) y los archivos con llamadas en un lenguaje cuyo camino de error FlowBrain no lee y que ningún extractor marcó (`sinLector`, con aviso); `fidelity` los mide con la señal `errores` (peso 1, solo en esos archivos) y una tarea para el agente. `envoltura` cuenta los endpoints HTTP (`endpoints`), los que tienen envoltura (`conEnvoltura`, `pct`), las piezas que más endpoints envuelven (`piezas`: `nombre (rol) evidencia: N endpoints`) y los archivos que atienden endpoints en un lenguaje cuya envoltura FlowBrain no lee y sin nada declarado (`sinLector`, con aviso; señal `envoltura` de `fidelity`).

