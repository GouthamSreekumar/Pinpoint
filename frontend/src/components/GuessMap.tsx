import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { Check, MapPin, Pin, PinOff, Send, X } from 'lucide-react';
import { LatLng } from '../types';
import { normalizeLongitude } from '../utils/helpers';

interface GuessMapProps {
  roundKey: string;
  selectedGuess: LatLng | null;
  hasGuessed: boolean;
  onSelectGuess: (coords: LatLng) => void;
  onSubmitGuess: () => void;
}

const WORLD_CENTER: [number, number] = [20, 0];
const WORLD_ZOOM = 1;
const WORLD_BOUNDS: L.LatLngBoundsExpression = [
  [-54, -168],
  [72, 172],
];
const MAX_MAP_BOUNDS: L.LatLngBoundsExpression = [
  [-82, -540],
  [82, 540],
];

function createPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'guess-pin-wrapper',
    html: '<div class="guess-pin"><div class="guess-pin-inner"></div></div>',
    iconSize: [28, 28],
    iconAnchor: [14, 28],
  });
}

function MapController({
  roundKey,
  isExpanded,
  hasInteractedRef,
}: {
  roundKey: string;
  isExpanded: boolean;
  hasInteractedRef: React.MutableRefObject<boolean>;
}) {
  const map = useMap();
  const programmaticRef = useRef<boolean>(false);

  useMapEvents({
    zoomstart() {
      if (!programmaticRef.current) {
        hasInteractedRef.current = true;
      }
    },
    dragstart() {
      if (!programmaticRef.current) {
        hasInteractedRef.current = true;
      }
    },
  });

  // Reset minimap to full world view at the start of every round and invalidate size on mount
  useEffect(() => {
    hasInteractedRef.current = false;
    const resetWorld = () => {
      map.invalidateSize({ animate: false });
      programmaticRef.current = true;
      try {
        map.fitBounds(WORLD_BOUNDS, { padding: [2, 2], animate: false });
      } finally {
        programmaticRef.current = false;
      }
    };
    resetWorld();
    const raf = window.requestAnimationFrame(resetWorld);
    const t1 = window.setTimeout(resetWorld, 100);
    const t2 = window.setTimeout(resetWorld, 280);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [map, roundKey, hasInteractedRef]);

  // Invalidate Leaflet size after expand/collapse animation & container/window resizes
  useEffect(() => {
    const container = map.getContainer();
    const syncSize = () => {
      map.invalidateSize({ animate: false });
      if (!hasInteractedRef.current) {
        programmaticRef.current = true;
        try {
          map.fitBounds(WORLD_BOUNDS, { padding: [2, 2], animate: false });
        } finally {
          programmaticRef.current = false;
        }
      }
    };

    const observer = new ResizeObserver(syncSize);
    observer.observe(container);
    window.addEventListener('resize', syncSize);

    const t1 = window.setTimeout(syncSize, 60);
    const t2 = window.setTimeout(syncSize, 260);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncSize);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [map, isExpanded, hasInteractedRef]);

  return null;
}

function ClickHandler({
  disabled,
  onPick,
}: {
  disabled: boolean;
  onPick: (coords: LatLng) => void;
}) {
  useMapEvents({
    click(e) {
      if (disabled) return;
      onPick({
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(normalizeLongitude(e.latlng.lng).toFixed(6)),
      });
    },
  });
  return null;
}

export function GuessMap({
  roundKey,
  selectedGuess,
  hasGuessed,
  onSelectGuess,
  onSubmitGuess,
}: GuessMapProps) {
  const [hovered, setHovered] = useState(false);
  const [pinnedExpanded, setPinnedExpanded] = useState(false);
  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const hasInteractedRef = useRef<boolean>(false);
  const pinIcon = useMemo(() => createPinIcon(), []);

  // Collapse on new round unless user pinned? Keep fresh minimap per round
  useEffect(() => {
    setPinnedExpanded(false);
    setHovered(false);
  }, [roundKey]);

  // Allow Spacebar to lock in guess when a pin is placed
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!selectedGuess || hasGuessed) return;
      e.preventDefault();
      onSubmitGuess();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedGuess, hasGuessed, onSubmitGuess]);

  const isDesktopHoverPointer = () =>
    typeof window !== 'undefined' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const isExpanded = hovered || pinnedExpanded;

  const handleTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.propertyName === 'width' || e.propertyName === 'height') {
      // ResizeObserver inside MapController also catches it; dispatch resize as backup
      window.dispatchEvent(new Event('resize'));
    }
  };

  return (
    <div
      ref={mapWrapperRef}
      className={`guess-map-dock ${isExpanded ? 'expanded' : 'compact'}`}
      onMouseEnter={() => {
        if (isDesktopHoverPointer()) setHovered(true);
      }}
      onMouseLeave={() => {
        if (isDesktopHoverPointer()) setHovered(false);
      }}
      onTransitionEnd={handleTransitionEnd}
    >
      <div className="guess-map-toolbar">
        <span className="guess-map-title">
          {hasGuessed
            ? 'Guess locked in'
            : selectedGuess
              ? 'Pin placed — Space or click Guess'
              : 'Click map to place pin'}
        </span>
        <div className="guess-map-toolbar-actions">
          <button
            type="button"
            className={`btn-icon ${pinnedExpanded ? 'btn-icon-active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              setPinnedExpanded((v) => !v);
              setHovered(false);
            }}
            title={pinnedExpanded ? 'Unpin / shrink map' : 'Pin map open'}
            aria-label={pinnedExpanded ? 'Unpin map' : 'Pin map open'}
          >
            {pinnedExpanded ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
          {isExpanded && (
            <button
              type="button"
              className="btn-icon mobile-sheet-close"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                setPinnedExpanded(false);
                setHovered(false);
              }}
              aria-label="Close map"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      <div className="guess-map-canvas">
        {!isExpanded && (
          <button
            type="button"
            className="touch-expand-overlay"
            onTouchEnd={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setPinnedExpanded(true);
            }}
            onClick={() => setPinnedExpanded(true)}
            aria-label="Tap to open guess map"
          >
            <span className="touch-expand-pill">
              <MapPin size={14} /> Tap to guess
            </span>
          </button>
        )}

        <MapContainer
          center={WORLD_CENTER}
          zoom={WORLD_ZOOM}
          minZoom={0}
          zoomSnap={0.25}
          maxBounds={MAX_MAP_BOUNDS}
          maxBoundsViscosity={0.9}
          worldCopyJump
          zoomControl={true}
          style={{ width: '100%', height: '100%' }}
        >
          <TileLayer
            attribution='Tiles &copy; Esri &copy; OpenStreetMap'
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
          />
          <MapController
            roundKey={roundKey}
            isExpanded={isExpanded}
            hasInteractedRef={hasInteractedRef}
          />
          <ClickHandler disabled={hasGuessed} onPick={onSelectGuess} />
          {selectedGuess && (
            <Marker position={[selectedGuess.lat, selectedGuess.lng]} icon={pinIcon} />
          )}
        </MapContainer>
      </div>

      <button
        type="button"
        className={`btn btn-guess ${
          hasGuessed ? 'btn-guessed' : selectedGuess ? 'btn-primary' : 'btn-guess-disabled'
        }`}
        disabled={!selectedGuess || hasGuessed}
        onClick={(e) => {
          e.currentTarget.blur();
          onSubmitGuess();
        }}
      >
        {hasGuessed ? (
          <>
            <Check size={17} /> Guessed! Waiting for others...
          </>
        ) : (
          <>
            <Send size={16} /> Guess
          </>
        )}
      </button>
    </div>
  );
}
