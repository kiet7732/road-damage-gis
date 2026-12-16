import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  colors,
  damageTypeTheme,
  type DamageTypeCode,
  reportStatusTheme,
  type ReportStatus,
  UNKNOWN_DAMAGE_THEME,
} from '../theme';
import type { Report } from '../roadDamageTypes';
import type {
  MapRegion,
  RoadDamageMapHandle,
  RoadDamageMapViewProps,
} from './RoadDamageMapView.types';
import { buildProvinceMaskGeoJson, extractProvinceBounds } from './provinceBoundaryMask';

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const getZoomFromRegion = (region: MapRegion): number => {
  const normalizedDelta = Math.max(region.longitudeDelta, region.latitudeDelta, 0.0001);
  const zoom = Math.round(Math.log2(360 / normalizedDelta));
  return clamp(zoom, 4, 19);
};

const getMarkerPresentation = (
  report: Report,
  getMarkerTone?: RoadDamageMapViewProps['getMarkerTone'],
) => {
  const damageCode = report.type && report.type in damageTypeTheme ? report.type : null;
  const status = report.status in reportStatusTheme ? report.status : 'new';
  const damageTheme = damageCode ? damageTypeTheme[damageCode] : UNKNOWN_DAMAGE_THEME;
  const statusTheme = reportStatusTheme[status];
  const customTone = getMarkerTone?.(report) ?? null;

  return {
    damageColor: damageTheme.color,
    markerBorderColor: customTone?.borderColor ?? statusTheme.color,
    selectedBorderColor: customTone?.selectedBorderColor ?? colors.primaryDark,
  };
};

function generateMapHtml(initialRegion: MapRegion, initialZoom: number): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="dns-prefetch" href="https://cdnjs.cloudflare.com" />
  <link rel="dns-prefetch" href="https://a.basemaps.cartocdn.com" />
  <link rel="dns-prefetch" href="https://b.basemaps.cartocdn.com" />
  <link rel="dns-prefetch" href="https://c.basemaps.cartocdn.com" />
  <link rel="dns-prefetch" href="https://tile.openstreetmap.org" />
  <link rel="preconnect" href="https://cdnjs.cloudflare.com" crossorigin />
  <link rel="preconnect" href="https://a.basemaps.cartocdn.com" crossorigin />
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css" onerror="this.onerror=null;this.href='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';" />
  <script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"></script>
  <style>
    html, body, #map {
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      background-color: #eef2f5;
      overflow: hidden;
      touch-action: none;
    }
    /* Anti-blur & hardware acceleration for map tiles */
    .leaflet-tile-container {
      will-change: transform;
    }
    .leaflet-tile {
      image-rendering: -webkit-optimize-contrast;
      image-rendering: crisp-edges;
      transform: translate3d(0, 0, 0);
      -webkit-backface-visibility: hidden;
      backface-visibility: hidden;
    }
    .leaflet-tile-loaded {
      opacity: 1 !important;
      transition: opacity 0.12s ease-in !important;
    }
    .leaflet-zoom-animated {
      will-change: transform;
    }
    .leaflet-control-attribution {
      font-size: 8px !important;
      background: rgba(255, 255, 255, 0.8) !important;
      padding: 0 4px !important;
      border-top-left-radius: 4px;
    }
    .custom-marker {
      transition: transform 0.2s cubic-bezier(0.175, 0.885, 0.32, 1.275);
      will-change: transform;
    }
    .pulse-ring {
      position: absolute;
      top: -7px;
      left: -7px;
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: rgba(37, 99, 235, 0.35);
      animation: pulse 1.6s infinite ease-out;
    }
    @keyframes pulse {
      0% { transform: scale(0.6); opacity: 1; }
      100% { transform: scale(1.6); opacity: 0; }
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    function reportMapLoadError(msg) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'MAP_LOAD_ERROR',
          message: msg || 'Không thể tải thư viện bản đồ. Vui lòng kiểm tra kết nối mạng và thử lại.'
        }));
      }
    }

    function initMap() {
      if (typeof L === 'undefined') {
        reportMapLoadError();
        return;
      }

    var map;
    var reportLayerGroup = null;
    var lastReportsData = [];
    var lastSelectedId = null;
    var restrictionLayers = [];
    var boundaryLayers = [];
    var lastFittedProvinceKey = null;
    var userLocationMarker = null;
    var isUserInteracting = false;
    var isProgrammaticMove = false;
    var programmaticResetTimer = null;
    var isMapReady = false;
    var svgBoundaryRenderer = L.svg({ padding: 0.5 });
    var DETAIL_ZOOM = 16;
    var MIN_VISIBLE_ZOOM = 8;

    function beginProgrammaticMove(durationMs) {
      isProgrammaticMove = true;
      isUserInteracting = false;
      if (programmaticResetTimer) {
        clearTimeout(programmaticResetTimer);
      }
      programmaticResetTimer = setTimeout(function() {
        isProgrammaticMove = false;
        programmaticResetTimer = null;
      }, (durationMs || 0) + 300);
    }

    function escapeHtml(raw) {
      return String(raw == null ? '' : raw)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    map = L.map('map', {
      zoomControl: false,
      attributionControl: true,
      fadeAnimation: true,
      zoomAnimation: true,
      preferCanvas: true,
      inertia: true,
      inertiaDeceleration: 3000,
      wheelDebounceTime: 40
    }).setView([${initialRegion.latitude}, ${initialRegion.longitude}], ${initialZoom});

    // Primary OpenStreetMap standard tiles (free, no API key required, works with custom WebView Referer/User-Agent)
    // with automatic fallback to Esri World Street Map if OSM tiles fail.
    var usingFallbackTiles = false;
    var tileErrorCount = 0;
    var primaryTileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      maxNativeZoom: 19,
      detectRetina: false,
      updateWhenIdle: false,
      updateInterval: 80,
      keepBuffer: 8,
      attribution: '&copy; OpenStreetMap contributors'
    });

    var fallbackTileLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      maxNativeZoom: 18,
      detectRetina: false,
      updateWhenIdle: false,
      updateInterval: 80,
      keepBuffer: 8,
      attribution: 'Tiles &copy; Esri'
    });

    primaryTileLayer.on('tileerror', function() {
      tileErrorCount += 1;
      if (!usingFallbackTiles && tileErrorCount >= 4) {
        usingFallbackTiles = true;
        try { map.removeLayer(primaryTileLayer); } catch (e) {}
        fallbackTileLayer.addTo(map);
      }
    });

    primaryTileLayer.addTo(map);
    reportLayerGroup = L.layerGroup().addTo(map);

    var zoomHintEl = document.createElement('div');
    zoomHintEl.id = 'zoom-hint';
    zoomHintEl.style.cssText = 'position:fixed;bottom:118px;left:50%;transform:translateX(-50%);z-index:900;background:rgba(15,23,42,0.84);color:#ffffff;font-size:11px;font-weight:700;padding:6px 14px;border-radius:999px;pointer-events:none;white-space:nowrap;display:none;font-family:-apple-system,Roboto,sans-serif;box-shadow:0 3px 10px rgba(0,0,0,0.22);';
    zoomHintEl.textContent = 'Phóng to để xem các điểm hư hỏng';
    document.body.appendChild(zoomHintEl);

    function updateZoomHint(show) {
      zoomHintEl.style.display = show ? 'block' : 'none';
    }

    map.on('zoomend', function() {
      if (Array.isArray(lastReportsData) && lastReportsData.length > 0) {
        renderClusteredReports(lastReportsData, lastSelectedId);
      } else {
        updateZoomHint(false);
      }
    });

    map.on('dragstart', function() {
      isProgrammaticMove = false;
      isUserInteracting = true;
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'PAN_DRAG' }));
      }
    });

    map.on('zoomstart', function() {
      if (!isProgrammaticMove) {
        isUserInteracting = true;
      }
    });

    map.on('moveend', function() {
      if (programmaticResetTimer) {
        clearTimeout(programmaticResetTimer);
        programmaticResetTimer = null;
      }
      if (isProgrammaticMove) {
        isProgrammaticMove = false;
        isUserInteracting = false;
        return;
      }
      if (!isUserInteracting) return;
      isUserInteracting = false;
      var center = map.getCenter();
      var bounds = map.getBounds();
      var region = {
        latitude: center.lat,
        longitude: center.lng,
        latitudeDelta: Math.abs(bounds.getNorth() - bounds.getSouth()) || 0.01,
        longitudeDelta: Math.abs(bounds.getEast() - bounds.getWest()) || 0.01
      };
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'REGION_CHANGE', region: region }));
      }
    });

    function createMarkerIcon(damageColor, borderColor, isSelected) {
      var size = isSelected ? 28 : 20;
      var innerSize = isSelected ? 12 : 9;
      var borderWidth = isSelected ? 3 : 2.5;
      var ringShadow = isSelected
        ? '0 0 0 6px rgba(37,99,235,0.22), 0 4px 12px rgba(15,23,42,0.34)'
        : '0 3px 10px rgba(15,23,42,0.28)';
      var html = '<div class="custom-marker" style="width:' + size + 'px;height:' + size + 'px;border-radius:50%;background:#ffffff;border:' + borderWidth + 'px solid ' + borderColor + ';box-shadow:' + ringShadow + ';display:flex;align-items:center;justify-content:center;box-sizing:border-box;">' +
        '<div style="width:' + innerSize + 'px;height:' + innerSize + 'px;border-radius:50%;background:' + damageColor + ';"></div>' +
        '</div>';
      return L.divIcon({
        className: 'report-div-icon',
        html: html,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
      });
    }

    function hexToRgba(hex, alpha) {
      var cleaned = String(hex || '#2563EB').replace('#', '').trim();
      if (cleaned.length === 3) {
        cleaned = cleaned[0] + cleaned[0] + cleaned[1] + cleaned[1] + cleaned[2] + cleaned[2];
      }
      if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
        return 'rgba(37, 99, 235, ' + alpha + ')';
      }
      var r = parseInt(cleaned.slice(0, 2), 16);
      var g = parseInt(cleaned.slice(2, 4), 16);
      var b = parseInt(cleaned.slice(4, 6), 16);
      return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
    }

    function createClusterIcon(count, primaryColor, hasSelected) {
      var outerSize = count >= 100 ? 44 : (count >= 25 ? 40 : (count >= 10 ? 36 : 30));
      var innerSize = count >= 100 ? 34 : (count >= 25 ? 30 : (count >= 10 ? 26 : 22));
      var label = count > 999 ? '999+' : String(count);
      var fontSize = label.length >= 4 ? 9.5 : (label.length === 3 ? 10 : (count >= 10 ? 11 : 10.5));
      var haloBg = hexToRgba(primaryColor, hasSelected ? 0.34 : 0.24);
      var haloBorder = hasSelected ? '2px solid #1D4ED8' : '1.5px solid ' + hexToRgba(primaryColor, 0.38);
      var html = '<div class="custom-marker" style="width:' + outerSize + 'px;height:' + outerSize + 'px;border-radius:50%;background:' + haloBg + ';border:' + haloBorder + ';display:flex;align-items:center;justify-content:center;box-sizing:border-box;">' +
        '<div style="width:' + innerSize + 'px;height:' + innerSize + 'px;border-radius:50%;background:' + primaryColor + ';border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.28);display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:900;font-size:' + fontSize + 'px;line-height:1;font-family:-apple-system,Roboto,sans-serif;box-sizing:border-box;">' +
        label +
        '</div></div>';
      return L.divIcon({
        className: 'report-cluster-icon',
        html: html,
        iconSize: [outerSize, outerSize],
        iconAnchor: [outerSize / 2, outerSize / 2]
      });
    }

    function projectToPixel(lat, lng, zoom) {
      var sinY = Math.sin((lat * Math.PI) / 180);
      var clamped = Math.min(Math.max(sinY, -0.9999), 0.9999);
      var scale = 256 * Math.pow(2, zoom);
      return {
        x: ((lng + 180) / 360) * scale,
        y: (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * scale
      };
    }

    function getMobileClusterThreshold(zoom) {
      if (zoom <= 10) return 52;
      if (zoom <= 13) return 46;
      return 38;
    }

    function getDominantColor(items) {
      var counts = {};
      var bestColor = '#D97706';
      var bestCount = -1;
      for (var i = 0; i < items.length; i++) {
        var c = items[i].markerBorderColor || '#D97706';
        counts[c] = (counts[c] || 0) + 1;
        if (counts[c] > bestCount) {
          bestCount = counts[c];
          bestColor = c;
        }
      }
      return bestColor;
    }

    function renderSpiderfiedPoints(validReports, selectedId) {
      var buckets = {};
      var bucketOrder = [];
      for (var i = 0; i < validReports.length; i++) {
        var r = validReports[i];
        var key = Math.round(r.lat / 0.00005) + ':' + Math.round(r.lng / 0.00005);
        if (!buckets[key]) {
          buckets[key] = [];
          bucketOrder.push(key);
        }
        buckets[key].push(r);
      }

      for (var b = 0; b < bucketOrder.length; b++) {
        var group = buckets[bucketOrder[b]];
        if (group.length === 1) {
          var single = group[0];
          var isSel = (single.id === selectedId);
          var singleIcon = createMarkerIcon(single.damageColor, isSel ? single.selectedBorderColor : single.markerBorderColor, isSel);
          var singleMarker = L.marker([single.lat, single.lng], { icon: singleIcon, zIndexOffset: isSel ? 1000 : 10 });
          (function(reportId) {
            singleMarker.on('click', function() {
              if (window.ReactNativeWebView) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SELECT_REPORT', id: reportId }));
              }
            });
          })(single.id);
          reportLayerGroup.addLayer(singleMarker);
          continue;
        }

        var originLat = 0;
        var originLng = 0;
        for (var g = 0; g < group.length; g++) {
          originLat += group[g].lat;
          originLng += group[g].lng;
        }
        originLat /= group.length;
        originLng /= group.length;
        var lngScale = Math.max(0.35, Math.cos((originLat * Math.PI) / 180));

        reportLayerGroup.addLayer(
          L.circleMarker([originLat, originLng], {
            radius: 3,
            color: '#334155',
            weight: 1,
            fillColor: '#FFFFFF',
            fillOpacity: 0.95,
            interactive: false
          })
        );

        for (var idx = 0; idx < group.length; idx++) {
          var item = group[idx];
          var ring = 0;
          var posInRing = idx;
          var cap = Math.min(group.length, 6);
          while (posInRing >= cap) {
            posInRing -= cap;
            ring += 1;
            cap = 6 + ring * 4;
          }
          var radiusDeg = 0.00006 * (ring + 1);
          var angleOffset = ring % 2 === 1 ? Math.PI / cap : 0;
          var angle = (posInRing * 2 * Math.PI) / cap + angleOffset;
          var lat = originLat + Math.sin(angle) * radiusDeg;
          var lng = originLng + (Math.cos(angle) * radiusDeg) / lngScale;

          reportLayerGroup.addLayer(
            L.polyline([[originLat, originLng], [lat, lng]], {
              color: '#64748B',
              weight: 1.5,
              opacity: 0.72,
              dashArray: '3 3',
              interactive: false
            })
          );

          var itemSel = (item.id === selectedId);
          var itemIcon = createMarkerIcon(item.damageColor, itemSel ? item.selectedBorderColor : item.markerBorderColor, itemSel);
          var itemMarker = L.marker([lat, lng], { icon: itemIcon, zIndexOffset: itemSel ? 1000 : 20 });
          (function(reportId) {
            itemMarker.on('click', function() {
              if (window.ReactNativeWebView) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SELECT_REPORT', id: reportId }));
              }
            });
          })(item.id);
          reportLayerGroup.addLayer(itemMarker);
        }
      }
    }

    function renderClusteredReports(reportsData, selectedId) {
      if (!reportLayerGroup) return;
      reportLayerGroup.clearLayers();
      if (!Array.isArray(reportsData) || reportsData.length === 0) {
        updateZoomHint(false);
        return;
      }

      var validReports = [];
      for (var i = 0; i < reportsData.length; i++) {
        var r = reportsData[i];
        if (r && isFinite(r.lat) && isFinite(r.lng)) {
          validReports.push(r);
        }
      }
      if (validReports.length === 0) {
        updateZoomHint(false);
        return;
      }

      var zoom = map.getZoom();
      if (zoom < MIN_VISIBLE_ZOOM) {
        updateZoomHint(true);
        return;
      }
      updateZoomHint(false);

      if (zoom >= DETAIL_ZOOM) {
        renderSpiderfiedPoints(validReports, selectedId);
        return;
      }

      var thresholdPx = getMobileClusterThreshold(zoom);
      var clusters = [];

      for (var p = 0; p < validReports.length; p++) {
        var pt = validReports[p];
        var ptPx = projectToPixel(pt.lat, pt.lng, zoom);
        var bestIdx = -1;
        var bestDist = Infinity;

        for (var c = 0; c < clusters.length; c++) {
          var existing = clusters[c];
          var dx = ptPx.x - existing.px.x;
          var dy = ptPx.y - existing.px.y;
          var dist = Math.sqrt(dx * dx + dy * dy);
          if (dist <= thresholdPx && dist < bestDist) {
            bestDist = dist;
            bestIdx = c;
          }
        }

        if (bestIdx >= 0) {
          var target = clusters[bestIdx];
          var n = target.items.length;
          target.lat = (target.lat * n + pt.lat) / (n + 1);
          target.lng = (target.lng * n + pt.lng) / (n + 1);
          target.px = projectToPixel(target.lat, target.lng, zoom);
          target.items.push(pt);
        } else {
          clusters.push({
            lat: pt.lat,
            lng: pt.lng,
            px: ptPx,
            items: [pt]
          });
        }
      }

      // Pass 2: hợp nhất cụm gần nhau tránh chồng đè bong bóng
      for (var pass = 0; pass < 2; pass++) {
        var merged = false;
        var nextClusters = [];
        var consumed = {};
        for (var a = 0; a < clusters.length; a++) {
          if (consumed[a]) continue;
          var cur = clusters[a];
          for (var b = a + 1; b < clusters.length; b++) {
            if (consumed[b]) continue;
            var cand = clusters[b];
            var mdx = cur.px.x - cand.px.x;
            var mdy = cur.px.y - cand.px.y;
            var mdist = Math.sqrt(mdx * mdx + mdy * mdy);
            var pairLimit = cur.items.length > 1 && cand.items.length > 1 ? thresholdPx * 1.12 : thresholdPx;
            if (mdist <= pairLimit) {
              consumed[b] = true;
              merged = true;
              var totalN = cur.items.length + cand.items.length;
              cur.lat = (cur.lat * cur.items.length + cand.lat * cand.items.length) / totalN;
              cur.lng = (cur.lng * cur.items.length + cand.lng * cand.items.length) / totalN;
              cur.px = projectToPixel(cur.lat, cur.lng, zoom);
              cur.items = cur.items.concat(cand.items);
            }
          }
          nextClusters.push(cur);
        }
        clusters = nextClusters;
        if (!merged) break;
      }

      for (var k = 0; k < clusters.length; k++) {
        var cl = clusters[k];
        if (cl.items.length === 1) {
          var one = cl.items[0];
          var isSelected = (one.id === selectedId);
          var icon = createMarkerIcon(one.damageColor, isSelected ? one.selectedBorderColor : one.markerBorderColor, isSelected);
          var m = L.marker([one.lat, one.lng], { icon: icon, zIndexOffset: isSelected ? 1000 : 10 });
          (function(reportId) {
            m.on('click', function() {
              if (window.ReactNativeWebView) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SELECT_REPORT', id: reportId }));
              }
            });
          })(one.id);
          reportLayerGroup.addLayer(m);
        } else {
          var hasSel = false;
          var minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
          for (var mIdx = 0; mIdx < cl.items.length; mIdx++) {
            var member = cl.items[mIdx];
            if (member.id === selectedId) hasSel = true;
            if (member.lat < minLat) minLat = member.lat;
            if (member.lat > maxLat) maxLat = member.lat;
            if (member.lng < minLng) minLng = member.lng;
            if (member.lng > maxLng) maxLng = member.lng;
          }
          var clusterIcon = createClusterIcon(cl.items.length, getDominantColor(cl.items), hasSel);
          var clusterMarker = L.marker([cl.lat, cl.lng], { icon: clusterIcon, zIndexOffset: hasSel ? 900 : 200 });
          (function(cLat, cLng, bMinLat, bMaxLat, bMinLng, bMaxLng) {
            clusterMarker.on('click', function() {
              if (programmaticResetTimer) {
                clearTimeout(programmaticResetTimer);
                programmaticResetTimer = null;
              }
              isProgrammaticMove = false;
              isUserInteracting = true;
              if (bMaxLat - bMinLat > 0.00025 || bMaxLng - bMinLng > 0.00025) {
                map.fitBounds([[bMinLat, bMinLng], [bMaxLat, bMaxLng]], {
                  padding: [56, 56],
                  animate: true,
                  maxZoom: Math.max(map.getZoom() + 2, 17)
                });
              } else {
                map.flyTo([cLat, cLng], Math.min(Math.max(map.getZoom() + 3, DETAIL_ZOOM), 17), { duration: 0.45 });
              }
            });
          })(cl.lat, cl.lng, minLat, maxLat, minLng, maxLng);
          reportLayerGroup.addLayer(clusterMarker);
        }
      }
    }

    window.renderReports = function(reportsData, selectedId) {
      lastReportsData = Array.isArray(reportsData) ? reportsData : [];
      lastSelectedId = selectedId;
      renderClusteredReports(lastReportsData, lastSelectedId);
    };

    window.renderRestrictions = function(restrictionsData) {
      for (var i = 0; i < restrictionLayers.length; i++) {
        map.removeLayer(restrictionLayers[i]);
      }
      restrictionLayers = [];
      if (!Array.isArray(restrictionsData)) return;
      for (var j = 0; j < restrictionsData.length; j++) {
        var item = restrictionsData[j];
        if (!Array.isArray(item.latLngs) || item.latLngs.length < 2) continue;
        var strokeColor = item.severity === 'danger' ? '#DC2626' : '#EA580C';
        var halo = L.polyline(item.latLngs, {
          color: '#FFFFFF',
          weight: 9,
          opacity: 0.75,
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(map);
        var line = L.polyline(item.latLngs, {
          color: strokeColor,
          weight: 5,
          opacity: 0.92,
          dashArray: '8 6',
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(map);
        var label = '<b>Khu vực hạn chế: ' + escapeHtml(item.road_name || '') + '</b>' +
          (item.reason ? '<br/>' + escapeHtml(item.reason) : '') +
          '<br/><span style="color:#DC2626;font-weight:600;">Không thể gửi báo cáo tại tuyến đường này</span>';
        line.bindPopup(label);
        restrictionLayers.push(halo, line);
      }
    };

    window.updateUserLocation = function(userLoc) {
      if (!userLoc) {
        if (userLocationMarker) {
          map.removeLayer(userLocationMarker);
          userLocationMarker = null;
        }
        return;
      }
      var icon = L.divIcon({
        className: 'user-loc-icon',
        html: '<div style="position:relative;width:18px;height:18px;"><div class="pulse-ring"></div><div style="width:16px;height:16px;border-radius:50%;background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 0 4px rgba(0,0,0,0.4);"></div></div>',
        iconSize: [18, 18],
        iconAnchor: [9, 9]
      });
      if (userLocationMarker) {
        userLocationMarker.setLatLng([userLoc.latitude, userLoc.longitude]);
      } else {
        userLocationMarker = L.marker([userLoc.latitude, userLoc.longitude], { icon: icon, zIndexOffset: 500 }).addTo(map);
      }
    };

    window.renderProvinceBoundary = function(payload) {
      for (var i = 0; i < boundaryLayers.length; i++) {
        map.removeLayer(boundaryLayers[i]);
      }
      boundaryLayers = [];

      if (!payload || !payload.boundary) {
        map.setMaxBounds(null);
        map.setMinZoom(4);
        lastFittedProvinceKey = null;
        return;
      }

      if (payload.mask) {
        var maskLayer = L.geoJSON(payload.mask, {
          renderer: svgBoundaryRenderer,
          stroke: false,
          fillColor: '#0F172A',
          fillOpacity: 0.22,
          fillRule: 'evenodd',
          interactive: false
        }).addTo(map);
        boundaryLayers.push(maskLayer);
      }

      var haloLayer = L.geoJSON(payload.boundary, {
        renderer: svgBoundaryRenderer,
        color: '#3B82F6',
        weight: 8,
        opacity: 0.22,
        fill: false,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(map);

      var casingLayer = L.geoJSON(payload.boundary, {
        renderer: svgBoundaryRenderer,
        color: '#FFFFFF',
        weight: 4.5,
        opacity: 0.9,
        fill: false,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(map);

      var primaryLayer = L.geoJSON(payload.boundary, {
        renderer: svgBoundaryRenderer,
        color: '#1D4ED8',
        weight: 2.5,
        opacity: 0.96,
        dashArray: '10, 6',
        fill: false,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(map);

      boundaryLayers.push(haloLayer, casingLayer, primaryLayer);

      if (Array.isArray(payload.bbox) && payload.bbox.length >= 4) {
        var b = L.latLngBounds([payload.bbox[1], payload.bbox[0]], [payload.bbox[3], payload.bbox[2]]);
        if (payload.lockBounds) {
          var lockedBounds = b.pad(0.08);
          map.setMaxBounds(lockedBounds);
          map.options.maxBoundsViscosity = 0.9;
          var fitZoom = map.getBoundsZoom(lockedBounds, false);
          if (fitZoom && isFinite(fitZoom)) {
            map.setMinZoom(Math.max(4, fitZoom - 1));
          }
        } else {
          map.setMaxBounds(null);
          map.setMinZoom(4);
        }

        var provinceKey = String((payload.boundary && payload.boundary.province) || '') + ':' + payload.bbox.join(',');
        if (lastFittedProvinceKey !== provinceKey) {
          lastFittedProvinceKey = provinceKey;
          beginProgrammaticMove(0);
          map.fitBounds(b.pad(0.05), { animate: false });
        }
      }
    };

    window.flyToRegion = function(lat, lng, zoom, duration) {
      var dur = duration || 650;
      beginProgrammaticMove(dur);
      map.flyTo([lat, lng], zoom, { duration: dur / 1000 });
    };

    window.addEventListener('resize', function() {
      try { map.invalidateSize(false); } catch (e) {}
    });

    setTimeout(function() {
      try { map.invalidateSize(false); } catch (e) {}
      isMapReady = true;
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'MAP_READY' }));
      }
    }, 100);
    }

    if (typeof L !== 'undefined') {
      initMap();
    } else {
      var fallbackScript = document.createElement('script');
      fallbackScript.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      fallbackScript.onload = initMap;
      fallbackScript.onerror = function() {
        reportMapLoadError('Không thể tải thư viện bản đồ. Vui lòng kiểm tra kết nối mạng và thử lại.');
      };
      document.head.appendChild(fallbackScript);
    }
  </script>
</body>
</html>`;
}

const RoadDamageMapView = forwardRef<RoadDamageMapHandle, RoadDamageMapViewProps>(
  (
    {
      reports,
      restrictions = [],
      provinceBoundary = null,
      lockToProvinceBoundary = false,
      region,
      selectedReportId,
      showsUserLocation,
      userLocation,
      onRegionChangeComplete,
      onSelectReport,
      onMapPanDrag,
      getMarkerTone,
    },
    ref,
  ) => {
    const webViewRef = useRef<WebView | null>(null);
    const pendingRegionRef = useRef<{ region: MapRegion; duration: number } | null>(null);
    const isMapReadyRef = useRef(false);
    const [isMapReady, setIsMapReady] = useState(false);
    const [mapLoadError, setMapLoadError] = useState<string | null>(null);
    const [webViewKey, setWebViewKey] = useState(0);

    const handleRetryMap = () => {
      setMapLoadError(null);
      isMapReadyRef.current = false;
      setIsMapReady(false);
      setWebViewKey((prev) => prev + 1);
    };

    const initialZoom = useMemo(() => getZoomFromRegion(region), []);
    const htmlSource = useMemo(
      () => ({
        html: generateMapHtml(region, initialZoom),
        baseUrl: 'https://admin.tuannguyenkiet0612.dpdns.org/',
      }),
      [], // only compute once so WebView does not reload on region changes
    );

    const serializedReports = useMemo(() => {
      return reports
        .filter(
          (r) =>
            r &&
            Number.isFinite(r.gps?.latitude) &&
            Number.isFinite(r.gps?.longitude) &&
            !(r.gps.latitude === 0 && r.gps.longitude === 0),
        )
        .map((r) => {
          const presentation = getMarkerPresentation(r, getMarkerTone);
          return {
            id: r.id,
            lat: r.gps.latitude,
            lng: r.gps.longitude,
            damageColor: presentation.damageColor,
            markerBorderColor: presentation.markerBorderColor,
            selectedBorderColor: presentation.selectedBorderColor,
          };
        });
    }, [reports, getMarkerTone]);

    useImperativeHandle(ref, () => ({
      animateToRegion: (nextRegion: MapRegion, duration = 650) => {
        if (
          !nextRegion ||
          !Number.isFinite(nextRegion.latitude) ||
          !Number.isFinite(nextRegion.longitude)
        ) {
          return;
        }
        if (!isMapReadyRef.current) {
          pendingRegionRef.current = { region: nextRegion, duration };
          return;
        }
        const zoom = getZoomFromRegion(nextRegion);
        webViewRef.current?.injectJavaScript(
          `if (window.flyToRegion) { window.flyToRegion(${nextRegion.latitude}, ${nextRegion.longitude}, ${zoom}, ${duration}); } true;`,
        );
      },
    }));

    // Synchronize reports and selectedReportId to the Leaflet map
    useEffect(() => {
      isMapReadyRef.current = isMapReady;
      if (!isMapReady) return;
      const payload = JSON.stringify(serializedReports);
      const selId = JSON.stringify(selectedReportId ?? null);
      webViewRef.current?.injectJavaScript(
        `if (window.renderReports) { window.renderReports(${payload}, ${selId}); } true;`,
      );
    }, [isMapReady, serializedReports, selectedReportId]);

    const serializedRestrictions = useMemo(
      () =>
        (Array.isArray(restrictions) ? restrictions : [])
          .filter((item) => item && Array.isArray(item.coordinates) && item.coordinates.length >= 2)
          .map((item) => ({
            id: item.id,
            road_name: item.road_name,
            severity: item.severity ?? 'danger',
            reason: item.reason ?? '',
            latLngs: item.coordinates
              .filter(
                (pair) =>
                  Array.isArray(pair) &&
                  pair.length >= 2 &&
                  Number.isFinite(Number(pair[0])) &&
                  Number.isFinite(Number(pair[1])),
              )
              .map(([lng, lat]) => [Number(lat), Number(lng)] as [number, number]),
          }))
          .filter((item) => item.latLngs.length >= 2),
      [restrictions],
    );

    useEffect(() => {
      if (!isMapReady) return;
      const payload = JSON.stringify(serializedRestrictions);
      webViewRef.current?.injectJavaScript(
        `if (window.renderRestrictions) { window.renderRestrictions(${payload}); } true;`,
      );
    }, [isMapReady, serializedRestrictions]);

    const provinceBoundaryPayload = useMemo(() => {
      if (!provinceBoundary || !Array.isArray(provinceBoundary.features) || provinceBoundary.features.length === 0) {
        return null;
      }
      return {
        boundary: provinceBoundary,
        mask: buildProvinceMaskGeoJson(provinceBoundary),
        bbox: extractProvinceBounds(provinceBoundary),
        lockBounds: Boolean(lockToProvinceBoundary),
      };
    }, [provinceBoundary, lockToProvinceBoundary]);

    useEffect(() => {
      if (!isMapReady) return;
      const payload = JSON.stringify(provinceBoundaryPayload);
      webViewRef.current?.injectJavaScript(
        `if (window.renderProvinceBoundary) { window.renderProvinceBoundary(${payload}); } true;`,
      );
    }, [isMapReady, provinceBoundaryPayload]);

    // Flush any animateToRegion call queued before the WebView finished initializing
    // Runs AFTER renderProvinceBoundary so an explicit task-bounds focus is not overwritten by province fitBounds
    useEffect(() => {
      if (!isMapReady || !pendingRegionRef.current) return;
      const { region: pendingRegion, duration } = pendingRegionRef.current;
      pendingRegionRef.current = null;
      const zoom = getZoomFromRegion(pendingRegion);
      const timer = setTimeout(() => {
        webViewRef.current?.injectJavaScript(
          `if (window.flyToRegion) { window.flyToRegion(${pendingRegion.latitude}, ${pendingRegion.longitude}, ${zoom}, ${duration}); } true;`,
        );
      }, 60);
      return () => clearTimeout(timer);
    }, [isMapReady, provinceBoundaryPayload]);

    // Synchronize user location marker to the Leaflet map
    useEffect(() => {
      if (!isMapReady) return;
      const userLoc = showsUserLocation && userLocation ? userLocation : null;
      const payload = JSON.stringify(userLoc);
      webViewRef.current?.injectJavaScript(
        `if (window.updateUserLocation) { window.updateUserLocation(${payload}); } true;`,
      );
    }, [isMapReady, showsUserLocation, userLocation]);

    const handleMessage = (event: WebViewMessageEvent) => {
      try {
        const data = JSON.parse(event.nativeEvent.data);
        if (data.type === 'MAP_READY') {
          setMapLoadError(null);
          setIsMapReady(true);
        } else if (data.type === 'MAP_LOAD_ERROR') {
          setIsMapReady(false);
          setMapLoadError(
            typeof data.message === 'string' && data.message.trim()
              ? data.message
              : 'Không thể tải bản đồ. Vui lòng kiểm tra kết nối mạng.',
          );
        } else if (data.type === 'SELECT_REPORT') {
          const found = reports.find((item) => item.id === data.id);
          if (found) {
            onSelectReport(found);
          }
        } else if (data.type === 'REGION_CHANGE') {
          onRegionChangeComplete(data.region);
        } else if (data.type === 'PAN_DRAG') {
          onMapPanDrag?.();
        }
      } catch {
        // ignore parse error
      }
    };

    return (
      <View style={styles.container}>
        <WebView
          key={webViewKey}
          ref={webViewRef}
          source={htmlSource}
          style={styles.webView}
          userAgent="RoadDamageGIS/1.0 (Android; +https://admin.tuannguyenkiet0612.dpdns.org)"
          originWhitelist={['*']}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          cacheEnabled={true}
          cacheMode="LOAD_DEFAULT"
          androidLayerType="hardware"
          renderToHardwareTextureAndroid={true}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          onMessage={handleMessage}
          onError={(syntheticEvent) => {
            const url = syntheticEvent?.nativeEvent?.url ?? '';
            if (isMapReadyRef.current || /tile|basemaps|favicon/i.test(url)) {
              return;
            }
            isMapReadyRef.current = false;
            setIsMapReady(false);
            setMapLoadError('Không thể tải bản đồ. Vui lòng kiểm tra kết nối mạng và thử lại.');
          }}
          onHttpError={(syntheticEvent) => {
            const url = syntheticEvent?.nativeEvent?.url ?? '';
            // Ignore subresource HTTP errors (single tile 404/429, favicon.ico, etc.) so map stays usable
            if (isMapReadyRef.current || !url || /tile|basemaps|openstreetmap|arcgisonline|favicon/i.test(url)) {
              return;
            }
            isMapReadyRef.current = false;
            setIsMapReady(false);
            setMapLoadError('Dịch vụ bản đồ tạm thời phản hồi lỗi. Vui lòng thử tải lại.');
          }}
          onRenderProcessGone={() => {
            isMapReadyRef.current = false;
            setIsMapReady(false);
            setMapLoadError('Tiến trình hiển thị bản đồ bị gián đoạn. Bấm thử lại để khôi phục.');
          }}
        />
        {mapLoadError ? (
          <View style={styles.errorOverlay}>
            <View style={styles.errorCard}>
              <Text style={styles.errorTitle}>Không tải được bản đồ</Text>
              <Text style={styles.errorMessage}>{mapLoadError}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={handleRetryMap}
                style={({ pressed }) => [styles.retryButton, pressed && styles.retryButtonPressed]}
              >
                <Text style={styles.retryButtonText}>Thử tải lại bản đồ</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    );
  },
);

export default RoadDamageMapView;

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#F8FAFC',
  },
  webView: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#F8FAFC',
  },
  errorOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    zIndex: 20,
  },
  errorCard: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
  },
  errorMessage: {
    fontSize: 13,
    lineHeight: 19,
    color: '#475569',
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 6,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.primary,
  },
  retryButtonPressed: {
    opacity: 0.85,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
