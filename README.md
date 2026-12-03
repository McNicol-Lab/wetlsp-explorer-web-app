# WetLSP Explorer

Explore wetland vegetation through the seasons. Open a WetLSP site folder to
view EVI time series, select pixels on a map, and compare annual phenology.

A desktop app for Mac and Windows. Your data stays on your computer.

| I want to… | Go to |
| --- | --- |
| Install the app | [Download](#download) below |
| Follow step-by-step instructions | **[SETUP.md](SETUP.md)** |
| Fix a problem | [Troubleshooting](SETUP.md#if-something-goes-wrong) |
| See what the app does | [The six views](#the-six-views) · [Video walkthrough](#video-walkthrough) |
| Cite the app or its data | [References and how to cite](#references-and-how-to-cite) · [Data sources](#data-sources-and-attribution) |

## Download

**[→ Get the latest release](https://github.com/McNicol-Lab/wetlsp-explorer-web-app/releases/latest)**

Open **Assets** on that page and pick the file for your computer:

| Your computer | File ending in |
| --- | --- |
| Mac, Apple silicon (M1/M2/M3/M4 or newer) | `mac-arm64.dmg` |
| Mac, Intel processor | `mac-x64.dmg` |
| Windows 10 or 11 | `win-x64.exe` |

Not sure which Mac you have? **Apple menu → About This Mac**.

Skip the **Source code** archives. They are for developers and do not install the app.

<details>
<summary><strong>The download page shows 404</strong></summary>

The repository is private. Sign in with a GitHub account the lab has invited,
or ask the lab to send you the installer file directly. You do not need a
GitHub account to use a file someone shares with you.
</details>

<details>
<summary><strong>My computer warns me not to open it</strong></summary>

This is expected. These lab builds are not signed with a paid Apple or
Microsoft certificate, so you confirm once and it does not ask again.

**Mac:** double-click the app, click **Done** on the warning, then go to
**System Settings → Privacy & Security → Open Anyway** and confirm **Open**.
**Windows:** **More info → Run anyway**.

If a Mac instead says the app is **damaged**, you have a release older than
v1.0.3. Download the latest one.

Only do this for installers from this repository or your lab.
[Full details in SETUP.md](SETUP.md).
</details>

## Open your first site

To try the app straight away, click **Download sample sites** on the start
screen. It fetches five wetland sites (CA-DSM, FR-LGt, BR-SM1, US-BZF, CZ-Wet;
about 1 GB) from the lab's [public data release](https://github.com/McNicol-Lab/wetlsp-sample-data/releases/tag/v2)
and opens the first one. After that download, the sites work offline. To add
your own data:

1. Click **Upload folder**.
2. Choose a site folder such as **CA-DB2**, a folder holding several sites, or
   a folder of the `.zip` files Google Drive downloads. Each site is found and
   imported separately.
3. Wait for the import to finish, then pick a view.

You can also drag folders or `.zip` files onto the window, or pick individual
files. Both single-file and batched `_ds` datasets work.

## The six views

| View | Use it to |
| --- | --- |
| **Overview** | Locate a site; check its dates, pixel coverage, years, and metadata. |
| **Time Series** | Line chart of daily mean EVI with its interquartile band and estimated green-up, peak and green-down dates; overlay years; show every pixel; compare regions; export results. |
| **Pixel Map** | Select pixels, draw regions or import them from a shapefile, lay a GeoTIFF or NetCDF underneath, then inspect the time series. |
| **Phenometrics** | Examine timing, greenness, and quality layers; compare up to four site-years. |
| **Region classification** | In Pixel Map, draw boxes or lassos with **Add region**, then choose **Classify checked regions**. For later runs, export **All regions (GeoJSON)** and use **Phenology Classes → Build model → Load region GeoJSON**. Training and cover use the union of the polygons. |
| **Catalog** | Search the bundled 108-site catalog and export site information. |
| **Phenology Classes** | Group a site's pixels into classes with similar seasonal cycles; map them per year and as a multi-year consensus, measure class cover, draw synthetic class waveforms, and export georeferenced GeoTIFFs. |

## Phenology classes

The **Phenology Classes** view (⌘6) clusters one site's annual phenometrics
with k-means, following Vishal Bobde's method in the lab's
[companion notebook](https://github.com/McNicol-Lab/wetlsp_companion/blob/468960957b41ed44cce1b7bb38cdff4c4c06f765/Vishal_code.ipynb).
Classes are **unsupervised phenological clusters, not vegetation types**, and
class numbers mean nothing outside the model that made them.

1. **Build model.** Pick the years (normally 2021–2024) and the number of
   classes (k = 2–9, default 7). The selected files are checked at full
   resolution: eligible pixel-years and the reason every other cell was
   excluded. Optional diagnostics plot inertia and silhouette for k = 2–9.
   Training runs in a background worker with progress and Cancel; every run is
   saved as a new analysis.
2. **Annual maps & consensus.** One model classifies every year, so colours
   and class numbers agree across years. The consensus needs at least three
   valid years, never lets a missing year vote, and marks ties as ambiguous.
3. **Class cover.** Cell counts, % of classified cells, % of the site
   footprint and planar area, computed on the full-resolution labels.
4. **Waveforms.** Synthetic seasonal curves rebuilt from class-median
   phenometrics. They are reconstructions, not observed EVI.

**Method.** 21 features per pixel-year (cycle-1 QA ≤ 3; dates as days since the
pixel's own onset, modulo 365, also in leap years; a second cycle only when
NumCycles ≥ 2 and QA_2 ≤ 3, otherwise zero-filled), standardised with a scaler
fitted on every eligible pixel-year, then k-means (k-means++, 20 restarts,
seed 42). On large sites the k-means fit uses a seeded random sample
(200,000 pixel-years by default, recorded with the model); every pixel is still
classified. Missing values are never imputed and never become a class.

**Differences from the notebook, by design:** one model per site (the notebook
pooled six sites); the consensus rules above (the notebook's mode counted
no-data as a vote and broke ties by the smaller class number); QA must be an
integer 1–4 and values outside a variable's valid range count as missing.

**Exports.** GeoTIFFs of each year and of the consensus class, valid-year count
and agreement (UInt8 with an embedded colour table, 0 = no data; agreement is
Float32 with NaN), PNG figures, a class-cover JSON object with annual and
consensus counts and percentages, cover and class-median CSVs, waveform CSVs,
`model.json` (re-applicable to the same site) and a ZIP bundle with a README.

**Validation** (development only): `scripts/phenoclass_reference.py` runs the
notebook's own functions and scikit-learn to produce test fixtures;
`src/lib/phenoclass/realdata.test.ts` compares the app's pipeline with them on
real data; `scripts/phenoclass_validate_geotiff.py` checks exported GeoTIFFs
with GDAL against the source NetCDF. Neither Python script is needed to use the app.

## Your data

Everything is processed and stored on your own computer. Nothing is uploaded.

The installer bundles the app, the site catalog, and the scientific readers, so
you can import and analyze local files **without internet**, even on first
launch. Only basemap imagery needs a connection.

Keep your original dataset folders as your permanent copy. Imported sites and
preferences are stored separately from the app, so they survive updates.

Imported data can use up to **50 GB**, or less if your disk has less free
space. When an import would go over, the app asks you to delete a site first.
Manage sites in **Settings → Storage**. Deleted sample sites can be downloaded
again from **Settings → Sample sites**.

**Large sites.** A browser cannot load a file of 2 GB or more into memory in
one piece, and several published sites have a larger `pixels_timeseries`
(AU-Arc 2.75 GB; BR-Npw 12.7 GB; ID-Pag, US-ORv and MY-MLM 12–19 GB). On
import, a time series file over 768 MB is therefore stored as parts of at most
about 384 MB, split by pixel range, with EVI kept as 32-bit floats: the
precision every chart and export already used. The parts take under a third
of the space (BR-Npw: 3.7 GB) and are written several at a time, on up to four
processor cores, straight from the file you dropped, so the import needs room
for the parts only: BR-Npw takes about 2 minutes on a recent Mac. Your
original files are not changed. A stored original is removed only after all
parts are verified and the replacement file list is saved. Sites imported with an earlier version are
split once, the first time they are opened. The first chart of each year still takes a while on a
large site (about 30 s on AU-Arc); after that the year opens at once, also
offline. One year of a site with about 1.5 million pixels needs about 2 GB of
memory, so the app prepares those one year at a time, and asks for fewer
years when a comparison would not fit.

### Regions and map layers

On the **Pixel Map**, switch the toolbar to **Add region** and drag boxes or
lassos: each becomes a named, coloured region. The upload button (or a drop
onto the window) imports:

- **A shapefile** (`.shp` with its `.shx`, `.dbf` and `.prj`, or a `.zip` of
  them), such as a National Wetlands Inventory download. Each polygon that
  holds pixels becomes a region, labelled from its attributes (for NWI, the
  wetland code such as `PEM1Cm`). You can instead pool polygons by an
  attribute, one region per wetland code for example. A pixel belongs to a
  polygon when its centre is inside it; holes are excluded. Any projection is
  accepted, including NWI's Albers.
- **A GeoTIFF or NetCDF-4** raster, drawn under the pixels with a choice of
  band or variable, colours and opacity. Hover to read a cell's value.

**Compare** in the Regions card plots one mean line and interquartile band per
region in Time Series, in the region's map colour, up to twelve at a time.
Regions with more pixels than the sample size plot a random sample of them.
The ⋯ menu exports the daily mean and IQR per region, every observation per
region, and the regions themselves as GeoJSON, plus which pixels each region
holds as CSV.

### Figures

Every chart and map has **PNG** and **Copy** buttons. Copy puts the image on
the clipboard for slides or chat. Shortcuts: **⌘S** / **Ctrl+S** saves, and
**⌘⇧C** / **Ctrl+Shift+C** copies. Exports carry a title with the site, year
and sample size. The **⋯** menu adds a vector SVG, a 1920×1080 slide PNG, CSVs,
and a ready-to-paste figure caption that describes exactly what is plotted.

## Updates

Manual for now: close the app, download the new installer from
[Releases](https://github.com/McNicol-Lab/wetlsp-explorer-web-app/releases/latest),
and install it over your existing copy. [Details](SETUP.md#updates-and-saved-data).

## Video walkthrough

A video walkthrough of the app: **Gavin's WetLSP** (YouTube).

<a href="https://youtu.be/ggAGSodHSn0">
  <img src="https://img.youtube.com/vi/ggAGSodHSn0/maxresdefault.jpg" alt="Gavin's WetLSP: video walkthrough of WetLSP Explorer (click to play on YouTube)" width="720">
</a>

[▶ Watch on YouTube](https://youtu.be/ggAGSodHSn0)

## Data sources and attribution

WetLSP Explorer is a viewer. It does not include or process satellite imagery.

- **WetLSP products.** The site folders the app opens (annual
  `*-wetlsp-<year>.nc` phenometric NetCDFs and the `pixels_*` Parquet tables
  of daily EVI) are Wetland Land Surface Phenology (WetLSP) products made by
  the Ecosystem and Planetary Health Integration Lab (ecoϕlab) at the
  University of Illinois Chicago with the
  [WetLSP pipeline](https://github.com/McNicol-Lab/WetLSP). That pipeline is a
  fork of the [PLSP](https://github.com/BU-LCSC/PLSP) algorithms from Boston
  University's Land Cover & Surface Climate Group (Moon et al., 2022), updated
  for FLUXNET-CH4 wetland sites. PlanetScope surface reflectance scenes
  (2021–2024) are filtered and converted to EVI (the per-acquisition `raw`
  series), then gap-filled and smoothed with a spline to give daily per-pixel
  EVI (the `spline` series). Annual phenometrics (green-up, peak, green-down,
  EVI amplitude, quality flags, and so on) are then computed using the
  definitions in Moon et al. (2022). Published WetLSP data are the annual
  phenometrics and both EVI series; the lab received approval to share the
  per-acquisition EVI in October 2026.
- **PlanetScope imagery.** The PlanetScope imagery (2021–2024) was obtained
  through the [NASA Commercial Satellite Data Acquisition (CSDA) Program](https://science.nasa.gov/earth-science/csda/vendor-planet/).
  Includes copyrighted material of Planet Labs PBC. All rights reserved.
  Published WetLSP data (annual phenometrics, per-acquisition EVI and
  spline-smoothed daily EVI) are shared as Derived Products under the
  [CSDA Program EULA for Planet Data](https://www.earthdata.nasa.gov/s3fs-public/2022-02/Planet_Expanded_EULA_06-21.pdf),
  with the lab's approval for the per-acquisition EVI.
  PlanetScope scenes, surface reflectance bands and Planet quality masks are
  **not** distributed with this app, its installers, or the sample data. If you publish figures or
  results made with the app, credit Planet and CSDA as described in
  [References and how to cite](#references-and-how-to-cite).
- **Sample sites and catalog.** The sample sites come from the lab's
  [wetlsp-sample-data](https://github.com/McNicol-Lab/wetlsp-sample-data/releases/tag/v2)
  release, which holds each site's annual phenometrics and spline-smoothed
  daily EVI. Release v3, being prepared, adds the per-acquisition EVI. The bundled 108-site catalog ([details](public/catalog/README.md)) is
  the WetLSP site catalog. Site IDs (for example `US-BZF`) follow FLUXNET
  naming and refer to eddy-covariance flux tower sites. The catalog's
  `base_network` column lists AmeriFlux and European flux network
  affiliations. The app contains no flux-tower measurements.
- **Phenology classification method.** Adapted from Vishal Bobde's
  phenometric cover-type classification notebook in the McNicol Lab
  [wetlsp_companion](https://github.com/McNicol-Lab/wetlsp_companion)
  repository (commit `4689609`). The method is re-implemented in TypeScript;
  no notebook code is included.
- **Basemaps.** Map backgrounds are loaded at runtime from OpenFreeMap
  (OpenStreetMap data) and Esri World Imagery, with attribution shown on the
  map. They are not PlanetScope imagery.

## References and how to cite

If you use WetLSP Explorer or WetLSP data in a publication, please cite the
method, the data, and the imagery provider, and acknowledge the ecoϕlab.

**Method and original phenology dataset**

- Moon, M., Richardson, A. D., Milliman, T., & Friedl, M. A. (2022). A high
  spatial resolution land surface phenology dataset for AmeriFlux and NEON
  sites. *Scientific Data*, 9, 448.
  <https://doi.org/10.1038/s41597-022-01570-5>
- Moon, M., Richardson, A. D., Milliman, T., & Friedl, M. A. (2023). *Land
  Surface Phenology, Eddy Covariance Tower Sites, North America, 2017-2021*
  (Version 1). ORNL DAAC. <https://doi.org/10.3334/ORNLDAAC/2033>

**Code**

- PLSP, the original algorithms (Boston University Land Cover & Surface
  Climate Group): <https://github.com/BU-LCSC/PLSP>
- WetLSP, the ecoϕlab fork used to generate WetLSP products:
  <https://github.com/McNicol-Lab/WetLSP>

**WetLSP data**

- WetLSP site-level products (v001). Ecosystem and Planetary Health
  Integration Lab (ecoϕlab), University of Illinois Chicago.
  **Dataset DOI: TODO, not yet assigned.** Until a DOI exists, cite Moon et
  al. (2022) and the WetLSP repository, and include this acknowledgment:
  "WetLSP processing and site-level products generated by the Ecosystem and
  Planetary Health Integration Lab (UIC)."

**PlanetScope imagery (NASA CSDA)**

- Planet Team (2026). Planet Application Program Interface: In Space for Life
  on Earth. San Francisco, CA. <https://api.planet.com>
- Include this acknowledgment, which CSDA requires: "This work utilized data
  made available through the NASA Commercial Satellite Data Acquisition (CSDA)
  Program."
- Label figures and products made from the imagery with CSDA's derived-product
  copyright marking: "Includes copyrighted material of Planet Labs PBC. All
  rights reserved."
- CSDA asks authorized users to send it a courtesy copy of any publication that
  includes CSDA-distributed data
  ([CSDA Planet vendor page](https://science.nasa.gov/earth-science/csda/vendor-planet/)).

**This app**

- Sagole, B., & Kumar, P. (2026). *WetLSP Explorer* (Version 1.4.0)
  [Computer software]. <https://github.com/McNicol-Lab/wetlsp-explorer-web-app>

## Acknowledgments

WetLSP data and scientific guidance come from the Ecosystem and Planetary
Health Integration Lab (ecoϕlab, the McNicol Lab) in the Department of Earth
and Environmental Sciences at the University of Illinois Chicago. The WetLSP
data contributors are Gavin McNicol, Aarin Bothra, Youmi Oh, Lichen Liu,
Sparkle Malone, and Qing Zhu. The phenology algorithms were developed by
Minkyu Moon, Andrew D. Richardson, Thomas Milliman, and Mark A. Friedl. WetLSP
data were developed for wetland methane research in the ecoϕlab, the ESIIL AI
for Natural Methane Working Group, and the USGS Powell Synthesis for Wetlands.
We thank the flux tower site teams and networks (AmeriFlux, FLUXNET /
FLUXNET-CH4, and European flux networks) whose sites anchor the WetLSP
catalog, and Planet Labs PBC and the NASA CSDA Program for the PlanetScope
imagery.

## License

The app's source code is released under the [MIT License](LICENSE).

The MIT License applies only to the app's source code. It does not cover:

- **Published WetLSP data** (annual phenometrics, per-acquisition EVI and
  spline-smoothed daily EVI), which have their own terms. The WetLSP NetCDF files list
  `license = CC-BY-4.0` in their metadata.
- **PlanetScope imagery**, including scenes, reflectance bands and quality
  masks. These are copyrighted by
  Planet Labs PBC, governed by the CSDA Program EULA for Planet Data, and not
  redistributed here.
- **Basemap tiles**, which are covered by their providers' terms.

The WetLSP and PLSP code repositories linked above do not have license files
either. Ask their authors before reusing that code.
