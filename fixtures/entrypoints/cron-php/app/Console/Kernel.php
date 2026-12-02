<?php

namespace App\Console;

use App\Console\Commands\SendReminders;
use App\Jobs\Heartbeat;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Console\Kernel as ConsoleKernel;

class Kernel extends ConsoleKernel
{
    protected function schedule(Schedule $schedule): void
    {
        $schedule->command('reminders:send --all')->dailyAt('09:00')->withoutOverlapping();
        $schedule->command(SendReminders::class)->cron('0 */6 * * *');
        $schedule->job(new Heartbeat)->everyFiveMinutes();
        $schedule->call(function () {
            logger('cleanup');
        })->hourly();
    }
}
