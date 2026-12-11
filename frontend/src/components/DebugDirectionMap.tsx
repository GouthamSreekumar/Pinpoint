import { useEffect } from 'react';
import L from 'leaflet';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { degToRad } from '../utils/geo';

export interface DebugLinkInfo {
  id: string;
  lat: number;
  lng: number;
  bearing: number;
  distance: number;
}

interface DebugDirectionMapProps {
  lat: number;
  lng: number;
  compass: number;
  heading: number;
  links: DebugLinkInfo[];
}

function RecenterDebugMap({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], map.getZoom(), { animate: false });
  }, [map, lat, lng]);
  return null;
}

function projectPoint(lat: number, lng: number, bearingDeg: number, distMeters: number): [number, number] {
  const rad = degToRad(bearingDeg);
  const dLat = (Math.cos(rad) * distMeters) / 111_320;
  const cosLat = Math.max(0.2, Math.cos(degToRad(lat)));
  const dLng = (Math.sin(rad) * distMeters) / (111_320 * cosLat);
  return [lat + dLat, lng + dLng];
}

export function DebugDirectionMap({
  lat,
  lng,
  compass,
  heading,
  links,
}: DebugDirectionMapProps) {
  const headingEnd = projectPoint(lat, lng, heading, 28);
  const compassEnd = projectPoint(lat, lng, compass, 16);

  return (
    <div className="debug-direction-dock" data-testid="debug-direction-map">
      <div className="debug-direction-header">
        <span>DEBUG · H:{Math.round(heading)}° · C:{Math.round(compass)}°</span>
      </div>
      <div className="debug-direction-map-box">
        <MapContainer
          center={[lat, lng]}
          zoom={19}
          minZoom={16}
          maxZoom={20}
          zoomControl={false}
          attributionControl={false}
          dragging={false}
          scrollWheelZoom={false}
          style={{ width: '100%', height: '100%' }}
        >
          <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}" />
          <RecenterDebugMap lat={lat} lng={lng} />

          {/* Short grey line = pano center compass_angle */}
          <Polyline
            positions={[
              [lat, lng],
              compassEnd,
            ]}
            pathOptions={{ color: '#94a3b8', weight: 2, dashArray: '3 4', opacity: 0.8 }}
          />

          {/* Bright cyan line = current player viewing heading */}
          <Polyline
            positions={[
              [lat, lng],
              headingEnd,
            ]}
            pathOptions={{ color: '#38bdf8', weight: 3.5, opacity: 0.95 }}
          />

          {/* Link dots with world bearings */}
          {links.map((lk) => (
            <CircleMarker
              key={lk.id}
              center={[lk.lat, lk.lng]}
              radius={5}
              pathOptions={{
                color: '#ffffff',
                weight: 1.5,
                fillColor: '#f59e0b',
                fillOpacity: 1,
              }}
            >
              <Tooltip permanent direction="top" offset={L.point(0, -6)} className="debug-link-tip">
                {Math.round(lk.bearing)}°
              </Tooltip>
            </CircleMarker>
          ))}

          {/* Current pano marker */}
          <CircleMarker
            center={[lat, lng]}
            radius={6}
            pathOptions={{
              color: '#ffffff',
              weight: 2,
              fillColor: '#38bdf8',
              fillOpacity: 1,
            }}
          />
        </MapContainer>
      </div>
    </div>
  );
}
