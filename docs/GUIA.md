# ¿Qué entiende la IA sobre mi proyecto?

[English](GUIDE.md) · **Español**

Un agente de código que abre tu repositorio tiene que *adivinar* cómo funciona el producto: qué funcionalidades hay, qué pantallas las forman, qué endpoints llaman, qué tablas tocan, qué reglas cumplen. Adivina de nuevo en cada sesión, nunca te dice qué adivinó, y cuando se equivoca te enterás cuando algo se rompe.

FlowBrain convierte esa adivinanza en algo que podés **ver, controlar y corregir**. Lo que el agente entendió de tu proyecto queda escrito como un grafo de conocimiento, cada dato apunta a la línea de código de donde salió (`repo:path#Ln`) y lo revisás en un visor. Lo que confirmás queda confirmado; lo que corregís queda corregido. Desde ahí, el agente responde desde ese grafo verificado en lugar de volver a adivinar.

Esa es la potencia de la herramienta: **analizar qué entendió la IA, verificar si es correcto y volverla más determinística cada vez.**

## El ciclo

```
  Analizar ──► Ver ──► Verificar ──► Corregir ──► Analizar de nuevo (solo lo que cambió)
     ▲                                                   │
     └────────────── respuestas determinísticas ◄────────┘
```

1. **Analizar.** Los parsers leen el código (TypeScript/JavaScript, PHP, OpenAPI, esquemas de base de datos, infraestructura). Lo que un parser no entiende lo completa tu agente escribiendo *extractores*: programas chicos, propios del proyecto, que FlowBrain vuelve a correr en cada indexación y verifica dato por dato.
2. **Ver.** El visor muestra lo que se entendió: funcionalidades, pantallas, contratos entre servicios, reglas de negocio, impacto de un cambio y qué tan entendido quedó cada archivo (de 0 a 100).
3. **Verificar.** Lo recorrés y decidís: ¿esto está bien? Cada pantalla dice qué sigue incierto y por qué.
4. **Corregir.** Las correcciones se guardan como archivos dentro de `.flowbrain/` (versionables, revisables en un PR). Una regla se puede fijar con un test.
5. **Responder siempre igual.** Ninguna consulta llama a un LLM. El agente (por el servidor MCP) y vos (por la CLI o el visor) reciben la misma respuesta, con la misma evidencia, cada vez.

## Por dónde empezar: escribí `flowbrain`

En la carpeta del proyecto, o en cualquiera de sus subrepositorios:

```bash
flowbrain
```

- **La primera vez:** arranca un asistente que hace todo en orden. Prepara la máquina, te muestra los repositorios que encontró (con su tecnología) para que elijas cuáles entran y cómo se agrupan en *cerebros* (uno por repo o uno para todo), los indexa, conecta el servidor MCP y ofrece el análisis completo con el agente que elijas (Claude Code, Codex, OpenCode u otro: te da el pedido para pegarlo). Si lo cortás a mitad, la próxima vez sigue desde el primer paso pendiente.
- **Ya configurado:** un menú en la terminal (flechas y Enter, o el número de la opción) con lo que se puede hacer ahí:

| Opción | Qué hace |
|---|---|
| Configurar / actualizar este proyecto | Detecta los subrepositorios, arma los cerebros e indexa todo. |
| Analizar el proyecto completo | Corre el análisis completo con el agente que elijas: estudia cada repo, la comunicación entre servicios, las funcionalidades y sus especificaciones. |
| Reindexar | Vuelve a correr parsers y extractores y regenera el visor. |
| Abrir el visor | Lo sirve en `http://127.0.0.1:4780` para ver y corregir lo que se entendió. |
| Ver estado | Repos al día, conteos y huecos conocidos de cada cerebro. |
| Conectar un agente (MCP) | Registra el servidor MCP en Claude Code, Codex u otro cliente. |
| Actualizar FlowBrain | Instala la última versión y vuelve a registrar el MCP con ella. La cabecera del menú avisa cuando hay una nueva. |

Cada opción corre los mismos comandos que se pueden escribir a mano (`flowbrain --help` los lista todos). El menú, la ayuda y los archivos que crea FlowBrain están en inglés; el castellano está disponible como segundo idioma.

### O la aplicación, con todos tus proyectos: `flowbrain app`

Abre `http://localhost:4770` con todos los proyectos que tienen FlowBrain en tu máquina. Desde ahí:

- **Abrís** el visor de cualquiera y pasás de uno a otro con el selector del encabezado, sin levantar nada.
- **Importás** una carpeta. Si ya tiene `.flowbrain/` se suma como está; si no, te muestra los repositorios que encontró, elegís cuáles entran y los indexa. También busca todos los proyectos que haya dentro de una carpeta que indiques.
- **Hacés lo mismo que en el menú:** reindexar, ver el estado, responder preguntas, conectar un agente y actualizar.
- **Analizás el proyecto completo:** la app abre una consola con el agente que elijas, donde te pregunta y te pide permisos.

Cuando FlowBrain cambia o hay una versión nueva, aparece un botón en el encabezado para reiniciar o actualizar.

Cuando el código cambió después del último índice, el encabezado de cada proyecto lo dice, con el botón **Reindexar**: lee el código de nuevo, sin IA, y te deja en la misma pantalla.

En **Agente → Historial** queda cada pedido hecho desde el visor: qué pediste, qué respondió, qué archivos cambió con su diff y si aparecieron commits. Se guarda en tu carpeta de usuario (`~/.config/flowbrain/history`), nunca en el proyecto.

En el encabezado de cada proyecto, *Volver a…* retrocede paso a paso por donde viniste, a la misma altura de cada pantalla.

Se instala como aplicación desde el navegador (en Ajustes dice cómo) y, si querés, arranca con la computadora. Solo la puede abrir tu máquina. Quitar un proyecto de la lista no borra nada de su carpeta. El menú de la terminal sigue igual: usá el que prefieras.

## Las preguntas que podés hacer

Cada pregunta tiene respuesta en el visor (para vos), en el servidor MCP (para tu agente) y en la CLI.

| Pregunta | En el visor | Herramienta MCP | CLI |
|---|---|---|---|
| **¿Qué entiende la IA sobre mi proyecto?** | *Funcionalidades* (el producto, como lo ve la IA) y *Fidelidad* (qué tan entendido quedó cada archivo) | `feature`, `fidelity` | `flowbrain feature`, `flowbrain fidelity` |
| ¿Qué funcionalidades cree que tiene el producto? ¿Está bien la lista? | *Funcionalidades*: una tarjeta por funcionalidad, con su código, tablas, endpoints y tests | `feature` | `flowbrain feature <id>` |
| ¿Qué **no** entendió? | *Fidelidad* (dónde se corta la cadena y qué hacer) y *Sin asociar* (archivos que no son de ninguna funcionalidad) | `fidelity`, `unassigned` | `flowbrain fidelity --plan`, `flowbrain unassigned` |
| ¿Qué reglas de negocio cree que cumple el producto? ¿Son ciertas? | *Especificaciones*: cada caso de uso con sus reglas, el archivo que cumple cada una y el test que la verifica | `specs` | `flowbrain specs [feature]` |
| ¿Cómo funciona esta pantalla de punta a punta? | *Pantallas*: de dónde se llega, qué la envuelve, qué llama en el back | `screen` | `flowbrain screen </ruta>` |
| ¿Qué servicios se hablan? ¿Hay alguna llamada rota? | *Contratos*: llamadas que nadie atiende, endpoints que nadie llama, campos que no coinciden | `drift`, `contract_of` | `flowbrain drift`, `flowbrain contract` |
| ¿Qué se rompe si cambio esto? | *Impacto*: todo lo que depende de una pieza, directa o indirectamente, entre cerebros | `impact`, `who_calls` | `flowbrain impact <pieza>` |
| ¿Qué tan riesgoso es este diff? | — | `risk` | `git diff \| flowbrain risk --diff -` |
| ¿Cómo se conecta todo? | *Mapa 3D* | `walk_graph`, `find_node` | `flowbrain traverse`, `flowbrain search` |

## Cómo verificar, pantalla por pantalla

- **Funcionalidades.** Leé cada tarjeta: ¿el nombre es el que usa tu equipo? ¿La descripción es lo que hace? ¿Tiene el código correcto? Arriba se cuentan las que no tienen descripción o tests, para saber por dónde empezar.
- **Fidelidad.** Cuánto podés confiar en lo que FlowBrain dice de cada funcionalidad. De las relaciones que el índice vio en su código (llamadas, pedidos HTTP, tablas, recorridos de endpoints, tipos de respuesta, pantallas), cuántas siguió hasta la otra punta: «203 de 212» son 9 huecos. La misma funcionalidad en varios cerebros es una sola fila, con su cadena de la pantalla a los datos. Al abrirla, cada hueco dice qué no podés dar por cierto, en qué línea está, en qué endpoints y pantallas se nota y quién lo resuelve. La consola y el MCP dan además un puntaje de 0 a 100 por archivo, para ordenar el trabajo. Cada hueco dice quién usa ese código; si la llamada va a un servicio de afuera, «Es un servicio externo» lo saca de los huecos; «Explicar funcionalidad» copia un prompt para tu LLM. Arriba de todo, «Resolver todo con el agente» dice cuánto cuesta y pide confirmación.
- **Especificaciones.** Cada caso de uso está escrito con reglas en llano (de negocio y de pantalla), cada una con el archivo que la cumple y el test que la verifica. Si algo no es lo que hace el producto, marcalo *«Esto está mal»* con un comentario: el agente lo corrige. Si una regla no tiene test, *pedí el test*: el agente lo escribe, lo corre y vuelve con uno de cuatro resultados (verificada, faltaba el test, la regla está mal o el código no la cumple, que va a desarrollo). FlowBrain nunca cambia el código de producción. La pestaña *Pruebas* de una funcionalidad y de un caso de uso muestra lo mismo, con los mismos botones. La pestaña *Pruebas* de cada funcionalidad muestra además lo que ya existe y ningún caso de uso nombra: tests, endpoints y pantallas. *«Pedir que los vincule»* hace que el agente los una a los casos que hay o diga que son técnicos; nunca crea casos nuevos. En cada regla, el archivo que la cumple y el test que la verifica se abren ahí mismo, con solo sus líneas, igual que en la pestaña *Pruebas* de un cambio; seleccionando líneas se le pide al agente que las cambie en la rama activa de tu carpeta.
- **Sin asociar.** El código que FlowBrain ve y no sabe de qué parte del producto es: cuánto del total tiene dueño, qué es cada archivo (de una funcionalidad, compartido, sin uso a la vista, solo reexporta), quién lo usa y qué hacer. La configuración y el arranque, en cualquier lenguaje, van aparte en una línea plegada y no cuentan; «Es de producto» devuelve uno a la lista. «Ordenar todo con el agente» los asocia, y «Explicar funcionalidad» copia un prompt para tu LLM. Van por carpeta, cada uno con la funcionalidad recomendada, el motivo y su confianza (alta: sus endpoints o los archivos que lo usan, con una ganadora clara; baja: solo vecinos de carpeta o casi un empate; media: el resto). Se filtra por confianza. Con `flowbrain viewer --serve`, un clic asocia un archivo, «Aceptar las de confianza alta» las asocia en lote después de confirmar cuántas y «Ver código» muestra el archivo. «Pedir» (en cada archivo), «Pedir los N» (en una carpeta, contando lo que dejan los filtros) y «Pedir los N de la lista» arman una lista, como «Pedir el test» en Especificaciones: vive en el mismo panel lateral, «Archivos pedidos», que se abre y se cierra junto al título y se recuerda en este navegador. Ahí se quitan archivos de a uno o se vacía la lista, se elige proveedor y modelo, se ve el costo estimado, y «Pedir todos» manda solo lo que está en la lista como un lote, en tandas de hasta 30 archivos por cerebro y repo, con permisos acotados a las páginas del cerebro y a `_drafts/`; ves «X de N tandas», se cancela entero con «Cancelar todo» y al terminar cada archivo dice «✔ Resuelto por el agente» o «No lo pudo resolver» con el motivo y «Pedir de nuevo», en el panel y junto a su botón, y la página trae sola los datos nuevos (como en todas las pantallas del pedido). «Descargar .md» baja la lista entera, para cualquier agente con acceso a los repos; en la página estática, o sin agente, es el camino. «Proponer funcionalidad nueva» y «Crear librería» siguen como pedidos aparte, que se abren junto al archivo o a la lista que los pidió. El código compartido se asocia a una librería (`lib`) o se pide «Crear librería»; lo que no tiene pista se pide como «Proponer funcionalidad nueva» (borrador en `_drafts/product/`) o se marca «No es de producto» (archivo o carpeta, con su motivo, en `not-product.yaml`), que deja de listarse y se deshace desde «Marcados como no de producto».
- **Contratos.** Lo que un servicio llama y nadie atiende, y lo que se atiende y nadie llama: integraciones rotas y endpoints que se pueden borrar. También, cuánto avanzó una migración de un servicio a otro.
- **Borradores.** Lo que el agente (o `flowbrain draft`) dejó en `_drafts/` para revisar: funcionalidades, especificaciones, librerías, otras páginas técnicas y notas (`flowbrain-note`), con el mismo filtro que las demás pantallas. No tiene pestaña: se llega desde el botón «Agente» («Abrir la revisión completa»), y su título lleva el mismo número que la etapa «A revisar». Cada uno muestra qué cambia frente a la página actual (página nueva, o campo por campo y sección por sección). Con `flowbrain viewer --serve`: «Aceptar» lo promueve como `flowbrain promote` (si el cerebro deja de compilar, se deshace y te muestra el error) y recarga el visor con lo nuevo; «Aceptar todo» hace lo mismo con la lista filtrada; «Descartar» lo borra (pregunta antes, no se deshace); «Pedir corrección» lo devuelve al agente con tu nota, en el mismo pedido de las demás pantallas. En la página estática, la pantalla da los comandos de terminal.
- **El pedido al agente, igual en todas.** Todo lo que se pide (tests, casos de uso, archivos por asociar, faltas de fidelidad, deriva, descripciones, correcciones de borradores) va a una sola lista, en el botón «Agente» de la barra superior. Funciona como un carrito: lleva un solo número (lo que hay por pedir más lo que hay por revisar) y su panel tiene tres etapas, cada una con su número: «Por pedir» (proveedor, modelo, costo estimado, «Pedir todos», «Descargar .md», «Vaciar la lista»), «Trabajando» (el avance de cada tanda y «Cancelar todo»; lo que está en curso no suma al número) y «A revisar» (los borradores, con «Ver cambios», «Aceptar», «Descartar», «Pedir corrección» y «Aceptar todo», y las reglas para decidir de Especificaciones). Al mandar un lote, el panel pasa solo a «Trabajando»; si al terminar dejó algo nuevo para revisar, pasa a «A revisar». Recuerda la etapa abierta. En la página estática, «Por pedir» sigue funcionando con el .md y «A revisar» explica que hay que abrir el visor desde el menú. Al terminar un lote, cada ítem dice cómo terminó, en el panel y junto a su botón «Pedir» de la pantalla: «✔ Resuelto por el agente» con lo que cambió (el test nuevo, el puntaje nuevo, el archivo asociado, el borrador para revisar) o «No lo pudo resolver» con el motivo que dio el agente y «Pedir de nuevo». La página trae sola los datos nuevos (espera si estás escribiendo) y vuelve a la misma pantalla, filtros y scroll; si el lote terminó mientras mirabas otra cosa, el botón «Agente» lo avisa. «Cerrar el resumen» borra esas marcas. La lista de proveedores muestra los agentes que encuentra en tu máquina: Claude Code y cualquiera que hable el [Agent Client Protocol](https://agentclientprotocol.com) (OpenCode, Gemini CLI, GitHub Copilot, Cursor, Qwen, goose, Kimi y otros; Codex necesita `npm install -g @agentclientprotocol/codex-acp`), cada uno con sus modelos. Uno que no reconoce se agrega en `~/.config/flowbrain/agents.json`: `{ "mi-agente": { "name": "Mi agente", "command": "mi-agente", "args": ["acp"] } }`.
- **Cambios.** Todo lo abierto en tus repositorios: ramas, worktrees y PRs, de GitHub y de Bitbucket por igual (necesita `flowbrain viewer --serve`). Al abrir uno ves su diff, los casos de uso y reglas que toca, qué reglas no tienen test, la cobertura de lo que cambió y su mapa: para cada caso de uso, el camino de la pantalla a los datos, con los pasos que cambian y las reglas sin test. Te dice qué falta para aprobar; se aprueba en GitHub o Bitbucket. Pruebas abre con los *tests que ya existían* y este cambio altera, cada uno con su diff: decí si sigue valiendo. En el código de una regla podés seleccionar líneas y pedirle el cambio al agente: lo hace en tu carpeta, sin commitear, y solo con esa rama activa. Los tests corren solo después de que confirmás el comando exacto; si algo falla, podés pedirle al agente que arregle el código, sin tocar los tests. En un monorepo, un cambio se analiza en cada paquete que indexa un cerebro.
- **Impacto.** Elegí una pieza y mirá todo lo que depende de ella. Sirve para planificar un cambio, revisar un PR o estimar el riesgo antes de tocar algo compartido.

Cada lista vacía o recortada dice por qué y ofrece el siguiente paso: una pantalla vacía nunca es un error mudo.

## Por qué se vuelve más determinística

- **Evidencia, no opiniones.** Cada dato cita `repo:path#Ln`. Si la línea se mueve o desaparece, el dato queda marcado.
- **Extractores, no respuestas sueltas.** Lo que el agente aprendió de tu proyecto es código (`.flowbrain/<cerebro>/extractors/`) que corre en cada indexación, con controles (`checks.yaml`) que tienen que seguir cumpliéndose.
- **Un extractor que falla no vacía el mapa.** Se sigue usando su último resultado bueno, y `flowbrain status`, los comandos que indexan y la pantalla Fidelidad dicen cuál falló y por qué. Los extractores de un mismo repo pueden compartir archivos de su carpeta (`_lib.mjs`, `lib/`); aprobarlos cubre también esos archivos.
- **Un camino falso es peor que un hueco.** Un ejecutor genérico (un `executeUseCase`, un bus de comandos, un mediator, un handler o una estrategia que recibe la implementación por parámetro) no lleva a todas sus implementaciones: cada endpoint baja solo por la que le pasa su llamador. Lo que el parser no puede resolver queda como aviso, con los candidatos, y la cobertura y la fidelidad lo cuentan como hueco para completarlo con un extractor, en cualquier lenguaje.
- **Las correcciones son archivos.** Lo que confirmás o corregís en el visor se escribe en `.flowbrain/`, se revisa en un PR como cualquier cambio y sobrevive a la reindexación.
- **Reglas fijadas con tests.** Una regla con test deja de ser una interpretación: si el código deja de cumplirla, el test lo dice.
- **Ningún LLM en las consultas.** El servidor MCP, la CLI y el visor leen el mismo grafo. El agente deja de recorrer tu repositorio con grep y abre el archivo justo que necesita.

Cuanto más verificás, menos tiene que adivinar el agente.

## Para seguir

- [README](../README.es.md): qué responde FlowBrain y cómo está hecho.
- [CONTEXTO.md](CONTEXTO.md): cuánto contexto usa y cómo acompaña el desarrollo.
- [INSTALACION.md](INSTALACION.md): instalación, configuración a mano y CI.
- [SCHEMA.md](../SCHEMA.md): el contrato del grafo.
- [PARSERS.md](PARSERS.md): cómo sumar un parser.
