<?php

namespace App\CasoDeUso;

interface CasoDeUso
{
    public function ejecutar(array $entrada): mixed;
}
