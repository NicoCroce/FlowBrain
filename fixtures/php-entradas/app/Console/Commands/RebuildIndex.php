<?php

namespace App\Console\Commands;

use App\Models\Widget;
use Illuminate\Console\Command;

class RebuildIndex extends Command
{
    protected $signature = 'catalog:rebuild {--force}';

    public function handle(): int
    {
        Widget::where('stale', true)->get();
        return 0;
    }
}
