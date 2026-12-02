<?php

namespace App\Controller;

use App\UseCase\CloseSession;
use App\UseCase\CreateOrder;
use App\UseCase\Executor;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

class OrdersController
{
    public function __construct(private Executor $executor, private CreateOrder $create, private CloseSession $close) {}

    #[Route('/orders', methods: ['POST'])]
    public function create(): JsonResponse
    {
        return new JsonResponse($this->executor->run($this->create, []));
    }

    #[Route('/sessions/{id}', methods: ['DELETE'])]
    public function close(int $id): JsonResponse
    {
        $this->executor->run($this->close, ['id' => $id]);
        return new JsonResponse(null, 204);
    }
}
