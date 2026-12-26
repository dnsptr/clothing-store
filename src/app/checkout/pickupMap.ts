import L from "leaflet";
import "leaflet.markercluster";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import styles from "./PickupPicker.module.css";

export function mountMap<T>(node: HTMLElement, points: readonly {
  latitude: number; longitude: number; address: string; point: T;
}[], preview: (point: T) => void, unavailable: () => void) {
  const map = L.map(node, { maxZoom: 19, minZoom: 2, zoomControl: false });
  L.control.zoom({ position: "bottomright", zoomInTitle: "Приблизить", zoomOutTitle: "Отдалить" }).addTo(map);
  const bounds = L.latLngBounds([]);
  const pins = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 42,
    iconCreateFunction: group => L.divIcon({ className: styles.cluster, iconSize: [42, 42], html: String(group.getChildCount()) }),
  });
  const icon = L.divIcon({ className: styles.pin, iconSize: [36, 36] });
  pins.addLayers(points.map(({ latitude, longitude, address, point }) => {
    const coords = L.latLng(latitude, longitude);
    bounds.extend(coords);
    return L.marker(coords, { icon, title: address })
      .on("click", () => preview(point));
  }));
  map.fitBounds(bounds, { maxZoom: 16, padding: [32, 32] });
  pins.addTo(map);
  let loaded = false;
  const timeout = window.setTimeout(unavailable, 12000);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    maxZoom: 19,
  }).once("tileload", () => { loaded = true; window.clearTimeout(timeout); })
    .once("load", () => { if (!loaded) unavailable(); }).addTo(map);
  const observer = new ResizeObserver(() => map.invalidateSize());
  observer.observe(node);
  return () => {
    observer.disconnect();
    window.clearTimeout(timeout);
    map.remove();
  };
}
