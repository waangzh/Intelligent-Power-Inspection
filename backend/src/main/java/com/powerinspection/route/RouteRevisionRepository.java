package com.powerinspection.route;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RouteRevisionRepository extends JpaRepository<RouteRevisionEntity, String> {
  List<RouteRevisionEntity> findByRouteIdOrderByRevisionNoDesc(String routeId);

  Optional<RouteRevisionEntity> findByRouteIdAndContentSha256(String routeId, String contentSha256);

  Optional<RouteRevisionEntity> findTopByRouteIdOrderByRevisionNoDesc(String routeId);

  boolean existsByMapAssetId(String mapAssetId);

  @Query("select distinct revision.routeId from RouteRevisionEntity revision where revision.routeId in :routeIds")
  Set<String> findDistinctRouteIdByRouteIdIn(@Param("routeIds") Collection<String> routeIds);
}
