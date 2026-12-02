package com.shop;

import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class AuditFilter extends OncePerRequestFilter {
    @Override
    protected void doFilterInternal(Object req, Object res, Object chain) {
    }
}
