<?php

namespace App\Listeners;

use App\Events\MemberJoined;
use Illuminate\Contracts\Queue\ShouldQueue;

class NotifyTeam implements ShouldQueue
{
    public function handle(MemberJoined $event): void
    {
    }
}
