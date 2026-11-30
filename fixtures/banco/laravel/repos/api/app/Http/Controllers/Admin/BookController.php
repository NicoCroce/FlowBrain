<?php

namespace App\Http\Controllers\Admin;

use App\Services\CatalogService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class BookController
{
    public function __construct(private CatalogService $catalog)
    {
    }

    public function index(): JsonResponse
    {
        return response()->json($this->catalog->listAll());
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'title' => 'required|string',
            'author' => 'required|string',
            'isbn' => 'required|string',
            'copies' => 'required|integer|min:1',
        ]);

        return response()->json($this->catalog->addBook($data), 201);
    }

    public function destroy(int $id): Response
    {
        $this->catalog->retire($id);

        return response()->noContent();
    }
}
