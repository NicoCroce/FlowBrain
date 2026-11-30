<?php

namespace App\Services;

use App\Models\Book;
use App\Repositories\BookRepository;
use Illuminate\Database\QueryException;
use Illuminate\Support\Collection;

class CatalogService
{
    public function __construct(private BookRepository $books)
    {
    }

    public function listAvailable(string $sort): array
    {
        $books = $this->books->available();
        $method = 'sortBy' . ucfirst($sort);

        return $this->$method($books);
    }

    public function listAll(): Collection
    {
        return $this->books->listAll();
    }

    public function find(int $id): ?Book
    {
        return $this->books->find($id);
    }

    // Alta idempotente: si el ISBN ya existe, devuelve el libro que ya estaba.
    public function addBook(array $data): Book
    {
        try {
            return $this->books->add($data);
        } catch (QueryException $e) {
            $existing = $this->books->findByIsbn($data['isbn']);
            if ($existing === null) {
                throw $e;
            }

            return $this->books->find($existing->id);
        }
    }

    public function retire(int $id): void
    {
        $this->books->archive($id);
        $this->books->logChange('book', $id);
    }

    private function sortByTitle(Collection $books): array
    {
        return $books->sortBy('title')->values()->all();
    }

    private function sortByAuthor(Collection $books): array
    {
        return $books->sortBy('author')->values()->all();
    }
}
