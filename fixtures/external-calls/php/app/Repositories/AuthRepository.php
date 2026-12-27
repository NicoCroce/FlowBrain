<?php
namespace App\Repositories;

use Illuminate\Support\Facades\Http;

class AuthRepository
{
    public function restorePassword(string $mail): void
    {
        Http::post(env('PORTAL_BASE_URL') . '/user/reset', ['email' => $mail]);
    }
}
