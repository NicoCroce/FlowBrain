<?php

namespace App\Command;

use Symfony\Component\Console\Command\Command;

class ExpireTokens extends Command
{
    protected static $defaultName = 'app:expire:tokens';

    protected function execute($input, $output): int
    {
        return 0;
    }
}
