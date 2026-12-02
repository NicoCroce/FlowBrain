<?php

namespace App\Command;

use App\Models\Widget;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;

#[AsCommand(name: 'app:sync-accounts', description: 'Sync accounts')]
class SyncAccounts extends Command
{
    protected function execute($input, $output): int
    {
        Widget::count();
        return Command::SUCCESS;
    }
}
