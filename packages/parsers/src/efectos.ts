import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cmp } from "@flowbrain/core";
import { paqueteDe, type CategoriaEfecto, type EfectoCrudo, type RepoFuente } from "./tipos.js";

/**
 * Efectos externos de cada método: SDKs, librerías que ejecutan algo fuera del proceso y APIs de terceros. Sin
 * depender del parser de cada lenguaje: cruza las dependencias del manifiesto (`package.json`, `requirements.txt`,
 * `pyproject.toml`, `go.mod`, `pom.xml`, `build.gradle`, `composer.json`) con lo que el código importa, con los
 * clientes que crea a partir de eso (`createX()`, `new Client()`, `boto3.client("s3")`, `redis.NewClient(…)`), guardados
 * en un campo o una variable, exportados desde otro archivo o inyectados por tipo (`private readonly s3: S3Client`), y
 * con las llamadas sobre ellos (`this.transporter.sendMail(…)`). Cada llamada es un efecto con su línea: el índice la
 * atribuye al método que la contiene, como un acceso a una tabla.
 *
 * Un catálogo chico reconoce a los proveedores conocidos y su categoría; una lista de exclusión y una heurística por
 * nombre dejan afuera lo que no es un efecto (logging, utilidades puras, validación, fechas, el ORM que ya se mapea
 * como tablas, frameworks). Una dependencia de terceros que no está en ninguna de las dos y se usa para mandar algo
 * (`send`, `publish`, `upload`…) queda como `libreria` sin clasificar: un hueco con tarea para el agente.
 *
 * HTTP: en JavaScript y TypeScript lo resuelve el ts-parser (`llamadas`) y el indexador decide si el host es de un
 * servicio del sistema; en los demás lenguajes, una llamada de un cliente HTTP es un efecto solo si la URL nombra un
 * host externo o una variable de entorno de un proveedor (`EMAIL_HOST`): sin eso puede ser otro servicio del sistema.
 */

type Lenguaje = "js" | "py" | "go" | "jvm" | "php";
const LENGUAJES: Array<[RegExp, Lenguaje]> = [
  [/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro)$/, "js"],
  [/\.py$/, "py"],
  [/\.go$/, "go"],
  [/\.(java|kt|kts|scala|groovy)$/, "jvm"],
  [/\.php$/, "php"],
];
export const lenguajeDeEfectos = (ruta: string): Lenguaje | null => (ruta.endsWith(".d.ts") ? null : (LENGUAJES.find(([r]) => r.test(ruta))?.[1] ?? null));

interface Proveedor {
  servicio: string;
  categoria: CategoriaEfecto;
  /** Contra `<lenguaje>:<módulo importado>` (`js:nodemailer`, `py:google.cloud.storage`, `jvm:com.stripe.model.Charge`). */
  modulo: RegExp;
  /** Viene con el lenguaje o el framework: no hace falta verlo en el manifiesto. */
  base?: true;
  /** Cliente HTTP genérico: solo es un efecto si la URL nombra un host externo o una variable de un proveedor. */
  http?: true;
  /** La categoría depende de lo que se llama (`admin.messaging().send` → mensajería). */
  porLlamada?: Array<[RegExp, CategoriaEfecto]>;
}

const P = (servicio: string, categoria: CategoriaEfecto, modulo: RegExp, extra: Partial<Proveedor> = {}): Proveedor => ({ servicio, categoria, modulo, ...extra });
/** Catálogo de proveedores conocidos. Lo que no está acá ni en la exclusión, si manda algo, queda como `libreria`. */
const CATALOGO: Proveedor[] = [
  // ---- mail
  P("SMTP", "mail", /^(js:nodemailer|js:emailjs|py:smtplib|py:aiosmtplib|py:flask_mail|py:django\.core\.mail|go:net\/smtp|go:gopkg\.in\/(gomail|mail)\.v\d|go:github\.com\/(go-gomail\/gomail|wneessen\/go-mail|jordan-wright\/email)|jvm:(javax|jakarta)\.mail\b.*|jvm:org\.springframework\.mail\b.*|jvm:org\.apache\.commons\.mail\b.*|php:PHPMailer\\.*|php:Symfony\\Component\\Mailer\\.*|php:Swift_.*|php:Illuminate\\Support\\Facades\\Mail)$/, { base: true }),
  P("SendGrid", "mail", /^(js:@sendgrid\/(mail|client)|py:sendgrid(\..*)?|go:github\.com\/sendgrid\/sendgrid-go.*|jvm:com\.sendgrid\b.*|php:SendGrid\b.*)$/),
  P("Mailgun", "mail", /^(js:mailgun(\.js|-js)|py:mailgun.*|go:github\.com\/mailgun\/mailgun-go.*|php:Mailgun\\.*)$/),
  P("Postmark", "mail", /^(js:postmark|py:postmarker.*|php:Postmark\\.*)$/),
  P("Resend", "mail", /^(js:resend|py:resend|go:github\.com\/resend\/resend-go.*|php:Resend\b.*)$/),
  P("Brevo", "mail", /^(js:@getbrevo\/brevo|js:sib-api-v3-sdk|py:sib_api_v3_sdk.*)$/),
  // ---- almacenamiento
  P("Google Cloud Storage", "almacenamiento", /^(js:@google-cloud\/storage|py:google\.cloud\.storage|go:cloud\.google\.com\/go\/storage|jvm:com\.google\.cloud\.storage\b.*)$/),
  P("Firestore", "almacenamiento", /^(js:@google-cloud\/firestore|py:google\.cloud\.firestore|go:cloud\.google\.com\/go\/firestore)$/),
  P("Azure Blob Storage", "almacenamiento", /^(js:@azure\/storage-blob|py:azure\.storage\.blob|go:github\.com\/Azure\/azure-sdk-for-go\/sdk\/storage\/azblob.*|jvm:com\.azure\.storage\.blob\b.*)$/),
  P("MinIO", "almacenamiento", /^(js:minio|py:minio|go:github\.com\/minio\/minio-go.*|jvm:io\.minio\b.*)$/),
  P("Cloudinary", "almacenamiento", /^(js:cloudinary|py:cloudinary(\..*)?|php:Cloudinary\\.*)$/),
  P("Supabase", "almacenamiento", /^(js:@supabase\/supabase-js|py:supabase)$/),
  P("Firebase", "almacenamiento", /^(js:firebase-admin(\/.*)?|py:firebase_admin(\..*)?|go:firebase\.google\.com\/go.*|jvm:com\.google\.firebase\b.*|php:Kreait\\Firebase\\.*)$/, {
    porLlamada: [
      [/messaging/i, "mensajeria"],
      [/firestore|database|storage|bucket|collection|doc\b/i, "almacenamiento"],
      [/auth/i, "libreria"],
    ],
  }),
  P("Laravel Storage", "almacenamiento", /^php:Illuminate\\Support\\Facades\\Storage$/, { base: true }),
  // ---- pagos
  P("Stripe", "pagos", /^(js:stripe|py:stripe(\..*)?|go:github\.com\/stripe\/stripe-go.*|jvm:com\.stripe\b.*|php:Stripe\\.*)$/),
  P("PayPal", "pagos", /^(js:@paypal\/.*|js:paypal-rest-sdk|py:paypalrestsdk.*|py:paypalcheckoutsdk.*|jvm:com\.paypal\b.*|php:PayPal\\.*)$/),
  P("Mercado Pago", "pagos", /^(js:mercadopago|py:mercadopago|go:github\.com\/mercadopago\/.*|jvm:com\.mercadopago\b.*|php:MercadoPago\\.*)$/),
  P("Braintree", "pagos", /^(js:braintree|py:braintree|jvm:com\.braintreegateway\b.*|php:Braintree\\.*)$/),
  P("Adyen", "pagos", /^(js:@adyen\/api-library|py:Adyen|jvm:com\.adyen\b.*|php:Adyen\\.*)$/),
  P("Square", "pagos", /^(js:square|py:square(\..*)?|jvm:com\.squareup\.square\b.*)$/),
  P("Razorpay", "pagos", /^(js:razorpay|py:razorpay|php:Razorpay\\.*)$/),
  P("Mollie", "pagos", /^(js:@mollie\/api-client|py:mollie.*|php:Mollie\\.*)$/),
  // ---- mensajería
  P("Twilio", "mensajeria", /^(js:twilio|py:twilio(\..*)?|go:github\.com\/twilio\/twilio-go.*|jvm:com\.twilio\b.*|php:Twilio\\.*)$/),
  P("Vonage", "mensajeria", /^(js:@vonage\/.*|js:nexmo|py:vonage|jvm:com\.vonage\b.*|php:Vonage\\.*)$/),
  P("Slack", "mensajeria", /^(js:@slack\/(web-api|webhook|bolt)|py:slack_sdk(\..*)?|go:github\.com\/slack-go\/slack|jvm:com\.slack\.api\b.*)$/),
  P("Telegram", "mensajeria", /^(js:telegraf|js:node-telegram-bot-api|js:grammy|py:telegram(\..*)?|py:aiogram.*|go:github\.com\/go-telegram-bot-api\/.*)$/),
  P("Discord", "mensajeria", /^(js:discord\.js|py:discord(\..*)?)$/),
  P("Web Push", "mensajeria", /^(js:web-push|py:pywebpush|php:Minishlink\\WebPush\\.*)$/),
  P("Expo Push", "mensajeria", /^(js:expo-server-sdk|py:exponent_server_sdk)$/),
  P("OneSignal", "mensajeria", /^(js:@onesignal\/node-onesignal|js:onesignal-node|py:onesignal.*)$/),
  P("Pusher", "mensajeria", /^(js:pusher|py:pusher|php:Pusher\\.*)$/),
  P("Google Pub/Sub", "mensajeria", /^(js:@google-cloud\/pubsub|py:google\.cloud\.pubsub.*|go:cloud\.google\.com\/go\/pubsub|jvm:com\.google\.cloud\.pubsub\b.*)$/),
  P("Azure Service Bus", "mensajeria", /^(js:@azure\/service-bus|py:azure\.servicebus.*|jvm:com\.azure\.messaging\.servicebus\b.*)$/),
  // ---- caché
  P("Redis", "cache", /^(js:redis|js:ioredis|js:@redis\/client|js:@upstash\/redis|js:@nestjs-modules\/ioredis|js:@liaoliaots\/nestjs-redis|py:redis(\..*)?|py:aioredis|go:github\.com\/(redis|go-redis)\/(go-)?redis.*|go:github\.com\/gomodule\/redigo.*|jvm:redis\.clients\.jedis\b.*|jvm:io\.lettuce\b.*|jvm:org\.springframework\.data\.redis\b.*|jvm:org\.redisson\b.*|php:Predis\\.*|php:Illuminate\\Support\\Facades\\Redis)$/, { base: true }),
  P("Memcached", "cache", /^(js:memcached|js:memjs|py:pymemcache.*|py:memcache|go:github\.com\/bradfitz\/gomemcache.*)$/),
  P("Laravel Cache", "cache", /^php:Illuminate\\Support\\Facades\\Cache$/, { base: true }),
  // ---- IA
  P("OpenAI", "ia", /^(js:openai|js:@azure\/openai|py:openai(\..*)?|go:github\.com\/(sashabaranov\/go-openai|openai\/openai-go).*|jvm:com\.theokanning\.openai\b.*|jvm:com\.openai\b.*|php:OpenAI\b.*)$/),
  P("Anthropic", "ia", /^(js:@anthropic-ai\/sdk|py:anthropic(\..*)?|go:github\.com\/anthropics\/anthropic-sdk-go.*|jvm:com\.anthropic\b.*)$/),
  P("Google Gemini", "ia", /^(js:@google\/(generative-ai|genai)|py:google\.(generativeai|genai)(\..*)?|go:github\.com\/google\/generative-ai-go.*|go:google\.golang\.org\/genai)$/),
  P("Vercel AI SDK", "ia", /^js:ai$/),
  P("Mistral", "ia", /^(js:@mistralai\/mistralai|py:mistralai(\..*)?)$/),
  P("Cohere", "ia", /^(js:cohere-ai|py:cohere)$/),
  P("Groq", "ia", /^(js:groq-sdk|py:groq)$/),
  P("Replicate", "ia", /^(js:replicate|py:replicate)$/),
  P("LangChain", "ia", /^(js:@langchain\/(openai|anthropic|google-genai|mistralai|groq)|py:langchain_(openai|anthropic|google_genai|mistralai))$/),
  // ---- HTTP (fuera de JavaScript: el ts-parser ya lee fetch, axios y compañía)
  P("HTTP", "http_externo", /^(py:requests|py:httpx|py:aiohttp|py:urllib3|py:urllib\.request|go:net\/http|go:github\.com\/go-resty\/resty.*|jvm:okhttp3\b.*|jvm:org\.springframework\.web\.(client|reactive\.function\.client)\b.*|jvm:java\.net\.http\b.*|jvm:org\.apache\.(http|hc)\b.*|jvm:retrofit2\b.*|php:GuzzleHttp\\.*|php:Illuminate\\Support\\Facades\\Http|php:Symfony\\Contracts\\HttpClient\\.*|php:Symfony\\Component\\HttpClient\\.*)$/, { base: true, http: true }),
];

/** AWS, Google Cloud y Azure: un paquete por servicio; la categoría sale del servicio. */
const AWS_SERVICIO = /^(?:js:@aws-sdk\/client-([\w-]+)|js:@aws-sdk\/lib-(storage|dynamodb)|go:github\.com\/aws\/aws-sdk-go(?:-v2)?\/service\/(\w+).*|jvm:software\.amazon\.awssdk\.services\.(\w+)\b.*|jvm:com\.amazonaws\.services\.(\w+)\b.*|php:Aws\\(\w+)\\.*)$/;
const CATEGORIA_AWS: Array<[RegExp, CategoriaEfecto]> = [
  [/^(s3|storage|dynamodb|dynamodbv2|efs|glacier|lib-dynamodb|rds-data|timestream)/i, "almacenamiento"],
  [/^(ses|sesv2)$/i, "mail"],
  [/^(sns|sqs|eventbridge|events|kinesis|firehose|pinpoint|pinpoint-sms-voice|iot-data-plane)/i, "mensajeria"],
  [/^(bedrock|sagemaker-runtime|comprehend|rekognition|textract|polly|translate|transcribe)/i, "ia"],
  [/^(elasticache|memorydb)/i, "cache"],
];
const AWS_NO_EFECTO = /^(sts|sso|sso-oidc|cognito-identity|ssm|secrets-manager|secretsmanager|kms|iam)$/i;

/** Lo que no es un efecto: logging, utilidades, validación, fechas, ORM y drivers (se mapean como tablas), frameworks. */
const EXCLUIR = new RegExp(
  "^(" +
    [
      // JavaScript
      "@types\\/.*", "@nestjs\\/(common|core|config|platform-\\w+|swagger|testing|typeorm|sequelize|mongoose|cqrs|event-emitter|schedule|jwt|passport|terminus|throttler|bull|bullmq|microservices|websockets|graphql|apollo)", "@trpc\\/.*", "@tanstack\\/.*",
      "@radix-ui\\/.*", "@fortawesome\\/.*", "@hookform\\/.*", "@testing-library\\/.*", "@babel\\/.*", "@vitejs\\/.*", "@sentry\\/.*", "@opentelemetry\\/.*", "@prisma\\/.*", "@mikro-orm\\/.*",
      "@apollo\\/.*", "@aws-sdk\\/(credential-providers|types|util-.*|smithy-client|middleware-.*|s3-request-presigner)", "@smithy\\/.*", "@google-cloud\\/(logging|trace-agent|debug-agent|error-reporting)", "@azure\\/(identity|core-.*|logger)",
      "express", "express-.*", "fastify", "fastify-.*", "@fastify\\/.*", "koa", "koa-.*", "@koa\\/.*", "@hapi\\/.*", "hapi", "next", "nuxt", "react", "react-.*", "vue", "vue-.*", "svelte", "@angular\\/.*", "rxjs",
      "lodash", "lodash\\..*", "lodash-es", "underscore", "ramda", "uuid", "nanoid", "cuid", "@paralleldrive\\/cuid2", "ulid", "date-fns", "date-fns-tz", "dayjs", "moment", "moment-timezone", "luxon",
      "zod", "joi", "yup", "ajv", "ajv-.*", "superstruct", "valibot", "class-validator", "class-transformer", "validator", "reflect-metadata", "tslib", "dotenv", "dotenv-.*", "env-var", "envalid", "config", "convict",
      "cors", "helmet", "cookie-parser", "body-parser", "multer", "compression", "morgan", "winston", "winston-.*", "pino", "pino-.*", "bunyan", "log4js", "debug", "loglevel", "consola", "signale", "npmlog",
      "chalk", "picocolors", "kleur", "commander", "yargs", "inquirer", "ora", "bcrypt", "bcryptjs", "argon2", "jsonwebtoken", "jose", "jwt-decode", "crypto-js", "passport", "passport-.*", "awilix", "inversify", "tsyringe", "typedi",
      "prisma", "typeorm", "sequelize", "sequelize-typescript", "mongoose", "knex", "kysely", "drizzle-orm", "objection", "pg", "pg-.*", "postgres", "mysql", "mysql2", "sqlite3", "better-sqlite3", "mssql", "tedious", "oracledb", "mongodb",
      "node-cron", "cron", "croner", "node-schedule", "bull", "bullmq", "bee-queue", "agenda", "kafkajs", "amqplib", "amqp-connection-manager", "nats", "socket\\.io", "socket\\.io-.*", "ws", "graphql", "graphql-.*", "type-graphql",
      "sharp", "jimp", "pdfkit", "pdf-lib", "pdfmake", "exceljs", "xlsx", "csv-parse", "csv-stringify", "papaparse", "handlebars", "ejs", "pug", "mustache", "marked", "markdown-it", "cheerio", "jsdom", "xml2js", "fast-xml-parser",
      "puppeteer", "playwright", "clsx", "classnames", "tailwind-merge", "tailwindcss.*", "framer-motion", "lucide-react", "recharts", "sonner", "i18next", "i18next-.*", "immer", "zustand", "redux", "@reduxjs\\/.*", "mobx",
      "axios", "node-fetch", "cross-fetch", "got", "ky", "undici", "superagent", "ofetch", "isomorphic-fetch",
      "decimal\\.js", "big\\.js", "bignumber\\.js", "mathjs", "qs", "query-string", "slugify", "mime", "mime-types", "file-type", "archiver", "adm-zip", "jszip", "semver", "glob", "fast-glob", "chokidar", "fs-extra", "rimraf",
      // Python
      "pydantic", "pydantic_.*", "sqlalchemy", "alembic", "psycopg2", "psycopg", "pymysql", "pymongo", "motor", "asyncpg", "django", "flask", "fastapi", "starlette", "uvicorn", "gunicorn", "celery", "marshmallow",
      "numpy", "pandas", "scipy", "pytest", "attrs", "loguru", "structlog", "python-dotenv", "dotenv", "jwt", "pyjwt", "passlib", "bcrypt", "dateutil", "python-dateutil", "pytz", "arrow", "pendulum", "jinja2", "click", "typer",
      // Go
      "github\\.com\\/(gin-gonic|labstack|gofiber|go-chi|gorilla|julienschmidt)\\/.*", "gorm\\.io\\/.*", "github\\.com\\/(jmoiron\\/sqlx|jackc\\/pgx|lib\\/pq|go-sql-driver\\/mysql|mattn\\/go-sqlite3)(\\/.*)?",
      "go\\.uber\\.org\\/(zap|fx|dig|multierr)", "github\\.com\\/(sirupsen\\/logrus|rs\\/zerolog|stretchr\\/testify|spf13\\/(viper|cobra)|google\\/uuid|joho\\/godotenv|golang-jwt\\/jwt|go-playground\\/validator)(\\/.*)?",
    ].join("|") +
    ")$",
);
/** Heurística por nombre para lo que no está en ninguna lista: herramientas, tipos, UI, utilidades, logging. */
const PARECE_NO_EFECTO = /(^|[-/@_.])(types?|lint|eslint|prettier|tests?|jest|vitest|mocks?|vite|webpack|babel|rollup|esbuild|logs?|logger|logging|util|utils|helpers?|dates?|times?|uuid|valid\w*|schemas?|i18n|intl|format\w*|parsers?|css|styles?|icons?|ui|react|vue|svelte|angular|router|plugins?|loaders?|config|env|cli|dev|polyfills?|crypto|hash|jwt|bcrypt|orm|sql|db|mongo|postgres|mysql|sqlite)([-/_.]|$)/i;

/** Métodos que nunca son el efecto: suscripciones, encadenado de promesas, ciclo de vida del cliente. */
const NO_EFECTO = new Set(["on", "once", "off", "addListener", "removeListener", "removeAllListeners", "use", "then", "catch", "finally", "bind", "call", "apply", "toString", "valueOf", "toJSON", "connect", "close", "quit", "disconnect", "end", "destroy", "release", "duplicate", "isOpen", "isReady", "build", "builder"]);
/** En el módulo o la clase (no en una instancia): configuración, no un efecto. */
const CONFIGURA = /^(set[A-Z_]\w*|config\w*|init\w*|initialize\w*|register\w*|use\w*|default\w*|getInstance|instance|region|credentials|apiKey|api_key|\w*(Auth|Options|Config|Credentials|Params|Input|Request))$/;
/** Lo que se hace con el resultado de un efecto ya ejecutado (`requests.get(u).json()`, `rdb.Set(…).Err()`). */
const DESPUES = new Set(["json", "text", "Err", "Result", "Val", "Bytes", "Body", "raise_for_status", "unwrap", "promise", "toPromise", "arrayBuffer", "blob", "getBody", "getContent", "toArray", "all", "first", "one", "exec", "lean", "value", "get"]);
/** En una instancia: setters y armado, no un efecto (`msg.setTo`, `req.withBucket`). */
const ARMA = /^(set[A-Z_]\w*|with[A-Z]\w*|add[A-Z]\w*)$/;
/** Clases que son datos (un mensaje, un pedido, opciones), no un cliente: lo que se crea con ellas no ejecuta nada. */
const CLASE_DATO = /(Message|Request|Command|Options|Input|Params|Config|Builder|Attachment|Body|Address|Response|Event|Payload)$/;
/** Llamadas que crean un cliente (si el resultado se guarda). */
const CREA = /^(create\w*|new\w*|init\w*|initializeApp|build\w*|builder|get\w*Client|client|resource|Session|session|from\w*|with\w*|connect\w*|open\w*|Client|Redis|Dial\w*|standard|default\w*|getInstance|instance|Default\w*|New\w*)$/;
/** Nombre de clase que es un cliente: `X.create()` sobre ella crea el cliente; sobre otra (`Charge.create`), ejecuta. */
const CLASE_CLIENTE = /(Client|Transport\w*|Session|Connection|Pool|Factory|Builder|Mailer|Api|SDK|Service|Multiplexer)$/i;
/** Verbos de algo que sale del proceso: así se reconoce el efecto de una librería que el catálogo no conoce. */
const VERBO_SALIDA = /^(send|post|put|patch|publish|upload|download|request|fetch|invoke|charge|notify|push|enqueue|dispatch|deliver|transfer|subscribe|track|capture|execute|call)\w*$/i;

/** Palabras de cada categoría en un nombre de variable de entorno: filtran la configuración y nombran un HTTP sin host. */
const ENV_CATEGORIA: Array<[RegExp, CategoriaEfecto]> = [
  [/MAIL|SMTP|SENDGRID|MAILGUN|POSTMARK|RESEND|BREVO/, "mail"],
  [/S3|BUCKET|STORAGE|BLOB|GCS|MINIO|CLOUDINARY|FIRESTORE|DYNAMO/, "almacenamiento"],
  [/STRIPE|PAYPAL|MERCADO_?PAGO|\bMP_|BRAINTREE|ADYEN|PAYMENT|PAGO|CHECKOUT|RAZORPAY|MOLLIE/, "pagos"],
  [/TWILIO|SMS|SNS|SQS|FCM|PUSH|SLACK|TELEGRAM|WHATSAPP|DISCORD|VONAGE|ONESIGNAL|PUBSUB|SERVICE_?BUS/, "mensajeria"],
  [/REDIS|CACHE|MEMCACHE/, "cache"],
  [/OPENAI|ANTHROPIC|CLAUDE|GEMINI|GENAI|LLM|MISTRAL|COHERE|GROQ|REPLICATE|BEDROCK|_AI_|^AI_/, "ia"],
];
/** La categoría de un proveedor por el nombre de la variable que lo configura (`EMAIL_HOST` → mail), o `null`. */
export const categoriaDeVariable = (nombre: string): CategoriaEfecto | null => ENV_CATEGORIA.find(([re]) => re.test(nombre))?.[1] ?? null;
/** Un host de internet que no es de una red interna (`localhost`, `*.internal`, una IP, un nombre sin dominio). */
export const esHostExterno = (host: string) => host.includes(".") && !HOST_INTERNO.test(host);
const ENV_DEL_PROVEEDOR = (p: { servicio: string; categoria: CategoriaEfecto }) => {
  const propias = p.servicio.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !/^(AWS|GOOGLE|AZURE|CLOUD|HTTP|API)$/.test(w));
  const deCategoria = ENV_CATEGORIA.find(([, c]) => c === p.categoria)?.[0].source;
  const fuentes = [...propias, ...(deCategoria ? [deCategoria] : []), ...(p.servicio.startsWith("AWS") ? ["AWS"] : [])];
  return fuentes.length ? new RegExp(fuentes.join("|")) : null;
};

const ENV = [
  /process\.env\.([A-Z_][A-Z0-9_]*)/g,
  /process\.env\[\s*['"`]([A-Z_][A-Z0-9_]*)['"`]\s*\]/g,
  /import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g,
  /os\.environ(?:\.get)?\s*[[(]\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /\bgetenv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /os\.(?:Getenv|LookupEnv)\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /System\.getenv\(\s*"([A-Z_][A-Z0-9_]*)"/g,
  /\$_(?:ENV|SERVER)\[\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /\benv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
  /["']\$\{([A-Z_][A-Z0-9_]*)(?::[^}]*)?\}["']/g,
];
export function variablesDeEntorno(texto: string): string[] {
  const out = new Set<string>();
  for (const r of ENV) for (const m of texto.matchAll(r)) out.add(m[1]!);
  return [...out].sort(cmp);
}

// ---------------------------------------------------------------- manifiestos

/** Dependencias que declara cada manifiesto del repo, por carpeta (`""` la raíz). */
export function dependenciasPorCarpeta(repo: RepoFuente): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const leer = (ruta: string) => {
    try {
      return readFileSync(join(repo.raiz, ruta), "utf8");
    } catch {
      return "";
    }
  };
  for (const ruta of repo.archivos) {
    const nombre = ruta.slice(ruta.lastIndexOf("/") + 1);
    const carpeta = ruta.includes("/") ? ruta.slice(0, ruta.lastIndexOf("/")) : "";
    let deps: string[] = [];
    if (nombre === "package.json" || nombre === "composer.json") {
      try {
        const j = JSON.parse(leer(ruta)) as Record<string, Record<string, string> | undefined>;
        deps = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "require", "require-dev"].flatMap((k) => Object.keys(j[k] ?? {}));
      } catch {
        continue;
      }
    } else if (/^requirements[\w.-]*\.txt$/.test(nombre)) {
      deps = leer(ruta).split("\n").map((l) => /^\s*([A-Za-z0-9][\w.-]*)/.exec(l.replace(/#.*/, ""))?.[1] ?? "").filter(Boolean);
    } else if (nombre === "pyproject.toml" || nombre === "Pipfile") {
      const t = leer(ruta);
      for (const m of t.matchAll(/^\s*["']([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*[<>=~!;'"]/gm)) deps.push(m[1]!);
      for (const s of t.matchAll(/^\[(?:tool\.poetry\.(?:dev-)?dependencies|packages|dev-packages)\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/gm)) for (const m of s[1]!.matchAll(/^([A-Za-z0-9][\w.-]*)\s*=/gm)) deps.push(m[1]!);
    } else if (nombre === "go.mod") {
      for (const m of leer(ruta).matchAll(/^(?:require\s+|\t)([\w.-]+\.[\w./-]+)\s+v\S+/gm)) deps.push(m[1]!);
    } else if (nombre === "pom.xml") {
      for (const m of leer(ruta).matchAll(/<groupId>\s*([\w.-]+)\s*<\/groupId>\s*<artifactId>\s*([\w.-]+)\s*<\/artifactId>/g)) deps.push(`${m[1]}:${m[2]}`);
    } else if (/^build\.gradle(\.kts)?$/.test(nombre)) {
      for (const m of leer(ruta).matchAll(/['"]([\w.-]+):([\w.-]+)(?::[^'"]*)?['"]/g)) deps.push(`${m[1]}:${m[2]}`);
    } else if (nombre === "Gemfile") {
      for (const m of leer(ruta).matchAll(/^\s*gem\s+["']([\w.-]+)["']/gm)) deps.push(m[1]!);
    } else if (/\.csproj$/.test(nombre)) {
      const t = leer(ruta);
      for (const m of t.matchAll(/<(?:PackageReference|FrameworkReference)\s+Include="([\w.-]+)"/g)) deps.push(m[1]!);
      const sdk = /<Project\s+Sdk="([\w.-]+)"/.exec(t)?.[1];
      if (sdk) deps.push(sdk);
    } else continue;
    const s = out.get(carpeta) ?? out.set(carpeta, new Set()).get(carpeta)!;
    for (const d of deps) s.add(d.toLowerCase());
  }
  return out;
}

/** Las dependencias que ve un archivo: las de los manifiestos de su carpeta y de las de arriba. */
function dependenciasDe(porCarpeta: Map<string, Set<string>>, archivo: string): Set<string> {
  const out = new Set<string>();
  const partes = archivo.split("/").slice(0, -1);
  for (let i = partes.length; i >= 0; i--) for (const d of porCarpeta.get(partes.slice(0, i).join("/")) ?? []) out.add(d);
  return out;
}

/** El nombre del paquete con el que se declara un módulo importado, para buscarlo en el manifiesto. */
function raizDeModulo(lenguaje: Lenguaje, modulo: string): string {
  if (lenguaje === "js") return modulo.startsWith("@") ? modulo.split("/").slice(0, 2).join("/") : modulo.split("/")[0]!;
  if (lenguaje === "py") return modulo.split(".")[0]!;
  return modulo;
}
const normalizarDep = (d: string) => d.toLowerCase().replace(/[-_.]/g, "");
function declarada(lenguaje: Lenguaje, modulo: string, deps: Set<string>): boolean {
  if (lenguaje === "go") return [...deps].some((d) => modulo === d || modulo.startsWith(d + "/"));
  const raiz = raizDeModulo(lenguaje, modulo);
  if (lenguaje === "py") return [...deps].some((d) => normalizarDep(d) === normalizarDep(raiz) || normalizarDep(d) === normalizarDep(`python-${raiz}`) || normalizarDep(d) === normalizarDep(`py${raiz}`));
  return deps.has(raiz.toLowerCase());
}

// ---------------------------------------------------------------- lectura de un archivo

interface Importacion {
  /** Nombre local (`nodemailer`, `S3Client`, `boto3`, `$mailer`). */
  nombre: string;
  modulo: string;
  linea: number;
  /** `true` si el nombre es el módulo entero (default, namespace, `import x`); `false` si es un miembro nombrado. */
  modulo_entero: boolean;
  /** Un `require("x")(…)` ya crea el cliente: el nombre es una instancia. */
  instancia?: true;
}

const sinComentarios = (texto: string, lenguaje: Lenguaje) => {
  let t = texto.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  if (lenguaje === "py") t = t.replace(/(^|\s)#[^\n]*/g, (m, a: string) => a + " ".repeat(m.length - a.length));
  else t = t.replace(/(^|[^:\w"'`\\])\/\/[^\n]*/g, (m, a: string) => a + " ".repeat(m.length - a.length));
  if (lenguaje === "php") t = t.replace(/(^|\s)#[^\n[]*/g, (m, a: string) => a + " ".repeat(m.length - a.length));
  return t;
};

function importaciones(t: string, lenguaje: Lenguaje): Importacion[] {
  const out: Importacion[] = [];
  const linea = (i: number) => t.slice(0, i).split("\n").length;
  const add = (nombre: string, modulo: string, i: number, modulo_entero: boolean, instancia = false) => {
    if (nombre && /^[\w$.]+$/.test(nombre)) out.push({ nombre, modulo, linea: linea(i), modulo_entero, ...(instancia ? { instancia: true as const } : {}) });
  };
  if (lenguaje === "js") {
    for (const m of t.matchAll(/\bimport\s+(?:type\s+)?([\w$]+)?\s*,?\s*(?:\{([^}]*)\}|\*\s*as\s+([\w$]+))?\s*from\s*['"]([^'"]+)['"]/g)) {
      const modulo = m[4]!;
      if (m[1]) add(m[1], modulo, m.index!, true);
      if (m[3]) add(m[3], modulo, m.index!, true);
      for (const n of (m[2] ?? "").split(",")) {
        const x = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(n);
        if (x) add(x[2] ?? x[1]!, `${modulo}#${x[1]}`, m.index!, false);
      }
    }
    for (const m of t.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)(\s*\()?/g)) add(m[1]!, m[2]!, m.index!, true, !!m[3]);
    for (const m of t.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      for (const n of m[1]!.split(",")) {
        const x = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(n);
        if (x) add(x[2] ?? x[1]!, `${m[2]}#${x[1]}`, m.index!, false);
      }
    }
  } else if (lenguaje === "py") {
    for (const m of t.matchAll(/^[ \t]*import[ \t]+([\w., \t]+)$/gm)) {
      for (const n of m[1]!.split(",")) {
        const x = /^\s*([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(n);
        if (x) add(x[2] ?? x[1]!, x[1]!, m.index!, true);
      }
    }
    for (const m of t.matchAll(/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm)) {
      for (const n of m[2]!.replace(/[()]/g, "").split(",")) {
        const x = /^\s*(\w+)(?:\s+as\s+(\w+))?\s*$/.exec(n);
        if (x) add(x[2] ?? x[1]!, `${m[1]}.${x[1]}`, m.index!, /^[a-z_]/.test(x[1]!) && !/^[A-Z]/.test(x[1]!));
      }
    }
  } else if (lenguaje === "go") {
    const uno = (alias: string | undefined, ruta: string, i: number) => {
      if (alias === "_" || alias === ".") return;
      const ultimo = ruta.split("/").filter((s) => !/^v\d+$/.test(s)).pop()!.replace(/\.v\d+$/, "").replace(/^go-/, "").replace(/-go$/, "").replace(/[^\w]/g, "");
      add(alias ?? ultimo, ruta, i, true);
    };
    for (const m of t.matchAll(/\bimport\s+(\w+\s+)?"([^"]+)"/g)) uno(m[1]?.trim(), m[2]!, m.index!);
    for (const b of t.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) for (const m of b[1]!.matchAll(/(?:^|\n)\s*([\w.]+\s+)?"([^"]+)"/g)) uno(m[1]?.trim(), m[2]!, b.index! + b[0].indexOf(m[0]));
  } else if (lenguaje === "jvm") {
    for (const m of t.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w.]+?)(\.\*)?(?:[ \t]+as[ \t]+(\w+))?[ \t]*;?[ \t]*$/gm)) {
      if (m[2]) continue;
      const nombre = m[3] ?? m[1]!.split(".").pop()!;
      add(nombre, m[1]!, m.index!, false);
    }
  } else if (lenguaje === "php") {
    for (const m of t.matchAll(/^[ \t]*use[ \t]+\\?([\w\\]+)(?:[ \t]+as[ \t]+(\w+))?[ \t]*;/gm)) add(m[2] ?? m[1]!.split("\\").pop()!, m[1]!, m.index!, false);
  }
  return out;
}

/** Un nombre del archivo que lleva a un proveedor: lo importado, un cliente creado o inyectado. */
interface Ligado {
  proveedor: Resuelto;
  /** `modulo`: el módulo o la clase importados; `cliente`: una instancia (creada, inyectada o importada de otro archivo). */
  clase: "modulo" | "funcion" | "cliente";
  /** Lo que eligió el cliente al crearse (`boto3.client("s3")` → `s3`, `new AWS.S3()` → `S3`). */
  sub?: string;
  /** Dónde se creó, para leer su configuración. */
  creado?: { archivo: string; linea: number; fin: number };
}

interface Resuelto {
  servicio: string;
  categoria: CategoriaEfecto;
  dependencia: string;
  clasificado: boolean;
  http?: true;
  porLlamada?: Proveedor["porLlamada"];
  /** AWS sin servicio en el paquete (`boto3`, `aws-sdk` v2): sale de lo que se crea. */
  nube?: true;
}

function categoriaAws(servicio: string): CategoriaEfecto | null {
  if (AWS_NO_EFECTO.test(servicio)) return null;
  return CATEGORIA_AWS.find(([r]) => r.test(servicio))?.[1] ?? "libreria";
}
const nombreAws = (s: string) => `AWS ${s.replace(/^lib-/, "").replace(/-/g, " ").toUpperCase()}`;

/** El proveedor de un módulo importado, o `null` si no es un efecto (excluido, propio del repo, sin declarar). */
function resolverProveedor(lenguaje: Lenguaje, modulo: string, deps: Set<string>, propios: Set<string>): Resuelto | null {
  const sinMiembro = modulo.replace(/#.*$/, "");
  const raiz = raizDeModulo(lenguaje, sinMiembro);
  if (lenguaje === "js" && (sinMiembro.startsWith(".") || sinMiembro.startsWith("/") || propios.has(raiz))) return null;
  if (propios.has(raiz)) return null;
  const clave = `${lenguaje}:${sinMiembro}`;
  const aws = AWS_SERVICIO.exec(clave);
  if (aws) {
    const s = aws.slice(1).find(Boolean)!;
    const c = categoriaAws(s);
    return c ? { servicio: nombreAws(s), categoria: c, dependencia: raiz, clasificado: true } : null;
  }
  if (/^(js:aws-sdk|py:boto3|py:aioboto3|py:botocore)$/.test(clave)) return { servicio: "AWS", categoria: "libreria", dependencia: raiz, clasificado: true, nube: true };
  const prov = CATALOGO.find((p) => p.modulo.test(clave) || (lenguaje === "py" && p.modulo.test(`py:${sinMiembro.replace(/\.[^.]+$/, "")}`)));
  if (prov) {
    // En JavaScript el ts-parser ya lee las llamadas HTTP; un paquete del catálogo tiene que estar en el manifiesto.
    if (prov.http && lenguaje === "js") return null;
    if (!prov.base && (lenguaje === "js" || lenguaje === "go" || lenguaje === "py") && !declarada(lenguaje, sinMiembro, deps)) return null;
    return { servicio: prov.servicio, categoria: prov.categoria, dependencia: lenguaje === "jvm" ? sinMiembro.split(".").slice(0, 3).join(".") : lenguaje === "php" ? (sinMiembro.startsWith("Illuminate\\") ? "laravel" : sinMiembro.split("\\")[0]!) : raiz, clasificado: true, ...(prov.http ? { http: true as const } : {}), ...(prov.porLlamada ? { porLlamada: prov.porLlamada } : {}) };
  }
  // Lo que no reconoce el catálogo: solo en ecosistemas donde el import dice el paquete, y si está en el manifiesto.
  if (lenguaje !== "js" && lenguaje !== "py" && lenguaje !== "go") return null;
  if (!declarada(lenguaje, sinMiembro, deps)) return null;
  if (EXCLUIR.test(raiz) || EXCLUIR.test(raiz.toLowerCase()) || PARECE_NO_EFECTO.test(raiz)) return null;
  return { servicio: raiz, categoria: "libreria", dependencia: raiz, clasificado: false };
}

// ---------------------------------------------------------------- detección

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const HOST = /\b(?:https?|wss?):\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?::\d+)?/i;
const HOST_INTERNO = /^(localhost|.*\.(local|internal|svc|cluster\.local|lan|localdomain|test|example|invalid))$|^\d+\.\d+\.\d+\.\d+$/i;

/** El texto de los argumentos de una llamada, desde su `(` (hasta 600 caracteres). */
function argumentos(t: string, abre: number): { texto: string; fin: number } {
  let n = 0;
  for (let i = abre; i < t.length && i < abre + 600; i++) {
    if (t[i] === "(") n++;
    else if (t[i] === ")" && --n === 0) return { texto: t.slice(abre + 1, i), fin: i };
  }
  return { texto: t.slice(abre + 1, abre + 600), fin: Math.min(t.length, abre + 600) };
}

export interface OpcionesEfectos {
  /** Archivos que no se leen (tests, mocks). */
  esTest?: (ruta: string) => boolean;
  /** Nombres con los que se publican los paquetes del propio repo: importarlos no es usar a un tercero. */
  propios?: string[];
}

/** Efectos externos del repo, en cualquier lenguaje que el catálogo conoce (ver arriba). */
export function efectosDelRepo(repo: RepoFuente, opciones: OpcionesEfectos = {}): EfectoCrudo[] {
  const porCarpeta = dependenciasPorCarpeta(repo);
  const propios = new Set((opciones.propios ?? []).map((p) => p.toLowerCase()));
  const archivos = repo.archivos.filter((a) => lenguajeDeEfectos(a) && !opciones.esTest?.(a));
  const textos = new Map<string, string>();
  const textoDe = (a: string) => {
    if (!textos.has(a)) {
      let t = "";
      try {
        t = readFileSync(join(repo.raiz, a), "utf8");
      } catch {
        /* ilegible */
      }
      textos.set(a, t.length > 600_000 ? "" : sinComentarios(t, lenguajeDeEfectos(a)!));
    }
    return textos.get(a)!;
  };
  const enRepo = new Set(repo.archivos);

  // Un import del repo (relativo o por alias) → el archivo; el alias se resuelve por sufijo de la ruta.
  const resolverLocal = (desde: string, modulo: string, lenguaje: Lenguaje): string | null => {
    const exts = lenguaje === "py" ? [".py", "/__init__.py"] : [".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx", "/index.ts", "/index.js", "/index.tsx", ""];
    const base = desde.includes("/") ? desde.slice(0, desde.lastIndexOf("/")) : "";
    const normal = (p: string) => {
      const out: string[] = [];
      for (const s of p.split("/")) {
        if (s === "..") out.pop();
        else if (s && s !== ".") out.push(s);
      }
      return out.join("/");
    };
    let rutas: string[];
    if (lenguaje === "py") {
      const puntos = /^\.+/.exec(modulo)?.[0].length ?? 0;
      const resto = modulo.slice(puntos).replace(/\./g, "/");
      if (puntos) {
        let b = base;
        for (let i = 1; i < puntos; i++) b = b.includes("/") ? b.slice(0, b.lastIndexOf("/")) : "";
        rutas = [normal(`${b}/${resto}`)];
      } else rutas = [resto];
    } else if (modulo.startsWith(".")) rutas = [normal(`${base}/${modulo}`)];
    else if (/^[@~#]/.test(modulo) || modulo.includes("/")) rutas = [modulo.replace(/^[@~#][\w-]*\//, "")];
    else return null;
    for (const r of rutas) {
      for (const e of exts) if (enRepo.has(r + e)) return r + e;
      // Alias (`@server/utils/x`, `app.clients`): la ruta termina así.
      if (!modulo.startsWith(".")) for (const e of exts) {
        if (!e) continue;
        const hit = repo.archivos.find((a) => a.endsWith(`/${r}${e}`));
        if (hit) return hit;
      }
    }
    return null;
  };

  /** Clientes que crea cada archivo, por nombre, y cuáles exporta (para quien los importa). */
  interface Analisis {
    lenguaje: Lenguaje;
    imps: Importacion[];
    ligados: Map<string, Ligado>;
    exportados: Map<string, Ligado>;
    /** Posiciones de las llamadas que crearon un cliente: no son efectos. */
    creaciones: Set<number>;
  }
  const analisis = new Map<string, Analisis>();

  const analizar = (archivo: string): Analisis => {
    const ya = analisis.get(archivo);
    if (ya) return ya;
    const lenguaje = lenguajeDeEfectos(archivo)!;
    const t = textoDe(archivo);
    const deps = dependenciasDe(porCarpeta, archivo);
    const a: Analisis = { lenguaje, imps: importaciones(t, lenguaje), ligados: new Map(), exportados: new Map(), creaciones: new Set() };
    analisis.set(archivo, a);
    const linea = (i: number) => t.slice(0, i).split("\n").length;
    for (const imp of a.imps) {
      const p = resolverProveedor(lenguaje, imp.modulo, deps, propios);
      if (p) {
        a.ligados.set(imp.nombre, { proveedor: p, clase: imp.instancia ? "cliente" : imp.modulo_entero ? "modulo" : /^[A-Z]/.test(imp.nombre) || lenguaje === "jvm" || lenguaje === "php" ? "modulo" : "funcion", ...(imp.instancia ? { creado: { archivo, linea: imp.linea, fin: imp.linea } } : {}) });
      }
    }
    // Clientes importados de otro archivo del repo (`import { redis } from "../lib/redis"`).
    if (lenguaje === "js" || lenguaje === "py") {
      for (const imp of a.imps) {
        if (a.ligados.has(imp.nombre)) continue;
        const [mod, miembro] = imp.modulo.split("#") as [string, string | undefined];
        const pyMod = lenguaje === "py" ? imp.modulo.replace(/\.[^.]+$/, "") : mod;
        const destino = resolverLocal(archivo, lenguaje === "py" ? pyMod : mod, lenguaje);
        if (!destino || destino === archivo) continue;
        const otro = analizar(destino);
        const clave = lenguaje === "py" ? imp.modulo.split(".").pop()! : (miembro ?? "default");
        const l = otro.exportados.get(clave);
        if (l) a.ligados.set(imp.nombre, l);
      }
    }
    if (!a.ligados.size) return a;

    // Creaciones: `x = <ligado>.crear(…)`, `x = new <Ligado>(…)`, `x := &pkg.Client{…}`, `with Ligado(…) as x`.
    const nombres = [...a.ligados.keys()].sort((p, q) => q.length - p.length);
    if (nombres.length) {
      const alt = nombres.map(esc).join("|");
      const asignacion = new RegExp(
        String.raw`(?:(\bexport\s+(?:default\s+)?)?(?:\b(?:const|let|var|val|final|private|public|protected|static|readonly)\s+)*(?:[\w$<>,.\[\]?]+\s+)?((?:this\.|self\.|\$this->|\$)?[\w$]+)\s*(?::\s*[\w$.<>\[\]|, ]+?)?\s*(?::=|=)(?!=)\s*(?:await\s+)?(new\s+)?&?(` + alt + String.raw`)((?:\s*(?:\.|->|::)\s*[\w$]+)*)\s*([({]))|(?:\bwith\s+(?:new\s+)?(` + alt + String.raw`)((?:\s*\.\s*\w+)*)\s*\(([^)]*)\)\s*as\s+(\w+))|(?:\bexport\s+default\s+(new\s+)?(` + alt + String.raw`)((?:\s*\.\s*[\w$]+)*)\s*\()`,
        "g",
      );
      for (const m of t.matchAll(asignacion)) {
        const ligadoNombre = m[4] ?? m[7] ?? m[12]!;
        const l = a.ligados.get(ligadoNombre)!;
        const cadena = (m[5] ?? m[8] ?? m[13] ?? "").replace(/\s+/g, "").replace(/->|::/g, ".");
        const metodo = cadena.split(".").filter(Boolean).pop();
        const conNew = !!(m[3] ?? m[11]);
        // Solo crea si es `new`, una llamada de creación o el módulo llamado como función; si no, es el efecto mismo.
        const llamaAlLigado = !metodo;
        const crea = conNew || llamaAlLigado || (lenguaje === "py" && metodo !== undefined && /^[A-Z]/.test(metodo)) || (metodo !== undefined && CREA.test(metodo) && (l.clase !== "modulo" || /^[a-z_$]/.test(ligadoNombre) || CLASE_CLIENTE.test(ligadoNombre) || metodo !== "create")) || m[6] === "{";
        if (!crea || (l.clase === "funcion" && !llamaAlLigado && !conNew)) continue;
        if (l.clase === "cliente" && !conNew) continue;
        // `new SimpleMailMessage()`, `new PutObjectCommand(…)`: datos, no un cliente.
        if (CLASE_DATO.test(metodo && /^[A-Z]/.test(metodo) ? metodo : ligadoNombre) && !CLASE_CLIENTE.test(metodo ?? ligadoNombre)) continue;
        const pos = m.index! + m[0].length - 1;
        const destino = (m[2] ?? m[10] ?? "default").replace(/^(this\.|self\.|\$this->|\$)/, "");
        const { texto, fin } = argumentos(t, pos);
        const arg = /^\s*['"]([\w-]+)['"]/.exec(texto)?.[1];
        const sub = l.proveedor.nube ? (arg ?? cadena.split(".").filter(Boolean).pop()) : undefined;
        const nuevo: Ligado = { proveedor: l.proveedor, clase: "cliente", ...(sub ? { sub } : {}), creado: { archivo, linea: linea(m.index!), fin: linea(fin) } };
        a.creaciones.add(m.index! + m[0].lastIndexOf(ligadoNombre));
        if (destino !== "default" || m[12]) a.ligados.set(destino, nuevo);
        // Exporta: `export const x = …`, `export default …`, `module.exports = …` o un módulo de Python de nivel superior.
        const columna = m.index! - t.lastIndexOf("\n", m.index!) - 1;
        if (m[1] || m[12]) a.exportados.set(m[12] || /default/.test(m[1] ?? "") ? "default" : destino, nuevo);
        else if (lenguaje === "py" && columna === 0) a.exportados.set(destino, nuevo);
        else if (lenguaje === "js" && new RegExp(String.raw`export\s*\{[^}]*\b${esc(destino)}\b|module\.exports\s*=\s*\{?[^;]*\b${esc(destino)}\b|exports\.${esc(destino)}\s*=`).test(t)) a.exportados.set(destino, nuevo);
      }
    }
    // Inyectados por tipo: un campo, un parámetro o una propiedad tipados con una clase de un proveedor.
    const tipos = [...a.ligados.entries()].filter(([n, l]) => l.clase === "modulo" && n.length > 1);
    for (const [n, l] of tipos) {
      const tipo = esc(n);
      const patrones: RegExp[] =
        lenguaje === "js"
          ? [new RegExp(String.raw`(?:^|[\s(,])(?:(?:private|protected|public|readonly)\s+)*([\w$]+)\s*[?!]?\s*:\s*${tipo}\b(?![.(])`, "g")]
          : lenguaje === "py"
            ? [new RegExp(String.raw`(?:self\.)?(\w+)\s*:\s*(?:Optional\[)?${tipo}\b(?![.(])`, "g")]
            : lenguaje === "go"
              ? [new RegExp(String.raw`\b([a-zA-Z_]\w*)\s+\*?${tipo}\.\w+`, "g")]
              : lenguaje === "jvm"
                ? [new RegExp(String.raw`\b${tipo}(?:<[^>]*>)?\s+(\w+)\s*[;=),]`, "g"), new RegExp(String.raw`\b(\w+)\s*:\s*${tipo}\b`, "g")]
                : [new RegExp(String.raw`\b${tipo}\s+\$(\w+)`, "g")];
      for (const r of patrones) {
        for (const m of t.matchAll(r)) {
          const v = m[1]!;
          if (a.ligados.has(v) && a.ligados.get(v)!.clase === "cliente") continue;
          if (/^(return|new|const|let|var|func|type|var|package|import|if|for|range)$/.test(v) || a.ligados.has(v)) continue;
          if (CLASE_DATO.test(n) && !CLASE_CLIENTE.test(n)) continue;
          a.ligados.set(v, { proveedor: l.proveedor, clase: "cliente" });
        }
      }
    }
    return a;
  };

  // Configuración de cada creación: variables de entorno de lo que se le pasa, del archivo y de los módulos de
  // configuración que importa (`./config/smtp`), filtradas por el proveedor si alguna lo nombra.
  const envDeCreacion = (c: NonNullable<Ligado["creado"]>, p: Resuelto): string[] => {
    const t = textoDe(c.archivo);
    const lineas = t.split("\n");
    const tramo = variablesDeEntorno(lineas.slice(c.linea - 1, c.fin).join("\n"));
    const lenguaje = lenguajeDeEfectos(c.archivo)!;
    const delArchivo = variablesDeEntorno(t);
    const deConfig = analizar(c.archivo)
      .imps.map((i) => resolverLocal(c.archivo, lenguaje === "py" ? i.modulo.replace(/\.[^.]+$/, "") : i.modulo.replace(/#.*$/, ""), lenguaje))
      .filter((r): r is string => !!r && /(^|[/_.-])(config|configs|configuration|settings|env|environment|secrets)([/_.-]|$)/i.test(r))
      .flatMap((r) => variablesDeEntorno(textoDe(r)));
    const filtro = ENV_DEL_PROVEEDOR(p);
    const candidatas = [...new Set([...delArchivo, ...deConfig])];
    const propias = filtro ? candidatas.filter((v) => filtro.test(v)) : [];
    return [...new Set([...tramo, ...propias])].sort(cmp);
  };

  const out: EfectoCrudo[] = [];
  const envPorProveedor = new Map<string, Set<string>>();
  for (const archivo of archivos) {
    const a = analizar(archivo);
    if (!a.ligados.size) continue;
    const t = textoDe(archivo);
    const linea = (i: number) => t.slice(0, i).split("\n").length;
    const paquete = paqueteDe(repo, archivo);
    const nombres = [...a.ligados.keys()].sort((p, q) => q.length - p.length);
    const vistos = new Set<string>();
    for (const n of nombres) {
      const l = a.ligados.get(n)!;
      // `<n>.<cadena>.<método>(` o, si es una función importada, `<n>(`.
      const r =
        l.clase === "funcion"
          ? new RegExp(String.raw`(?<![\w$.>])(?:await\s+)?(${esc(n)})\s*()()\(`, "g")
          : new RegExp(String.raw`(?<![\w$])(${esc(n)})((?:\s*(?:\?\.|\.|->|::)\s*[\w$]+\s*(?:\([^()]*\))?)*)\s*(?:\?\.|\.|->|::)\s*([\w$]+)\s*\(`, "g");
      for (const m of t.matchAll(r)) {
        const inicio = m.index!;
        const antes = t.slice(Math.max(0, inicio - 8), inicio);
        // Un módulo o una clase no se llaman a través de otro objeto; un cliente sí (`this.x`, `self.x`, `s.x` en Go).
        if (l.clase !== "cliente" && /(?:\.|->)\s*$/.test(antes)) continue;
        if (/new\s+$/.test(antes) && l.clase === "funcion") continue;
        if (a.creaciones.has(inicio)) continue;
        let metodo = l.clase === "funcion" ? n : m[3]!;
        let cadena = (m[2] ?? "").replace(/\s+/g, "").replace(/->|::/g, ".").replace(/\?\./g, ".");
        // `x.enviar(…).then(…)`: el efecto es la última llamada antes de lo que no ejecuta nada.
        while ((NO_EFECTO.has(metodo) || DESPUES.has(metodo)) && /\.[\w$]+\([^()]*\)$/.test(cadena)) {
          const u = /\.([\w$]+)\([^()]*\)$/.exec(cadena)!;
          metodo = u[1]!;
          cadena = cadena.slice(0, u.index);
        }
        cadena = cadena.replace(/\([^()]*\)/g, "()");
        if (NO_EFECTO.has(metodo)) continue;
        if (l.clase !== "cliente" && !cadena && CONFIGURA.test(metodo)) continue;
        if (ARMA.test(metodo)) continue;
        // Una clase de datos (`PutObjectRequest.builder()`) arma lo que se manda; el efecto es la llamada del cliente.
        if (l.clase === "modulo" && CLASE_DATO.test(n) && !CLASE_CLIENTE.test(n)) continue;
        if (l.clase === "modulo" && !cadena && CREA.test(metodo) && (/^[a-z_$]/.test(n) || CLASE_CLIENTE.test(n)) && metodo !== "send") continue;
        if (l.clase === "funcion" && CREA.test(metodo)) continue;
        const llamada = `${n.replace(/^\$/, "")}${cadena}${l.clase === "funcion" ? "" : "." + metodo}`;
        let p = l.proveedor;
        let categoria: CategoriaEfecto | null = p.categoria;
        let servicio = p.servicio;
        if (p.nube) {
          const sub = l.sub ?? cadena.split(".").filter(Boolean)[0];
          categoria = sub ? categoriaAws(sub) : "libreria";
          if (!categoria) continue;
          servicio = sub ? nombreAws(sub) : "AWS";
        }
        if (p.porLlamada) categoria = p.porLlamada.find(([re]) => re.test(llamada))?.[1] ?? categoria;
        // Sin clasificar: solo cuenta lo que manda algo.
        if (!p.clasificado && !VERBO_SALIDA.test(metodo)) continue;
        const posMetodo = inicio + (m[0].lastIndexOf(metodo + "(") >= 0 ? m[0].lastIndexOf(metodo + "(") : m[0].lastIndexOf(metodo));
        const ln = linea(posMetodo);
        let host: string | undefined;
        if (p.http) {
          const abre = t.indexOf("(", posMetodo);
          const { texto } = argumentos(t, abre);
          const h = HOST.exec(texto)?.[1]?.toLowerCase();
          if (h && !HOST_INTERNO.test(h)) {
            host = h;
            servicio = h;
          } else {
            // Sin host: un efecto solo si la URL sale de una variable de un proveedor (`EMAIL_HOST`).
            const env = variablesDeEntorno(texto).find((v) => ENV_CATEGORIA.some(([re]) => re.test(v)));
            if (!env) continue;
            categoria = ENV_CATEGORIA.find(([re]) => re.test(env))![1];
            servicio = env;
            (envPorProveedor.get(`${env}\u0000http`) ?? envPorProveedor.set(`${env}\u0000http`, new Set()).get(`${env}\u0000http`)!).add(env);
          }
          if (categoria === "http_externo" && !host) continue;
        }
        const clave = `${ln}\u0000${llamada}`;
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        const env = l.creado && !p.http ? envDeCreacion(l.creado, { ...p, servicio, categoria: categoria! }) : [];
        const k = `${servicio}\u0000${p.dependencia}`;
        const acum = envPorProveedor.get(k) ?? envPorProveedor.set(k, new Set()).get(k)!;
        for (const v of env) acum.add(v);
        if (p.http && !host) acum.add(servicio);
        out.push({ paquete, archivo, linea: ln, categoria: categoria!, servicio, dependencia: p.dependencia, llamada, ...(host ? { host } : {}), clasificado: p.clasificado });
      }
    }
  }
  // Un cliente inyectado no dice cómo se configura: lleva la configuración de las creaciones del mismo proveedor.
  for (const e of out) {
    const env = envPorProveedor.get(`${e.servicio}\u0000${e.dependencia}`);
    if (env?.size) e.env = [...env].sort(cmp);
  }
  return out.sort((p, q) => cmp(p.archivo, q.archivo) || p.linea - q.linea || cmp(p.llamada, q.llamada));
}
