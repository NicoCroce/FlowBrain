<?php

namespace App\Controller;

use App\Entity\Client;
use Sensio\Bundle\FrameworkExtraBundle\Configuration\Route;

/**
 * @Route("/legacy")
 */
class LegacyController
{
    /**
     * @Route("/clients/{id}", methods={"GET", "HEAD"})
     */
    public function ver($id)
    {
        $ch = curl_init(getenv('CRM_URL') . '/clients/' . $id);
        return $this->getDoctrine()->getRepository(Client::class)->find($id);
    }

    /**
     * @Route("/ping")
     */
    public function ping()
    {
        return 'pong';
    }
}
