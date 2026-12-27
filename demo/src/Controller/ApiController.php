<?php

declare(strict_types=1);

namespace App\Controller;

use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Requests sent by the page with fetch(): they are profiled without a toolbar.
 */
#[Route('/api')]
final class ApiController extends AbstractController
{
    private const ITEMS = [
        ['id' => 1, 'name' => 'First item'],
        ['id' => 2, 'name' => 'Second item'],
    ];

    #[Route('/items', name: 'api_items', methods: ['GET'])]
    public function items(): JsonResponse
    {
        return $this->json(['items' => self::ITEMS]);
    }

    #[Route('/items', name: 'api_items_create', methods: ['POST'])]
    public function create(): JsonResponse
    {
        return $this->json(['id' => 3, 'name' => 'New item'], Response::HTTP_CREATED);
    }

    #[Route('/fail', name: 'api_fail', methods: ['POST'])]
    public function fail(): JsonResponse
    {
        throw new \LogicException('Intentional API failure raised by the demo.');
    }
}
