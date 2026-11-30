<?php

namespace App\Command;

use Symfony\Component\Console\Command\Command;

class PurgeDrafts extends Command
{
    protected static $defaultName = 'app:purge-drafts';

    protected function execute($input, $output): int
    {
        return 0;
    }
}
