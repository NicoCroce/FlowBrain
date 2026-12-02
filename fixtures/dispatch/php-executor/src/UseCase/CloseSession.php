<?php

namespace App\UseCase;

use App\Entity\Session;
use Doctrine\ORM\EntityManagerInterface;

class CloseSession implements UseCase
{
    public function __construct(private EntityManagerInterface $em) {}

    public function execute(array $entry): mixed
    {
        $session = $this->em->getRepository(Session::class)->find($entry['id']);
        $this->em->remove($session);
        return null;
    }
}
