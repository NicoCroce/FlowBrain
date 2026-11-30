<?php

namespace App\Repositories;

use Illuminate\Support\Facades\DB;

abstract class BaseRepository
{
    public function logChange(string $entity, int $id): void
    {
        DB::table('audit_entries')->insert(['entity' => $entity, 'entity_id' => $id]);
    }

    public function archive(int $id): void
    {
        DB::table('archived_records')->insert(['entity' => static::class, 'entity_id' => $id]);
    }
}
