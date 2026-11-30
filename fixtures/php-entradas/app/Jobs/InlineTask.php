<?php

namespace App\Jobs;

// Tiene `handle` pero no se encola (no implementa ShouldQueue): no es una entrada.
class InlineTask
{
    public function handle(): void
    {
    }
}
