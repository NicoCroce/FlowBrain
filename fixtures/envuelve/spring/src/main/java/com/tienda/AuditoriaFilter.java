package com.tienda;

import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class AuditoriaFilter extends OncePerRequestFilter {
    @Override
    protected void doFilterInternal(Object req, Object res, Object chain) {
    }
}
