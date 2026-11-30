<?php

namespace App\Jobs;

use App\Models\Widget;
use Illuminate\Contracts\Queue\ShouldQueue;

class SendDigest implements ShouldQueue
{
    public $queue = 'mail';

    public function handle(): void
    {
        Widget::all();
    }
}
