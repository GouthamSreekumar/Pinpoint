import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import { ArrowRight, Flag, Trophy } from 'lucide-react';
import { RoundEndState } from '../types';
import { formatDistance } from '../utils/helpers';

interface RoundResultsViewProps {
  roundEnd: RoundEndState;
  isHost: boolean;
  currentNickname: string;
  onNextRound: () => void;
}

function createAnswerFlagIcon(): L.DivIcon {
  return L.divIcon({
    className: 'result-pin-wrapper',
    html: `<div class="answer-flag-pin"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 22V4"/><path d="M4 4h12l-2 4 2 4H4" fill="#ffffff" fill-opacity="0.28"/></svg></div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 36],
  });
}

function createPlayerPinIcon(color: string): L.DivIcon {
  const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#38bdf8';
  return L.divIcon({
    className: 'result-pin-wrapper',
    html: `<div class="player-result-pin" style="background:${safeColor}"></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

function FitResultsBounds({ roundEnd }: { roundEnd: RoundEndState }) {
  const map = useMap();

  useEffect(() => {
    const fitAll = () => {
      map.invalidateSize({ animate: false });
      const points: [number, number][] = [[roundEnd.answer.lat, roundEnd.answer.lng]];
      for (const item of roundEnd.results) {
        if (item.guess) {
          points.push([item.guess.lat, item.guess.lng]);
        }
      }
      const bounds = L.latLngBounds(points);
      map.fitBounds(bounds, {
        padding: [64, 64],
        maxZoom: points.length === 1 ? 6 : 12,
        animate: false,
      });
    };

    fitAll();
    const t = window.setTimeout(fitAll, 150);

    const observer = new ResizeObserver(fitAll);
    observer.observe(map.getContainer());
    return () => {
      window.clearTimeout(t);
      observer.disconnect();
    };
  }, [map, roundEnd]);

  return null;
}

export function RoundResultsView({
  roundEnd,
  isHost,
  currentNickname,
  onNextRound,
}: RoundResultsViewProps) {
  const answerIcon = useMemo(() => createAnswerFlagIcon(), []);
  const selfResult = useMemo(
    () =>
      roundEnd.results.find(
        (r) => r.name.toLowerCase() === currentNickname.trim().toLowerCase()
      ) ?? roundEnd.results[0],
    [roundEnd.results, currentNickname]
  );

  const selfPct = selfResult
    ? Math.max(0, Math.min(100, (selfResult.points / 5000) * 100))
    : 0;

  return (
    <div className="results-shell">
      <div className="results-map-area">
        <MapContainer
          center={[roundEnd.answer.lat, roundEnd.answer.lng]}
          zoom={4}
          minZoom={2}
          worldCopyJump
          style={{ width: '100%', height: '100%' }}
        >
          <TileLayer
            attribution='Tiles &copy; Esri &copy; OpenStreetMap'
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
          />
          <FitResultsBounds roundEnd={roundEnd} />

          <Marker
            position={[roundEnd.answer.lat, roundEnd.answer.lng]}
            icon={answerIcon}
            zIndexOffset={1000}
          >
            <Tooltip permanent direction="top" offset={[0, -38]} className="answer-pin-label">
              Correct Location
            </Tooltip>
          </Marker>

          {roundEnd.results.map((item) => {
            if (!item.guess) return null;
            return (
              <div key={item.name}>
                <Polyline
                  positions={[
                    [item.guess.lat, item.guess.lng],
                    [roundEnd.answer.lat, roundEnd.answer.lng],
                  ]}
                  pathOptions={{
                    color: item.color,
                    weight: 3,
                    opacity: 0.9,
                    dashArray: '7, 8',
                  }}
                />
                <Marker
                  position={[item.guess.lat, item.guess.lng]}
                  icon={createPlayerPinIcon(item.color)}
                >
                  <Tooltip
                    permanent
                    direction="top"
                    offset={[0, -12]}
                    className="player-pin-label"
                  >
                    <span className="pin-label-dot" style={{ background: item.color }} />
                    {item.name}
                  </Tooltip>
                </Marker>
              </div>
            );
          })}
        </MapContainer>
      </div>

      <aside className="results-sidebar">
        <div className="results-header">
          <div className="eyebrow">
            <Flag size={14} /> Round {roundEnd.round} of {roundEnd.total_rounds} Results
          </div>
          {selfResult && (
            <div className="results-hero-card">
              <div className="results-hero-distance">
                {selfResult.distance_km === null
                  ? 'No guess submitted'
                  : `${formatDistance(selfResult.distance_km)} away`}
              </div>
              <div className="results-hero-points">
                <strong>{selfResult.points.toLocaleString()}</strong> / 5,000 pts
              </div>
              <div className="score-bar-track" aria-hidden="true">
                <div
                  className="score-bar-fill"
                  style={{ width: `${selfPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <ul className="results-list">
          {roundEnd.results.map((item, idx) => {
            const isSelf =
              item.name.toLowerCase() === currentNickname.trim().toLowerCase();
            const pct = Math.max(0, Math.min(100, (item.points / 5000) * 100));
            return (
              <li
                key={item.name}
                className={`result-row result-row-stacked ${
                  isSelf ? 'result-row-self' : ''
                }`}
              >
                <div className="result-row-top">
                  <div className="result-rank">#{idx + 1}</div>
                  <div className="result-player">
                    <div className="result-name-line">
                      <span
                        className="player-dot"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="result-name">{item.name}</span>
                      {isSelf && <span className="badge badge-self">You</span>}
                    </div>
                    <div className="result-distance">
                      {item.distance_km === null
                        ? 'No guess'
                        : `${formatDistance(item.distance_km)} away`}
                    </div>
                  </div>
                  <div className="result-scores">
                    <div className="result-points">
                      {item.points.toLocaleString()} / 5,000
                    </div>
                    <div className="result-total">
                      {item.total_score.toLocaleString()} total
                    </div>
                  </div>
                </div>
                <div className="score-bar-track score-bar-sm" aria-hidden="true">
                  <div className="score-bar-fill" style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ul>

        <div className="results-footer">
          {isHost ? (
            <button
              type="button"
              className="btn btn-primary btn-lg btn-full"
              onClick={onNextRound}
            >
              {roundEnd.is_last_round ? (
                <>
                  <Trophy size={18} /> View Final Results
                </>
              ) : (
                <>
                  Next Round <ArrowRight size={18} />
                </>
              )}
            </button>
          ) : (
            <div className="waiting-banner">
              Waiting for host to continue...
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
