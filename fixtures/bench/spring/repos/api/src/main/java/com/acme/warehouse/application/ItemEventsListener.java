package com.acme.warehouse.application;

import com.acme.warehouse.infrastructure.MovementJdbcRepository;
import java.lang.reflect.Method;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationContext;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
public class ItemEventsListener {
    private final MovementJdbcRepository movements;
    private final ApplicationContext context;
    private final String hookBean;

    public ItemEventsListener(MovementJdbcRepository movements, ApplicationContext context,
                              @Value("${warehouse.hooks.item-created:}") String hookBean) {
        this.movements = movements;
        this.context = context;
        this.hookBean = hookBean;
    }

    @EventListener
    public void onItemCreated(ItemCreatedEvent event) {
        movements.recordAudit(event.getItemId(), "created");
        if (!hookBean.isEmpty()) {
            notifyHook(event);
        }
    }

    // El bean del gancho sale de la configuración: el destino no se sabe leyendo el código.
    private void notifyHook(ItemCreatedEvent event) {
        try {
            Object hook = context.getBean(hookBean);
            Method method = hook.getClass().getMethod("onItemCreated", ItemCreatedEvent.class);
            method.invoke(hook, event);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("hook " + hookBean + " failed", e);
        }
    }
}
