<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'invoices_emitidas')]
class Invoice
{
    #[ORM\Id]
    #[ORM\Column]
    private ?int $id = null;
}
