AgniTrace is a thermal source intelligence console for India. It reads real satellite thermal detections from NASA FIRMS and classifies each heat source with evidence.

Built for the Adaptics Open Innovation Hackathon (Makers Need More / MnM), inspired by SIH 2026 Problem Statement SIH26162 (National Technical Research Organisation): "AI based detection and classification of industrial fires and persistent thermal sources using NASA FIRMS, OSM and satellite data." AgniTrace uses a deterministic rule-based evidence engine (transparent FIRMS-signal rules, persistence checks, and map-context checks) for classification. No external AI provider is used.

## What it does

- Shows real satellite heat detections on a live map
- Classifies likely source type (crop residue burning, vegetation fire, persistent industrial heat, gas flare, mining related heat, offshore, unknown)
- Explains why each label was given (FIRMS signals, persistence, season, day/night, FRP)
- Pulls nearby real world context from OpenStreetMap on demand
- Flags repeating locations in a watchlist
- Gives an impact breakdown by source type

## Real data only

- NASA FIRMS (VIIRS/MODIS) thermal anomaly detections
- OpenStreetMap features and place context (Overpass + Nominatim)
- OpenStreetMap basemap tiles

No synthetic data is used.

The app tries to load the latest NASA FIRMS near real time feed first. If the live feed is not reachable, it automatically falls back to a bundled real FIRMS archive sample (VIIRS SNPP, India, January 2023, 10,000 records) so the demo remains available.

## Design

UI/UX follows the Palantir design system template from OpenDesignMD (`docs/DESIGN.md`).

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000

## Build

```bash
npm run build
npm start
```

## Stack

- Next.js (App Router, TypeScript)
- Leaflet map
- NASA FIRMS data
- OpenStreetMap / Overpass / Nominatim
- Deterministic rule-based classification engine (no external AI provider)
