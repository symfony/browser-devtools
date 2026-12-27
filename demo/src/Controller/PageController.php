<?php

declare(strict_types=1);

namespace App\Controller;

use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Stopwatch\Stopwatch;

/**
 * Pages loaded by navigation: each one produces a different kind of profile.
 */
final class PageController extends AbstractController
{
    #[Route('/', name: 'home', methods: ['GET'])]
    public function home(): Response
    {
        return $this->render('home.html.twig');
    }

    #[Route('/slow', name: 'slow', methods: ['GET'])]
    public function slow(Stopwatch $stopwatch): Response
    {
        $stopwatch->start('demo.slow_work', 'demo');
        usleep(400_000);
        $stopwatch->stop('demo.slow_work');

        return $this->render('page.html.twig', [
            'title' => 'Slow response',
            'message' => 'This page waited 400 ms: see the "demo.slow_work" event in the performance panel.',
        ]);
    }

    #[Route('/logs', name: 'logs', methods: ['GET'])]
    public function logs(LoggerInterface $logger): Response
    {
        trigger_deprecation('symfony/browser-devtools-demo', '1.0', 'Intentional deprecation raised by the demo.');
        $logger->warning('Intentional warning logged by the demo.');
        $logger->error('Intentional error logged by the demo.');

        return $this->render('page.html.twig', [
            'title' => 'Logs',
            'message' => 'This page raised a deprecation, a warning and an error: see the logs panel.',
        ]);
    }

    #[Route('/redirect', name: 'redirect', methods: ['GET'])]
    public function redirectHome(): Response
    {
        return $this->redirectToRoute('home');
    }

    #[Route('/error', name: 'error', methods: ['GET'])]
    public function error(): Response
    {
        throw new \RuntimeException('Intentional failure raised by the demo.');
    }

    #[Route('/form', name: 'form', methods: ['POST'])]
    public function form(): Response
    {
        return $this->redirectToRoute('home', ['sent' => 1], Response::HTTP_SEE_OTHER);
    }
}
