<?php

namespace App\Contracts;

interface Notifier
{
    public function send(int $userId, string $message): void;
}
