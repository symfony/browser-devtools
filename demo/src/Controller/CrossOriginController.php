<?php

declare(strict_types=1);

namespace App\Controller;

use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Called by the home page on the demo's other address (127.0.0.1 and localhost
 * are different origins): one API that allows cross-origin calls, one that
 * sends no CORS header, so the browser blocks what it returns.
 */
#[AsController]
#[Route('/api/cross-origin')]
final class CrossOriginController
{
    #[Route('/allowed', name: 'cross_origin_allowed', methods: ['GET', 'POST'])]
    public function allowed(Request $request): Response
    {
        return $this->allow($request, new JsonResponse(['cors' => 'allowed', 'method' => $request->getMethod()]));
    }

    // The preflight a JSON POST needs. Kept out of the browser's cache, so
    // every call shows it.
    #[Route('/allowed', name: 'cross_origin_preflight', methods: ['OPTIONS'])]
    public function preflight(Request $request): Response
    {
        $response = $this->allow($request, new Response(status: Response::HTTP_NO_CONTENT));
        $response->headers->set('Access-Control-Allow-Methods', 'GET, POST');
        $response->headers->set('Access-Control-Allow-Headers', 'Content-Type');
        $response->headers->set('Access-Control-Max-Age', '0');

        return $response;
    }

    // No OPTIONS route here: a preflight gets a 405 and the POST is never sent.
    #[Route('/blocked', name: 'cross_origin_blocked', methods: ['GET', 'POST'])]
    public function blocked(Request $request): JsonResponse
    {
        return new JsonResponse(['cors' => 'none', 'method' => $request->getMethod()]);
    }

    private function allow(Request $request, Response $response): Response
    {
        $response->headers->set('Access-Control-Allow-Origin', $request->headers->get('Origin', '*'));
        $response->headers->set('Access-Control-Expose-Headers', 'X-Debug-Token, X-Debug-Token-Link');
        $response->headers->set('Vary', 'Origin');

        return $response;
    }
}
