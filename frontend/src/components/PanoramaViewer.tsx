import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { Viewer, events as CoreEvents } from '@photo-sphere-viewer/core';
import '@photo-sphere-viewer/core/index.css';
import {
  VirtualTourLink,
  VirtualTourNode,
  VirtualTourPlugin,
  events as TourEvents,
} from '@photo-sphere-viewer/virtual-tour-plugin';
import '@photo-sphere-viewer/virtual-tour-plugin/index.css';
import {
  degToRad,
  headingToYaw,
  normalizeAngle,
  normalizeCompass,
  radToDeg,
  yawToHeading,
} from '../utils/geo';
import { DebugDirectionMap, DebugLinkInfo } from './DebugDirectionMap';

interface PanoramaViewerProps {
  imageId: string;
  allowMoving: boolean;
}

interface BackendNodeResponse {
  id: string;
  panorama: string;
  lat: number;
  lng: number;
  compass: number;
  links: DebugLinkInfo[];
}

function buildConePath(fovDeg: number): string {
  const half = Math.max(10, Math.min(80, fovDeg / 2));
  const r = 44;
  const a1 = degToRad(-90 - half);
  const a2 = degToRad(-90 + half);
  const x1 = 50 + r * Math.cos(a1);
  const y1 = 50 + r * Math.sin(a1);
  const x2 = 50 + r * Math.cos(a2);
  const y2 = 50 + r * Math.sin(a2);
  const largeArc = half * 2 > 180 ? 1 : 0;
  return `M 50 50 L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}

export function PanoramaViewer({ imageId, allowMoving }: PanoramaViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const tourRef = useRef<VirtualTourPlugin | null>(null);
  const nodeMetaRef = useRef<Map<string, BackendNodeResponse>>(new Map());
  const currentNodeIdRef = useRef<string>(imageId);
  const initialRotatedRef = useRef<boolean>(false);

  const isTransitioningRef = useRef<boolean>(false);
  const lastQuickNavRef = useRef<{ nodeId: string; at: number } | null>(null);
  const navigateToLinkRef = useRef<
    ((link: VirtualTourLink, opts?: { preserveHeading?: boolean }) => Promise<void>) | null
  >(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [showSlowSpinner, setShowSlowSpinner] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMoved, setHasMoved] = useState<boolean>(false);
  const [retryKey, setRetryKey] = useState<number>(0);

  const [headingDeg, setHeadingDeg] = useState<number>(0);
  const [hFovDeg, setHFovDeg] = useState<number>(90);
  const [currentMeta, setCurrentMeta] = useState<BackendNodeResponse | null>(null);

  const isDebugMode = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('debug') === '1';
  }, []);

  const moveClosestToHeading = useCallback(
    (targetHeadingDeg: number, maxDiffDeg: number, opts?: { preserveHeading?: boolean }) => {
      const tour = tourRef.current;
      const navigate = navigateToLinkRef.current;
      if (!tour || !navigate || !allowMoving || isTransitioningRef.current) return;

      const node = tour.getCurrentNode();
      const meta = node ? nodeMetaRef.current.get(node.id) : null;
      if (!node?.links?.length || !meta?.links?.length) return;

      let bestLink: VirtualTourLink | null = null;
      let bestDiff = maxDiffDeg;

      for (const link of node.links) {
        const linkInfo = meta.links.find((l) => l.id === link.nodeId);
        if (!linkInfo) continue;
        const diff = Math.abs(normalizeAngle(linkInfo.bearing - targetHeadingDeg));
        if (diff <= bestDiff) {
          bestDiff = diff;
          bestLink = link;
        }
      }

      if (bestLink) {
        void navigate(bestLink, opts);
      }
    },
    [allowMoving]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !imageId) return;

    let disposed = false;
    let viewer: Viewer | null = null;
    let tour: VirtualTourPlugin | null = null;
    let frameId: number | null = null;
    let slowTimer: number | null = null;
    let origSetCurrentNode: VirtualTourPlugin['setCurrentNode'] | null = null;

    initialRotatedRef.current = false;
    isTransitioningRef.current = false;
    lastQuickNavRef.current = null;
    currentNodeIdRef.current = imageId;
    nodeMetaRef.current.clear();

    setLoading(true);
    setShowSlowSpinner(false);
    setLoadError(null);
    setHasMoved(false);
    setCurrentMeta(null);
    container.innerHTML = '';

    const clearSlowTimer = () => {
      if (slowTimer !== null) {
        window.clearTimeout(slowTimer);
        slowTimer = null;
      }
      setShowSlowSpinner(false);
    };

    const syncHeadingAndFov = () => {
      if (!viewer || disposed) return;
      const meta = nodeMetaRef.current.get(currentNodeIdRef.current);
      const compass = meta?.compass ?? 0;
      const yawDeg = radToDeg(viewer.getPosition().yaw);
      setHeadingDeg(yawToHeading(yawDeg, compass));
      setHFovDeg(viewer.state.hFov || 90);
    };

    const fetchTourNode = async (nodeId: string): Promise<VirtualTourNode> => {
      const url = `/api/node/${encodeURIComponent(nodeId)}${
        allowMoving ? '' : '?no_move=1'
      }`;
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to load panorama node (${res.status})`);
      }
      const data = (await res.json()) as BackendNodeResponse;
      nodeMetaRef.current.set(data.id, data);

      const links: VirtualTourLink[] = allowMoving
        ? data.links.map((lk) => {
            const yawDeg = headingToYaw(lk.bearing, data.compass);
            return {
              nodeId: lk.id,
              position: {
                yaw: `${yawDeg.toFixed(3)}deg`,
                pitch: '-35deg',
              },
              data: lk,
            };
          })
        : [];

      return {
        id: data.id,
        panorama: data.panorama,
        links,
        data,
      };
    };

    const handleKeyDown = (e: KeyboardEvent) => {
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
      const activeViewer = viewerRef.current;
      if (!activeViewer) return;

      const key = e.key.toLowerCase();
      const pos = activeViewer.getPosition();
      const curMeta = nodeMetaRef.current.get(currentNodeIdRef.current);
      const curHeading = yawToHeading(radToDeg(pos.yaw), curMeta?.compass ?? 0);

      if (key === 'a' || e.key === 'ArrowLeft') {
        e.preventDefault();
        activeViewer.rotate({ yaw: pos.yaw - degToRad(12), pitch: pos.pitch });
        return;
      }
      if (key === 'd' || e.key === 'ArrowRight') {
        e.preventDefault();
        activeViewer.rotate({ yaw: pos.yaw + degToRad(12), pitch: pos.pitch });
        return;
      }
      if (!allowMoving || isTransitioningRef.current) return;

      if (key === 'w' || e.key === 'ArrowUp') {
        e.preventDefault();
        moveClosestToHeading(curHeading, 45);
      } else if (key === 's' || e.key === 'ArrowDown') {
        e.preventDefault();
        moveClosestToHeading(normalizeCompass(curHeading + 180), 45, {
          preserveHeading: true,
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    frameId = window.requestAnimationFrame(() => {
      frameId = null;
      if (disposed) return;

      viewer = new Viewer({
        container,
        fisheye: false,
        minFov: 30,
        maxFov: 100,
        defaultZoomLvl: 14, // ~90 deg starting FOV
        navbar: false,
        loadingImg: undefined,
        loadingTxt: '',
        mousemove: true,
        mousewheel: true,
        touchmoveTwoFingers: false,
        keyboard: false,
        defaultTransition: {
          speed: 260,
          rotation: false,
          effect: 'fade',
        },
        plugins: [
          VirtualTourPlugin.withConfig({
            dataMode: 'server',
            positionMode: 'manual',
            renderMode: '3d',
            startNodeId: imageId,
            preload: true,
            showLinkTooltip: false,
            linksOnCompass: false,
            transitionOptions: {
              showLoader: false,
              speed: 260,
              effect: 'fade',
              rotation: false,
            },
            arrowStyle: {
              size: { width: 68, height: 68 },
              element: () => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'psv-virtual-tour-arrow geoguess-chevron-arrow';
                btn.setAttribute('aria-label', 'Move along street');
                btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true">
                  <path d="M18 68 L50 30 L82 68" fill="none" stroke="currentColor" stroke-width="15" stroke-linecap="round" stroke-linejoin="round" />
                </svg>`;
                return btn;
              },
            },
            arrowsPosition: {
              minPitch: 0.54, // ~31 deg below horizon
              maxPitch: 0.72, // ~41 deg below horizon (~35 deg ground ring)
              linkOverlapAngle: Math.PI / 8,
            },
            getNode: fetchTourNode,
          }),
        ],
      });

      viewerRef.current = viewer;
      tour = viewer.getPlugin<VirtualTourPlugin>(VirtualTourPlugin);
      tourRef.current = tour;

      if (tour) {
        origSetCurrentNode = tour.setCurrentNode.bind(tour);
      }

      const navigateToLink = async (
        link: VirtualTourLink,
        opts: { preserveHeading?: boolean } = {}
      ) => {
        if (
          disposed ||
          !viewer ||
          !tour ||
          !origSetCurrentNode ||
          !allowMoving ||
          isTransitioningRef.current
        ) {
          return;
        }

        const curNode = tour.getCurrentNode();
        if (!curNode || curNode.id === link.nodeId) return;

        isTransitioningRef.current = true;
        lastQuickNavRef.current = { nodeId: link.nodeId, at: performance.now() };
        clearSlowTimer();
        slowTimer = window.setTimeout(() => {
          if (!disposed && isTransitioningRef.current) {
            setShowSlowSpinner(true);
          }
        }, 500);

        const curPos = viewer.getPosition();
        const savedPitch = curPos.pitch;
        const savedZoom = viewer.getZoomLevel();
        const curMeta = nodeMetaRef.current.get(curNode.id);
        const curCompass = curMeta?.compass ?? 0;
        const currentHeading = yawToHeading(radToDeg(curPos.yaw), curCompass);
        const linkMeta = curMeta?.links.find((l) => l.id === link.nodeId);
        const linkBearing = linkMeta?.bearing ?? currentHeading;

        const deltaFromLook = Math.abs(normalizeAngle(linkBearing - currentHeading));
        const faceTravel = !opts.preserveHeading && deltaFromLook > 90;
        const targetHeading = faceTravel ? linkBearing : currentHeading;

        try {
          const tourInternal = tour as unknown as {
            state: { preload: Record<string, unknown> };
            datasource: { loadNode: (id: string) => Promise<VirtualTourNode> };
          };

          // Wait for preload or load node + 2K texture
          const nextNode = await Promise.resolve(tourInternal.state.preload[link.nodeId])
            .catch(() => undefined)
            .then(() => tourInternal.datasource.loadNode(link.nodeId))
            .then((n) =>
              viewer!.textureLoader
                .preloadPanorama(n.panorama)
                .then(() => n)
                .catch(() => n)
            );

          if (disposed || !viewer) return;

          const nextMeta = (nextNode.data as BackendNodeResponse | undefined) ??
            nodeMetaRef.current.get(link.nodeId);
          const nextCompass = nextMeta?.compass ?? curCompass;
          const targetYawDeg = headingToYaw(targetHeading, nextCompass);

          // ~400ms total smooth movement: 150ms zoom-in lunge + 250ms fade crossfade
          const pushYawDeg = faceTravel
            ? headingToYaw(linkBearing, curCompass)
            : radToDeg(curPos.yaw);
          const pushZoom = Math.min(84, Math.max(savedZoom + 24, savedZoom + (100 - savedZoom) * 0.32));

          await Promise.resolve(
            viewer.animate({
              yaw: `${pushYawDeg.toFixed(3)}deg`,
              pitch: savedPitch,
              zoom: pushZoom,
              speed: 150,
              easing: 'inQuad',
            })
          );

          if (disposed || !viewer) return;

          await origSetCurrentNode(
            link.nodeId,
            {
              effect: 'fade',
              speed: 250,
              rotation: false,
              showLoader: false,
              zoomTo: savedZoom,
              rotateTo: {
                yaw: `${targetYawDeg.toFixed(3)}deg`,
                pitch: savedPitch,
              },
            } as unknown as Parameters<VirtualTourPlugin['setCurrentNode']>[1],
            link
          );
        } catch {
          // Ignore cancelled transition on teardown
        } finally {
          clearSlowTimer();
          if (!disposed) {
            isTransitioningRef.current = false;
          }
        }
      };

      navigateToLinkRef.current = navigateToLink;

      // Route VirtualTourPlugin arrow clicks through heading-preserving transition
      if (tour && origSetCurrentNode) {
        const rawSetCurrentNode = origSetCurrentNode;
        tour.setCurrentNode = ((nodeId, options, fromLink) => {
          if (isTransitioningRef.current && !options) {
            return Promise.resolve(true);
          }
          const quick = lastQuickNavRef.current;
          if (
            !options &&
            fromLink &&
            quick &&
            quick.nodeId === nodeId &&
            performance.now() - quick.at < 700
          ) {
            return Promise.resolve(true);
          }
          if (!options && fromLink && allowMoving) {
            return navigateToLink(fromLink).then(() => true);
          }
          return rawSetCurrentNode(nodeId, options, fromLink);
        }) as VirtualTourPlugin['setCurrentNode'];
      }

      if (tour) {
        tour.addEventListener(TourEvents.NodeChangedEvent.type, (event) => {
          if (disposed || !viewer) return;
          clearSlowTimer();
          isTransitioningRef.current = false;
          setLoading(false);
          setLoadError(null);
          currentNodeIdRef.current = event.node.id;
          setHasMoved(event.node.id !== imageId);

          const meta =
            (event.node.data as BackendNodeResponse | undefined) ??
            nodeMetaRef.current.get(event.node.id) ??
            null;
          if (meta) {
            nodeMetaRef.current.set(meta.id, meta);
            setCurrentMeta(meta);
          }

          // Initial round drop: look down the street if image centre faces sideways
          if (!initialRotatedRef.current && !event.data?.fromNode && meta) {
            initialRotatedRef.current = true;
            let initialHeading = meta.compass;
            if (meta.links.length > 0) {
              const closestDiff = Math.min(
                ...meta.links.map((lk) => Math.abs(normalizeAngle(lk.bearing - meta.compass)))
              );
              if (closestDiff > 70) {
                initialHeading = meta.links[0].bearing;
              }
            }
            const yawDeg = headingToYaw(initialHeading, meta.compass);
            viewer.rotate({ yaw: `${yawDeg.toFixed(3)}deg`, pitch: 0 });
          }

          syncHeadingAndFov();
        });
      }

      viewer.addEventListener(CoreEvents.PositionUpdatedEvent.type, syncHeadingAndFov);
      viewer.addEventListener(CoreEvents.ZoomUpdatedEvent.type, syncHeadingAndFov);

      viewer.addEventListener(CoreEvents.PanoramaErrorEvent.type, () => {
        if (!disposed) {
          clearSlowTimer();
          isTransitioningRef.current = false;
          setLoading(false);
          setLoadError('Failed to load street-view panorama.');
        }
      });

      // Instant 0ms arrow & ground click handling (ignores drags & double moves)
      let downInfo: { x: number; y: number; time: number } | null = null;
      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        downInfo = { x: e.clientX, y: e.clientY, time: performance.now() };
      };

      const onPointerUp = (e: PointerEvent) => {
        if (
          !downInfo ||
          e.button !== 0 ||
          disposed ||
          !allowMoving ||
          !viewer ||
          !tour ||
          isTransitioningRef.current
        ) {
          downInfo = null;
          return;
        }
        const dist = Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y);
        const dt = performance.now() - downInfo.time;
        downInfo = null;
        if (dist >= 6 || dt > 400) return;

        const targetEl = e.target as Element | null;
        if (!targetEl) return;

        const arrowEl = targetEl.closest('.psv-virtual-tour-arrow');
        if (arrowEl) {
          const link = (
            tour as unknown as {
              arrowsRenderer?: {
                __getTargetLink?: (el: Element, closest?: boolean) => VirtualTourLink | undefined;
              };
            }
          ).arrowsRenderer?.__getTargetLink?.(arrowEl, true);
          if (link) {
            void navigateToLink(link);
            return;
          }
        }

        if (targetEl.closest('button, a, .geoguess-compass-btn, .debug-direction-dock')) {
          return;
        }

        // Road/ground click: pitch below -10 deg, move to closest link within 40 deg
        const rect = container.getBoundingClientRect();
        const spherical = viewer.dataHelper.viewerCoordsToSphericalCoords({
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
        if (spherical && spherical.pitch < degToRad(-10)) {
          const curMeta = nodeMetaRef.current.get(currentNodeIdRef.current);
          const clickedHeading = yawToHeading(
            radToDeg(spherical.yaw),
            curMeta?.compass ?? 0
          );
          lastQuickNavRef.current = { nodeId: '__road__', at: performance.now() };
          moveClosestToHeading(clickedHeading, 40);
        }
      };

      container.addEventListener('pointerdown', onPointerDown, true);
      container.addEventListener('pointerup', onPointerUp, true);

      // Backup ClickEvent if a synthetic click occurs without pointerup
      viewer.addEventListener(CoreEvents.ClickEvent.type, (event) => {
        if (
          disposed ||
          !allowMoving ||
          !tour ||
          event.data.rightclick ||
          isTransitioningRef.current
        ) {
          return;
        }
        const quick = lastQuickNavRef.current;
        if (quick && performance.now() - quick.at < 700) {
          return;
        }
        const targetEl = event.data.target as HTMLElement | null;
        if (targetEl?.closest('.psv-virtual-tour-arrow')) {
          return;
        }
        if (event.data.pitch < degToRad(-10)) {
          const curMeta = nodeMetaRef.current.get(currentNodeIdRef.current);
          const clickedHeading = yawToHeading(
            radToDeg(event.data.yaw),
            curMeta?.compass ?? 0
          );
          moveClosestToHeading(clickedHeading, 40);
        }
      });

      const originalDestroy = viewer.destroy.bind(viewer);
      viewer.destroy = () => {
        clearSlowTimer();
        container.removeEventListener('pointerdown', onPointerDown, true);
        container.removeEventListener('pointerup', onPointerUp, true);
        originalDestroy();
      };
    });

    return () => {
      disposed = true;
      clearSlowTimer();
      isTransitioningRef.current = false;
      navigateToLinkRef.current = null;
      window.removeEventListener('keydown', handleKeyDown);
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId);
      }
      viewerRef.current = null;
      tourRef.current = null;
      if (viewer) {
        try {
          viewer.destroy();
        } catch {
          // Ignore WebGL cleanup error
        }
      }
      container.innerHTML = '';
    };
  }, [imageId, allowMoving, retryKey, moveClosestToHeading]);

  const handleReturnToStart = () => {
    const tour = tourRef.current;
    const viewer = viewerRef.current;
    if (!tour || !viewer || !allowMoving || isTransitioningRef.current) return;

    const curPos = viewer.getPosition();
    const curMeta = nodeMetaRef.current.get(currentNodeIdRef.current);
    const curHeading = yawToHeading(radToDeg(curPos.yaw), curMeta?.compass ?? 0);
    const startMeta = nodeMetaRef.current.get(imageId);
    const targetYawDeg = startMeta ? headingToYaw(curHeading, startMeta.compass) : 0;

    isTransitioningRef.current = true;
    const timer = window.setTimeout(() => setShowSlowSpinner(true), 500);
    void tour
      .setCurrentNode(
        imageId,
        {
          effect: 'fade',
          speed: 280,
          rotation: false,
          showLoader: false,
          zoomTo: viewer.getZoomLevel(),
          rotateTo: { yaw: `${targetYawDeg.toFixed(3)}deg`, pitch: curPos.pitch },
        } as unknown as Parameters<VirtualTourPlugin['setCurrentNode']>[1]
      )
      .catch(() => {})
      .finally(() => {
        window.clearTimeout(timer);
        isTransitioningRef.current = false;
        setShowSlowSpinner(false);
      });
  };

  const handleFaceNorth = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const curMeta = nodeMetaRef.current.get(currentNodeIdRef.current);
    const northYawDeg = headingToYaw(0, curMeta?.compass ?? 0);
    viewer.animate({
      yaw: `${northYawDeg.toFixed(3)}deg`,
      pitch: 0,
      speed: 240,
    });
  };

  const conePath = useMemo(() => buildConePath(hFovDeg), [hFovDeg]);

  return (
    <div className="streetview-wrapper">
      <div ref={containerRef} className="streetview-canvas" />

      <button
        type="button"
        className="geoguess-compass-btn"
        onClick={handleFaceNorth}
        title={`Heading ${Math.round(headingDeg)}° — Click to face North`}
        aria-label="Compass — click to face North"
      >
        <svg viewBox="0 0 100 100" className="geoguess-compass-svg">
          <circle cx="50" cy="50" r="46" fill="rgba(11, 17, 32, 0.72)" stroke="rgba(255,255,255,0.28)" strokeWidth="2.5" />
          <g transform={`rotate(${headingDeg.toFixed(1)} 50 50)`}>
            <path d={conePath} fill="rgba(56, 189, 248, 0.42)" />
          </g>
          <circle cx="50" cy="50" r="4" fill="#f8fafc" />
          <text x="50" y="17" textAnchor="middle" fill="#f87171" fontSize="14" fontWeight="800">N</text>
          <text x="86" y="54" textAnchor="middle" fill="rgba(248,250,252,0.55)" fontSize="10" fontWeight="700">E</text>
          <text x="50" y="91" textAnchor="middle" fill="rgba(248,250,252,0.55)" fontSize="10" fontWeight="700">S</text>
          <text x="14" y="54" textAnchor="middle" fill="rgba(248,250,252,0.55)" fontSize="10" fontWeight="700">W</text>
        </svg>
      </button>

      {loading && (
        <div className="streetview-loading">
          <Loader2 size={30} className="spin" />
          <span>Loading 360° street view...</span>
        </div>
      )}

      {!loading && showSlowSpinner && (
        <div className="streetview-moving-pill" aria-label="Loading next view">
          <Loader2 size={15} className="spin" />
        </div>
      )}

      {loadError && (
        <div className="streetview-error">
          <p>{loadError}</p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setRetryKey((k) => k + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {allowMoving && hasMoved && (
        <button
          type="button"
          className="btn-reset-pos"
          onClick={handleReturnToStart}
          title="Return to starting spot"
        >
          <RotateCcw size={15} />
          Back to start
        </button>
      )}

      {isDebugMode && currentMeta && (
        <DebugDirectionMap
          lat={currentMeta.lat}
          lng={currentMeta.lng}
          compass={currentMeta.compass}
          heading={headingDeg}
          links={currentMeta.links}
        />
      )}

      <div className="streetview-credit">© Mapillary contributors</div>
    </div>
  );
}
