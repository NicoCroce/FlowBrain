# Lo que queda abierto después de la fase 4

Fecha: 2026-11-30 (versión 0.12.0). Cada punto dice por qué sigue abierto y qué número del banco de verdad conocida (`pnpm bench`, `fixtures/banco/linea-base.json`) lo muestra. Precisión / recall; «base» es sin perfil, «perfil» con el `perfiles/api.yaml` del stack.

## Lo que el banco mide bajo

| Qué falta | Stack · relación (base) | Por qué sigue abierto |
|---|---|---|
| Handlers en el lugar fuera de TS: closures de Go (`r.GET("/x", func(c *gin.Context) {…})`), PHP (`Route::get('/x', function () {…})`) y lambdas de minimal API de C# (`app.MapGet("/x", () => …)`) | go · handler 0.83 / 0.83; laravel · handler 0.90 / 0.90; aspnet · handler 0.70 / 0.70 | La base sintáctica no crea símbolos sintéticos para funciones anónimas (TS sí, dec. 271). Hace falta el mismo símbolo `MÉTODO /ruta` en el lector de cada lenguaje y que el perfil lo use como handler. No es acotado: toca los tres lectores y la atribución de llamadas. |
| MediatR (`_mediator.Send(new XCommand())` → `XCommandHandler.Handle`) | aspnet · llamada 1.00 / 0.65 | No hay regla incluida de despacho para MediatR; un perfil del proyecto la puede declarar (`tipo: despacho`). Falta la regla incluida y su test. |
| `RequireAuthorization()` sobre un grupo de minimal APIs | aspnet · envoltura 1.00 / 0.60 | La envoltura de ASP.NET se lee por atributos; la cadena sobre `MapGroup` no se compone todavía. |
| `before_action … only:/except:` de Rails | rails · envoltura 1.00 / 0.17 | El lector de Rails registra el `before_action` pero no filtra por acción; sin filtro sería un falso positivo, así que no se emite. |
| `X.new(...).call` en Ruby | rails · llamada 1.00 / 0.75 | El receptor de una cadena con `.new` no se tipa en la base de Ruby. |
| `@EventListener` de Spring como entrada | spring · entrada 1.00 / 0.67 | No está entre las entradas incluidas de Spring (sí `@RabbitListener`, `@KafkaListener`, `@Scheduled`). |
| `@Qualifier` de Spring (dos implementaciones de una interfaz) | spring · llamada 1.00 / 0.93 | La inyección por interfaz con varias implementaciones queda como despacho sin resolver; falta leer el calificador. |
| Inyección por interfaz en Go (struct que guarda una interfaz y se arma en `main`) | go · llamada 1.00 / 0.80 y si_falla 1.00 / 0.50 | `UserService` guarda un `UserStore` (interfaz) que `main` arma con `NewPostgresUserStore`: sin seguir el valor desde `main` hasta el campo, `Get`, `Register` y su `FindByEmail` del camino de error quedan sin destino. El si_falla que falta es esa misma llamada. |
| El middleware global de gin (`r.Use(gin.Recovery())`) se aplica también a una ruta de `net/http` del mismo repo | go · envoltura 0.89 / 1.00 | Las dos reglas son por repo; separarlas pide saber qué servidor atiende cada ruta. |
| Tipos de PHP resueltos por nombre corto | laravel · llamada 1.00 / 0.90 | Fuera de rutas (dec. 296) los tipos de PHP se buscan por nombre corto; dos clases iguales en namespaces distintos se confunden. |
| Accesos de Eloquent (`$table`, relaciones, scopes) | laravel · acceso 1.00 / 0.38, endpoint_tabla 1.00 / 0.46, columna — / 0.00 | Solo se leen las cadenas estáticas; los accesos por relación (`$user->loans()`), scopes y `$table` propio quedan sin tabla. |
| Accesos a datos fuera de TS y PHP sin perfil | fastapi, go, rails, spring, aspnet · acceso, columna y endpoint_tabla en 0 (base) | Por diseño (dec. 284–285): la base sintáctica no adivina qué llamada es un acceso; lo declara el perfil. Con perfil: acceso 0.97 / 0.78 en total. Falta que la guía de estudio lo pida siempre y reglas incluidas para SQLAlchemy, GORM, JPA, EF Core y ActiveRecord. |
| Columnas del query builder de TypeORM | nestjs · columna 1.00 / 0.82 | `createQueryBuilder("a").select(["a.id", "a.patientId", "a.startsAt"])` no da columnas: el alias del builder no se une con la entidad ni las propiedades con su `@Column({ name })`. |

## Lo que el banco todavía no mide

- **Routers de DRF** (`DefaultRouter().register("x", ViewSet)`): Django por `urls.py` sí (dec. 296), los routers de DRF no.
- **El cliente de tRPC en el front** (`trpc.notes.byId.useQuery()`): los procedimientos son endpoints con recorrido (dec. 296), pero la llamada del front no se une al endpoint.
- **Kotlin:** no se pudo reproducir una cadena multilínea rota con la gramática actual; queda un test que fija el comportamiento.

## Hallazgos de los anexos C y E que siguen abiertos

Revisados contra las decisiones 262–305. Los acotados se cerraron en la dec. 306; estos piden más que un cambio chico.

| Hallazgo | Qué falta | Por qué no es acotado |
|---|---|---|
| C-A3b · resolución entre repos en `index` | Las llamadas se resuelven contra los contratos que hay en disco, en orden alfabético, y no se propagan a los repos que dependen de uno que cambió. | Hay que pasar la unión llamada → endpoint, acceso → tabla y evento → cola al `compile`. |
| C-C1c · base dinámica no ligada a su servicio | Una base que viene de una variable se une a un endpoint propio por sufijo. | Hace falta modelar qué base va a qué servicio (una conexión declarada o un prefijo aprendido) antes de aceptar una unión por sufijo. La dec. 306 corta el caso de una variable de un proveedor externo. |
| C-C2b · una relación curada rota aborta todo el `compile` | Una relación que nombra un nodo que ya no existe frena el compile. | Degradarla a `dudoso` sin motivo deja un vacío sin explicación: hace falta un canal de avisos del compile o un motivo en la arista (cambia el formato). |
| C-M1 · el verificador casi no degrada nada | Una arista sigue «verificada» aunque la línea que cita cambie. | Hay que guardar un fragmento o hash de lo citado y compararlo en `sync`. |
| C-M2b · acceso → tabla sin mirar a qué base pertenece | Plurales ingenuos y tablas de otra base con el mismo nombre. | Hay que resolver servicio → base → tablas y usar la pluralización de cada ORM. |
| C-M3b · tópicos de una constante de otro paquete o de una variable de entorno | El evento queda sin unir. | Hace falta resolver constantes entre paquetes; normalizar `ORDER_CREATED` contra `order.created` sería inventar (en el broker son nombres distintos). |
| C-A6c · endpoint → tabla no hereda el origen `extractor` de un paso intermedio | La arista sale con origen `parser` aunque la pase un extractor. | El recorrido tendría que llevar la procedencia de cada paso. |
| C-B5 · escala | Todo en memoria; algunos bucles cuadráticos. | La dec. 297 mide 2 003 archivos holgado; más allá pide un rediseño (almacenamiento indexado, memos). |
| C-B7b · ids atados a la ruta | Mover un archivo o renombrar una ruta pierde las relaciones curadas. | Hace falta una identidad estable o renombrados explícitos. |
| E-M3b · CI solo en Linux y sin `--provenance` | | Publicar desde Actions cambia el flujo del 2FA; Windows depende de E-M4b. |
| E-M4b · Windows: comillas POSIX, `#!/bin/sh`, `spawn` de un `.cmd` | | Hay que portar `init` y los lanzadores, y no se puede probar sin CI en Windows. |
| E-M9 · lógica central en JS dentro de strings con `new Function` | | Pasarla a TypeScript normal y empaquetarla. |
| E-B5 · posible XSS en el visor | | Sin navegador ni jsdom en los tests; hay que revisar las 57 asignaciones de `innerHTML`. |
| E-B4b · `typescript` como dependencia de ejecución (23 MB) | | Decisión de empaquetado. |
| E-A4b · `npm test` del pedido «test» corre código del proyecto con red | | Es lo que el pedido hace (dec. 269 lo documenta); cerrarlo pide un sandbox de red. |
