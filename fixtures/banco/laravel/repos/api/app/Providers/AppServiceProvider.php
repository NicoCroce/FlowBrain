<?php

namespace App\Providers;

use App\Contracts\Notifier;
use App\Notifications\MailNotifier;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(Notifier::class, MailNotifier::class);
    }

    public function boot(): void
    {
    }
}
