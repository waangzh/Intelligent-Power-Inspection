package com.powerinspection.route;

public record RouteSummaryRow(
    String id,
    String siteId,
    String name,
    String mapId,
    String status,
    String checkpointsJson,
    String createdAt,
    String updatedAt,
    boolean configured) {
}
