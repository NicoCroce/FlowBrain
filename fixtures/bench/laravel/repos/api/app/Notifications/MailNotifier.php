<?php

namespace App\Notifications;

use App\Contracts\Notifier;
use Illuminate\Support\Facades\Log;

class MailNotifier implements Notifier
{
    public function send(int $userId, string $message): void
    {
        Log::info('mail', ['user' => $userId, 'message' => $message]);
    }
}
