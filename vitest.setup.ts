import { existsSync } from "node:fs";

// Fuera de macOS no hay sandbox y un extractor aprobado no corre hasta que alguien lo acepta (dec. 266). Los extractores
// de las pruebas son los fixtures de este repo, así que acá se acepta: sin esto, toda prueba que indexa con un extractor
// falla en Linux y en Windows. La prueba del bloqueo pasa su propio `env`, y esta variable no la alcanza.
if (!(process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec"))) process.env["FLOWBRAIN_EXTRACTORES_SIN_SANDBOX"] ??= "1";
