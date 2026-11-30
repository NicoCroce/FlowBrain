<?php

namespace App\Repositories;

use App\Models\Book;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class BookRepository extends BaseRepository
{
    public function available(): Collection
    {
        return Book::where('copies', '>', 0)->get();
    }

    public function listAll(): Collection
    {
        return Book::query()->get(['id', 'title', 'archived']);
    }

    public function find(int $id): ?Book
    {
        return Book::where('id', $id)->first();
    }

    public function findByIsbn(string $isbn): ?object
    {
        $rows = DB::select('SELECT id, title FROM catalog_books WHERE isbn = ?', [$isbn]);

        return $rows[0] ?? null;
    }

    public function add(array $data): Book
    {
        return Book::create([
            'title' => $data['title'],
            'author' => $data['author'],
            'isbn' => $data['isbn'],
            'copies' => $data['copies'],
        ]);
    }

    public function decrementCopies(Book $book): void
    {
        $book->copies = $book->copies - 1;
        $book->save();
    }

    public function restock(int $id): void
    {
        Book::where('id', $id)->increment('copies');
    }

    // Redefine el archive de la base: marca el libro, no copia a archived_records.
    public function archive(int $id): void
    {
        Book::where('id', $id)->update(['archived' => true]);
    }
}
