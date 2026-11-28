<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'pedidos')]
class Pedido
{
    #[ORM\Id]
    #[ORM\Column]
    private ?int $id = null;
}
