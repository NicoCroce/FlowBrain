<?php

namespace App\EventListener;

use Symfony\Component\EventDispatcher\Attribute\AsEventListener;

#[AsEventListener(event: 'kernel.request', method: 'onRequest')]
class LocaleListener
{
    public function onRequest($event): void
    {
    }
}
