<?php

namespace App\UseCase;

use App\Entity\Order;
use Doctrine\ORM\EntityManagerInterface;

class CreateOrder implements UseCase
{
    public function __construct(private EntityManagerInterface $em) {}

    public function execute(array $entry): mixed
    {
        $order = new Order();
        $this->em->persist($order);
        return $order;
    }
}
