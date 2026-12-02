<?php

namespace App\Services;

use App\Repositories\UserRepository;
use App\Repositories\UserRepositoryInterface as Repo;

interface UserServiceContract
{
    public function find(int $id);
}

trait LogsActivity
{
    public function log(string $msg): void
    {
        self::write($msg);
    }
}

final class UserService implements UserServiceContract
{
    use LogsActivity;

    private Repo $repo;
    private ?Cache $cache = null;

    public function __construct(UserRepository $repo)
    {
        $this->repo = $repo;
        $this->client = new HttpClient(['base_uri' => 'https://example.test']);
    }

    public function find(int $id)
    {
        $found = $this->repo->findById($id);
        static::touch($found);
        return $found;
    }

    public function create(array $data)
    {
        $payload = [
            'name' => trim($data['name']),
            'kind' => User::class,
        ];
        return $this->repo->save($payload, User::class);
    }
}
