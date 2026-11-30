package com.acme.warehouse.infrastructure;

import com.acme.warehouse.domain.Item;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ItemRepository extends JpaRepository<Item, Long> {
    @Query("SELECT i FROM Item i WHERE i.sku = :sku")
    Optional<Item> findBySku(@Param("sku") String sku);

    @Query(value = "SELECT id, sku, name, quantity, unit_price FROM items WHERE quantity < :threshold", nativeQuery = true)
    List<Item> findLowStock(@Param("threshold") int threshold);
}
