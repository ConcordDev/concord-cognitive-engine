
// CP-W04 academy + observatory district services, derived from
// the real city-layout.json (academy 13 buildings, observatory
// 11). Status is derived from each building's actual backing in
// the layout: a lens_portal opens a real lens; a station carries
// a lens affinity; a service building with no lens (service-well)
// has no configured backing system in the layout and is reported
// not-configured — honest empty, never dressed as working.
// District look/placement is editor work, proof-blocked-editor.
// Behind cf.hub.academyObservatory (default OFF).
export function serviceStatus(building) {
  if (building.source === "lens_portal" && building.lens)
    {return { status: "lens-portal", lens: building.lens };}
  if (building.source === "station" && building.lens)
    {return { status: "station-lens", lens: building.lens };}
  return { status: "not-configured", lens: building.lens ?? null,
    note: "no backing system named in layout; honest not-configured" };
}
export function districtServices(layout) {
  const wanted = ["concordia-hub:academy", "concordia-hub:observatory"];
  const districts = wanted.map((id) => {
    const services = (layout?.buildings || [])
      .filter((b) => b.district_id === id)
      .map((b) => ({ buildingId: b.id, name: b.name,
        building_type: b.building_type, position: b.position,
        ...serviceStatus(b) }))
      .sort((a, b) => a.buildingId.localeCompare(b.buildingId));
    return { id, concept: layout?.conceptsByDistrict?.[id] ?? null,
      services,
      counts: { total: services.length,
        lensPortal: services.filter((s) => s.status === "lens-portal").length,
        stationLens: services.filter((s) => s.status === "station-lens").length,
        notConfigured: services.filter((s) => s.status === "not-configured").length } };
  });
  return { districts,
    editorProof: "proof-blocked-editor (district look); registry/table only" };
}
