package com.shop;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Repository;
import org.springframework.web.client.RestTemplate;

@Repository
public class AuthRepository {
    private final RestTemplate restTemplate = new RestTemplate();

    @Value("${portal.base-url}")
    private String baseUrl;

    public void restorePassword(String mail) {
        restTemplate.postForObject(baseUrl + "/user/reset", mail, Void.class);
    }
}
