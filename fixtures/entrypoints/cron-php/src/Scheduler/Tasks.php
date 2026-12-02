<?php

namespace App\Scheduler;

use App\Models\Reminder;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Scheduler\Attribute\AsCronTask;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;
use Symfony\Component\Scheduler\RecurringMessage;

#[AsCronTask('15 2 * * *')]
class PurgeSessions
{
    public function __invoke(): void
    {
        Reminder::count();
    }
}

#[AsPeriodicTask(frequency: '1 hour', method: 'refresh')]
class RefreshCache
{
    public function refresh(): void
    {
    }
}

class GenerateReport
{
}

#[AsMessageHandler]
class GenerateReportHandler
{
    public function __invoke(GenerateReport $m): void
    {
        Reminder::count();
    }
}

class Agenda
{
    public function getSchedule(): array
    {
        return [RecurringMessage::cron('0 7 * * 1', new GenerateReport())];
    }
}
