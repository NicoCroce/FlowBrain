<?php

namespace Shop\Controller;

use Symfony\Component\Routing\Annotation\Route;

#[Route('/orders')]
class OrderController extends AbstractController implements LoggerAware, Countable
{
    #[Route('/{id}', name: 'order_show', methods: ['GET'])]
    public function show(string $id): Response
    {
        $order = $this->orders->get($id);
        return $this->json($order);
    }

    /**
     * Lista pedidos.
     *
     * @Route("/", methods={"GET"})
     * @IsGranted("ROLE_USER")
     */
    public function index(): Response
    {
        $cache = new OrderCache();
        return $this->json($cache->warm(['ttl' => ttl_for('orders')]));
    }
}
