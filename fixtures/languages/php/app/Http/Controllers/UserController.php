<?php

namespace App\Http\Controllers;

use App\Services\UserService;
use App\Services\{AuditLog, Mailer as Notifier};
use Illuminate\Http\Request;

class UserController extends Controller
{
    public function __construct(private UserService $users, protected readonly Notifier $notifier)
    {
    }

    public function show(int $id)
    {
        $user = $this->users->find($id);
        return response()->json(['data' => $user]);
    }

    public function store(Request $request)
    {
        try {
            $user = $this->users->create($request->all());
            $this->notifier->send(new WelcomeMail($user), ['channel' => 'email']);
        } catch (\RuntimeException $e) {
            AuditLog::record('user.failed', $e->getMessage());
            throw $e;
        }
        return $user;
    }
}

function helper_format(string $value): string
{
    return strtoupper($value);
}
