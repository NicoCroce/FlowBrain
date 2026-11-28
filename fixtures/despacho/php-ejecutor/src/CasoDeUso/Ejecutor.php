<?php

namespace App\CasoDeUso;

/** Ejecutor genérico: corre el caso que le pasan, con el manejo de errores en un solo lugar. */
class Ejecutor
{
    public function correr(CasoDeUso $caso, array $entrada): mixed
    {
        try {
            return $caso->ejecutar($entrada);
        } catch (\Throwable $e) {
            throw new \RuntimeException($e->getMessage());
        }
    }
}
