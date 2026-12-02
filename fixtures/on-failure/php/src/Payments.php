<?php

namespace App;

class ErrorsAdapter
{
    public function adapt(\Throwable $e): \Exception
    {
        return new \Exception($e->getMessage());
    }
}

class Repository
{
    public function save(int $amount): int
    {
        return $amount;
    }

    public function revert(int $amount): void
    {
    }
}

class Payments
{
    private Repository $repo;
    private ErrorsAdapter $errors;

    public function __construct(Repository $repo, ErrorsAdapter $errors)
    {
        $this->repo = $repo;
        $this->errors = $errors;
    }

    public function charge(int $amount): int
    {
        try {
            return $this->repo->save($amount);
        } catch (\Throwable $e) {
            $this->repo->revert($amount);
            throw $this->errors->adapt($e);
        }
    }
}
