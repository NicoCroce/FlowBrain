Imports que salen del repo (dec. 313). `web/` es el repo indexado; `api/` es otro paquete del monorepo (otro cerebro) y
`base.config.js` vive en la raíz del monorepo. `@api/*` es un alias del tsconfig de `web` que apunta afuera: ni ese
import ni `../../base.config.js` son huecos de lectura de `web`. `@/falta` sí lo es: el alias apunta adentro y el
archivo no está.
