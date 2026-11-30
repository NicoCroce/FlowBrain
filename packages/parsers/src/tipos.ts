import type { ALCANCES_ENVOLTURA, ROLES_ENVOLTURA } from "@flowbrain/core";
import type { BaseArchivo } from "./base/tipos.js";
/** Contratos entre parsers e indexador. Todo lo que sale de un parser es crudo: sin ids de nodos. */

export interface RepoFuente {
  /** Ruta absoluta al repo. */
  raiz: string;
  /** Archivos relativos a la raíz, con `/`, ordenados. Excluye node_modules, dist, etc. */
  archivos: string[];
  /** Raíces de paquete (apps) relativas a la raíz; `""` es la raíz misma. Ordenadas. */
  paquetes: string[];
  /** Paquetes por un manifiesto que no es de JavaScript ni de PHP: quedan solo si el índice les encuentra algo. */
  candidatos?: string[];
  /** Cómo se listó y qué se omitió (con el total): llega a los avisos del índice y a `coverage`. */
  listado?: ListadoRepo;
}

/** Cómo se listaron los archivos de un repo y lo que no se lee, para avisarlo. */
export interface ListadoRepo {
  /** `git`: lo versionado y lo nuevo no ignorado; `disco`: la carpeta no es un repo git (incluye lo que `.gitignore` ignoraría). */
  fuente: "git" | "disco";
  omitidos: {
    /** Carpetas de nombre genérico salteadas (`build`, `out`, `vendor`…), con cuántos archivos tenían (si se sabe). */
    carpetas: Array<{ carpeta: string; archivos?: number }>;
    /** Nombres con espacios, `#` o `:` (no se pueden citar como evidencia). */
    nombres: string[];
    /** Enlaces simbólicos no seguidos: a una carpeta, fuera del repo, rotos o en bucle. */
    symlinks: string[];
    /** Más grandes que el tope por archivo. */
    grandes: string[];
    /** Minificados o empaquetados. */
    minificados: string[];
  };
  /** Lo anterior en frases, para mostrar. */
  avisos: string[];
}

export interface Simbolo {
  linea: number;
  nombre: string;
  tipo: string;
  /** Última línea del símbolo, si el parser la conoce (para atribuir una línea al método que la contiene). */
  fin?: number;
}

/** Un método o función que llama a otro símbolo del repo (`Clase.metodo` o `funcion`). */
export interface Invocacion {
  desde: string;
  archivo: string;
  simbolo: string;
  linea: number;
  /** Llamada indirecta: por un evento o una cola con esta clave (`emit("x")` → `@OnEvent("x")`, `enqueue(JOB)` → `register(JOB, …)`). */
  via?: string;
  /**
   * Despacho dinámico: la llamada se hace sobre un parámetro o una variable tipada con una interfaz, una clase abstracta
   * o un genérico con varias implementaciones (`useCase.execute()`, `handler.handle()`). Hay una invocación por
   * candidata, todas con el mismo `despacho`; a cuál va depende de quién llama, y eso lo dice `liga` en el llamador.
   */
  despacho?: Despacho;
  /** En la llamada a un ejecutor genérico: qué se pasa en cada parámetro por el que despacha. */
  liga?: Liga[];
  /**
   * La llamada solo ocurre en el camino de error: dentro de un `catch`/`except`/`rescue`, de un `.catch(cb)` de
   * promesa, de un `onError`, o (Go) de un `if err != nil { … }`. No es un paso del flujo: es lo que hace el que llama
   * si algo falla (`si_falla`). Lo leen el parser de cada lenguaje (TS/JS y PHP por su árbol, el resto por texto) y un
   * extractor lo corrige. `false` solo mientras se indexa (un extractor dijo que no): el índice guarda solo `true`.
   */
  siFalla?: boolean;
  /** La declaró un extractor del proyecto (no la leyó un parser). */
  extractor?: true;
  /** La unió una regla del perfil del proyecto (despacho, contenedor): el id de la regla. */
  perfil?: string;
}

/** Ver `Invocacion.despacho`. */
export interface Despacho {
  /**
   * Por dónde llega el receptor: el índice del parámetro y, si viene adentro de un objeto, la propiedad (`0`,
   * `0.useCase`). `?` si es una variable local que no se sabe resolver: nunca se liga, queda como aviso.
   */
  por: string;
  /** El miembro abstracto que se llama (`IUseCase.execute`). */
  abstracto: string;
  /** Cuántas implementaciones tiene en total. */
  candidatos: number;
  /** El texto de la llamada, corto (`useCase.execute`). */
  llamada: string;
}

/** Ver `Invocacion.liga`. */
export interface Liga {
  /** El parámetro del ejecutor (`0.useCase`), como en `Despacho.por`. */
  por: string;
  /**
   * Las clases concretas que se pasan, cada una con sus bases del repo (`archivo#Clase`, de la clase a la más general):
   * la candidata que se sigue es la primera de la cadena que implementa el miembro.
   */
  a?: string[][];
  /** Lo que se pasa es a su vez un parámetro del llamador (`0.useCase`): se resuelve con lo que le pasaron a él. */
  de?: string;
}

/**
 * Un símbolo que nombra a otro que no se invoca: un tipo, interfaz, enum, clase o constante del repo (en una firma,
 * una anotación, un `new`, `Estado.Activo`, `LIMITE`). Mismo formato que `Invocacion`; si cambia el referido, el que
 * lo nombra queda alcanzado (lo usa `riesgo`).
 */
export interface Referencia {
  desde: string;
  archivo: string;
  simbolo: string;
  linea: number;
}

/** Llamada que el análisis no pudo atribuir a un símbolo del repo (tipo `any`, interfaz sin implementación conocida). */
export interface LlamadaSinResolver {
  desde: string;
  linea: number;
  llamada: string;
  /** Símbolos del repo (`Clase.metodo`) que se llaman así: a alguno de ellos puede ir la llamada. */
  candidatos?: string[];
  /** Por qué no se pudo resolver, cuando el parser lo sabe (el contexto no expone esa clave, nadie lo provee). */
  motivo?: string;
}

export interface HuecoDeLectura {
  linea: number;
  tipo: "sintaxis" | "import" | "ruta" | "prefijo";
  detalle: string;
}

export interface ArchivoCrudo {
  lenguaje: string;
  ruta: string;
  simbolos: Simbolo[];
  /** Archivos del mismo repo que importa, ordenados. */
  importa?: string[];
  /** Llamadas de sus métodos y funciones a símbolos de otros archivos o clases del repo. */
  invoca?: Invocacion[];
  /** Tipos, interfaces, enums, clases y constantes del repo que nombran sus símbolos (sin repetir lo que ya está en `invoca`). */
  referencias?: Referencia[];
  sinResolver?: LlamadaSinResolver[];
  /**
   * Lo que el parser no pudo leer del archivo (dec. 278): errores de sintaxis (se leyó a medias), imports del repo que
   * no resuelven, rutas o prefijos de montaje que no se pueden evaluar. Llega a `coverage` y a la fidelidad.
   */
  lectura?: HuecoDeLectura[];
  /** Si es un archivo de test: los casos que define. */
  casos?: CasoDeTest[];
  /** Componentes de interfaz que el archivo exporta, si es parte de una librería (un sistema de diseño, un kit de UI). */
  componentes?: ComponenteCrudo[];
  /** Componentes que el archivo toma de otro paquete (`import { Button } from "@empresa/ui"`) y dónde los usa. */
  usaPaquetes?: UsoDePaquete[];
}

export interface CasoDeTest {
  /** Como lo nombra el test: la frase de `it("…")`, o el nombre de la función pasado a palabras. */
  nombre: string;
  linea: number;
  /** Los `describe`/`context` que lo contienen, de afuera hacia adentro. */
  grupo?: string;
}

export interface ComponenteCrudo {
  nombre: string;
  linea: number;
}

export interface UsoDePaquete {
  /** Símbolo del archivo que lo usa (como en `invoca`), o `null` si lo usa el archivo suelto. */
  desde: string | null;
  /** Nombre del paquete (`@empresa/ui`), sin la subruta. */
  paquete: string;
  /** Nombre con el que el paquete lo exporta. */
  simbolo: string;
  linea: number;
}

/** Nombre del paquete de un import: `@empresa/ui/boton` → `@empresa/ui`, `lodash/get` → `lodash`. */
export function nombreDePaquete(modulo: string): string {
  const s = modulo.split("/");
  return modulo.startsWith("@") ? s.slice(0, 2).join("/") : s[0]!;
}

export interface EndpointCrudo {
  paquete: string;
  metodo: string;
  ruta: string;
  request: string | null;
  response: string | null;
  /** Tipo de los parámetros de query, si el parser lo determina. */
  query?: string | null;
  archivo: string;
  linea: number;
  /**
   * Quién lo leyó, si no es un parser de código: un evento http de serverless (`infra-parser`) o un extractor del
   * proyecto (`extractor`, que también lo marca en el contrato). Decide la `fuente` del contrato.
   */
  origen?: "infra-parser" | "extractor" | "perfil";
  /** `perfil`: el id de la regla que lo declaró. */
  regla?: string;
  /** `CRON`: cuándo corre, como lo escribe el código (`0 3 * * *`, `cada 60000 ms`, `daily`). */
  horario?: string;
  /** `GRPC`: el rpc en el `.proto` que este método implementa. */
  proto?: { archivo: string; linea: number };
  /**
   * Dónde se declara la ruta, si la evidencia del endpoint es la del handler (un handler importado de Express, un
   * extractor con `handler`): ahí se lee la envoltura propia de la ruta (`router.get("/x", auth, h)`). Solo mientras se indexa.
   */
  declarado?: { archivo: string; linea: number };
  /** Lo que corre antes o alrededor del handler (middleware, guardas, validación…), en orden. Ver `envuelve.ts`. */
  envuelve?: Envoltura[];
}

/** Para qué está una envoltura (`guarda`, `validacion`, `log`…) y dónde se registra (`global`, `grupo`, `clase`, `ruta`). */
export type RolEnvoltura = (typeof ROLES_ENVOLTURA)[number];
export type AlcanceEnvoltura = (typeof ALCANCES_ENVOLTURA)[number];

/** Una pieza de la envoltura de un endpoint: middleware, guarda, interceptor, pipe, filtro o decorador. */
export interface Envoltura {
  nombre: string;
  rol: RolEnvoltura;
  alcance: AlcanceEnvoltura;
  /** Dónde se registra (la evidencia). */
  archivo: string;
  linea: number;
  /** Símbolo del repo con su código (`archivo#Símbolo`), si se encontró. */
  simbolo?: string;
  /** La declaró una regla del perfil del proyecto. */
  origen?: "perfil";
}

/** URL analizada estáticamente. `ruta` usa `{param}` para segmentos dinámicos. */
export interface UrlAnalizada {
  /** `literal`: host escrito en el código; `dinamica`: viene de env/variables; `relativa`: sin host. */
  base: "literal" | "dinamica" | "relativa";
  host: string | null;
  ruta: string | null;
  /** Texto reconstruido, con `${…}` en las partes dinámicas. */
  texto: string;
}

export interface LlamadaCruda {
  paquete: string;
  archivo: string;
  linea: number;
  metodo: string;
  url: UrlAnalizada;
  /** Nombre del tipo del cuerpo enviado, si se puede determinar. */
  dato: string | null;
  /** Lo que la llamada manda y espera, campo por campo, si el parser lo determina (lo compara `deriva` con el back). */
  campos?: CamposLlamada;
  /** La declaró (o la corrigió) un extractor del proyecto: sus aristas salen con `origen: extractor`. */
  extractor?: true;
}

/**
 * Un lado de lo que una llamada manda o espera: el tipo con que el código lo nombra y, si es un objeto, sus campos de
 * primer nivel (`nombre` → tipo; la clave termina en `?` si es opcional). Sin `forma`, el tipo no tiene campos que
 * comparar (`FormData`, `string`, `any`, un arreglo).
 */
export interface LadoLlamada {
  tipo: string;
  forma?: Forma;
}

/** Cuerpo (`envia`), parámetros de query (`query`) y tipo con que se lee la respuesta (`espera`). Ausente = no se sabe. */
export interface CamposLlamada {
  envia?: LadoLlamada;
  query?: LadoLlamada;
  espera?: LadoLlamada;
}

export interface AccesoTabla {
  paquete: string;
  archivo: string;
  linea: number;
  modelo: string;
  verbo: "lee_de" | "escribe_en";
  /** Columnas que ese acceso lee o escribe, si se pudieron determinar. */
  columnas?: string[];
  /** Lo declaró un extractor del proyecto: sus aristas salen con `origen: extractor`. */
  extractor?: true;
  /** Lo declaró una regla del perfil del proyecto (el id de la regla): sus aristas salen con `origen: perfil`. */
  perfil?: string;
}

export interface ModeloCrudo {
  paquete: string;
  nombre: string;
  /** Nombre físico de la tabla si difiere del modelo (`@@map`, `@Entity("x")`). */
  tabla: string | null;
  archivo: string;
  linea: number;
  /** Propiedad → columna física cuando el ORM las nombra distinto (`@Column({ name: "full_name" }) fullName`, dec. 295). */
  columnas?: Record<string, string>;
}

/** Símbolo del repo: archivo y nombre (`funcion` o `Clase.metodo`). */
export interface RefSimbolo {
  archivo: string;
  simbolo: string;
}

/** Pantalla del front: una ruta del router y el componente que la dibuja. */
export interface PantallaCruda {
  paquete: string;
  /** Ruta normalizada (`/pedidos/{id}`). */
  ruta: string;
  /** Dónde se declara la ruta. */
  archivo: string;
  linea: number;
  componente: RefSimbolo | null;
  /** Componentes de rutas contenedoras sin `path` (`<RequireAuth />`): guardas o layouts. */
  envuelta: RefSimbolo[];
  /** Lo que no se pudo resolver de la ruta (relativa al `path` de un componente que ninguna ruta monta). */
  pendiente?: string;
}

/** Navegación hacia una ruta del front: `navigate("/x")`, `<Link to="/x">`, `<Navigate to="/x">` o un ítem de menú. */
export interface NavegacionCruda {
  paquete: string;
  archivo: string;
  linea: number;
  /** Función o método que navega; `null` si está a nivel de archivo (un menú declarado como dato). */
  desde: string | null;
  ruta: string;
  tipo: "navega" | "enlace" | "redirige";
}

/** Mensaje que un método publica o consume: un evento en proceso o una cola, por su clave. */
export interface EventoCrudo {
  paquete: string;
  archivo: string;
  linea: number;
  /** Clave del mensaje: el literal, el valor de la constante o, si no es un texto, su nombre en el código. */
  nombre: string;
  direccion: "publica" | "consume";
  /** Lo declaró un extractor del proyecto. */
  extractor?: true;
}

export interface ColumnaCruda {
  nombre: string;
  /** Tipo tal como está declarado, en minúsculas (`varchar(255)`, `int`). */
  tipo: string;
  nulo: boolean;
  pk: boolean;
}

/** Tabla del esquema de base de datos, con el nombre físico. */
export interface TablaEsquema {
  paquete: string;
  tabla: string;
  /** Dónde se crea. */
  archivo: string;
  linea: number;
  columnas: ColumnaCruda[];
  fks: Array<{ columnas: string[]; tabla: string; columnasRef: string[]; archivo: string; linea: number }>;
}

/** Pieza de infraestructura declarada en un archivo del repo. */
export interface InfraCruda {
  paquete: string;
  archivo: string;
  linea: number;
  clase: "imagen" | "servicio" | "pipeline" | "variables" | "proxy" | "kubernetes" | "helm" | "terraform" | "funcion";
  /**
   * Imagen base, servicio de compose, pipeline o job, archivo de variables, ruta del proxy, objeto de Kubernetes
   * (`Deployment api`), chart de Helm, bloque de Terraform (`aws_lambda_function.api`) o función serverless.
   */
  nombre: string;
  /** Datos en texto: puertos, comandos, pasos, nombres de variables (nunca valores). */
  detalle: string[];
  /** Servicios de compose de los que depende (`depends_on`), por su nombre en el archivo. */
  dependeDe?: string[];
  /** Nombre con el que se busca el nodo dueño (servicio de compose o de Kubernetes, chart, recurso con `name`). */
  servicio?: string;
  /** Servicio al que deriva (backend de un Ingress): dueño de la pieza, y sus rutas se unen solo a sus endpoints. */
  destino?: string;
  /** Rutas HTTP que la pieza expone o deriva (Ingress, evento http, `route_key`): se unen a los endpoints del dueño. */
  rutas?: Array<{ metodo?: string; ruta: string; prefijo: boolean }>;
  /** Función del código que la atiende (handler serverless), si se encontró en el repo. */
  handler?: { archivo: string; linea: number; nombre: string };
}

export type Forma = Record<string, string>;

/** Qué hace un efecto externo, por el proveedor que lo ejecuta. `libreria`: una dependencia de terceros sin clasificar. */
export const CATEGORIAS_EFECTO = ["mail", "almacenamiento", "pagos", "mensajeria", "cache", "ia", "http_externo", "libreria"] as const;
export type CategoriaEfecto = (typeof CATEGORIAS_EFECTO)[number];

/**
 * Un efecto externo: una llamada a un SDK, una librería que ejecuta algo fuera del proceso (manda un mail, sube un
 * archivo, cobra, publica, cachea, le pregunta a un modelo) o una API de terceros por HTTP. Sale de cruzar las
 * dependencias del manifiesto con las llamadas sobre lo que se crea a partir de ellas (`nodemailer` →
 * `transporter.sendMail`), en cualquier lenguaje.
 */
export interface EfectoCrudo {
  paquete: string;
  archivo: string;
  /** Línea de la llamada (la del método invocado). */
  linea: number;
  categoria: CategoriaEfecto;
  /** Proveedor legible: `SMTP`, `AWS S3`, `Stripe`, un host (`api.ejemplo.com`). */
  servicio: string;
  /** Dependencia del manifiesto (`nodemailer`, `@aws-sdk/client-s3`, `boto3`) o, en HTTP, el cliente (`requests`). */
  dependencia: string;
  /** Lo que se llama, como está escrito (`transporter.sendMail`, `s3.put_object`). */
  llamada: string;
  /** HTTP: el host externo, si la URL lo dice. */
  host?: string;
  /** Variables de entorno que configuran el cliente (solo nombres, nunca valores). */
  env?: string[];
  /** `false`: dependencia de terceros que el catálogo no reconoce; queda como hueco para que el agente la clasifique. */
  clasificado: boolean;
  /** Lo declaró (o lo corrigió) un extractor del proyecto. */
  extractor?: true;
}

export interface Extraccion {
  parser: string;
  archivos: ArchivoCrudo[];
  endpoints: EndpointCrudo[];
  llamadas: LlamadaCruda[];
  tablas: AccesoTabla[];
  modelos: ModeloCrudo[];
  pantallas: PantallaCruda[];
  navegaciones: NavegacionCruda[];
  /** Mensajes publicados y consumidos. Opcional: no todos los parsers los detectan. */
  eventos?: EventoCrudo[];
  /** Esquema de base de datos: tablas con columnas y claves foráneas. */
  esquema?: TablaEsquema[];
  /** Infraestructura: imágenes, compose, pipelines, variables de ejemplo y proxy. */
  infra?: InfraCruda[];
  /** Formas de tipos declarados, por paquete y nombre. */
  formas: Record<string, Record<string, Forma>>;
  /** Paquetes cuyos endpoints declara este parser con autoridad (OpenAPI). */
  autoritativo: string[];
  /** Efectos externos: SDKs, librerías que ejecutan algo y APIs de terceros. */
  efectos?: EfectoCrudo[];
  /** Envolturas que declaró (`envuelve`) o quitó (`quitar`) un extractor: se aplican después de leer las del texto. */
  envolturasExtractor?: {
    agregar: Array<Omit<Envoltura, "rol" | "alcance"> & { rol?: RolEnvoltura; alcance?: AlcanceEnvoltura; metodo?: string; ruta?: string }>;
    quitar: Array<{ nombre: string; metodo?: string; ruta?: string }>;
  };
  /**
   * La base sintáctica de los archivos con gramática (dec. 284): símbolos, llamadas con receptor y argumentos,
   * anotaciones, imports. Sobre ella se aplican las reglas de los frameworks y el perfil del proyecto. Solo mientras se indexa.
   */
  base?: BaseArchivo[];
  /** Accesos a tablas que un extractor quitó (`quitar`): los accesos aprendidos no los vuelven a sumar. */
  accesosQuitados?: Array<{ archivo: string; linea: number }>;
}

export interface Parser {
  nombre: string;
  detect(repo: RepoFuente): boolean;
  /** `avance`, opcional: la fracción hecha (0 a 1), para mostrar progreso. Puede llamarse muchas veces: el que escucha filtra. */
  extract(repo: RepoFuente, avance?: (fraccion: number) => void): Extraccion | Promise<Extraccion>;
}

export const extraccionVacia = (parser: string): Extraccion => ({
  parser,
  archivos: [],
  endpoints: [],
  llamadas: [],
  tablas: [],
  modelos: [],
  pantallas: [],
  navegaciones: [],
  formas: {},
  autoritativo: [],
});

/** Paquete (raíz de app más larga) que contiene un archivo. */
export function paqueteDe(repo: RepoFuente, archivo: string): string {
  let mejor = "";
  for (const p of repo.paquetes) if (p !== "" && (archivo === p || archivo.startsWith(p + "/")) && p.length > mejor.length) mejor = p;
  return mejor;
}
