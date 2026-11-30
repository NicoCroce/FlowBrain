# Banco de verdad conocida

Un proyecto chico pero realista por stack, con su grafo esperado **etiquetado a mano leyendo el código** en
`<stack>/verdad.yaml`. `pnpm bench` indexa cada stack con FlowBrain, compara lo que afirma con la verdad y calcula
precisión y recall por tipo de relación y por stack; falla si algún número baja frente a `linea-base.json`
(`pnpm bench --actualizar` la reescribe; `--detalle` lista cada falso positivo y cada faltante).

La verdad nunca se copia de lo que FlowBrain devuelve: se escribe desde el código. Cuando el banco muestra una
diferencia, se vuelve a leer el código: si la verdad estaba mal, se corrige la verdad (y se dice en el commit); si
FlowBrain está mal, el número queda bajo hasta que se arregle.

## Estructura de un stack

```
<stack>/
  verdad.yaml            el grafo esperado
  repos/<repo>/…         el código (uno o más repos; los backs antes que el front que los llama)
  perfiles/<repo>.yaml   opcional: el perfil del proyecto que escribiría /flowbrain-study; con él se mide también «con perfil»
```

## Formato de `verdad.yaml`

```yaml
stack: Express                       # nombre en la tabla
descripcion: qué es el proyecto
repos: [{ id: api, svc: api }]       # carpeta en repos/ y servicio que vive ahí
tablas: [users, orders]              # nombre físico de cada tabla (como en el SQL o el mapeo del ORM)
trampas: [...]                       # lo difícil que el fixture tiene a propósito
endpoint: [...]                      # y el resto de los tipos, abajo
no: ["llamada: a -> b", ...]         # relaciones que NO existen y no hay que afirmar (documentan las trampas)
```

Cada lista es **exhaustiva** dentro de su alcance: lo que FlowBrain afirme y no esté cuenta como falso positivo.

### Cómo se nombra cada cosa

- **Símbolo**: `<repo>:<ruta del archivo desde la raíz del repo>#<Símbolo>`. Un método es `Clase.metodo` (también
  en Go con receptor: `Tipo.Metodo`; en Ruby, de instancia o de clase, `Clase.metodo`; propiedades con función flecha
  de TS, `Clase.prop`). Una función suelta es su nombre. Un handler escrito en el lugar (función literal pasada al
  registrar la ruta) es `(en línea:L<n>)`, con `n` la línea donde empieza la función literal.
- **Endpoint**: `MÉTODO /ruta/completa` con todos los prefijos (montajes, grupos, `@Controller`, `include_router`,
  `scope`…). Los parámetros se escriben `{nombre}` (el nombre no se compara). Sin barra final. Se compara sin distinguir
  mayúsculas (Express, ASP.NET y Rails rutean así).
- **Entrada** (lo que no es HTTP): `COLA /<cola>` (se compara por la cola; qué trabajo la atiende lo dice `handler`),
  `EVENTO /<evento>`, `COMANDO /<comando>`, `CRON /<nombre>` o, si el código no le da nombre, `CRON /Clase.metodo`.

### Tipos de relación

| tipo | forma | qué cuenta |
|---|---|---|
| `endpoint` | `GET /api/users/{id}` | cada ruta HTTP que la app sirve |
| `entrada` | `COLA /emails` | colas, eventos, comandos de consola, cron |
| `handler` | `GET /x -> api:src/a.ts#A.m` | el método o función que atiende cada endpoint o entrada |
| `llamada` | `api:a.ts#A.m -> api:b.ts#B.n` | llamadas a métodos o funciones **definidos en el repo**. No cuentan: llamadas a librerías o al framework, instanciar (`new X()`, constructores), código a nivel de módulo, encolar un trabajo o publicar un evento (`.delay()`, `dispatch`, `perform_later`, `publishEvent`: lo corre otro proceso o el framework). Sí cuentan: despachar por un bus o mediador que ejecuta el handler en el momento (`CommandBus.execute`, `mediator.Send`) y renderizar un componente del repo en JSX (`<BookList />`). Una llamada dentro de una lambda o de una función local (`const reload = useCallback(…)`) cuenta desde el método que la contiene. Un proveedor de inyección (`Depends(get_service)`) no es llamada ni envoltura. Herencia: si la clase no define el método, la llamada va al de la clase base que lo define; si lo redefine, al suyo. Interfaz: va a la implementación que realmente se usa en ese punto (la que se construye o inyecta); si no hay forma de saberlo desde el código, no se etiqueta |
| `si_falla` | igual que `llamada` | las llamadas que solo ocurren en el camino de error (`catch`, `except`, `rescue`, `if err != nil`); también están en `llamada` |
| `acceso` | `api:r.ts#R.find lee users` | método → tabla, `lee` o `escribe` (un método con las dos va dos veces) |
| `columna` | `api:r.ts#R.find lee users.email` | lee: columnas seleccionadas y del filtro (`WHERE`, `where({...})`); escribe: columnas insertadas o asignadas (no el `WHERE` de un `UPDATE` ni el `RETURNING`). `SELECT *` o guardar una entidad entera no nombra columnas |
| `http` | `web:src/api.ts#getUser -> GET /api/users/{id}` | llamada del front al endpoint del back que la atiende |
| `envoltura` | `GET /x -> requireAuth:guarda` | lo que corre antes del handler y está declarado en el código: nombre como se escribe (sin argumentos) y rol: `guarda` (rechaza pedidos sin permiso), `validacion`, `log`, `manejo_errores`, `cors`, `parseo`, `limite`, `seguridad`, `cache`, `transaccion`, `middleware` (otro) |
| `endpoint_tabla` | `GET /x lee users` | las tablas que alcanza el endpoint (o la entrada) siguiendo sus llamadas (también las del camino de error), sin cruzar HTTP ni colas |

## Qué tiene que tener cada stack, a propósito

Herencia (un método redefinido y uno heredado), inyección por interfaz, despacho por bus o mediador donde el stack lo
use, handlers en línea donde el stack los use, prefijos de montaje o de grupo, un `any`/tipo dinámico que no se pueda
resolver, código que nadie llama, camino de error, guardas solo en parte de las rutas, y en `no` las relaciones que
un analizador ingenuo afirmaría y no existen.
