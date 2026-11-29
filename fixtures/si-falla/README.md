# Camino de error (`si_falla`)

Un repo sintético por lenguaje con llamadas que solo ocurren si algo falla (dentro de un `catch`, `except`, `rescue`,
un `.catch(cb)`, un `onError` o un `if err != nil`) junto a llamadas del flujo. Lo usa
`packages/parsers/test/si-falla.test.ts`.
