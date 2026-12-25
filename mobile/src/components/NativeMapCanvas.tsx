import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { resolveMediaUrl } from '../config/env';
import { Colors, formatDistanceCompact } from '../theme/colors';
import { NearbyOnlinePeer, RapidoBroadcastItem } from '../types';

const MapWebView = WebView as unknown as React.ComponentType<
  Record<string, unknown> & { ref?: React.Ref<{ injectJavaScript?: (script: string) => void }> }
>;

export type NativeMapMode = 'google' | 'streets' | 'radar' | 'satellite';

export interface MapSpotMarker {
  lat: number;
  lng: number;
  label: string;
  distFromYouText?: string;
  distFromPeerText?: string;
  distText?: string;
}

function getZoomForRadius(radiusKm: number): number {
  if (radiusKm <= 2) return 13;
  if (radiusKm <= 6) return 12;
  if (radiusKm <= 15) return 11;
  if (radiusKm <= 30) return 10;
  if (radiusKm <= 65) return 9;
  if (radiusKm <= 130) return 8;
  return 7;
}

function latLngToTileFloat(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = ((lng + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function getTileUrl(mode: NativeMapMode, z: number, x: number, y: number): string {
  const max = Math.pow(2, z);
  const wrappedX = ((x % max) + max) % max;
  const clampedY = Math.max(0, Math.min(max - 1, y));
  const shard = Math.abs(wrappedX + clampedY) % 4;
  if (mode === 'satellite') {
    return `https://mt${shard}.google.com/vt/lyrs=y&scale=2&hl=en&x=${wrappedX}&y=${clampedY}&z=${z}`;
  }
  return `https://mt${shard}.google.com/vt/lyrs=m&scale=2&hl=en&x=${wrappedX}&y=${clampedY}&z=${z}`;
}

const INTERACTIVE_MAP_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.css" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    html, body, #map { width: 100%; height: 100%; background: #EEF2F6; font-family: -apple-system, BlinkMacSystemFont, sans-serif; overflow: hidden; touch-action: none; -webkit-user-select: none; user-select: none; }
    #map.radar-mode { background: #060D1A !important; }
    #map.radar-mode .leaflet-tile-pane { filter: invert(93%) hue-rotate(190deg) brightness(80%) contrast(108%) saturate(55%); }
    .radar-ring-label { background: rgba(6, 13, 26, 0.90); color: #38BDF8; font-size: 9px; font-weight: 900; padding: 2px 6px; border-radius: 99px; border: 1px solid rgba(56, 189, 248, 0.65); white-space: nowrap; text-align: center; box-shadow: 0 2px 6px rgba(0,0,0,0.45); }
    .radar-sweep-cone { width: 200px; height: 200px; border-radius: 50%; background: conic-gradient(from 0deg, rgba(16,185,129,0.42) 0deg, rgba(56,189,248,0.16) 38deg, rgba(16,185,129,0) 75deg); animation: radarSweepSpin 2.6s linear infinite; pointer-events: none; }
    @keyframes radarSweepSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
    @keyframes radarPulseDot { 0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.78); } 70% { box-shadow: 0 0 0 14px rgba(16, 185, 129, 0); } 100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); } }
    #map.radar-mode .peer-circle { animation: radarPulseDot 1.6s infinite; border-color: #10B981 !important; }
    .leaflet-marker-icon { position: absolute !important; z-index: 650 !important; background: transparent !important; border: none !important; }
    .leaflet-control-attribution { display: none !important; }
    .you-pin-wrap { position: relative; width: 96px; height: 60px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; pointer-events: none; }
    .you-badge { margin-bottom: 3px; background: #0F172A; color: #FFF; font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 99px; box-shadow: 0 2px 6px rgba(15,23,42,0.3); white-space: nowrap; }
    .you-dot-outer { position: relative; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; }
    .you-halo { position: absolute; width: 28px; height: 28px; border-radius: 50%; background: rgba(37,99,235,0.28); }
    .you-dot { width: 15px; height: 15px; border-radius: 50%; background: #2563EB; border: 3px solid #FFF; box-shadow: 0 2px 8px rgba(37,99,235,0.6); z-index: 2; }
    .peer-wrap { position: relative; width: 92px; height: 66px; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; }
    .peer-pill { margin-bottom: 3px; color: #FFF; font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 99px; box-shadow: 0 2px 6px rgba(0,0,0,0.28); white-space: nowrap; }
    .peer-circle { width: 32px; height: 32px; border-radius: 50%; background: #EDE9FE; border: 3px solid #6D28D9; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 900; color: #4C1D95; box-shadow: 0 2px 8px rgba(0,0,0,0.25); overflow: hidden; }
    .spot-pill { background: #10B981; color: #FFF; font-size: 10px; font-weight: 800; padding: 4px 8px; border-radius: 10px; border: 2px solid #FFF; box-shadow: 0 3px 8px rgba(0,0,0,0.25); white-space: nowrap; }
    .dist-tag { color: #FFF; font-size: 9px; font-weight: 800; padding: 2px 7px; border-radius: 99px; border: 1.5px solid #FFF; box-shadow: 0 2px 6px rgba(15,23,42,0.28); white-space: nowrap; text-align: center; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.js" onerror="this.onerror=null;this.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'"></script>
  <script>
    (function () {
      function post(msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(msg));
        }
      }
      function boot() {
        if (!window.L) {
          post({ type: 'leafletFailed' });
          return;
        }
        var map = L.map('map', {
          zoomControl: false,
          attributionControl: false,
          dragging: true,
          touchZoom: true,
          doubleClickZoom: true,
          scrollWheelZoom: true,
          bounceAtZoomLimits: true,
          inertia: true,
          inertiaDeceleration: 2600,
          fadeAnimation: true,
          zoomAnimation: true,
          markerZoomAnimation: true
        }).setView([19.076, 72.8777], 14);
        var tileLayer = null;
        var overlays = L.layerGroup().addTo(map);
        var lastCenterKey = '';
        var lastBoundsKey = '';
        var lastRadiusProp = null;
        var userMovedMap = false;
        var programmaticMove = false;

        map.on('dragstart zoomstart', function () {
          if (!programmaticMove) {
            userMovedMap = true;
          }
        });

        // Use long-press (contextmenu) to relocate manual pin so free panning & double-tap zoom never hijack fingers
        map.on('contextmenu', function (e) {
          post({ type: 'mapTap', lat: e.latlng.lat, lng: e.latlng.lng });
        });

        function createTileLayer(mode, _tok) {
          var opts = {
            maxZoom: 20,
            tileSize: 256,
            keepBuffer: 3,
            updateWhenIdle: false
          };
          if (mode === 'satellite') {
            return L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&scale=2&hl=en&x={x}&y={y}&z={z}', Object.assign({ subdomains: ['0', '1', '2', '3'] }, opts));
          }
          return L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&scale=2&hl=en&x={x}&y={y}&z={z}', Object.assign({ subdomains: ['0', '1', '2', '3'] }, opts));
        }

        var activeMode = '';
        var tileErrCount = 0;
        window.zoomFlipZoMap = function (delta) {
          if (!map) return;
          userMovedMap = true;
          if (delta > 0) map.zoomIn();
          else map.zoomOut();
        };
        window.recenterFlipZoMap = function (lat, lng, zoom, bottomPadPx) {
          if (!map) return;
          userMovedMap = false;
          programmaticMove = true;
          map.setView([lat, lng], zoom || 12, { animate: true });
          if (bottomPadPx && bottomPadPx > 20) {
            map.panBy([0, Math.round(bottomPadPx * 0.35)], { animate: true });
          }
          setTimeout(function () { programmaticMove = false; }, 350);
        };
        window.updateFlipZoMap = function (state) {
          if (!state) return;
          var modeKey = state.mode + '::' + (state.mapboxToken || '');
          if (activeMode !== modeKey) {
            activeMode = modeKey;
            tileErrCount = 0;
            if (tileLayer) map.removeLayer(tileLayer);
            var mapEl = document.getElementById('map');
            mapEl.style.background = state.mode === 'radar' ? '#0F172A' : '#EEF2F6';
            if (state.mode === 'radar') mapEl.classList.add('radar-mode');
            else mapEl.classList.remove('radar-mode');
            tileLayer = createTileLayer(state.mode, state.mapboxToken).addTo(map);
            tileLayer.on('tileerror', function () {
              tileErrCount++;
              if (tileErrCount === 4 && tileLayer) {
                tileLayer.setUrl(
                  state.mode === 'satellite'
                    ? 'https://mt0.google.com/vt/lyrs=y&scale=2&hl=en&x={x}&y={y}&z={z}'
                    : 'https://mt0.google.com/vt/lyrs=m&scale=2&hl=en&x={x}&y={y}&z={z}'
                );
              }
            });
          }

          var baseZoom = state.zoom || 12;
          var fitPts = [[state.centerLat, state.centerLng]];
          if (state.peerLiveSpot) fitPts.push([state.peerLiveSpot.lat, state.peerLiveSpot.lng]);
          if (state.meetupSpot) fitPts.push([state.meetupSpot.lat, state.meetupSpot.lng]);
          var usedFitBounds = false;
          if (state.fitParticipants && fitPts.length >= 2 && !userMovedMap) {
            usedFitBounds = true;
            var nextBoundsKey = fitPts.map(function (pt) { return pt[0].toFixed(3) + ',' + pt[1].toFixed(3); }).join('|');
            if (lastBoundsKey !== nextBoundsKey) {
              lastBoundsKey = nextBoundsKey;
              programmaticMove = true;
              map.fitBounds(L.latLngBounds(fitPts), { padding: [46, 46], maxZoom: 14, animate: false });
              setTimeout(function () { programmaticMove = false; }, 120);
            }
          }
          if (lastRadiusProp !== state.radiusKm) {
            lastRadiusProp = state.radiusKm;
            userMovedMap = false;
          }
          if (!usedFitBounds && !userMovedMap) {
            var nextCenterKey = state.centerLat.toFixed(4) + ',' + state.centerLng.toFixed(4) + ',' + baseZoom + ',' + (state.bottomPadPx || 0);
            if (lastCenterKey !== nextCenterKey) {
              lastCenterKey = nextCenterKey;
              // Shift visual center slightly upward when bottom floating card covers bottom of map
              programmaticMove = true;
              map.setView([state.centerLat, state.centerLng], baseZoom, { animate: false });
              if (state.bottomPadPx && state.bottomPadPx > 20) {
                map.panBy([0, Math.round(state.bottomPadPx * 0.35)], { animate: false });
              }
              setTimeout(function () { programmaticMove = false; }, 120);
            }
          }

          overlays.clearLayers();

          // Visual radar rings: Tactical Radar draws 3 concentric distance rings + crosshairs + sonar cone!
          var scanKm = state.radiusKm || 5;
          if (state.mode === 'radar') {
            var coneIcon = L.divIcon({
              className: '',
              html: '<div class="radar-sweep-cone"></div>',
              iconSize: [200, 200],
              iconAnchor: [100, 100]
            });
            L.marker([state.centerLat, state.centerLng], { icon: coneIcon, interactive: false, zIndexOffset: 200 }).addTo(overlays);

            var latSpan = scanKm / 111;
            var lngSpan = scanKm / (111 * Math.max(0.2, Math.cos(state.centerLat * Math.PI / 180)));
            L.polyline([[state.centerLat - latSpan, state.centerLng], [state.centerLat + latSpan, state.centerLng]], {
              color: '#38BDF8', weight: 1, dashArray: '4,6', opacity: 0.45
            }).addTo(overlays);
            L.polyline([[state.centerLat, state.centerLng - lngSpan], [state.centerLat, state.centerLng + lngSpan]], {
              color: '#38BDF8', weight: 1, dashArray: '4,6', opacity: 0.45
            }).addTo(overlays);

            var ringMultipliers = [0.25, 0.6, 1];
            ringMultipliers.forEach(function (mult, idx) {
              var rKm = Math.max(0.5, Math.round(scanKm * mult * 10) / 10);
              var ringColor = idx === 2 ? '#10B981' : '#38BDF8';
              L.circle([state.centerLat, state.centerLng], {
                radius: rKm * 1000,
                color: ringColor,
                weight: idx === 2 ? 2 : 1.3,
                dashArray: idx === 2 ? '8,5' : '4,5',
                fillColor: ringColor,
                fillOpacity: idx === 0 ? 0.12 : 0.04
              }).addTo(overlays);
              var edgeLat = state.centerLat + (rKm / 111);
              var lblText = rKm >= 1 ? (Math.round(rKm * 10) / 10) + ' km' : Math.round(rKm * 1000) + ' m';
              var lblIcon = L.divIcon({
                className: '',
                html: '<div class="radar-ring-label">' + lblText + '</div>',
                iconSize: [58, 18],
                iconAnchor: [29, 9]
              });
              L.marker([edgeLat, state.centerLng], { icon: lblIcon, interactive: false, zIndexOffset: 420 }).addTo(overlays);
            });
          } else {
            var haloMeters = baseZoom >= 14 ? 700 : baseZoom === 13 ? 1300 : baseZoom === 12 ? 2600 : baseZoom === 11 ? 5200 : (state.radiusKm || 25) * 1000;
            L.circle([state.centerLat, state.centerLng], {
              radius: haloMeters,
              color: '#60A5FA',
              weight: 1.5,
              fillColor: '#3B82F6',
              fillOpacity: 0.16
            }).addTo(overlays);

            if (scanKm * 1000 > haloMeters * 1.4) {
              L.circle([state.centerLat, state.centerLng], {
                radius: scanKm * 1000,
                color: '#7C3AED',
                weight: 1.5,
                dashArray: '6,6',
                fillOpacity: 0.04
              }).addTo(overlays);
            }
          }

          var youIcon = L.divIcon({
            className: '',
            html: '<div class="you-pin-wrap"><div class="you-badge">You</div><div class="you-dot-outer"><span class="you-halo"></span><span class="you-dot"></span></div></div>',
            iconSize: [96, 60],
            iconAnchor: [48, 46]
          });
          L.marker([state.centerLat, state.centerLng], { icon: youIcon, zIndexOffset: 900 }).addTo(overlays);

          if (Array.isArray(state.routeCoordinates) && state.routeCoordinates.length >= 2) {
            L.polyline(state.routeCoordinates, { color: '#6D28D9', weight: 4.5, opacity: 0.92 }).addTo(overlays);
          }

          if (state.meetupSpot) {
            if (!state.routeCoordinates || state.routeCoordinates.length < 2) {
              L.polyline([[state.centerLat, state.centerLng], [state.meetupSpot.lat, state.meetupSpot.lng]], {
                color: '#6D28D9', weight: 4, opacity: 0.9
              }).addTo(overlays);
            }
            if (state.meetupSpot.distFromYouText) {
              var midYouLat = (state.centerLat + state.meetupSpot.lat) / 2;
              var midYouLng = (state.centerLng + state.meetupSpot.lng) / 2;
              var youTagIcon = L.divIcon({
                className: '',
                html: '<div class="dist-tag" style="background:#6D28D9">You → ' + String(state.meetupSpot.distFromYouText) + '</div>',
                iconSize: [110, 20],
                iconAnchor: [55, 10]
              });
              L.marker([midYouLat, midYouLng], { icon: youTagIcon, zIndexOffset: 750 }).addTo(overlays);
            }
            if (state.peerLiveSpot) {
              L.polyline([[state.peerLiveSpot.lat, state.peerLiveSpot.lng], [state.meetupSpot.lat, state.meetupSpot.lng]], {
                color: '#059669', weight: 3.5, dashArray: '6,5', opacity: 0.9
              }).addTo(overlays);
              if (state.meetupSpot.distFromPeerText) {
                var midPeerLat = (state.peerLiveSpot.lat + state.meetupSpot.lat) / 2;
                var midPeerLng = (state.peerLiveSpot.lng + state.meetupSpot.lng) / 2;
                var peerTagIcon = L.divIcon({
                  className: '',
                  html: '<div class="dist-tag" style="background:#059669">Peer → ' + String(state.meetupSpot.distFromPeerText) + '</div>',
                  iconSize: [110, 20],
                  iconAnchor: [55, 10]
                });
                L.marker([midPeerLat, midPeerLng], { icon: peerTagIcon, zIndexOffset: 750 }).addTo(overlays);
              }
            }
            var spotIcon = L.divIcon({
              className: '',
              html: '<div class="spot-pill">📍 ' + String(state.meetupSpot.label || 'Meetup').slice(0, 22) + '</div>',
              iconSize: [140, 26],
              iconAnchor: [70, 13]
            });
            L.marker([state.meetupSpot.lat, state.meetupSpot.lng], { icon: spotIcon, zIndexOffset: 880 }).addTo(overlays);
          }
          if (state.peerLiveSpot) {
            var liveIcon = L.divIcon({
              className: '',
              html: '<div class="peer-wrap"><div class="peer-pill" style="background:#059669">' + String(state.peerLiveSpot.label || 'Peer Live') + '</div><div class="peer-circle" style="border-color:#059669">P</div></div>',
              iconSize: [92, 66],
              iconAnchor: [46, 62]
            });
            L.marker([state.peerLiveSpot.lat, state.peerLiveSpot.lng], { icon: liveIcon, zIndexOffset: 860 }).addTo(overlays);
            if (!state.meetupSpot && (!state.routeCoordinates || state.routeCoordinates.length < 2)) {
              L.polyline([[state.centerLat, state.centerLng], [state.peerLiveSpot.lat, state.peerLiveSpot.lng]], {
                color: '#6D28D9', weight: 3, dashArray: '6,6'
              }).addTo(overlays);
              if (state.peerLiveSpot.distText) {
                var midDirectLat = (state.centerLat + state.peerLiveSpot.lat) / 2;
                var midDirectLng = (state.centerLng + state.peerLiveSpot.lng) / 2;
                var directTag = L.divIcon({
                  className: '',
                  html: '<div class="dist-tag" style="background:#0F172A">↔ ' + String(state.peerLiveSpot.distText) + '</div>',
                  iconSize: [96, 20],
                  iconAnchor: [48, 10]
                });
                L.marker([midDirectLat, midDirectLng], { icon: directTag, zIndexOffset: 750 }).addTo(overlays);
              }
            } else if (state.meetupSpot) {
              L.polyline([[state.centerLat, state.centerLng], [state.peerLiveSpot.lat, state.peerLiveSpot.lng]], {
                color: '#64748B', weight: 2, dashArray: '4,6', opacity: 0.6
              }).addTo(overlays);
            }
          }

          (state.peers || []).forEach(function (p) {
            var lat = p.lat;
            var lng = p.lng;
            var isSel = state.selectedRequestId === p.requestId;
            var bg = isSel ? '#111827' : (p.direction === 'CASH_TO_UPI' ? '#059669' : '#6D28D9');
            var ring = isSel ? '#F59E0B' : bg;
            var initial = (p.name || 'U').charAt(0).toUpperCase();
            var avatarHtml = p.avatar
              ? '<img src="' + String(p.avatar).replace(/"/g, '&quot;') + '" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />'
              : initial;
            var html = '<div class="peer-wrap"><div class="peer-pill" style="background:' + bg + '">₹' + Math.round(p.amount) + ' · ' + p.distText + '</div><div class="peer-circle" style="border-color:' + ring + '">' + avatarHtml + '</div></div>';
            var icon = L.divIcon({ className: '', html: html, iconSize: [92, 66], iconAnchor: [46, 62] });
            var m = L.marker([lat, lng], { icon: icon, zIndexOffset: isSel ? 850 : 500 }).addTo(overlays);
            m.on('click', function () {
              post({ type: 'selectBroadcast', requestId: p.requestId });
            });
            if (isSel && (!state.routeCoordinates || state.routeCoordinates.length < 2)) {
              L.polyline([[state.centerLat, state.centerLng], [lat, lng]], {
                color: '#6D28D9', weight: 3, dashArray: '6,6'
              }).addTo(overlays);
            }
          });

          (state.onlinePeers || []).forEach(function (op) {
            var isSel = state.selectedPeerId === op.userId;
            var initial = (op.name || 'P').charAt(0).toUpperCase();
            var bg = isSel ? '#111827' : '#4F46E5';
            var avatarHtml = op.avatar
              ? '<img src="' + String(op.avatar).replace(/"/g, '&quot;') + '" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />'
              : initial;
            var html = '<div class="peer-wrap"><div class="peer-pill" style="background:' + bg + '">' + op.distText + '</div><div class="peer-circle" style="border-color:' + bg + '">' + avatarHtml + '</div></div>';
            var icon = L.divIcon({ className: '', html: html, iconSize: [92, 66], iconAnchor: [46, 62] });
            var m = L.marker([op.lat, op.lng], { icon: icon, zIndexOffset: isSel ? 850 : 400 }).addTo(overlays);
            m.on('click', function () {
              post({ type: 'selectOnlinePeer', userId: op.userId });
            });
          });
        };

        post({ type: 'ready' });
      }

      if (window.L) {
        boot();
      } else {
        setTimeout(boot, 800);
      }
    })();
  </script>
</body>
</html>`;

export function NativeMapCanvas({
  centerLat,
  centerLng,
  radiusKm,
  mode,
  mapboxToken,
  peers,
  onlinePeers = [],
  selectedRequestId,
  selectedPeerId,
  onSelectPeer,
  onSelectOnlinePeer,
  onSelectMapPoint,
  routeCoordinates,
  meetupSpot,
  peerLiveSpot,
  interactive = true,
  height,
  scanning = false,
  matchFound = false,
  showRadarSweep = false,
  onRecenterPress,
  recenterBottomOffset = 14,
  fullBleed = false,
  fitParticipants = false,
  offlinePaused = false,
}: {
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  mode: NativeMapMode;
  mapboxToken?: string;
  peers: RapidoBroadcastItem[];
  onlinePeers?: NearbyOnlinePeer[];
  selectedRequestId?: string | null;
  selectedPeerId?: string | null;
  onSelectPeer?: (peer: RapidoBroadcastItem) => void;
  onSelectOnlinePeer?: (peer: NearbyOnlinePeer) => void;
  onSelectMapPoint?: (lat: number, lng: number) => void;
  routeCoordinates?: Array<[number, number]>;
  meetupSpot?: MapSpotMarker | null;
  peerLiveSpot?: MapSpotMarker | null;
  interactive?: boolean;
  height?: number;
  scanning?: boolean;
  matchFound?: boolean;
  showRadarSweep?: boolean;
  onRecenterPress?: () => void;
  recenterBottomOffset?: number;
  fullBleed?: boolean;
  fitParticipants?: boolean;
  offlinePaused?: boolean;
}) {
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 360,
    height: height || 520,
  });
  const [zoomOffset, setZoomOffset] = useState(0);
  const [nativePan, setNativePan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const nativePanBaseRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const nativePanCurrRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pinchStartDistRef = useRef<number | null>(null);
  const [mapboxFailed, setMapboxFailed] = useState(false);
  const [webMapReady, setWebMapReady] = useState(false);
  const [webMapFailed, setWebMapFailed] = useState(false);
  const webViewRef = useRef<{ injectJavaScript?: (script: string) => void } | null>(null);
  const lastInjectedJsonRef = useRef<string>('');

  const pulseA = useRef(new Animated.Value(0)).current;
  const pulseB = useRef(new Animated.Value(0)).current;
  const blinkAnim = useRef(new Animated.Value(1)).current;
  const radarSpin = useRef(new Animated.Value(0)).current;
  const dragAnim = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pinchScaleAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    setZoomOffset(0);
    setNativePan({ x: 0, y: 0 });
    nativePanBaseRef.current = { x: 0, y: 0 };
    nativePanCurrRef.current = { x: 0, y: 0 };
    dragOffsetRef.current = { x: 0, y: 0 };
    dragAnim.setValue({ x: 0, y: 0 });
    pinchScaleAnim.setValue(1);
  }, [dragAnim, pinchScaleAnim, radiusKm]);

  useEffect(() => {
    if (!scanning && !showRadarSweep) {
      radarSpin.setValue(0);
      return;
    }
    const spinLoop = Animated.loop(
      Animated.timing(radarSpin, {
        toValue: 1,
        duration: scanning ? 2200 : 4200,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    spinLoop.start();
    return () => spinLoop.stop();
  }, [radarSpin, scanning, showRadarSweep]);

  useEffect(() => {
    if (!scanning) {
      pulseA.setValue(0);
      pulseB.setValue(0);
      blinkAnim.setValue(1);
      return;
    }

    const waveLoop = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(pulseA, {
            toValue: 1,
            duration: 1800,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(pulseA, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.delay(900),
          Animated.timing(pulseB, {
            toValue: 1,
            duration: 1800,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(pulseB, { toValue: 0, duration: 0, useNativeDriver: true }),
        ]),
      ])
    );

    const blinkLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(blinkAnim, { toValue: 0.25, duration: 550, useNativeDriver: true }),
        Animated.timing(blinkAnim, { toValue: 1, duration: 550, useNativeDriver: true }),
      ])
    );

    waveLoop.start();
    blinkLoop.start();
    return () => {
      waveLoop.stop();
      blinkLoop.stop();
    };
  }, [blinkAnim, pulseA, pulseB, scanning]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w > 40 && h > 40 && (Math.abs(w - stageSize.width) > 4 || Math.abs(h - stageSize.height) > 4)) {
      setStageSize({ width: w, height: h });
    }
  };

  const effectiveZoom = Math.max(5, Math.min(18, getZoomForRadius(radiusKm) + zoomOffset));
  const bottomPadPx = fullBleed ? 120 : 0;

  const mapStateJson = useMemo(
    () =>
      JSON.stringify({
        centerLat: Number(centerLat.toFixed(5)),
        centerLng: Number(centerLng.toFixed(5)),
        radiusKm,
        zoom: effectiveZoom,
        bottomPadPx,
        fitParticipants,
        mode,
        mapboxToken: mapboxToken || '',
        selectedRequestId: selectedRequestId || null,
        selectedPeerId: selectedPeerId || null,
        routeCoordinates: routeCoordinates || [],
        meetupSpot: meetupSpot || null,
        peerLiveSpot: peerLiveSpot || null,
        peers: peers.map((p) => ({
          requestId: p.requestId,
          lat: p.approximateLocation?.[1] ?? centerLat,
          lng: p.approximateLocation?.[0] ?? centerLng,
          amount: p.amount,
          direction: p.direction,
          name: p.requester.verifiedLegalName || p.requester.name,
          avatar: resolveMediaUrl(p.requester.profileImage) || '',
          distText: formatDistanceCompact(p.distanceKm),
        })),
        onlinePeers: onlinePeers.map((op) => ({
          userId: op.user.id,
          lat: op.approximateLocation?.[1] ?? centerLat,
          lng: op.approximateLocation?.[0] ?? centerLng,
          name: op.user.verifiedLegalName || op.user.name,
          avatar: resolveMediaUrl(op.user.profileImage) || '',
          distText: formatDistanceCompact(op.distanceKm),
        })),
      }),
    [
      bottomPadPx,
      centerLat,
      centerLng,
      effectiveZoom,
      fitParticipants,
      mapboxToken,
      meetupSpot,
      mode,
      onlinePeers,
      peerLiveSpot,
      peers,
      radiusKm,
      routeCoordinates,
      selectedPeerId,
      selectedRequestId,
    ]
  );

  useEffect(() => {
    if (!interactive || !webMapReady || !webViewRef.current) return;
    if (lastInjectedJsonRef.current === mapStateJson) return;
    lastInjectedJsonRef.current = mapStateJson;
    webViewRef.current?.injectJavaScript?.(`window.updateFlipZoMap && window.updateFlipZoMap(${mapStateJson}); true;`);
  }, [interactive, mapStateJson, webMapReady]);

  useEffect(() => {
    if (!interactive || webMapReady) return;
    const t = setTimeout(() => {
      if (!webMapReady) setWebMapFailed(true);
    }, 3000);
    return () => clearTimeout(t);
  }, [interactive, webMapReady]);

  const handleWebMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        requestId?: string;
        userId?: string;
        lat?: number;
        lng?: number;
      };
      if (msg.type === 'ready') {
        setWebMapReady(true);
        setWebMapFailed(false);
        lastInjectedJsonRef.current = mapStateJson;
        webViewRef.current?.injectJavaScript?.(`window.updateFlipZoMap && window.updateFlipZoMap(${mapStateJson}); true;`);
      } else if (msg.type === 'leafletFailed') {
        setWebMapFailed(true);
      } else if (msg.type === 'selectBroadcast' && msg.requestId) {
        const hit = peers.find((p) => p.requestId === msg.requestId);
        if (hit) onSelectPeer?.(hit);
      } else if (msg.type === 'selectOnlinePeer' && msg.userId) {
        const hit = onlinePeers.find((op) => op.user.id === msg.userId);
        if (hit) onSelectOnlinePeer?.(hit);
      } else if (msg.type === 'mapTap' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
        onSelectMapPoint?.(msg.lat, msg.lng);
      }
    } catch {
      // Ignore non-JSON messages
    }
  };

  const mapboxStyle =
    mode === 'satellite'
      ? 'satellite-streets-v12'
      : mode === 'radar'
        ? 'dark-v11'
        : 'streets-v12';

  const staticMapUrl = '';

  const tilePx = 256;
  const baseCenterTile = useMemo(
    () => latLngToTileFloat(centerLat, centerLng, effectiveZoom),
    [centerLat, centerLng, effectiveZoom]
  );

  // Allow full 1-finger drag + 2-finger pinch on native fallback whenever WebView isn't ready
  const viewTileX = baseCenterTile.x - nativePan.x / tilePx;
  const viewTileY = baseCenterTile.y - nativePan.y / tilePx;
  const cx = Math.floor(viewTileX);
  const cy = Math.floor(viewTileY);
  const fracX = viewTileX - cx;
  const fracY = viewTileY - cy;

  const visualCenterY = fullBleed ? stageSize.height * 0.42 : stageSize.height * 0.5;
  const gridLeft = Math.round(stageSize.width / 2 - (3 + fracX) * tilePx);
  const gridTop = Math.round(visualCenterY - (3 + fracY) * tilePx);
  const youScreenX = stageSize.width / 2 + nativePan.x;
  const youScreenY = visualCenterY + nativePan.y;

  const fallbackPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onStartShouldSetPanResponderCapture: (evt) =>
          interactive && (evt.nativeEvent.touches?.length || 0) >= 2,
        onMoveShouldSetPanResponder: (evt, gs) =>
          interactive &&
          ((evt.nativeEvent.touches?.length || 0) >= 2 ||
            Math.abs(gs.dx) > 4 ||
            Math.abs(gs.dy) > 4),
        onMoveShouldSetPanResponderCapture: (evt, gs) =>
          interactive &&
          ((evt.nativeEvent.touches?.length || 0) >= 2 ||
            Math.abs(gs.dx) > 8 ||
            Math.abs(gs.dy) > 8),
        onPanResponderGrant: () => {
          nativePanBaseRef.current = { ...nativePanCurrRef.current };
          dragOffsetRef.current = { x: 0, y: 0 };
          pinchStartDistRef.current = null;
        },
        onPanResponderMove: (evt, gs) => {
          const touches = evt.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            const dxT = touches[0].pageX - touches[1].pageX;
            const dyT = touches[0].pageY - touches[1].pageY;
            const dist = Math.hypot(dxT, dyT);
            if (!pinchStartDistRef.current) {
              pinchStartDistRef.current = dist;
              return;
            }
            const ratio = dist / Math.max(1, pinchStartDistRef.current);
            pinchScaleAnim.setValue(Math.max(0.65, Math.min(1.65, ratio)));
            if (ratio > 1.35) {
              pinchStartDistRef.current = dist;
              pinchScaleAnim.setValue(1);
              setZoomOffset((z) => Math.min(4, z + 1));
            } else if (ratio < 0.72) {
              pinchStartDistRef.current = dist;
              pinchScaleAnim.setValue(1);
              setZoomOffset((z) => Math.max(-5, z - 1));
            }
            return;
          }
          pinchStartDistRef.current = null;
          dragOffsetRef.current = { x: gs.dx, y: gs.dy };
          dragAnim.setValue({ x: gs.dx, y: gs.dy });
        },
        onPanResponderRelease: () => {
          pinchStartDistRef.current = null;
          pinchScaleAnim.setValue(1);
          const committed = {
            x: nativePanBaseRef.current.x + dragOffsetRef.current.x,
            y: nativePanBaseRef.current.y + dragOffsetRef.current.y,
          };
          dragOffsetRef.current = { x: 0, y: 0 };
          dragAnim.setValue({ x: 0, y: 0 });
          nativePanCurrRef.current = committed;
          setNativePan(committed);
        },
        onPanResponderTerminate: () => {
          pinchStartDistRef.current = null;
          pinchScaleAnim.setValue(1);
          dragOffsetRef.current = { x: 0, y: 0 };
          dragAnim.setValue({ x: 0, y: 0 });
        },
      }),
    [dragAnim, interactive, pinchScaleAnim]
  );

  // 7x7 Retina tile grid so fast finger swipes never hit blank borders before release
  const tiles = useMemo(() => {
    const out: Array<{ key: string; url: string; col: number; row: number }> = [];
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        out.push({
          key: `${mode}-${effectiveZoom}-${cx + dx}-${cy + dy}`,
          url: getTileUrl(mode, effectiveZoom, cx + dx, cy + dy),
          col: dx + 3,
          row: dy + 3,
        });
      }
    }
    return out;
  }, [cx, cy, effectiveZoom, mode]);

  const useMapbox = Boolean(staticMapUrl && !mapboxFailed);
  const showInteractiveWebView = interactive && !webMapFailed;

  const handleZoomStep = (delta: number) => {
    setZoomOffset((z) => Math.max(-5, Math.min(4, z + delta)));
    if (interactive && webMapReady && webViewRef.current) {
      webViewRef.current.injectJavaScript?.(`window.zoomFlipZoMap && window.zoomFlipZoMap(${delta}); true;`);
    }
  };

  return (
    <View
      onLayout={handleLayout}
      {...(!showInteractiveWebView || !webMapReady ? fallbackPanResponder.panHandlers : {})}
      style={[
        styles.stage,
        fullBleed && styles.stageFullBleed,
        mode === 'radar' && { backgroundColor: '#0F172A' },
        height ? { height } : { flex: 1 },
      ]}
    >
      {/* 60fps Animated Native Tile + Radar + Pin Stage (used immediately while WebView boots or if fallback active) */}
      <Animated.View
        pointerEvents={!showInteractiveWebView || !webMapReady ? 'box-none' : 'none'}
        style={[
          StyleSheet.absoluteFill,
          {
            transform: [
              { translateX: dragAnim.x },
              { translateY: dragAnim.y },
              { scale: pinchScaleAnim },
            ],
          },
        ]}
      >
        {/* Crisp 7x7 @2x Retina Google Maps Layer underneath */}
        {useMapbox ? (
          <Image
            key={staticMapUrl}
            source={{ uri: staticMapUrl }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            fadeDuration={0}
            onError={() => setMapboxFailed(true)}
          />
        ) : (
          <View
            style={{
              position: 'absolute',
              left: gridLeft,
              top: gridTop,
              width: tilePx * 7,
              height: tilePx * 7,
            }}
            pointerEvents="none"
          >
            {tiles.map((t) => (
              <Image
                key={t.key}
                source={{ uri: t.url }}
                style={{
                  position: 'absolute',
                  left: t.col * tilePx,
                  top: t.row * tilePx,
                  width: tilePx + 0.5,
                  height: tilePx + 0.5,
                }}
                resizeMode="cover"
                fadeDuration={0}
              />
            ))}
          </View>
        )}

        {/* Native Fallback Radar Halo + Blue Dot + Peer Pins */}
        {(!showInteractiveWebView || !webMapReady) && (
          <View
            pointerEvents="box-none"
            style={[
              styles.nativeOverlayCenter,
              { top: youScreenY, left: youScreenX },
            ]}
          >
            <View style={styles.outerRing} pointerEvents="none" />
            <View style={styles.innerRing} pointerEvents="none" />
            <View style={styles.youPin} pointerEvents="none">
              <View style={styles.youHalo} />
              <View style={styles.youDot} />
              <Text style={styles.youLabel}>You · 0 km</Text>
            </View>
          </View>
        )}

        {(!showInteractiveWebView || !webMapReady) &&
          peers.map((p) => {
            const peerLat = p.approximateLocation?.[1] ?? centerLat;
            const peerLng = p.approximateLocation?.[0] ?? centerLng;
            const pt = latLngToTileFloat(peerLat, peerLng, effectiveZoom);
            const dxPx = (pt.x - viewTileX) * tilePx;
            const dyPx = (pt.y - viewTileY) * tilePx;
            const leftPx = stageSize.width / 2 + dxPx - 40;
            const topPx = visualCenterY + dyPx - 14;
            const isSelected = selectedRequestId === p.requestId;
            const hasCash = p.direction === 'CASH_TO_UPI';

            return (
              <Pressable
                key={p.requestId}
                onPress={() => onSelectPeer?.(p)}
                style={[
                  styles.peerPin,
                  {
                    left: leftPx,
                    top: topPx,
                    backgroundColor: hasCash ? '#059669' : Colors.primary,
                    transform: [{ scale: isSelected ? 1.12 : 1 }],
                  },
                ]}
              >
                <Text style={styles.peerPinText}>
                  ₹{Math.round(p.amount)} · {formatDistanceCompact(p.distanceKm)}
                </Text>
              </Pressable>
            );
          })}
      </Animated.View>

      {/* Interactive Pan/Zoom HD Google Maps WebView (pointerEvents='none' until ready so it NEVER blocks touches) */}
      {showInteractiveWebView && (
        <View
          pointerEvents={webMapReady ? 'auto' : 'none'}
          style={[StyleSheet.absoluteFill, { opacity: webMapReady ? 1 : 0 }]}
        >
          <MapWebView
            ref={webViewRef}
            source={{ html: INTERACTIVE_MAP_HTML }}
            style={[StyleSheet.absoluteFill, { backgroundColor: '#EEF2F6' }]}
            originWhitelist={['*']}
            javaScriptEnabled
            domStorageEnabled
            mixedContentMode="always"
            allowsFullscreenVideo={false}
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            bounces={false}
            overScrollMode="never"
            androidLayerType="hardware"
            onMessage={handleWebMessage}
            onError={() => setWebMapFailed(true)}
          />
        </View>
      )}

      {/* Blinkit-style Circular Sweeping Radar Scanner Badge / Paused Offline Badge at Top-Center */}
      {offlinePaused ? (
        <View pointerEvents="none" style={styles.topRadarCluster}>
          <View style={styles.offlineRadarPill}>
            <Ionicons name="moon" size={13} color="#FDE68A" />
            <Text style={styles.offlineRadarText}>Offline · Searching Paused</Text>
          </View>
        </View>
      ) : (scanning || showRadarSweep) ? (
        <View pointerEvents="none" style={styles.topRadarCluster}>
          <View style={[styles.radarDish, scanning && styles.radarDishActive]}>
            <View style={styles.radarDishRing} />
            <Animated.View
              style={[
                styles.radarSweepArm,
                {
                  transform: [
                    {
                      rotate: radarSpin.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0deg', '360deg'],
                      }),
                    },
                  ],
                },
              ]}
            >
              <View style={styles.radarSweepBeam} />
            </Animated.View>
            <View style={styles.radarDishDot} />
          </View>
          {scanning ? (
            <View style={[styles.scanPillInline, matchFound && styles.scanPillFound]}>
              <Animated.View
                style={[
                  styles.scanDot,
                  { backgroundColor: matchFound || peers.length > 0 ? '#10B981' : '#F59E0B', opacity: blinkAnim },
                ]}
              />
              <Text style={[styles.scanText, matchFound && { color: '#065F46' }]}>
                {peers.length > 0
                  ? `Found ${peers.length} nearby user${peers.length > 1 ? 's' : ''} (${radiusKm} km)`
                  : `Finding nearby users (${radiusKm} km)...`}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 60fps Native Radar Scanning Ripples */}
      {scanning && (
        <View pointerEvents="none" style={[styles.nativeOverlayCenter, { top: youScreenY, left: youScreenX }]}>
          <Animated.View
            style={[
              styles.radarRipple,
              matchFound && styles.radarRippleFound,
              {
                opacity: pulseA.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.75, 0.25, 0] }),
                transform: [
                  { scale: pulseA.interpolate({ inputRange: [0, 1], outputRange: [0.35, 2.25] }) },
                ],
              },
            ]}
          />
          <Animated.View
            style={[
              styles.radarRipple,
              matchFound && styles.radarRippleFound,
              {
                opacity: pulseB.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.75, 0.25, 0] }),
                transform: [
                  { scale: pulseB.interpolate({ inputRange: [0, 1], outputRange: [0.35, 2.25] }) },
                ],
              },
            ]}
          />
        </View>
      )}

      {/* Tactical Radar Live Indicator Pill */}
      {mode === 'radar' ? (
        <View pointerEvents="none" style={styles.tacticalBadge}>
          <Ionicons name="radio" size={13} color="#38BDF8" />
          <Text style={styles.tacticalBadgeText}>TACTICAL RADAR · {radiusKm} km</Text>
        </View>
      ) : null}

      {/* Right-Side Map Zoom + Re-center GPS Controls */}
      <View style={[styles.mapControlsCol, { bottom: recenterBottomOffset }]}>
        <Pressable onPress={() => handleZoomStep(1)} style={styles.zoomFab}>
          <Ionicons name="add" size={20} color="#0F172A" />
        </Pressable>
        <Pressable onPress={() => handleZoomStep(-1)} style={styles.zoomFab}>
          <Ionicons name="remove" size={20} color="#0F172A" />
        </Pressable>
        {onRecenterPress ? (
          <Pressable
            onPress={() => {
              setZoomOffset(0);
              setNativePan({ x: 0, y: 0 });
              nativePanBaseRef.current = { x: 0, y: 0 };
              nativePanCurrRef.current = { x: 0, y: 0 };
              dragOffsetRef.current = { x: 0, y: 0 };
              dragAnim.setValue({ x: 0, y: 0 });
              pinchScaleAnim.setValue(1);
              if (interactive && webMapReady && webViewRef.current) {
                webViewRef.current.injectJavaScript?.(
                  `window.recenterFlipZoMap && window.recenterFlipZoMap(${Number(centerLat.toFixed(5))}, ${Number(centerLng.toFixed(5))}, ${getZoomForRadius(radiusKm)}, ${bottomPadPx}); true;`
                );
              }
              onRecenterPress();
            }}
            style={styles.recenterFab}
          >
            <Ionicons name="locate" size={20} color="#2563EB" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#EEF2F6',
    borderWidth: 1,
    borderColor: '#DDD6FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageFullBleed: {
    borderRadius: 0,
    borderWidth: 0,
  },
  nativeOverlayCenter: {
    position: 'absolute',
    left: '50%',
    width: 0,
    height: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outerRing: {
    position: 'absolute',
    width: 190,
    height: 190,
    borderRadius: 95,
    borderWidth: 1.5,
    borderColor: 'rgba(59, 130, 246, 0.45)',
    backgroundColor: 'rgba(59, 130, 246, 0.14)',
  },
  innerRing: {
    position: 'absolute',
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 1.2,
    borderColor: 'rgba(37, 99, 235, 0.45)',
    backgroundColor: 'rgba(59, 130, 246, 0.10)',
  },
  youPin: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 84,
  },
  youHalo: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(37, 99, 235, 0.28)',
  },
  youDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#2563EB',
    borderWidth: 3,
    borderColor: '#FFF',
    elevation: 4,
  },
  youLabel: {
    marginTop: 4,
    backgroundColor: '#0F172A',
    color: '#FFF',
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
  },
  peerPin: {
    position: 'absolute',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#FFF',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 4,
  },
  peerPinText: { color: '#FFF', fontSize: 10, fontWeight: '900' },
  radarRipple: {
    position: 'absolute',
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 2.5,
    borderColor: 'rgba(109, 40, 217, 0.75)',
    backgroundColor: 'rgba(124, 58, 237, 0.14)',
  },
  radarRippleFound: {
    borderColor: 'rgba(16, 185, 129, 0.8)',
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
  },
  scanText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  topRadarCluster: {
    position: 'absolute',
    top: 12,
    alignItems: 'center',
    gap: 6,
  },
  radarDish: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderWidth: 2,
    borderColor: '#93C5FD',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#2563EB',
    shadowOpacity: 0.24,
    shadowRadius: 8,
  },
  radarDishActive: {
    borderColor: '#6D28D9',
    shadowColor: '#6D28D9',
  },
  radarDishRing: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.2,
    borderColor: 'rgba(37, 99, 235, 0.4)',
  },
  radarSweepArm: {
    position: 'absolute',
    width: 38,
    height: 38,
    alignItems: 'center',
  },
  radarSweepBeam: {
    width: 2.5,
    height: 18,
    borderRadius: 2,
    backgroundColor: '#2563EB',
    opacity: 0.85,
  },
  radarDishDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#2563EB',
  },
  scanPillInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 6,
  },
  scanPillFound: {
    backgroundColor: 'rgba(236, 253, 245, 0.96)',
    borderColor: '#6EE7B7',
  },
  scanDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  offlineRadarPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#334155',
    elevation: 6,
  },
  offlineRadarText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  tacticalBadge: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(6, 13, 26, 0.88)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.5)',
    elevation: 6,
  },
  tacticalBadgeText: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  mapControlsCol: {
    position: 'absolute',
    right: 14,
    gap: 8,
    alignItems: 'center',
  },
  zoomFab: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.96)',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 5,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  recenterFab: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
});
