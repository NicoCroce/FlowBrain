# Auditoría F: la interfaz gráfica (el visor)

Repo: `/Users/nicolascroce/Personal/my-brain` (HEAD `0034ecf`, fase 4 hecha, camino a 0.13.0). Fecha: 2026-11-30.
Alcance: `packages/viewer/src/*.ts` (el `flowbrain.html` autocontenido: Funcionalidades, Pantallas, Mapa 3D con su
trazabilidad en Diagrama 2D y 3D, Especificaciones, Sin asociar, Impacto, Contratos, Fidelidad, Borradores, panel del
agente y la ficha técnica `#/n/<id>`). Es la última auditoría del informe del 2026-11-29: las anteriores (A–E) miraron
el análisis de código y dejaron la interfaz para el final.

Cómo leer las marcas:
- **[V]** visto por mí en el navegador (Chrome sin cabeza por `scripts/changelog/cdp.mjs` y el navegador del panel).
- **[L]** leído en el código, con `archivo:línea` (líneas de antes del arreglo).
- **[S]** sospecha: razonable, no confirmada.

Y la clase de cada hallazgo:
- **Defecto**: está mal y hay una sola respuesta correcta. Todos los defectos de esta lista se arreglaron, con test cuando
  se podía, y se verificaron en el navegador (salvo los de la sección 3, que dicen por qué no).
- **Decisión de diseño**: hay más de una respuesta razonable. No se aplicaron: están en la sección 4 con opciones, qué
  gana y qué pierde cada una y mi recomendación, para que elija el usuario.

---

## 0. Cómo se probó

Tres proyectos, cada uno con el `flowbrain.html` generado por la versión de este commit:

| Proyecto | Qué es | `flowbrain.html` | Nodos del mapa |
|---|---|---|---|
| Ejemplo | `scripts/changelog/sample.mjs` en el scratchpad: tienda + catálogo + envíos (TS y PHP), tres cerebros | 0,93 MB | 78 |
| gestDoc | real, tres cerebros (`app`, `design`, `server`); reindexado con `brains apply --approve-extractors` (los extractores habían cambiado de huella con la fase 4) | 3,7 MB | 1.524 |
| Grande | copia de `~/Personal/Gloouds/.flowbrain` en el scratchpad, reindexada contra los clones (solo lectura), siete cerebros | 46,7 MB (47,0 MB después de los arreglos) | 10.037 |

Las capturas que quedan en el repo (`docs/auditoria/interfaz/`) son solo del proyecto de ejemplo. Recorrí cada vista y
cada ficha en castellano e inglés, en 1366 × 860 y en 390 × 844 (teléfono), con la consola abierta
(`cdp.mjs check`: sin errores ni excepciones en las ocho vistas de los tres proyectos, antes y después). El tema claro no
existe: la página declara `color-scheme: dark` (`viewer.ts:191`) y se ve igual con el sistema en claro (ver D2).

### Mediciones de rendimiento (Chrome 1.5x sin cabeza, MacBook)

| Medida | Ejemplo | gestDoc | Grande |
|---|---|---|---|
| HTML | 0,93 MB | 3,7 MB | 47,0 MB (45,9 MB son el JSON `datos`) |
| `DOMContentLoaded` (servido o `file://`, ya en caché) | 0,07–0,22 s | 0,21 s | 0,9 s |
| Cambiar de vista (hasta el siguiente cuadro) | 6–72 ms | 3–48 ms | 1–112 ms (Sin asociar e Impacto, las más pesadas) |
| Escribir en un buscador (peor tecla) | 16–19 ms | 19–38 ms | 20–108 ms (Impacto el peor) |
| Mapa 3D, cuadros por segundo (lo que se ve al abrir) | 60 | 60 | 54 |
| Buscar «a» en el 3D y ver las 9.738 coincidencias | — | — | 2 ms + 16 ms |
| Abrir la trazabilidad completa de una tabla | — | — | 73 ms |
| Memoria JS | — | — | 116 MB |

De qué está hecho el JSON del grande: `funcionalidades` 14,1 MB (13 MB son recorridos expandidos), `cruzado` 7,9 MB,
`mapa3d` 7,2 MB (aristas 4,4 MB), `edges` 5,8 MB, `codigo` 3,5 MB, `nodes` 3,5 MB. Usable hoy; el peso es D4.

### Tres preguntas reales, cronometradas en el ejemplo

- **«¿Qué toca `POST /checkout`?»** Mapa 3D → escribir «checkout» → elegir el endpoint (la ficha ya dice «Recorrido de
  punta a punta · 3 piezas» y las tablas a las que llega) → «Mostrar trazabilidad completa» abre el Diagrama 2D con las 15
  piezas, capas y profundidad. Cuatro acciones. Igual de corto desde Funcionalidades → la ficha → «Cómo está construida».
- **«¿Qué se rompe si cambio la tabla `Pago`?»** Impacto → «Pago» → la lista por tipo, con profundidad y el camino de
  cada una («se atiende con postReembolso, que usa pagos…»), y «Copiar como lista». Dos acciones. No se puede filtrar
  por capa (D7).
- **«¿Qué no entendió FlowBrain de este proyecto?»** Fidelidad: cobertura 77,3, confianza 88, el eslabón que falta y
  qué hacer, archivo por archivo. Antes de los arreglos un archivo con puntaje 0 por imports que no resuelven (los huecos
  de lectura de la fase 4) no mostraba dónde se cortaba (F6). Lo que el visor todavía no dice: si el perfil del proyecto
  quedó viejo y los avisos generales del índice (D6).

---

## 1. Resumen

| Clase | Cantidad | Estado |
|---|---|---|
| Defectos | 25 | 25 arreglados y verificados (F1–F25) |
| Defectos fuera del visor, vistos al auditarlo | 3 | arreglados en el índice (sección 3, dec. 313–315) |
| Decisiones de diseño | 15 | para el usuario, sin aplicar (D1–D15) |

Lo más importante que se arregló: el visor ya muestra lo que las fases 0–4 agregaron y no se veía (origen `perfil` con
su nombre, confianza al lado de la cobertura en la ficha, «solo si falla» y envoltura en todas las fichas, los huecos de
lectura en Fidelidad y las llamadas sin resolver en la trazabilidad, como el MCP), no recorta listas en silencio, el
Diagrama 2D se usa con teclado y cambia de idioma, y los números de la misma ficha coinciden.

---

## 2. Defectos (todos arreglados)

### Datos de las fases 0–4 que el visor no mostraba o mostraba mal

**F1. [V] La ficha del Mapa 3D daba dos números distintos para «conexiones».** Ejemplo → Mapa 3D → buscar
«POST /checkout» → la ficha: «9 usos en código · **7** conexiones · 2 hijos» y, dos líneas abajo, «Conexiones por
cerebro · **8**». La línea cuenta piezas distintas (`n.deg`, `viewer-3d.ts:104`); el plegado, relaciones
(`n.adj.length`, `viewer-3d.ts:1004`), y dos piezas unidas por dos relaciones cuentan doble. *Arreglo:* el plegado usa
la misma cifra y, si hay más relaciones que piezas, lo dice: «Conexiones por cerebro · 7 (8 relaciones)» [V].

**F2. [V] El buscador del Mapa 3D recortaba en silencio, no distinguía cerebros y se escondía sin decir nada.** Grande →
buscar «a»: se ven 6 de 9.738 sin aviso (`slice(0, 6)`, `viewer-3d.ts:1150`). gestDoc → buscar «certificates»: «Mis
licencias · Funcionalidad» aparece dos veces, una por cerebro, sin decir cuál es cuál. Buscar «zzzz»: la caja
desaparece (`classList.toggle("oculto", !xs.length)`). *Arreglo:* «N coincidencias», las 6 más usadas y «Ver las N»
(todas, con scroll; 16 ms para 9.738 en el grande), el cerebro de cada resultado con su color, y sin coincidencias un
texto que dice que se busca también en los tipos apagados y dónde mirar [V].

**F3. [V] El Diagrama 2D no cambiaba de idioma.** Ejemplo → trazabilidad de `POST /checkout` → EN → ES: las columnas
seguían en inglés («FEATURES 1», «Depth 1 above the start») y el resto de la página en castellano. El diagrama se arma
una vez y no escuchaba el cambio de idioma (`viewer-traza.ts:157`). *Arreglo:* se rearma al cambiar de idioma, sin
moverse [V].

**F4. [V] Las columnas del 2D, en singular en castellano y en plural en inglés** («FUNCIONALIDAD 1» / «FEATURES 1»,
`CAPAS_TZ`, `viewer-3d.ts:1042`). *Arreglo:* plural en los dos («FUNCIONALIDADES», «HOOKS Y COMPONENTES»…) [V].

**F5. [L] Una pieza unida por el perfil del proyecto salía como «Inferido (perfil)».** `verificadoTxt`
(`viewer-traza.ts:673`) solo conocía `curado`, `parser` y `extractor`; lo demás caía en «Inferido (…)», que es el origen
de menos confianza (0,5) cuando el perfil vale 0,8. La ficha técnica (`viewer-mapa.ts:453`) mostraba el id crudo
(«perfil», «inferido») en los dos idiomas. *Arreglo:* los seis orígenes con su nombre en las dos fichas («Lo unió una
regla del perfil del proyecto», «Leído con patrones de texto»…); test en `traza-visor.test.ts`.

**F6. [V] Fidelidad: un archivo que solo fallaba en la lectura mostraba la cadena toda en gris.** gestDoc → Fidelidad →
`eslint.config.js`, puntaje 0: «Pantalla › HTTP › Endpoint › Llamadas › Datos › Externos», todo «no aplica», y abajo
«1 import that should go to a file of the repo and do not resolve». La señal `lectura` (huecos de lectura por archivo,
fase 4) no estaba en ningún eslabón (`CADENA`, `viewer-fidelidad.ts:58`); tampoco `envoltura` ni `errores`. Un puntaje
bajo sin «ahí se corta» es un vacío mudo. *Arreglo:* eslabón «Lectura» primero, la envoltura en «Endpoint» y el camino
de error en «Llamadas»; ahora sale «Lectura 0/2» en rojo [V]. Test en `fidelidad-visor.test.ts`.

**F7. [V] Fidelidad mostraba el markdown del motor tal cual.** Mismo lugar: «check the \`paths\`/\`baseUrl\` of the
tsconfig» con las comillas invertidas a la vista. *Arreglo:* lo que va entre comillas invertidas se muestra como
código [V]. (Que esos textos estén en inglés es D5.)

**F8. [L] Los pasos que solo corren si algo falla no se marcaban fuera de la trazabilidad.** `soloSiFalla` no aparecía
en todo el visor: en Funcionalidades → «Cómo está construida» (`viewer-producto.ts:339`) y en la ficha técnica
(`viewer-mapa.ts:464`) un `TRPCErrorAdapter.adapt` se veía como un paso más del flujo. *Arreglo:* chip «⚠ solo si falla»
con su explicación, como la insignia del diagrama. Verificado en gestDoc, `GET /api/certificates.getCertificatesByCompany`
[V].

**F9. [L] La ficha técnica del endpoint no tenía envoltura.** El mismo endpoint mostraba sus seis piezas de middleware en
la ficha de la trazabilidad y ninguna en `#/n/<id>` (Impacto → abrir una pieza → «ficha técnica»). *Arreglo:* sección
«Envoltura», en orden, con rol, alcance y «del perfil» cuando la declaró una regla; vacía, dice por qué [V].

**F10. [L] La ficha técnica mostraba la capa con su id** («logica», «otros», `viewer-mapa.ts:466`). *Arreglo:* el mismo
nombre que en el resto («Lógica», «Sin capa») [V].

**F11. [L] La trazabilidad del visor solo tenía los huecos HTTP.** `redFlujo()` (`viewer-3d.ts:479`) armaba los huecos
con la deriva; las llamadas entre métodos que el parser no resolvió (`estructura.sinResolver`) no llegaban, y por MCP
`trazabilidad` sí (`huecosDelIndice`, `core/src/trazabilidad.ts:727`). La ficha además decía para todo hueco «ningún
endpoint atiende esa ruta» (`viewer-traza.ts:820`). *Arreglo:* `simbolosDelVisor` manda `sinResolver` (core,
`engine/codigo.ts`), el visor los suma a la cadena con su propio texto («el parser no supo a qué método llama: el
recorrido puede seguir por ahí»). En el grande, una traza de `usuarios` pasa de 0 a 20 huecos con línea [V]. Test en
`core/test/codigo.test.ts`.

**F12. [L] La ficha de la trazabilidad no mostraba la confianza, y pintaba la fidelidad con otros tramos.**
`fidelidadHtml` (`viewer-traza.ts:687`) mostraba solo la cobertura, verde desde 90 y con una variable `--ok` que no
existe; Fidelidad pinta verde desde 80. Un archivo con 85 salía amarillo en un lado y verde en el otro. *Arreglo:* los
tramos y colores de Fidelidad, y la confianza al lado («confianza 72», con su reparto por origen en el título) [V]. Test
en `traza-visor.test.ts`.

### Topes y vacíos

**F13. [L] La ficha de la trazabilidad recortaba listas en silencio.** `slice(0, N)` sin aviso en «Navega a» y «Llega
desde» (14), «Expone» (14), Infraestructura (6, y 4 detalles), las líneas de cada falta (6), Casos de uso (8), Pantallas
de una funcionalidad (12), las columnas por llamador (12, con «…») y las tablas de columnas (40), y con «y N más» pero sin
forma de verlos en «Quién lo usa», «Llamadas en el código», «Recorrido» (18 pasos), campos que no coinciden (8) y toda
lista de piezas (`listaIds`, 10–12). *Arreglo:* todas completas (la ficha ya tiene scroll); un test impide que vuelva un
`slice(0, N)` a ese código. `topes.test.ts` sigue pasando.

**F14. [V] «Huecos en la cadena» cortaba en 30 sin poder ver el resto, y sin huecos desaparecía.** `viewer-3d.ts:1084`.
*Arreglo:* «Ver los N», como las capas de la misma ficha; sin huecos, «Ninguno registrado» con lo que eso significa y
dónde está lo que el índice no leyó [V].

**F15. [V] «Tablas a las que llega» mostraba 12** y para el resto proponía elegir un endpoint. *Arreglo:* «Ver las N»
[L]. (El ejemplo no tiene más de 12; el código es el mismo de F14.)

**F16. [V] Un chip de la ficha partía la palabra al medio.** Ejemplo → ficha de `POST /checkout` → «Quién lo llama»:
«confirmarCheckou / t» (`word-break: break-word` en `.tz-fx-v`). *Arreglo:* el chip ocupa a lo sumo el ancho de la
columna y corta con «…», con el nombre completo en el título [V].

**F24. [L] Una funcionalidad sin pantallas decía solo «ninguna»** (`viewer-traza.ts:1106`). *Arreglo:* dice las tres
causas posibles (no tiene front, el front no está indexado, sus pantallas no están asociadas) y adónde ir.

**F23. [L] El impacto de un símbolo sin llamadores no mencionaba al framework** (`viewer-mapa.ts:360`), que es lo primero
que avisa `quien_llama` desde la decisión 301. *Arreglo:* el mismo motivo que el MCP (listener, subscriber, handler
registrado por decorador o por nombre).

### Mismo dato, otro nombre

**F17. [L] Capas y verbos con nombres distintos según la vista.** «Datos e integraciones» en Funcionalidades y «Datos»
en el resto (`viewer-producto.ts:327`); `lee_de` era «lee» en Impacto y en Funcionalidades y «lee de» en el 3D; a la
ficha técnica le faltaban `navega_a`, `pertenece_a`, `contiene`, `decidido_por` y `expone` (salían crudos); el 3D
reemplazaba solo el primer guion bajo del verbo en castellano. *Arreglo:* «Datos» y «lee de» en todas, los verbos que
faltaban, todos los guiones bajos.

**F25. [L] El mismo recorte del recorrido, con dos explicaciones.** Funcionalidades: «recortado para que se pueda leer»;
3D: «se cortó por profundidad o cantidad de pasos». Es el mismo `truncado`. *Arreglo:* el texto del 3D en los dos, con
el comando para verlo completo.

**F18. [L] El resumen de la trazabilidad en castellano decía «1 piezas» y números sin separador**
(`viewer-3d.ts:1090,1098`), en inglés ya estaba bien. *Arreglo:* plural y `num()`.

### Teclado y accesibilidad

**F19. [V] Las cifras que filtran no respondían al teclado, y al filtrar el foco se iba al principio.** Contratos → Tab
hasta «llamadas que nadie atiende» → Enter: nada. Tienen `role="button" tabindex="0"` (`viewer-filtros.ts:36`) pero solo
Especificaciones atendía Enter. Y como la vista se repinta entera, el foco volvía a `<body>`. *Arreglo:* todo lo que se
presenta como botón sin serlo se activa con Enter o Espacio (una sola vez; si la pantalla ya lo atendió no se repite) y,
al filtrar, el foco vuelve al mismo control [V]. Tests en `interfaz.test.ts`.

**F20. [V] El Diagrama 2D no se podía usar con teclado.** Las cajas son `<g>` que solo responden al puntero; los botones
de zoom tenían `aria-label="−"` y `"+"`; el `<svg role="img">` no tenía nombre. *Arreglo:* cada caja es un botón (Tab la
alcanza, se ilumina su camino, el diagrama se corre si quedó afuera, Enter abre la ficha, borde claro con el foco),
«Alejar», «Acercar» y un nombre que explica cómo se usa [V].

**F21. [L] El borde que ensancha el panel de detalle no se alcanzaba con teclado** (`#m3-asa`, `viewer.ts:701`).
*Arreglo:* enfocable, con flechas e Inicio.

### Rendimiento

**F22. [L] Búsquedas lineales repetidas.** `porArchivo` de Fidelidad recorría todas las filas por consulta
(`viewer-fidelidad.ts:94`), y el pedido la llama por ítem: O(n²) con miles de archivos. `nombreDe` de la trazabilidad
filtraba todos los nodos por hueco (`viewer-3d.ts:1082`). `verificadoTxt` calculaba algo que no usaba
(`viewer-traza.ts:672`). *Arreglo:* un índice por archivo, el índice de la traza que ya existía y fuera el código
muerto. En el grande no se notaba (lo medido en la sección 0 ya era así); con pedidos de miles de archivos sí.

---

## 3. Defectos vistos al auditar que no son del visor (arreglados después, dec. 313–315)

Eran del índice, no de la interfaz. Se arreglaron en el mismo commit, a pedido de quien coordina:

1. **[V] gestDoc, `app`: 13 archivos en 0 por 24 «imports del repo que no resuelven».** No era el alias del `tsconfig`
   (se leía bien): 23 iban por un alias hacia el paquete de al lado del monorepo (otro cerebro) y 1 era un `../../` que
   salía de la raíz. El parser los contaba como del repo sin mirar adónde apuntaban. Arreglado (dec. 313): 24 → 0
   imports, 13 → 0 archivos en 0, promedio 89,5 → 99,6.
2. **[V] gestDoc, columnas que no son columnas** («ASC», «as», «model»): las leía el parser del `order` de Sequelize.
   Arreglado (dec. 314), con el caso sumado al banco: 23 → 0 columnas falsas; además el `include` ahora suma la tabla
   que lee (178 → 233 accesos).
3. **[L] Contratos detectaba un índice viejo comparando el texto de un aviso**, y la regex confundía otro aviso.
   Arreglado (dec. 315) con un dato del motor (`campos.reposSinCampos`).

---

## 4. Decisiones de diseño (sin aplicar; para elegir)

Cada una con opciones, qué gana y qué pierde, y mi recomendación marcada con ★.

### D1. Colores que significan dos cosas [V][L]

Hoy: el segundo cerebro es dorado (`COLOR_C[1] = "#F5B94A"`, `viewer-3d.ts:78`), el mismo dorado de los saltos entre
cerebros y de la insignia «solo si falla»; `cors` y `seguridad` comparten color en la envoltura; los chips de capa usan
los colores de los tipos de nodo (Interfaz = endpoint, Dominio = funcionalidad, Datos = tabla); con 9 cerebros o más los
colores se repiten (`i % 8`). Tienda verde y Tablas verde conviven en el 3D. Captura:
`interfaz/d1-paleta-cerebros-y-saltos.webp` (envíos en dorado).

| Opción | Gana | Pierde |
|---|---|---|
| A. Reservar el dorado para «salto / falla» y sacarlo de la paleta de cerebros; colores propios para capas y roles ★ | un color, un significado; se aprende una vez | cambia el color del segundo cerebro en los proyectos que ya lo conocen |
| B. Dejar la paleta y diferenciar por forma (saltos con trazo doble, capas con contorno) | no cambia nada conocido | sigue la confusión a simple vista; más reglas de dibujo |
| C. Paleta de cerebros generada (tonos equiespaciados, sin repetir con muchos) + A | escala a 20 cerebros | colores menos «elegidos»; más trabajo |

### D2. Tema claro [V]

Hoy solo hay tema oscuro (`color-scheme: dark`), también con el sistema en claro. Nada se rompe.

| Opción | Gana | Pierde |
|---|---|---|
| A. Seguir oscuro ★ (por ahora) | cero costo; el 3D y el neón del 2D están pensados para fondo oscuro | quien trabaja en claro tiene un salto de brillo |
| B. Seguir al sistema (`prefers-color-scheme`) | natural | hay que rehacer los colores del canvas 3D y del 2D (están fijos en el código), y duplicar la verificación de contraste |
| C. Switch manual en la cabecera + sistema por defecto | control | B más un control más en una cabecera que ya no entra en teléfono |

### D3. Ventana angosta y teléfono [V]

Hoy a 390 px la cabecera ocupa 340 px (ocho enlaces, vista, idioma y agente en tres filas) y el Mapa 3D queda debajo de
todo el panel izquierdo: para ver el mapa hay que bajar una pantalla y media. A 800 px el botón «Agente» ya pasa a otra
fila. Nada queda cortado ni hay scroll horizontal. Captura: `interfaz/d2-mapa-3d-en-telefono.jpg`.

| Opción | Gana | Pierde |
|---|---|---|
| A. Menú plegable para las secciones bajo 900 px; en el 3D, el mapa primero y los paneles como solapas debajo ★ | el mapa se ve al entrar; la cabecera baja a una fila | trabajo de CSS y un estado más |
| B. Solo el menú plegable | barato | el 3D sigue debajo del panel |
| C. Dejarlo: el visor es para controlar desde una computadora | cero costo | quien lo abre desde el teléfono lo ve mal |

### D4. Peso del HTML en proyectos grandes [V]

47 MB en el grande; carga en 0,9 s en esta máquina, pero se duplica: `edges` y `mapa3d.aristas` son casi las mismas
aristas en dos formatos, y `funcionalidades` lleva los recorridos expandidos (13 MB) aunque `features.json` ya los guarda
como grafo compartido desde la decisión 304.

| Opción | Gana | Pierde |
|---|---|---|
| A. Recorridos como grafo compartido también en el HTML, y una sola lista de aristas ★ | ~40 % menos sin cambiar nada visible; mismo archivo único | tocar cómo el visor arma redes y recorridos (con los tests actuales como red) |
| B. Comprimir el JSON (gzip + `DecompressionStream`) | ~85 % menos con poco código | necesita un navegador moderno; no baja la memoria; el HTML deja de ser legible |
| C. Con `viewer --serve`, cargar los datos por partes | el archivo chico | dos formas de abrir el visor; el `flowbrain.html` suelto sigue pesado |
| D. Dejarlo | nada | crece con el proyecto |

### D5. Textos del motor en inglés con el visor en castellano [V]

Las tareas de Fidelidad, los motivos de Sin asociar, los avisos de Contratos, los huecos de la trazabilidad y los avisos
de los pasos salen del core en inglés, también con el visor en castellano. Fue decidido así en la decisión 214 («para
tenerlos en castellano, el motor tendría que devolver los dos idiomas»). Lo listo porque en Fidelidad es la mitad del
texto de cada fila.

| Opción | Gana | Pierde |
|---|---|---|
| A. Dejarlo (dec. 214) | un solo texto, el mismo que lee el modelo | la pantalla en castellano mezcla idiomas |
| B. Que el motor devuelva un código y datos, y que el visor arme el texto en su idioma (como ya hace Sin asociar con `senales`, dec. 214) ★ | el visor en un idioma; el MCP no cambia | trabajo en el core por cada clase de falta (~25 textos) |
| C. El motor devuelve los dos idiomas | simple para el visor | duplica textos en el core y en los datos |

### D6. Perfil del proyecto, su vigencia y los avisos del índice [L]

Nada de esto llega al visor: si el perfil quedó viejo (reglas que dejaron de coincidir, código que nada cubre), los
`stacks` reconocidos, los avisos de `fidelidad`/`coverage` (archivos sin capa, perfil, inciertos) que el MCP sí da.
Para «¿qué no entendió FlowBrain?» es la pieza que falta.

| Opción | Gana | Pierde |
|---|---|---|
| A. Un bloque arriba de Fidelidad, «Cómo se leyó este proyecto»: stacks, perfil por repo con su estado y los avisos ★ | todo en la pantalla que responde esa pregunta | Fidelidad se alarga |
| B. Una pantalla nueva «Índice» | lugar propio | una sección más en una cabecera llena (D3) |
| C. Una marca en la cabecera («perfil viejo») que lleva a A o B | se ve desde todas las vistas | por sí sola no explica |

### D7. Filtro por capa en todas las vistas [L]

Hoy filtran por capa Fidelidad, Sin asociar y el Diagrama 2D (que lo comparte con el 3D de la traza). Impacto (lista
y detalle) y el Mapa 3D general no. El MCP `impacto` resume por capa.

| Opción | Gana | Pierde |
|---|---|---|
| A. Capa en Impacto (lista y detalle), con el mismo control que Fidelidad y Sin asociar ★ | «qué se rompe en la capa de datos» en dos clics; mismos filtros en todas | un filtro más |
| B. También en el Mapa 3D general | coherencia total | el 3D ya tiene muchos controles y los nodos del mapa son archivos, no métodos |
| C. Dejarlo | nada | sigue la diferencia entre vistas |

### D8. Usar la confianza para encontrar, no solo para ver [L]

Fidelidad muestra la confianza por archivo pero no filtra ni ordena por ella ni por origen: no se puede pedir «los
archivos con relaciones de extractor» o «lo menos seguro primero».

| Opción | Gana | Pierde |
|---|---|---|
| A. Filtro «Origen» (parser, perfil, extractor, texto, inferido) y orden por confianza ★ | se encuentra lo que hay que revisar | dos controles más |
| B. Solo el orden | barato | no aísla un origen |
| C. Dejarlo | nada | la confianza es informativa nada más |

### D9. Embudos de datos en el visor [L]

La trazabilidad de una tabla por MCP nombra sus embudos (dec. 302); el visor no los calcula.

| Opción | Gana | Pierde |
|---|---|---|
| A. Calcularlos en la traza del visor y marcarlos en la ficha de la tabla y en el 2D ★ | la misma respuesta que el MCP | lógica en el JS embebido (hoy vive en el core con `ctx`) |
| B. Precalcularlos al generar el HTML, por tabla | sin lógica nueva en el navegador | más datos en el HTML (D4) |
| C. Dejarlo | nada | visor y MCP difieren |

### D10. Un solo vocabulario de tipos y de profundidad [L]

El mismo tipo se llama distinto según la vista: `repo` es «Repositorios» en el 3D y «Repos» en Impacto; `ext`,
«Externos» y «Servicios externos»; `test`, «Tests» y «Archivos de test». La profundidad 1 es «Directo» en Impacto y «↓1 /
Profundidad 1» en la traza.

| Opción | Gana | Pierde |
|---|---|---|
| A. Una tabla única de nombres en el visor (la de Impacto, que es más explícita: «Repos», «Servicios externos») y «Directo (1)» en todas ★ | el usuario aprende un nombre | toca textos en muchas vistas y sus tests |
| B. La del 3D | nombres más cortos | «Repositorios» se confunde con el patrón repository |
| C. Dejarlo | nada | sigue la diferencia |

### D11. «Vista» del Mapa 3D sin ninguna marcada al abrir [V]

Al abrir, Tests y Archivos están apagados y eso no coincide con ningún preset (Producto, Arquitectura, Código, Todo), así
que ninguno queda marcado. Captura: `interfaz/d3-vista-sin-preset-marcado.webp`.

| Opción | Gana | Pierde |
|---|---|---|
| A. Un preset «Inicial» (o «Personalizada») que se marca cuando nada coincide ★ | siempre se sabe en qué vista se está | un chip más |
| B. Que el inicio sea uno de los presets (por ejemplo «Todo» sin archivos ni tests) | sin chip nuevo | redefine un preset que ya existe |
| C. Dejarlo | nada | parece que no hay vista elegida |

### D12. «Qué se ve: 36 nodos» y los cerebros con 9, 19 y 50 [V]

La cabecera del panel cuenta lo visible; las filas de cerebros cuentan todo, con lo apagado.

| Opción | Gana | Pierde |
|---|---|---|
| A. Las filas también cuentan lo visible, con el total en el título ★ | cuadra a la vista | el total se ve al pasar el mouse |
| B. «visible / total» en cada fila | todo a la vista | más números |
| C. Dejarlo | nada | no suma |

### D13. Topes que avisan pero no tienen camino [L]

Quedan tres, cada uno con su razón: 36 etiquetas en la trazabilidad 3D (`TOPE_ETQ`, legibilidad), 200 resultados por
lista en el panel del agente (`viewer-pedido.ts:415`), y 590 caracteres del texto para el modelo en Contratos
(`viewer-contratos.ts:284`).

| Opción | Gana | Pierde |
|---|---|---|
| A. «Ver todas» en los resultados del agente; las etiquetas, al pasar el mouse (ya pasa); el texto de Contratos, completo ★ | ninguna lista sin camino | listas largas en un panel angosto |
| B. Dejarlos con su aviso | nada que hacer | contradice «sin topes» |

### D14. Buscadores sin espera entre teclas [V][L]

Cada tecla repinta la vista entera (`viewer-filtros.ts:177-190`). Medido en el grande: hasta 108 ms por tecla en
Impacto. Se nota apenas.

| Opción | Gana | Pierde |
|---|---|---|
| A. Esperar 120 ms después de la última tecla, solo con más de 2.000 ítems ★ | escribir fluido en proyectos grandes | en los grandes el resultado tarda un poco más en aparecer |
| B. Siempre | simple | en los chicos se siente más lento |
| C. Dejarlo | nada | en proyectos más grandes que el medido va a trabar |

### D15. Foco de los campos de texto y listas desplegables [L]

Los buscadores y `select` tienen `outline: none` y marcan el foco solo cambiando el color del borde a `--primario`
(contraste 4,3:1 contra el campo, suficiente para texto, justo para un borde de 1 px).

| Opción | Gana | Pierde |
|---|---|---|
| A. Un anillo de 2 px con `:focus-visible` en todos los controles ★ | foco claro con teclado, nada cambia con el mouse | un detalle visual más |
| B. Dejarlo | nada | el foco cuesta verse |

---

## 5. Lo que no se pudo confirmar

- **Windows y Linux**: todo se probó en macOS con Chrome. El 3D usa canvas 2D, sin WebGL; no espero diferencias.
- **Lectores de pantalla**: se revisaron roles, nombres y teclado, no se probó con VoiceOver.
- **Tema claro**: no hay; se comprobó que nada se rompe con el sistema en claro (D2).
- **F15** («Ver las N» de tablas alcanzadas): el ejemplo no llega a 12 tablas; el código es el mismo que F14, verificado.
