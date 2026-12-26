(() => {
  'use strict';

  const STORAGE_KEY = 'mapify_track_v1';

  // --- Map Tile Layers ---
  const TILE_LAYERS = {
    dark: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      className: 'dark-map-tiles',
    }),
    street: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }),
    topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenTopoMap (CC-BY-SA)',
      maxZoom: 17,
    }),
    satellite: L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 19,
      }
    ),
  };

  // --- State ---
  let map;
  let currentLayer = TILE_LAYERS.dark;
  let trackPolyline;
  let currentMarker = null;
  let accuracyCircle = null;
  let waypointMarkers = [];
  let targetMarker = null;
  let routePolyline = null;
  let pickMode = false;
  let targetCoords = null;
  let arrivalAlerted = false;

  let watchId = null;
  let isTracking = false;
  let autoFollow = true;
  let wakeLock = null;

  let trackPoints = []; // { lat, lng, alt, speed, accuracy, time }
  let waypoints = [];   // { lat, lng, time, label }
  let totalDistanceKm = 0;
  let elapsedSeconds = 0;
  let timerInterval = null;
  let lastPosition = null;

  // --- DOM Elements ---
  const gpsStatusDot = document.getElementById('gpsStatusDot');
  const gpsStatusText = document.getElementById('gpsStatusText');
  const coordsText = document.getElementById('coordsText');
  const accuracyText = document.getElementById('accuracyText');
  const statDistance = document.getElementById('statDistance');
  const statDuration = document.getElementById('statDuration');
  const statSpeed = document.getElementById('statSpeed');
  const statAltitude = document.getElementById('statAltitude');
  const statPace = document.getElementById('statPace');
  const statPoints = document.getElementById('statPoints');

  const btnStartPause = document.getElementById('btnStartPause');
  const btnStartPauseText = document.getElementById('btnStartPauseText');
  const btnDropPin = document.getElementById('btnDropPin');
  const btnExport = document.getElementById('btnExport');
  const btnClear = document.getElementById('btnClear');
  const btnFollow = document.getElementById('btnFollow');
  const btnLayers = document.getElementById('btnLayers');
  const layerMenu = document.getElementById('layerMenu');
  const btnShare = document.getElementById('btnShare');
  const shareModal = document.getElementById('shareModal');
  const btnCloseModal = document.getElementById('btnCloseModal');
  const shareCoords = document.getElementById('shareCoords');
  const btnCopyCoords = document.getElementById('btnCopyCoords');
  const btnExportGeoJSON = document.getElementById('btnExportGeoJSON');
  const copyFeedback = document.getElementById('copyFeedback');

  const btnTarget = document.getElementById('btnTarget');
  const targetPanel = document.getElementById('targetPanel');
  const targetInput = document.getElementById('targetInput');
  const btnSearchTarget = document.getElementById('btnSearchTarget');
  const btnPickOnMap = document.getElementById('btnPickOnMap');
  const searchResults = document.getElementById('searchResults');
  const commuteCard = document.getElementById('commuteCard');
  const commuteModeBadge = document.getElementById('commuteModeBadge');
  const commuteTitle = document.getElementById('commuteTitle');
  const commuteMeta = document.getElementById('commuteMeta');
  const commuteAdvice = document.getElementById('commuteAdvice');
  const btnClearTarget = document.getElementById('btnClearTarget');
  const btnToggleCommute = document.getElementById('btnToggleCommute');

  // --- Initialize Map ---
  function initMap() {
    map = L.map('map', {
      center: [0, 0],
      zoom: 2,
      zoomControl: false,
    });

    currentLayer.addTo(map);

    trackPolyline = L.polyline([], {
      color: '#fc4c02',
      weight: 5,
      opacity: 0.92,
      lineJoin: 'round',
      lineCap: 'round',
    }).addTo(map);

    // Disable auto-follow if user manually drags the map
    map.on('dragstart', () => {
      autoFollow = false;
      btnFollow.classList.remove('active');
    });

    map.on('click', (e) => {
      if (!pickMode) return;
      pickMode = false;
      btnPickOnMap.textContent = 'Pin';
      setTargetLocation(e.latlng.lat, e.latlng.lng, 'Pinned Destination');
    });

    loadSavedSession();
    startPassiveGPSWatch();
  }

  // --- Passive GPS Watch (shows live location even before recording) ---
  function startPassiveGPSWatch() {
    if (!('geolocation' in navigator)) {
      setGPSStatus('error', 'Geolocation not supported');
      return;
    }

    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
    }

    watchId = navigator.geolocation.watchPosition(
      onPositionUpdate,
      onPositionError,
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 10000,
      }
    );
  }

  function onPositionUpdate(pos) {
    const { latitude, longitude, accuracy, altitude, speed, heading } = pos.coords;
    const timestamp = pos.timestamp || Date.now();

    lastPosition = {
      lat: latitude,
      lng: longitude,
      alt: altitude,
      speed: speed,
      accuracy: accuracy,
      time: timestamp,
    };

    setGPSStatus('locked', 'GPS Locked');
    coordsText.textContent = `Lat: ${latitude.toFixed(6)}, Lng: ${longitude.toFixed(6)}`;
    accuracyText.textContent = `± ${Math.round(accuracy)} m`;

    updateLiveMarker(latitude, longitude, accuracy);
    if (typeof heading === 'number' && !Number.isNaN(heading)) {
      updateMarkerHeading(heading);
    }

    if (autoFollow) {
      const targetZoom = map.getZoom() < 15 ? 17 : map.getZoom();
      map.setView([latitude, longitude], targetZoom, { animate: true });
    }

    // Update live speed & altitude even when paused
    const speedKmh = speed !== null && speed >= 0 ? speed * 3.6 : 0;
    statSpeed.innerHTML = `${speedKmh.toFixed(1)} <small>km/h</small>`;
    statAltitude.innerHTML =
      altitude !== null ? `${Math.round(altitude)} <small>m</small>` : `-- <small>m</small>`;

    if (isTracking) {
      recordPoint(lastPosition);
    }

    // Arrival Alert (within 300m of target)
    if (targetCoords && !arrivalAlerted) {
      const distToTarget = haversineKm(latitude, longitude, targetCoords.lat, targetCoords.lng);
      if (distToTarget <= 0.3) {
        arrivalAlerted = true;
        triggerArrivalAlert(targetCoords.label);
      }
    }
  }

  function onPositionError(err) {
    const messages = {
      1: 'Tap to Allow GPS',
      2: 'Turn On GPS (Tap)',
      3: 'GPS timeout — Tap to retry',
    };
    setGPSStatus('error', messages[err.code] || 'Tap to Enable GPS');
  }

  // Allow tapping the GPS status badge to re-request mobile GPS & iOS compass
  gpsStatusText.style.cursor = 'pointer';
  gpsStatusText.addEventListener('click', () => {
    requestMobileSensors();
    startPassiveGPSWatch();
  });

  function requestMobileSensors() {
    if (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    ) {
      DeviceOrientationEvent.requestPermission().catch(() => {});
    }
  }

  function setGPSStatus(state, text) {
    gpsStatusDot.className = 'brand-dot';
    if (state === 'locked') gpsStatusDot.classList.add('locked');
    if (state === 'error') gpsStatusDot.classList.add('error');
    gpsStatusText.textContent = text;
  }

  let currentHeading = 0;

  function updateLiveMarker(lat, lng, accuracy) {
    if (!currentMarker) {
      const pulseIcon = L.divIcon({
        className: 'gps-marker-icon',
        html: `<div class="gps-arrow-wrap" id="gpsHeadingCone" style="transform: rotate(${currentHeading}deg);">
          <svg viewBox="0 0 40 40" width="36" height="36" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M20 4C21.1 4 22.1 4.6 22.6 5.6L33.2 28.4C34.1 30.3 32.3 32.3 30.3 31.5L20 27.2L9.7 31.5C7.7 32.3 5.9 30.3 6.8 28.4L17.4 5.6C17.9 4.6 18.9 4 20 4Z" fill="#fc4c02" stroke="#ffffff" stroke-width="2.8" stroke-linejoin="round"/>
          </svg>
        </div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });
      currentMarker = L.marker([lat, lng], { icon: pulseIcon, zIndexOffset: 1000 }).addTo(map);
      accuracyCircle = L.circle([lat, lng], {
        radius: accuracy,
        color: '#fc4c02',
        fillColor: '#fc4c02',
        fillOpacity: 0.12,
        weight: 1,
      }).addTo(map);
    } else {
      currentMarker.setLatLng([lat, lng]);
      accuracyCircle.setLatLng([lat, lng]);
      accuracyCircle.setRadius(accuracy);
    }
  }

  function updateMarkerHeading(deg) {
    currentHeading = deg;
    const cone = document.getElementById('gpsHeadingCone');
    if (cone) {
      cone.style.transform = `rotate(${deg}deg)`;
    }
  }

  // Listen to device compass so the facing cone rotates live even when standing still
  function handleOrientation(e) {
    let heading = null;
    if (typeof e.webkitCompassHeading === 'number') {
      heading = e.webkitCompassHeading;
    } else if (e.absolute && typeof e.alpha === 'number') {
      heading = (360 - e.alpha) % 360;
    } else if (typeof e.alpha === 'number') {
      heading = (360 - e.alpha) % 360;
    }
    if (heading !== null && !Number.isNaN(heading)) {
      updateMarkerHeading(heading);
    }
  }
  window.addEventListener('deviceorientationabsolute', handleOrientation, true);
  window.addEventListener('deviceorientation', handleOrientation, true);

  // --- Recording Logic ---
  function recordPoint(pt) {
    // Filter out extreme GPS jumps (> 100m accuracy) if we already have points
    if (trackPoints.length > 0 && pt.accuracy > 100) {
      return;
    }

    if (trackPoints.length > 0) {
      const prev = trackPoints[trackPoints.length - 1];
      const distKm = haversineKm(prev.lat, prev.lng, pt.lat, pt.lng);

      // Ignore micro-jitter (< 2 meters)
      if (distKm < 0.002) {
        return;
      }
      totalDistanceKm += distKm;
    }

    trackPoints.push(pt);
    trackPolyline.addLatLng([pt.lat, pt.lng]);
    updateTelemetryUI();
    saveSession();
  }

  function updateTelemetryUI() {
    statDistance.innerHTML = `${totalDistanceKm.toFixed(2)} <small>km</small>`;
    statPoints.textContent = trackPoints.length;

    if (totalDistanceKm > 0.01 && elapsedSeconds > 0) {
      const paceMinPerKm = elapsedSeconds / 60 / totalDistanceKm;
      const mins = Math.floor(paceMinPerKm);
      const secs = Math.floor((paceMinPerKm - mins) * 60);
      statPace.innerHTML = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')} <small>/km</small>`;
    } else {
      statPace.innerHTML = `--:-- <small>/km</small>`;
    }
  }

  function formatDuration(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
  }

  // --- Controls ---
  btnStartPause.addEventListener('click', async () => {
    if (!isTracking) {
      isTracking = true;
      btnStartPause.classList.add('tracking');
      btnStartPauseText.textContent = 'PAUSE TRACKING';

      if (lastPosition && trackPoints.length === 0) {
        recordPoint(lastPosition);
      }

      timerInterval = setInterval(() => {
        elapsedSeconds++;
        statDuration.textContent = formatDuration(elapsedSeconds);
        updateTelemetryUI();
      }, 1000);

      await requestWakeLock();
    } else {
      isTracking = false;
      btnStartPause.classList.remove('tracking');
      btnStartPauseText.textContent = 'RESUME TRACKING';
      clearInterval(timerInterval);
      releaseWakeLock();
      saveSession();
    }
  });

  btnDropPin.addEventListener('click', () => {
    if (!lastPosition) {
      alert('Waiting for GPS fix before dropping a pin.');
      return;
    }
    const label = `Waypoint #${waypoints.length + 1}`;
    const wp = {
      lat: lastPosition.lat,
      lng: lastPosition.lng,
      time: Date.now(),
      label,
    };
    waypoints.push(wp);
    addWaypointMarker(wp);
    saveSession();
  });

  function addWaypointMarker(wp) {
    const marker = L.marker([wp.lat, wp.lng])
      .addTo(map)
      .bindPopup(
        `<strong>${wp.label}</strong><br>${wp.lat.toFixed(6)}, ${wp.lng.toFixed(6)}<br>${new Date(
          wp.time
        ).toLocaleTimeString()}`
      );
    waypointMarkers.push(marker);
  }

  btnFollow.addEventListener('click', () => {
    requestMobileSensors();
    if (!lastPosition) startPassiveGPSWatch();
    autoFollow = !autoFollow;
    btnFollow.classList.toggle('active', autoFollow);
    if (autoFollow && lastPosition) {
      map.setView([lastPosition.lat, lastPosition.lng], 17, { animate: true });
    }
  });

  btnLayers.addEventListener('click', () => {
    layerMenu.classList.toggle('hidden');
  });

  document.querySelectorAll('.layer-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.layer;
      if (TILE_LAYERS[key]) {
        map.removeLayer(currentLayer);
        currentLayer = TILE_LAYERS[key];
        currentLayer.addTo(map);
        document.querySelectorAll('.layer-option').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        layerMenu.classList.add('hidden');
      }
    });
  });

  btnClear.addEventListener('click', () => {
    if (!confirm('Reset current track and waypoints?')) return;
    isTracking = false;
    clearInterval(timerInterval);
    releaseWakeLock();

    trackPoints = [];
    waypoints = [];
    totalDistanceKm = 0;
    elapsedSeconds = 0;

    trackPolyline.setLatLngs([]);
    waypointMarkers.forEach((m) => map.removeLayer(m));
    waypointMarkers = [];

    btnStartPause.classList.remove('tracking');
    btnStartPauseText.textContent = 'START TRACKING';
    statDuration.textContent = '00:00:00';
    updateTelemetryUI();
    localStorage.removeItem(STORAGE_KEY);
  });

  // --- Share / SOS Modal ---
  btnShare.addEventListener('click', () => {
    if (lastPosition) {
      const gmapsUrl = `https://maps.google.com/?q=${lastPosition.lat.toFixed(6)},${lastPosition.lng.toFixed(6)}`;
      shareCoords.textContent = gmapsUrl;
    } else {
      shareCoords.textContent = 'Waiting for GPS fix...';
    }
    copyFeedback.textContent = '';
    shareModal.classList.remove('hidden');
  });

  btnCloseModal.addEventListener('click', () => {
    shareModal.classList.add('hidden');
  });

  btnCopyCoords.addEventListener('click', async () => {
    if (!lastPosition) return;
    const gmapsUrl = `https://maps.google.com/?q=${lastPosition.lat.toFixed(6)},${lastPosition.lng.toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(gmapsUrl);
      copyFeedback.textContent = 'Google Maps link copied to clipboard!';
    } catch {
      copyFeedback.textContent = 'Copy failed — select and copy the link above.';
    }
  });

  // --- Export GPX & GeoJSON ---
  btnExport.addEventListener('click', () => {
    if (trackPoints.length === 0) {
      alert('No track points recorded yet.');
      return;
    }
    const trkpts = trackPoints
      .map(
        (p) =>
          `      <trkpt lat="${p.lat}" lon="${p.lng}">` +
          (p.alt !== null ? `<ele>${p.alt}</ele>` : '') +
          `<time>${new Date(p.time).toISOString()}</time></trkpt>`
      )
      .join('\n');

    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Mapify GPS Tracker" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Mapify Track ${new Date().toISOString()}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;

    downloadFile(gpx, `mapify-track-${Date.now()}.gpx`, 'application/gpx+xml');
  });

  btnExportGeoJSON.addEventListener('click', () => {
    if (trackPoints.length === 0) {
      alert('No track points recorded yet.');
      return;
    }
    const geojson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            name: 'Mapify Track',
            distanceKm: Number(totalDistanceKm.toFixed(3)),
            durationSeconds: elapsedSeconds,
          },
          geometry: {
            type: 'LineString',
            coordinates: trackPoints.map((p) => [p.lng, p.lat, p.alt || 0]),
          },
        },
      ],
    };
    downloadFile(JSON.stringify(geojson, null, 2), `mapify-track-${Date.now()}.geojson`, 'application/geo+json');
  });

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // --- Persistence ---
  function saveSession() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          trackPoints,
          waypoints,
          totalDistanceKm,
          elapsedSeconds,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  function loadSavedSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (Array.isArray(data.trackPoints) && data.trackPoints.length > 0) {
        trackPoints = data.trackPoints;
        totalDistanceKm = data.totalDistanceKm || 0;
        elapsedSeconds = data.elapsedSeconds || 0;
        trackPolyline.setLatLngs(trackPoints.map((p) => [p.lat, p.lng]));
        statDuration.textContent = formatDuration(elapsedSeconds);
        updateTelemetryUI();
      }
      if (Array.isArray(data.waypoints)) {
        waypoints = data.waypoints;
        waypoints.forEach(addWaypointMarker);
      }
    } catch {
      // Ignore corrupt storage
    }
  }

  // --- Wake Lock ---
  async function requestWakeLock() {
    if ('wakeLock' in navigator) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
      } catch {
        // Ignore if denied
      }
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  // --- Math Helper ---
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  initMap();

  // --- Target Location & Commute Suggestion ---
  if (btnTarget) {
    btnTarget.addEventListener('click', () => {
      targetPanel.classList.toggle('hidden');
      btnTarget.classList.toggle('active', !targetPanel.classList.contains('hidden'));
      if (!targetPanel.classList.contains('hidden')) {
        targetInput.focus();
      }
    });
  }

  btnSearchTarget.addEventListener('click', searchDestination);
  targetInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') searchDestination();
  });

  btnPickOnMap.addEventListener('click', () => {
    pickMode = !pickMode;
    btnPickOnMap.textContent = pickMode ? 'Tap Map...' : 'Pin';
  });

  btnClearTarget.addEventListener('click', () => {
    if (targetMarker) map.removeLayer(targetMarker);
    if (routePolyline) map.removeLayer(routePolyline);
    targetMarker = null;
    routePolyline = null;
    commuteCard.classList.add('hidden');
    searchResults.classList.add('hidden');
    targetInput.value = '';
  });

  btnToggleCommute.addEventListener('click', () => {
    const isHidden = commuteAdvice.classList.toggle('hidden');
    btnToggleCommute.textContent = isHidden ? '+' : '−';
  });

  async function searchDestination() {
    const query = targetInput.value.trim();
    if (!query) return;

    searchResults.innerHTML = '<div class="search-result-item">Searching...</div>';
    searchResults.classList.remove('hidden');

    try {
      const res = await fetch(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=5`
      );
      const data = await res.json();
      const features = data.features || [];

      if (!features.length) {
        searchResults.innerHTML = '<div class="search-result-item">No results found. Try "Pin" on map.</div>';
        return;
      }

      searchResults.innerHTML = '';
      features.forEach((f) => {
        const [lng, lat] = f.geometry.coordinates;
        const p = f.properties || {};
        const label = [p.name, p.street, p.city, p.country].filter(Boolean).join(', ');
        const btn = document.createElement('button');
        btn.className = 'search-result-item';
        btn.textContent = label || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        btn.addEventListener('click', () => {
          searchResults.classList.add('hidden');
          setTargetLocation(lat, lng, p.name || label);
        });
        searchResults.appendChild(btn);
      });
    } catch {
      searchResults.innerHTML = '<div class="search-result-item">Search failed. Try "Pin" to tap on map.</div>';
    }
  }

  async function setTargetLocation(lat, lng, label) {
    targetCoords = { lat, lng, label };
    arrivalAlerted = false;
    if (targetMarker) map.removeLayer(targetMarker);
    targetMarker = L.marker([lat, lng]).addTo(map).bindPopup(`<strong>Target:</strong> ${label}`).openPopup();

    commuteCard.classList.remove('hidden');
    commuteTitle.textContent = `To: ${label}`;
    commuteMeta.textContent = 'Calculating route...';
    commuteAdvice.textContent = '';

    if (!lastPosition) {
      commuteMeta.textContent = 'Waiting for your GPS fix...';
      map.setView([lat, lng], 15);
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const url = `https://router.project-osrm.org/route/v1/driving/${lastPosition.lng},${lastPosition.lat};${lng},${lat}?overview=simplified&geometries=geojson&steps=true`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      const data = await res.json();

      if (!data.routes || !data.routes.length) {
        throw new Error('No route');
      }

      const route = data.routes[0];
      const distKm = route.distance / 1000;
      const driveMins = Math.round(route.duration / 60);

      if (routePolyline) map.removeLayer(routePolyline);
      const coords = route.geometry.coordinates.map(([lon, la]) => [la, lon]);
      routePolyline = L.polyline(coords, {
        color: '#38bdf8',
        weight: 4,
        dashArray: '8, 8',
        opacity: 0.9,
      }).addTo(map);

      autoFollow = false;
      btnFollow.classList.remove('active');
      map.fitBounds(routePolyline.getBounds(), { padding: [60, 60] });

      const plan = buildStepByStepCommute(route, distKm, driveMins, label);
      commuteModeBadge.textContent = plan.badge;
      commuteMeta.textContent = `${distKm.toFixed(2)} km • ~${plan.totalMins} min • ${plan.transfers} transfer(s)`;
      commuteAdvice.innerHTML = plan.html;
      commuteAdvice.classList.add('hidden');
      btnToggleCommute.textContent = '+';
    } catch {
      const distKm = haversineKm(lastPosition.lat, lastPosition.lng, lat, lng);
      const walkMins = Math.round((distKm / 4.8) * 60);
      commuteModeBadge.textContent = 'COMMUTE GUIDE';
      commuteMeta.textContent = `~${distKm.toFixed(2)} km (straight line)`;
      commuteAdvice.innerHTML = `<div class="commute-step"><strong>1. Walk / Tricycle</strong> toward ${label} (~${walkMins} min walk).</div>`;
    }
  }

  function buildStepByStepCommute(route, distKm, driveMins, targetLabel) {
    const steps = (route.legs && route.legs[0] && route.legs[0].steps) || [];
    const majorRoads = [];
    steps.forEach((s) => {
      if (s.name && s.name.trim() && s.distance > 180) {
        if (majorRoads[majorRoads.length - 1] !== s.name) {
          majorRoads.push(s.name);
        }
      }
    });

    const legs = [];
    if (distKm < 0.8) {
      const walkMins = Math.max(2, Math.round((distKm / 4.8) * 60));
      legs.push(`<strong>1. Walk</strong> directly to <em>${targetLabel}</em> (${distKm.toFixed(2)} km, ~${walkMins} min).`);
      return { badge: 'WALK ONLY', totalMins: walkMins, transfers: 0, html: formatLegs(legs) };
    }

    // First mile: Walk or Tricycle to main road
    const firstRoad = majorRoads[0] || 'the main road / highway';
    legs.push(`<strong>1. Walk / Tricycle</strong> to <em>${firstRoad}</em> (~5 min).`);

    // Middle legs: PUJ / Bus / MRT-LRT transfers based on distance
    if (distKm < 3.0) {
      const rideMins = Math.max(5, Math.round((distKm / 14) * 60));
      legs.push(
        `<strong>2. Ride Jeepney (PUJ)</strong> along <em>${firstRoad}</em> (~${rideMins} min).<br><small>Signboard: <strong>${targetLabel.toUpperCase()}</strong> or <strong>${firstRoad.toUpperCase()}</strong></small>`
      );
      legs.push(`<strong>3. Walk</strong> to <em>${targetLabel}</em> (~3 min).`);
      return { badge: '1 RIDE (PUJ)', totalMins: rideMins + 8, transfers: 0, html: formatLegs(legs) };
    }

    if (distKm < 8.0) {
      const road2 = majorRoads[Math.floor(majorRoads.length / 2)] || 'the transfer junction';
      const leg1Mins = Math.max(6, Math.round(driveMins * 0.45));
      const leg2Mins = Math.max(6, Math.round(driveMins * 0.45));
      legs.push(
        `<strong>2. Ride Jeepney #1 (PUJ)</strong> along <em>${firstRoad}</em> (~${leg1Mins} min).<br><small>Signboard: <strong>${road2.toUpperCase()}</strong></small>`
      );
      legs.push(
        `<strong>3. Get off &amp; Transfer</strong> at <em>${road2}</em> → ride <strong>Jeepney #2 / UV Express</strong> (~${leg2Mins} min).<br><small>Signboard: <strong>${targetLabel.toUpperCase()}</strong></small>`
      );
      legs.push(`<strong>4. Walk</strong> to <em>${targetLabel}</em> (~4 min).`);
      return { badge: '2 RIDES (TRANSFER)', totalMins: leg1Mins + leg2Mins + 9, transfers: 1, html: formatLegs(legs) };
    }

    // Long distance: Multi-transfer (Jeepney + MRT/LRT or Bus + Jeepney)
    const r1 = majorRoads[1] || 'nearest MRT/LRT Station or Bus Stop';
    const r2 = majorRoads[Math.floor(majorRoads.length * 0.6)] || 'major hub';
    const r3 = majorRoads[majorRoads.length - 1] || 'final street';
    const segMins = Math.max(8, Math.round(driveMins / 3));

    legs.push(
      `<strong>2. Ride Jeepney #1 (PUJ)</strong> along <em>${firstRoad}</em> to <em>${r1}</em> (~${segMins} min).<br><small>Signboard: <strong>${r1.toUpperCase()}</strong></small>`
    );
    legs.push(
      `<strong>3. Transfer to MRT / LRT / City Bus (PUB)</strong> toward <em>${r2}</em> (~${segMins} min).<br><small>Signboard: <strong>${r2.toUpperCase()}</strong> / <strong>${targetLabel.toUpperCase()}</strong></small>`
    );
    legs.push(
      `<strong>4. Transfer to Jeepney #2 / Tricycle</strong> along <em>${r3}</em> (~${Math.max(5, Math.round(segMins * 0.7))} min).<br><small>Signboard: <strong>${targetLabel.toUpperCase()}</strong></small>`
    );
    legs.push(`<strong>5. Walk</strong> to <em>${targetLabel}</em> (~4 min).`);

    return {
      badge: 'MULTI-TRANSFER (PUJ + MRT/BUS)',
      totalMins: segMins * 2 + Math.round(segMins * 0.7) + 9,
      transfers: 2,
      html: formatLegs(legs),
    };
  }

  function formatLegs(legs) {
    return `<div class="commute-steps">${legs.map((l) => `<div class="commute-step">${l}</div>`).join('')}</div>`;
  }

  // --- Arrival Alert (Vibration + Gentle Beep) ---
  function triggerArrivalAlert(label) {
    if ('vibrate' in navigator) {
      navigator.vibrate([300, 150, 300]);
    }
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.value = 0.15;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => {
        osc.stop();
        ctx.close();
      }, 350);
    } catch {
      // Ignore if audio blocked
    }
    alert(`Arriving soon! You are within 300m of ${label}.`);
  }

  // --- Saved Places (Home / Work / School) ---
  const PLACES_KEY = 'mapify_saved_places_v1';
  function getSavedPlaces() {
    try {
      return JSON.parse(localStorage.getItem(PLACES_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function refreshPlacePills() {
    const saved = getSavedPlaces();
    document.querySelectorAll('.place-pill').forEach((btn) => {
      const key = btn.dataset.place;
      btn.classList.toggle('saved', Boolean(saved[key]));
    });
  }

  document.querySelectorAll('.place-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.place;
      const saved = getSavedPlaces();
      if (saved[key]) {
        setTargetLocation(saved[key].lat, saved[key].lng, saved[key].label);
      } else if (targetCoords) {
        saved[key] = { ...targetCoords };
        localStorage.setItem(PLACES_KEY, JSON.stringify(saved));
        refreshPlacePills();
        alert(`Saved "${targetCoords.label}" as ${key.toUpperCase()}!`);
      } else if (lastPosition) {
        saved[key] = { lat: lastPosition.lat, lng: lastPosition.lng, label: key.toUpperCase() };
        localStorage.setItem(PLACES_KEY, JSON.stringify(saved));
        refreshPlacePills();
        alert(`Saved your current location as ${key.toUpperCase()}!`);
      } else {
        alert(`Set a target first, then tap ${key.toUpperCase()} to save it.`);
      }
    });
  });

  refreshPlacePills();

  // --- Register Lightweight Service Worker (Caches Map Tiles to Save Data) ---
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // --- Dismiss Startup Splash Screen & Launch First-Time Walkthrough ---
  const splash = document.getElementById('splashScreen');
  if (splash) {
    setTimeout(() => {
      splash.classList.add('fade-out');
      if (!localStorage.getItem('mapify_tour_done_v1')) {
        openTour(0);
      }
    }, 1350);
  }

  // --- Interactive Step-by-Step Walkthrough ---
  const TOUR_STEPS = [
    {
      title: 'Welcome to Mapify™',
      desc: 'Your lightweight, low-data GPS & Philippine commute companion by birashii.dev. Map tiles are cached locally to save your mobile data every day.',
    },
    {
      title: '1. Search "Where are you going?"',
      desc: 'Type any mall, landmark, or street in the top search bar and tap Go — or tap Pin and touch anywhere on the map. Tap "+" on the blue card to see step-by-step Jeepney, Bus, and MRT/LRT transfers with signboards.',
    },
    {
      title: '2. Save Home, Work & School',
      desc: 'After setting a destination, tap Home, Work, or School to save it for 1-tap routing. Mapify will also vibrate and beep when you are within 300m of your stop so you never miss your drop-off!',
    },
    {
      title: '3. Track Your Trip & Stay Safe',
      desc: 'Your orange arrow rotates in real time to show where you are facing. Tap START TRIP to record your route, and tap SOS anytime in the top-right corner to copy a Google Maps link for your family.',
    },
  ];

  let tourIndex = 0;
  const tourModal = document.getElementById('tourModal');
  const tourStepBadge = document.getElementById('tourStepBadge');
  const tourTitle = document.getElementById('tourTitle');
  const tourDesc = document.getElementById('tourDesc');
  const tourDots = document.querySelectorAll('#tourDots .tour-dot');
  const btnTour = document.getElementById('btnTour');
  const btnSkipTour = document.getElementById('btnSkipTour');
  const btnTourPrev = document.getElementById('btnTourPrev');
  const btnTourNext = document.getElementById('btnTourNext');

  const TOUR_PHASES = ['idle', 'walking', 'running', 'transit'];
  const tourMascotMount = document.getElementById('tourMascotMount');
  if (window.MapifyMascot && tourMascotMount) {
    window.MapifyMascot.mount(tourMascotMount, 'idle');
  }

  function renderTourStep() {
    const step = TOUR_STEPS[tourIndex];
    tourStepBadge.textContent = `STEP ${tourIndex + 1} OF ${TOUR_STEPS.length}`;
    tourTitle.textContent = step.title;
    tourDesc.textContent = step.desc;
    tourDots.forEach((d, i) => d.classList.toggle('active', i === tourIndex));
    btnTourPrev.classList.toggle('hidden', tourIndex === 0);
    btnTourNext.textContent = tourIndex === TOUR_STEPS.length - 1 ? 'Start Using Mapify' : 'Next';
    if (window.MapifyMascot && tourMascotMount) {
      window.MapifyMascot.setPhase(tourMascotMount, TOUR_PHASES[tourIndex] || 'idle');
    }
  }

  function openTour(startIndex = 0) {
    tourIndex = startIndex;
    renderTourStep();
    tourModal.classList.remove('hidden');
  }

  function closeTour() {
    tourModal.classList.add('hidden');
    localStorage.setItem('mapify_tour_done_v1', '1');
  }

  if (btnTour) btnTour.addEventListener('click', () => openTour(0));
  if (btnSkipTour) btnSkipTour.addEventListener('click', closeTour);
  if (btnTourPrev) {
    btnTourPrev.addEventListener('click', () => {
      if (tourIndex > 0) {
        tourIndex--;
        renderTourStep();
      }
    });
  }
  if (btnTourNext) {
    btnTourNext.addEventListener('click', () => {
      if (tourIndex < TOUR_STEPS.length - 1) {
        tourIndex++;
        renderTourStep();
      } else {
        closeTour();
      }
    });
  }
})();
