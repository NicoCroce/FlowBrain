<?php

namespace App\MessageHandler;

use Symfony\Component\Messenger\Handler\MessageHandlerInterface;

class ArchiveOrderHandler implements MessageHandlerInterface
{
    public function __invoke(ArchiveOrder $message): void
    {
    }
}
