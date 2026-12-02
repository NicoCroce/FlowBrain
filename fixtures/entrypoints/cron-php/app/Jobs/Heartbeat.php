<?php

namespace App\Jobs;

use App\Models\Reminder;

class Heartbeat
{
    public function handle(): void
    {
        Reminder::count();
    }
}
