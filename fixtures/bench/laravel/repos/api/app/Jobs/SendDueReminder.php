<?php

namespace App\Jobs;

use App\Contracts\Notifier;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\DB;

class SendDueReminder implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public function __construct(public int $loanId)
    {
        $this->onQueue('reminders');
    }

    public function handle(Notifier $notifier): void
    {
        $loan = DB::table('loans')
            ->where('id', $this->loanId)
            ->whereNull('returned_at')
            ->select('user_id', 'due_at')
            ->first();
        if ($loan === null) {
            return;
        }

        $notifier->send($loan->user_id, "Vence el {$loan->due_at}");
    }
}
