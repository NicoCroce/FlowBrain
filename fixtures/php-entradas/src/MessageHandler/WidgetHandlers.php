<?php

namespace App\MessageHandler;

use Symfony\Component\Messenger\Attribute\AsMessageHandler;

class WidgetHandlers
{
    #[AsMessageHandler]
    public function onPing(PingWidget $message): void
    {
    }

    #[AsMessageHandler(handles: ResetWidget::class)]
    public function reset($message): void
    {
    }

    public function helper(string $x): void
    {
    }
}
