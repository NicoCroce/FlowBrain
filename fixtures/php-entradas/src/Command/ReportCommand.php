<?php

namespace App\Command;

// Se llama `...Command` pero no extiende Command ni tiene #[AsCommand]: no es un comando.
class ReportCommand
{
    protected $signature = 'report:build';

    public function execute(): void
    {
    }
}
