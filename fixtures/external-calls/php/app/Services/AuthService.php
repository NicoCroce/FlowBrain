<?php
namespace App\Services;

use App\Repositories\AuthRepository;

class AuthService
{
    public function __construct(private AuthRepository $repo) {}

    public function restorePassword(string $mail): void
    {
        $this->repo->restorePassword($mail);
    }
}
