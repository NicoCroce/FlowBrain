<?php

namespace App\Console\Commands;

use App\Services\LoanService;
use Illuminate\Console\Command;

class PurgeExpiredLoans extends Command
{
    protected $signature = 'loans:purge {--days=90}';

    protected $description = 'Borra los préstamos devueltos hace más de N días';

    public function handle(LoanService $loans): int
    {
        $count = $loans->purgeReturned((int) $this->option('days'));
        $this->info("Borrados: {$count}");

        return self::SUCCESS;
    }
}
