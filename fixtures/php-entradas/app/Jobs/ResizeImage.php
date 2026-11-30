<?php

namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;

class ResizeImage implements ShouldQueue
{
    public function __construct(public string $path)
    {
        $this->onQueue('media');
    }

    public function handle(): void
    {
    }
}
