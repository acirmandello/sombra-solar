# Sombra Solar – 3D Sunlight & Shadow Analysis

An interactive 3D sunlight simulation, shadow mapping, 3D scene modeling, and garden solar exposure analysis web application built with React, TypeScript, Vite, and Three.js.

## Features

- **3D Sunlight & Shadow Simulation**: Astronomically accurate sun position (NOAA/Meeus equations) for any latitude, longitude, date, and time of day, with live shadow casting, 3D sun trajectory arc, solstice comparison arcs, and day time-lapse playback.
- **Location Search & Map Layers**: Search by city, address (OpenStreetMap Nominatim), or exact `lat, lng` coordinates, switch between Architectural Base, OpenStreetMap Streets, and ArcGIS Satellite Imagery, and optionally load nearby OpenStreetMap 3D building footprints.
- **3D Scene Modeling & Editing**: Draw and extrude custom 3D polygon shapes on the ground, insert cuboids, cylinders, roof shapes (gable, hip, shed, pyramid), and trees (shade, tropical palm, conifer, hedge), adjust building heights, hide/unhide layers, replace existing objects, and upload custom `.glb`, `.gltf`, or `.obj` 3D models.
- **Self-Contained Projects & 3D Model Persistence**: Manage multiple local projects with automatic IndexedDB persistence for uploaded `.glb`/`.gltf`/`.obj` models, self-contained JSON export/import (embedding 3D models), and automatic relinking that preserves saved coordinates, dimensions, and rotation.
- **Garden Solar Exposure Analysis**: Run 3D raycast sunlight analysis for Morning Sunlight, Afternoon Sunlight, Building Shadows, and Summer vs Winter Seasonal Variation, visualizing Full Sun, Partial Sun, Partial Shade, and Predominantly Shaded zones directly on the 3D scene with planting recommendations and spot probing.
- **Multi-Language UI**: Available in English (`en`), Portuguese (`pt-BR`), and Spanish (`es`), with browser language detection and persistent selection.

## Getting Started

```bash
npm install
npm run build
npm run preview
```

For production, serve the static `dist/` folder with any static web server (opening `dist/index.html` directly via `file://` may block ES modules).

## License

Private / personal project.
