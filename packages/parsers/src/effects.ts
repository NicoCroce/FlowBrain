import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cmp } from "@flowbrain/core";
import { packageOf, type EffectCategory, type RawEffect, type SourceRepo } from "./types.js";

/**
 * External effects of each method: SDKs, libraries that execute something outside the process and third-party APIs.
 * Without depending on each language's parser: it crosses the manifest dependencies (`package.json`,
 * `requirements.txt`, `pyproject.toml`, `go.mod`, `pom.xml`, `build.gradle`, `composer.json`) with what the code
 * imports, with the clients it creates from that (`createX()`, `new Client()`, `boto3.client("s3")`,
 * `redis.NewClient(…)`), stored in a field or a variable, exported from another file or injected by type (`private
 * readonly s3: S3Client`), and with the calls on them (`this.transporter.sendMail(…)`). Each call is an effect with its
 * line: the index attributes it to the method that contains it, like a table access.
 *
 * A small catalog recognizes the known providers and their category; an exclusion list and a name heuristic leave out
 * what is not an effect (logging, pure utilities, validation, dates, the ORM already mapped as tables, frameworks). A
 * third-party dependency that is in neither and is used to send something (`send`, `publish`, `upload`…) stays as an
 * unclassified `library`: a gap with a task for the agent.
 *
 * HTTP: in JavaScript and TypeScript ts-parser resolves it (`calls`) and the indexer decides whether the host belongs
 * to a service of the system; in other languages, an HTTP client call is an effect only if the URL names an external
 * host or a provider's environment variable (`EMAIL_HOST`): otherwise it may be another service of the system.
 */

type Language = "js" | "py" | "go" | "jvm" | "php";
const LANGUAGES: Array<[RegExp, Language]> = [
  [/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|astro)$/, "js"],
  [/\.py$/, "py"],
  [/\.go$/, "go"],
  [/\.(java|kt|kts|scala|groovy)$/, "jvm"],
  [/\.php$/, "php"],
];
export const effectsLanguage = (path: string): Language | null => (path.endsWith(".d.ts") ? null : (LANGUAGES.find(([r]) => r.test(path))?.[1] ?? null));

interface Provider {
  service: string;
  category: EffectCategory;
  /**
   * Against `<language>:<imported module>` (`js:nodemailer`, `py:google.cloud.storage`, `jvm:com.stripe.model.Charge`).
   */
  module: RegExp;
  /** Comes with the language or the framework: it does not need to be seen in the manifest. */
  base?: true;
  /** Generic HTTP client: it is an effect only if the URL names an external host or a provider's variable. */
  http?: true;
  /** The category depends on what is called (`admin.messaging().send` → messaging). */
  byCall?: Array<[RegExp, EffectCategory]>;
}

const P = (service: string, category: EffectCategory, module: RegExp, extra: Partial<Provider> = {}): Provider => ({ service, category, module, ...extra });
/** Catalog of known providers. What is neither here nor in the exclusion, if it sends something, stays as `library`. */
const CATALOG: Provider[] = [
  // ---- mail
  P("SMTP", "mail", /^(js:nodemailer|js:emailjs|py:smtplib|py:aiosmtplib|py:flask_mail|py:django\.core\.mail|go:net\/smtp|go:gopkg\.in\/(gomail|mail)\.v\d|go:github\.com\/(go-gomail\/gomail|wneessen\/go-mail|jordan-wright\/email)|jvm:(javax|jakarta)\.mail\b.*|jvm:org\.springframework\.mail\b.*|jvm:org\.apache\.commons\.mail\b.*|php:PHPMailer\\.*|php:Symfony\\Component\\Mailer\\.*|php:Swift_.*|php:Illuminate\\Support\\Facades\\Mail)$/, { base: true }),
  P("SendGrid", "mail", /^(js:@sendgrid\/(mail|client)|py:sendgrid(\..*)?|go:github\.com\/sendgrid\/sendgrid-go.*|jvm:com\.sendgrid\b.*|php:SendGrid\b.*)$/),
  P("Mailgun", "mail", /^(js:mailgun(\.js|-js)|py:mailgun.*|go:github\.com\/mailgun\/mailgun-go.*|php:Mailgun\\.*)$/),
  P("Postmark", "mail", /^(js:postmark|py:postmarker.*|php:Postmark\\.*)$/),
  P("Resend", "mail", /^(js:resend|py:resend|go:github\.com\/resend\/resend-go.*|php:Resend\b.*)$/),
  P("Brevo", "mail", /^(js:@getbrevo\/brevo|js:sib-api-v3-sdk|py:sib_api_v3_sdk.*)$/),
  // ---- almacenamiento
  P("Google Cloud Storage", "storage", /^(js:@google-cloud\/storage|py:google\.cloud\.storage|go:cloud\.google\.com\/go\/storage|jvm:com\.google\.cloud\.storage\b.*)$/),
  P("Firestore", "storage", /^(js:@google-cloud\/firestore|py:google\.cloud\.firestore|go:cloud\.google\.com\/go\/firestore)$/),
  P("Azure Blob Storage", "storage", /^(js:@azure\/storage-blob|py:azure\.storage\.blob|go:github\.com\/Azure\/azure-sdk-for-go\/sdk\/storage\/azblob.*|jvm:com\.azure\.storage\.blob\b.*)$/),
  P("MinIO", "storage", /^(js:minio|py:minio|go:github\.com\/minio\/minio-go.*|jvm:io\.minio\b.*)$/),
  P("Cloudinary", "storage", /^(js:cloudinary|py:cloudinary(\..*)?|php:Cloudinary\\.*)$/),
  P("Supabase", "storage", /^(js:@supabase\/supabase-js|py:supabase)$/),
  P("Firebase", "storage", /^(js:firebase-admin(\/.*)?|py:firebase_admin(\..*)?|go:firebase\.google\.com\/go.*|jvm:com\.google\.firebase\b.*|php:Kreait\\Firebase\\.*)$/, {
    byCall: [
      [/messaging/i, "messaging"],
      [/firestore|database|storage|bucket|collection|doc\b/i, "storage"],
      [/auth/i, "library"],
    ],
  }),
  P("Laravel Storage", "storage", /^php:Illuminate\\Support\\Facades\\Storage$/, { base: true }),
  // ---- payments
  P("Stripe", "payments", /^(js:stripe|py:stripe(\..*)?|go:github\.com\/stripe\/stripe-go.*|jvm:com\.stripe\b.*|php:Stripe\\.*)$/),
  P("PayPal", "payments", /^(js:@paypal\/.*|js:paypal-rest-sdk|py:paypalrestsdk.*|py:paypalcheckoutsdk.*|jvm:com\.paypal\b.*|php:PayPal\\.*)$/),
  P("Mercado Pago", "payments", /^(js:mercadopago|py:mercadopago|go:github\.com\/mercadopago\/.*|jvm:com\.mercadopago\b.*|php:MercadoPago\\.*)$/),
  P("Braintree", "payments", /^(js:braintree|py:braintree|jvm:com\.braintreegateway\b.*|php:Braintree\\.*)$/),
  P("Adyen", "payments", /^(js:@adyen\/api-library|py:Adyen|jvm:com\.adyen\b.*|php:Adyen\\.*)$/),
  P("Square", "payments", /^(js:square|py:square(\..*)?|jvm:com\.squareup\.square\b.*)$/),
  P("Razorpay", "payments", /^(js:razorpay|py:razorpay|php:Razorpay\\.*)$/),
  P("Mollie", "payments", /^(js:@mollie\/api-client|py:mollie.*|php:Mollie\\.*)$/),
  // ---- messaging
  P("Twilio", "messaging", /^(js:twilio|py:twilio(\..*)?|go:github\.com\/twilio\/twilio-go.*|jvm:com\.twilio\b.*|php:Twilio\\.*)$/),
  P("Vonage", "messaging", /^(js:@vonage\/.*|js:nexmo|py:vonage|jvm:com\.vonage\b.*|php:Vonage\\.*)$/),
  P("Slack", "messaging", /^(js:@slack\/(web-api|webhook|bolt)|py:slack_sdk(\..*)?|go:github\.com\/slack-go\/slack|jvm:com\.slack\.api\b.*)$/),
  P("Telegram", "messaging", /^(js:telegraf|js:node-telegram-bot-api|js:grammy|py:telegram(\..*)?|py:aiogram.*|go:github\.com\/go-telegram-bot-api\/.*)$/),
  P("Discord", "messaging", /^(js:discord\.js|py:discord(\..*)?)$/),
  P("Web Push", "messaging", /^(js:web-push|py:pywebpush|php:Minishlink\\WebPush\\.*)$/),
  P("Expo Push", "messaging", /^(js:expo-server-sdk|py:exponent_server_sdk)$/),
  P("OneSignal", "messaging", /^(js:@onesignal\/node-onesignal|js:onesignal-node|py:onesignal.*)$/),
  P("Pusher", "messaging", /^(js:pusher|py:pusher|php:Pusher\\.*)$/),
  P("Google Pub/Sub", "messaging", /^(js:@google-cloud\/pubsub|py:google\.cloud\.pubsub.*|go:cloud\.google\.com\/go\/pubsub|jvm:com\.google\.cloud\.pubsub\b.*)$/),
  P("Azure Service Bus", "messaging", /^(js:@azure\/service-bus|py:azure\.servicebus.*|jvm:com\.azure\.messaging\.servicebus\b.*)$/),
  // ---- cache
  P("Redis", "cache", /^(js:redis|js:ioredis|js:@redis\/client|js:@upstash\/redis|js:@nestjs-modules\/ioredis|js:@liaoliaots\/nestjs-redis|py:redis(\..*)?|py:aioredis|go:github\.com\/(redis|go-redis)\/(go-)?redis.*|go:github\.com\/gomodule\/redigo.*|jvm:redis\.clients\.jedis\b.*|jvm:io\.lettuce\b.*|jvm:org\.springframework\.data\.redis\b.*|jvm:org\.redisson\b.*|php:Predis\\.*|php:Illuminate\\Support\\Facades\\Redis)$/, { base: true }),
  P("Memcached", "cache", /^(js:memcached|js:memjs|py:pymemcache.*|py:memcache|go:github\.com\/bradfitz\/gomemcache.*)$/),
  P("Laravel Cache", "cache", /^php:Illuminate\\Support\\Facades\\Cache$/, { base: true }),
  // ---- IA
  P("OpenAI", "ai", /^(js:openai|js:@azure\/openai|py:openai(\..*)?|go:github\.com\/(sashabaranov\/go-openai|openai\/openai-go).*|jvm:com\.theokanning\.openai\b.*|jvm:com\.openai\b.*|php:OpenAI\b.*)$/),
  P("Anthropic", "ai", /^(js:@anthropic-ai\/sdk|py:anthropic(\..*)?|go:github\.com\/anthropics\/anthropic-sdk-go.*|jvm:com\.anthropic\b.*)$/),
  P("Google Gemini", "ai", /^(js:@google\/(generative-ai|genai)|py:google\.(generativeai|genai)(\..*)?|go:github\.com\/google\/generative-ai-go.*|go:google\.golang\.org\/genai)$/),
  P("Vercel AI SDK", "ai", /^js:ai$/),
  P("Mistral", "ai", /^(js:@mistralai\/mistralai|py:mistralai(\..*)?)$/),
  P("Cohere", "ai", /^(js:cohere-ai|py:cohere)$/),
  P("Groq", "ai", /^(js:groq-sdk|py:groq)$/),
  P("Replicate", "ai", /^(js:replicate|py:replicate)$/),
  P("LangChain", "ai", /^(js:@langchain\/(openai|anthropic|google-genai|mistralai|groq)|py:langchain_(openai|anthropic|google_genai|mistralai))$/),
  // ---- HTTP (outside JavaScript: ts-parser already reads fetch, axios and company)
  P("HTTP", "external_http", /^(py:requests|py:httpx|py:aiohttp|py:urllib3|py:urllib\.request|go:net\/http|go:github\.com\/go-resty\/resty.*|jvm:okhttp3\b.*|jvm:org\.springframework\.web\.(client|reactive\.function\.client)\b.*|jvm:java\.net\.http\b.*|jvm:org\.apache\.(http|hc)\b.*|jvm:retrofit2\b.*|php:GuzzleHttp\\.*|php:Illuminate\\Support\\Facades\\Http|php:Symfony\\Contracts\\HttpClient\\.*|php:Symfony\\Component\\HttpClient\\.*)$/, { base: true, http: true }),
];

/** AWS, Google Cloud and Azure: one package per service; the category comes from the service. */
const AWS_SERVICE = /^(?:js:@aws-sdk\/client-([\w-]+)|js:@aws-sdk\/lib-(storage|dynamodb)|go:github\.com\/aws\/aws-sdk-go(?:-v2)?\/service\/(\w+).*|jvm:software\.amazon\.awssdk\.services\.(\w+)\b.*|jvm:com\.amazonaws\.services\.(\w+)\b.*|php:Aws\\(\w+)\\.*)$/;
const AWS_CATEGORY: Array<[RegExp, EffectCategory]> = [
  [/^(s3|storage|dynamodb|dynamodbv2|efs|glacier|lib-dynamodb|rds-data|timestream)/i, "storage"],
  [/^(ses|sesv2)$/i, "mail"],
  [/^(sns|sqs|eventbridge|events|kinesis|firehose|pinpoint|pinpoint-sms-voice|iot-data-plane)/i, "messaging"],
  [/^(bedrock|sagemaker-runtime|comprehend|rekognition|textract|polly|translate|transcribe)/i, "ai"],
  [/^(elasticache|memorydb)/i, "cache"],
];
const AWS_NO_EFFECT = /^(sts|sso|sso-oidc|cognito-identity|ssm|secrets-manager|secretsmanager|kms|iam)$/i;

/** What is not an effect: logging, utilities, validation, dates, ORMs and drivers (mapped as tables), frameworks. */
const EXCLUDE = new RegExp(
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
/** Name heuristic for what is in no list: tools, types, UI, utilities, logging. */
const LOOKS_NO_EFFECT = /(^|[-/@_.])(types?|lint|eslint|prettier|tests?|jest|vitest|mocks?|vite|webpack|babel|rollup|esbuild|logs?|logger|logging|util|utils|helpers?|dates?|times?|uuid|valid\w*|schemas?|i18n|intl|format\w*|parsers?|css|styles?|icons?|ui|react|vue|svelte|angular|router|plugins?|loaders?|config|env|cli|dev|polyfills?|crypto|hash|jwt|bcrypt|orm|sql|db|mongo|postgres|mysql|sqlite)([-/_.]|$)/i;

/** Methods that are never the effect: subscriptions, promise chaining, client lifecycle. */
const NO_EFFECT = new Set(["on", "once", "off", "addListener", "removeListener", "removeAllListeners", "use", "then", "catch", "finally", "bind", "call", "apply", "toString", "valueOf", "toJSON", "connect", "close", "quit", "disconnect", "end", "destroy", "release", "duplicate", "isOpen", "isReady", "build", "builder"]);
/** On the module or the class (not on an instance): configuration, not an effect. */
const CONFIGURE = /^(set[A-Z_]\w*|config\w*|init\w*|initialize\w*|register\w*|use\w*|default\w*|getInstance|instance|region|credentials|apiKey|api_key|\w*(Auth|Options|Config|Credentials|Params|Input|Request))$/;
/** What is done with the result of an already executed effect (`requests.get(u).json()`, `rdb.Set(…).Err()`). */
const AFTER = new Set(["json", "text", "Err", "Result", "Val", "Bytes", "Body", "raise_for_status", "unwrap", "promise", "toPromise", "arrayBuffer", "blob", "getBody", "getContent", "toArray", "all", "first", "one", "exec", "lean", "value", "get"]);
/** On an instance: setters and assembly, not an effect (`msg.setTo`, `req.withBucket`). */
const BUILD = /^(set[A-Z_]\w*|with[A-Z]\w*|add[A-Z]\w*)$/;
/** Classes that are data (a message, an order, options), not a client: what is created with them executes nothing. */
const CLASS_DATA = /(Message|Request|Command|Options|Input|Params|Config|Builder|Attachment|Body|Address|Response|Event|Payload)$/;
/** Calls that create a client (if the result is stored). */
const CREATE = /^(create\w*|new\w*|init\w*|initializeApp|build\w*|builder|get\w*Client|client|resource|Session|session|from\w*|with\w*|connect\w*|open\w*|Client|Redis|Dial\w*|standard|default\w*|getInstance|instance|Default\w*|New\w*)$/;
/** Class name that is a client: `X.create()` on it creates the client; on another (`Charge.create`), it executes. */
const CLASS_CLIENT = /(Client|Transport\w*|Session|Connection|Pool|Factory|Builder|Mailer|Api|SDK|Service|Multiplexer)$/i;
/**
 * Verbs of something that leaves the process: this is how the effect of a library the catalog does not know is
 * recognized.
 */
const VERB_OUTPUT = /^(send|post|put|patch|publish|upload|download|request|fetch|invoke|charge|notify|push|enqueue|dispatch|deliver|transfer|subscribe|track|capture|execute|call)\w*$/i;

/**
 * Words of each category in an environment variable name: they filter the configuration and name an HTTP without a
 * host.
 */
const ENV_CATEGORY: Array<[RegExp, EffectCategory]> = [
  [/MAIL|SMTP|SENDGRID|MAILGUN|POSTMARK|RESEND|BREVO/, "mail"],
  [/S3|BUCKET|STORAGE|BLOB|GCS|MINIO|CLOUDINARY|FIRESTORE|DYNAMO/, "storage"],
  [/STRIPE|PAYPAL|MERCADO_?PAGO|\bMP_|BRAINTREE|ADYEN|PAYMENT|PAGO|CHECKOUT|RAZORPAY|MOLLIE/, "payments"],
  [/TWILIO|SMS|SNS|SQS|FCM|PUSH|SLACK|TELEGRAM|WHATSAPP|DISCORD|VONAGE|ONESIGNAL|PUBSUB|SERVICE_?BUS/, "messaging"],
  [/REDIS|CACHE|MEMCACHE/, "cache"],
  [/OPENAI|ANTHROPIC|CLAUDE|GEMINI|GENAI|LLM|MISTRAL|COHERE|GROQ|REPLICATE|BEDROCK|_AI_|^AI_/, "ai"],
];
/** The category of a provider by the name of the variable that configures it (`EMAIL_HOST` → mail), or `null`. */
export const variableCategory = (name: string): EffectCategory | null => ENV_CATEGORY.find(([re]) => re.test(name))?.[1] ?? null;
/** An internet host that is not on an internal network (`localhost`, `*.internal`, an IP, a name without a domain). */
export const isExternalHost = (host: string) => host.includes(".") && !HOST_INTERNAL.test(host);
const PROVIDER_ENV = (p: { service: string; category: EffectCategory }) => {
  const own = p.service.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !/^(AWS|GOOGLE|AZURE|CLOUD|HTTP|API)$/.test(w));
  const ofCategory = ENV_CATEGORY.find(([, c]) => c === p.category)?.[0].source;
  const sources = [...own, ...(ofCategory ? [ofCategory] : []), ...(p.service.startsWith("AWS") ? ["AWS"] : [])];
  return sources.length ? new RegExp(sources.join("|")) : null;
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
export function environmentVariables(text: string): string[] {
  const out = new Set<string>();
  for (const r of ENV) for (const m of text.matchAll(r)) out.add(m[1]!);
  return [...out].sort(cmp);
}

// ---------------------------------------------------------------- manifests

/** Dependencies declared by each manifest of the repo, per folder (`""` the root). */
export function dependenciesByFolder(repo: SourceRepo): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const read = (path: string) => {
    try {
      return readFileSync(join(repo.root, path), "utf8");
    } catch {
      return "";
    }
  };
  for (const path of repo.files) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    let deps: string[] = [];
    if (name === "package.json" || name === "composer.json") {
      try {
        const j = JSON.parse(read(path)) as Record<string, Record<string, string> | undefined>;
        deps = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "require", "require-dev"].flatMap((k) => Object.keys(j[k] ?? {}));
      } catch {
        continue;
      }
    } else if (/^requirements[\w.-]*\.txt$/.test(name)) {
      deps = read(path).split("\n").map((l) => /^\s*([A-Za-z0-9][\w.-]*)/.exec(l.replace(/#.*/, ""))?.[1] ?? "").filter(Boolean);
    } else if (name === "pyproject.toml" || name === "Pipfile") {
      const t = read(path);
      for (const m of t.matchAll(/^\s*["']([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*[<>=~!;'"]/gm)) deps.push(m[1]!);
      for (const s of t.matchAll(/^\[(?:tool\.poetry\.(?:dev-)?dependencies|packages|dev-packages)\]\s*\n([\s\S]*?)(?=^\[|(?![\s\S]))/gm)) for (const m of s[1]!.matchAll(/^([A-Za-z0-9][\w.-]*)\s*=/gm)) deps.push(m[1]!);
    } else if (name === "go.mod") {
      for (const m of read(path).matchAll(/^(?:require\s+|\t)([\w.-]+\.[\w./-]+)\s+v\S+/gm)) deps.push(m[1]!);
    } else if (name === "pom.xml") {
      for (const m of read(path).matchAll(/<groupId>\s*([\w.-]+)\s*<\/groupId>\s*<artifactId>\s*([\w.-]+)\s*<\/artifactId>/g)) deps.push(`${m[1]}:${m[2]}`);
    } else if (/^build\.gradle(\.kts)?$/.test(name)) {
      for (const m of read(path).matchAll(/['"]([\w.-]+):([\w.-]+)(?::[^'"]*)?['"]/g)) deps.push(`${m[1]}:${m[2]}`);
    } else if (name === "Gemfile") {
      for (const m of read(path).matchAll(/^\s*gem\s+["']([\w.-]+)["']/gm)) deps.push(m[1]!);
    } else if (/\.csproj$/.test(name)) {
      const t = read(path);
      for (const m of t.matchAll(/<(?:PackageReference|FrameworkReference)\s+Include="([\w.-]+)"/g)) deps.push(m[1]!);
      const sdk = /<Project\s+Sdk="([\w.-]+)"/.exec(t)?.[1];
      if (sdk) deps.push(sdk);
    } else continue;
    const s = out.get(folder) ?? out.set(folder, new Set()).get(folder)!;
    for (const d of deps) s.add(d.toLowerCase());
  }
  return out;
}

/** The dependencies a file sees: those of the manifests of its folder and the ones above. */
function dependenciesOf(byFolder: Map<string, Set<string>>, file: string): Set<string> {
  const out = new Set<string>();
  const parts = file.split("/").slice(0, -1);
  for (let i = parts.length; i >= 0; i--) for (const d of byFolder.get(parts.slice(0, i).join("/")) ?? []) out.add(d);
  return out;
}

/** The package name a manifest declares an imported module with, to look it up in the manifest. */
function moduleRoot(language: Language, module: string): string {
  if (language === "js") return module.startsWith("@") ? module.split("/").slice(0, 2).join("/") : module.split("/")[0]!;
  if (language === "py") return module.split(".")[0]!;
  return module;
}
const normalizeDep = (d: string) => d.toLowerCase().replace(/[-_.]/g, "");
function declared(language: Language, module: string, deps: Set<string>): boolean {
  if (language === "go") return [...deps].some((d) => module === d || module.startsWith(d + "/"));
  const root = moduleRoot(language, module);
  if (language === "py") return [...deps].some((d) => normalizeDep(d) === normalizeDep(root) || normalizeDep(d) === normalizeDep(`python-${root}`) || normalizeDep(d) === normalizeDep(`py${root}`));
  return deps.has(root.toLowerCase());
}

// ---------------------------------------------------------------- reading a file

interface Import {
  /** Local name (`nodemailer`, `S3Client`, `boto3`, `$mailer`). */
  name: string;
  module: string;
  line: number;
  /** `true` if the name is the whole module (default, namespace, `import x`); `false` if it is a named member. */
  whole_module: boolean;
  /** A `require("x")(…)` already creates the client: the name is an instance. */
  instance?: true;
}

const withoutComments = (text: string, language: Language) => {
  let t = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  if (language === "py") t = t.replace(/(^|\s)#[^\n]*/g, (m, a: string) => a + " ".repeat(m.length - a.length));
  else t = t.replace(/(^|[^:\w"'`\\])\/\/[^\n]*/g, (m, a: string) => a + " ".repeat(m.length - a.length));
  if (language === "php") t = t.replace(/(^|\s)#[^\n[]*/g, (m, a: string) => a + " ".repeat(m.length - a.length));
  return t;
};

function imports(t: string, language: Language): Import[] {
  const out: Import[] = [];
  const line = (i: number) => t.slice(0, i).split("\n").length;
  const add = (name: string, module: string, i: number, module_whole: boolean, instance = false) => {
    if (name && /^[\w$.]+$/.test(name)) out.push({ name, module, line: line(i), whole_module: module_whole, ...(instance ? { instance: true as const } : {}) });
  };
  if (language === "js") {
    for (const m of t.matchAll(/\bimport\s+(?:type\s+)?([\w$]+)?\s*,?\s*(?:\{([^}]*)\}|\*\s*as\s+([\w$]+))?\s*from\s*['"]([^'"]+)['"]/g)) {
      const module = m[4]!;
      if (m[1]) add(m[1], module, m.index!, true);
      if (m[3]) add(m[3], module, m.index!, true);
      for (const n of (m[2] ?? "").split(",")) {
        const x = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(n);
        if (x) add(x[2] ?? x[1]!, `${module}#${x[1]}`, m.index!, false);
      }
    }
    for (const m of t.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)(\s*\()?/g)) add(m[1]!, m[2]!, m.index!, true, !!m[3]);
    for (const m of t.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      for (const n of m[1]!.split(",")) {
        const x = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(n);
        if (x) add(x[2] ?? x[1]!, `${m[2]}#${x[1]}`, m.index!, false);
      }
    }
  } else if (language === "py") {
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
  } else if (language === "go") {
    const one = (alias: string | undefined, path: string, i: number) => {
      if (alias === "_" || alias === ".") return;
      const last = path.split("/").filter((s) => !/^v\d+$/.test(s)).pop()!.replace(/\.v\d+$/, "").replace(/^go-/, "").replace(/-go$/, "").replace(/[^\w]/g, "");
      add(alias ?? last, path, i, true);
    };
    for (const m of t.matchAll(/\bimport\s+(\w+\s+)?"([^"]+)"/g)) one(m[1]?.trim(), m[2]!, m.index!);
    for (const b of t.matchAll(/\bimport\s*\(([\s\S]*?)\)/g)) for (const m of b[1]!.matchAll(/(?:^|\n)\s*([\w.]+\s+)?"([^"]+)"/g)) one(m[1]?.trim(), m[2]!, b.index! + b[0].indexOf(m[0]));
  } else if (language === "jvm") {
    for (const m of t.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w.]+?)(\.\*)?(?:[ \t]+as[ \t]+(\w+))?[ \t]*;?[ \t]*$/gm)) {
      if (m[2]) continue;
      const name = m[3] ?? m[1]!.split(".").pop()!;
      add(name, m[1]!, m.index!, false);
    }
  } else if (language === "php") {
    for (const m of t.matchAll(/^[ \t]*use[ \t]+\\?([\w\\]+)(?:[ \t]+as[ \t]+(\w+))?[ \t]*;/gm)) add(m[2] ?? m[1]!.split("\\").pop()!, m[1]!, m.index!, false);
  }
  return out;
}

/** A name in the file that leads to a provider: what was imported, a created or injected client. */
interface Linked {
  provider: Resolved;
  /**
   * `module`: the imported module or class; `client`: an instance (created, injected or imported from another file).
   */
  class: "module" | "function" | "client";
  /** What the client chose when created (`boto3.client("s3")` → `s3`, `new AWS.S3()` → `S3`). */
  sub?: string;
  /** Where it was created, to read its configuration. */
  created?: { file: string; line: number; end: number };
}

interface Resolved {
  service: string;
  category: EffectCategory;
  dependency: string;
  classified: boolean;
  http?: true;
  byCall?: Provider["byCall"];
  /** AWS without a service in the package (`boto3`, `aws-sdk` v2): it comes from what is created. */
  cloud?: true;
}

function awsCategory(service: string): EffectCategory | null {
  if (AWS_NO_EFFECT.test(service)) return null;
  return AWS_CATEGORY.find(([r]) => r.test(service))?.[1] ?? "library";
}
const awsName = (s: string) => `AWS ${s.replace(/^lib-/, "").replace(/-/g, " ").toUpperCase()}`;

/** The provider of an imported module, or `null` if it is not an effect (excluded, the repo's own, undeclared). */
function resolverProvider(language: Language, module: string, deps: Set<string>, own: Set<string>): Resolved | null {
  const withoutMember = module.replace(/#.*$/, "");
  const root = moduleRoot(language, withoutMember);
  if (language === "js" && (withoutMember.startsWith(".") || withoutMember.startsWith("/") || own.has(root))) return null;
  if (own.has(root)) return null;
  const key = `${language}:${withoutMember}`;
  const aws = AWS_SERVICE.exec(key);
  if (aws) {
    const s = aws.slice(1).find(Boolean)!;
    const c = awsCategory(s);
    return c ? { service: awsName(s), category: c, dependency: root, classified: true } : null;
  }
  if (/^(js:aws-sdk|py:boto3|py:aioboto3|py:botocore)$/.test(key)) return { service: "AWS", category: "library", dependency: root, classified: true, cloud: true };
  const prov = CATALOG.find((p) => p.module.test(key) || (language === "py" && p.module.test(`py:${withoutMember.replace(/\.[^.]+$/, "")}`)));
  if (prov) {
    // In JavaScript ts-parser already reads the HTTP calls; a catalog package has to be in the manifest.
    if (prov.http && language === "js") return null;
    if (!prov.base && (language === "js" || language === "go" || language === "py") && !declared(language, withoutMember, deps)) return null;
    return { service: prov.service, category: prov.category, dependency: language === "jvm" ? withoutMember.split(".").slice(0, 3).join(".") : language === "php" ? (withoutMember.startsWith("Illuminate\\") ? "laravel" : withoutMember.split("\\")[0]!) : root, classified: true, ...(prov.http ? { http: true as const } : {}), ...(prov.byCall ? { byCall: prov.byCall } : {}) };
  }
  // What the catalog does not recognize: only in ecosystems where the import names the package, and if it is in the
  // manifest.
  if (language !== "js" && language !== "py" && language !== "go") return null;
  if (!declared(language, withoutMember, deps)) return null;
  if (EXCLUDE.test(root) || EXCLUDE.test(root.toLowerCase()) || LOOKS_NO_EFFECT.test(root)) return null;
  return { service: root, category: "library", dependency: root, classified: false };
}

// ---------------------------------------------------------------- detection

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const HOST = /\b(?:https?|wss?):\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?::\d+)?/i;
const HOST_INTERNAL = /^(localhost|.*\.(local|internal|svc|cluster\.local|lan|localdomain|test|example|invalid))$|^\d+\.\d+\.\d+\.\d+$/i;

/** The text of a call's arguments, from its `(` (up to 600 characters). */
function parseArguments(t: string, opens: number): { text: string; end: number } {
  let n = 0;
  for (let i = opens; i < t.length && i < opens + 600; i++) {
    if (t[i] === "(") n++;
    else if (t[i] === ")" && --n === 0) return { text: t.slice(opens + 1, i), end: i };
  }
  return { text: t.slice(opens + 1, opens + 600), end: Math.min(t.length, opens + 600) };
}

export interface EffectsOptions {
  /** Files that are not read (tests, mocks). */
  isTest?: (path: string) => boolean;
  /** Names the repo's own packages are published with: importing them is not using a third party. */
  own?: string[];
}

/** External effects of the repo, in any language the catalog knows (see above). */
export function repoEffects(repo: SourceRepo, options: EffectsOptions = {}): RawEffect[] {
  const byFolder = dependenciesByFolder(repo);
  const ownItems = new Set((options.own ?? []).map((p) => p.toLowerCase()));
  const files = repo.files.filter((a) => effectsLanguage(a) && !options.isTest?.(a));
  const texts = new Map<string, string>();
  const textOf = (a: string) => {
    if (!texts.has(a)) {
      let t = "";
      try {
        t = readFileSync(join(repo.root, a), "utf8");
      } catch {
        /* ilegible */
      }
      texts.set(a, t.length > 600_000 ? "" : withoutComments(t, effectsLanguage(a)!));
    }
    return texts.get(a)!;
  };
  const inRepo = new Set(repo.files);

  // A repo import (relative or by alias) → the file; the alias is resolved by path suffix.
  const resolverLocal = (fromCommit: string, module: string, language: Language): string | null => {
    const exts = language === "py" ? [".py", "/__init__.py"] : [".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx", "/index.ts", "/index.js", "/index.tsx", ""];
    const base = fromCommit.includes("/") ? fromCommit.slice(0, fromCommit.lastIndexOf("/")) : "";
    const normal = (p: string) => {
      const out: string[] = [];
      for (const s of p.split("/")) {
        if (s === "..") out.pop();
        else if (s && s !== ".") out.push(s);
      }
      return out.join("/");
    };
    let paths: string[];
    if (language === "py") {
      const points = /^\.+/.exec(module)?.[0].length ?? 0;
      const rest = module.slice(points).replace(/\./g, "/");
      if (points) {
        let b = base;
        for (let i = 1; i < points; i++) b = b.includes("/") ? b.slice(0, b.lastIndexOf("/")) : "";
        paths = [normal(`${b}/${rest}`)];
      } else paths = [rest];
    } else if (module.startsWith(".")) paths = [normal(`${base}/${module}`)];
    else if (/^[@~#]/.test(module) || module.includes("/")) paths = [module.replace(/^[@~#][\w-]*\//, "")];
    else return null;
    for (const r of paths) {
      for (const e of exts) if (inRepo.has(r + e)) return r + e;
      // Alias (`@server/utils/x`, `app.clients`): the path ends like this.
      if (!module.startsWith(".")) for (const e of exts) {
        if (!e) continue;
        const hit = repo.files.find((a) => a.endsWith(`/${r}${e}`));
        if (hit) return hit;
      }
    }
    return null;
  };

  /** Clients each file creates, by name, and which ones it exports (for whoever imports them). */
  interface Analysis {
    language: Language;
    imps: Import[];
    bound: Map<string, Linked>;
    exported: Map<string, Linked>;
    /** Positions of the calls that created a client: they are not effects. */
    creations: Set<number>;
  }
  const analysis = new Map<string, Analysis>();

  const analyze = (file: string): Analysis => {
    const already = analysis.get(file);
    if (already) return already;
    const language = effectsLanguage(file)!;
    const t = textOf(file);
    const deps = dependenciesOf(byFolder, file);
    const a: Analysis = { language, imps: imports(t, language), bound: new Map(), exported: new Map(), creations: new Set() };
    analysis.set(file, a);
    const line = (i: number) => t.slice(0, i).split("\n").length;
    for (const imp of a.imps) {
      const p = resolverProvider(language, imp.module, deps, ownItems);
      if (p) {
        a.bound.set(imp.name, { provider: p, class: imp.instance ? "client" : imp.whole_module ? "module" : /^[A-Z]/.test(imp.name) || language === "jvm" || language === "php" ? "module" : "function", ...(imp.instance ? { created: { file, line: imp.line, end: imp.line } } : {}) });
      }
    }
    // Clients imported from another file of the repo (`import { redis } from "../lib/redis"`).
    if (language === "js" || language === "py") {
      for (const imp of a.imps) {
        if (a.bound.has(imp.name)) continue;
        const [mod, member] = imp.module.split("#") as [string, string | undefined];
        const pyMod = language === "py" ? imp.module.replace(/\.[^.]+$/, "") : mod;
        const target = resolverLocal(file, language === "py" ? pyMod : mod, language);
        if (!target || target === file) continue;
        const other = analyze(target);
        const key = language === "py" ? imp.module.split(".").pop()! : (member ?? "default");
        const l = other.exported.get(key);
        if (l) a.bound.set(imp.name, l);
      }
    }
    if (!a.bound.size) return a;

    // Creations: `x = <bound>.create(…)`, `x = new <Bound>(…)`, `x := &pkg.Client{…}`, `with Bound(…) as x`.
    const names = [...a.bound.keys()].sort((p, q) => q.length - p.length);
    if (names.length) {
      const alt = names.map(esc).join("|");
      const assignment = new RegExp(
        String.raw`(?:(\bexport\s+(?:default\s+)?)?(?:\b(?:const|let|var|val|final|private|public|protected|static|readonly)\s+)*(?:[\w$<>,.\[\]?]+\s+)?((?:this\.|self\.|\$this->|\$)?[\w$]+)\s*(?::\s*[\w$.<>\[\]|, ]+?)?\s*(?::=|=)(?!=)\s*(?:await\s+)?(new\s+)?&?(` + alt + String.raw`)((?:\s*(?:\.|->|::)\s*[\w$]+)*)\s*([({]))|(?:\bwith\s+(?:new\s+)?(` + alt + String.raw`)((?:\s*\.\s*\w+)*)\s*\(([^)]*)\)\s*as\s+(\w+))|(?:\bexport\s+default\s+(new\s+)?(` + alt + String.raw`)((?:\s*\.\s*[\w$]+)*)\s*\()`,
        "g",
      );
      for (const m of t.matchAll(assignment)) {
        const linkedName = m[4] ?? m[7] ?? m[12]!;
        const l = a.bound.get(linkedName)!;
        const chain = (m[5] ?? m[8] ?? m[13] ?? "").replace(/\s+/g, "").replace(/->|::/g, ".");
        const method = chain.split(".").filter(Boolean).pop();
        const withNew = !!(m[3] ?? m[11]);
        // It only creates if it is `new`, a creation call or the module called as a function; otherwise it is the
        // effect itself.
        const callsLinked = !method;
        const creates = withNew || callsLinked || (language === "py" && method !== undefined && /^[A-Z]/.test(method)) || (method !== undefined && CREATE.test(method) && (l.class !== "module" || /^[a-z_$]/.test(linkedName) || CLASS_CLIENT.test(linkedName) || method !== "create")) || m[6] === "{";
        if (!creates || (l.class === "function" && !callsLinked && !withNew)) continue;
        if (l.class === "client" && !withNew) continue;
        // `new SimpleMailMessage()`, `new PutObjectCommand(…)`: data, not a client.
        if (CLASS_DATA.test(method && /^[A-Z]/.test(method) ? method : linkedName) && !CLASS_CLIENT.test(method ?? linkedName)) continue;
        const pos = m.index! + m[0].length - 1;
        const target = (m[2] ?? m[10] ?? "default").replace(/^(this\.|self\.|\$this->|\$)/, "");
        const { text, end } = parseArguments(t, pos);
        const arg = /^\s*['"]([\w-]+)['"]/.exec(text)?.[1];
        const sub = l.provider.cloud ? (arg ?? chain.split(".").filter(Boolean).pop()) : undefined;
        const fresh: Linked = { provider: l.provider, class: "client", ...(sub ? { sub } : {}), created: { file, line: line(m.index!), end: line(end) } };
        a.creations.add(m.index! + m[0].lastIndexOf(linkedName));
        if (target !== "default" || m[12]) a.bound.set(target, fresh);
        // Exports: `export const x = …`, `export default …`, `module.exports = …` or a top-level Python module.
        const column = m.index! - t.lastIndexOf("\n", m.index!) - 1;
        if (m[1] || m[12]) a.exported.set(m[12] || /default/.test(m[1] ?? "") ? "default" : target, fresh);
        else if (language === "py" && column === 0) a.exported.set(target, fresh);
        else if (language === "js" && new RegExp(String.raw`export\s*\{[^}]*\b${esc(target)}\b|module\.exports\s*=\s*\{?[^;]*\b${esc(target)}\b|exports\.${esc(target)}\s*=`).test(t)) a.exported.set(target, fresh);
      }
    }
    // Injected by type: a field, a parameter or a property typed with a provider class.
    const types = [...a.bound.entries()].filter(([n, l]) => l.class === "module" && n.length > 1);
    for (const [n, l] of types) {
      const type = esc(n);
      const patterns: RegExp[] =
        language === "js"
          ? [new RegExp(String.raw`(?:^|[\s(,])(?:(?:private|protected|public|readonly)\s+)*([\w$]+)\s*[?!]?\s*:\s*${type}\b(?![.(])`, "g")]
          : language === "py"
            ? [new RegExp(String.raw`(?:self\.)?(\w+)\s*:\s*(?:Optional\[)?${type}\b(?![.(])`, "g")]
            : language === "go"
              ? [new RegExp(String.raw`\b([a-zA-Z_]\w*)\s+\*?${type}\.\w+`, "g")]
              : language === "jvm"
                ? [new RegExp(String.raw`\b${type}(?:<[^>]*>)?\s+(\w+)\s*[;=),]`, "g"), new RegExp(String.raw`\b(\w+)\s*:\s*${type}\b`, "g")]
                : [new RegExp(String.raw`\b${type}\s+\$(\w+)`, "g")];
      for (const r of patterns) {
        for (const m of t.matchAll(r)) {
          const v = m[1]!;
          if (a.bound.has(v) && a.bound.get(v)!.class === "client") continue;
          if (/^(return|new|const|let|var|func|type|var|package|import|if|for|range)$/.test(v) || a.bound.has(v)) continue;
          if (CLASS_DATA.test(n) && !CLASS_CLIENT.test(n)) continue;
          a.bound.set(v, { provider: l.provider, class: "client" });
        }
      }
    }
    return a;
  };

  // Configuration of each creation: environment variables of what is passed to it, of the file and of the configuration
  // modules it imports (`./config/smtp`), filtered by provider if any names it.
  const creationEnv = (c: NonNullable<Linked["created"]>, p: Resolved): string[] => {
    const t = textOf(c.file);
    const lines = t.split("\n");
    const stretch = environmentVariables(lines.slice(c.line - 1, c.end).join("\n"));
    const language = effectsLanguage(c.file)!;
    const ofFile = environmentVariables(t);
    const ofConfig = analyze(c.file)
      .imps.map((i) => resolverLocal(c.file, language === "py" ? i.module.replace(/\.[^.]+$/, "") : i.module.replace(/#.*$/, ""), language))
      .filter((r): r is string => !!r && /(^|[/_.-])(config|configs|configuration|settings|env|environment|secrets)([/_.-]|$)/i.test(r))
      .flatMap((r) => environmentVariables(textOf(r)));
    const filter = PROVIDER_ENV(p);
    const candidates = [...new Set([...ofFile, ...ofConfig])];
    const own = filter ? candidates.filter((v) => filter.test(v)) : [];
    return [...new Set([...stretch, ...own])].sort(cmp);
  };

  const out: RawEffect[] = [];
  const envByProvider = new Map<string, Set<string>>();
  for (const file of files) {
    const a = analyze(file);
    if (!a.bound.size) continue;
    const t = textOf(file);
    const line = (i: number) => t.slice(0, i).split("\n").length;
    const pkg = packageOf(repo, file);
    const names = [...a.bound.keys()].sort((p, q) => q.length - p.length);
    const seen = new Set<string>();
    for (const n of names) {
      const l = a.bound.get(n)!;
      // `<n>.<chain>.<method>(` or, if it is an imported function, `<n>(`.
      const r =
        l.class === "function"
          ? new RegExp(String.raw`(?<![\w$.>])(?:await\s+)?(${esc(n)})\s*()()\(`, "g")
          : new RegExp(String.raw`(?<![\w$])(${esc(n)})((?:\s*(?:\?\.|\.|->|::)\s*[\w$]+\s*(?:\([^()]*\))?)*)\s*(?:\?\.|\.|->|::)\s*([\w$]+)\s*\(`, "g");
      for (const m of t.matchAll(r)) {
        const start = m.index!;
        const before = t.slice(Math.max(0, start - 8), start);
        // A module or a class is not called through another object; a client is (`this.x`, `self.x`, `s.x` in Go).
        if (l.class !== "client" && /(?:\.|->)\s*$/.test(before)) continue;
        if (/new\s+$/.test(before) && l.class === "function") continue;
        if (a.creations.has(start)) continue;
        let method = l.class === "function" ? n : m[3]!;
        let chain = (m[2] ?? "").replace(/\s+/g, "").replace(/->|::/g, ".").replace(/\?\./g, ".");
        // `x.send(…).then(…)`: the effect is the last call before what executes nothing.
        while ((NO_EFFECT.has(method) || AFTER.has(method)) && /\.[\w$]+\([^()]*\)$/.test(chain)) {
          const u = /\.([\w$]+)\([^()]*\)$/.exec(chain)!;
          method = u[1]!;
          chain = chain.slice(0, u.index);
        }
        chain = chain.replace(/\([^()]*\)/g, "()");
        if (NO_EFFECT.has(method)) continue;
        if (l.class !== "client" && !chain && CONFIGURE.test(method)) continue;
        if (BUILD.test(method)) continue;
        // A data class (`PutObjectRequest.builder()`) builds what is sent; the effect is the client's call.
        if (l.class === "module" && CLASS_DATA.test(n) && !CLASS_CLIENT.test(n)) continue;
        if (l.class === "module" && !chain && CREATE.test(method) && (/^[a-z_$]/.test(n) || CLASS_CLIENT.test(n)) && method !== "send") continue;
        if (l.class === "function" && CREATE.test(method)) continue;
        const rawCall = `${n.replace(/^\$/, "")}${chain}${l.class === "function" ? "" : "." + method}`;
        let p = l.provider;
        let category: EffectCategory | null = p.category;
        let service = p.service;
        if (p.cloud) {
          const sub = l.sub ?? chain.split(".").filter(Boolean)[0];
          category = sub ? awsCategory(sub) : "library";
          if (!category) continue;
          service = sub ? awsName(sub) : "AWS";
        }
        if (p.byCall) category = p.byCall.find(([re]) => re.test(rawCall))?.[1] ?? category;
        // Unclassified: only what sends something counts.
        if (!p.classified && !VERB_OUTPUT.test(method)) continue;
        const posMethod = start + (m[0].lastIndexOf(method + "(") >= 0 ? m[0].lastIndexOf(method + "(") : m[0].lastIndexOf(method));
        const ln = line(posMethod);
        let host: string | undefined;
        if (p.http) {
          const opens = t.indexOf("(", posMethod);
          const { text } = parseArguments(t, opens);
          const h = HOST.exec(text)?.[1]?.toLowerCase();
          if (h && !HOST_INTERNAL.test(h)) {
            host = h;
            service = h;
          } else {
            // No host: an effect only if the URL comes from a provider variable (`EMAIL_HOST`).
            const env = environmentVariables(text).find((v) => ENV_CATEGORY.some(([re]) => re.test(v)));
            if (!env) continue;
            category = ENV_CATEGORY.find(([re]) => re.test(env))![1];
            service = env;
            (envByProvider.get(`${env}\u0000http`) ?? envByProvider.set(`${env}\u0000http`, new Set()).get(`${env}\u0000http`)!).add(env);
          }
          if (category === "external_http" && !host) continue;
        }
        const key = `${ln}\u0000${rawCall}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const env = l.created && !p.http ? creationEnv(l.created, { ...p, service, category: category! }) : [];
        const k = `${service}\u0000${p.dependency}`;
        const acc = envByProvider.get(k) ?? envByProvider.set(k, new Set()).get(k)!;
        for (const v of env) acc.add(v);
        if (p.http && !host) acc.add(service);
        out.push({ package: pkg, file, line: ln, category: category!, service, dependency: p.dependency, call: rawCall, ...(host ? { host } : {}), classified: p.classified });
      }
    }
  }
  // An injected client does not say how it is configured: it takes the configuration of the creations of the same
  // provider.
  for (const e of out) {
    const env = envByProvider.get(`${e.service}\u0000${e.dependency}`);
    if (env?.size) e.env = [...env].sort(cmp);
  }
  return out.sort((p, q) => cmp(p.file, q.file) || p.line - q.line || cmp(p.call, q.call));
}
