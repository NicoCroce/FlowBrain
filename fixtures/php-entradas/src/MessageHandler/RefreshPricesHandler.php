<?php

namespace App\MessageHandler;

use App\Message\RefreshPrices;
use App\Models\Widget;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

#[AsMessageHandler]
class RefreshPricesHandler
{
    public function __invoke(RefreshPrices $message): void
    {
        Widget::count();
    }
}
