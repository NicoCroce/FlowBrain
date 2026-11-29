<?php

namespace App;

class AdaptadorDeErrores
{
    public function adaptar(\Throwable $e): \Exception
    {
        return new \Exception($e->getMessage());
    }
}

class Repositorio
{
    public function guardar(int $monto): int
    {
        return $monto;
    }

    public function revertir(int $monto): void
    {
    }
}

class Pagos
{
    private Repositorio $repo;
    private AdaptadorDeErrores $errores;

    public function __construct(Repositorio $repo, AdaptadorDeErrores $errores)
    {
        $this->repo = $repo;
        $this->errores = $errores;
    }

    public function cobrar(int $monto): int
    {
        try {
            return $this->repo->guardar($monto);
        } catch (\Throwable $e) {
            $this->repo->revertir($monto);
            throw $this->errores->adaptar($e);
        }
    }
}
