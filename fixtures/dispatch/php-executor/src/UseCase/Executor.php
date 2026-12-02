<?php

namespace App\UseCase;

/** Ejecutor genérico: corre el caso que le pasan, con el manejo de errores en un solo lugar. */
class Executor
{
    public function run(UseCase $case, array $entry): mixed
    {
        try {
            return $case->execute($entry);
        } catch (\Throwable $e) {
            throw new \RuntimeException($e->getMessage());
        }
    }
}
