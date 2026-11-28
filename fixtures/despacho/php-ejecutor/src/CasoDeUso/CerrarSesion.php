<?php

namespace App\CasoDeUso;

use App\Entity\Sesion;
use Doctrine\ORM\EntityManagerInterface;

class CerrarSesion implements CasoDeUso
{
    public function __construct(private EntityManagerInterface $em) {}

    public function ejecutar(array $entrada): mixed
    {
        $sesion = $this->em->getRepository(Sesion::class)->find($entrada['id']);
        $this->em->remove($sesion);
        return null;
    }
}
