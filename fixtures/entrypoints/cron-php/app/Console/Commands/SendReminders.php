<?php

namespace App\Console\Commands;

use App\Models\Reminder;
use Illuminate\Console\Command;

class SendReminders extends Command
{
    protected $signature = 'reminders:send {--all}';

    public function handle(): int
    {
        Reminder::where('sent', false)->get();
        return 0;
    }
}
