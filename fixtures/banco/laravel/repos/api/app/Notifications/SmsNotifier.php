<?php

namespace App\Notifications;

use App\Contracts\Notifier;
use Illuminate\Support\Facades\Log;

class SmsNotifier implements Notifier
{
    public function send(int $userId, string $message): void
    {
        Log::info('sms', ['user' => $userId, 'message' => $message]);
    }
}
