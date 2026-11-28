<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'sesiones')]
class Sesion
{
    #[ORM\Id]
    #[ORM\Column]
    private ?int $id = null;
}
