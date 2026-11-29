# Cambios

## Sin publicar

- El «Diagrama (2D)» de la trazabilidad se lee como el recorrido: los métodos van en columnas por nivel (controlador, servicio, caso de uso, repositorio…) y las flechas corren hacia la derecha de una columna a la siguiente, en lugar de un solo bloque de métodos con flechas cruzadas. Las piezas que llaman muchas otras se ocultan: un ejecutor compartido (un `executeUseCase`, un mediador) se reemplaza por una flecha punteada «vía …» de cada llamador a lo que el ejecutor llamó para él, y un adaptador o una utilidad que no llega a ningún dato queda como un «+N» en quien la llama. «Mostrar transversales (N)» las vuelve a dibujar. Al pasar el mouse sobre una pieza, o al elegirla, se ilumina su trazabilidad completa en el diagrama (todo lo que llega a ella, desde la funcionalidad y el endpoint, y todo lo que sale, hasta las tablas) y el resto de las piezas y flechas baja de opacidad.
- La ficha de un método trae un bloque por cada tabla que lee o escribe (él y lo que llama): sus columnas con «lee» o «escribe», cuántas de las del esquema («lee 4 de 15») y la grilla completa del esquema siempre a la vista, con las suyas primero y resaltadas. Cada bloque es una tarjeta como la de la tabla en el diagrama: «TABLA» en el color del cerebro y el nombre grande. El nombre de la tabla abre su ficha ya filtrada por ese método.
- La ficha de una tabla dentro de una traza tiene un chip por cada método de la cadena que la toca: elegir uno muestra solo lo suyo («getUnsignedDocuments lee 4 de 15»); con «Toda la cadena», cada columna marcada lleva el número de los métodos que la tocan. Elegir una tabla justo después de un método que la toca la abre filtrada por él.
- La herramienta `trazabilidad` del MCP lee el camino principal igual que el diagrama: marca cada pieza transversal (`shared_executor` o `utility`), da el nivel de cada método y los `atajos` de cada llamador a lo que un ejecutor compartido corrió para él. Es la misma función para el visor y el MCP.
- «En los cerebros (3D)» también oculta las piezas transversales: el archivo de un ejecutor compartido o de un adaptador de errores ya no se prende ni junta líneas, y cada llamador va directo a lo que el ejecutor llamó para él. «Mostrar transversales» en el diagrama las vuelve a prender en el 3D.

## 0.6.0 · 2026-11-29

- En el Mapa 3D, el panel izquierdo (búsqueda, qué se ve, relaciones, tamaño, impulsos, agrupar y etiquetas) se pliega como una barra lateral para ver el cerebro más grande: el botón con el ícono de barra lateral, arriba a la izquierda del lienzo, lo oculta y el lienzo toma el ancho. Plegado, se asoma encima del lienzo al pasar el mouse por el borde izquierdo o por el botón, o al llevarle el foco con el teclado, y se va al salir (Escape lo cierra). El mismo botón lo vuelve a fijar. Ctrl/⌘+B alterna, y el estado se recuerda en el navegador.
- Los ejecutores genéricos ya no abren caminos falsos. Una llamada sobre un parámetro tipado con una interfaz que implementan varias clases (`executeUseCase({ useCase })` → `useCase.execute()`, un `handler.handle()`, una estrategia, un bus de comandos) iba a todas las implementaciones, y cada endpoint que usaba el ejecutor aparecía leyendo y escribiendo las tablas de todos los demás. Ahora se resuelve por sitio de llamada: cada endpoint baja solo por el caso de uso que le pasa su servicio (un campo inyectado con su clase, `new X()`, encadenado si pasa por otro ejecutor); un `bus.execute(new X())` va al manejador registrado para `X`. Lo que no se puede saber queda como un paso con aviso y los candidatos, en vez de abrirlos todos. TypeScript y PHP lo hace el parser; Java, C#, Python, Go y el resto, un extractor del proyecto con `despacho` y `liga`.
- «Mostrar trazabilidad completa» y «Trazar desde acá» siguen solo los recorridos que pasan por el camino trazado: un método compartido por varios endpoints ya no muestra lo que hacen los otros.
- Cobertura y Fidelidad cuentan los despachos dinámicos sin resolver como huecos, con una tarea para el agente. Las guías del estudio, del análisis y de las especificaciones enseñan a detectarlos en cualquier tecnología y a completarlos con un extractor.
- En la trazabilidad, la ficha de una tabla marca las columnas que esa cadena lee y escribe: arriba, «Esta cadena escribe 2 de 15 columnas · lee 3»; en la grilla, las tocadas primero, resaltadas y con «escribe» o «lee»; una columna que la cadena toca y el esquema no tiene aparece marcada «no está en el esquema», y un acceso sin columnas detectadas se nombra con el camino para completarlo. «Quién la lee» y «Quién la escribe» muestran las columnas de cada método. La herramienta `trazabilidad` del MCP devuelve las columnas de cada acceso.
- Los accesos a tablas escritos un poco distinto de como los busca un extractor (`Modelo.findOne<Modelo>(`, una llamada partida en varias líneas) ya no se pierden: el índice aprende de los accesos que ya reconoce qué receptor va a qué tabla y suma las llamadas iguales que faltaban, sin columnas, para que Fidelidad pida completarlas.
- En «A revisar», «Ver los cambios» ya no desborda el panel del agente: el diff scrollea dentro de su recuadro y «Aceptar todo» queda a la vista.

## 0.5.0 · 2026-11-28

- Un solo botón **Agente** en la barra, como un carrito: un número (lo que hay por pedir más lo que hay por revisar) y un panel con tres etapas, «Por pedir», «Trabajando» y «A revisar». Reemplaza a la bandeja «Pedido (N)», al aviso «N borradores nuevos para revisar» y a la pestaña Borradores, que sigue como pantalla de detalle («Abrir la revisión completa»). Al mandar un lote el panel pasa solo a «Trabajando», y al terminar con algo nuevo, a «A revisar», donde se ven los cambios, se acepta, se descarta o se pide corrección sin salir de la pantalla en la que estás.
- En el Mapa 3D, «Mostrar trazabilidad completa» en cualquier nodo: la cadena de punta a punta que pasa por él (funcionalidad → pantalla → hook → endpoint → método → tabla), en las dos direcciones y entre cerebros, en dos vistas: «Diagrama (2D)», por defecto (una caja neón por cerebro con una columna por capa, saltos entre cerebros en dorado con su rótulo, arrastrar, rueda, «−», «+» y «Ajustar»), y «En los cerebros (3D)» (cada pieza en su lugar, el resto apagado y la cámara encuadrando los cerebros que toca). Al hacer clic en una pieza, su ficha: evidencia, funcionalidad, fidelidad, cuántas funcionalidades alcanza si cambia y lo propio de su tipo (columnas de una tabla, recorrido de un método, contrato de un endpoint…), con «Ver código», «Trazar desde acá» y «Pedir al agente»; lo que el grafo no tiene se dice que falta. Abajo, la lista con la evidencia `repo:ruta#Ln` de cada paso, los huecos y lo que quedó afuera. El MCP suma la herramienta `trazabilidad`.
- Los lotes con el agente, probados con un agente real: el agente encuentra la carpeta de cada repo y compila el cerebro correcto, en «Trabajando» lo que está corriendo va primero, y un lote cancelado ya no muestra un costo de US$ 0.000.

## 0.4.0 · 2026-11-27

- En Sin asociar, «Pedir» en cada archivo, «Pedir los N» en cada carpeta o «Pedir los N de la lista» lo suma a un panel «Archivos pedidos», con el costo estimado, igual que «Tests pedidos». «Pedir todos» lo manda en lote, en tandas de hasta 30 archivos por cerebro, y «Descargar .md» baja la lista entera para cualquier agente.
- El visor tiene un solo pedido al agente: la bandeja «Pedido (N)» en la barra superior, visible desde cualquier pantalla, y un panel que junta tests y archivos por asociar, con el costo estimado de cada tipo y el total. «Pedir todos» manda un lote por tipo. Lo que ya tenías pedido en cada pantalla se conserva.
- En Especificaciones, «Agrupar en casos de uso», «Escribir casos de uso» y las correcciones (casos marcados como mal y reglas que están mal) ya no abren un recuadro para copiar: se suman al mismo pedido y se mandan en lote con «Pedir todos». El agente solo puede editar las páginas de las funcionalidades, y el visor saca de la lista lo que quedó resuelto.
- En Fidelidad ya no hay planes para copiar: «Pedir» en cada archivo o «Pedir los N de la lista» (con las relaciones marcadas) lo suma al mismo pedido, y «Pedir todos» lo manda en lote. El agente solo puede declarar en la carpeta del cerebro (`calls.yaml`, extractores, páginas de tablas); al terminar cada tanda se reindexa y sale de la lista lo que ya no tiene las faltas pedidas.
- En Contratos, cada problema de la deriva (llamadas que nadie atiende, endpoints que nadie llama, campos que no coinciden) se suma al mismo pedido con «Pedir», o por sección con «Pedir los N». El agente arregla la llamada o declara su destino, y lo que se podría borrar lo propone en una nota: nunca borra nada. Un endpoint que nadie llama a propósito se marca «Sin uso a propósito» y sale de la deriva (también para el MCP); se deshace desde la misma pantalla.
- Pantalla nueva **Borradores** en el visor: lo que el agente dejó en `_drafts/` (funcionalidades, especificaciones, librerías, páginas técnicas y notas), con qué cambia cada uno frente a la página actual. «Aceptar» y «Aceptar todo» lo promueven como `flowbrain promote` (si el cerebro deja de compilar, se deshace y se ve el error), «Descartar» lo borra y «Pedir corrección» lo devuelve al agente con tu nota, desde el mismo pedido. La barra cuenta los pendientes y la bandeja avisa cuando un lote dejó borradores. Sin servidor, da los comandos de terminal.
- En Funcionalidades, la ficha tiene «Pedir descripción» (nombre de negocio y descripción, cuando faltan) y «Pedir casos de uso y especificaciones» (el mismo pedido que en Especificaciones: queda «✔ En el pedido» en las dos), y el catálogo «Pedir las N» para las que no tienen descripción. Sin funcionalidades, cada cerebro tiene «Pedir que proponga las funcionalidades». El agente solo escribe borradores en `_drafts/product/`, que una persona revisa y promueve.
- Al terminar un lote, cada ítem dice cómo terminó, igual en todas las pantallas: «✔ Resuelto por el agente» con lo que cambió (test nuevo, puntaje nuevo, archivo asociado, borrador para revisar) o «No lo pudo resolver» con el motivo que dio el agente y «Pedir de nuevo». Se ve en el panel y junto al botón de cada fila. El visor trae solo los datos nuevos, en la misma pantalla y scroll (ya no hace falta «Recargar para ver los cambios»), y la bandeja avisa si el lote terminó mientras mirabas otra pantalla.

## 0.3.0 · 2026-11-27

- En Sin asociar, cada recomendación dice qué tan segura es (alta, media o baja) y por qué, en el idioma del visor. Se puede filtrar por confianza, y «Aceptar las de confianza alta» asocia de una vez las más seguras, con confirmación.
- «Ver código» abre el archivo sin asociar debajo de su fila, sin ir al editor (con el visor servido).
- «Mandar al agente» manda los archivos sin asociar a Claude Code, que solo puede editar las páginas de funcionalidades y librerías de su cerebro y dejar borradores.
- El código compartido se asocia a una librería («Asociar a una librería…»), o se le pide al agente que la cree. A un archivo sin pista se le puede pedir una funcionalidad nueva, como borrador con casos de uso y especificaciones.
- «No es de producto…» marca un archivo o una carpeta (tests, configuración, scripts, generados) con su motivo y lo saca de la lista. La marca queda en `not-product.yaml`, sobrevive a reindexar y se deshace desde la misma pantalla. `sin_asociar` (MCP y `flowbrain unassigned`) cuenta lo marcado y suma la confianza de cada recomendación.
- «Abrir el visor» ya no reusa un visor que corre con una versión anterior de FlowBrain: levanta uno nuevo en el puerto siguiente y avisa dónde está el viejo para cerrarlo.

## 0.2.0 · 2026-11-27

- El menú (`flowbrain`) avisa cuando hay una versión nueva publicada y recomienda actualizar.
- «Actualizar FlowBrain» vuelve a registrar el servidor MCP con la versión nueva (`flowbrain setup --mcp`); si ya tenés la última, lo dice y no reinstala.
- «Analizar el proyecto completo» suma un cuarto paso: deduce las especificaciones de cada funcionalidad.
- Mientras desarrolla, el agente agrega casos de uso y especificaciones al borrador de una funcionalidad nueva y actualiza las de una que cambia.
- Contratos no se rompe con una llamada ambigua: lista los endpoints candidatos de cada llamada pendiente.

## 0.1.1 · 2026-11-25

- El README del paquete es el mismo del repo (inglés y castellano), con imágenes y links que funcionan en npm.

## 0.1.0 · 2026-11-24

Primera versión publicada, como `@nicocroce/flowbrain` (el comando es `flowbrain`).

- `flowbrain install`: configura el proyecto, detecta los repositorios, arma uno o varios cerebros, indexa y deja hooks y comandos de Claude Code.
- Parsers determinísticos para TypeScript/JavaScript (React, React Native, Vue, Svelte, Astro, Next, Nest, Express), PHP (Laravel, Symfony), OpenAPI, esquemas de base de datos e infraestructura (Docker, CI, Kubernetes, Helm, Terraform, serverless).
- Extractores del proyecto escritos por el agente y verificados por FlowBrain, para lo que los parsers no entienden.
- Servidor MCP (`flowbrain serve`) con 16 herramientas, más `conexiones` con varios cerebros.
- Varios cerebros en un proyecto con `flowbrain.yaml`: las consultas cruzan entre servicios.
- Visor web en localhost: mapa, funcionalidades, pantallas, contratos, especificaciones, impacto, fidelidad y pedido de tests en lote.
- Comandos de Claude Code `/flowbrain-study`, `/flowbrain-index`, `/flowbrain-features`, `/flowbrain-specs` y `/flowbrain-tests`.
- La gramática de PHP viaja como `.wasm` dentro del paquete: la instalación no compila nada nativo.
