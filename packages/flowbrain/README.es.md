# FlowBrain

[English](https://github.com/NicoCroce/FlowBrain/blob/main/README.md) · **Español** · [Novedades de cada versión](https://nicocroce.github.io/FlowBrain/changelog/index.es.html)

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/hero-question.es.svg" alt="¿Qué entendió realmente la IA de tu proyecto? FlowBrain te lo muestra: funcionalidades, impacto, reglas y tests, con evidencia." width="100%"></p>

## ¿Alguna vez te preguntaste qué entendió la IA de todo tu proyecto?

Los agentes de código escriben más rápido de lo que cualquiera alcanza a revisar. Se suman funcionalidades, cambian reglas, se multiplican los tests, y al poco tiempo nadie sabe qué casos de uso están cubiertos de verdad. FlowBrain lo convierte en algo que podés **ver, verificar y corregir**:

- **¿Qué entendió la IA?** Cada funcionalidad, pantalla, endpoint, método y tabla, en un visor con mapa 3D. Cada dato apunta a la línea de código de donde salió.
- **¿Qué se rompe si cambio esto?** El impacto de un cambio entre funcionalidades, repositorios y servicios, antes de tocarlo.
- **¿Qué funcionalidades tiene de verdad mi producto?** FlowBrain las reúne desde el código y muestra cada una de punta a punta, de la pantalla a la tabla.
- **¿Qué casos de uso cubren mis tests y qué reglas cumple mi producto?** Para cada funcionalidad: sus reglas de negocio y de producto, el archivo que implementa cada regla y el test que la verifica, y las reglas que todavía ningún test verifica. La IA desarrolla tan rápido que muchas veces ni sabemos qué casos de uso está cubriendo. FlowBrain los deja a la vista.

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/hero-flow.es.svg" alt="Una funcionalidad de punta a punta: pantallas, endpoints, servicios, tablas y los tests que la verifican." width="100%"></p>

Empezá por la [guía](https://github.com/NicoCroce/FlowBrain/blob/main/docs/GUIA.md).

---

Grafo de conocimiento de un sistema de software, hecho para que un agente de código entienda el producto antes de tocarlo: qué funcionalidades tiene, qué pantallas las forman, qué endpoints llaman, qué métodos ejecutan, qué tablas tocan y **qué se rompe si algo cambia**, también entre repositorios y servicios distintos.

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/code-to-graph.svg" alt="Código disperso de un lado y un grafo ordenado del otro: cada funcionalidad con sus pantallas, endpoints, servicios y tablas." width="100%"></p>

- **Cualquier stack, diciendo cómo.** Los parsers leen TypeScript/JavaScript (React, React Native, Vue, Svelte, Astro, Next, Nest, Express…), PHP, OpenAPI, esquemas de base de datos e infraestructura. Los demás lenguajes (Go, Python, Java, C#, Ruby, Dart…) y los frameworks propios necesitan *extractores* del proyecto: un modelo estudia el repo y los escribe, vos los aprobás, y FlowBrain contrasta cada dato con la línea que cita. Lo que viene de un extractor queda marcado `extractor`, con menos confianza que lo que leyó un parser. La tabla de abajo dice qué recibe cada lenguaje.
- **Determinístico.** Ninguna consulta llama a un LLM. Todo dato cita su evidencia (`repo:path#Ln`).
- **Para agentes y para personas.** Servidor MCP, hooks de Claude Code, CLI y un visor HTML con mapa 3D.

## Qué responde

| Pregunta | MCP | CLI |
|---|---|---|
| ¿Qué hace esta funcionalidad de producto? | `feature` | `flowbrain feature <id>` |
| Esta pantalla, de punta a punta | `screen` | `flowbrain screen </ruta>` |
| Qué ejecuta un endpoint, paso a paso | `walk` | `flowbrain flow "POST /x"` |
| Qué se rompe si cambio esto (y de qué depende) | `impact` | `flowbrain impact <pieza>` |
| Qué tan riesgoso es este diff | `risk` | `git diff \| flowbrain risk --diff -` |
| Qué alcanza mi PR y qué otros PRs abiertos tocan lo mismo | (terminal y GitHub Action) | `flowbrain pr` |
| Quién llama a este método | `who_calls` | `flowbrain callers <Clase.metodo>` |
| Cómo se relacionan dos piezas, salto por salto | `path` | `flowbrain path <desde> <hasta>` |
| Qué capa depende de cuál, quién rompe las reglas del proyecto, ciclos de imports y archivos más usados | `architecture` | `flowbrain architecture [--check]` |
| Por dónde viaja un dato entre servicios | `trace` | `flowbrain trace --from <x>` |
| Qué recibe y devuelve un endpoint | `contract_of` | `flowbrain contract <nodo>` |
| Llamadas sin endpoint y endpoints sin uso | `drift` | `flowbrain drift` |
| Qué falta migrar de un servicio a otro | `parity` | `flowbrain parity <viejo> <nuevo>` |
| Cómo se construye y despliega | `infra` | `flowbrain infra` |
| Qué tiene que cumplir una funcionalidad, qué archivo lo cumple y qué test lo verifica | `specs` | `flowbrain specs [feat]` |
| Qué archivos no son de ninguna funcionalidad y a cuál conviene asociarlos | `unassigned` | `flowbrain unassigned [folder]` |
| Qué tan entendido quedó cada archivo (0 a 100), qué le falta y un plan para llevarlo a 100 | `fidelity` | `flowbrain fidelity [--plan]` |
| Qué llamadas cruzan entre cerebros | `connections` | `flowbrain connections` |
| Buscar un nodo / recorrer el grafo | `find_node`, `walk_graph` | `flowbrain search`, `flowbrain traverse` |

El impacto sigue la dirección de las relaciones (una tabla → los métodos y endpoints que la usan → las pantallas y funcionalidades que los llaman) y cruza de cerebro en cerebro, sin tope de saltos: cambiar una tabla de un servicio en Go (leído con un extractor) llega a la pantalla del front en Vue que, pasando por una API en Python, termina escribiendo en ella. Las respuestas grandes llegan por páginas (`budget_tokens`, 20.000 tokens por página por defecto): no se pierde nada y la primera dice cuántas hay.

Lo que el agente busca y no encuentra puede enseñarle tus palabras al grafo. `flowbrain searches on` guarda esas búsquedas de este proyecto (apagado por defecto, solo en tu máquina, nunca en el repo). Cuando el agente abre una pieza justo después de una, `flowbrain status` propone esa palabra como otro nombre de la pieza («reembolso» → Refunds), y `flowbrain searches accept <texto>` la escribe en su página. Nada se vuelve alias por su cuenta.

### Qué recibe cada lenguaje

| Lenguaje | Símbolos, llamadas, endpoints, accesos a tablas | Envoltura (middleware, guardas) y camino de error | Efectos externos |
|---|---|---|---|
| TypeScript / JavaScript (ESM y CommonJS) | parser: rutas de Express, Fastify, Koa, Hono y NestJS con sus prefijos de montaje, globales y de versión, handlers escritos en el lugar, rutas por archivo (Next, Nuxt, SvelteKit, Expo); Prisma, TypeORM, Sequelize, Mongoose, el driver de MongoDB, Drizzle, Knex, Kysely y SQL escrito a mano con sus columnas; entradas de colas, eventos y consola (`QUEUE`, `EVENT`, `COMMAND`). tRPC, GraphQL y server actions requieren extractor | parser / texto | parser |
| PHP | parser (parcial: sin namespaces, traits, facades ni `Route::resource`); comandos de consola, handlers de Messenger, jobs en cola y listeners de eventos como entradas | parser / texto (también el middleware en el constructor de un controlador) | parser |
| Python, Go, Java, Kotlin, C#, Ruby | **base sintáctica** (tree-sitter, sin modelo): símbolos, llamadas entre métodos resueltas por imports y tipos declarados (lo que no se puede resolver queda como hueco avisado, nunca como relación). Endpoints solos en FastAPI, Flask, Spring, ASP.NET (atributos y minimal APIs), chi, gin/echo/fiber y Rails (`routes.rb` con `resources`); entradas de Celery, `@RabbitListener`/`@KafkaListener`/`@Scheduled` de Spring y jobs de Rails. Accesos a tablas, despacho por mensaje, contenedores, otras entradas y capas: **perfil del proyecto** | camino de error por el árbol; envoltura por texto (grupos de Go con closures, permisos por defecto de DRF) | texto, en el método |
| Scala, Swift, Dart y otros | **requiere extractor** | texto, solo sobre lo que declaró un extractor | texto, colgados del servicio |
| Cualquier lenguaje | **perfil del proyecto** (`profiles/<repo>.yaml`): capas, endpoints, entradas, despacho, contenedor, accesos a datos y guardas como reglas declarativas, comprobadas en cada indexado; esquemas de base de datos (SQL, modelos de ORM), OpenAPI, infraestructura (Docker, compose, Kubernetes, Helm, Terraform, CI, serverless) y manifiestos | | |

El **perfil del proyecto** es lo que escribe el modelo después de estudiar un repo: reglas, no programas (comodines y plantillas sobre lo que la sintaxis ya dice). FlowBrain lo aplica en cada indexado sin modelo, dice qué encontró cada regla (`flowbrain profile`), marca lo que suma con origen `profile` y avisa en `status`, `coverage` y el MCP cuando queda viejo (una regla que deja de coincidir, dependencias nuevas, código que ninguna regla cubre). `flowbrain check --routes` compara el grafo con la lista de rutas del propio framework. Un archivo de código que ningún parser ni regla cubre se cuenta y se lista. Los extractores (el camino viejo, todavía soportado) son código del repo que corre al indexar: uno nuevo o cambiado no corre hasta que alguien lo aprueba (`flowbrain extractors approve`), nunca corre desde `serve --sync`, y fuera de macOS (donde no hay sandbox) necesita una aceptación explícita. El grafo solo ve los archivos que lista `git ls-files` (versionados, o nuevos y no ignorados).

## Instalación

Con el paquete publicado, parado en el proyecto:

```bash
npx @nicocroce/flowbrain install
```

Desde el código, requiere Node ≥ 20, pnpm y un agente de código que pueda correr comandos (Claude Code, Codex, OpenCode u otro): FlowBrain no trae ni elige un modelo, el análisis lo hace el que uses.

```bash
git clone <este-repo> flowbrain && cd flowbrain
pnpm install
cd /ruta/al/proyecto
pnpm -s -C /ruta/a/flowbrain flowbrain install "$PWD"
```

`install` deja el comando `flowbrain` en el PATH, los hooks de Claude Code y los comandos `/flowbrain-analyze`, `/flowbrain-study`, `/flowbrain-index`, `/flowbrain-features` y `/flowbrain-specs`, y los subagentes del análisis (para Claude Code, y para Codex y OpenCode si están instalados); crea `.flowbrain/` en el proyecto, pregunta dónde están los repositorios y si va un cerebro por repo o uno solo, indexa todo y deja el visor en `.flowbrain/flowbrain.html`. Al final imprime la línea del servidor MCP:

```bash
claude mcp add --scope user flowbrain -- flowbrain serve --sync
```

### El menú

Después, en cualquier proyecto (o en cualquiera de sus subrepos), alcanza con escribir:

```bash
flowbrain
```

En un proyecto sin configurar arranca un asistente que hace todo en orden: prepara la máquina, te muestra los subrepositorios que encontró (con su tecnología) para que elijas cuáles entran y cómo se agrupan, indexa, conecta el MCP y ofrece el análisis completo con el agente que elijas (Claude Code, Codex, OpenCode, u otro: te da el pedido para pegarlo). Si lo cortás, la próxima vez sigue desde el primer paso pendiente. Ya configurado, abre un menú en la terminal (flechas y Enter, o el número) con lo que se puede hacer ahí: configurar el proyecto (detecta los subrepositorios y arma los cerebros), analizarlo completo con el agente que elijas, reindexar, abrir el visor, ver el estado, conectar el MCP a un agente y actualizar FlowBrain. Las opciones dependen del estado: sin `.flowbrain/`, lo primero es configurarlo. Cada opción corre los mismos comandos que se pueden escribir a mano.

Si preferís una ventana, **`flowbrain app`** abre `http://localhost:4770` con todos tus proyectos: importás, cambiás de uno a otro y hacés lo mismo que en el menú. El análisis completo se abre en una consola.

Volver a correr `flowbrain install` actualiza. Detalle completo, instalación a mano y CI en [docs/INSTALACION.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/INSTALACION.md).

### En cada PR

Una GitHub Action deja un comentario en cada PR, que se actualiza con cada push: qué alcanza y qué otros PRs abiertos tocan el mismo código (git no los puede unir, los dos cambian una función, o uno cambia algo que el otro usa). Nunca hace fallar un PR por eso. Cómo configurarla, también para Bitbucket, en [docs/INSTALACION.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/INSTALACION.md#en-cada-pr-github-action).

## Cómo se completa un proyecto

El análisis completo lo hace **`/flowbrain-analyze`** (es lo que abre el menú, con Claude Code en Opus, Codex u OpenCode): un agente coordinador arma el plan con `flowbrain plan`, lanza en paralelo un subagente `flowbrain-study` por repo, reindexa cada cerebro una vez por ola, decide él mismo las conexiones (preguntándote todo junto), y después lanza un `flowbrain-features` por cerebro y un `flowbrain-specs` por tanda de funcionalidades. Cada subagente recibe solo su tarea y devuelve un resumen corto; si el agente no tiene subagentes, hace las mismas tareas una tras otra. Lo que el análisis no puede determinar leyendo el código no se adivina: cada agente lo escribe como una pregunta y, al final, el coordinador te las hace todas juntas. `flowbrain questions` las lista, junto con las conexiones entre servicios que ninguna persona confirmó, y `flowbrain questions ask` las recorre con vos en la terminal, de a una, sin ningún agente (el menú lo ofrece cuando termina el análisis). La respuesta la escribe FlowBrain: debajo de su pregunta, o como una conexión declarada con `origin: person`. Lo que no respondas se vuelve a preguntar en la próxima corrida. Los pasos, por separado, con Claude Code abierto en la carpeta del proyecto:

1. **`/flowbrain-study`**: el modelo estudia cómo está hecho cada repo, escribe sus notas (`repos/<repo-id>/notes.md`) y el **perfil del proyecto** (`.flowbrain/<cerebro>/profiles/<repo-id>.yaml`): reglas declarativas para lo que los parsers no ven, y controles (`repos/<repo-id>/checks.yaml`) que tienen que seguir cumpliéndose. `flowbrain profile test --repo <repo-id>` mide el perfil de un repo sin escribir el índice. Solo lo que ninguna regla puede decir va a un extractor. `flowbrain profile` y `flowbrain coverage` miden el avance.
2. **`/flowbrain-index`**: decide a qué servicio va cada llamada entre repos (por base de URL, configuración e infraestructura), te pregunta si cada relación que detectó es la que esperás antes de declararla, y la declara con evidencia.
3. **`/flowbrain-features`**: deduce las funcionalidades de producto, las explica y las une con sus pantallas, endpoints y tablas.
4. **`/flowbrain-specs`**: deduce de los tests y del código las especificaciones de cada funcionalidad (requisitos de negocio y de producto), con el archivo que las cumple y el caso que las verifica; quedan propuestas hasta que una persona las confirma.
5. **`flowbrain brains viewer`**: regenera el visor. Con **`flowbrain viewer --serve`** se abre en `http://127.0.0.1:4780` la pantalla Fidelidad deja corregir lo que le falta a cada archivo , la pantalla Especificaciones deja confirmar cada requisito y la pantalla Sin asociar deja sumar cada archivo suelto a su funcionalidad (esas pantallas solo escriben en `.flowbrain/`; pedirle al agente tests o arreglar la deriva edita el código del repo y corre sus tests).

<p align="center"><img src="https://raw.githubusercontent.com/NicoCroce/FlowBrain/main/docs/images/features-map.es.svg" alt="Mapa del producto: cada funcionalidad en el centro de sus pantallas, endpoints y tablas." width="100%"></p>

Todo lo que el modelo escribe queda en `.flowbrain/`, legible y versionable junto al proyecto; lo derivado (`_build/`, el visor) queda fuera de git.

## Estructura

| Paquete | Qué hace |
|---|---|
| `packages/core` | Esquema, compilación de páginas a `graph.json`, consultas, impacto y cruces entre cerebros |
| `packages/parsers` | Parsers (TypeScript, PHP, OpenAPI, esquema, infra), la base sintáctica de Python, Go, Java, Kotlin, C# y Ruby, el perfil del proyecto, extractores del proyecto e indexador |
| `packages/indexer` | Borradores de páginas a partir del código |
| `packages/mcp` | Servidor MCP |
| `packages/hooks` | Hooks de Claude Code (contexto en cada prompt, notas al cerrar la sesión) |
| `packages/viewer` | Visor HTML: catálogo, pantallas, trazas, especificaciones, sin asociar, impacto, contratos (cada endpoint con su entrada, salida, código y deriva), fidelidad y mapa 3D |
| `packages/cli` | Comando `flowbrain` y las guías de los comandos para el modelo |
| `packages/flowbrain` | Paquete npm publicable (un solo archivo armado con esbuild) |

Documentación: [docs/GUIA.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/GUIA.md) (qué entendió la IA y cómo verificarlo), [docs/CONTEXTO.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/CONTEXTO.md) (cuánto contexto usa y cómo acompaña el desarrollo), [SCHEMA.md](https://github.com/NicoCroce/FlowBrain/blob/main/SCHEMA.md) (contrato del grafo), [docs/PARSERS.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/PARSERS.md) (cómo sumar un parser), [docs/DECISIONS.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/DECISIONS.md) (cada decisión, con fecha y motivo), [docs/PRD.es.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/PRD.es.md).

## Qué tan exacto es, medido

`pnpm bench` indexa un proyecto chico pero realista por stack (`fixtures/bench/`), cada uno con su grafo esperado etiquetado a mano leyendo el código y con trampas a propósito (herencia, inyección por interfaz, despacho por bus, handlers en el lugar, prefijos de montaje, `any`, código muerto y relaciones que no existen), y compara. La CI falla si baja cualquier número. Son los números tal cual, precisión / recall (`·`: el stack no tiene esa relación; `—`: FlowBrain no afirmó ninguna). Lo que está bajo, y por qué, está en [docs/auditoria/pendientes.md](https://github.com/NicoCroce/FlowBrain/blob/main/docs/auditoria/pendientes.md).

Sin perfil del proyecto (lo que FlowBrain lee solo):

| Stack | endpoint | entrada | handler | llamada | si_falla | acceso | columna | http | envoltura | endpoint_tabla |
|---|---|---|---|---|---|---|---|---|---|---|
| ASP.NET Core | 1.00 / 1.00 | · | 0.70 / 0.70 | 1.00 / 0.65 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 0.60 | — / 0.00 |
| Express | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 |
| FastAPI | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.85 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 1.00 | — / 0.00 |
| Front + back | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 | · | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| Go | 1.00 / 1.00 | · | 0.83 / 0.83 | 1.00 / 0.80 | 1.00 / 0.50 | — / 0.00 | — / 0.00 | · | 0.89 / 1.00 | — / 0.00 |
| Laravel | 1.00 / 1.00 | 1.00 / 1.00 | 0.90 / 0.90 | 1.00 / 0.90 | 1.00 / 1.00 | 1.00 / 0.38 | — / 0.00 | · | 1.00 / 1.00 | 1.00 / 0.46 |
| NestJS | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.82 | · | 1.00 / 1.00 | 1.00 / 1.00 |
| Rails | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.75 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 0.17 | — / 0.00 |
| Spring | 1.00 / 1.00 | 1.00 / 0.67 | 1.00 / 0.88 | 1.00 / 0.93 | 1.00 / 1.00 | — / 0.00 | — / 0.00 | · | 1.00 / 1.00 | — / 0.00 |
| **All** | **1.00 / 1.00** | **1.00 / 0.88** | **0.93 / 0.92** | **1.00 / 0.89** | **1.00 / 0.90** | **1.00 / 0.34** | **1.00 / 0.28** | **1.00 / 1.00** | **0.99 / 0.91** | **1.00 / 0.32** |


Con el perfil del proyecto del fixture (`flowbrain-study` escribe uno por repo; fuera de TypeScript y PHP, los accesos a datos salen de ahí):

| Stack | endpoint | entrada | handler | llamada | si_falla | acceso | columna | envoltura | endpoint_tabla |
|---|---|---|---|---|---|---|---|---|---|
| ASP.NET Core | 1.00 / 1.00 | · | 0.70 / 0.70 | 1.00 / 0.76 | 1.00 / 1.00 | 1.00 / 0.93 | — / 0.00 | 1.00 / 0.60 | 1.00 / 0.79 |
| FastAPI | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.90 | 1.00 / 1.00 | 0.80 / 0.44 | — / 0.00 | 1.00 / 1.00 | 0.80 / 0.44 |
| Go | 1.00 / 1.00 | · | 0.83 / 0.83 | 1.00 / 0.95 | 1.00 / 1.00 | 1.00 / 1.00 | — / 0.00 | 0.89 / 1.00 | 1.00 / 0.89 |
| Laravel | 1.00 / 1.00 | 1.00 / 1.00 | 0.90 / 0.90 | 1.00 / 0.90 | 1.00 / 1.00 | 1.00 / 0.56 | — / 0.00 | 1.00 / 1.00 | 1.00 / 0.54 |
| Rails | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.75 | 1.00 / 1.00 | 1.00 / 0.87 | — / 0.00 | 1.00 / 0.17 | 1.00 / 0.44 |
| Spring | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 0.97 | 1.00 / 1.00 | 0.92 / 0.85 | — / 0.00 | 1.00 / 1.00 | 1.00 / 0.88 |
| **All** | **1.00 / 1.00** | **1.00 / 1.00** | **0.90 / 0.90** | **1.00 / 0.90** | **1.00 / 1.00** | **0.97 / 0.78** | **— / 0.00** | **0.97 / 0.81** | **0.98 / 0.66** |

Tipos de relación:
- `endpoint`: endpoints HTTP (método y ruta completa)
- `entry`: puntos de entrada que no son HTTP (cola, evento, comando, cron)
- `handler`: endpoint → el método que lo atiende
- `call`: llamadas entre métodos del repo
- `on_failure`: llamadas que solo ocurren en el camino de error
- `access`: método → tabla que lee o escribe
- `column`: método → columna que lee o escribe
- `http`: llamada del front → endpoint del back
- `wrapper`: endpoint → guarda o middleware que lo envuelve (con su rol)
- `endpoint_table`: endpoint → tabla a la que llega de punta a punta

## Versiones

Mientras FlowBrain sea 0.x, una versión minor (0.8 → 0.9) puede romper el contrato del MCP (nombres de herramientas, parámetros, forma de las respuestas) o el formato del índice. Cuando pasa, el CHANGELOG lo dice bajo **Incompatible**. El servidor MCP dice la versión de su contrato en sus instrucciones (`contract version N`). Los índices hechos por un FlowBrain anterior se detectan y se reindexan solos (`flowbrain sync`, o `serve --sync`).

## Desarrollo

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm bench          # precisión y recall contra fixtures/bench; falla si baja un número
pnpm bench:agent <preguntas.yaml> # el mismo agente con y sin FlowBrain; gasta plata, solo con --spend
pnpm build          # packages/flowbrain/dist/flowbrain.mjs
pnpm flowbrain help # la CLI desde el código, sin armar
```

Las pruebas usan proyectos sintéticos en `fixtures/` y en directorios temporales; ninguna depende de código real ni de la red.

## Licencia

[Apache-2.0](https://github.com/NicoCroce/FlowBrain/blob/main/LICENSE)
