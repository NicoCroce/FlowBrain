<?php

namespace App\UseCase;

interface UseCase
{
    public function execute(array $entry): mixed;
}
