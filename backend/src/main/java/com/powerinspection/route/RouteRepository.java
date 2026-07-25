package com.powerinspection.route;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RouteRepository extends JpaRepository<RouteEntity, String> {
  @Query("""
      select new com.powerinspection.route.RouteSummaryRow(
        r.id, r.siteId, r.name, r.mapId, r.status, r.checkpointsJson, r.createdAt, r.updatedAt,
        case when r.executorJson is null then false else true end
      )
      from RouteEntity r
      where (:siteId is null or r.siteId = :siteId)
        and (:status is null or r.status = :status)
        and (:updatedAfter is null or r.updatedAt >= :updatedAfter)
        and (:q is null or lower(r.name) like lower(concat('%', :q, '%')))
      """)
  Page<RouteSummaryRow> findSummaries(
      @Param("siteId") String siteId,
      @Param("status") String status,
      @Param("updatedAfter") String updatedAfter,
      @Param("q") String q,
      Pageable pageable);
}
