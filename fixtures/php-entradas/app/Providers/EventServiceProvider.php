<?php

namespace App\Providers;

use App\Handlers\UpdateStock;
use Illuminate\Foundation\Support\Providers\EventServiceProvider as ServiceProvider;

class EventServiceProvider extends ServiceProvider
{
    protected $listen = [
        OrderPlaced::class => [
            UpdateStock::class,
        ],
    ];
}
