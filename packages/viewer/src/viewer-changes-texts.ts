/**
 * What the server says about a change (why a condition has no data, why the pull requests could not be read, what could not
 * be measured) comes in English, like every engine text. The Changes screens show it in the viewer's language: each entry is
 * [what the server says, with its variable parts captured, how it is said in Spanish]. What is not here is shown as it came:
 * an untranslated reason is better than none. Plain JavaScript inside `String.raw`: no backticks or `${`.
 */
export const CHANGES_TEXTS_JS = String.raw`
(function () {
  "use strict";
  var ES = [
    [/^that is not what the change alters now: .*$/, "el código cambió desde que abriste la página: recargala y volvé a mirar el test"],
    [/^(\d+) test files could not run: (.+) (?:is|are) not installed$/, "$1 archivos de test no se pudieron correr: falta instalar $2"],
    [/^(?:that failure is not in the last run of the change|the code changed after the last run): run the tests again$/, "el código cambió desde la última corrida: volvé a correr los tests"],
    [/^the tests are running$/, "los tests están corriendo"],
    [/^the tests were not run for this change$/, "todavía no se corrieron los tests de este cambio"],
    [/^the run found no tests to execute$/, "la corrida no encontró tests para ejecutar"],
    [/^no test verifies what this change touches, and the change brings none$/, "ningún test verifica lo que toca este cambio, y el cambio no trae ninguno"],
    [/^the change has no test files to run$/, "el cambio no tiene archivos de test para correr"],
    [/^no use case reaches this code: .*$/, "ningún caso de uso llega a este código: no se puede decir que sus reglas estén cubiertas"],
    [/^there is no coverage report for this change$/, "no hay un reporte de cobertura de este cambio"],
    [/^the tests have not been run with coverage yet, and no coverage report was found in the clone$/, "todavía no se corrieron los tests con cobertura, y no hay un reporte en el repositorio"],
    [/^the report (.+) is older than the last commit: run the tests again$/, "el reporte $1 es anterior al último commit: volvé a correr los tests"],
    [/^the coverage report could not be read: (.+)$/, "no se pudo leer el reporte de cobertura: $1"],
    [/^not analyzed yet$/, "todavía sin analizar"],
    [/^its code could not be fetched$/, "no se pudo traer su código"],
    [/^The brain is not in git: the rules of a change cannot travel with it\.$/, "El cerebro no está en git: las reglas de un cambio no pueden viajar con él."],
    [/^The brain is in another repository \((.+)\), with no branch (.+) and no work file that names it: the rules of this change are not there\.$/, "El cerebro está en otro repositorio ($1), que no tiene la rama $2 ni un archivo de trabajo que la nombre: las reglas de este cambio no están."],
    [/^Its use cases and rules are read from the branch (.+) of (.+)\.$/, "Sus casos de uso y reglas se leen de la rama $1 de $2."],
    [/^(.+) is not indexed yet: run flowbrain brains apply (.+)$/, "$1 todavía no está indexado: corré flowbrain brains apply $2"],
    [/^no test runner was recognized for (.+)$/, "no se reconoció con qué se corren los tests de $1"],
    [/^The profile of (\S+) says how these tests run \((.+)\), but it does not describe this code: (.+)\. It was not used: study its tests again\.$/, "El perfil de $1 dice cómo se corren estos tests ($2), pero no describe este código: $3. No se usó: hay que volver a estudiar sus tests."],
    [/^(.+) cannot run only some tests, as its profile says: it runs them all\.$/, "$1 no puede correr solo algunos tests, según su perfil: los corre todos."],
    [/^the tests passed, but this engine leaves no result of each one$/, "los tests pasaron, pero este motor no deja el resultado de cada uno"],
    [/^the tests did not pass \(exit code (.+)\), and this engine does not say which ones$/, "los tests no pasaron (código de salida $1), y este motor no dice cuáles"],
    [/^No coverage: its profile names no coverage report\.$/, "Sin cobertura: su perfil no nombra un reporte."],
    [/^its profile names no coverage report$/, "su perfil no nombra un reporte de cobertura"],
    [/^no test runner could be started$/, "no se pudo iniciar ningún corredor de tests"],
    [/^the command configured for this repo is empty$/, "el comando configurado para este repositorio está vacío"],
    [/^(\S+) is declared by (.+) but its binary is not in node_modules\/\.bin: .*$/, "$2 declara $1, pero no está en node_modules/.bin: instalá las dependencias (FlowBrain nunca descarga un corredor)"],
    [/^(\S+) is declared by (.+) but vendor\/bin\/\S+ is missing: run composer install$/, "$2 declara $1, pero falta en vendor/bin: corré composer install"],
    [/^(\S+) was not found in the PATH$/, "no se encontró $1 en el PATH"],
    [/^pytest is not installed for the python of this project .*$/, "pytest no está instalado en el python de este proyecto"],
    [/^No coverage: (\S+) has no coverage provider installed: add (\S+) as a dev dependency.*$/, "Sin cobertura: $1 no tiene instalado con qué medirla. Agregá $2 como dependencia de desarrollo."],
    [/^No coverage: (.+)\.$/, "Sin cobertura: $1."],
    [/^Left out, they belong to another .+ package or runner \((.+)\): (.+)\.$/, "Quedaron afuera porque son de otro paquete u otro corredor ($1): $2."],
    [/^Left out, no test runner was recognized for them: (.+)\.$/, "Quedaron afuera porque no se reconoció con qué se corren: $1."],
    [/^The GitHub CLI \(gh\) is not installed\..*$/, "No está instalado el CLI de GitHub (gh). Instalalo desde cli.github.com y corré gh auth login: FlowBrain lee los PRs con tu propia sesión."],
    [/^The GitHub CLI has no session for this host\..*$/, "El CLI de GitHub no tiene sesión en este servidor. Corré gh auth login (alcanza con permiso de lectura)."],
    [/^GitHub does not know this repository, or your session cannot see it\.$/, "GitHub no conoce este repositorio, o tu sesión no lo puede ver."],
    [/^GitHub denied the read: ([\s\S]+)$/, "GitHub no permitió la lectura: $1"],
    [/^GitHub could not be reached: ([\s\S]+)$/, "No se pudo llegar a GitHub: $1"],
    [/^Bitbucket could not be reached \((.+)\)\.$/, "No se pudo llegar a Bitbucket ($1)."],
    [/^Bitbucket denied the read \((.+)\)\. Check that .*$/, "Bitbucket no permitió la lectura ($1). Revisá que la credencial esté vigente y pueda leer repositorios y pull requests."],
    [/^Bitbucket does not know this repository, or the credential cannot see it\.$/, "Bitbucket no conoce este repositorio, o la credencial no lo puede ver."],
    [/^The clone has no remote: .*$/, "El repositorio no tiene remoto: no hay de dónde leer sus PRs."],
    [/^The remote (.+) is not GitHub or Bitbucket Cloud\.$/, "El remoto $1 no es de GitHub ni de Bitbucket Cloud."],
    [/^Fetching its commits failed: ([\s\S]+)$/, "No se pudieron traer sus commits: $1"],
    [/^The commits of this pull request are not in the clone.*$/, "Los commits de este PR no están en el repositorio local."],
    [/^The branch lives in another repository \((.+)\).*$/, "La rama está en otro repositorio ($1), que Bitbucket no deja leer desde este remoto."],
    [/^There is no base branch in the clone to compare with\.$/, "No hay una rama base en el repositorio local para comparar."],
    [/^git could not simulate the merge\.$/, "git no pudo simular el merge."],
    [/^files outside the index \(.+\): ([\s\S]+)$/, "Archivos fuera del índice, no se pudo medir a qué llegan: $1"],
    [/^changes outside any symbol \(.+\): ([\s\S]+)$/, "Cambios fuera de una función o clase (imports, configuración, código suelto): $1"],
    [/^types or constants no indexed symbol names \(.+\): ([\s\S]+)$/, "Tipos o constantes que nada de lo indexado nombra: $1"],
    [/^no known caller for (.+?): nothing in the indexed code[\s\S]*$/, "No se sabe quién llama a $1: nada de lo indexado lo hace. Puede que lo invoque el framework o que sea código sin uso."],
    [/^(\d+) changed functions? ha(?:s|ve) no known caller[\s\S]*$/, "De $1 funciones cambiadas no se sabe quién las llama (las invoca el framework o es código sin uso): no se conoce su alcance."],
    [/^there is no code index [\s\S]*$/, "No hay índice de código: no se pudieron medir los casos de uso, las reglas ni el alcance."],
    [/^the reach of the change could not be measured: ([\s\S]+)$/, "No se pudo medir el alcance del cambio: $1"],
    [/^rules of this change with references the index no longer finds \(.+?\): ([\s\S]+)$/, "Reglas de este cambio con referencias que el índice ya no encuentra (un archivo movido o un test renombrado): $1"],
    [/^(\d+) declared test cases? ha(?:s|ve) no result in the run[\s\S]*$/, "$1 casos de test declarados no tuvieron resultado en la corrida: figuran sin correr."],
    [/^The change touches no file: .*$/, "El cambio no toca ningún archivo: no hay mapa para dibujar."],
    [/^None of the changed code is in a chain of the index: .*$/, "Nada de lo que cambió está en un recorrido del índice: el mapa queda vacío."],
    [/^Some symbols have no recorded end line[\s\S]*$/, "El índice no dice dónde terminan algunas funciones: su cobertura puede incluir algunas líneas vecinas."],
    [/^The index of the change has a problem: ([\s\S]+)$/, "El índice del cambio tiene un problema: $1"],
    [/^Could not link (\S+) from the clone [\s\S]*$/, "No se pudo enlazar $1 del repositorio: algunos tipos pueden quedar sin resolver."]
  ];
  var say = function (text) {
    var t = String(text == null ? "" : text);
    if (!(window.brainI18n && window.brainI18n.lang === "es")) return t;
    for (var i = 0; i < ES.length; i++) if (ES[i][0].test(t)) return t.replace(ES[i][0], ES[i][1]);
    return t;
  };
  window.changesSay = function (text) { var s = say(text); return s.charAt(0).toUpperCase() + s.slice(1); };
})();
`;
