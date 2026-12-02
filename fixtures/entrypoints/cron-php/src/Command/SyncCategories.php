<?php

namespace App\Command;

use App\Models\Reminder;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;

#[AsCommand(name: 'app:sync:categories')]
class SyncCategories extends Command
{
    protected function execute($input, $output): int
    {
        Reminder::count();
        return 0;
    }
}
