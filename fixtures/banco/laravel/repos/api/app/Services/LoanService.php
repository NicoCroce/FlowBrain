<?php

namespace App\Services;

use App\Contracts\Notifier;
use App\Jobs\SendDueReminder;
use App\Repositories\BookRepository;
use Illuminate\Support\Facades\DB;

class LoanService
{
    public function __construct(
        private BookRepository $books,
        private Notifier $notifier,
    ) {
    }

    public function lend(int $bookId, int $userId): int
    {
        $book = $this->books->find($bookId);
        if ($book === null || $book->copies < 1) {
            throw new \DomainException('book not available');
        }

        $this->books->decrementCopies($book);
        $loanId = DB::table('loans')->insertGetId([
            'book_id' => $bookId,
            'user_id' => $userId,
            'due_at' => now()->addDays(14),
        ]);

        SendDueReminder::dispatch($loanId)->delay(now()->addDays(13));
        $this->notifier->send($userId, "Prestado: {$book->title}");

        return $loanId;
    }

    public function giveBack(int $loanId): void
    {
        $loan = DB::table('loans')->where('id', $loanId)->select('book_id', 'returned_at')->first();
        if ($loan === null || $loan->returned_at !== null) {
            throw new \DomainException('loan is not open');
        }

        DB::table('loans')->where('id', $loanId)->update(['returned_at' => now()]);
        $this->books->restock($loan->book_id);
    }

    public function purgeReturned(int $days): int
    {
        return DB::table('loans')
            ->whereNotNull('returned_at')
            ->where('returned_at', '<', now()->subDays($days))
            ->delete();
    }

    // Quedó de un panel viejo: nadie lo llama.
    public function overdueReport(): array
    {
        return DB::select('SELECT id, user_id, due_at FROM loans WHERE returned_at IS NULL AND due_at < ?', [now()]);
    }
}
