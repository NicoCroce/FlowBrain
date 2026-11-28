<?php

namespace App\CasoDeUso;

use App\Entity\Pedido;
use Doctrine\ORM\EntityManagerInterface;

class CrearPedido implements CasoDeUso
{
    public function __construct(private EntityManagerInterface $em) {}

    public function ejecutar(array $entrada): mixed
    {
        $pedido = new Pedido();
        $this->em->persist($pedido);
        return $pedido;
    }
}
