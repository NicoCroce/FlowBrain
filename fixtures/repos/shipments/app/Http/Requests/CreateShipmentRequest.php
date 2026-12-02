<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class CreateShipmentRequest extends FormRequest
{
    public function rules(): array
    {
        return [
            'target' => 'required|string',
            'weight' => 'required|numeric',
            'zone' => ['required', 'string'],
            'notes' => 'nullable|string',
        ];
    }
}
