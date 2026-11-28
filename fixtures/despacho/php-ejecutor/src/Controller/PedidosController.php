<?php

namespace App\Controller;

use App\CasoDeUso\CerrarSesion;
use App\CasoDeUso\CrearPedido;
use App\CasoDeUso\Ejecutor;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

class PedidosController
{
    public function __construct(private Ejecutor $ejecutor, private CrearPedido $crear, private CerrarSesion $cerrar) {}

    #[Route('/pedidos', methods: ['POST'])]
    public function crear(): JsonResponse
    {
        return new JsonResponse($this->ejecutor->correr($this->crear, []));
    }

    #[Route('/sesiones/{id}', methods: ['DELETE'])]
    public function cerrar(int $id): JsonResponse
    {
        $this->ejecutor->correr($this->cerrar, ['id' => $id]);
        return new JsonResponse(null, 204);
    }
}
