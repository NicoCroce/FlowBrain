<?php

namespace App\Controller;

use App\Entity\Invoice;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Contracts\HttpClient\HttpClientInterface;

#[Route('/invoices')]
class InvoiceController
{
    public function __construct(private HttpClientInterface $http, private EntityManagerInterface $em) {}

    #[Route('', methods: ['GET'])]
    public function list(): JsonResponse
    {
        $invoices = $this->em->getRepository(Invoice::class)->findAll();
        return new JsonResponse($invoices);
    }

    #[Route(path: '/{id}/emit', methods: ['POST', 'OPTIONS'])]
    public function emit(int $id): JsonResponse
    {
        $this->http->request('POST', 'https://fiscal.example/api/receipts', ['json' => ['id' => $id]]);
        $invoice = new Invoice();
        $this->em->persist($invoice);
        return new JsonResponse(['ok' => true]);
    }
}
